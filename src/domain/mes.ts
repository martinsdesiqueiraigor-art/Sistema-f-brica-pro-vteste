import {
  ApontamentoMES,
  EtapaExecucaoOP,
  OperadorMES,
  OrdemProducao,
  ParadaMaquina,
  PrioridadeOrdem,
  ReservaMaterialOP,
  RoteiroProduto,
  StatusOrdem,
} from '../types';

export interface BloqueioEtapaResult {
  bloqueada: boolean;
  motivo: string | null;
  pecasLiberadas: number;
  etapaAnteriorNumero: number | null;
  etapaAnteriorStatus: 'Pendente' | 'Em Execução' | 'Concluída' | null;
}

export interface LimiteMaximoApontamentoResult {
  maximo: number;
  origem: string;
  etapaAnteriorNumero: number | null;
}

export interface DetalheFilhaLiberacao {
  opId: string;
  produto: string;
  metaTotal: number;
  fatorPorUnidade: number;
  boasFinalizadas: number;
  jogosPossiveis: number;
  status: StatusOrdem;
}

export interface LiberacaoMontagemResult {
  ehMontagemPai: boolean;
  modo: 'jogo_completo' | 'estrito_100';
  liberada: boolean;
  qtdJogosLiberados: number;
  totalFilhas: number;
  filhasConcluidas: number;
  motivoBloqueio: string | null;
  detalhesFilhas: DetalheFilhaLiberacao[];
}

export interface ResumoEtapaComPecas {
  id: number;
  numeroEtapa: number;
  descricaoEtapa: string;
  codigoMaquinaPadrao: string;
  tempoCicloMinutos: number;
  meta: number;
  boas: number;
  refugo: number;
  processadas: number;
  saldo: number;
  statusExecucao: 'Pendente' | 'Em Execução' | 'Concluída';
  emExecucao: boolean;
  operadorAtivo?: string;
}

export const getResumoEtapasComPecas = (
  op: OrdemProducao,
  apontamentos: ApontamentoMES[]
): ResumoEtapaComPecas[] => {
  const etapas = op.etapas || [];
  return etapas.map((et) => {
    const apsEtapa = apontamentos.filter(
      (a) => a.numOp === op.id && a.numeroEtapa === et.numeroEtapa
    );
    const concluidos = apsEtapa.filter(
      (a) => a.status === 'Concluido' && a.validacaoStatus !== 'Rejeitado'
    );
    const ativo = apsEtapa.find((a) => a.status === 'Ativo');

    const boas = concluidos.reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
    const refugo = concluidos.reduce((acc, a) => acc + (a.refugo || 0), 0);
    const processadas = boas + refugo;

    return {
      id: et.id,
      numeroEtapa: et.numeroEtapa,
      descricaoEtapa: et.descricaoEtapa,
      codigoMaquinaPadrao: et.codigoMaquinaPadrao,
      tempoCicloMinutos: et.tempoCicloMinutos,
      meta: op.quantidade,
      boas,
      refugo,
      processadas,
      saldo: et.saldoResidual,
      statusExecucao: et.statusExecucao,
      emExecucao: Boolean(ativo) || et.statusExecucao === 'Em Execução',
      operadorAtivo: ativo?.operadorNome,
    };
  });
};

