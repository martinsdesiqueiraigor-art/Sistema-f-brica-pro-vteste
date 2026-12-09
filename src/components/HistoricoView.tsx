import React, { useEffect, useMemo, useState } from 'react';
import {
  FileDown,
  FileSpreadsheet,
  Trash2,
  History,
  Search,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  ClipboardList,
} from 'lucide-react';
import {
  ApontamentoMES,
  CentroTrabalho,
  HistoricoApontamentosPage,
  LogAuditoria,
  OperadorMES,
} from '../types';
import { filtrarPaginarApontamentosHistorico } from '../domain';
import { apiClient, isOnlineServerSession } from '../services';
import {
  exportHistoricoGlobalApontamentos,
  FormatoExportacao,
} from '../utils/relatoriosExport';

interface Props {
  auditLog: LogAuditoria[];
  apontamentos: ApontamentoMES[];
  operadores: OperadorMES[];
  centros: CentroTrabalho[];
  isAdmin?: boolean;
  onLimparHistorico: () => void;
  onExportarPDF: () => void;
  onNotify?: (msg: string, tipo?: 'success' | 'warning' | 'error') => void;
}

export const HistoricoView: React.FC<Props> = ({
  auditLog,
  apontamentos,
  operadores,
  centros,
  isAdmin = true,
  onLimparHistorico,
  onExportarPDF,
  onNotify,
}) => {
  const [aba, setAba] = useState<'apontamentos' | 'auditoria'>('apontamentos');

  // Filtros de Apontamentos Globais
  const [busca, setBusca] = useState('');
  const [filtroOperador, setFiltroOperador] = useState('');
  const [filtroMaquina, setFiltroMaquina] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');
  const [dataInicio, setDataInicio] = useState('');
  const [dataFim, setDataFim] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  // Filtro Auditoria
  const [buscaAudit, setBuscaAudit] = useState('');

  const online = isOnlineServerSession();
  const [serverPage, setServerPage] = useState<HistoricoApontamentosPage | null>(null);
  const [carregando, setCarregando] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [busca, filtroOperador, filtroMaquina, filtroStatus, dataInicio, dataFim]);

  useEffect(() => {
    if (!online || aba !== 'apontamentos') return;
    let active = true;
    const load = async () => {
      setCarregando(true);
      try {
        const res = await apiClient.fetchHistoricoApontamentos({
          busca: busca || undefined,
          operador: filtroOperador || undefined,
          maquina: filtroMaquina || undefined,
          status: filtroStatus || undefined,
          dataInicio: dataInicio || undefined,
          dataFim: dataFim || undefined,
          page,
          pageSize,
        });
        if (active) setServerPage(res);
      } catch (err) {
        if (active) {
          onNotify?.(
            err instanceof Error ? err.message : 'Erro ao consultar histórico global.',
            'error'
          );
        }
      } finally {
        if (active) setCarregando(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [
    online,
    aba,
    busca,
    filtroOperador,
    filtroMaquina,
    filtroStatus,
    dataInicio,
    dataFim,
    page,
    apontamentos.length,
  ]);

  const pageData = useMemo(() => {
    if (online && serverPage) return serverPage;
    return filtrarPaginarApontamentosHistorico({
      apontamentos,
      busca,
      operador: filtroOperador,
      maquina: filtroMaquina,
      status: filtroStatus,
      dataInicio,
      dataFim,
      page,
      pageSize,
    });
  }, [
    online,
    serverPage,
    apontamentos,
    busca,
    filtroOperador,
    filtroMaquina,
    filtroStatus,
    dataInicio,
    dataFim,
    page,
  ]);

  const auditFiltrado = useMemo(() => {
    const q = buscaAudit.trim().toLowerCase();
    if (!q) return auditLog;
    return auditLog.filter(
      (l) =>
        l.acao.toLowerCase().includes(q) ||
        l.usuario.toLowerCase().includes(q) ||
        l.detalhes.toLowerCase().includes(q)
    );
  }, [auditLog, buscaAudit]);

  const handleExportApontamentos = (formato: FormatoExportacao) => {
    exportHistoricoGlobalApontamentos(pageData.items, formato);
    onNotify?.(`Histórico de apontamentos exportado (${formato.toUpperCase()}).`, 'success');
  };

  const limparFiltros = () => {
    setBusca('');
    setFiltroOperador('');
    setFiltroMaquina('');
    setFiltroStatus('');
    setDataInicio('');
    setDataFim('');
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <History className="w-6 h-6 text-amber-500 shrink-0" />
            <span>Histórico Global & Auditoria</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Consulta paginada de apontamentos MES (com filtros por OP, operador, máquina e data) e trilha de auditoria
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {aba === 'apontamentos' ? (
            <>
              <button
                type="button"
                onClick={() => handleExportApontamentos('csv')}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportApontamentos('xls')}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={() => handleExportApontamentos('pdf')}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <FileDown className="w-4 h-4" />
                <span>PDF Página</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onExportarPDF}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <FileDown className="w-4 h-4 text-slate-500" />
                <span>Exportar PDF</span>
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={onLimparHistorico}
                  className="px-3 py-2 rounded-lg bg-red-50 hover:bg-red-100 dark:bg-red-950/40 dark:hover:bg-red-900/60 text-red-600 dark:text-red-400 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Limpar Histórico</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Alternador de Abas */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 w-fit">
        <button
          type="button"
          onClick={() => setAba('apontamentos')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
            aba === 'apontamentos'
              ? 'bg-white dark:bg-amber-600 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5" />
          <span>Histórico Global de Apontamentos</span>
        </button>
        <button
          type="button"
          onClick={() => setAba('auditoria')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
            aba === 'auditoria'
              ? 'bg-white dark:bg-amber-600 text-slate-900 dark:text-white shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>Auditoria do Sistema ({auditLog.length})</span>
        </button>
      </div>

      {aba === 'apontamentos' ? (
        <div className="space-y-4">
          {/* Filtros de Apontamentos */}
          <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Busca (OP, etapa, operador, máquina)
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Ex: 0001.002, Haste, TR-01..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Operador
              </label>
              <select
                value={filtroOperador}
                onChange={(e) => setFiltroOperador(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              >
                <option value="">Todos</option>
                {operadores.map((op) => (
                  <option key={op.matricula} value={op.matricula}>
                    #{op.matricula} — {op.nome}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Máquina
              </label>
              <select
                value={filtroMaquina}
                onChange={(e) => setFiltroMaquina(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              >
                <option value="">Todas</option>
                {centros.map((c) => (
                  <option key={c.id} value={c.codigo}>
                    {c.codigo}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Status / Validação
              </label>
              <select
                value={filtroStatus}
                onChange={(e) => setFiltroStatus(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              >
                <option value="">Todos</option>
                <option value="Ativo">Ativo (Em Aberto)</option>
                <option value="Concluido">Concluído</option>
                <option value="Aprovado">Validado: Aprovado</option>
                <option value="Pendente">Validado: Pendente</option>
                <option value="Rejeitado">Validado: Rejeitado</option>
              </select>
            </div>

            <div className="flex gap-2">
              <div className="flex-1">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  De
                </label>
                <input
                  type="date"
                  value={dataInicio}
                  onChange={(e) => setDataInicio(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-mono"
                />
              </div>
              <div className="flex-1">
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Até
                </label>
                <input
                  type="date"
                  value={dataFim}
                  onChange={(e) => setDataFim(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-[11px] font-mono"
                />
              </div>
            </div>

            <div className="lg:col-span-6 flex items-center justify-between pt-1 text-[11px] text-slate-500">
              <span className="font-mono tabular-nums">
                {carregando ? 'Carregando...' : `${pageData.total} registro(s) encontrado(s)`}
              </span>
              <button
                type="button"
                onClick={limparFiltros}
                className="text-amber-600 hover:underline flex items-center gap-1 cursor-pointer font-semibold"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Limpar filtros</span>
              </button>
            </div>
          </div>

          {/* Tabela Paginada */}
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 font-bold">#</th>
                  <th className="py-2.5 px-3 font-bold">OP</th>
                  <th className="py-2.5 px-3 font-bold">Etapa</th>
                  <th className="py-2.5 px-3 font-bold">Operador</th>
                  <th className="py-2.5 px-3 font-bold">Máquina</th>
                  <th className="py-2.5 px-3 font-bold">Início / Fim</th>
                  <th className="py-2.5 px-3 font-bold text-right">Boas</th>
                  <th className="py-2.5 px-3 font-bold text-right">Refugo</th>
                  <th className="py-2.5 px-3 font-bold">Validação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {pageData.items.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-400">
                      Nenhum apontamento encontrado para estes filtros.
                    </td>
                  </tr>
                ) : (
                  pageData.items.map((a, idx) => {
                    const val = a.validacaoStatus || 'Aprovado';
                    return (
                      <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3 font-mono text-slate-400" title={`Registro ${a.id}`}>
                          {(pageData.page - 1) * pageData.pageSize + idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-bold text-amber-600 dark:text-amber-400">
                          {a.numOp}
                        </td>
                        <td className="py-2.5 px-3 max-w-[220px] truncate">
                          <span className="font-mono text-slate-400 mr-1">Et.{a.numeroEtapa}</span>
                          {a.descricaoEtapa}
                        </td>
                        <td className="py-2.5 px-3">
                          {a.operadorNome}{' '}
                          <span className="font-mono text-[10px] text-slate-400">
                            #{a.operadorMatricula}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold">{a.codigoMaquina}</td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                          <div>{new Date(a.dataHoraInicio).toLocaleString('pt-BR')}</div>
                          <div className="text-[10px] text-slate-400">
                            {a.dataHoraFim
                              ? new Date(a.dataHoraFim).toLocaleString('pt-BR')
                              : 'Em andamento'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-emerald-600">
                          {a.qtdBoas ?? '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-600">
                          {a.refugo}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-[11px] font-bold font-mono ${
                              a.status === 'Ativo'
                                ? 'text-blue-600 dark:text-blue-400'
                                : val === 'Rejeitado'
                                ? 'text-red-600 dark:text-red-400'
                                : val === 'Pendente'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {a.status === 'Ativo' ? 'Em aberto' : val}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>

            {/* Controles de Paginação */}
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-500 font-mono tabular-nums">
                Página {pageData.page} de {pageData.totalPages} · {pageData.total} registros
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pageData.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Anterior</span>
                </button>
                <button
                  type="button"
                  disabled={pageData.page >= pageData.totalPages}
                  onClick={() => setPage((p) => Math.min(pageData.totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                >
                  <span>Próxima</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="relative max-w-md">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={buscaAudit}
              onChange={(e) => setBuscaAudit(e.target.value)}
              placeholder="Filtrar auditoria por usuário, ação ou detalhes..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
            />
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs divide-y divide-slate-100 dark:divide-slate-800 p-2">
            {auditFiltrado.length === 0 ? (
              <div className="p-8 text-center text-slate-400 text-sm">
                Nenhum registro de auditoria no momento.
              </div>
            ) : (
              auditFiltrado.map((log) => (
                <div key={log.id} className="p-3 flex items-start justify-between gap-4 text-xs">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800 dark:text-slate-200">{log.acao}</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 font-mono">
                        {log.usuario}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">{log.detalhes}</p>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400 shrink-0">
                    {new Date(log.data).toLocaleString('pt-BR')}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
