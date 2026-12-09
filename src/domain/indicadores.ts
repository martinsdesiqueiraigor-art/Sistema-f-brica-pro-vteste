import {
  ApontamentoMES,
  CentroTrabalho,
  HistoricoApontamentosPage,
  OperadorMES,
  OrdemProducao,
  ParadaMaquina,
  RelatorioAgingOpItem,
  RelatorioOeeMaquinaItem,
  RelatorioParetoParadaItem,
  RelatorioProdutividadeOperadorItem,
} from '../types';
import { dataLocalIso } from './mes';

export type EstadoAndonMaquina = 'produzindo' | 'disponivel' | 'manutencao' | 'parada';

export interface MaquinaAndonEnriquecida {
  centro: CentroTrabalho;
  estado: EstadoAndonMaquina;
  paradaAtiva?: ParadaMaquina;
  apontamentoAtivo?: ApontamentoMES;
  opAtiva?: OrdemProducao;
  boasHoje: number;
  refugoHoje: number;
}

export interface RitmoDiarioItem {
  dataIso: string;
  label: string;
  isToday: boolean;
  pecasBoas: number;
  apontamentosConcluidos: number;
}

export const calcularCapacidadePecasDia = (
  capacidadeHorasDia = 8,
  eficiencia = 100,
  tempoCicloMinutos = 0
): number => {
  if (!Number.isFinite(capacidadeHorasDia) || capacidadeHorasDia <= 0) return 0;
  if (!Number.isFinite(tempoCicloMinutos) || tempoCicloMinutos <= 0) return 0;
  const eff = Math.max(1, Math.min(100, Number.isFinite(eficiencia) ? eficiencia : 100));
  return Math.max(0, Math.floor((capacidadeHorasDia * 60 * (eff / 100)) / tempoCicloMinutos));
};

export const calcularOeeGlobal = ({
  centros,
  paradas,
  apontamentos,
}: {
  centros: CentroTrabalho[];
  paradas: ParadaMaquina[];
  apontamentos: ApontamentoMES[];
}) => {
  const paradasAtivas = paradas.filter((p) => p.status === 'Ativa');
  const centrosParados = centros.filter(
    (c) => c.status === 'parado' || paradasAtivas.some((p) => p.codigoMaquina === c.codigo)
  ).length;
  const centrosAtivos = centros.length - centrosParados;

  const apontamentosConcluidos = apontamentos.filter(
    (a) => a.status === 'Concluido' && a.qtdBoas !== null && a.validacaoStatus !== 'Rejeitado'
  );
  const totalPecasBoas = apontamentosConcluidos.reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
  const totalRefugo = apontamentosConcluidos.reduce((acc, a) => acc + (a.refugo || 0), 0);

  const taxaQualidade =
    totalPecasBoas + totalRefugo > 0
      ? Math.round((totalPecasBoas / (totalPecasBoas + totalRefugo)) * 100)
      : 98;

  const taxaDisponibilidade =
    centros.length > 0
      ? Math.round(((centros.length - centrosParados) / centros.length) * 100)
      : 95;

  const taxaPerformance =
    centros.length > 0
      ? Math.round(centros.reduce((acc, c) => acc + (c.eficiencia || 90), 0) / centros.length)
      : 92;

  const oeeGeral = Math.round(
    (taxaDisponibilidade * taxaPerformance * taxaQualidade) / 10000
  );

  // Sem nenhum apontamento concluído, qualidade e performance acima são só valores
  // de referência (98% e eficiência cadastrada), não medição. A tela deve mostrar
  // "sem produção" em vez de um OEE inventado.
  const temProducao = apontamentosConcluidos.length > 0;

  return {
    temProducao,
    paradasAtivas,
    centrosParados,
    centrosAtivos,
    apontamentosConcluidos,
    totalPecasBoas,
    totalRefugo,
    taxaQualidade,
    taxaDisponibilidade,
    taxaPerformance,
    oeeGeral,
  };
};