export const getLiberacaoMontagemStatus = (
  opPai: OrdemProducao,
  ordens: OrdemProducao[],
  apontamentos: ApontamentoMES[]
): LiberacaoMontagemResult => {
  const modo = opPai.modoLiberacaoMontagem || 'jogo_completo';
  const filhas = ordens.filter((o) => o.opPaiId === opPai.id);

  if (opPai.tipoOp !== 'pai_montagem' || filhas.length === 0) {
    return {
      ehMontagemPai: false,
      modo,
      liberada: true,
      qtdJogosLiberados: opPai.quantidade,
      totalFilhas: 0,
      filhasConcluidas: 0,
      motivoBloqueio: null,
      detalhesFilhas: [],
    };
  }

  const detalhesFilhas: DetalheFilhaLiberacao[] = filhas.map((f) => {
    const fator = Math.max(0.0001, f.quantidade / Math.max(1, opPai.quantidade));
    const etapasFilha = f.etapas || [];
    const ultimaEtapa = etapasFilha.length > 0 ? etapasFilha[etapasFilha.length - 1] : null;
    let boasFinalizadas = ultimaEtapa
      ? apontamentos
          .filter(
            (a) =>
              a.numOp === f.id &&
              a.numeroEtapa === ultimaEtapa.numeroEtapa &&
              a.status === 'Concluido' &&
              a.validacaoStatus !== 'Rejeitado'
          )
          .reduce((acc, a) => acc + (a.qtdBoas || 0), 0)
      : 0;

    if (boasFinalizadas === 0 && f.status === 'concluido') {
      boasFinalizadas = f.quantidade;
    }

    const jogosPossiveis = Math.floor(boasFinalizadas / fator);
    return {
      opId: f.id,
      produto: f.produto,
      metaTotal: f.quantidade,
      fatorPorUnidade: Number(fator.toFixed(4)),
      boasFinalizadas,
      jogosPossiveis,
      status: f.status,
    };
  });

  const filhasConcluidas = filhas.filter((f) => f.status === 'concluido').length;
  const todasConcluidas = filhasConcluidas === filhas.length;
  const jogosMinimosFilhas = Math.min(
    opPai.quantidade,
    ...detalhesFilhas.map((d) => d.jogosPossiveis)
  );

  if (modo === 'estrito_100') {
    const liberada = todasConcluidas;
    return {
      ehMontagemPai: true,
      modo,
      liberada,
      qtdJogosLiberados: liberada ? opPai.quantidade : 0,
      totalFilhas: filhas.length,
      filhasConcluidas,
      motivoBloqueio: liberada
        ? null
        : `Montagem Final bloqueada (Modo Estrito 100%): ${filhasConcluidas}/${filhas.length} OPs filhas concluídas.`,
      detalhesFilhas,
    };
  }

  // Modo 'jogo_completo'
  const liberada = jogosMinimosFilhas > 0;
  // Lista todas as filhas que ainda não têm peça pronta (só o número, para caber na tela).
  const gargalo = detalhesFilhas
    .filter((d) => d.jogosPossiveis === 0)
    .map((d) => d.opId)
    .join(', ');

  return {
    ehMontagemPai: true,
    modo,
    liberada,
    qtdJogosLiberados: jogosMinimosFilhas,
    totalFilhas: filhas.length,
    filhasConcluidas,
    motivoBloqueio: liberada
      ? null
      : `Aguardando 1º jogo completo das OPs filhas para liberar montagem. Faltam peças prontas em: ${gargalo || 'componentes em fabricação'}.`,
    detalhesFilhas,
  };
};

export const getEtapaBloqueioStatus = (
  op: OrdemProducao,
  et: EtapaExecucaoOP,
  apontamentos: ApontamentoMES[],
  ordens: OrdemProducao[] = []
): BloqueioEtapaResult => {
  if (op.tipoOp === 'pai_montagem' && ordens.length > 0) {
    const lib = getLiberacaoMontagemStatus(op, ordens, apontamentos);
    if (lib.ehMontagemPai && !lib.liberada) {
      return {
        bloqueada: true,
        motivo: lib.motivoBloqueio,
        pecasLiberadas: 0,
        etapaAnteriorNumero: null,
        etapaAnteriorStatus: null,
      };
    }
  }

  const idx = op.etapas?.findIndex((e) => e.numeroEtapa === et.numeroEtapa) ?? -1;
  if (idx <= 0) {
    const tetoFilhas =
      op.tipoOp === 'pai_montagem' && ordens.length > 0
        ? getLiberacaoMontagemStatus(op, ordens, apontamentos).qtdJogosLiberados
        : op.quantidade;
    return {
      bloqueada: false,
      motivo: null,
      pecasLiberadas: tetoFilhas,
      etapaAnteriorNumero: null,
      etapaAnteriorStatus: null,
    };
  }

  const etapaAnterior = op.etapas![idx - 1];
  if (etapaAnterior.statusExecucao === 'Pendente') {
    return {
      bloqueada: true,
      motivo: `Aguardando início da Etapa ${etapaAnterior.numeroEtapa} (${etapaAnterior.descricaoEtapa})`,
      pecasLiberadas: 0,
      etapaAnteriorNumero: etapaAnterior.numeroEtapa,
      etapaAnteriorStatus: 'Pendente',
    };
  }

  const boasAnterior = apontamentos
    .filter(
      (a) =>
        a.numOp === op.id &&
        a.numeroEtapa === etapaAnterior.numeroEtapa &&
        a.status === 'Concluido' &&
        a.validacaoStatus !== 'Rejeitado'
    )
    .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);

  return {
    bloqueada: false,
    motivo: null,
    pecasLiberadas: boasAnterior > 0 ? boasAnterior : op.quantidade,
    etapaAnteriorNumero: etapaAnterior.numeroEtapa,
    etapaAnteriorStatus: etapaAnterior.statusExecucao,
  };
};

