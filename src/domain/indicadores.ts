import {
  ApontamentoMES,
  CentroTrabalho,
  OrdemProducao,
  ParadaMaquina,
} from '../types';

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
    (a) => a.status === 'Concluido' && a.qtdBoas !== null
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

  return {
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

export const calcularRitmoProducaoDiaria = ({
  apontamentos,
  dias = 7,
  agoraMs = Date.now(),
}: {
  apontamentos: ApontamentoMES[];
  dias?: number;
  agoraMs?: number;
}): RitmoDiarioItem[] => {
  const resultado: RitmoDiarioItem[] = [];
  const baseDate = new Date(agoraMs);
  baseDate.setHours(0, 0, 0, 0);

  for (let offset = dias - 1; offset >= 0; offset--) {
    const d = new Date(baseDate.getTime() - offset * 86400000);
    const dataIso = d.toISOString().split('T')[0];
    const isToday = offset === 0;
    const label = isToday ? 'Hoje' : DIAS_SEMANA_PT[d.getDay()];

    const doDia = apontamentos.filter((a) => {
      if (a.status !== 'Concluido') return false;
      const refIso = (a.dataHoraFim || a.dataHoraInicio || '').slice(0, 10);
      return refIso === dataIso;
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