export const avaliarStatusAndonCentros = ({
  centros,
  apontamentos,
  paradas,
  ordens,
  agoraMs = Date.now(),
}: {
  centros: CentroTrabalho[];
  apontamentos: ApontamentoMES[];
  paradas: ParadaMaquina[];
  ordens: OrdemProducao[];
  agoraMs?: number;
}): MaquinaAndonEnriquecida[] => {
  const hojeStr = new Date(agoraMs).toISOString().split('T')[0];

  return centros.map((centro) => {
    const paradaAtiva = paradas.find(
      (p) => p.codigoMaquina === centro.codigo && p.status === 'Ativa'
    );
    const apontamentoAtivo = apontamentos.find(
      (a) => a.codigoMaquina === centro.codigo && a.status === 'Ativo'
    );

    const isParada =
      Boolean(paradaAtiva) ||
      centro.status === 'parado' ||
      centro.statusOperacional === 'Parada';
    const isManutencao =
      !isParada &&
      (centro.status === 'manutencao' || centro.statusOperacional === 'Manutenção');
    const isProduzindo = !isParada && !isManutencao && Boolean(apontamentoAtivo);

    const estado: EstadoAndonMaquina = isParada
      ? 'parada'
      : isManutencao
      ? 'manutencao'
      : isProduzindo
      ? 'produzindo'
      : 'disponivel';

    const opAtiva = apontamentoAtivo
      ? ordens.find((o) => o.id === apontamentoAtivo.numOp)
      : undefined;

    const apontamentosHoje = apontamentos.filter(
      (a) =>
        a.codigoMaquina === centro.codigo &&
        a.status === 'Concluido' &&
        a.validacaoStatus !== 'Rejeitado' &&
        a.dataHoraInicio.startsWith(hojeStr)
    );
    const boasHoje = apontamentosHoje.reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
    const refugoHoje = apontamentosHoje.reduce((acc, a) => acc + (a.refugo || 0), 0);

    return {
      centro,
      estado,
      paradaAtiva,
      apontamentoAtivo,
      opAtiva,
      boasHoje,
      refugoHoje,
    };
  });
};

const DIAS_SEMANA_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

/**
 * Apontamentos que representam peças prontas: os da última etapa da OP.
 * Peças boas de etapas intermediárias ainda vão passar por outras etapas e
 * contariam a mesma peça várias vezes. OP sem roteiro conta tudo.
 */
export const apontamentosDePecasProntas = (
  apontamentos: ApontamentoMES[],
  ordens: OrdemProducao[]
): ApontamentoMES[] => {
  const ultimaEtapa = new Map<string, number>();
  ordens.forEach((o) => {
    const ets = o.etapas || [];
    if (ets.length > 0) ultimaEtapa.set(o.id, ets[ets.length - 1].numeroEtapa);
  });
  return apontamentos.filter((a) => {
    const ultima = ultimaEtapa.get(a.numOp);
    return ultima === undefined || a.numeroEtapa === ultima;
  });
};

export const calcularRitmoProducaoDiaria = ({
  apontamentos,
  ordens,
  dias = 7,
  agoraMs = Date.now(),
}: {
  apontamentos: ApontamentoMES[];
  /** Com as OPs, conta só peças prontas (última etapa de cada OP). */
  ordens?: OrdemProducao[];
  dias?: number;
  agoraMs?: number;
}): RitmoDiarioItem[] => {
  const resultado: RitmoDiarioItem[] = [];
  const baseDate = new Date(agoraMs);
  baseDate.setHours(0, 0, 0, 0);
  const base = ordens ? apontamentosDePecasProntas(apontamentos, ordens) : apontamentos;

  for (let offset = dias - 1; offset >= 0; offset--) {
    const d = new Date(baseDate.getTime() - offset * 86400000);
    const dataIso = dataLocalIso(d);
    const isToday = offset === 0;
    const label = isToday ? 'Hoje' : DIAS_SEMANA_PT[d.getDay()];

    const doDia = base.filter((a) => {
      if (a.status !== 'Concluido' || a.validacaoStatus === 'Rejeitado') return false;
      const ms = Date.parse(a.dataHoraFim || a.dataHoraInicio || '');
      return !Number.isNaN(ms) && dataLocalIso(new Date(ms)) === dataIso;
    });

    const pecasBoas = doDia.reduce((acc, a) => acc + (a.qtdBoas || 0), 0);

    resultado.push({
      dataIso,
      label,
      isToday,
      pecasBoas,
      apontamentosConcluidos: doDia.length,
    });
  }

  return resultado;
};

const diffMinutosIntervalo = (inicioIso: string, fimIso?: string, fallbackAgoraMs = Date.now()): number => {
  const ini = Date.parse(inicioIso);
  if (Number.isNaN(ini)) return 0;
  const fim = fimIso ? Date.parse(fimIso) : fallbackAgoraMs;
  if (Number.isNaN(fim)) return 0;
  return Math.max(0, (fim - ini) / 60000);
};

const matchesDateRange = (isoDate: string | undefined, dataInicio?: string, dataFim?: string): boolean => {
  if (!isoDate) return !dataInicio && !dataFim;
  const d = isoDate.slice(0, 10);
  if (dataInicio && d < dataInicio) return false;
  if (dataFim && d > dataFim) return false;
  return true;
};

