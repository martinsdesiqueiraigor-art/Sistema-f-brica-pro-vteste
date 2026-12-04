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
import { OperadorMES, ParadaMaquina, StatusOrdem, UsuarioApp } from '../types';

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
        addNotificacao(`🔓 Bem-vindo(a), ${user.name}!`, 'success');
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
        addNotificacao(`🛡️ Administrador '${user.username}' configurado com sucesso!`, 'success');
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
      addNotificacao('🔄 Dados sincronizados em tempo real!', 'success');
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
    (idParada: number) =>
      runMutation((state) =>
        mesService.retomarParada(state, {
          idParada,
          operadorAtivo,
          usuarioNome: usuario.name,
        })
      ),
    [operadorAtivo, runMutation, usuario.name]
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
    (id: string) =>
      runMutation((state) =>
        pcpService.finalizarOrdem(state, { id, usuarioNome: usuario.name })
      ),
    [runMutation, usuario.name]
  );

  const handleExcluirOrdem = useCallback(
    (id: string) => {
      solicitarConfirmacao({
        titulo: 'Excluir Ordem de Produção',
        mensagem: `Deseja realmente excluir a ordem de produção ${id}? Todas as reservas de matéria-prima desta OP serão liberadas no estoque.`,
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
      addNotificacao('💾 Backup do banco de dados completo exportado com sucesso!', 'success');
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
        '⚠️ Deseja restaurar a base de dados padrão da fábrica? Todas as alterações atuais serão substituídas.',
      textoConfirmar: 'Restaurar Padrão',
      perigoso: true,
      onConfirm: async () => {
        await runMutation((state) =>
          engenhariaEstoqueService.resetarPadrao(usuario.name, state)
        );
      },
    });
  }, [runMutation, solicitarConfirmacao, usuario.name]);

  return {
    ...db,
    backendMode,
    authStatus,
    isAuthenticated,
    authLoading,
    authError,
    login,
    bootstrapAdmin,
    logout,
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
    cancelarConfirmacao,
    executarConfirmacao,
    recarregarDados,
    handleIniciarProducao,
    handleFecharApontamento,
    handleRegistrarParada,
    handleRetomarParada,
    handleAlternarStatusMaquina,
    handleSalvarOrdem,
    handleAvancarEtapa,
    handleFinalizarOrdem,
    handleExcluirOrdem,
    handleMudarStatusOrdem,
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
    handleLimparHistorico,
    handleBackup,
    handleRestaurarBackup,
    handleResetarPadrao,
  };
};
