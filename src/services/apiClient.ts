import { UsuarioApp } from '../types';
import { authSession } from './authSession';
import { FabricaDatabaseState, ServiceNotification, ServiceResult } from './types';

export interface AuthStatusResponse {
  adminConfigured: boolean;
  envPasscodeActive: boolean;
  registrationLocked: boolean;
}

export interface UsuarioSistemaDTO extends UsuarioApp {
  ativo: boolean;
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
    method: 'POST' | 'PATCH' | 'DELETE',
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