export const calcularOeePorMaquina = ({
  centros,
  paradas,
  apontamentos,
  ordens,
  metaOeePadrao = 85,
  filtroMaquina,
  dataInicio,
  dataFim,
  agoraMs = Date.now(),
}: {
  centros: CentroTrabalho[];
  paradas: ParadaMaquina[];
  apontamentos: ApontamentoMES[];
  ordens: OrdemProducao[];
  metaOeePadrao?: number;
  filtroMaquina?: string;
  dataInicio?: string;
  dataFim?: string;
  agoraMs?: number;
}): RelatorioOeeMaquinaItem[] => {
  const etapaTempoMap = new Map<string, number>();
  ordens.forEach((op) => {
    (op.etapas || []).forEach((et) => {
      etapaTempoMap.set(`${op.id}::${et.numeroEtapa}`, et.tempoCicloMinutos || 15);
    });
  });

  const centrosAlvo = filtroMaquina
    ? centros.filter((c) => c.codigo === filtroMaquina)
    : centros;

  return centrosAlvo.map((c) => {
    const capHorasDia = Math.max(1, Number(c.capacidadeHorasDia || 8));
    const aps = apontamentos.filter(
      (a) =>
        a.codigoMaquina === c.codigo &&
        a.status === 'Concluido' &&
        a.validacaoStatus !== 'Rejeitado' &&
        matchesDateRange(a.dataHoraInicio, dataInicio, dataFim)
    );
    const pars = paradas.filter(
      (p) =>
        p.codigoMaquina === c.codigo &&
        matchesDateRange(p.dataHoraInicio, dataInicio, dataFim)
    );

    const pecasBoas = aps.reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
    const refugo = aps.reduce((acc, a) => acc + (a.refugo || 0), 0);
    const minutosTrabalhados = Math.round(
      aps.reduce((acc, a) => acc + diffMinutosIntervalo(a.dataHoraInicio, a.dataHoraFim, agoraMs), 0)
    );
    const minutosParados = Math.round(
      pars.reduce((acc, p) => acc + diffMinutosIntervalo(p.dataHoraInicio, p.dataHoraFim, agoraMs), 0)
    );

    const tempoPlanejadoMin = Math.max(capHorasDia * 60, minutosTrabalhados + minutosParados);
    const paradaAtivaAgora = pars.some((p) => p.status === 'Ativa');
    let disponibilidade =
      tempoPlanejadoMin > 0
        ? Math.max(0, Math.min(100, Math.round(((tempoPlanejadoMin - minutosParados) / tempoPlanejadoMin) * 100)))
        : 100;
    if (paradaAtivaAgora && minutosParados === 0) {
      disponibilidade = Math.min(disponibilidade, 85);
    }

    const minutosIdeais = aps.reduce((acc, a) => {
      const ciclo = etapaTempoMap.get(`${a.numOp}::${a.numeroEtapa}`) ?? 15;
      return acc + ((a.qtdBoas || 0) + (a.refugo || 0)) * ciclo;
    }, 0);
    const performance =
      minutosTrabalhados > 0 && minutosIdeais > 0
        ? Math.max(1, Math.min(100, Math.round((minutosIdeais / minutosTrabalhados) * 100)))
        : Math.max(1, Math.min(100, Math.round(c.eficiencia || 90)));

    const totalPecas = pecasBoas + refugo;
    const qualidade =
      totalPecas > 0 ? Math.round((pecasBoas / totalPecas) * 100) : 100;

    const oee = Math.round((disponibilidade * performance * qualidade) / 10000);

    return {
      codigoMaquina: c.codigo,
      nomeMaquina: c.nome,
      capacidadeHorasDia: capHorasDia,
      disponibilidade,
      performance,
      qualidade,
      oee,
      pecasBoas,
      refugo,
      minutosTrabalhados,
      minutosParados,
      metaOee: metaOeePadrao,
      temProducao: aps.length > 0,
    };
  });
};

