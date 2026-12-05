import {
  ApsCargaMaquinasResultado,
  HistoricoApontamentosPage,
  ModoAps,
  PrioridadeOrdem,
  RelatorioAgingOpItem,
  RelatorioOeeMaquinaItem,
  RelatorioParetoParadaItem,
  RelatorioProdutividadeOperadorItem,
  SaudeSistemaInfo,
  UsuarioApp,
} from '../types';
import { authSession } from './authSession';
import { FabricaDatabaseState, ServiceNotification, ServiceResult } from './types';

export interface AuthStatusResponse {
  adminConfigured: boolean;
  envPasscodeActive: boolean;
  registrationLocked: boolean;
}

export interface UsuarioSistemaDTO extends UsuarioApp {
  ativo: boolean;
  trocarSenhaProximoAcesso?: boolean;
  tentativasFalhas?: number;
  bloqueadoAte?: string | null;
}

interface ApiErrorPayload {
  error?: {
    code?: string;
    message?: string;
  };
}

let backendDetected: boolean | null = null;

export const isHttpOrigin = (): boolean => {
  if (typeof window === 'undefined') return false;
  return window.location.protocol === 'http:' || window.location.protocol === 'https:';
};

export const isOnlineServerSession = (): boolean => {
  return backendDetected === true && authSession.isAuthenticated();
};

export const setBackendDetected = (detected: boolean): void => {
  backendDetected = detected;
};

