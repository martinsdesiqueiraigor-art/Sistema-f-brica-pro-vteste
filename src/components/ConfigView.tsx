import React, { useEffect, useRef, useState } from 'react';
import {
  Settings,
  ShieldCheck,
  Download,
  Upload,
  RotateCcw,
  User,
  Building,
  Mail,
  CheckCircle2,
  FileCode,
  UserPlus,
  LogOut,
  Users,
  Database,
} from 'lucide-react';
import { OperadorMES, UsuarioApp } from '../types';
import { apiClient, UsuarioSistemaDTO } from '../services';

interface Props {
  usuario: UsuarioApp;
  backendMode: 'checking' | 'online' | 'offline';
  operadores: OperadorMES[];
  onMudarUsuario: (novo: UsuarioApp) => void;
  onLogout: () => void;
  onNotify: (mensagem: string, tipo?: 'success' | 'warning' | 'error') => void;
  totalOrdens: number;
  totalProdutos: number;
  onBackup: () => void;
  onResetar: () => void;
  onRestaurarBackup: (dadosJson: string) => void;
}

export const ConfigView: React.FC<Props> = ({
  usuario,
  backendMode,
  operadores,
  onMudarUsuario,
  onLogout,
  onNotify,
  totalOrdens,
  totalProdutos,
  onBackup,
  onResetar,
  onRestaurarBackup,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [usuariosSistema, setUsuariosSistema] = useState<UsuarioSistemaDTO[]>([]);
  const [carregandoUsuarios, setCarregandoUsuarios] = useState(false);

  const [novoLogin, setNovoLogin] = useState('');
  const [novoNome, setNovoNome] = useState('');
  const [novoRole, setNovoRole] = useState<UsuarioApp['role']>('operador');
  const [novaMatricula, setNovaMatricula] = useState('');
  const [novoTurno, setNovoTurno] = useState('Turno A');
  const [novaSenha, setNovaSenha] = useState('');
  const [salvandoUsuario, setSalvandoUsuario] = useState(false);

  const isOnline = backendMode === 'online';
  const isAdmin = usuario.role === 'admin';

  const carregarUsuarios = async () => {
    if (!isOnline || !isAdmin) return;
    setCarregandoUsuarios(true);
    try {
      const lista = await apiClient.listUsuarios();
      setUsuariosSistema(lista);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Erro ao listar usuários do servidor.',
        'error'
      );
    } finally {
      setCarregandoUsuarios(false);
    }
  };

  useEffect(() => {
    void carregarUsuarios();
  }, [isOnline, isAdmin]);

  const handleCriarUsuario = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!novoLogin.trim() || !novoNome.trim() || novaSenha.length < 6) {
      onNotify('Informe login, nome e senha com pelo menos 6 caracteres.', 'warning');
      return;
    }
    setSalvandoUsuario(true);
    try {
      await apiClient.createUsuario({
        username: novoLogin.trim(),
        name: novoNome.trim(),
        password: novaSenha,
        role: novoRole,
        matricula: novaMatricula.trim() || undefined,
        turno: novoTurno,
      });
      onNotify(`✅ Usuário "${novoLogin.trim()}" criado no SQLite!`, 'success');
      setNovoLogin('');
      setNovoNome('');
      setNovaMatricula('');
      setNovaSenha('');
      await carregarUsuarios();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao cadastrar usuário.', 'error');
    } finally {
      setSalvandoUsuario(false);
    }
  };

  const handleAlternarAtivoUsuario = async (u: UsuarioSistemaDTO) => {
    try {
      await apiClient.updateUsuario(u.username, { ativo: !u.ativo });
      onNotify(
        `Usuário "${u.username}" ${u.ativo ? 'desativado' : 'reativado'}.`,
        u.ativo ? 'warning' : 'success'
      );
      await carregarUsuarios();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao atualizar usuário.', 'error');
    }
  };

  const perfisOffline: UsuarioApp[] = [
    { username: 'admin', name: 'Administrador PCP', role: 'admin' },
    { username: 'eng', name: 'Engenheiro de Produção', role: 'engenheiro' },
    { username: 'prod', name: 'Operador Chão de Fábrica', role: 'producao' },
  ];

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        onRestaurarBackup(content);
      }
    };
    reader.readAsText(file);
  };

  const handleDownloadHtml = async () => {
    try {
      const res = await fetch('/sistema_fabrica_pro.html');
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'sistema_fabrica_pro.html';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      window.location.href = '/sistema_fabrica_pro.html';
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
          <span>⚙️</span> Configurações do Sistema & Acessos
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Parâmetros operacionais, controle de usuários (RBAC), backup JSON e base On-Premise
        </p>
      </div>

      {/* Card da Licença PRO Vitalícia */}
      <div className="p-5 bg-gradient-to-r from-slate-900 to-slate-800 text-white rounded-xl border border-slate-700 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-bold text-white">
              Sistema Fábrica PRO v6.2 • {isOnline ? 'Servidor SQLite On-Premise Ativo' : 'Modo Offline Local'}
            </h2>
          </div>
          <p className="text-xs text-slate-300">
            {isOnline
              ? 'Persistência relacional em SQLite (WAL), autenticação JWT e sincronização em tempo real (SSE) entre setores.'
              : 'Executando em modo autônomo offline com armazenamento local do navegador.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-3 py-1 bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 rounded-full text-xs font-bold flex items-center gap-1 whitespace-nowrap">
            <CheckCircle2 className="w-3.5 h-3.5" /> {isOnline ? 'SQLite WAL' : 'Vitalício'}
          </span>
        </div>
      </div>

      {/* Grid de Informações do Sistema */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1">
            <Building className="w-4 h-4 text-amber-600" />
            <span>Empresa / Fábrica</span>
          </div>
          <strong className="text-slate-800 dark:text-slate-200 text-sm block">
            Cilindros Hidráulicos PRO
          </strong>
          <span className="text-[11px] text-slate-400">
            Rua da Indústria, 456 - Polo Metalúrgico
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1">
            <Mail className="w-4 h-4 text-amber-600" />
            <span>Suporte Técnico</span>
          </div>
          <strong className="text-slate-800 dark:text-slate-200 text-sm block">
            martinsdesiqueiraigor@gmail.com
          </strong>
          <span className="text-[11px] text-slate-400">(19) 99681-6755</span>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1">
            <User className="w-4 h-4 text-amber-600" />
            <span>Sessão Atual</span>
          </div>
          <strong className="text-slate-800 dark:text-slate-200 text-sm block">
            {usuario.name}
          </strong>
          <span className="text-[11px] text-amber-600 font-mono uppercase font-bold">
            Perfil: {usuario.role}
          </span>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1">
            <Database className="w-4 h-4 text-amber-600" />
            <span>Estatísticas de Banco</span>
          </div>
          <strong className="text-slate-800 dark:text-slate-200 text-sm block">
            {totalOrdens} Ordens • {totalProdutos} Produtos
          </strong>
          <span className="text-[11px] text-slate-400">
            {isOnline ? 'SQLite Relacional (WAL)' : 'Armazenamento Local Storage'}
          </span>
        </div>
      </div>

      {/* Controle de Acesso / Usuários */}
      {isOnline ? (
        <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <Users className="w-4 h-4 text-amber-500" />
                <span>Autenticação JWT & Contas Corporativas</span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Logado como <strong>{usuario.username}</strong> ({usuario.role}). Permissões validadas no servidor.
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Encerrar Sessão / Trocar Conta</span>
            </button>
          </div>

          {isAdmin && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Cadastro de novo usuario */}
              <form onSubmit={handleCriarUsuario} className="space-y-3 p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <UserPlus className="w-4 h-4 text-amber-500" />
                  <span>Cadastrar Novo Usuário da Fábrica</span>
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Login *
                    </label>
                    <input
                      type="text"
                      value={novoLogin}
                      onChange={(e) => setNovoLogin(e.target.value)}
                      placeholder="ex: eng.marcos"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Nome Completo *
                    </label>
                    <input
                      type="text"
                      value={novoNome}
                      onChange={(e) => setNovoNome(e.target.value)}
                      placeholder="ex: Marcos Lima"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                      required
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Perfil (RBAC) *
                    </label>
                    <select
                      value={novoRole}
                      onChange={(e) => setNovoRole(e.target.value as UsuarioApp['role'])}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="operador">Operador MES</option>
                      <option value="producao">Produção / PCP</option>
                      <option value="engenheiro">Engenheiro</option>
                      <option value="admin">Administrador</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Matrícula MES
                    </label>
                    <select
                      value={novaMatricula}
                      onChange={(e) => setNovaMatricula(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="">Sem vínculo</option>
                      {operadores.map((op) => (
                        <option key={op.matricula} value={op.matricula}>
                          #{op.matricula} - {op.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Turno
                    </label>
                    <select
                      value={novoTurno}
                      onChange={(e) => setNovoTurno(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="Turno A">Turno A</option>
                      <option value="Turno B">Turno B</option>
                      <option value="Turno C">Turno C</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Senha Inicial (mínimo 6 caracteres) *
                  </label>
                  <input
                    type="password"
                    value={novaSenha}
                    onChange={(e) => setNovaSenha(e.target.value)}
                    placeholder="Senha inicial do colaborador"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={salvandoUsuario}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {salvandoUsuario ? 'Salvando...' : 'Criar Usuário'}
                </button>
              </form>

              {/* Lista de usuarios */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Usuários Cadastrados ({usuariosSistema.length})
                  </h4>
                  <button
                    type="button"
                    onClick={() => void carregarUsuarios()}
                    className="text-xs text-amber-600 hover:underline cursor-pointer"
                  >
                    Atualizar lista
                  </button>
                </div>

                {carregandoUsuarios ? (
                  <p className="text-xs text-slate-400">Carregando usuários...</p>
                ) : usuariosSistema.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Nenhum usuário gravado no SQLite (login via ADMIN_PASSCODE ativo).
                  </p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {usuariosSistema.map((u) => (
                      <div
                        key={u.username}
                        className="p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                            {u.name}{' '}
                            <span className="font-mono text-slate-400 font-normal">
                              @{u.username}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 uppercase font-mono">
                            {u.role}
                            {u.matricula ? ` • Matrícula #${u.matricula}` : ''}
                            {u.turno ? ` • ${u.turno}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleAlternarAtivoUsuario(u)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                            u.ativo
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                          }`}
                        >
                          {u.ativo ? 'Ativo' : 'Inativo'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-3">
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
            👤 Alternar Perfil de Acesso (Modo Offline Local)
          </h3>
          <p className="text-xs text-slate-500">
            Permite alternar as visões locais no modo autônomo (Admin, Engenharia ou Operador de Produção).
          </p>

          <div className="flex flex-wrap gap-2.5 pt-1">
            {perfisOffline.map((p) => {
              const isAtivo = usuario.username === p.username;
              return (
                <button
                  key={p.username}
                  type="button"
                  onClick={() => onMudarUsuario(p)}
                  className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-all flex items-center gap-2 ${
                    isAtivo
                      ? 'bg-slate-800 dark:bg-amber-600 text-white border-slate-800 dark:border-amber-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span>{p.name}</span>
                  <span className="text-[10px] uppercase font-mono text-slate-400">
                    ({p.role})
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Exportar como Arquivo Único HTML (Offline & Compartilhamento Fácil) */}
      <div className="p-5 bg-amber-500/10 dark:bg-amber-950/20 border border-amber-300 dark:border-amber-700/50 rounded-xl shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <FileCode className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
            📦 Exportar Sistema em Arquivo Único (.HTML)
          </h3>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          Baixe o aplicativo autônomo em arquivo único <strong>.HTML</strong> para consulta offline em dispositivos sem acesso à rede da fábrica.
        </p>

        <div className="pt-1 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleDownloadHtml}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Baixar Arquivo .HTML Autônomo (Offline / WhatsApp)</span>
          </button>
        </div>
      </div>

      {/* Gestão de Dados e Backup */}
      <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
        <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
          💾 Gestão de Dados, Backup & Restauração
        </h3>
        <p className="text-xs text-slate-500">
          Exporte um arquivo JSON completo com todas as suas OPs, produtos cadastrados, roteiros e estoques para guardar ou transferir entre dispositivos.
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            type="button"
            onClick={onBackup}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Fazer Backup (Exportar JSON)</span>
          </button>

          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileChange}
            accept=".json"
            className="hidden"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-4 py-2 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Restaurar Backup (Importar JSON)</span>
          </button>

          <button
            type="button"
            onClick={onResetar}
            className="px-4 py-2 bg-red-50 hover:bg-red-100 dark:bg-red-950/40 dark:hover:bg-red-900/60 text-red-600 dark:text-red-400 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ml-auto cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Restaurar Padrões de Fábrica</span>
          </button>
        </div>
      </div>
    </div>
  );
};