export const calcularParetoParadas = ({
  paradas,
  filtroMaquina,
  dataInicio,
  dataFim,
  agoraMs = Date.now(),
}: {
  paradas: ParadaMaquina[];
  filtroMaquina?: string;
  dataInicio?: string;
  dataFim?: string;
  agoraMs?: number;
}): RelatorioParetoParadaItem[] => {
  const filtradas = paradas.filter((p) => {
    if (filtroMaquina && p.codigoMaquina !== filtroMaquina) return false;
    return matchesDateRange(p.dataHoraInicio, dataInicio, dataFim);
  });

  const porMotivo = new Map<string, { ocorrencias: number; minutos: number }>();
  filtradas.forEach((p) => {
    const min = diffMinutosIntervalo(p.dataHoraInicio, p.dataHoraFim, agoraMs);
    const prev = porMotivo.get(p.motivo) || { ocorrencias: 0, minutos: 0 };
    porMotivo.set(p.motivo, {
      ocorrencias: prev.ocorrencias + 1,
      minutos: prev.minutos + min,
    });
  });

  const ordenados = Array.from(porMotivo.entries())
    .map(([motivo, v]) => ({
      motivo,
      ocorrencias: v.ocorrencias,
      minutosPerdidos: Math.round(v.minutos * 10) / 10,
    }))
    .sort((a, b) => b.minutosPerdidos - a.minutosPerdidos);

  const totalMin = ordenados.reduce((acc, item) => acc + item.minutosPerdidos, 0);
  let acumulado = 0;

  return ordenados.map((item) => {
    const pct = totalMin > 0 ? Math.round((item.minutosPerdidos / totalMin) * 1000) / 10 : 0;
    acumulado = Math.min(100, Math.round((acumulado + pct) * 10) / 10);
    return {
      ...item,
      percentualIsolado: pct,
      percentualAcumulado: acumulado,
    };
  });
};

export const calcularAgingOps = ({
  ordens,
  apontamentos,
  apenasAbertas = false,
  agoraMs = Date.now(),
}: {
  ordens: OrdemProducao[];
  apontamentos: ApontamentoMES[];
  apenasAbertas?: boolean;
  agoraMs?: number;
}): RelatorioAgingOpItem[] => {
  const hojeStr = new Date(agoraMs).toISOString().split('T')[0];

  return ordens
    .filter((o) => (!apenasAbertas ? true : o.status !== 'concluido'))
    .map((o) => {
      const iniMs = Date.parse(o.dataInicio);
      const diasAberta = Number.isNaN(iniMs)
        ? 0
        : Math.max(0, Math.floor((agoraMs - iniMs) / 86400000));

      const etapas = o.etapas || [];
      const ultimaEtapa = etapas.length > 0 ? etapas[etapas.length - 1] : null;
      const boasFinal = ultimaEtapa
        ? apontamentos
            .filter(
              (a) =>
                a.numOp === o.id &&
                a.numeroEtapa === ultimaEtapa.numeroEtapa &&
                a.status === 'Concluido' &&
                a.validacaoStatus !== 'Rejeitado'
            )
            .reduce((acc, a) => acc + (a.qtdBoas || 0), 0)
        : Math.round((o.progresso / 100) * o.quantidade);

      const produzidas = o.status === 'concluido' ? Math.max(o.quantidade, boasFinal) : boasFinal;
      const saldo = Math.max(0, o.quantidade - produzidas);
      const atrasada =
        o.status !== 'concluido' &&
        Boolean(o.previsaoEntrega) &&
        String(o.previsaoEntrega) < hojeStr;

      return {
        opId: o.id,
        produto: o.produto,
        numeroDesenho: o.numeroDesenho || '-',
        status: o.status,
        dataInicio: o.dataInicio,
        previsaoEntrega: o.previsaoEntrega,
        diasAberta,
        atrasada,
        meta: o.quantidade,
        produzidas,
        saldo,
        progresso: o.progresso,
      };
    })
    .sort((a, b) => b.diasAberta - a.diasAberta);
};

