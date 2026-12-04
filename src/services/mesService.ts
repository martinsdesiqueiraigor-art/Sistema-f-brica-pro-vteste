import {
  aplicarBackflushEEntradaAcabados,
  calcularBackflushApontamento,
  fmtNum,
  round3,
  validarFechamentoApontamento,
  validarInicioProducao,
} from '../domain';
import { ApontamentoMES, CentroTrabalho, OperadorMES, ParadaMaquina, StatusOrdem } from '../types';
import { apiClient, isOnlineServerSession } from './apiClient';
import { appendAuditEntry, storageRepository } from './storageRepository';
import { FabricaDatabaseState, ServiceNotification, ServiceResult } from './types';

export const mesService = {
  async iniciarProducao(
    state: FabricaDatabaseState,
    params: {
      numOp: string;
      numeroEtapa: number;
      codigoMaquina: string;
      operadorAtivo: OperadorMES;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const { numOp, numeroEtapa, codigoMaquina, operadorAtivo, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate('/apontamentos/iniciar', 'POST', state, {
        numOp,
        numeroEtapa,
        codigoMaquina,
        operadorMatricula: operadorAtivo.matricula,
        operadorNome: operadorAtivo.nome,
      });
    }

    const validacao = validarInicioProducao({
      numOp,
      numeroEtapa,
      codigoMaquina,
      operadorAtivo,
      ordens: state.ordens,
      apontamentos: state.apontamentos,
      paradas: state.paradas,
    });

    if ('mensagem' in validacao) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: validacao.mensagem, tipo: 'error' }],
        errorCode: 'MES_INICIO_BLOQUEADO',
      };
    }

    const notifications: ServiceNotification[] = [];
    if (validacao.multiMaquinaAviso) {
      notifications.push({ mensagem: validacao.multiMaquinaAviso, tipo: 'warning' });
    }

    const descricao = validacao.etapaAtual.descricaoEtapa;
    const novoApontamento: ApontamentoMES = {
      id: Date.now(),
      numOp,
      numeroEtapa,
      descricaoEtapa: descricao,
      operadorMatricula: operadorAtivo.matricula,
      operadorNome: operadorAtivo.nome,
      codigoMaquina,
      qtdBoas: null,
      refugo: 0,
      dataHoraInicio: new Date().toISOString(),
      status: 'Ativo',
    };

    const nextOrdens = state.ordens.map((o) => {
      if (o.id === numOp) {
        const etapasAtualizadas = o.etapas?.map((e) =>
          e.numeroEtapa === numeroEtapa ? { ...e, statusExecucao: 'Em Execução' as const } : e
        );
        return {
          ...o,
          status:
            o.status === 'planejado' || o.status === 'pendente'
              ? ('producao' as StatusOrdem)
              : o.status,
          etapaAtual: `Etapa ${numeroEtapa} - ${descricao}`,
          etapas: etapasAtualizadas,
        };
      }
      return o;
    });

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Apontamento Iniciado (MES)',
      `OP ${numOp} | Etapa ${numeroEtapa} (${descricao}) | Máq: ${codigoMaquina} | Operador: ${operadorAtivo.nome} (#${operadorAtivo.matricula})`
    );

    const nextState: FabricaDatabaseState = await storageRepository.commit({
      ...state,
      apontamentos: [novoApontamento, ...state.apontamentos],
      ordens: nextOrdens,
      auditLog: nextAudit,
    });

    notifications.push({
      mensagem: `▶️ Operador ${operadorAtivo.nome} iniciou Etapa ${numeroEtapa} da OP ${numOp} em ${codigoMaquina}`,
      tipo: 'success',
    });

    return { ok: true, data: nextState, notifications };
  },

  async fecharApontamento(
    state: FabricaDatabaseState,
    params: {
      idApontamento: number;
      qtdBoas: number;
      refugo: number;
      motivoRefugo?: string;
      operadorAtivo: OperadorMES;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const { idApontamento, qtdBoas, refugo, motivoRefugo, operadorAtivo, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/apontamentos/${idApontamento}/fechar`, 'POST', state, {
        qtdBoas,
        refugo,
        motivoRefugo,
        operadorNome: operadorAtivo.nome,
      });
    }

    const ap = state.apontamentos.find((a) => a.id === idApontamento);
    if (!ap) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Apontamento não encontrado.', tipo: 'error' }],
        errorCode: 'MES_APONTAMENTO_NAO_ENCONTRADO',
      };
    }

    const validacao = validarFechamentoApontamento({
      apontamento: ap,
      qtdBoas,
      refugo,
      motivoRefugo,
      ordens: state.ordens,
      apontamentos: state.apontamentos,
    });

    if ('mensagem' in validacao) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: validacao.mensagem, tipo: validacao.nivel }],
        errorCode: 'MES_TETO_OU_VALIDACAO',
      };
    }

    const { op, etapas, etapaIndex } = validacao;
    const isUltimaEtapa = etapaIndex === etapas.length - 1;

    const bomOp = state.boms.find(
      (b) =>
        (op.produtoId && b.produtoId === op.produtoId) ||
        b.nome.toLowerCase() === op.produto.toLowerCase()
    );

    const materiaisBaixados = calcularBackflushApontamento({
      op,
      etapaIndex,
      totalEtapas: etapas.length,
      bomOp,
      materiais: state.materiais,
      qtdBoas,
      refugo,
    });

    const nextMateriais = aplicarBackflushEEntradaAcabados({
      materiais: state.materiais,
      baixas: materiaisBaixados,
      produtoNome: op.produto,
      isUltimaEtapa,
      qtdBoas,
    });

    const nextOrdens = state.ordens.map((o) => {
      if (o.id !== ap.numOp) return o;
      let etapasAtualizadas = o.etapas || [];
      if (etapasAtualizadas.length > 0) {
        etapasAtualizadas = etapasAtualizadas.map((e) => {
          if (e.numeroEtapa === ap.numeroEtapa) {
            const novoSaldo = Math.max(0, e.saldoResidual - (qtdBoas + refugo));
            return {
              ...e,
              saldoResidual: novoSaldo,
              statusExecucao:
                novoSaldo === 0 ? ('Concluída' as const) : ('Em Execução' as const),
            };
          }
          return e;
        });
      }

      const totalEtapas = etapasAtualizadas.length;
      const etapasConcluidas = etapasAtualizadas.filter(
        (e) => e.statusExecucao === 'Concluída'
      ).length;
      const novoProgresso =
        totalEtapas > 0
          ? Math.round((etapasConcluidas / totalEtapas) * 100)
          : Math.min(100, o.progresso + 20);
      const todasConcluidas = totalEtapas > 0 && etapasConcluidas === totalEtapas;
      const novoStatus: StatusOrdem = todasConcluidas ? 'concluido' : o.status;

      const reservasAtualizadas = o.reservasMaterial?.map((r) => {
        const bx = materiaisBaixados.find((b) => b.materialId === r.materialId);
        if (bx) {
          return {
            ...r,
            quantidadeReservada: round3(Math.max(0, r.quantidadeReservada - bx.qtd)),
          };
        }
        return r;
      });

      return {
        ...o,
        etapas: etapasAtualizadas,
        progresso: novoProgresso,
        status: novoStatus,
        etapaAtual: todasConcluidas ? 'Concluída e Liberada' : o.etapaAtual,
        reservasMaterial: reservasAtualizadas ?? o.reservasMaterial,
      };
    });

    const nextApontamentos = state.apontamentos.map((a) =>
      a.id === idApontamento
        ? {
            ...a,
            qtdBoas,
            refugo,
            motivoRefugo: refugo > 0 ? motivoRefugo : undefined,
            dataHoraFim: new Date().toISOString(),
            status: 'Concluido' as const,
          }
        : a
    );

    let nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Apontamento Finalizado (MES)',
      `OP ${ap.numOp} | Etapa ${ap.numeroEtapa} | Boas: ${qtdBoas} | Refugo: ${refugo}${motivoRefugo ? ` (Motivo: ${motivoRefugo})` : ''} | Operador: ${operadorAtivo.nome}`
    );

    const notifications: ServiceNotification[] = [
      {
        mensagem: `✅ Apontamento concluído: ${qtdBoas} peças boas e ${refugo} refugo(s) apontados na OP ${ap.numOp}!`,
        tipo: 'success',
      },
    ];

    if (materiaisBaixados.length > 0) {
      const resumoConsumo = materiaisBaixados
        .map((m) => `${fmtNum(m.qtd)} ${m.unidade} de ${m.nome}`)
        .join(', ');
      notifications.push({
        mensagem: `📦 Baixa Automática de Estoque (Backflush): ${resumoConsumo} baixados do almoxarifado!`,
        tipo: 'success',
      });
      nextAudit = appendAuditEntry(
        nextAudit,
        usuarioNome,
        'Baixa Automática (Backflush)',
        `OP ${ap.numOp} | Etapa ${ap.numeroEtapa} | Insumos consumidos: ${resumoConsumo}`
      );
    }

    const nextState = await storageRepository.commit({
      ...state,
      materiais: nextMateriais,
      ordens: nextOrdens,
      apontamentos: nextApontamentos,
      auditLog: nextAudit,
    });

    return { ok: true, data: nextState, notifications };
  },

  async registrarParada(
    state: FabricaDatabaseState,
    params: {
      codigoMaquina: string;
      motivo: ParadaMaquina['motivo'];
      observacoes?: string;
      operadorAtivo: OperadorMES;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const { codigoMaquina, motivo, observacoes, operadorAtivo, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate('/paradas', 'POST', state, {
        codigoMaquina,
        motivo,
        observacoes,
        operadorMatricula: operadorAtivo.matricula,
        operadorNome: operadorAtivo.nome,
      });
    }

    const novaParada: ParadaMaquina = {
      id: Date.now(),
      codigoMaquina,
      operadorMatricula: operadorAtivo.matricula,
      operadorNome: operadorAtivo.nome,
      motivo,
      status: 'Ativa',
      dataHoraInicio: new Date().toISOString(),
      observacoes,
    };

    const nextCentros = state.centros.map((c) =>
      c.codigo === codigoMaquina
        ? { ...c, status: 'parado' as const, statusOperacional: 'Parada' as const }
        : c
    );

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Parada de Máquina Registrada',
      `Máquina: ${codigoMaquina} | Motivo: ${motivo} | Operador: ${operadorAtivo.nome}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      paradas: [novaParada, ...state.paradas],
      centros: nextCentros,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `🚨 Parada acionada em ${codigoMaquina}: ${motivo}`, tipo: 'error' },
      ],
    };
  },

  async retomarParada(
    state: FabricaDatabaseState,
    params: {
      idParada: number;
      operadorAtivo: OperadorMES;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const { idParada, operadorAtivo, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/paradas/${idParada}/retomar`, 'POST', state, {
        operadorNome: operadorAtivo.nome,
      });
    }

    const p = state.paradas.find((item) => item.id === idParada);
    if (!p) {
      return { ok: false, data: state, notifications: [] };
    }

    const nextParadas = state.paradas.map((item) =>
      item.id === idParada
        ? { ...item, status: 'Encerrada' as const, dataHoraFim: new Date().toISOString() }
        : item
    );

    const nextCentros = state.centros.map((c) =>
      c.codigo === p.codigoMaquina
        ? { ...c, status: 'ativo' as const, statusOperacional: 'Ativa' as const }
        : c
    );

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Parada Encerrada / Retomada',
      `Máquina: ${p.codigoMaquina} restabelecida por ${operadorAtivo.nome}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      paradas: nextParadas,
      centros: nextCentros,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `🔧 Produção retomada com sucesso na máquina ${p.codigoMaquina}!`,
          tipo: 'success',
        },
      ],
    };
  },

  async alternarStatusMaquina(
    state: FabricaDatabaseState,
    params: {
      idCentro: number;
      novoStatus: 'Ativa' | 'Parada' | 'Manutenção';
    }
  ): Promise<ServiceResult> {
    const { idCentro, novoStatus } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/centros/${idCentro}/status`, 'PATCH', state, { novoStatus });
    }

    const nextCentros = state.centros.map((c) => {
      if (c.id !== idCentro) return c;
      const statusLegado: CentroTrabalho['status'] =
        novoStatus === 'Ativa' ? 'ativo' : novoStatus === 'Parada' ? 'parado' : 'manutencao';
      return { ...c, status: statusLegado, statusOperacional: novoStatus };
    });

    const nextState = await storageRepository.commit({
      ...state,
      centros: nextCentros,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Status da máquina atualizado para ${novoStatus}`, tipo: 'success' },
      ],
    };
  },
};
