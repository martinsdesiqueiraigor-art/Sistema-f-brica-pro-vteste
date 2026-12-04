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

export const getEtapaBloqueioStatus = (
  op: OrdemProducao,
  et: EtapaExecucaoOP,
  apontamentos: ApontamentoMES[]
): BloqueioEtapaResult => {
  const idx = op.etapas?.findIndex((e) => e.numeroEtapa === et.numeroEtapa) ?? -1;
  if (idx <= 0) {
    return {
      bloqueada: false,
      motivo: null,
      pecasLiberadas: op.quantidade,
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
        a.status === 'Concluido'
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

  if (idx <= 0) {
    const jaConcluido = apontamentos
      .filter(
        (a) =>
          a.numOp === ap.numOp &&
          a.numeroEtapa === ap.numeroEtapa &&
          a.status === 'Concluido' &&
          a.id !== ap.id
      )
      .reduce((acc, a) => acc + (a.qtdBoas || 0) + (a.refugo || 0), 0);
    return {
      maximo: Math.max(0, (op?.quantidade || 0) - jaConcluido),
      origem: `Meta da OP (${op?.quantidade || 0} peças)`,
      etapaAnteriorNumero: null,
    };
  }

  const etapaAnterior = op!.etapas![idx - 1];
  const boasAnterior = apontamentos
    .filter(
      (a) =>
        a.numOp === ap.numOp &&
        a.numeroEtapa === etapaAnterior.numeroEtapa &&
        a.status === 'Concluido'
    )
    .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);

  const jaConcluido = apontamentos
    .filter(
      (a) =>
        a.numOp === ap.numOp &&
        a.numeroEtapa === ap.numeroEtapa &&
        a.status === 'Concluido' &&
        a.id !== ap.id
    )
    .reduce((acc, a) => acc + (a.qtdBoas || 0) + (a.refugo || 0), 0);

  const limiteMaximo =
    etapaAnterior.statusExecucao === 'Concluída' || boasAnterior > 0
      ? Math.max(0, boasAnterior - jaConcluido)
      : Math.max(0, (op?.quantidade || 0) - jaConcluido);

  return {
    maximo: limiteMaximo,
    origem:
      boasAnterior > 0
        ? `Peças Boas Aprovadas na Etapa ${etapaAnterior.numeroEtapa} (${boasAnterior} peças)`
        : `Lote da OP em Fluxo Contínuo (${op?.quantidade || 0} peças)`,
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
      mensagem: `⛔ Máquina ${codigoMaquina} está parada no momento por: ${maquinaParada.motivo}! Retome a máquina antes de apontar.`,
    };
  }

  const maquinaOcupada = apontamentos.find(
    (a) => a.codigoMaquina === codigoMaquina && a.status === 'Ativo'
  );
  if (maquinaOcupada) {
    return {
      ok: false,
      mensagem: `⛔ Máquina ${codigoMaquina} já está ocupada na OP ${maquinaOcupada.numOp} (Etapa ${maquinaOcupada.numeroEtapa} - Operador: ${maquinaOcupada.operadorNome})!`,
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
      mensagem: `⛔ A Etapa ${numeroEtapa} (${etapaAtual.descricaoEtapa}) já está 100% concluída com saldo residual zero!`,
    };
  }

  if (etapaIndex > 0) {
    const etapaAnterior = etapas[etapaIndex - 1];
    if (etapaAnterior.statusExecucao === 'Pendente') {
      return {
        ok: false,
        mensagem: `⛔ Etapa ${numeroEtapa} Bloqueada: A Etapa anterior ${etapaAnterior.numeroEtapa} (${etapaAnterior.descricaoEtapa}) ainda está 'Pendente'. Inicie a etapa anterior antes de iniciar esta etapa!`,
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
      mensagem: '⛔ Quantidades de peças boas e refugos não podem ser negativas.',
    };
  }

  if (qtdBoas === 0 && refugo === 0) {
    return {
      ok: false,
      nivel: 'warning',
      mensagem: '⚠️ Informe ao menos 1 peça boa aprovada ou 1 refugo.',
    };
  }

  if (refugo > 0 && (!motivoRefugo || motivoRefugo.trim() === '')) {
    return {
      ok: false,
      nivel: 'warning',
      mensagem: '⚠️ Motivo do refugo é obrigatório para garantir o controle de qualidade e rastreabilidade.',
    };
  }

  const op = ordens.find((o) => o.id === apontamento.numOp);
  if (!op) {
    return { ok: false, nivel: 'error', mensagem: 'Ordem de Produção não encontrada.' };
  }

  const etapas = op.etapas || [];
  const etapaIndex = etapas.findIndex((e) => e.numeroEtapa === apontamento.numeroEtapa);
  const etapaAtual = etapaIndex !== -1 ? etapas[etapaIndex] : null;

  if (etapaIndex > 0) {
    const etapaAnterior = etapas[etapaIndex - 1];
    const limite = getLimiteMaximoApontamento(apontamento, ordens, apontamentos);
    const totalApontandoAgora = qtdBoas + refugo;

    if (totalApontandoAgora > limite.maximo) {
      return {
        ok: false,
        nivel: 'error',
        mensagem: `⛔ Apontamento Bloqueado: Quantidade informada (${totalApontandoAgora}) excede o saldo disponível (${limite.maximo} peças) da Etapa ${etapaAnterior.numeroEtapa}. Nenhuma etapa pode apontar quantidade superior à executada na etapa anterior!`,
      };
    }
  } else if (etapaAtual) {
    const limite = getLimiteMaximoApontamento(apontamento, ordens, apontamentos);
    const totalApontandoAgora = qtdBoas + refugo;

    if (totalApontandoAgora > limite.maximo) {
      return {
        ok: false,
        nivel: 'error',
        mensagem: `⛔ Apontamento Bloqueado: Quantidade informada (${totalApontandoAgora}) ultrapassa o saldo restante da OP (${limite.maximo} peças restantes de ${op.quantidade}).`,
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
            a.status === 'Concluido'
        )
        .reduce((acc, a) => acc + (a.qtdBoas || 0) + (a.refugo || 0), 0);

      const novoSaldo = Math.max(0, novaQuantidade - pecasProcessadas);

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
          a.status === 'Concluido'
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