export const getLimiteMaximoApontamento = (
  ap: Pick<ApontamentoMES, 'id' | 'numOp' | 'numeroEtapa'>,
  ordens: OrdemProducao[],
  apontamentos: ApontamentoMES[]
): LimiteMaximoApontamentoResult => {
  const op = ordens.find((o) => o.id === ap.numOp);
  const idx = op?.etapas?.findIndex((e) => e.numeroEtapa === ap.numeroEtapa) ?? -1;

  const jaConcluido = apontamentos
    .filter(
      (a) =>
        a.numOp === ap.numOp &&
        a.numeroEtapa === ap.numeroEtapa &&
        a.status === 'Concluido' &&
        a.validacaoStatus !== 'Rejeitado' &&
        a.id !== ap.id
    )
    .reduce((acc, a) => acc + (a.qtdBoas || 0) + (a.refugo || 0), 0);

  const liberacaoPai =
    op && op.tipoOp === 'pai_montagem'
      ? getLiberacaoMontagemStatus(op, ordens, apontamentos)
      : null;

  const aplicarTetoPai = (maxBase: number, origemBase: string) => {
    if (!liberacaoPai || !liberacaoPai.ehMontagemPai) {
      return { maximo: maxBase, origem: origemBase };
    }
    const saldoPelosFilhos = Math.max(0, liberacaoPai.qtdJogosLiberados - jaConcluido);
    if (saldoPelosFilhos < maxBase) {
      return {
        maximo: saldoPelosFilhos,
        origem: `Jogos completos concluídos nas OPs filhas (${liberacaoPai.qtdJogosLiberados} cj)`,
      };
    }
    return { maximo: maxBase, origem: origemBase };
  };

  if (idx <= 0) {
    const boasJaConcluidas = apontamentos
      .filter(
        (a) =>
          a.numOp === ap.numOp &&
          a.numeroEtapa === ap.numeroEtapa &&
          a.status === 'Concluido' &&
          a.validacaoStatus !== 'Rejeitado' &&
          a.id !== ap.id
      )
      .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
    const maxBoas = Math.max(0, (op?.quantidade || 0) - boasJaConcluidas);
    const maxBase = maxBoas + Math.max(15, op?.quantidade || 15);
    const { maximo, origem } = aplicarTetoPai(maxBase, `Meta da OP (${op?.quantidade || 0} peças) + Tolerância Barra/Refugo`);
    return {
      maximo,
      origem,
      etapaAnteriorNumero: null,
    };
  }

  const etapaAnterior = op!.etapas![idx - 1];
  const boasAnterior = apontamentos
    .filter(
      (a) =>
        a.numOp === ap.numOp &&
        a.numeroEtapa === etapaAnterior.numeroEtapa &&
        a.status === 'Concluido' &&
        a.validacaoStatus !== 'Rejeitado'
    )
    .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);

  const maxBase =
    etapaAnterior.statusExecucao === 'Concluída' || boasAnterior > 0
      ? Math.max(0, boasAnterior - jaConcluido)
      : Math.max(0, (op?.quantidade || 0) - jaConcluido);

  const origemBase =
    boasAnterior > 0
      ? `Peças Boas Aprovadas na Etapa ${etapaAnterior.numeroEtapa} (${boasAnterior} peças)`
      : `Lote da OP em Fluxo Contínuo (${op?.quantidade || 0} peças)`;

  const { maximo, origem } = aplicarTetoPai(maxBase, origemBase);

  return {
    maximo,
    origem,
    etapaAnteriorNumero: etapaAnterior.numeroEtapa,
  };
};

