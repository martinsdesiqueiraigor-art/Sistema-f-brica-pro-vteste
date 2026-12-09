import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Flame,
  AlertOctagon,
  Clock,
  Users,
  FileDown,
  FileSpreadsheet,
  Filter,
  RotateCcw,
} from 'lucide-react';
import {
  ApontamentoMES,
  CentroTrabalho,
  OperadorMES,
  OrdemProducao,
  ParametrosSistema,
  ParadaMaquina,
  RelatorioAgingOpItem,
  RelatorioOeeMaquinaItem,
  RelatorioParetoParadaItem,
  RelatorioProdutividadeOperadorItem,
} from '../types';
import {
  calcularAgingOps,
  calcularOeePorMaquina,
  calcularParetoParadas,
  calcularProdutividadeOperadores,
} from '../domain';
import { apiClient, isOnlineServerSession } from '../services';
import {
  exportAgingOps,
  exportOeeMaquinas,
  exportParetoParadas,
  exportProdutividadeOperadores,
  FormatoExportacao,
} from '../utils/relatoriosExport';

interface Props {
  centros: CentroTrabalho[];
  ordens: OrdemProducao[];
  operadores: OperadorMES[];
  apontamentos: ApontamentoMES[];
  paradas: ParadaMaquina[];
  parametrosSistema?: ParametrosSistema;
  onNotify: (msg: string, tipo?: 'success' | 'warning' | 'error') => void;
}

type AbaRelatorio = 'oee' | 'pareto' | 'aging' | 'produtividade';