export const calcularProdutividadeOperadores = ({
  operadores,
  apontamentos,
  filtroOperador,
  filtroMaquina,
  dataInicio,
  dataFim,
  agoraMs = Date.now(),
}: {
  operadores: OperadorMES[];
  apontamentos: ApontamentoMES[];
  filtroOperador?: string;
  filtroMaquina?: string;
  dataInicio?: string;
  dataFim?: string;
  agoraMs?: number;
}): RelatorioProdutividadeOperadorItem[] => {
  const opMap = new Map<string, { nome: string; turno: string }>();
  operadores.forEach((op) => {
    opMap.set(op.matricula, { nome: op.nome, turno: op.turno });
  });

  const statsMap = new Map<
    string,
    {
      nome: string;
      turno: string;
      totalApontamentos: number;
      minutos: number;
      pecasBoas: number;
      refugo: number;
    }
  >();

  operadores.forEach((op) => {
    if (filtroOperador && op.matricula !== filtroOperador) return;
    statsMap.set(op.matricula, {
      nome: op.nome,
      turno: op.turno,
      totalApontamentos: 0,
      minutos: 0,
      pecasBoas: 0,
      refugo: 0,
    });
  });

  apontamentos.forEach((a) => {
    if (a.status !== 'Concluido' || a.validacaoStatus === 'Rejeitado') return;
    if (filtroOperador && a.operadorMatricula !== filtroOperador) return;
    if (filtroMaquina && a.codigoMaquina !== filtroMaquina) return;
    if (!matchesDateRange(a.dataHoraInicio, dataInicio, dataFim)) return;

    const meta = opMap.get(a.operadorMatricula);
    const cur = statsMap.get(a.operadorMatricula) || {
      nome: meta?.nome || a.operadorNome,
      turno: meta?.turno || 'Turno A',
      totalApontamentos: 0,
      minutos: 0,
      pecasBoas: 0,
      refugo: 0,
    };

    cur.totalApontamentos += 1;
    cur.minutos += diffMinutosIntervalo(a.dataHoraInicio, a.dataHoraFim, agoraMs);
    cur.pecasBoas += a.qtdBoas || 0;
    cur.refugo += a.refugo || 0;
    statsMap.set(a.operadorMatricula, cur);
  });

  return Array.from(statsMap.entries())
    .map(([matricula, s]) => {
      const total = s.pecasBoas + s.refugo;
      const taxaQualidade = total > 0 ? Math.round((s.pecasBoas / total) * 1000) / 10 : 100;
      const horas = s.minutos / 60;
      const pecasPorHora =
        horas > 0 ? Math.round((s.pecasBoas / horas) * 10) / 10 : s.pecasBoas;
      return {
        matricula,
        nome: s.nome,
        turno: s.turno,
        totalApontamentos: s.totalApontamentos,
        minutosTrabalhados: Math.round(s.minutos),
        pecasBoas: s.pecasBoas,
        refugo: s.refugo,
        taxaQualidade,
        pecasPorHora,
      };
    })
    .sort((a, b) => b.pecasBoas - a.pecasBoas);
};

export const filtrarPaginarApontamentosHistorico = ({
  apontamentos,
  busca,
  operador,
  maquina,
  status,
  dataInicio,
  dataFim,
  page = 1,
  pageSize = 20,
}: {
  apontamentos: ApontamentoMES[];
  busca?: string;
  operador?: string;
  maquina?: string;
  status?: string;
  dataInicio?: string;
  dataFim?: string;
  page?: number;
  pageSize?: number;
}): HistoricoApontamentosPage => {
  const termo = (busca || '').trim().toLowerCase();

  const filtrados = apontamentos.filter((a) => {
    if (operador && a.operadorMatricula !== operador) return false;
    if (maquina && a.codigoMaquina !== maquina) return false;
    if (status) {
      if (status === 'Pendente' || status === 'Rejeitado' || status === 'Aprovado') {
        if ((a.validacaoStatus || 'Aprovado') !== status) return false;
      } else if (a.status !== status) {
        return false;
      }
    }
    if (!matchesDateRange(a.dataHoraInicio, dataInicio, dataFim)) return false;
    if (termo) {
      const hay = `${a.numOp} ${a.operadorNome} ${a.operadorMatricula} ${a.codigoMaquina} ${a.descricaoEtapa}`.toLowerCase();
      if (!hay.includes(termo)) return false;
    }
    return true;
  });

  const safeSize = Math.max(1, Math.min(100, pageSize));
  const total = filtrados.length;
  const totalPages = Math.max(1, Math.ceil(total / safeSize));
  const safePage = Math.max(1, Math.min(totalPages, page));
  const start = (safePage - 1) * safeSize;

  return {
    items: filtrados.slice(start, start + safeSize),
    total,
    page: safePage,
    pageSize: safeSize,
    totalPages,
  };
};


/**
 * Tempo de ciclo (min/pç) da próxima etapa que espera nesta máquina, nas OPs
 * ainda não concluídas (ordem da lista de OPs). Usado para a meta do Andon
 * quando a máquina está livre. null = nenhuma etapa aguardando.
 */
export const cicloProximaEtapaDaMaquina = (
  codigoMaquina: string,
  ordens: OrdemProducao[]
): number | null => {
  for (const op of ordens) {
    if (op.status === 'concluido') continue;
    const et = (op.etapas || []).find(
      (e) => e.codigoMaquinaPadrao === codigoMaquina && e.statusExecucao !== 'Concluída' && e.tempoCicloMinutos > 0
    );
    if (et) return et.tempoCicloMinutos;
  }
  return null;
};
