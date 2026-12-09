import { useCallback, useEffect, useRef, useState } from 'react';
import {
  apiClient,
  authSession,
  AuthStatusResponse,
  engenhariaEstoqueService,
  FabricaDatabaseState,
  getDefaultState,
  isOnlineServerSession,
  loadSnapshotSync,
  mesService,
  pcpService,
  SalvarBomDTO,
  SalvarCentroDTO,
  SalvarInspecaoDTO,
  SalvarMaterialDTO,
  SalvarOperacaoDTO,
  SalvarOSDTO,
  SalvarOrdemDTO,
  SalvarProdutoDTO,
  ServiceResult,
  storageRepository,
} from '../services';
import {
  DesenhoAnexo,
  OperadorMES,
  ParadaMaquina,
  PrioridadeOrdem,
  StatusOrdem,
  UsuarioApp,
} from '../types';
import { avisosConclusaoOp } from '../domain';

export interface NotificacaoItem {
  id: number;
  mensagem: string;
  tipo: 'success' | 'warning' | 'error';
}

export interface ConfirmacaoPendente {
  titulo: string;
  mensagem: string;
  textoConfirmar?: string;
  perigoso?: boolean;
  onConfirm: () => Promise<void> | void;
}

const OFFLINE_DEFAULT_USER: UsuarioApp = {
  username: 'admin',
  name: 'Administrador PCP',
  role: 'admin',
};

