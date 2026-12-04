import {
  aplicarDeltaReservaEstoque,
  gerarEtapasDaOp,
  liberarReservasOpNoEstoque,
  recalcularOpAoEditarLote,
  round3,
} from '../domain';
import { OrdemProducao, OrdemServico, StatusOrdem } from '../types';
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
          mensagem: `🔄 Lote da OP ${dados.id} alterado para ${dados.quantidade} un. Status reaberto para PRODUÇÃO e progresso recalculado para ${progressoFinal}%!`,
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
          mensagem: `✏️ Ordem de Produção ${dados.id} atualizada com sucesso!`,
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

    // Criação de nova OP
    const idsNum = state.ordens.map((o) => parseInt(o.id.replace(/\D/g, ''), 10) || 0);
    const proximoNum = Math.max(0, ...idsNum) + 1;
    const novoId = `OP-${String(proximoNum).padStart(3, '0')}`;

    const nextMateriais =
      dados.reservasMaterial && dados.reservasMaterial.length > 0
        ? state.materiais.map((mat) => {
            const res = dados.reservasMaterial?.find((r) => r.materialId === mat.id);
            if (res && res.quantidadeReservada > 0) {
              return {
                ...mat,
                reservado: round3((mat.reservado || 0) + res.quantidadeReservada),
              };
            }
            return mat;
          })
        : state.materiais;

    const etapasGeradas = gerarEtapasDaOp({
      produtoId: dados.produtoId,
      produtoNome: dados.produto,
      quantidade: dados.quantidade,
      roteiros: state.roteiros,
    });

    const novaOp: OrdemProducao = {
      id: novoId,
      produto: dados.produto,
      produtoId: dados.produtoId,
      numeroDesenho: `DES-${String(proximoNum).padStart(3, '0')}`,
      serie: dados.serie || 'Série Padrão',
      quantidade: dados.quantidade,
      dataInicio: dados.dataInicio,
      previsaoEntrega: dados.previsaoEntrega,
      status: dados.status,
      progresso: dados.status === 'concluido' ? 100 : 0,
      operador: dados.operador,
      prioridade: dados.prioridade,
      observacoes: dados.observacoes,
      etapaAtual: `Etapa ${etapasGeradas[0]?.numeroEtapa || 10} - ${etapasGeradas[0]?.descricaoEtapa || 'Planejada'}`,
      etapas: etapasGeradas,
      reservasMaterial: dados.reservasMaterial || [],
      statusEstoque: dados.statusEstoque || 'Liberado',
    };

    const qtdReservados =
      dados.reservasMaterial?.reduce((acc, r) => acc + r.quantidadeReservada, 0) || 0;

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Nova OP Criada & Matéria-Prima Reservada',
      `${novoId} - ${dados.produto} (${dados.quantidade} un) | Status Estoque: ${dados.statusEstoque || 'Liberado'} | Itens com reserva: ${qtdReservados}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      materiais: nextMateriais,
      ordens: [novaOp, ...state.ordens],
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `✅ Nova OP ${novoId} criada! ${dados.statusEstoque === 'Liberado' ? 'Insumos 100% reservados no estoque.' : '⚠️ Alerta: Pendente de matéria-prima no almoxarifado.'}`,
          tipo: dados.statusEstoque === 'Liberado' ? 'success' : 'warning',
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
          mensagem: `⏩ Ordem ${alvo.id} avançou para ${novoProg}% (${novoStatus})`,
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
        { mensagem: `🎉 Ordem ${alvo.id} concluída com sucesso!`, tipo: 'success' },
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
    const nextMateriais = liberarReservasOpNoEstoque(
      state.materiais,
      ordem?.reservasMaterial
    );
    const nextOrdens = state.ordens.filter((o) => o.id !== id);
    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'OP Excluída',
      `${id} - ${ordem?.produto || ''}`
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
          mensagem: `🗑️ Ordem ${id} excluída e reservas liberadas!`,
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
          mensagem: `📋 Ordem ${alvo.id} movida para ${novoStatus.toUpperCase()}`,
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
          { mensagem: `✏️ Ordem de Serviço ${dados.id} atualizada!`, tipo: 'success' },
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
        { mensagem: `✅ Nova OS ${novoId} gerada para ${dados.cliente}!`, tipo: 'success' },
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
      notifications: [{ mensagem: `🗑️ OS ${id} excluída!`, tipo: 'warning' }],
    };
  },
};
