import {
  aplicarDeltaReservaEstoque,
  calcularReservasOp,
  explodirNecessidadesBomMultinivel,
  gerarEtapasDaOp,
  idOpFilha,
  liberarReservasOpNoEstoque,
  proximoIdOpPai,
  recalcularOpAoEditarLote,
  round3,
  rotuloStatusOrdem,
} from '../domain';
import { OrdemProducao, OrdemServico, PrioridadeOrdem, StatusOrdem } from '../types';
import { apiClient, isOnlineServerSession } from './apiClient';
import { appendAuditEntry, storageRepository } from './storageRepository';
import {
  FabricaDatabaseState,
  SalvarOSDTO,
  SalvarOrdemDTO,
  ServiceNotification,
  ServiceResult,
} from './types';

export const pcpService = {
  async salvarOrdem(
    state: FabricaDatabaseState,
    params: { dados: SalvarOrdemDTO; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { dados, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate('/ordens', 'POST', state, dados);
    }

    if (dados.id) {
      const oAnterior = state.ordens.find((o) => o.id === dados.id);
      if (!oAnterior) {
        return {
          ok: false,
          data: state,
          notifications: [{ mensagem: `OP ${dados.id} não encontrada.`, tipo: 'error' }],
        };
      }

      const nextMateriais = dados.reservasMaterial
        ? aplicarDeltaReservaEstoque(
            state.materiais,
            dados.reservasMaterial,
            oAnterior.reservasMaterial
          )
        : state.materiais;

      const { ordemAtualizada, houveReabertura, progressoFinal } =
        recalcularOpAoEditarLote({
          ordem: oAnterior,
          dados,
          apontamentos: state.apontamentos,
        });

      const nextOrdens = state.ordens.map((o) => (o.id === dados.id ? ordemAtualizada : o));

      const notifications: ServiceNotification[] = [];
      let nextAudit = state.auditLog;

      if (houveReabertura) {
        notifications.push({
          mensagem: `Lote da OP ${dados.id} alterado para ${dados.quantidade} un. Status reaberto para PRODUÇÃO e progresso recalculado para ${progressoFinal}%!`,
          tipo: 'warning',
        });
        nextAudit = appendAuditEntry(
          nextAudit,
          usuarioNome,
          'OP Reaberta por Alteração de Lote (PCP)',
          `${dados.id} - Lote alterado para ${dados.quantidade} un. Saldo residual reinjetado nas etapas e reservas de estoque recalculadas.`
        );
      } else {
        notifications.push({
          mensagem: `Ordem de Produção ${dados.id} atualizada com sucesso!`,
          tipo: 'success',
        });
        nextAudit = appendAuditEntry(
          nextAudit,
          usuarioNome,
          'OP Atualizada',
          `${dados.id} - ${dados.produto} (${dados.quantidade} un)`
        );
      }

      const nextState = await storageRepository.commit({
        ...state,
        materiais: nextMateriais,
        ordens: nextOrdens,
        auditLog: nextAudit,
      });

      return { ok: true, data: nextState, notifications };
    }

    // Criação de nova OP (com suporte a BOM Multinível & OPs Filhas)
    const novoId = proximoIdOpPai(state.ordens.map((o) => o.id));

    const prodSel = state.produtos.find(
      (p) => p.id === dados.produtoId || p.nome.toLowerCase() === dados.produto.toLowerCase()
    );
    const explosao = explodirNecessidadesBomMultinivel({
      produtoId: prodSel?.id ?? dados.produtoId,
      quantidade: dados.quantidade,
      produtos: state.produtos,
      boms: state.boms,
      materiais: state.materiais,
    });

    let workingMateriais = state.materiais.map((m) => ({ ...m }));
    const aplicarReservas = (reservas: NonNullable<OrdemProducao['reservasMaterial']>) => {
      if (reservas.length === 0) return;
      workingMateriais = workingMateriais.map((mat) => {
        const res = reservas.find((r) => r.materialId === mat.id);
        if (res && res.quantidadeReservada > 0) {
          return {
            ...mat,
            reservado: round3((mat.reservado || 0) + res.quantidadeReservada),
          };
        }
        return mat;
      });
    };

    const reservasPaiCalculadas = explosao.ehMultinivel
      ? explosao.reservasPai
      : dados.reservasMaterial || explosao.reservasPai;
    const statusEstoquePai = explosao.ehMultinivel
      ? explosao.statusEstoquePai
      : dados.statusEstoque || explosao.statusEstoquePai;

    aplicarReservas(reservasPaiCalculadas);

    const baseTs = Date.now();
    const etapasPai = gerarEtapasDaOp({
      produtoId: prodSel?.id ?? dados.produtoId,
      produtoNome: dados.produto,
      quantidade: dados.quantidade,
      roteiros: state.roteiros,
      baseTimestamp: baseTs,
    });

    const novaOpPai: OrdemProducao = {
      id: novoId,
      produto: dados.produto,
      produtoId: prodSel?.id ?? dados.produtoId,
      numeroDesenho: prodSel?.numeroDesenho,
      revisaoDesenho: prodSel?.numeroDesenho ? prodSel.revisaoDesenho || 'A' : undefined,
      serie: dados.serie || 'Série Padrão',
      quantidade: dados.quantidade,
      dataInicio: dados.dataInicio,
      previsaoEntrega: dados.previsaoEntrega,
      status: dados.status,
      progresso: dados.status === 'concluido' ? 100 : 0,
      operador: dados.operador,
      prioridade: dados.prioridade,
      observacoes: dados.observacoes,
      etapaAtual: `Etapa ${etapasPai[0]?.numeroEtapa || 10} - ${etapasPai[0]?.descricaoEtapa || 'Planejada'}`,
      etapas: etapasPai,
      reservasMaterial: reservasPaiCalculadas,
      statusEstoque: statusEstoquePai,
      opPaiId: null,
      tipoOp: explosao.ehMultinivel ? 'pai_montagem' : 'padrao',
      modoLiberacaoMontagem: dados.modoLiberacaoMontagem || 'jogo_completo',
    };

    const filhasCriadas: OrdemProducao[] = [];
    if (explosao.ehMultinivel) {
      explosao.componentesFilhos.forEach((comp, idx) => {
        const filhaId = idOpFilha(novoId, idx + 1);
        const resFilha = calcularReservasOp({
          bom: comp.bom,
          materiais: workingMateriais,
          quantidade: comp.quantidadeTotal,
        });
        aplicarReservas(resFilha.reservas);

        const etapasFilha = gerarEtapasDaOp({
          produtoId: comp.produtoId,
          produtoNome: comp.produtoNome,
          quantidade: comp.quantidadeTotal,
          roteiros: state.roteiros,
          baseTimestamp: baseTs + (idx + 1) * 1000,
        });

        filhasCriadas.push({
          id: filhaId,
          produto: comp.produtoNome,
          produtoId: comp.produtoId,
          numeroDesenho: comp.numeroDesenho,
          revisaoDesenho: (() => {
            const pc = state.produtos.find((p) => p.id === comp.produtoId);
            return pc?.numeroDesenho ? pc.revisaoDesenho || 'A' : undefined;
          })(),
          serie: dados.serie || 'Série Padrão',
          quantidade: comp.quantidadeTotal,
          dataInicio: dados.dataInicio,
          previsaoEntrega: dados.previsaoEntrega,
          status: 'planejado',
          progresso: 0,
          operador: dados.operador,
          prioridade: dados.prioridade,
          observacoes: `OP Filha automática de ${novoId} (${dados.produto})`,
          etapaAtual: `Etapa ${etapasFilha[0]?.numeroEtapa || 10} - ${etapasFilha[0]?.descricaoEtapa || 'Planejada'}`,
          etapas: etapasFilha,
          reservasMaterial: resFilha.reservas,
          statusEstoque: resFilha.statusEstoque,
          opPaiId: novoId,
          tipoOp: 'filha_componente',
          modoLiberacaoMontagem: dados.modoLiberacaoMontagem || 'jogo_completo',
        });
      });
    }

    const todasNovas = [novaOpPai, ...filhasCriadas];
    const qtdReservados = todasNovas.reduce(
      (acc, op) =>
        acc + (op.reservasMaterial?.reduce((s, r) => s + r.quantidadeReservada, 0) || 0),
      0
    );
    const tudoLiberado = todasNovas.every((op) => op.statusEstoque === 'Liberado');

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      explosao.ehMultinivel
        ? 'OP Pai & OPs Filhas Criadas (BOM Multinível)'
        : 'Nova OP Criada & Matéria-Prima Reservada',
      explosao.ehMultinivel
        ? `${novoId} - ${dados.produto} (${dados.quantidade} un) | Filhas: ${filhasCriadas.map((f) => `${f.id} (${f.produto})`).join(', ')} | Modo: ${novaOpPai.modoLiberacaoMontagem}`
        : `${novoId} - ${dados.produto} (${dados.quantidade} un) | Status Estoque: ${statusEstoquePai} | Itens com reserva: ${round3(qtdReservados)}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      materiais: workingMateriais,
      ordens: [...todasNovas, ...state.ordens],
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: explosao.ehMultinivel
            ? `OP Pai ${novoId} criada com ${filhasCriadas.length} OP(s) filha(s) (${filhasCriadas.map((f) => f.id).join(', ')})! ${tudoLiberado ? 'Matérias-primas reservadas.' : 'Há pendência de matéria-prima em algum nível.'}`
            : `Nova OP ${novoId} criada! ${statusEstoquePai === 'Liberado' ? 'Insumos 100% reservados no estoque.' : 'Alerta: Pendente de matéria-prima no almoxarifado.'}`,
          tipo: tudoLiberado ? 'success' : 'warning',
        },
      ],
    };
  },

  async avancarEtapaOrdem(
    state: FabricaDatabaseState,
    params: { id: string; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { id, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/ordens/${encodeURIComponent(id)}/avancar`, 'POST', state);
    }

    const alvo = state.ordens.find((o) => o.id === id);
    if (!alvo || alvo.status === 'concluido') {
      return { ok: true, data: state, notifications: [] };
    }

    const novoProg = Math.min(100, alvo.progresso + 15);
    let novoStatus: StatusOrdem = alvo.status;
    if (novoProg >= 100) {
      novoStatus = 'concluido';
    } else if (novoProg >= 75 && alvo.status !== 'teste') {
      novoStatus = 'teste';
    } else if (novoProg >= 20 && alvo.status === 'planejado') {
      novoStatus = 'producao';
    }

    const nextOrdens = state.ordens.map((o) =>
      o.id === id ? { ...o, progresso: novoProg, status: novoStatus } : o
    );
    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Etapa Avançada',
      `${alvo.id} - ${alvo.produto} (${novoProg}%)`
    );

    const nextState = await storageRepository.commit({
      ...state,
      ordens: nextOrdens,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `Ordem ${alvo.id} avançou para ${novoProg}% (${rotuloStatusOrdem(novoStatus)})`,
          tipo: 'success',
        },
      ],
    };
  },

  async finalizarOrdem(
    state: FabricaDatabaseState,
    params: { id: string; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { id, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/ordens/${encodeURIComponent(id)}/finalizar`, 'POST', state);
    }

    const alvo = state.ordens.find((o) => o.id === id);
    if (!alvo) return { ok: false, data: state, notifications: [] };

    const nextOrdens = state.ordens.map((o) => {
      if (o.id !== id) return o;
      const etapasConcluidas = o.etapas?.map((e) => ({
        ...e,
        saldoResidual: 0,
        statusExecucao: 'Concluída' as const,
      }));
      return {
        ...o,
        progresso: 100,
        status: 'concluido' as StatusOrdem,
        etapaAtual: 'Concluída e Liberada',
        etapas: etapasConcluidas,
      };
    });

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'OP Finalizada',
      `${alvo.id} - ${alvo.produto}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      ordens: nextOrdens,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Ordem ${alvo.id} concluída com sucesso!`, tipo: 'success' },
      ],
    };
  },

  async excluirOrdem(
    state: FabricaDatabaseState,
    params: { id: string; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { id, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/ordens/${encodeURIComponent(id)}`, 'DELETE', state);
    }

    const ordem = state.ordens.find((o) => o.id === id);
    const filhas = state.ordens.filter((o) => o.opPaiId === id);
    const removidas = [...(ordem ? [ordem] : []), ...filhas];

    let nextMateriais = state.materiais;
    for (const opRemovida of removidas) {
      nextMateriais = liberarReservasOpNoEstoque(nextMateriais, opRemovida.reservasMaterial);
    }

    const nextOrdens = state.ordens.filter((o) => o.id !== id && o.opPaiId !== id);
    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      filhas.length > 0 ? 'OP Pai & Filhas Excluídas' : 'OP Excluída',
      filhas.length > 0
        ? `${id} - ${ordem?.produto || ''} (e ${filhas.length} filhas: ${filhas.map((f) => f.id).join(', ')})`
        : `${id} - ${ordem?.produto || ''}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      materiais: nextMateriais,
      ordens: nextOrdens,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem:
            filhas.length > 0
              ? `Ordem ${id} e ${filhas.length} OP(s) filha(s) excluídas e reservas liberadas!`
              : `Ordem ${id} excluída e reservas liberadas!`,
          tipo: 'warning',
        },
      ],
    };
  },

  async mudarStatusOrdem(
    state: FabricaDatabaseState,
    params: { id: string; novoStatus: StatusOrdem; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { id, novoStatus, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/ordens/${encodeURIComponent(id)}/status`, 'PATCH', state, {
        novoStatus,
      });
    }

    const alvo = state.ordens.find((o) => o.id === id);
    if (!alvo) return { ok: false, data: state, notifications: [] };

    const nextOrdens = state.ordens.map((o) => {
      if (o.id !== id) return o;
      const prog = novoStatus === 'concluido' ? 100 : o.progresso;
      return { ...o, status: novoStatus, progresso: prog };
    });

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Status OP Alterado',
      `${alvo.id} -> ${novoStatus}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      ordens: nextOrdens,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `Ordem ${alvo.id} movida para ${novoStatus.toUpperCase()}`,
          tipo: 'success',
        },
      ],
    };
  },

  async reagendarOrdemAps(
    state: FabricaDatabaseState,
    params: {
      id: string;
      dataInicio?: string;
      previsaoEntrega?: string | null;
      prioridade?: PrioridadeOrdem;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const { id, dataInicio, previsaoEntrega, prioridade, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.reagendarOrdemAps(
        id,
        { dataInicio, previsaoEntrega, prioridade },
        state
      );
    }

    const alvo = state.ordens.find((o) => o.id === id);
    if (!alvo) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: `OP ${id} não encontrada.`, tipo: 'error' }],
      };
    }

    const nextInicio = dataInicio || alvo.dataInicio;
    const nextPrevisao =
      previsaoEntrega === undefined
        ? alvo.previsaoEntrega
        : previsaoEntrega === null || previsaoEntrega === ''
        ? undefined
        : previsaoEntrega;
    const nextPrioridade = prioridade || alvo.prioridade || 'media';

    const nextOrdens = state.ordens.map((o) =>
      o.id === id
        ? {
            ...o,
            dataInicio: nextInicio,
            previsaoEntrega: nextPrevisao,
            prioridade: nextPrioridade,
          }
        : o
    );

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'OP Reagendada (APS)',
      `${id} (${alvo.produto}) | Início: ${nextInicio} | Entrega: ${nextPrevisao || '-'} | Prioridade: ${nextPrioridade}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      ordens: nextOrdens,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `Cronograma da OP ${id} atualizado (${nextInicio} · ${nextPrioridade.toUpperCase()})!`,
          tipo: 'success',
        },
      ],
    };
  },

  async salvarOS(
    state: FabricaDatabaseState,
    params: { dados: SalvarOSDTO; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { dados, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate('/ordens-servico', 'POST', state, dados);
    }

    if (dados.id) {
      const nextOS = state.ordensServico.map((os) =>
        os.id === dados.id ? { ...os, ...dados } : os
      );
      const nextAudit = appendAuditEntry(
        state.auditLog,
        usuarioNome,
        'OS Atualizada',
        `${dados.id} - ${dados.cliente}`
      );
      const nextState = await storageRepository.commit({
        ...state,
        ordensServico: nextOS,
        auditLog: nextAudit,
      });
      return {
        ok: true,
        data: nextState,
        notifications: [
          { mensagem: `Ordem de Serviço ${dados.id} atualizada!`, tipo: 'success' },
        ],
      };
    }

    const idsNum = state.ordensServico.map((os) => parseInt(os.id.replace(/\D/g, ''), 10) || 0);
    const proximoNum = Math.max(0, ...idsNum) + 1;
    const novoId = `OS-${String(proximoNum).padStart(3, '0')}`;
    const novaOS: OrdemServico = {
      id: novoId,
      cliente: dados.cliente,
      produto: dados.produto,
      produtoId: dados.produtoId,
      quantidade: dados.quantidade,
      data: new Date().toISOString().split('T')[0],
      valor: dados.valor,
      status: dados.status,
      observacoes: dados.observacoes,
    };

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Nova OS Criada',
      `${novoId} - ${dados.cliente} (${dados.produto})`
    );
    const nextState = await storageRepository.commit({
      ...state,
      ordensServico: [novaOS, ...state.ordensServico],
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        { mensagem: `Nova OS ${novoId} gerada para ${dados.cliente}!`, tipo: 'success' },
      ],
    };
  },

  async excluirOS(
    state: FabricaDatabaseState,
    params: { id: string; usuarioNome: string }
  ): Promise<ServiceResult> {
    const { id, usuarioNome } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/ordens-servico/${encodeURIComponent(id)}`, 'DELETE', state);
    }

    const nextOS = state.ordensServico.filter((os) => os.id !== id);
    const nextAudit = appendAuditEntry(state.auditLog, usuarioNome, 'OS Excluída', id);
    const nextState = await storageRepository.commit({
      ...state,
      ordensServico: nextOS,
      auditLog: nextAudit,
    });
    return {
      ok: true,
      data: nextState,
      notifications: [{ mensagem: `OS ${id} excluída!`, tipo: 'warning' }],
    };
  },
};
