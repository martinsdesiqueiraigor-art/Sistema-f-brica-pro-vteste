import React, { useState, useEffect } from 'react';
import {
  X,
  Upload,
  RefreshCw,
  ExternalLink,
  Trash2,
  HardDrive,
  FileText,
  Database,
  CheckCircle2,
  AlertTriangle,
  LogOut,
} from 'lucide-react';
import {
  GoogleDriveFile,
  GoogleDriveUser,
  initGoogleAuth,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  listGoogleDriveFiles,
  uploadFileToGoogleDrive,
  deleteGoogleDriveFile,
  getGoogleDriveCurrentProfile,
} from '../../services/googleDriveService';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onNotify?: (msg: string, tipo?: 'success' | 'error' | 'warning') => void;
}

export const GoogleDriveModal: React.FC<Props> = ({ isOpen, onClose, onNotify }) => {
  const [user, setUser] = useState<GoogleDriveUser | null>(getGoogleDriveCurrentProfile());
  const [files, setFiles] = useState<GoogleDriveFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [fileToDelete, setFileToDelete] = useState<GoogleDriveFile | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const unsub = initGoogleAuth(
      (u) => {
        setUser(u);
        carregarArquivos();
      },
      () => {
        setUser(null);
        setFiles([]);
      }
    );
    return () => unsub();
  }, [isOpen]);

  const carregarArquivos = async () => {
    setLoading(true);
    try {
      const lista = await listGoogleDriveFiles();
      setFiles(lista);
    } catch (err: any) {
      console.warn('Erro ao carregar arquivos do Drive:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSignIn = async () => {
    setActionLoading(true);
    try {
      const res = await signInWithGoogleDrive();
      setUser(res.user);
      onNotify?.(`Conectado ao Google Drive como ${res.user.displayName || res.user.email}!`, 'success');
      await carregarArquivos();
    } catch (err: any) {
      onNotify?.(`Falha no login com Google Drive: ${err.message || 'Erro inesperado'}`, 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleSignOut = async () => {
    setActionLoading(true);
    try {
      await signOutGoogleDrive();
      setUser(null);
      setFiles([]);
      onNotify?.('Desconectado do Google Drive.', 'warning');
    } catch (err: any) {
      onNotify?.('Erro ao desconectar do Google Drive.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const handleUploadBackupLocal = async () => {
    setActionLoading(true);
    try {
      // Baixar backup mais recente do servidor para enviar ao Drive
      const res = await fetch('/api/v1/sistema/saude');
      const saude = await res.json();
      const ultimo = saude?.backups?.[0];
      let backupBlob: Blob;
      let filename = `fabrica_pro_backup_${new Date().toISOString().slice(0, 10)}.db`;

      if (ultimo?.id) {
        const dl = await fetch(`/api/v1/sistema/backups/${ultimo.id}/download`);
        if (dl.ok) {
          backupBlob = await dl.blob();
          filename = ultimo.arquivo_nome || filename;
        } else {
          // Fallback snapshot json
          const snapRes = await fetch('/api/v1/snapshot');
          const snapData = await snapRes.text();
          backupBlob = new Blob([snapData], { type: 'application/json' });
          filename = `fabrica_pro_snapshot_${new Date().toISOString().slice(0, 10)}.json`;
        }
      } else {
        const snapRes = await fetch('/api/v1/snapshot');
        const snapData = await snapRes.text();
        backupBlob = new Blob([snapData], { type: 'application/json' });
        filename = `fabrica_pro_snapshot_${new Date().toISOString().slice(0, 10)}.json`;
      }

      await uploadFileToGoogleDrive(backupBlob, filename, 'application/octet-stream');
      onNotify?.(`Backup "${filename}" salvo no Google Drive com sucesso!`, 'success');
      await carregarArquivos();
    } catch (err: any) {
      onNotify?.(`Erro no upload para o Drive: ${err.message || 'Erro'}`, 'error');
    } finally {
      setActionLoading(false);
    }
  };

  const confirmarExclusao = async () => {
    if (!fileToDelete) return;
    setActionLoading(true);
    try {
      await deleteGoogleDriveFile(fileToDelete.id, fileToDelete.name);
      onNotify?.(`Arquivo "${fileToDelete.name}" removido do Google Drive.`, 'warning');
      setFileToDelete(null);
      await carregarArquivos();
    } catch (err: any) {
      onNotify?.(`Erro ao excluir: ${err.message || 'Erro'}`, 'error');
    } finally {
      setActionLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-850">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-blue-500/10 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-800 dark:text-white flex items-center gap-2">
                Google Drive Cloud Storage
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 font-semibold">
                  Workspace
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Armazenamento de backups de banco de dados, desenhos e relatórios no Google Drive
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {/* Se não conectado: Botão oficial Sign in with Google */}
          {!user ? (
            <div className="p-8 text-center space-y-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40">
              <div className="w-14 h-14 mx-auto rounded-full bg-blue-50 dark:bg-blue-900/30 flex items-center justify-center text-blue-600 dark:text-blue-400">
                <HardDrive className="w-7 h-7" />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h3 className="text-sm font-bold text-slate-800 dark:text-white">
                  Conecte sua conta do Google Drive
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Permite sincronizar backups físicos do SQLite, desenhos técnicos de peças e relatórios gerenciais diretamente na sua nuvem corporativa do Google Workspace.
                </p>
              </div>

              {/* Botão Oficial Sign In with Google */}
              <div className="pt-2 flex justify-center">
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={actionLoading}
                  className="flex items-center gap-3 px-5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 font-semibold text-xs shadow-xs transition-all cursor-pointer disabled:opacity-60"
                >
                  <svg version="1.1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" className="w-5 h-5">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  <span>{actionLoading ? 'Conectando...' : 'Sign in with Google'}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Card de Usuário Conectado */}
              <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-50/50 dark:bg-emerald-950/20 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'Google'}
                      className="w-10 h-10 rounded-full border border-emerald-400"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center font-bold text-sm">
                      {(user.displayName || user.email || 'G')[0].toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                        {user.displayName || 'Usuário Google'}
                      </p>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      {user.email}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={carregarArquivos}
                    disabled={loading}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
                    title="Atualizar lista"
                  >
                    <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                  <button
                    onClick={handleSignOut}
                    disabled={actionLoading}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900/40 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Desconectar</span>
                  </button>
                </div>
              </div>

              {/* Ações rápidas */}
              <div className="flex flex-wrap gap-2.5 items-center justify-between">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Arquivos na pasta: <code className="text-blue-600 dark:text-blue-400">Sistema Fabrica PRO</code>
                </span>
                <button
                  onClick={handleUploadBackupLocal}
                  disabled={actionLoading}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-xs transition-colors cursor-pointer disabled:opacity-60"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Enviar Backup Atual para o Drive</span>
                </button>
              </div>

              {/* Lista de Arquivos */}
              {loading ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2 text-blue-500" />
                  Consultando Google Drive...
                </div>
              ) : files.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400 border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-850">
                  Nenhum arquivo enviado para o Google Drive ainda. Clique em "Enviar Backup Atual para o Drive" para iniciar.
                </div>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto">
                  {files.map((file) => {
                    const isDb = file.name.endsWith('.db') || file.name.endsWith('.json');
                    return (
                      <div
                        key={file.id}
                        className="p-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isDb ? (
                            <Database className="w-4 h-4 text-emerald-500 shrink-0" />
                          ) : (
                            <FileText className="w-4 h-4 text-blue-500 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                              {file.name}
                            </p>
                            <p className="text-[10px] text-slate-400">
                              {file.modifiedTime ? new Date(file.modifiedTime).toLocaleString('pt-BR') : 'Data n/d'}
                              {file.size ? ` • ${Math.round(Number(file.size) / 1024)} KB` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {file.webViewLink && (
                            <a
                              href={file.webViewLink}
                              target="_blank"
                              rel="noreferrer"
                              className="p-1.5 rounded-md text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              title="Abrir no Google Drive"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                          <button
                            onClick={() => setFileToDelete(file)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                            title="Excluir do Google Drive"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* Diálogo de confirmação obrigatório para exclusão destrutiva no Google Drive */}
          {fileToDelete && (
            <div className="p-4 rounded-xl border border-red-500/40 bg-red-50/80 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-200 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-sm text-red-800 dark:text-red-300">
                    Confirmar exclusão no Google Drive?
                  </p>
                  <p className="mt-0.5 leading-relaxed">
                    Você está prestes a excluir permanentemente o arquivo{' '}
                    <strong className="font-mono text-red-900 dark:text-red-100 font-bold">
                      "{fileToDelete.name}"
                    </strong>{' '}
                    do Google Drive corporativo. Esta ação não pode ser desfeita.
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFileToDelete(null)}
                  disabled={actionLoading}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={confirmarExclusao}
                  disabled={actionLoading}
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer"
                >
                  {actionLoading ? 'Excluindo...' : 'Excluir do Drive'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-850 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
