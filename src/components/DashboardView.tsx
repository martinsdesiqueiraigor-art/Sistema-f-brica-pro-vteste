import React from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Wrench,
  Package,
  Plus,
  FileDown,
  RefreshCw,
  TrendingUp,
  AlertTriangle,
  ArrowUpRight,
  Flame,
  ShieldAlert,
  Play,
  Search,
} from 'lucide-react';
import {
  OrdemProducao,
  CentroTrabalho,
  LogAuditoria,
  MaterialEstoque,
  ApontamentoMES,
  ParadaMaquina,
  ParametrosSistema,
} from '../types';
import { apontamentosDePecasProntas, calcularOeeGlobal, calcularRitmoProducaoDiaria } from '../domain';

interface Props {
  ordens: OrdemProducao[];
  centros: CentroTrabalho[];
  materiais: MaterialEstoque[];
  auditLog: LogAuditoria[];
  apontamentos?: ApontamentoMES[];
  paradas?: ParadaMaquina[];
  parametrosSistema?: ParametrosSistema;
  onAbrirNovaOrdem: () => void;
  onExportarPDF: () => void;
  onAtualizar: () => void;
  onNavegar: (pagina: string) => void;
}

export const DashboardView: React.FC<Props> = ({
  ordens,
  centros,
  materiais,
  auditLog,
  apontamentos = [],
  paradas = [],
  parametrosSistema,
  onAbrirNovaOrdem,
  onExportarPDF,
  onAtualizar,
  onNavegar,
}) => {
  const metaOeePadrao = parametrosSistema?.oeeMetaPadrao ?? 85;
  const emAndamento = ordens.filter((o) => o.status === 'producao' || o.status === 'teste').length;
  const concluidas = ordens.filter((o) => o.status === 'concluido').length;
  const planejadas = ordens.filter((o) => o.status === 'planejado').length;
  const pendentes = ordens.filter((o) => o.status === 'pendente').length;
  const total = ordens.length;

  const {
    paradasAtivas,
    centrosParados,
    centrosAtivos,
    taxaQualidade,
    taxaDisponibilidade,
    taxaPerformance,
    oeeGeral,
    temProducao,
  } = calcularOeeGlobal({ centros, paradas, apontamentos });

  // Peças prontas = boas na última etapa de cada OP (sem contar a mesma peça em cada etapa).
  const totalPecasProntas = apontamentosDePecasProntas(apontamentos, ordens)
    .filter((a) => a.status === 'Concluido' && a.validacaoStatus !== 'Rejeitado')
    .reduce((acc, a) => acc + (a.qtdBoas || 0), 0);

  const materiaisBaixos = materiais.filter((m) => m.quantidade <= m.minimo);

  // Status breakdown percentages
  const statusStats = [
    { label: 'Em Produção', count: ordens.filter((o) => o.status === 'producao').length, color: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400' },
    { label: 'Em Teste', count: ordens.filter((o) => o.status === 'teste').length, color: 'bg-purple-500', text: 'text-purple-600 dark:text-purple-400' },
    { label: 'Concluídas', count: concluidas, color: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400' },
    { label: 'Planejadas', count: planejadas, color: 'bg-blue-500', text: 'text-blue-600 dark:text-blue-400' },
    { label: 'Pendentes', count: pendentes, color: 'bg-red-500', text: 'text-red-600 dark:text-red-400' },
  ];

  const ritmoDiario = calcularRitmoProducaoDiaria({ apontamentos, ordens, dias: 7 });
  const maxRitmoDiario = Math.max(1, ...ritmoDiario.map((d) => d.pecasBoas));
  const totalPecasSemana = ritmoDiario.reduce((acc, d) => acc + d.pecasBoas, 0);

  const [aba, setAba] = React.useState<'geral' | 'maquinas' | 'ordens'>('geral');
  const ordensAtivas = ordens.filter((o) => o.status !== 'concluido');

  const maquinasAgora = centros.map((c) => {
    const parada = paradasAtivas.find((p) => p.codigoMaquina === c.codigo);
    const emUso = apontamentos.filter((a) => a.status === 'Ativo' && a.codigoMaquina === c.codigo);
    const estado: 'parada' | 'manutencao' | 'produzindo' | 'disponivel' = parada || c.status === 'parado'
      ? 'parada'
      : c.status === 'manutencao'
      ? 'manutencao'
      : emUso.length > 0
      ? 'produzindo'
      : 'disponivel';
    const detalhe = parada
      ? `Parada: ${parada.motivo}`
      : emUso.length > 0
      ? emUso.map((a) => `${a.numOp} · ${a.operadorNome}`).join(' | ')
      : c.status === 'manutencao'
      ? 'Em manutenção'
      : 'Sem apontamento ativo';
    return { centro: c, estado, detalhe };
  });
  const ordemEstado = { parada: 0, manutencao: 1, produzindo: 2, disponivel: 3 };
  maquinasAgora.sort((a, b) => ordemEstado[a.estado] - ordemEstado[b.estado]);

  const estiloEstado = {
    parada: { rotulo: 'Parada', ponto: 'bg-red-500', pill: 'bg-red-500/15 text-red-600 dark:text-red-400' },
    manutencao: { rotulo: 'Manutenção', ponto: 'bg-blue-500', pill: 'bg-blue-500/15 text-blue-600 dark:text-blue-400' },
    produzindo: { rotulo: 'Produzindo', ponto: 'bg-emerald-500', pill: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' },
    disponivel: { rotulo: 'Disponível', ponto: 'bg-slate-400', pill: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' },
  };

  const abas = [
    { id: 'geral' as const, rotulo: 'Visão geral' },
    { id: 'maquinas' as const, rotulo: `Máquinas (${centros.length})` },
    { id: 'ordens' as const, rotulo: `Ordens (${ordensAtivas.length})` },
  ];

  return (
    <div className="space-y-6">
      {/* Topo do Dashboard */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            Dashboard Integrado PCP & MES
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-gradient-to-r from-amber-500 to-amber-600 text-white font-bold shadow-xs">
              Chão de Fábrica ao Vivo
            </span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Planejamento, roteiros de usinagem, apontamentos de operadores e telemetria de postos de trabalho
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => onNavegar('terminal-operador')}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs hover:shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Terminal Operador</span>
          </button>
          <button
            type="button"
            onClick={() => onNavegar('consulta-op')}
            className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Search className="w-3.5 h-3.5" />
            <span>Consultar OP</span>
          </button>
          <button
            id="btnDashboardExportarPDF"
            type="button"
            onClick={onExportarPDF}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-slate-500" />
            <span>PDF</span>
          </button>
          <button
            id="btnDashboardAtualizar"
            type="button"
            onClick={onAtualizar}
            className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            title="Atualizar dados"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
          <button
            id="btnDashboardNovaOrdem"
            type="button"
            onClick={onAbrirNovaOrdem}
            className="px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-amber-600 hover:bg-slate-800 text-white text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Nova OP</span>
          </button>
        </div>
      </div>

      {/* Alerta de Parada Ativa no Chão de Fábrica (Andon) */}
      {paradasAtivas.length > 0 && (
        <div className="p-3.5 bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-800 rounded-xl flex items-center justify-between gap-3 text-xs text-red-900 dark:text-red-200 ">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0" />
            <span>
              <strong>Alerta chão de fábrica:</strong> {paradasAtivas.length} máquina(s) com parada ativa ({paradasAtivas.map(p => `${p.codigoMaquina} - ${p.motivo}`).join(', ')}).
            </span>
          </div>
          <button
            type="button"
            onClick={() => setAba('maquinas')}
            className="font-bold underline hover:text-red-700 dark:hover:text-red-300 cursor-pointer shrink-0 min-h-11 px-1"
          >
            Ver máquinas →
          </button>
        </div>
      )}

      {/* Alerta de Estoque Mínimo (se houver) */}
      {materiaisBaixos.length > 0 && (
        <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl flex items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              <strong>Alerta de Estoque:</strong> {materiaisBaixos.length} material(is) atingiram ou estão abaixo do estoque mínimo de segurança!
            </span>
          </div>
          <button
            onClick={() => onNavegar('estoque')}
            className="font-bold underline hover:text-amber-700 dark:hover:text-amber-300 cursor-pointer shrink-0"
          >
            Ver Estoque →
          </button>
        </div>
      )}

      {/* Abas da tela */}
      <div
        role="tablist"
        aria-label="Seções do dashboard"
        className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-xl"
      >
        {abas.map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={aba === a.id}
            onClick={() => setAba(a.id)}
            className={`min-h-11 rounded-lg text-sm font-bold transition-colors cursor-pointer ${
              aba === a.id
                ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white shadow-[inset_0_-2px_0_var(--color-amber-500)]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {a.rotulo}
          </button>
        ))}
      </div>

      {aba === 'geral' && (
      <>
      {/* Grid de Cards de KPI: OEE Real + OPs + Máquinas */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: OEE Geral da Fábrica */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">OEE Global (MES)</span>
            <Flame className="w-4 h-4 text-amber-500" />
          </div>
          {temProducao ? (
            <>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5 flex items-baseline gap-2">
                <span>{oeeGeral}%</span>
                <span
                  className={`text-[11px] font-semibold ${
                    oeeGeral >= metaOeePadrao ? 'text-emerald-600' : 'text-amber-600'
                  }`}
                >
                  Meta: {metaOeePadrao}%
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between gap-1">
                <span>
                  D: {taxaDisponibilidade}% • P: {taxaPerformance}% • Q: {taxaQualidade}%
                </span>
                <button
                  type="button"
                  onClick={() => onNavegar('relatorios')}
                  className="text-amber-600 dark:text-amber-400 font-semibold hover:underline cursor-pointer shrink-0"
                >
                  Relatórios →
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-400 dark:text-slate-500 mt-1.5 flex items-baseline gap-2">
                <span>—</span>
                <span className="text-[11px] font-semibold text-slate-500">Meta: {metaOeePadrao}%</span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Sem produção apontada ainda. O OEE aparece após o primeiro apontamento concluído.
              </div>
            </>
          )}
        </div>

        {/* Card 2: Em Andamento */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">OPs em Andamento</span>
            <Activity className="w-4 h-4 text-amber-600" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1.5">
            {emAndamento} <span className="text-xs font-normal text-slate-400">OPs ativas</span>
          </div>
          <div className="flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400 mt-1">
            <TrendingUp className="w-3 h-3" />
            <span>{apontamentos.filter(a => a.status === 'Ativo').length} apontamentos operando</span>
          </div>
        </div>

        {/* Card 3: Postos de Trabalho & Máquinas */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">Postos Operacionais</span>
            <Wrench className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1.5">
            {centrosAtivos} / {centros.length}{' '}
            <span className="text-xs font-normal text-slate-400">ativos</span>
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center justify-between gap-1">
            {centrosParados > 0 ? (
              <span className="text-red-500 font-bold">{centrosParados} posto(s) parado(s)</span>
            ) : (
              <span className="text-emerald-500">Todos postos disponíveis</span>
            )}
            <button
              type="button"
              onClick={() => onNavegar('carga-maquinas')}
              className="text-amber-600 dark:text-amber-400 font-semibold hover:underline cursor-pointer shrink-0"
            >
              Carga APS →
            </button>
          </div>
        </div>

        {/* Card 4: Concluídas */}
        <div className="p-4 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">Total OPs Concluídas</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1.5">
            {concluidas} <span className="text-xs font-normal text-slate-400">de {total}</span>
          </div>
          <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-1">
            {totalPecasProntas} peças prontas (última etapa)
          </div>
        </div>
      </div>

      {/* Gráficos / Indicadores Visuais */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Distribuição por Status */}
        <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Distribuição de Ordens por Status
            </h3>
            <span className="text-xs text-slate-400 font-mono">Total: {total} OPs</span>
          </div>

          <div className="space-y-3">
            {statusStats.map((st, i) => {
              const perc = total > 0 ? Math.round((st.count / total) * 100) : 0;
              return (
                <div key={i} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">{st.label}</span>
                    <span className="text-slate-500 font-mono">
                      {st.count} {st.count === 1 ? 'OP' : 'OPs'} ({perc}%)
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${st.color} transition-all duration-500`}
                      style={{ width: `${perc}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Produção Diária (Dados Reais dos Apontamentos MES) */}
        <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                Ritmo de Produção Diária (7 dias)
              </h3>
              <span className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold font-mono tabular-nums flex items-center gap-0.5">
                <ArrowUpRight className="w-3.5 h-3.5" /> {totalPecasSemana} pçs prontas
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Peças boas que saíram da última etapa da OP nos últimos 7 dias
            </p>
          </div>

          <div className="pt-6 pb-2">
            <div className="flex items-end justify-between gap-2 h-36">
              {ritmoDiario.map((dia) => {
                const heightPerc = dia.pecasBoas > 0 ? Math.max(10, Math.round((dia.pecasBoas / maxRitmoDiario) * 100)) : 4;
                return (
                  <div
                    key={dia.dataIso}
                    title={`${dia.dataIso}: ${dia.pecasBoas} peças boas (${dia.apontamentosConcluidos} apontamentos)`}
                    className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end group"
                  >
                    <span className="text-[10px] font-mono tabular-nums text-slate-400 group-hover:text-amber-500 transition-colors">
                      {dia.pecasBoas}
                    </span>
                    <div
                      className={`w-full max-w-[28px] rounded-t-md transition-all duration-300 ${
                        dia.isToday
                          ? 'bg-amber-600 dark:bg-amber-500 shadow-md'
                          : dia.pecasBoas > 0
                          ? 'bg-slate-700 hover:bg-slate-800 dark:bg-slate-600 dark:hover:bg-slate-500'
                          : 'bg-slate-200 dark:bg-slate-800'
                      }`}
                      style={{ height: `${heightPerc}%` }}
                    />
                    <span className={`text-[10px] ${dia.isToday ? 'font-bold text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>
                      {dia.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      </>
      )}

      {aba === 'maquinas' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {maquinasAgora.map(({ centro, estado, detalhe }) => {
            const st = estiloEstado[estado];
            return (
              <div
                key={centro.id}
                className={`p-4 rounded-xl border flex flex-col gap-2 ${
                  estado === 'parada'
                    ? 'border-red-400/60 bg-red-500/5 dark:border-red-800'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${st.ponto}`} />
                    <span className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate">{centro.nome}</span>
                  </div>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${st.pill}`}>{st.rotulo}</span>
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between gap-2">
                  <span className="truncate">{detalhe}</span>
                  <span className="font-mono shrink-0">{centro.codigo}</span>
                </div>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => onNavegar('painel-andon')}
            className="min-h-11 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-sm font-semibold text-blue-600 dark:text-blue-400 cursor-pointer"
          >
            Abrir Painel Andon →
          </button>
        </div>
      )}

      {aba === 'ordens' && (
      <>
      {/* Seção: OPs em Destaque & Últimas Atividades */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Ordens em Andamento Recentes */}
        <div className="lg:col-span-2 p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-600" />
              <span>Ordens de Produção Ativas no Chão</span>
            </h3>
            <button
              onClick={() => onNavegar('producao')}
              className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
            >
              Ver todas ({ordens.length}) →
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {ordensAtivas.slice(0, 8).map((o) => (
              <div key={o.id} className="py-3 flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-xs text-slate-900 dark:text-white">{o.id}</span>
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">{o.produto}</span>
                    {o.prioridade === 'urgente' && (
                      <span className="text-[10px] px-1.5 py-0.2 bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-400 rounded-sm font-semibold uppercase">
                        Urgente
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <span>{o.quantidade} un</span>
                    <span>•</span>
                    <span>Resp: {o.operador}</span>
                    {o.etapaAtual && (
                      <>
                        <span>•</span>
                        <span className="text-amber-600 dark:text-amber-400">{o.etapaAtual}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="text-right min-w-[100px]">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200">{o.progresso}%</div>
                  <div className="w-20 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden mt-1 inline-block">
                    <div
                      className="h-full bg-amber-600 dark:bg-amber-500 rounded-full"
                      style={{ width: `${o.progresso}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Últimas Atividades / Log de Auditoria */}
        <div className="p-5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Atividades e apontamentos recentes
            </h3>
            <button
              onClick={() => onNavegar('historico')}
              className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
            >
              Auditoria →
            </button>
          </div>

          <div className="space-y-3">
            {auditLog.slice(0, 5).map((log) => (
              <div key={log.id} className="text-xs pb-2 border-b border-slate-100 dark:border-slate-800/80 last:border-0">
                <div className="flex items-center justify-between text-slate-400 text-[10px]">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">{log.usuario}</span>
                  <span>{new Date(log.data).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                </div>
                <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">{log.acao}</div>
                <div className="text-slate-500 dark:text-slate-400 text-[11px] truncate">{log.detalhes}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
      </>
      )}
    </div>
  );
};