export const validarInicioProducao = ({
  numOp,
  numeroEtapa,
  codigoMaquina,
  operadorAtivo,
  ordens,
  apontamentos,
  paradas,
}: {
  numOp: string;
  numeroEtapa: number;
  codigoMaquina: string;
  operadorAtivo: OperadorMES;
  ordens: OrdemProducao[];
  apontamentos: ApontamentoMES[];
  paradas: ParadaMaquina[];
}):
  | {
      ok: true;
      op: OrdemProducao;
      etapaAtual: EtapaExecucaoOP;
      multiMaquinaAviso?: string;
    }
  | {
      ok: false;
      mensagem: string;
    } => {
  const maquinaParada = paradas.find(
    (p) => p.codigoMaquina === codigoMaquina && p.status === 'Ativa'
  );
  if (maquinaParada) {
    return {
      ok: false,
      mensagem: `Máquina ${codigoMaquina} está parada no momento por: ${maquinaParada.motivo}! Retome a máquina antes de apontar.`,
    };
  }

  const maquinaOcupada = apontamentos.find(
    (a) => a.codigoMaquina === codigoMaquina && a.status === 'Ativo'
  );
  if (maquinaOcupada) {
    return {
      ok: false,
      mensagem: `Máquina ${codigoMaquina} já está ocupada na OP ${maquinaOcupada.numOp} (Etapa ${maquinaOcupada.numeroEtapa} - Operador: ${maquinaOcupada.operadorNome})!`,
    };
  }

  const tarefasAtivasOperador = apontamentos.filter(
    (a) => a.operadorMatricula === operadorAtivo.matricula && a.status === 'Ativo'
  );
  const multiMaquinaAviso =
    tarefasAtivasOperador.length > 0
      ? `ℹ️ Modo Multi-Máquina: Operador ${operadorAtivo.nome} agora possui ${tarefasAtivasOperador.length + 1} atividades simultâneas ativas.`
      : undefined;

  const op = ordens.find((o) => o.id === numOp);
  if (!op) {
    return { ok: false, mensagem: 'Ordem de Produção não encontrada.' };
  }

  const etapas = op.etapas || [];
  const etapaIndex = etapas.findIndex((e) => e.numeroEtapa === numeroEtapa);
  if (etapaIndex === -1) {
    return {
      ok: false,
      mensagem: `Etapa ${numeroEtapa} não foi localizada no roteiro da OP ${numOp}.`,
    };
  }

  const etapaAtual = etapas[etapaIndex];
  if (etapaAtual.statusExecucao === 'Concluída' || etapaAtual.saldoResidual <= 0) {
    return {
      ok: false,
      mensagem: `A Etapa ${numeroEtapa} (${etapaAtual.descricaoEtapa}) já está 100% concluída com saldo residual zero!`,
    };
  }

  if (op.tipoOp === 'pai_montagem') {
    const liberacao = getLiberacaoMontagemStatus(op, ordens, apontamentos);
    if (liberacao.ehMontagemPai) {
      if (!liberacao.liberada) {
        return {
          ok: false,
          mensagem: `${liberacao.motivoBloqueio}`,
        };
      }
      if (liberacao.modo === 'jogo_completo') {
        const jaApontadoEtapa = apontamentos
          .filter(
            (a) =>
              a.numOp === op.id &&
              a.numeroEtapa === numeroEtapa &&
              a.status === 'Concluido' &&
              a.validacaoStatus !== 'Rejeitado'
          )
          .reduce((acc, a) => acc + (a.qtdBoas || 0) + (a.refugo || 0), 0);
        if (liberacao.qtdJogosLiberados <= jaApontadoEtapa) {
          return {
            ok: false,
            mensagem: `Montagem bloqueada: você já apontou ${jaApontadoEtapa} cj nesta etapa e há ${liberacao.qtdJogosLiberados} jogo(s) completo(s) liberado(s) pelas OPs filhas.`,
          };
        }
      }
    }
  }

  if (etapaIndex > 0) {
    const etapaAnterior = etapas[etapaIndex - 1];
    if (etapaAnterior.statusExecucao === 'Pendente') {
      return {
        ok: false,
        mensagem: `Etapa ${numeroEtapa} Bloqueada: A Etapa anterior ${etapaAnterior.numeroEtapa} (${etapaAnterior.descricaoEtapa}) ainda está 'Pendente'. Inicie a etapa anterior antes de iniciar esta etapa!`,
      };
    }
  }

  return { ok: true, op, etapaAtual, multiMaquinaAviso };
};

