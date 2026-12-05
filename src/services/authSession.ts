import { UsuarioApp } from '../types';

interface AuthSessionState {
  token: string | null;
  user: UsuarioApp | null;
}

// Mantido estritamente em memória JS (nunca em localStorage ou sessionStorage)
let session: AuthSessionState = {
  token: null,
  user: null,
};

type SessionListener = (state: AuthSessionState) => void;
const listeners = new Set<SessionListener>();

const notify = () => {
  const snapshot = { ...session };
  listeners.forEach((fn) => fn(snapshot));
};

export const authSession = {
  getToken(): string | null {
    return session.token;
  },

  getUser(): UsuarioApp | null {
    return session.user;
  },

  isAuthenticated(): boolean {
    return Boolean(session.token && session.user);
  },

  setSession(token: string, user: UsuarioApp): void {
    session = { token, user };
    notify();
  },

  updateUser(user: UsuarioApp): void {
    if (!session.token) return;
    session = { token: session.token, user };
    notify();
  },

  clear(): void {
    if (session.token === null && session.user === null) return;
    session = { token: null, user: null };
    notify();
  },

  subscribe(listener: SessionListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
