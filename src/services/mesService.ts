import {
  aplicarBackflushEEntradaAcabados,
  calcularBackflushApontamento,
  calcularDuracaoMinutos,
  exigeComentarioRetomada,
  fmtNum,
  descontarRefugoEtapasSeguintes,
  getLiberacaoMontagemStatus,
  getLimiteMaximoApontamento,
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
        etapasAtualizadas = descontarRefugoEtapasSeguintes(etapasAtualizadas, ap.numeroEtapa, refugo);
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
            validacaoStatus: 'Aprovado' as const,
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
        mensagem: `Apontamento concluído: ${qtdBoas} peças boas e ${refugo} refugo(s) apontados na OP ${ap.numOp}!`,
        tipo: 'success',
      },
    ];

    if (materiaisBaixados.length > 0) {
      const resumoConsumo = materiaisBaixados
        .map((m) => `${fmtNum(m.qtd)} ${m.unidade} de ${m.nome}`)
        .join(', ');
      notifications.push({
        mensagem: `Baixa Automática de Estoque (Backflush): ${resumoConsumo} baixados do almoxarifado!`,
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
        { mensagem: `Parada acionada em ${codigoMaquina}: ${motivo}`, tipo: 'error' },
      ],
    };
  },

  async retomarParada(
    state: FabricaDatabaseState,
    params: {
      idParada: number;
      comentarioRetomada?: string;
      operadorAtivo: OperadorMES;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const { idParada, comentarioRetomada, operadorAtivo, usuarioNome } = params;
    const comentarioLimpo = comentarioRetomada ? comentarioRetomada.trim() : '';

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/paradas/${idParada}/retomar`, 'POST', state, {
        operadorNome: operadorAtivo.nome,
        comentarioRetomada: comentarioLimpo || undefined,
      });
    }

    const p = state.paradas.find((item) => item.id === idParada);
    if (!p) {
      return { ok: false, data: state, notifications: [] };
    }

    const minMinutos = Math.max(1, state.parametrosSistema?.comentarioParadaMin ?? 15);
    const duracao = calcularDuracaoMinutos(p.dataHoraInicio);
    if (exigeComentarioRetomada(p, minMinutos) && !comentarioLimpo) {
      return {
        ok: false,
        data: state,
        notifications: [
          {
            mensagem: `Esta parada durou ${duracao} min (limite configurado: ${minMinutos} min). Informe um comentário técnico antes de retomar.`,
            tipo: 'warning',
          },
        ],
        errorCode: 'PARADA_COMENTARIO_OBRIGATORIO',
      };
    }

    const nextParadas = state.paradas.map((item) =>
      item.id === idParada
        ? {
            ...item,
            status: 'Encerrada' as const,
            dataHoraFim: new Date().toISOString(),
            comentarioRetomada: comentarioLimpo || undefined,
          }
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
      `Máquina: ${p.codigoMaquina} restabelecida por ${operadorAtivo.nome}${
        comentarioLimpo ? ` | Comentário: ${comentarioLimpo}` : ''
      }`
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
          mensagem: `Produção retomada com sucesso na máquina ${p.codigoMaquina}!`,
          tipo: 'success',
        },
      ],
    };
  },

  async fecharTurno(
    state: FabricaDatabaseState,
    params: { usuarioNome: string }
  ): Promise<ServiceResult> {
    if (isOnlineServerSession()) {
      return apiClient.mutate('/apontamentos/fechamento-turno', 'POST', state, {});
    }

    const ativos = state.apontamentos.filter((a) => a.status === 'Ativo');
    const agora = new Date().toISOString();

    const nextApontamentos = state.apontamentos.map((a) =>
      a.status === 'Ativo'
        ? {
            ...a,
            qtdBoas: 0,
            refugo: 0,
            dataHoraFim: agora,
            status: 'Concluido' as const,
            fechadoAutomaticamente: true,
            validacaoStatus: 'Pendente' as const,
          }
        : a
    );

    const nextAudit = appendAuditEntry(
      state.auditLog,
      params.usuarioNome,
      'Fechamento de Fim de Turno',
      `${ativos.length} apontamento(s) em aberto encerrado(s) automaticamente e enviado(s) para Fila de Validação.`
    );

    const nextState = await storageRepository.commit({
      ...state,
      apontamentos: nextApontamentos,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem:
            ativos.length > 0
              ? `Fim de turno aplicado: ${ativos.length} apontamento(s) em aberto enviado(s) para a Fila de Validação do Supervisor.`
              : 'Nenhum apontamento em aberto encontrado para fechamento de turno.',
          tipo: ativos.length > 0 ? 'warning' : 'success',
        },
      ],
    };
  },

  async aprovarValidacao(
    state: FabricaDatabaseState,
    params: {
      idApontamento: number;
      qtdBoas: number;
      refugo: number;
      motivoRefugo?: string;
      justificativaSupervisor?: string;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const {
      idApontamento,
      qtdBoas,
      refugo,
      motivoRefugo,
      justificativaSupervisor,
      usuarioNome,
    } = params;

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/validacao/${idApontamento}/aprovar`, 'POST', state, {
        qtdBoas,
        refugo,
        motivoRefugo,
        justificativaSupervisor,
      });
    }

    if (qtdBoas < 0 || refugo < 0) {
      return {
        ok: false,
        data: state,
        notifications: [
          { mensagem: 'Quantidades de peças boas e refugos não podem ser negativas.', tipo: 'error' },
        ],
        errorCode: 'MES_QTD_NEGATIVA',
      };
    }

    if (refugo > 0 && (!motivoRefugo || !motivoRefugo.trim())) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Informe o motivo do refugo antes de aprovar.', tipo: 'warning' }],
        errorCode: 'MES_REFUGO_SEM_MOTIVO',
      };
    }

    const ap = state.apontamentos.find((a) => a.id === idApontamento);
    if (!ap) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Apontamento não encontrado.', tipo: 'error' }],
        errorCode: 'APONTAMENTO_NAO_ENCONTRADO',
      };
    }
    if (ap.validacaoStatus !== 'Pendente') {
      return {
        ok: false,
        data: state,
        notifications: [
          { mensagem: `Este registro já possui status '${ap.validacaoStatus || 'Aprovado'}'.`, tipo: 'warning' },
        ],
        errorCode: 'VALIDACAO_JA_PROCESSADA',
      };
    }

    const op = state.ordens.find((o) => o.id === ap.numOp);
    if (!op) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Ordem de Produção não encontrada.', tipo: 'error' }],
        errorCode: 'OP_NAO_ENCONTRADA',
      };
    }

    const etapas = op.etapas || [];
    const etapaIndex = etapas.findIndex((e) => e.numeroEtapa === ap.numeroEtapa);
    const totalAgora = qtdBoas + refugo;

    if (totalAgora > 0) {
      if (op.tipoOp === 'pai_montagem') {
        const lib = getLiberacaoMontagemStatus(op, state.ordens, state.apontamentos);
        if (lib.ehMontagemPai && !lib.liberada) {
          return {
            ok: false,
            data: state,
            notifications: [{ mensagem: `${lib.motivoBloqueio}`, tipo: 'error' }],
            errorCode: 'MES_MONTAGEM_BLOQUEADA_FILHAS',
          };
        }
      }
      if (etapaIndex <= 0) {
        const boasJaConcluidas = state.apontamentos
          .filter(
            (a) =>
              a.numOp === ap.numOp &&
              a.numeroEtapa === ap.numeroEtapa &&
              a.status === 'Concluido' &&
              a.validacaoStatus !== 'Rejeitado' &&
              a.id !== ap.id
          )
          .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
        const maxBoasPermitidas = Math.max(0, op.quantidade - boasJaConcluidas);
        if (qtdBoas > maxBoasPermitidas) {
          return {
            ok: false,
            data: state,
            notifications: [
              {
                mensagem: `Quantidade de peças boas (${qtdBoas}) excede o saldo restante da OP (${maxBoasPermitidas} peças).`,
                tipo: 'error',
              },
            ],
            errorCode: 'MES_TETO_EXCEDIDO',
          };
        }
      } else {
        const limite = getLimiteMaximoApontamento(ap, state.ordens, state.apontamentos);
        if (totalAgora > limite.maximo) {
          return {
            ok: false,
            data: state,
            notifications: [
              {
                mensagem: `Quantidade aprovada (${totalAgora}) excede o saldo disponível (${limite.maximo} peças - ${limite.origem}).`,
                tipo: 'error',
              },
            ],
            errorCode: 'MES_TETO_EXCEDIDO',
          };
        }
      }
    }

    const isUltimaEtapa = etapaIndex === etapas.length - 1;
    const bomOp = state.boms.find(
      (b) =>
        (op.produtoId && b.produtoId === op.produtoId) ||
        b.nome.toLowerCase() === op.produto.toLowerCase()
    );

    const materiaisBaixados =
      totalAgora > 0
        ? calcularBackflushApontamento({
            op,
            etapaIndex,
            totalEtapas: etapas.length,
            bomOp,
            materiais: state.materiais,
            qtdBoas,
            refugo,
          })
        : [];

    const nextMateriais =
      totalAgora > 0
        ? aplicarBackflushEEntradaAcabados({
            materiais: state.materiais,
            baixas: materiaisBaixados,
            produtoNome: op.produto,
            isUltimaEtapa,
            qtdBoas,
          })
        : state.materiais;

    const nextOrdens =
      totalAgora > 0
        ? state.ordens.map((o) => {
            if (o.id !== ap.numOp) return o;
            const etapasAtualizadas = descontarRefugoEtapasSeguintes(
              (o.etapas || []).map((e) => {
                if (e.numeroEtapa !== ap.numeroEtapa) return e;
                const novoSaldo = Math.max(0, e.saldoResidual - totalAgora);
                return {
                  ...e,
                  saldoResidual: novoSaldo,
                  statusExecucao:
                    novoSaldo === 0 ? ('Concluída' as const) : ('Em Execução' as const),
                };
              }),
              ap.numeroEtapa,
              refugo
            );
            const totalEt = etapasAtualizadas.length;
            const concluidas = etapasAtualizadas.filter(
              (e) => e.statusExecucao === 'Concluída'
            ).length;
            const novoProg =
              totalEt > 0
                ? Math.round((concluidas / totalEt) * 100)
                : Math.min(100, o.progresso + 20);
            const todas = totalEt > 0 && concluidas === totalEt;
            const reservasAtualizadas = o.reservasMaterial?.map((r) => {
              const bx = materiaisBaixados.find((b) => b.materialId === r.materialId);
              if (!bx) return r;
              return {
                ...r,
                quantidadeReservada: round3(Math.max(0, r.quantidadeReservada - bx.qtd)),
              };
            });
            return {
              ...o,
              etapas: etapasAtualizadas,
              progresso: novoProg,
              status: todas ? ('concluido' as StatusOrdem) : o.status,
              etapaAtual: todas ? 'Concluída e Liberada' : o.etapaAtual,
              reservasMaterial: reservasAtualizadas ?? o.reservasMaterial,
            };
          })
        : state.ordens;

    const just = justificativaSupervisor?.trim() || undefined;
    const nextApontamentos = state.apontamentos.map((a) =>
      a.id === idApontamento
        ? {
            ...a,
            qtdBoas,
            refugo,
            motivoRefugo: refugo > 0 ? motivoRefugo?.trim() : undefined,
            validacaoStatus: 'Aprovado' as const,
            validadoPor: usuarioNome,
            validadoEm: new Date().toISOString(),
            justificativaSupervisor: just,
          }
        : a
    );

    let nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Apontamento Validado (Supervisor)',
      `Apontamento #${idApontamento} (OP ${ap.numOp} Et.${ap.numeroEtapa}) APROVADO: ${qtdBoas} boas, ${refugo} refugo(s).${just ? ` Obs: ${just}` : ''}`
    );

    const notifications: ServiceNotification[] = [
      {
        mensagem: `Apontamento #${idApontamento} (OP ${ap.numOp}) aprovado com ${qtdBoas} boas e ${refugo} refugo(s)!`,
        tipo: 'success',
      },
    ];

    if (materiaisBaixados.length > 0) {
      const resumo = materiaisBaixados
        .map((m) => `${fmtNum(m.qtd)} ${m.unidade} de ${m.nome}`)
        .join(', ');
      notifications.push({
        mensagem: `Backflush aplicado na aprovação: ${resumo}.`,
        tipo: 'success',
      });
      nextAudit = appendAuditEntry(
        nextAudit,
        usuarioNome,
        'Baixa Automática (Backflush)',
        `OP ${ap.numOp} | Etapa ${ap.numeroEtapa} | Insumos consumidos: ${resumo}`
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

  async rejeitarValidacao(
    state: FabricaDatabaseState,
    params: {
      idApontamento: number;
      justificativaSupervisor: string;
      usuarioNome: string;
    }
  ): Promise<ServiceResult> {
    const { idApontamento, justificativaSupervisor, usuarioNome } = params;
    const just = justificativaSupervisor.trim();

    if (isOnlineServerSession()) {
      return apiClient.mutate(`/validacao/${idApontamento}/rejeitar`, 'POST', state, {
        justificativaSupervisor: just,
      });
    }

    if (!just) {
      return {
        ok: false,
        data: state,
        notifications: [
          {
            mensagem: 'Informe a justificativa do supervisor para rejeitar o apontamento.',
            tipo: 'warning',
          },
        ],
        errorCode: 'JUSTIFICATIVA_OBRIGATORIA',
      };
    }

    const ap = state.apontamentos.find((a) => a.id === idApontamento);
    if (!ap) {
      return {
        ok: false,
        data: state,
        notifications: [{ mensagem: 'Apontamento não encontrado.', tipo: 'error' }],
        errorCode: 'APONTAMENTO_NAO_ENCONTRADO',
      };
    }
    if (ap.validacaoStatus !== 'Pendente') {
      return {
        ok: false,
        data: state,
        notifications: [
          { mensagem: `Este registro já possui status '${ap.validacaoStatus || 'Aprovado'}'.`, tipo: 'warning' },
        ],
        errorCode: 'VALIDACAO_JA_PROCESSADA',
      };
    }

    const nextApontamentos = state.apontamentos.map((a) =>
      a.id === idApontamento
        ? {
            ...a,
            qtdBoas: 0,
            refugo: 0,
            validacaoStatus: 'Rejeitado' as const,
            validadoPor: usuarioNome,
            validadoEm: new Date().toISOString(),
            justificativaSupervisor: just,
          }
        : a
    );

    const totalValidoEtapa = nextApontamentos
      .filter(
        (a) =>
          a.numOp === ap.numOp &&
          a.numeroEtapa === ap.numeroEtapa &&
          a.status === 'Concluido' &&
          a.validacaoStatus !== 'Rejeitado'
      )
      .reduce((acc, a) => acc + (a.qtdBoas || 0) + (a.refugo || 0), 0);
    const temAtivoEtapa = nextApontamentos.some(
      (a) => a.numOp === ap.numOp && a.numeroEtapa === ap.numeroEtapa && a.status === 'Ativo'
    );

    const nextOrdens =
      totalValidoEtapa === 0 && !temAtivoEtapa
        ? state.ordens.map((o) => {
            if (o.id !== ap.numOp) return o;
            return {
              ...o,
              etapas: o.etapas?.map((e) =>
                e.numeroEtapa === ap.numeroEtapa && e.statusExecucao !== 'Concluída'
                  ? { ...e, statusExecucao: 'Pendente' as const }
                  : e
              ),
            };
          })
        : state.ordens;

    const nextAudit = appendAuditEntry(
      state.auditLog,
      usuarioNome,
      'Apontamento Rejeitado (Supervisor)',
      `Apontamento #${idApontamento} (OP ${ap.numOp} Et.${ap.numeroEtapa}) REJEITADO. Justificativa: ${just}`
    );

    const nextState = await storageRepository.commit({
      ...state,
      ordens: nextOrdens,
      apontamentos: nextApontamentos,
      auditLog: nextAudit,
    });

    return {
      ok: true,
      data: nextState,
      notifications: [
        {
          mensagem: `Apontamento #${idApontamento} rejeitado e registrado na auditoria.`,
          tipo: 'warning',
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