export const validarFechamentoApontamento = ({
  apontamento,
  qtdBoas,
  refugo,
  motivoRefugo,
  ordens,
  apontamentos,
}: {
  apontamento: ApontamentoMES;
  qtdBoas: number;
  refugo: number;
  motivoRefugo?: string;
  ordens: OrdemProducao[];
  apontamentos: ApontamentoMES[];
}):
  | {
      ok: true;
      op: OrdemProducao;
      etapas: EtapaExecucaoOP[];
      etapaIndex: number;
    }
  | {
      ok: false;
      nivel: 'error' | 'warning';
      mensagem: string;
    } => {
  if (qtdBoas < 0 || refugo < 0) {
    return {
      ok: false,
      nivel: 'error',
      mensagem: 'Quantidades de peças boas e refugos não podem ser negativas.',
    };
  }

  if (refugo > 0 && (!motivoRefugo || motivoRefugo.trim() === '')) {
    return {
      ok: false,
      nivel: 'warning',
      mensagem: 'Motivo do refugo é obrigatório para garantir o controle de qualidade e rastreabilidade.',
    };
  }

  const op = ordens.find((o) => o.id === apontamento.numOp);
  if (!op) {
    return { ok: false, nivel: 'error', mensagem: 'Ordem de Produção não encontrada.' };
  }

  if (op.tipoOp === 'pai_montagem') {
    const liberacao = getLiberacaoMontagemStatus(op, ordens, apontamentos);
    if (liberacao.ehMontagemPai && !liberacao.liberada) {
      return {
        ok: false,
        nivel: 'error',
        mensagem: `${liberacao.motivoBloqueio}`,
      };
    }
  }

  const etapas = op.etapas || [];
  const etapaIndex = etapas.findIndex((e) => e.numeroEtapa === apontamento.numeroEtapa);
  const etapaAtual = etapaIndex !== -1 ? etapas[etapaIndex] : null;

  if (etapaIndex <= 0) {
    const boasJaConcluidas = apontamentos
      .filter(
        (a) =>
          a.numOp === apontamento.numOp &&
          a.numeroEtapa === apontamento.numeroEtapa &&
          a.status === 'Concluido' &&
          a.validacaoStatus !== 'Rejeitado' &&
          a.id !== apontamento.id
      )
      .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
    const maxBoasPermitidas = Math.max(0, op.quantidade - boasJaConcluidas);
    if (qtdBoas > maxBoasPermitidas) {
      return {
        ok: false,
        nivel: 'error',
        mensagem: `Quantidade de peças boas (${qtdBoas}) excede o saldo restante da OP (${maxBoasPermitidas} peças).`,
      };
    }
  } else if (etapaAtual) {
    const limite = getLimiteMaximoApontamento(apontamento, ordens, apontamentos);
    const totalApontandoAgora = qtdBoas + refugo;

    if (totalApontandoAgora > limite.maximo) {
      return {
        ok: false,
        nivel: 'error',
        mensagem: `Apontamento Bloqueado: Quantidade informada (${totalApontandoAgora}) ultrapassa o limite disponível (${limite.maximo} peças - ${limite.origem}).`,
      };
    }
  }

  return { ok: true, op, etapas, etapaIndex };
};