export const useFabricaStore = () => {
  const [db, setDb] = useState<FabricaDatabaseState>(() => loadSnapshotSync());
  const dbRef = useRef<FabricaDatabaseState>(db);

  const [backendMode, setBackendMode] = useState<'checking' | 'online' | 'offline'>('checking');
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [usuario, setUsuario] = useState<UsuarioApp>(OFFLINE_DEFAULT_USER);

  const [operadorAtivo, setOperadorAtivo] = useState<OperadorMES>(
    () => db.operadores[0] || getDefaultState().operadores[0]
  );

  const [temaEscuro, setTemaEscuro] = useState<boolean>(
    () => storageRepository.getTheme() === 'dark'
  );

  const [loading, setLoading] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notificacoes, setNotificacoes] = useState<NotificacaoItem[]>([]);
  const [confirmacao, setConfirmacao] = useState<ConfirmacaoPendente | null>(null);

  useEffect(() => {
    dbRef.current = db;
  }, [db]);

  useEffect(() => {
    if (temaEscuro) {
      document.documentElement.classList.add('dark');
      storageRepository.setTheme(true);
    } else {
      document.documentElement.classList.remove('dark');
      storageRepository.setTheme(false);
    }
  }, [temaEscuro]);

  // Monitorar sessao JWT em memoria
  useEffect(() => {
    return authSession.subscribe((sess) => {
      if (backendMode === 'online') {
        const authed = Boolean(sess.token && sess.user);
        setIsAuthenticated(authed);
        if (sess.user) {
          setUsuario(sess.user);
        } else {
          setUsuario(OFFLINE_DEFAULT_USER);
        }
      }
    });
  }, [backendMode]);

  // Detectar servidor On-Premise (/api/v1/health) ao iniciar
  useEffect(() => {
    let active = true;
    const init = async () => {
      const hasBackend = await apiClient.checkHealth();
      if (!active) return;

      if (!hasBackend) {
        setBackendMode('offline');
        setIsAuthenticated(true);
        const offlineDb = loadSnapshotSync();
        dbRef.current = offlineDb;
        setDb(offlineDb);
        return;
      }

      setBackendMode('online');
      try {
        const status = await apiClient.fetchAuthStatus();
        if (!active) return;
        setAuthStatus(status);
      } catch (err) {
        if (!active) return;
        setAuthError(
          err instanceof Error ? err.message : 'Falha ao consultar autenticação no servidor.'
        );
      }

      const memUser = authSession.getUser();
      if (memUser && authSession.getToken()) {
        setUsuario(memUser);
        setIsAuthenticated(true);
        try {
          const snap = await apiClient.fetchSnapshot();
          if (!active) return;
          dbRef.current = snap;
          setDb(snap);
        } catch {
          authSession.clear();
          setIsAuthenticated(false);
        }
      } else {
        setIsAuthenticated(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

  const syncOperadorComUsuario = useCallback(
    (snap: FabricaDatabaseState, user: UsuarioApp) => {
      if (user.matricula) {
        const match = snap.operadores.find((o) => o.matricula === user.matricula);
        if (match) {
          setOperadorAtivo(match);
          return;
        }
      }
      setOperadorAtivo((prev) => {
        const stillExists = snap.operadores.find((o) => o.matricula === prev?.matricula);
        return stillExists || snap.operadores[0];
      });
    },
    []
  );

  // SSE em tempo real para paineis Andon, Dashboard e Terminal
  useEffect(() => {
    if (backendMode !== 'online' || !isAuthenticated) return;

    const unsubscribe = apiClient.subscribeAndonStream(() => {
      void apiClient
        .fetchSnapshot()
        .then((snap) => {
          dbRef.current = snap;
          setDb(snap);
        })
        .catch(() => {
          // erros 401 ja encerram sessao dentro do apiClient
        });
    });

    return unsubscribe;
  }, [backendMode, isAuthenticated]);

  const addNotificacao = useCallback(
    (mensagem: string, tipo: 'success' | 'warning' | 'error' = 'success') => {
      const id = Date.now() + Math.random();
      setNotificacoes((prev) => [...prev, { id, mensagem, tipo }]);
      setTimeout(() => {
        setNotificacoes((prev) => prev.filter((n) => n.id !== id));
      }, 4000);
    },
    []
  );

  const login = useCallback(
    async (username: string, password: string): Promise<boolean> => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        const { user } = await apiClient.login({ username, password });
        setUsuario(user);
        const snap = await apiClient.fetchSnapshot();
        dbRef.current = snap;
        setDb(snap);
        syncOperadorComUsuario(snap, user);
        setIsAuthenticated(true);
        addNotificacao(`Bem-vindo(a), ${user.name}!`, 'success');
        return true;
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Falha na autenticação.');
        return false;
      } finally {
        setAuthLoading(false);
      }
    },
    [addNotificacao, syncOperadorComUsuario]
  );

  const bootstrapAdmin = useCallback(
    async (username: string, name: string, password: string): Promise<boolean> => {
      setAuthLoading(true);
      setAuthError(null);
      try {
        const { user } = await apiClient.bootstrapAdmin({ username, name, password });
        setAuthStatus({ adminConfigured: true, envPasscodeActive: false, registrationLocked: true });
        setUsuario(user);
        const snap = await apiClient.fetchSnapshot();
        dbRef.current = snap;
        setDb(snap);
        syncOperadorComUsuario(snap, user);
        setIsAuthenticated(true);
        addNotificacao(`Administrador '${user.username}' configurado com sucesso!`, 'success');
        return true;
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Falha ao configurar administrador.');
        return false;
      } finally {
        setAuthLoading(false);
      }
    },
    [addNotificacao, syncOperadorComUsuario]
  );

  const logout = useCallback(async () => {
    authSession.clear();
    setAuthError(null);
    if (backendMode === 'online') {
      setIsAuthenticated(false);
      try {
        const status = await apiClient.fetchAuthStatus();
        setAuthStatus(status);
      } catch {
        // manter status anterior
      }
    } else {
      addNotificacao('Sessão local redefinida.', 'warning');
    }
  }, [addNotificacao, backendMode]);

  const handleTrocarMinhaSenha = useCallback(
    async (senhaAtual: string, novaSenha: string): Promise<boolean> => {
      try {
        const updatedUser = await apiClient.trocarMinhaSenha({ senhaAtual, novaSenha });
        authSession.updateUser(updatedUser);
        setUsuario(updatedUser);
        addNotificacao('Senha alterada com sucesso!', 'success');
        return true;
      } catch (err) {
        addNotificacao(err instanceof Error ? err.message : 'Erro ao alterar senha.', 'error');
        return false;
      }
    },
    [addNotificacao]
  );

  const solicitarConfirmacao = useCallback((config: ConfirmacaoPendente) => {
    setConfirmacao(config);
  }, []);

  const cancelarConfirmacao = useCallback(() => {
    setConfirmacao(null);
  }, []);

  const executarConfirmacao = useCallback(async () => {
    if (!confirmacao) return;
    const action = confirmacao.onConfirm;
    setConfirmacao(null);
    await action();
  }, [confirmacao]);

  const applyServiceResult = useCallback(
    (res: ServiceResult): boolean => {
      if (res.ok) {
        dbRef.current = res.data;
        setDb(res.data);
        setError(null);
      } else if (res.errorCode) {
        const firstErr = res.notifications.find((n) => n.tipo === 'error');
        setError(firstErr?.mensagem || res.errorCode);
      }
      res.notifications.forEach((n) => addNotificacao(n.mensagem, n.tipo));
      return res.ok;
    },
    [addNotificacao]
  );

  const runMutation = useCallback(
    async (
      fn: (current: FabricaDatabaseState) => Promise<ServiceResult>
    ): Promise<boolean> => {
      setIsSubmitting(true);
      try {
        const res = await fn(dbRef.current);
        return applyServiceResult(res);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Erro inesperado ao persistir operação.';
        setError(msg);
        addNotificacao(msg, 'error');
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },
    [addNotificacao, applyServiceResult]
  );

  const recarregarDados = useCallback(async () => {
    setLoading(true);
    try {
      const loaded = isOnlineServerSession()
        ? await apiClient.fetchSnapshot()
        : await storageRepository.load();
      dbRef.current = loaded;
      setDb(loaded);
      setError(null);
      addNotificacao('Dados sincronizados em tempo real!', 'success');
    } catch {
      setError('Falha ao recarregar dados.');
      addNotificacao('Erro ao recarregar dados.', 'error');
    } finally {
      setLoading(false);
    }
  }, [addNotificacao]);

  // Ações MES / Andon
  const handleIniciarProducao = useCallback(
    (numOp: string, numeroEtapa: number, codigoMaquina: string) =>
      runMutation((state) =>
        mesService.iniciarProducao(state, {
          numOp,
          numeroEtapa,
          codigoMaquina,
          operadorAtivo,
          usuarioNome: usuario.name,
        })
      ),
    [operadorAtivo, runMutation, usuario.name]
  );

  const handleFecharApontamento = useCallback(
    (idApontamento: number, qtdBoas: number, refugo: number, motivoRefugo?: string) =>
      runMutation((state) =>
        mesService.fecharApontamento(state, {
          idApontamento,
          qtdBoas,
          refugo,
          motivoRefugo,
          operadorAtivo,
          usuarioNome: usuario.name,
        })
      ),
    [operadorAtivo, runMutation, usuario.name]
  );

  const handleRegistrarParada = useCallback(
    (codigoMaquina: string, motivo: ParadaMaquina['motivo'], observacoes?: string) =>
      runMutation((state) =>
        mesService.registrarParada(state, {
          codigoMaquina,
          motivo,
          observacoes,
          operadorAtivo,
          usuarioNome: usuario.name,
        })
      ),
    [operadorAtivo, runMutation, usuario.name]
  );

  const handleRetomarParada = useCallback(
    (idParada: number, comentarioRetomada?: string) =>
      runMutation((state) =>
        mesService.retomarParada(state, {
          idParada,
          comentarioRetomada,
          operadorAtivo,
          usuarioNome: usuario.name,
        })
      ),
    [operadorAtivo, runMutation, usuario.name]
  );

  const handleFecharTurno = useCallback(
    () =>
      runMutation((state) =>
        mesService.fecharTurno(state, { usuarioNome: usuario.name })
      ),
    [runMutation, usuario.name]
  );

  const handleAprovarValidacao = useCallback(
    (
      idApontamento: number,
      qtdBoas: number,
      refugo: number,
      motivoRefugo?: string,
      justificativaSupervisor?: string
    ) =>
      runMutation((state) =>
        mesService.aprovarValidacao(state, {
          idApontamento,
          qtdBoas,
          refugo,
          motivoRefugo,
          justificativaSupervisor,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleRejeitarValidacao = useCallback(
    (idApontamento: number, justificativaSupervisor: string) =>
      runMutation((state) =>
        mesService.rejeitarValidacao(state, {
          idApontamento,
          justificativaSupervisor,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleAlternarStatusMaquina = useCallback(
    (idCentro: number, novoStatus: 'Ativa' | 'Parada' | 'Manutenção') =>
      runMutation((state) =>
        mesService.alternarStatusMaquina(state, { idCentro, novoStatus })
      ),
    [runMutation]
  );

  // Ações PCP
  const handleSalvarOrdem = useCallback(
    (dados: SalvarOrdemDTO) =>
      runMutation((state) =>
        pcpService.salvarOrdem(state, { dados, usuarioNome: usuario.name })
      ),
    [runMutation, usuario.name]
  );

  const handleAvancarEtapa = useCallback(
    (id: string) =>
      runMutation((state) =>
        pcpService.avancarEtapaOrdem(state, { id, usuarioNome: usuario.name })
      ),
    [runMutation, usuario.name]
  );

  const handleFinalizarOrdem = useCallback(
    (id: string) => {
      const { ordens, apontamentos } = dbRef.current;
      const op = ordens.find((o) => o.id === id);
      if (!op) return;
      const avisos = avisosConclusaoOp(op, ordens, apontamentos);
      const mensagem =
        avisos.length === 0
          ? `Concluir a OP ${id} (${op.produto})? Todas as etapas ficam como concluídas.`
          : `Atenção, a OP ${id} ainda não terminou no chão de fábrica:\n• ${avisos.join('\n• ')}\n\nSe concluir agora, todas as etapas ficam como concluídas mesmo assim.`;
      solicitarConfirmacao({
        titulo: 'Concluir Ordem de Produção',
        mensagem,
        textoConfirmar: avisos.length === 0 ? 'Concluir OP' : 'Concluir mesmo assim',
        perigoso: avisos.length > 0,
        onConfirm: async () => {
          await runMutation((state) =>
            pcpService.finalizarOrdem(state, { id, usuarioNome: usuario.name })
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao, usuario.name]
  );

  const handleExcluirOrdem = useCallback(
    (id: string) => {
      const filhasCount = dbRef.current.ordens.filter((o) => o.opPaiId === id).length;
      const avisoFilhas =
        filhasCount > 0
          ? ` Atenção: ${filhasCount} OP(s) filha(s) vinculada(s) também serão excluídas em cascata.`
          : '';
      solicitarConfirmacao({
        titulo: 'Excluir Ordem de Produção',
        mensagem: `Deseja realmente excluir a ordem de produção ${id}? Todas as reservas de matéria-prima serão liberadas no estoque.${avisoFilhas}`,
        textoConfirmar: 'Excluir OP',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            pcpService.excluirOrdem(state, { id, usuarioNome: usuario.name })
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao, usuario.name]
  );

  const handleMudarStatusOrdem = useCallback(
    (id: string, novoStatus: StatusOrdem) =>
      runMutation((state) =>
        pcpService.mudarStatusOrdem(state, {
          id,
          novoStatus,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleReagendarOrdemAps = useCallback(
    (
      id: string,
      dados: { dataInicio?: string; previsaoEntrega?: string | null; prioridade?: PrioridadeOrdem }
    ) =>
      runMutation((state) =>
        pcpService.reagendarOrdemAps(state, {
          id,
          dataInicio: dados.dataInicio,
          previsaoEntrega: dados.previsaoEntrega,
          prioridade: dados.prioridade,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleSalvarOS = useCallback(
    (dados: SalvarOSDTO) =>
      runMutation((state) =>
        pcpService.salvarOS(state, { dados, usuarioNome: usuario.name })
      ),
    [runMutation, usuario.name]
  );

  const handleExcluirOS = useCallback(
    (id: string) => {
      solicitarConfirmacao({
        titulo: 'Excluir Ordem de Serviço',
        mensagem: `Deseja excluir a OS ${id}?`,
        textoConfirmar: 'Excluir OS',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            pcpService.excluirOS(state, { id, usuarioNome: usuario.name })
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao, usuario.name]
  );

  // Ações Engenharia, Qualidade, Estoque & Auditoria
  const handleSalvarProduto = useCallback(
    (dados: SalvarProdutoDTO) =>
      runMutation((state) =>
        engenhariaEstoqueService.salvarProduto(state, {
          dados,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleExcluirProduto = useCallback(
    (id: number) => {
      const prod = dbRef.current.produtos.find((p) => p.id === id);
      if (!prod) return;
      solicitarConfirmacao({
        titulo: 'Excluir Produto',
        mensagem: `Deseja excluir o produto "${prod.nome}" do catálogo?`,
        textoConfirmar: 'Excluir Produto',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            engenhariaEstoqueService.excluirProduto(state, {
              id,
              usuarioNome: usuario.name,
            })
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao, usuario.name]
  );

  const handleSalvarRoteiroProduto = useCallback(
    (produtoId: number, produtoNome: string) =>
      runMutation((state) =>
        engenhariaEstoqueService.salvarRoteiroProduto(state, {
          produtoId,
          produtoNome,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleSalvarComponente = useCallback(
    (roteiroId: number, nomeComponente: string) =>
      runMutation((state) =>
        engenhariaEstoqueService.salvarComponente(state, {
          roteiroId,
          nomeComponente,
        })
      ),
    [runMutation]
  );

  const handleSalvarOperacao = useCallback(
    (dados: SalvarOperacaoDTO) =>
      runMutation((state) => engenhariaEstoqueService.salvarOperacao(state, dados)),
    [runMutation]
  );

  const handleExcluirOperacao = useCallback(
    (roteiroId: number, componenteId: number, operacaoId: number) => {
      solicitarConfirmacao({
        titulo: 'Excluir Operação',
        mensagem: 'Deseja excluir esta operação do roteiro?',
        textoConfirmar: 'Excluir',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            engenhariaEstoqueService.excluirOperacao(state, {
              roteiroId,
              componenteId,
              operacaoId,
            })
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao]
  );

  const handleExcluirComponente = useCallback(
    (roteiroId: number, componenteId: number) => {
      solicitarConfirmacao({
        titulo: 'Excluir Componente',
        mensagem: 'Deseja excluir este componente e todas as suas operações?',
        textoConfirmar: 'Excluir',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            engenhariaEstoqueService.excluirComponente(state, {
              roteiroId,
              componenteId,
            })
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao]
  );

  const handleExcluirRoteiro = useCallback(
    (roteiroId: number) => {
      solicitarConfirmacao({
        titulo: 'Excluir Roteiro',
        mensagem: 'Deseja excluir este roteiro de fabricação completo?',
        textoConfirmar: 'Excluir Roteiro',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            engenhariaEstoqueService.excluirRoteiro(state, roteiroId)
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao]
  );

  const handleSalvarBom = useCallback(
    (dados: SalvarBomDTO) =>
      runMutation((state) => engenhariaEstoqueService.salvarBom(state, dados)),
    [runMutation]
  );

  const handleExcluirBom = useCallback(
    (id: number) => {
      solicitarConfirmacao({
        titulo: 'Excluir Estrutura BoM',
        mensagem: 'Deseja excluir esta estrutura BoM?',
        textoConfirmar: 'Excluir',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) => engenhariaEstoqueService.excluirBom(state, id));
        },
      });
    },
    [runMutation, solicitarConfirmacao]
  );

  const handleSalvarCentro = useCallback(
    (dados: SalvarCentroDTO) =>
      runMutation((state) => engenhariaEstoqueService.salvarCentro(state, dados)),
    [runMutation]
  );

  const handleExcluirCentro = useCallback(
    (id: number) => {
      solicitarConfirmacao({
        titulo: 'Excluir Centro de Trabalho',
        mensagem: 'Deseja excluir este centro de usinagem?',
        textoConfirmar: 'Excluir',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) => engenhariaEstoqueService.excluirCentro(state, id));
        },
      });
    },
    [runMutation, solicitarConfirmacao]
  );

  const handleSalvarInspecao = useCallback(
    (dados: SalvarInspecaoDTO) =>
      runMutation((state) =>
        engenhariaEstoqueService.salvarInspecao(state, {
          dados,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleExcluirInspecao = useCallback(
    (id: number) => {
      solicitarConfirmacao({
        titulo: 'Excluir Inspeção',
        mensagem: 'Deseja excluir este laudo de inspeção?',
        textoConfirmar: 'Excluir',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            engenhariaEstoqueService.excluirInspecao(state, id)
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao]
  );

  const handleSalvarMaterial = useCallback(
    (dados: SalvarMaterialDTO) =>
      runMutation((state) => engenhariaEstoqueService.salvarMaterial(state, dados)),
    [runMutation]
  );

  const handleMovimentarEstoque = useCallback(
    (materialId: number, tipo: 'entrada' | 'saida', quantidade: number) =>
      runMutation((state) =>
        engenhariaEstoqueService.movimentarEstoque(state, {
          materialId,
          tipo,
          quantidade,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleExcluirMaterial = useCallback(
    (id: number) => {
      solicitarConfirmacao({
        titulo: 'Excluir Material',
        mensagem: 'Deseja excluir este item do estoque?',
        textoConfirmar: 'Excluir',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            engenhariaEstoqueService.excluirMaterial(state, id)
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao]
  );

  const handleLimparHistorico = useCallback(() => {
    solicitarConfirmacao({
      titulo: 'Limpar Histórico de Auditoria',
      mensagem: 'Deseja limpar todo o histórico de auditoria do sistema?',
      textoConfirmar: 'Limpar Tudo',
      perigoso: true,
      onConfirm: async () => {
        await runMutation((state) => engenhariaEstoqueService.limparHistorico(state));
      },
    });
  }, [runMutation, solicitarConfirmacao]);

  const handleBackup = useCallback(() => {
    try {
      const current = dbRef.current;
      const backupDados = {
        versao: '6.2 - MES & PCP On-Premise SQLite',
        dataExportacao: new Date().toISOString(),
        ...current,
      };
      const blob = new Blob([JSON.stringify(backupDados, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `backup_fabrica_pro_mes_${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      URL.revokeObjectURL(url);
      addNotificacao('Backup do banco de dados completo exportado com sucesso!', 'success');
    } catch {
      addNotificacao('Erro ao exportar backup', 'error');
    }
  }, [addNotificacao]);

  const handleRestaurarBackup = useCallback(
    (dadosJson: string) =>
      runMutation((state) =>
        engenhariaEstoqueService.restaurarBackup(state, {
          dadosJson,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleResetarPadrao = useCallback(() => {
    solicitarConfirmacao({
      titulo: 'Restaurar Padrões de Fábrica',
      mensagem:
        'Deseja restaurar a base de dados padrão da fábrica? Todas as alterações atuais serão substituídas.',
      textoConfirmar: 'Restaurar Padrão',
      perigoso: true,
      onConfirm: async () => {
        await runMutation((state) =>
          engenhariaEstoqueService.resetarPadrao(usuario.name, state)
        );
      },
    });
  }, [runMutation, solicitarConfirmacao, usuario.name]);

  const handleAnexarDesenho = useCallback(
    (params: {
      produtoId: number;
      opId?: string | null;
      nomeArquivo: string;
      mimeType: DesenhoAnexo['mimeType'];
      tamanhoBytes: number;
      conteudoBase64: string;
    }) =>
      runMutation((state) =>
        engenhariaEstoqueService.anexarDesenho(state, {
          ...params,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const handleExcluirDesenho = useCallback(
    (id: number) => {
      solicitarConfirmacao({
        titulo: 'Excluir Desenho Técnico',
        mensagem: 'Deseja remover permanentemente este desenho anexo?',
        textoConfirmar: 'Excluir Desenho',
        perigoso: true,
        onConfirm: async () => {
          await runMutation((state) =>
            engenhariaEstoqueService.excluirDesenho(state, {
              id,
              usuarioNome: usuario.name,
            })
          );
        },
      });
    },
    [runMutation, solicitarConfirmacao, usuario.name]
  );

  const handleSalvarParametros = useCallback(
    (
      fimTurno: string,
      comentarioParadaMin: number,
      oeeMetaPadrao?: number,
      retencaoBackupDias?: number
    ) =>
      runMutation((state) =>
        engenhariaEstoqueService.salvarParametrosSistema(state, {
          fimTurno,
          comentarioParadaMin,
          oeeMetaPadrao,
          retencaoBackupDias,
          usuarioNome: usuario.name,
        })
      ),
    [runMutation, usuario.name]
  );

  const validacaoPendenteCount = db.apontamentos.filter(
    (a) => a.validacaoStatus === 'Pendente'
  ).length;

  return {
    ...db,
    validacaoPendenteCount,
    backendMode,
    authStatus,
    isAuthenticated,
    authLoading,
    authError,
    login,
    bootstrapAdmin,
    logout,
    handleTrocarMinhaSenha,
    usuario,
    setUsuario,
    operadorAtivo,
    setOperadorAtivo,
    temaEscuro,
    setTemaEscuro,
    loading,
    isSubmitting,
    error,
    clearError: () => setError(null),
    notificacoes,
    addNotificacao,
    confirmacao,
    solicitarConfirmacao,
    cancelarConfirmacao,
    executarConfirmacao,
    recarregarDados,
    handleIniciarProducao,
    handleFecharApontamento,
    handleRegistrarParada,
    handleRetomarParada,
    handleFecharTurno,
    handleAprovarValidacao,
    handleRejeitarValidacao,
    handleAlternarStatusMaquina,
    handleSalvarOrdem,
    handleAvancarEtapa,
    handleFinalizarOrdem,
    handleExcluirOrdem,
    handleMudarStatusOrdem,
    handleReagendarOrdemAps,
    handleSalvarOS,
    handleExcluirOS,
    handleSalvarProduto,
    handleExcluirProduto,
    handleSalvarRoteiroProduto,
    handleSalvarComponente,
    handleSalvarOperacao,
    handleExcluirOperacao,
    handleExcluirComponente,
    handleExcluirRoteiro,
    handleSalvarBom,
    handleExcluirBom,
    handleSalvarCentro,
    handleExcluirCentro,
    handleSalvarInspecao,
    handleExcluirInspecao,
    handleSalvarMaterial,
    handleMovimentarEstoque,
    handleExcluirMaterial,
    handleAnexarDesenho,
    handleExcluirDesenho,
    handleSalvarParametros,
    handleLimparHistorico,
    handleBackup,
    handleRestaurarBackup,
    handleResetarPadrao,
  };
};