export const RelatoriosView: React.FC<Props> = ({
  centros,
  ordens,
  operadores,
  apontamentos,
  paradas,
  parametrosSistema,
  onNotify,
}) => {
  const [aba, setAba] = useState<AbaRelatorio>('oee');
  const [dataInicio, setDataInicio] = useState('');
  const [dataFim, setDataFim] = useState('');
  const [filtroMaquina, setFiltroMaquina] = useState('');
  const [filtroOperador, setFiltroOperador] = useState('');
  const [apenasAbertas, setApenasAbertas] = useState(false);
  const [carregando, setCarregando] = useState(false);

  const metaOeePadrao = parametrosSistema?.oeeMetaPadrao ?? 85;
  const online = isOnlineServerSession();

  const [oeeOnline, setOeeOnline] = useState<RelatorioOeeMaquinaItem[] | null>(null);
  const [paretoOnline, setParetoOnline] = useState<RelatorioParetoParadaItem[] | null>(null);
  const [agingOnline, setAgingOnline] = useState<RelatorioAgingOpItem[] | null>(null);
  const [prodOnline, setProdOnline] = useState<RelatorioProdutividadeOperadorItem[] | null>(null);

  useEffect(() => {
    if (!online) return;
    let active = true;
    const load = async () => {
      setCarregando(true);
      try {
        if (aba === 'oee') {
          const data = await apiClient.fetchRelatorioOee({
            maquina: filtroMaquina || undefined,
            dataInicio: dataInicio || undefined,
            dataFim: dataFim || undefined,
          });
          if (active) setOeeOnline(data);
        } else if (aba === 'pareto') {
          const data = await apiClient.fetchRelatorioPareto({
            maquina: filtroMaquina || undefined,
            dataInicio: dataInicio || undefined,
            dataFim: dataFim || undefined,
          });
          if (active) setParetoOnline(data);
        } else if (aba === 'aging') {
          const data = await apiClient.fetchRelatorioAging(apenasAbertas);
          if (active) setAgingOnline(data);
        } else if (aba === 'produtividade') {
          const data = await apiClient.fetchRelatorioProdutividade({
            operador: filtroOperador || undefined,
            maquina: filtroMaquina || undefined,
            dataInicio: dataInicio || undefined,
            dataFim: dataFim || undefined,
          });
          if (active) setProdOnline(data);
        }
      } catch (err) {
        if (active) {
          onNotify(
            err instanceof Error ? err.message : 'Erro ao atualizar dados do relatório.',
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
  }, [aba, online, filtroMaquina, filtroOperador, dataInicio, dataFim, apenasAbertas, apontamentos.length, paradas.length, ordens.length]);

  const oeeItems = useMemo(() => {
    if (online && oeeOnline) return oeeOnline;
    return calcularOeePorMaquina({
      centros,
      paradas,
      apontamentos,
      ordens,
      metaOeePadrao,
      filtroMaquina: filtroMaquina || undefined,
      dataInicio: dataInicio || undefined,
      dataFim: dataFim || undefined,
    });
  }, [online, oeeOnline, centros, paradas, apontamentos, ordens, metaOeePadrao, filtroMaquina, dataInicio, dataFim]);

  // Média só das máquinas que produziram no período; sem produção = "—".
  const oeeMedido = oeeItems.filter((m) => m.temProducao !== false);
  const oeeMedio =
    oeeMedido.length > 0
      ? Math.round(oeeMedido.reduce((a, b) => a + b.oee, 0) / oeeMedido.length)
      : null;

  const paretoItems = useMemo(() => {
    if (online && paretoOnline) return paretoOnline;
    return calcularParetoParadas({
      paradas,
      filtroMaquina: filtroMaquina || undefined,
      dataInicio: dataInicio || undefined,
      dataFim: dataFim || undefined,
    });
  }, [online, paretoOnline, paradas, filtroMaquina, dataInicio, dataFim]);

  const agingItems = useMemo(() => {
    if (online && agingOnline) return agingOnline;
    return calcularAgingOps({
      ordens,
      apontamentos,
      apenasAbertas,
    });
  }, [online, agingOnline, ordens, apontamentos, apenasAbertas]);

  const prodItems = useMemo(() => {
    if (online && prodOnline) return prodOnline;
    return calcularProdutividadeOperadores({
      operadores,
      apontamentos,
      filtroOperador: filtroOperador || undefined,
      filtroMaquina: filtroMaquina || undefined,
      dataInicio: dataInicio || undefined,
      dataFim: dataFim || undefined,
    });
  }, [online, prodOnline, operadores, apontamentos, filtroOperador, filtroMaquina, dataInicio, dataFim]);

  const handleExport = (formato: FormatoExportacao) => {
    if (aba === 'oee') exportOeeMaquinas(oeeItems, formato);
    else if (aba === 'pareto') exportParetoParadas(paretoItems, formato);
    else if (aba === 'aging') exportAgingOps(agingItems, formato);
    else exportProdutividadeOperadores(prodItems, formato);
    onNotify(`Relatório exportado em formato ${formato.toUpperCase()}.`, 'success');
  };

  const limparFiltros = () => {
    setDataInicio('');
    setDataFim('');
    setFiltroMaquina('');
    setFiltroOperador('');
    setApenasAbertas(false);
  };

  const tabs = [
    { id: 'oee' as const, label: 'OEE por Máquina', icon: Flame },
    { id: 'pareto' as const, label: 'Pareto de Paradas (80/20)', icon: AlertOctagon },
    { id: 'aging' as const, label: 'Aging de OPs', icon: Clock },
    { id: 'produtividade' as const, label: 'Produtividade por Operador', icon: Users },
  ];

  const paretoMaxMin = Math.max(1, ...paretoItems.map((p) => p.minutosPerdidos));
  const agingMaxDias = Math.max(1, ...agingItems.map((a) => a.diasAberta));
  const prodMaxRate = Math.max(1, ...prodItems.map((p) => p.pecasPorHora));

  return (
    <div className="space-y-5">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2.5">
            <BarChart3 className="w-6 h-6 text-amber-500 shrink-0" />
            <span>Relatórios Gerenciais PCP & MES</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Indicadores de eficiência OEE (D × P × Q), Pareto 80/20 de paradas, Aging de OPs e produtividade por turno/operador
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('xls')}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-blue-600" />
            <span>Excel (.xls)</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('pdf')}
            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>Exportar PDF</span>
          </button>
        </div>
      </div>

      {/* Navegação por Sub-abas */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {tabs.map((t) => {
          const Icon = t.icon;
          const ativo = aba === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setAba(t.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                ativo
                  ? 'bg-white dark:bg-amber-600 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Barra de Filtros */}
      <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-end gap-3">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 mr-1 pb-2">
          <Filter className="w-3.5 h-3.5 text-amber-500" />
          <span>Filtros</span>
        </div>

        {aba !== 'aging' ? (
          <>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Data Início
              </label>
              <input
                type="date"
                value={dataInicio}
                onChange={(e) => setDataInicio(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Data Fim
              </label>
              <input
                type="date"
                value={dataFim}
                onChange={(e) => setDataFim(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Máquina / Posto
              </label>
              <select
                value={filtroMaquina}
                onChange={(e) => setFiltroMaquina(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
              >
                <option value="">Todas as Máquinas</option>
                {centros.map((c) => (
                  <option key={c.id} value={c.codigo}>
                    {c.codigo} — {c.nome}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : (
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={apenasAbertas}
              onChange={(e) => setApenasAbertas(e.target.checked)}
              className="rounded border-slate-300 text-amber-600 focus:ring-amber-500"
            />
            <span>Exibir apenas OPs em aberto (não concluídas)</span>
          </label>
        )}

        {aba === 'produtividade' && (
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1">
              Operador MES
            </label>
            <select
              value={filtroOperador}
              onChange={(e) => setFiltroOperador(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
            >
              <option value="">Todos os Operadores</option>
              {operadores.map((op) => (
                <option key={op.matricula} value={op.matricula}>
                  #{op.matricula} — {op.nome}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          type="button"
          onClick={limparFiltros}
          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer ml-auto"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Limpar Filtros</span>
        </button>
      </div>

      {carregando && (
        <div className="text-xs text-slate-500 dark:text-slate-400">
          Calculando métricas no servidor...
        </div>
      )}

      {/* ABA 1: OEE POR MÁQUINA */}
      {aba === 'oee' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                  Comparativo OEE vs Meta ({metaOeePadrao}%)
                </h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {oeeItems.length} posto(s)
                </span>
              </div>

              <div className="space-y-3">
                {oeeItems.map((m) => {
                  const semProducao = m.temProducao === false;
                  const atingiu = !semProducao && m.oee >= m.metaOee;
                  return (
                    <div key={m.codigoMaquina} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          <span className="font-mono text-amber-600 dark:text-amber-400 mr-1.5">
                            {m.codigoMaquina}
                          </span>
                          {m.nomeMaquina}
                        </span>
                        <span
                          className={`font-mono tabular-nums font-bold ${
                            semProducao
                              ? 'text-slate-400 font-medium'
                              : atingiu
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : m.oee >= 65
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {semProducao ? 'sem produção' : `${m.oee}%`}
                        </span>
                      </div>
                      <div className="relative h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            atingiu
                              ? 'bg-emerald-500'
                              : m.oee >= 65
                              ? 'bg-amber-500'
                              : 'bg-red-500'
                          }`}
                          style={{ width: `${semProducao ? 0 : Math.min(100, m.oee)}%` }}
                        />
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-slate-900 dark:bg-white/80"
                          style={{ left: `${Math.min(100, m.metaOee)}%` }}
                          title={`Meta ${m.metaOee}%`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                Resumo Consolidado dos Postos
              </h2>
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-slate-500 block">OEE Médio</span>
                  <strong className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                    {oeeMedio === null ? '—' : `${oeeMedio}%`}
                  </strong>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-slate-500 block">Peças Boas (Filtro)</span>
                  <strong className="text-xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {oeeItems.reduce((a, b) => a + b.pecasBoas, 0)}
                  </strong>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-slate-500 block">Total Refugos</span>
                  <strong className="text-xl font-extrabold font-mono tabular-nums text-red-600 dark:text-red-400">
                    {oeeItems.reduce((a, b) => a + b.refugo, 0)}
                  </strong>
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60">
                  <span className="text-slate-500 block">Tempo Parado Total</span>
                  <strong className="text-xl font-extrabold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {oeeItems.reduce((a, b) => a + b.minutosParados, 0)} min
                  </strong>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 font-bold">Máquina</th>
                  <th className="py-2.5 px-3 font-bold">Posto</th>
                  <th className="py-2.5 px-3 font-bold text-right">Disp.</th>
                  <th className="py-2.5 px-3 font-bold text-right">Perf.</th>
                  <th className="py-2.5 px-3 font-bold text-right">Qual.</th>
                  <th className="py-2.5 px-3 font-bold text-right">OEE</th>
                  <th className="py-2.5 px-3 font-bold text-right">Boas</th>
                  <th className="py-2.5 px-3 font-bold text-right">Refugo</th>
                  <th className="py-2.5 px-3 font-bold text-right">Paradas (min)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {oeeItems.map((m) => (
                  <tr key={m.codigoMaquina} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono font-bold text-amber-600 dark:text-amber-400">
                      {m.codigoMaquina}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-800 dark:text-slate-200">
                      {m.nomeMaquina}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.disponibilidade}%</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.temProducao === false ? '—' : `${m.performance}%`}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.temProducao === false ? '—' : `${m.qualidade}%`}</td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold ${
                        m.temProducao === false
                          ? 'text-slate-400'
                          : m.oee >= m.metaOee
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600'
                      }`}
                    >
                      {m.temProducao === false ? '—' : `${m.oee}%`}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.pecasBoas}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-600">
                      {m.refugo}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.minutosParados}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ABA 2: PARETO DE PARADAS */}
      {aba === 'pareto' && (
        <div className="space-y-4">
          <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                Gráfico Pareto 80/20 de Paradas (Minutos Perdidos × % Acumulado)
              </h2>
              <div className="flex items-center gap-4 text-[11px] text-slate-500">
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-2.5 rounded-xs bg-amber-500 inline-block" /> Minutos Perdidos
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-0.5 bg-rose-500 inline-block" /> % Acumulado
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-3 h-0.5 border-t border-dashed border-emerald-500 inline-block" /> Corte 80%
                </span>
              </div>
            </div>

            {paretoItems.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Nenhuma parada registrada para os filtros selecionados.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <svg
                  viewBox="0 0 720 260"
                  className="w-full min-w-[560px] h-64 select-none"
                  role="img"
                  aria-label="Gráfico de Pareto de Paradas"
                >
                  {/* Linha guia 80% */}
                  <line
                    x1="50"
                    y1={20 + 180 * (1 - 0.8)}
                    x2="670"
                    y2={20 + 180 * (1 - 0.8)}
                    stroke="#10b981"
                    strokeDasharray="5 4"
                    strokeWidth="1.5"
                  />
                  <text
                    x="674"
                    y={24 + 180 * (1 - 0.8)}
                    className="fill-emerald-600 dark:fill-emerald-400 text-[10px] font-mono font-bold"
                  >
                    80%
                  </text>

                  {/* Eixo X base */}
                  <line x1="50" y1="200" x2="670" y2="200" stroke="#94a3b8" strokeWidth="1" />

                  {paretoItems.map((item, idx) => {
                    const slotW = 620 / Math.max(1, paretoItems.length);
                    const barW = Math.min(64, slotW * 0.55);
                    const x = 50 + slotW * idx + (slotW - barW) / 2;
                    const barH = Math.max(4, Math.round((item.minutosPerdidos / paretoMaxMin) * 175));
                    const y = 200 - barH;
                    return (
                      <g key={item.motivo}>
                        <rect
                          x={x}
                          y={y}
                          width={barW}
                          height={barH}
                          rx="4"
                          className="fill-amber-500/85 hover:fill-amber-500"
                        />
                        <text
                          x={x + barW / 2}
                          y={y - 5}
                          textAnchor="middle"
                          className="fill-slate-700 dark:fill-slate-200 text-[10px] font-mono font-bold"
                        >
                          {item.minutosPerdidos}m
                        </text>
                        <text
                          x={x + barW / 2}
                          y="218"
                          textAnchor="middle"
                          className="fill-slate-500 dark:fill-slate-400 text-[9px]"
                        >
                          {item.motivo.length > 16
                            ? `${item.motivo.slice(0, 15)}…`
                            : item.motivo}
                        </text>
                      </g>
                    );
                  })}

                  {/* Polilinha percentual acumulado */}
                  {paretoItems.length > 0 && (
                    <polyline
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="2.5"
                      points={paretoItems
                        .map((item, idx) => {
                          const slotW = 620 / Math.max(1, paretoItems.length);
                          const cx = 50 + slotW * idx + slotW / 2;
                          const cy = 20 + 180 * (1 - Math.min(100, item.percentualAcumulado) / 100);
                          return `${cx},${cy}`;
                        })
                        .join(' ')}
                    />
                  )}
                  {paretoItems.map((item, idx) => {
                    const slotW = 620 / Math.max(1, paretoItems.length);
                    const cx = 50 + slotW * idx + slotW / 2;
                    const cy = 20 + 180 * (1 - Math.min(100, item.percentualAcumulado) / 100);
                    return (
                      <g key={`pt-${item.motivo}`}>
                        <circle cx={cx} cy={cy} r="4" fill="#f43f5e" />
                        <text
                          x={cx}
                          y={cy - 8}
                          textAnchor="middle"
                          className="fill-rose-600 dark:fill-rose-400 text-[9px] font-mono font-bold"
                        >
                          {item.percentualAcumulado}%
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 font-bold">Motivo da Parada</th>
                  <th className="py-2.5 px-3 font-bold text-right">Ocorrências</th>
                  <th className="py-2.5 px-3 font-bold text-right">Min. Perdidos</th>
                  <th className="py-2.5 px-3 font-bold text-right">% Isolado</th>
                  <th className="py-2.5 px-3 font-bold text-right">% Acumulado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paretoItems.map((p) => (
                  <tr key={p.motivo} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200">
                      {p.motivo}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{p.ocorrencias}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-amber-600">
                      {p.minutosPerdidos} min
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {p.percentualIsolado}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-rose-600 dark:text-rose-400">
                      {p.percentualAcumulado}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ABA 3: AGING DE OPS */}
      {aba === 'aging' && (
        <div className="space-y-4">
          <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
            <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Permanência (Aging) e Saldo de OPs
            </h2>
            <div className="space-y-2.5">
              {agingItems.slice(0, 8).map((op) => {
                const barWidth = Math.max(6, Math.round((op.diasAberta / agingMaxDias) * 100));
                return (
                  <div key={op.opId} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        <span className="font-mono text-amber-600 dark:text-amber-400 mr-1.5">
                          {op.opId}
                        </span>
                        {op.produto}
                        {op.atrasada && (
                          <span className="ml-2 text-[10px] font-bold uppercase text-red-600 dark:text-red-400">
                            • Atrasada
                          </span>
                        )}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {op.diasAberta} dias · Saldo {op.saldo}/{op.meta} pç
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className={`h-full ${
                          op.atrasada
                            ? 'bg-red-500'
                            : op.status === 'concluido'
                            ? 'bg-emerald-500'
                            : 'bg-slate-600 dark:bg-amber-500'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 font-bold">OP</th>
                  <th className="py-2.5 px-3 font-bold">Produto</th>
                  <th className="py-2.5 px-3 font-bold">Desenho</th>
                  <th className="py-2.5 px-3 font-bold">Status</th>
                  <th className="py-2.5 px-3 font-bold text-right">Dias</th>
                  <th className="py-2.5 px-3 font-bold text-right">Meta</th>
                  <th className="py-2.5 px-3 font-bold text-right">Prod.</th>
                  <th className="py-2.5 px-3 font-bold text-right">Saldo</th>
                  <th className="py-2.5 px-3 font-bold text-right">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {agingItems.map((op) => (
                  <tr key={op.opId} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono font-bold text-amber-600 dark:text-amber-400">
                      {op.opId}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-800 dark:text-slate-200">
                      {op.produto}
                      {op.atrasada && (
                        <span className="ml-1.5 text-[10px] font-bold text-red-600 uppercase">
                          Atrasada
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-500">{op.numeroDesenho || '-'}</td>
                    <td className="py-2.5 px-3 uppercase font-mono text-[11px]">{op.status}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                      {op.diasAberta}d
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{op.meta}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600">
                      {op.produzidas}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-600">
                      {op.saldo}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                      {op.progresso}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ABA 4: PRODUTIVIDADE POR OPERADOR */}
      {aba === 'produtividade' && (
        <div className="space-y-4">
          <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
            <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Comparativo de Ritmo (Peças Boas / Hora) por Operador
            </h2>
            <div className="space-y-2.5">
              {prodItems.map((op) => {
                const barWidth =
                  op.pecasPorHora > 0
                    ? Math.max(8, Math.round((op.pecasPorHora / prodMaxRate) * 100))
                    : 2;
                return (
                  <div key={op.matricula} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        <span className="font-mono text-slate-400 mr-1.5">#{op.matricula}</span>
                        {op.nome} · <span className="text-slate-500">{op.turno}</span>
                      </span>
                      <span className="font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400">
                        {op.pecasPorHora} pç/h · Qual. {op.taxaQualidade}%
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-500"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3 font-bold">Matrícula</th>
                  <th className="py-2.5 px-3 font-bold">Operador</th>
                  <th className="py-2.5 px-3 font-bold">Turno</th>
                  <th className="py-2.5 px-3 font-bold text-right">Apont.</th>
                  <th className="py-2.5 px-3 font-bold text-right">Tempo (min)</th>
                  <th className="py-2.5 px-3 font-bold text-right">Boas</th>
                  <th className="py-2.5 px-3 font-bold text-right">Refugo</th>
                  <th className="py-2.5 px-3 font-bold text-right">Qualidade</th>
                  <th className="py-2.5 px-3 font-bold text-right">Peças/Hora</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {prodItems.map((op) => (
                  <tr key={op.matricula} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono font-bold text-slate-500">#{op.matricula}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-200">
                      {op.nome}
                    </td>
                    <td className="py-2.5 px-3 text-slate-500">{op.turno}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {op.totalApontamentos}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {op.minutosTrabalhados}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600 font-bold">
                      {op.pecasBoas}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-600">
                      {op.refugo}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{op.taxaQualidade}%</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                      {op.pecasPorHora}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