export const gerarEtapasDaOp = ({
  produtoId,
  produtoNome,
  quantidade,
  roteiros,
  baseTimestamp = Date.now(),
}: {
  produtoId?: number;
  produtoNome: string;
  quantidade: number;
  roteiros: RoteiroProduto[];
  baseTimestamp?: number;
}): EtapaExecucaoOP[] => {
  const roteiroCorrespondente = roteiros.find(
    (r) =>
      r.produtoId === produtoId ||
      r.produtoNome.toLowerCase() === produtoNome.toLowerCase()
  );

  if (roteiroCorrespondente && roteiroCorrespondente.componentes.length > 0) {
    const etapasGeradas: EtapaExecucaoOP[] = [];
    let etapaIndex = 10;
    roteiroCorrespondente.componentes.forEach((comp) => {
      comp.operacoes.forEach((op) => {
        etapasGeradas.push({
          id: baseTimestamp + etapaIndex,
          numeroEtapa: etapaIndex,
          descricaoEtapa: `${comp.nome}: ${op.titulo}`,
          codigoMaquinaPadrao: op.codigoMaquinaPadrao || 'CNC-01',
          tempoCicloMinutos: op.tempo || 20,
          saldoResidual: quantidade,
          statusExecucao: 'Pendente',
        });
        etapaIndex += 10;
      });
    });
    if (etapasGeradas.length > 0) return etapasGeradas;
  }

  return [
    {
      id: baseTimestamp + 10,
      numeroEtapa: 10,
      descricaoEtapa: 'Corte e Preparação de Matéria-Prima',
      codigoMaquinaPadrao: 'SR-01',
      tempoCicloMinutos: 15,
      saldoResidual: quantidade,
      statusExecucao: 'Pendente',
    },
    {
      id: baseTimestamp + 20,
      numeroEtapa: 20,
      descricaoEtapa: 'Torneamento e Mandrilamento de Precisão',
      codigoMaquinaPadrao: 'TR-01',
      tempoCicloMinutos: 25,
      saldoResidual: quantidade,
      statusExecucao: 'Pendente',
    },
    {
      id: baseTimestamp + 30,
      numeroEtapa: 30,
      descricaoEtapa: 'Usinagem CNC de Canais e Roscas',
      codigoMaquinaPadrao: 'CNC-01',
      tempoCicloMinutos: 20,
      saldoResidual: quantidade,
      statusExecucao: 'Pendente',
    },
    {
      id: baseTimestamp + 40,
      numeroEtapa: 40,
      descricaoEtapa: 'Montagem Hidráulica e Teste de Estanqueidade',
      codigoMaquinaPadrao: 'TST-01',
      tempoCicloMinutos: 30,
      saldoResidual: quantidade,
      statusExecucao: 'Pendente',
    },
  ];
};

export const recalcularOpAoEditarLote = ({
  ordem,
  dados,
  apontamentos,
}: {
  ordem: OrdemProducao;
  dados: {
    produto: string;
    produtoId?: number;
    serie: string;
    quantidade: number;
    dataInicio: string;
    previsaoEntrega?: string;
    status: StatusOrdem;
    operador: string;
    prioridade: PrioridadeOrdem;
    observacoes?: string;
    reservasMaterial?: ReservaMaterialOP[];
    statusEstoque?: 'Liberado' | 'Pendente de Matéria-Prima';
  };
  apontamentos: ApontamentoMES[];
}): {
  ordemAtualizada: OrdemProducao;
  houveReabertura: boolean;
  progressoFinal: number;
} => {
  let houveReabertura = false;
  const quantidadeAnterior = ordem.quantidade;
  const novaQuantidade = dados.quantidade;

  let etapasAtualizadas = ordem.etapas || [];
  if (etapasAtualizadas.length > 0) {
    etapasAtualizadas = etapasAtualizadas.map((et) => {
      const pecasProcessadas = apontamentos
        .filter(
          (a) =>
            a.numOp === ordem.id &&
            a.numeroEtapa === et.numeroEtapa &&
            a.status === 'Concluido' &&
            a.validacaoStatus !== 'Rejeitado'
        )
        .reduce((acc, a) => acc + (a.qtdBoas || 0) + (a.refugo || 0), 0);

      // Refugo das etapas anteriores nunca chega nesta etapa.
      const refugoAnterior = apontamentos
        .filter(
          (a) =>
            a.numOp === ordem.id &&
            a.numeroEtapa < et.numeroEtapa &&
            a.status === 'Concluido' &&
            a.validacaoStatus !== 'Rejeitado'
        )
        .reduce((acc, a) => acc + (a.refugo || 0), 0);

      const novoSaldo = Math.max(0, novaQuantidade - refugoAnterior - pecasProcessadas);

      let novoStatusExecucao: 'Pendente' | 'Em Execução' | 'Concluída' = et.statusExecucao;
      if (novoSaldo === 0) {
        novoStatusExecucao = 'Concluída';
      } else {
        const temApontamentoAtivo = apontamentos.some(
          (a) =>
            a.numOp === ordem.id &&
            a.numeroEtapa === et.numeroEtapa &&
            a.status === 'Ativo'
        );
        if (temApontamentoAtivo || pecasProcessadas > 0) {
          novoStatusExecucao = 'Em Execução';
        } else {
          novoStatusExecucao = 'Pendente';
        }
      }

      return {
        ...et,
        saldoResidual: novoSaldo,
        statusExecucao: novoStatusExecucao,
      };
    });
  }

  let novoProgresso = ordem.progresso;
  let novoStatus: StatusOrdem = dados.status;

  if (etapasAtualizadas.length > 0) {
    const etapaFinal = etapasAtualizadas[etapasAtualizadas.length - 1];
    const pecasEtapaFinal = apontamentos
      .filter(
        (a) =>
          a.numOp === ordem.id &&
          a.numeroEtapa === etapaFinal.numeroEtapa &&
          a.status === 'Concluido' &&
          a.validacaoStatus !== 'Rejeitado'
      )
      .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);

    novoProgresso = Math.min(
      100,
      Math.max(0, Math.round((pecasEtapaFinal / novaQuantidade) * 100))
    );

    const temSaldoResidual = etapasAtualizadas.some((e) => e.saldoResidual > 0);
    if (temSaldoResidual) {
      if (ordem.status === 'concluido' || dados.status === 'concluido') {
        novoStatus = pecasEtapaFinal > 0 ? 'producao' : 'planejado';
        houveReabertura = true;
      }
    } else {
      novoStatus = 'concluido';
      novoProgresso = 100;
    }
  } else if (novaQuantidade > quantidadeAnterior && ordem.status === 'concluido') {
    novoProgresso = Math.min(99, Math.round((quantidadeAnterior / novaQuantidade) * 100));
    novoStatus = 'producao';
    houveReabertura = true;
  }

  const primeiraEtapaComSaldo = etapasAtualizadas.find((e) => e.saldoResidual > 0);
  const novaEtapaAtual = primeiraEtapaComSaldo
    ? `Etapa ${primeiraEtapaComSaldo.numeroEtapa} - ${primeiraEtapaComSaldo.descricaoEtapa} (Saldo: ${primeiraEtapaComSaldo.saldoResidual} un)`
    : novoStatus === 'concluido'
    ? 'Concluída e Liberada'
    : ordem.etapaAtual;

  return {
    ordemAtualizada: {
      ...ordem,
      ...dados,
      quantidade: novaQuantidade,
      etapas: etapasAtualizadas,
      progresso: novoProgresso,
      status: novoStatus,
      etapaAtual: novaEtapaAtual,
      reservasMaterial: dados.reservasMaterial ?? ordem.reservasMaterial,
      statusEstoque: dados.statusEstoque ?? ordem.statusEstoque,
    },
    houveReabertura,
    progressoFinal: novoProgresso,
  };
};

