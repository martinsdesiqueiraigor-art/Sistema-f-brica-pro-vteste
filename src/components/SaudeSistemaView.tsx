import React, { useEffect, useState } from 'react';
import {
  HeartPulse,
  Database,
  HardDrive,
  Download,
  AlertTriangle,
  RefreshCw,
  Clock,
  ShieldCheck,
  CheckCircle2,
  Settings,
} from 'lucide-react';
import { ParametrosSistema, SaudeSistemaInfo, UsuarioApp } from '../types';
import { apiClient, isOnlineServerSession } from '../services';

interface Props {
  usuario: UsuarioApp;
  backendMode: 'checking' | 'online' | 'offline';
  parametrosSistema?: ParametrosSistema;
  totalOrdens: number;
  totalApontamentos: number;
  totalParadas: number;
  totalAuditoria: number;
  onNotify: (msg: string, tipo?: 'success' | 'warning' | 'error') => void;
  onNavegar: (pagina: string) => void;
  onExportarJsonOffline: () => void;
  onAbrirGoogleDrive?: () => void;
}

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

const formatUptime = (sec: number): string => {
  if (sec < 60) return `${sec}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h === 0) return `${m}min`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
};

export const SaudeSistemaView: React.FC<Props> = ({
  usuario,
  backendMode,
  parametrosSistema,
  totalOrdens,
  totalApontamentos,
  totalParadas,
  totalAuditoria,
  onNotify,
  onNavegar,
  onExportarJsonOffline,
  onAbrirGoogleDrive,
}) => {
  const [saude, setSaude] = useState<SaudeSistemaInfo | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [gerandoBackup, setGerandoBackup] = useState(false);
  const [baixandoId, setBaixandoId] = useState<number | null>(null);

  const online = backendMode === 'online' && isOnlineServerSession();
  const isAdmin = usuario.role === 'admin';

  const carregar = async () => {
    if (!online) return;
    setCarregando(true);
    try {
      const info = await apiClient.fetchSaudeSistema();
      setSaude(info);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Erro ao consultar saúde do servidor.',
        'error'
      );
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => {
    void carregar();
  }, [online]);

  const handleGerarBackup = async () => {
    if (!online || !isAdmin) return;
    setGerandoBackup(true);
    try {
      const res = await apiClient.executarBackupAutomatico('manual');
      setSaude(res.saude);
      res.notifications?.forEach((n) => onNotify(n.mensagem, n.tipo));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Falha ao gerar backup SQLite.', 'error');
    } finally {
      setGerandoBackup(false);
    }
  };

  const handleBaixarBackup = async (id: number, arquivoNome: string) => {
    setBaixandoId(id);
    try {
      await apiClient.downloadBackupDb(id, arquivoNome);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao baixar arquivo .db.', 'error');
    } finally {
      setBaixandoId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2.5">
            <HeartPulse className="w-6 h-6 text-emerald-500 shrink-0" />
            <span>Saúde do Sistema & Backups Físicos</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Monitoramento do banco SQLite (WAL), anexos em disco, retenção de cópias de segurança e execução de backup físico
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {online && (
            <button
              type="button"
              onClick={() => void carregar()}
              disabled={carregando}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${carregando ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
          )}
          {online && isAdmin && (
            <button
              type="button"
              disabled={gerandoBackup}
              onClick={() => void handleGerarBackup()}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>{gerandoBackup ? 'Gerando .db...' : 'Executar Backup Físico Agora'}</span>
            </button>
          )}
          {onAbrirGoogleDrive && (
            <button
              type="button"
              onClick={onAbrirGoogleDrive}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Google Drive Cloud</span>
            </button>
          )}
          {!online && (
            <button
              type="button"
              onClick={onExportarJsonOffline}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exportar Backup JSON Local</span>
            </button>
          )}
        </div>
      </div>

      {/* Alerta > 24h sem backup */}
      {online && saude?.alertaSemBackup24h && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong className="block">Alerta de Continuidade: Sem backup físico recente (&gt; 24h)</strong>
              <span>
                {saude.ultimoBackupEm
                  ? `O último backup físico foi gerado há ${saude.horasDesdeUltimoBackup}h (${new Date(saude.ultimoBackupEm).toLocaleString('pt-BR')}).`
                  : 'Nenhum backup físico do arquivo SQLite foi gerado ainda neste servidor.'}
              </span>
            </div>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => void handleGerarBackup()}
              disabled={gerandoBackup}
              className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0 cursor-pointer"
            >
              Gerar Backup Agora
            </button>
          )}
        </div>
      )}

      {/* Cards de Telemetria */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Banco SQLite (.db + WAL)</span>
            <Database className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {online && saude ? formatBytes(saude.dbSizeBytes) : 'Modo Local'}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {online && saude
              ? `Journal WAL: ${formatBytes(saude.walSizeBytes)}`
              : 'Armazenamento no navegador'}
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Anexos & Backups em Disco</span>
            <HardDrive className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {online && saude ? formatBytes(saude.desenhosBytes) : '0 B'}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {online && saude
              ? `Backups retidos: ${formatBytes(saude.backupsTotalBytes)}`
              : 'Sem arquivos no servidor'}
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Volume Operacional</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {online && saude ? saude.totalOrdens : totalOrdens} OPs
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {online && saude ? saude.totalApontamentos : totalApontamentos} apont. ·{' '}
            {online && saude ? saude.totalParadas : totalParadas} paradas ·{' '}
            {online && saude ? saude.totalAuditoria : totalAuditoria} logs
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>Uptime & Retenção</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {online && saude ? formatUptime(saude.uptimeSeconds) : 'Offline'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex items-center justify-between">
            <span>
              Retenção:{' '}
              <strong className="font-mono">
                {saude?.retencaoBackupDias ?? parametrosSistema?.retencaoBackupDias ?? 30}d
              </strong>
            </span>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onNavegar('config')}
                className="text-amber-600 hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                <Settings className="w-3 h-3" /> Ajustar
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tabela de Backups Físicos */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Histórico de Backups Físicos SQLite (.db)
            </h2>
            <p className="text-[11px] text-slate-500">
              Snapshots consistentes via WAL checkpoint, com expurgo automático após{' '}
              {saude?.retencaoBackupDias ?? parametrosSistema?.retencaoBackupDias ?? 30} dias
            </p>
          </div>
          {online && saude && !saude.alertaSemBackup24h && (
            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
              <CheckCircle2 className="w-4 h-4" /> Rotina em dia
            </span>
          )}
        </div>

        {!online ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Backups físicos SQLite ficam disponíveis quando conectado ao servidor On-Premise. No modo offline, utilize a exportação JSON.
          </div>
        ) : !saude || saude.backups.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Nenhum backup físico registrado ainda. Clique em "Executar Backup Físico Agora" para criar o primeiro ponto de restauração.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-4 font-bold">Arquivo</th>
                  <th className="py-2.5 px-4 font-bold">Tipo</th>
                  <th className="py-2.5 px-4 font-bold text-right">Tamanho</th>
                  <th className="py-2.5 px-4 font-bold">Gerado por</th>
                  <th className="py-2.5 px-4 font-bold">Data / Hora</th>
                  <th className="py-2.5 px-4 font-bold text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {saude.backups.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-mono text-slate-800 dark:text-slate-200">
                      {b.arquivoNome}
                    </td>
                    <td className="py-2.5 px-4 uppercase font-mono text-[11px] text-slate-500">
                      {b.tipo}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatBytes(b.tamanhoBytes)}
                    </td>
                    <td className="py-2.5 px-4">{b.criadoPor}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-500">
                      {new Date(b.criadoEm).toLocaleString('pt-BR')}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {isAdmin ? (
                        <button
                          type="button"
                          disabled={baixandoId === b.id}
                          onClick={() => void handleBaixarBackup(b.id, b.arquivoNome)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          <span>{baixandoId === b.id ? 'Baixando...' : 'Baixar .db'}</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Somente Admin</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
