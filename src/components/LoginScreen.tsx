import React, { useState } from 'react';
import { Factory, Lock, ShieldCheck, User, AlertCircle, KeyRound } from 'lucide-react';
import { AuthStatusResponse } from '../services';

interface Props {
  authStatus: AuthStatusResponse;
  loading: boolean;
  error: string | null;
  onLogin: (username: string, password: string) => Promise<boolean>;
  onBootstrapAdmin: (username: string, name: string, password: string) => Promise<boolean>;
}

export const LoginScreen: React.FC<Props> = ({
  authStatus,
  loading,
  error,
  onLogin,
  onBootstrapAdmin,
}) => {
  const isBootstrapMode = !authStatus.adminConfigured && !authStatus.envPasscodeActive;

  const [username, setUsername] = useState(isBootstrapMode ? 'admin' : '');
  const [name, setName] = useState('Administrador PCP');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (isBootstrapMode) {
      if (username.trim().length < 2) {
        setLocalError('Informe um login com pelo menos 2 caracteres.');
        return;
      }
      if (!name.trim()) {
        setLocalError('Informe o nome do administrador.');
        return;
      }
      if (password.length < 6) {
        setLocalError('A senha inicial deve ter no mínimo 6 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('A confirmação de senha não confere.');
        return;
      }
      await onBootstrapAdmin(username.trim(), name.trim(), password);
      return;
    }

    if (!username.trim() || !password) {
      setLocalError('Informe usuário e senha para continuar.');
      return;
    }
    await onLogin(username.trim(), password);
  };

  const displayError = localError || error;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
        <div className="p-6 border-b border-slate-800 bg-slate-900/90 flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0 shadow-lg shadow-amber-600/20">
            <Factory className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-white">
              Fábrica PRO • MES & PCP
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {isBootstrapMode
                ? 'Configuração Inicial do Administrador On-Premise'
                : 'Autenticação Corporativa (SQLite + JWT)'}
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {isBootstrapMode ? (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-amber-300">Primeiro Acesso ao Servidor</p>
                <p className="mt-0.5 text-amber-200/80 leading-relaxed">
                  Defina a senha do administrador principal. Após essa etapa, novos operadores e engenheiros serão criados internamente em Configurações.
                </p>
              </div>
            </div>
          ) : authStatus.envPasscodeActive ? (
            <div className="p-3 rounded-xl bg-slate-800/80 border border-slate-700 text-xs text-slate-300 flex items-start gap-2">
              <KeyRound className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Acesso administrativo protegido pela variável de ambiente{' '}
                <strong className="font-mono text-amber-300">ADMIN_PASSCODE</strong> (usuário:{' '}
                <strong className="font-mono text-white">admin</strong>).
              </span>
            </div>
          ) : null}

          {displayError && (
            <div className="p-3 rounded-xl bg-red-950/60 border border-red-700 text-xs text-red-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{displayError}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Usuário *
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Ex: admin ou operador"
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-500"
                required
              />
            </div>
          </div>

          {isBootstrapMode && (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Nome Completo *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Administrador PCP"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-500"
                required
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">
              Senha *
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                autoComplete={isBootstrapMode ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isBootstrapMode ? 'Mínimo 6 caracteres' : 'Digite sua senha'}
                className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-500"
                required
              />
            </div>
          </div>

          {isBootstrapMode && (
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                Confirmar Senha *
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a senha inicial"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 outline-none focus:border-amber-500"
                  required
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 px-4 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-sm font-bold shadow-lg shadow-amber-600/20 transition-all cursor-pointer"
          >
            {loading
              ? 'Autenticando...'
              : isBootstrapMode
              ? 'Criar Administrador e Entrar'
              : 'Entrar no Sistema'}
          </button>
        </form>
      </div>
    </div>
  );
};