export const calcularDuracaoMinutos = (
  inicioIso: string,
  fimMs: number = Date.now()
): number => {
  const inicioMs = Date.parse(inicioIso);
  if (Number.isNaN(inicioMs)) return 0;
  return Math.max(0, Math.floor((fimMs - inicioMs) / 60000));
};

export const exigeComentarioRetomada = (
  parada: Pick<ParadaMaquina, 'dataHoraInicio'>,
  minMinutos: number = 15,
  agoraMs: number = Date.now()
): boolean => {
  return calcularDuracaoMinutos(parada.dataHoraInicio, agoraMs) >= Math.max(1, minMinutos);
};

/** Data local (fuso do aparelho) no formato AAAA-MM-DD. */
export const dataLocalIso = (data: Date): string => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${data.getFullYear()}-${p(data.getMonth() + 1)}-${p(data.getDate())}`;
};

/**
 * Apontamentos concluídos do operador que terminaram hoje (dia local).
 * Usa o horário de fim: um apontamento iniciado em outro dia e fechado hoje
 * entra no histórico de hoje.
 */
export const apontamentosConcluidosHoje = (
  apontamentos: ApontamentoMES[],
  matricula: string,
  agoraMs: number = Date.now()
): ApontamentoMES[] => {
  const hoje = dataLocalIso(new Date(agoraMs));
  return apontamentos.filter((a) => {
    if (a.operadorMatricula !== matricula || a.status !== 'Concluido') return false;
    const ms = Date.parse(a.dataHoraFim || a.dataHoraInicio);
    return !Number.isNaN(ms) && dataLocalIso(new Date(ms)) === hoje;
  });
};

export interface ResumoExecucaoOp {
  /** Peças boas na última etapa (peças prontas) */
  pecasBoas: number;
  refugo: number;
  /** Peças que entraram na 1ª etapa (boas + refugo) */
  pecasIniciadas: number;
  /** Peças boas que ainda estão passando pelas etapas seguintes */
  emProcesso: number;
  /** % de peças iniciadas que não viraram refugo; null sem apontamento */
  rendimento: number | null;
  etapasConcluidas: number;
  totalEtapas: number;
  /** Etapa em execução ou próxima pendente; null se tudo concluído/sem roteiro */
  etapaAtual: string | null;
}

/** Resumo de execução de uma OP a partir dos apontamentos concluídos e não rejeitados. */
export const resumoExecucaoOp = (op: OrdemProducao, apontamentos: ApontamentoMES[]): ResumoExecucaoOp => {
  const validos = apontamentos.filter(
    (a) => a.numOp === op.id && a.status === 'Concluido' && a.validacaoStatus !== 'Rejeitado'
  );
  const etapas = op.etapas || [];
  const ultima = etapas.length > 0 ? etapas[etapas.length - 1].numeroEtapa : null;
  const pecasBoas = validos
    .filter((a) => (ultima !== null ? a.numeroEtapa === ultima : true))
    .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
  const refugo = validos.reduce((acc, a) => acc + (a.refugo || 0), 0);
  const primeira = etapas.length > 0 ? etapas[0].numeroEtapa : null;
  const daPrimeira = validos.filter((a) => (primeira !== null ? a.numeroEtapa === primeira : true));
  const pecasIniciadas = daPrimeira.reduce((acc, a) => acc + (a.qtdBoas || 0) + (a.refugo || 0), 0);
  const boasPrimeira = daPrimeira.reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
  const refugoDepois = validos
    .filter((a) => primeira !== null && a.numeroEtapa !== primeira)
    .reduce((acc, a) => acc + (a.refugo || 0), 0);
  const emProcesso = Math.max(0, boasPrimeira - refugoDepois - pecasBoas);
  const rendimento =
    pecasIniciadas > 0 ? Math.round(((pecasIniciadas - refugo) / pecasIniciadas) * 100) : null;
  const atual =
    etapas.find((e) => e.statusExecucao === 'Em Execução') ||
    etapas.find((e) => e.statusExecucao === 'Pendente');
  return {
    pecasBoas,
    refugo,
    pecasIniciadas,
    emProcesso,
    rendimento,
    etapasConcluidas: etapas.filter((e) => e.statusExecucao === 'Concluída').length,
    totalEtapas: etapas.length,
    etapaAtual: atual ? `Et.${atual.numeroEtapa} ${atual.descricaoEtapa}` : null,
  };
};

/**
 * Avisos mostrados antes de concluir uma OP manualmente (botão "Concluir").
 * Lista vazia = OP produzida por completo pelos apontamentos.
 */
export const avisosConclusaoOp = (
  op: OrdemProducao,
  ordens: OrdemProducao[],
  apontamentos: ApontamentoMES[]
): string[] => {
  const avisos: string[] = [];
  const resumo = resumoExecucaoOp(op, apontamentos);
  if (resumo.pecasBoas === 0) {
    avisos.push('Nenhuma peça foi apontada na última etapa desta OP.');
  } else if (resumo.pecasBoas < op.quantidade) {
    avisos.push(`Só ${resumo.pecasBoas} de ${op.quantidade} peças saíram da última etapa.`);
  }
  const filhasAbertas = ordens.filter((o) => o.opPaiId === op.id && o.status !== 'concluido');
  if (filhasAbertas.length > 0) {
    avisos.push(
      `${filhasAbertas.length} OP(s) filha(s) ainda não concluída(s): ${filhasAbertas.map((o) => o.id).join(', ')}.`
    );
  }
  const abertos = apontamentos.filter((a) => a.numOp === op.id && a.status === 'Ativo').length;
  if (abertos > 0) {
    avisos.push(`${abertos} apontamento(s) ainda em andamento no terminal.`);
  }
  return avisos;
};

/**
 * Peças refugadas numa etapa nunca chegam às etapas seguintes: tira o refugo
 * do saldo de todas as etapas depois de `numeroEtapa`.
 */
export const descontarRefugoEtapasSeguintes = <
  T extends { numeroEtapa: number; saldoResidual: number; statusExecucao: string }
>(
  etapas: T[],
  numeroEtapa: number,
  refugo: number
): T[] => {
  if (!refugo || refugo <= 0) return etapas;
  return etapas.map((e) => {
    if (e.numeroEtapa <= numeroEtapa) return e;
    const saldo = Math.max(0, e.saldoResidual - refugo);
    return { ...e, saldoResidual: saldo, statusExecucao: saldo === 0 ? 'Concluída' : e.statusExecucao };
  });
};