export const getBackendDetected = (): boolean | null => backendDetected;

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function rawRequest<T>(
  path: string,
  options: RequestInit = {},
  authenticated = true
): Promise<{ status: number; ok: boolean; data: T | null; errorCode?: string; errorMessage?: string }> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (authenticated) {
    const token = authSession.getToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const res = await fetch(`/api/v1${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401 && authenticated) {
    authSession.clear();
  }

  const body = await parseJsonSafe<T & ApiErrorPayload>(res);
  if (!res.ok) {
    return {
      status: res.status,
      ok: false,
      data: null,
      errorCode: body?.error?.code || `HTTP_${res.status}`,
      errorMessage: body?.error?.message || `Falha na requisição (${res.status}).`,
    };
  }

  return {
    status: res.status,
    ok: true,
    data: body as T,
  };
}

export const apiClient = {
  async checkHealth(): Promise<boolean> {
    if (!isHttpOrigin()) {
      backendDetected = false;
      return false;
    }
    try {
      const res = await fetch('/api/v1/health', { cache: 'no-store' });
      if (!res.ok) {
        backendDetected = false;
        return false;
      }
      const data = await parseJsonSafe<{ ok?: boolean }>(res);
      backendDetected = Boolean(data?.ok);
      return backendDetected;
    } catch {
      backendDetected = false;
      return false;
    }
  },

  async fetchAuthStatus(): Promise<AuthStatusResponse> {
    const res = await rawRequest<AuthStatusResponse>('/auth/status', { method: 'GET' }, false);
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Não foi possível verificar o status de autenticação.');
    }
    return res.data;
  },

  async bootstrapAdmin(params: {
    username: string;
    name: string;
    password: string;
  }): Promise<{ accessToken: string; user: UsuarioApp }> {
    const res = await rawRequest<{ accessToken: string; user: UsuarioApp }>(
      '/auth/bootstrap-admin',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
      false
    );
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao configurar conta de administrador inicial.');
    }
    authSession.setSession(res.data.accessToken, res.data.user);
    return res.data;
  },

  async login(params: {
    username: string;
    password: string;
  }): Promise<{ accessToken: string; user: UsuarioApp }> {
    const res = await rawRequest<{ accessToken: string; user: UsuarioApp }>(
      '/auth/login',
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
      false
    );
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Usuário ou senha inválidos.');
    }
    authSession.setSession(res.data.accessToken, res.data.user);
    return res.data;
  },

  async fetchSnapshot(): Promise<FabricaDatabaseState> {
    const res = await rawRequest<FabricaDatabaseState>('/snapshot', { method: 'GET' }, true);
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao carregar dados do servidor.');
    }
    return res.data;
  },

  async mutate(
    path: string,
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    currentState: FabricaDatabaseState,
    body?: unknown
  ): Promise<ServiceResult> {
    const res = await rawRequest<{
      ok: boolean;
      data: FabricaDatabaseState;
      notifications?: ServiceNotification[];
    }>(
      path,
      {
        method,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      },
      true
    );

    if (!res.ok || !res.data) {
      return {
        ok: false,
        data: currentState,
        notifications: [
          {
            mensagem: res.errorMessage || 'Operação recusada pelo servidor.',
            tipo: res.status === 422 ? 'warning' : 'error',
          },
        ],
        errorCode: res.errorCode || 'API_ERROR',
      };
    }

    return {
      ok: true,
      data: res.data.data,
      notifications: res.data.notifications || [],
    };
  },

  async fetchDesenhoBlobUrl(id: number): Promise<{ url: string; mimeType: string }> {
    const headers = new Headers();
    const token = authSession.getToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const res = await fetch(`/api/v1/desenhos/${id}/arquivo`, {
      method: 'GET',
      headers,
    });
    if (res.status === 401) {
      authSession.clear();
      throw new Error('Sessão expirada. Faça login novamente para visualizar o desenho.');
    }
    if (!res.ok) {
      const errBody = await parseJsonSafe<ApiErrorPayload>(res);
      throw new Error(
        errBody?.error?.message || `Erro ao carregar arquivo do desenho (${res.status}).`
      );
    }
    const blob = await res.blob();
    const mimeType = res.headers.get('Content-Type') || blob.type || 'application/octet-stream';
    return {
      url: URL.createObjectURL(blob),
      mimeType,
    };
  },

  async listUsuarios(): Promise<UsuarioSistemaDTO[]> {
    const res = await rawRequest<{ usuarios: UsuarioSistemaDTO[] }>('/usuarios', { method: 'GET' }, true);
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Falha ao carregar usuários.');
    }
    return res.data.usuarios;
  },

  async createUsuario(payload: {
    username: string;
    name: string;
    password: string;
    role: UsuarioApp['role'];
    matricula?: string;
    turno?: string;
  }): Promise<void> {
    const res = await rawRequest<{ ok: boolean }>(
      '/usuarios',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      true
    );
    if (!res.ok) {
      throw new Error(res.errorMessage || 'Erro ao criar usuário.');
    }
  },

  async updateUsuario(
    username: string,
    payload: { ativo?: boolean; role?: UsuarioApp['role'] }
  ): Promise<void> {
    const res = await rawRequest<{ ok: boolean }>(
      `/usuarios/${encodeURIComponent(username)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
      true
    );
    if (!res.ok) {
      throw new Error(res.errorMessage || 'Erro ao atualizar usuário.');
    }
  },

  async trocarMinhaSenha(payload: {
    senhaAtual: string;
    novaSenha: string;
  }): Promise<UsuarioApp> {
    const res = await rawRequest<{ ok: boolean; user: UsuarioApp }>(
      '/auth/trocar-senha',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      true
    );
    if (!res.ok || !res.data?.user) {
      throw new Error(res.errorMessage || 'Erro ao alterar senha.');
    }
    return res.data.user;
  },

  async resetSenhaUsuario(
    username: string,
    payload: { novaSenha: string; trocarNoProximoAcesso?: boolean }
  ): Promise<void> {
    const res = await rawRequest<{ ok: boolean }>(
      `/usuarios/${encodeURIComponent(username)}/reset-senha`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      true
    );
    if (!res.ok) {
      throw new Error(res.errorMessage || 'Erro ao redefinir senha do usuário.');
    }
  },

  async desbloquearUsuario(username: string): Promise<void> {
    const res = await rawRequest<{ ok: boolean }>(
      `/usuarios/${encodeURIComponent(username)}/desbloquear`,
      {
        method: 'POST',
      },
      true
    );
    if (!res.ok) {
      throw new Error(res.errorMessage || 'Erro ao desbloquear conta.');
    }
  },

  async fetchHistoricoApontamentos(params: {
    busca?: string;
    operador?: string;
    maquina?: string;
    status?: string;
    dataInicio?: string;
    dataFim?: string;
    page?: number;
    pageSize?: number;
  }): Promise<HistoricoApontamentosPage> {
    const qs = new URLSearchParams();
    if (params.busca) qs.set('busca', params.busca);
    if (params.operador) qs.set('operador', params.operador);
    if (params.maquina) qs.set('maquina', params.maquina);
    if (params.status) qs.set('status', params.status);
    if (params.dataInicio) qs.set('dataInicio', params.dataInicio);
    if (params.dataFim) qs.set('dataFim', params.dataFim);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    const qStr = qs.toString();
    const res = await rawRequest<HistoricoApontamentosPage>(
      `/apontamentos/historico${qStr ? `?${qStr}` : ''}`,
      { method: 'GET' },
      true
    );
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao consultar histórico global.');
    }
    return res.data;
  },

  async fetchRelatorioOee(params?: {
    maquina?: string;
    dataInicio?: string;
    dataFim?: string;
  }): Promise<RelatorioOeeMaquinaItem[]> {
    const qs = new URLSearchParams();
    if (params?.maquina) qs.set('maquina', params.maquina);
    if (params?.dataInicio) qs.set('dataInicio', params.dataInicio);
    if (params?.dataFim) qs.set('dataFim', params.dataFim);
    const qStr = qs.toString();
    const res = await rawRequest<{ items: RelatorioOeeMaquinaItem[] }>(
      `/relatorios/oee-maquinas${qStr ? `?${qStr}` : ''}`,
      { method: 'GET' },
      true
    );
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao gerar relatório OEE.');
    }
    return res.data.items;
  },

  async fetchRelatorioPareto(params?: {
    maquina?: string;
    dataInicio?: string;
    dataFim?: string;
  }): Promise<RelatorioParetoParadaItem[]> {
    const qs = new URLSearchParams();
    if (params?.maquina) qs.set('maquina', params.maquina);
    if (params?.dataInicio) qs.set('dataInicio', params.dataInicio);
    if (params?.dataFim) qs.set('dataFim', params.dataFim);
    const qStr = qs.toString();
    const res = await rawRequest<{ items: RelatorioParetoParadaItem[] }>(
      `/relatorios/pareto-paradas${qStr ? `?${qStr}` : ''}`,
      { method: 'GET' },
      true
    );
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao gerar Pareto de paradas.');
    }
    return res.data.items;
  },

  async fetchRelatorioAging(apenasAbertas?: boolean): Promise<RelatorioAgingOpItem[]> {
    const qStr = apenasAbertas ? '?apenasAbertas=true' : '';
    const res = await rawRequest<{ items: RelatorioAgingOpItem[] }>(
      `/relatorios/aging-ops${qStr}`,
      { method: 'GET' },
      true
    );
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao gerar Aging de OPs.');
    }
    return res.data.items;
  },

  async fetchRelatorioProdutividade(params?: {
    operador?: string;
    maquina?: string;
    dataInicio?: string;
    dataFim?: string;
  }): Promise<RelatorioProdutividadeOperadorItem[]> {
    const qs = new URLSearchParams();
    if (params?.operador) qs.set('operador', params.operador);
    if (params?.maquina) qs.set('maquina', params.maquina);
    if (params?.dataInicio) qs.set('dataInicio', params.dataInicio);
    if (params?.dataFim) qs.set('dataFim', params.dataFim);
    const qStr = qs.toString();
    const res = await rawRequest<{ items: RelatorioProdutividadeOperadorItem[] }>(
      `/relatorios/produtividade${qStr ? `?${qStr}` : ''}`,
      { method: 'GET' },
      true
    );
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao gerar produtividade por operador.');
    }
    return res.data.items;
  },

  async fetchSaudeSistema(): Promise<SaudeSistemaInfo> {
    const res = await rawRequest<SaudeSistemaInfo>('/sistema/saude', { method: 'GET' }, true);
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao consultar saúde do sistema.');
    }
    return res.data;
  },

  async fetchApsCargaMaquinas(params?: {
    dataBase?: string;
    horizonteDias?: number;
    modo?: ModoAps;
    incluirFinsDeSemana?: boolean;
    maquina?: string;
  }): Promise<ApsCargaMaquinasResultado> {
    const qs = new URLSearchParams();
    if (params?.dataBase) qs.set('dataBase', params.dataBase);
    if (params?.horizonteDias) qs.set('horizonteDias', String(params.horizonteDias));
    if (params?.modo) qs.set('modo', params.modo);
    if (params?.incluirFinsDeSemana !== undefined) {
      qs.set('incluirFinsDeSemana', params.incluirFinsDeSemana ? 'true' : 'false');
    }
    if (params?.maquina) qs.set('maquina', params.maquina);
    const qStr = qs.toString();
    const res = await rawRequest<ApsCargaMaquinasResultado>(
      `/aps/carga-maquinas${qStr ? `?${qStr}` : ''}`,
      { method: 'GET' },
      true
    );
    if (!res.ok || !res.data) {
      throw new Error(res.errorMessage || 'Erro ao calcular carga de máquinas (APS).');
    }
    return res.data;
  },

  async reagendarOrdemAps(
    id: string,
    payload: {
      dataInicio?: string;
      previsaoEntrega?: string | null;
      prioridade?: PrioridadeOrdem;
    },
    currentState: FabricaDatabaseState
  ): Promise<ServiceResult> {
    return this.mutate(
      `/aps/ordens/${encodeURIComponent(id)}/cronograma`,
      'PATCH',
      currentState,
      payload
    );
  },

  async executarBackupAutomatico(
    tipo: 'manual' | 'automatico' = 'manual'
  ): Promise<{ saude: SaudeSistemaInfo; notifications?: ServiceNotification[] }> {
    const res = await rawRequest<{
      ok: boolean;
      saude: SaudeSistemaInfo;
      notifications?: ServiceNotification[];
    }>(
      '/sistema/backup-automatico',
      {
        method: 'POST',
        body: JSON.stringify({ tipo }),
      },
      true
    );
    if (!res.ok || !res.data?.saude) {
      throw new Error(res.errorMessage || 'Erro ao gerar backup físico SQLite.');
    }
    return {
      saude: res.data.saude,
      notifications: res.data.notifications,
    };
  },

  async downloadBackupDb(id: number, arquivoNome: string): Promise<void> {
    const headers = new Headers();
    const token = authSession.getToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const res = await fetch(`/api/v1/sistema/backups/${id}/download`, {
      method: 'GET',
      headers,
    });
    if (res.status === 401) {
      authSession.clear();
      throw new Error('Sessão expirada.');
    }
    if (!res.ok) {
      const errBody = await parseJsonSafe<ApiErrorPayload>(res);
      throw new Error(errBody?.error?.message || `Falha ao baixar backup (${res.status}).`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = arquivoNome || `backup_${id}.db`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  },

  subscribeAndonStream(onEvent: (eventName: string) => void): () => void {
    const token = authSession.getToken();
    if (!token || !backendDetected) {
      return () => {};
    }

    const controller = new AbortController();
    let stopped = false;

    const connect = async () => {
      while (!stopped && authSession.getToken()) {
        try {
          const activeToken = authSession.getToken();
          if (!activeToken) break;

          const res = await fetch('/api/v1/stream/andon', {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${activeToken}`,
              Accept: 'text/event-stream',
            },
            signal: controller.signal,
          });

          if (res.status === 401) {
            authSession.clear();
            break;
          }
          if (!res.ok || !res.body) {
            await new Promise((r) => setTimeout(r, 3000));
            continue;
          }

          const reader = res.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          while (!stopped) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split('\n\n');
            buffer = frames.pop() || '';
            for (const frame of frames) {
              const lines = frame.split('\n');
              for (const line of lines) {
                if (!line.startsWith('data:')) continue;
                const rawJson = line.slice(5).trim();
                if (!rawJson) continue;
                try {
                  const parsed = JSON.parse(rawJson) as { event?: string };
                  if (parsed.event && parsed.event !== 'connected') {
                    onEvent(parsed.event);
                  }
                } catch {
                  // ignore malformed sse heartbeat
                }
              }
            }
          }
        } catch {
          if (stopped) break;
        }
        if (!stopped) {
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
    };

    void connect();

    return () => {
      stopped = true;
      controller.abort();
    };
  },
};
