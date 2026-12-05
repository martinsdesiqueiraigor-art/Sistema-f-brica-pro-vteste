import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CalendarRange,
  Check,
  Clock,
  Edit3,
  Factory,
  FileDown,
  Filter,
  Layers,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { calcularCargaMaquinasAPS } from '../domain';
import { apiClient, isOnlineServerSession } from '../services';
import {
  ApsCargaMaquinasResultado,
  ApsDiaCargaMaquina,
  CentroTrabalho,
  ModoAps,
  OrdemProducao,
  PrioridadeOrdem,
  UsuarioApp,
} from '../types';
import { exportCargaMaquinasAps, FormatoExportacao } from '../utils/relatoriosExport';

interface Props {
  ordens: OrdemProducao[];
  centros: CentroTrabalho[];
  usuarioRole: UsuarioApp['role'];
  onReagendarOrdem: (
    id: string,
    dados: { dataInicio?: string; previsaoEntrega?: string | null; prioridade?: PrioridadeOrdem }
  ) => Promise<boolean>;
  onConsultarOP: (id: string) => void;
  onIrParaCentros: () => void;
  onNotify: (msg: string, tipo?: 'success' | 'warning' | 'error') => void;
}

type AbaAps = 'matriz' | 'gantt' | 'fila';

const formatShortBr = (iso?: string): string => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '-';
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
};

const PRIORITY_LABEL: Record<PrioridadeOrdem, string> = {
  urgente: 'URGENTE',
  alta: 'ALTA',
  media: 'MÉDIA',
  baixa: 'BAIXA',
};

export const CargaMaquinasView: React.FC<Props> = ({
  ordens,
  centros,
  usuarioRole,
  onReagendarOrdem,
  onConsultarOP,
  onIrParaCentros,
  onNotify,
}) => {
  const hojeIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [dataBase, setDataBase] = useState<string>(hojeIso);
  const [horizonteDias, setHorizonteDias] = useState<number>(14);
  const [modo, setModo] = useState<ModoAps>('infinita');
  const [incluirFinsDeSemana, setIncluirFinsDeSemana] = useState<boolean>(false);
  const [filtroMaquina, setFiltroMaquina] = useState<string>('');
  const [somenteGargalos, setSomenteGargalos] = useState<boolean>(false);
  const [abaAtiva, setAbaAtiva] = useState<AbaAps>('matriz');

  const [onlineData, setOnlineData] = useState<ApsCargaMaquinasResultado | null>(null);
  const [carregando, setCarregando] = useState<boolean>(false);
  const [celulaSelecionada, setCelulaSelecionada] = useState<{
    codigoMaquina: string;
    nomeMaquina: string;
    dia: ApsDiaCargaMaquina;
  } | null>(null);

  const [editandoOpId, setEditandoOpId] = useState<string | null>(null);
  const [formInicio, setFormInicio] = useState<string>('');
  const [formEntrega, setFormEntrega] = useState<string>('');
  const [formPrioridade, setFormPrioridade] = useState<PrioridadeOrdem>('media');
  const [salvandoAgenda, setSalvandoAgenda] = useState<boolean>(false);

  const podeReagendar = usuarioRole === 'admin' || usuarioRole === 'producao';

  const loadAps = useCallback(async () => {
    if (!isOnlineServerSession()) {
      setOnlineData(null);
      return;
    }
    setCarregando(true);
    try {
      const res = await apiClient.fetchApsCargaMaquinas({
        dataBase,
        horizonteDias,
        modo,
        incluirFinsDeSemana,
        maquina: filtroMaquina || undefined,
      });
      setOnlineData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erro ao atualizar mapa APS.', 'error');
    } finally {
      setCarregando(false);
    }
  }, [dataBase, filtroMaquina, horizonteDias, incluirFinsDeSemana, modo, onNotify]);

  useEffect(() => {
    void loadAps();
  }, [loadAps, ordens, centros]);

  const apsOffline = useMemo(
    () =>
      calcularCargaMaquinasAPS({
        ordens,
        centros,
        dataBaseIso: dataBase,
        horizonteDias,
        modo,
        incluirFinsDeSemana,
        filtroMaquina: filtroMaquina || undefined,
      }),
    [centros, dataBase, filtroMaquina, horizonteDias, incluirFinsDeSemana, modo, ordens]
  );

  const resultado = isOnlineServerSession() && onlineData ? onlineData : apsOffline;

  const maquinasVisiveis = useMemo(
    () =>
      somenteGargalos
        ? resultado.maquinas.filter((m) => m.ehGargalo)
        : resultado.maquinas,
    [resultado.maquinas, somenteGargalos]
  );

  const opsAgrupadasGantt = useMemo(() => {
    const lista = resultado.cronogramaOps;
    const porId = new Map(lista.map((o) => [o.opId, o]));
    const jaListadas = new Set<string>();
    const ordenadas: Array<{ item: (typeof lista)[number]; isFilha: boolean }> = [];

    lista.forEach((op) => {
      if (jaListadas.has(op.opId)) return;
      if (op.opPaiId && porId.has(op.opPaiId)) {
        return; // Será exibida logo abaixo da OP Pai
      }
      ordenadas.push({ item: op, isFilha: false });
      jaListadas.add(op.opId);
      const filhas = lista.filter((f) => f.opPaiId === op.opId);
      filhas.forEach((f) => {
        if (!jaListadas.has(f.opId)) {
          ordenadas.push({ item: f, isFilha: true });
          jaListadas.add(f.opId);
        }
      });
    });

    lista.forEach((op) => {
      if (!jaListadas.has(op.opId)) {
        ordenadas.push({ item: op, isFilha: Boolean(op.opPaiId) });
      }
    });

    return ordenadas;
  }, [resultado.cronogramaOps]);

  const horizonIndexByIso = useMemo(() => {
    const map = new Map<string, number>();
    resultado.diasHorizon.forEach((d, idx) => map.set(d.dataIso, idx));
    return map;
  }, [resultado.diasHorizon]);

  const handleExport = (formato: FormatoExportacao) => {
    exportCargaMaquinasAps(resultado, formato);
    onNotify(`Exportação APS (${formato.toUpperCase()}) gerada.`, 'success');
  };

  const iniciarEdicaoOp = (op: ApsCargaMaquinasResultado['cronogramaOps'][number]) => {
    setEditandoOpId(op.opId);
    setFormInicio(op.dataInicioOriginal || resultado.dataBaseIso);
    setFormEntrega(op.previsaoEntrega || '');
    setFormPrioridade(op.prioridade || 'media');
  };

  const salvarEdicaoOp = async (opId: string) => {
    if (!formInicio) {
      onNotify('Informe a data de início da OP.', 'warning');
      return;
    }
    setSalvandoAgenda(true);
    try {
      const ok = await onReagendarOrdem(opId, {
        dataInicio: formInicio,
        previsaoEntrega: formEntrega ? formEntrega : null,
        prioridade: formPrioridade,
      });
      if (ok) {
        setEditandoOpId(null);
      }
    } finally {
      setSalvandoAgenda(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Cabeçalho e Exportação */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <CalendarClock className="w-6 h-6 text-amber-500 shrink-0" />
            <span>Carga de Máquinas & Linha do Tempo (APS)</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Cruzamento do saldo de horas das OPs (incluindo OPs Filhas) com a disponibilidade diária de cada máquina
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onIrParaCentros}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            Ajustar Capacidade h/dia
          </button>
          <button
            type="button"
            onClick={() => void loadAps()}
            className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            title="Recalcular APS"
          >
            <RefreshCw className={`w-4 h-4 ${carregando ? 'animate-spin text-amber-500' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5 text-slate-500" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('xls')}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5 text-emerald-600" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => handleExport('pdf')}
            className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-amber-600 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Painel de Simulação & Filtros */}
      <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-3 items-end">
        <div className="xl:col-span-2">
          <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1">
            <SlidersHorizontal className="w-3 h-3" /> Modo de Programação (APS)
          </label>
          <div className="grid grid-cols-2 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 gap-1">
            <button
              type="button"
              onClick={() => {
                setModo('infinita');
                setCelulaSelecionada(null);
              }}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                modo === 'infinita'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Carga Bruta (Gargalos)
            </button>
            <button
              type="button"
              onClick={() => {
                setModo('finita');
                setCelulaSelecionada(null);
              }}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                modo === 'finita'
                  ? 'bg-slate-900 dark:bg-amber-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Nivelamento Finito
            </button>
          </div>
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1">
            Data Base
          </label>
          <input
            type="date"
            value={dataBase}
            onChange={(e) => setDataBase(e.target.value || hojeIso)}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-mono tabular-nums text-slate-800 dark:text-slate-100"
          />
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-1">
            Horizonte
          </label>
          <select
            value={horizonteDias}
            onChange={(e) => setHorizonteDias(Number(e.target.value))}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value={7}>7 dias</option>
            <option value={14}>14 dias</option>
            <option value={21}>21 dias</option>
            <option value={30}>30 dias</option>
          </select>
        </div>

        <div>
          <label className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1">
            <Filter className="w-3 h-3" /> Máquina / Centro
          </label>
          <select
            value={filtroMaquina}
            onChange={(e) => {
              setFiltroMaquina(e.target.value);
              setCelulaSelecionada(null);
            }}
            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-100"
          >
            <option value="">Todas as máquinas ({centros.length})</option>
            {centros.map((c) => (
              <option key={c.id} value={c.codigo}>
                {c.codigo} — {c.nome}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3 text-xs text-slate-700 dark:text-slate-300">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={incluirFinsDeSemana}
              onChange={(e) => setIncluirFinsDeSemana(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-700 accent-amber-600"
            />
            <span>Turnos Sáb/Dom</span>
          </label>
          <button
            type="button"
            onClick={() => setSomenteGargalos(!somenteGargalos)}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              somenteGargalos
                ? 'bg-red-600 text-white shadow-xs'
                : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700'
            }`}
          >
            <AlertTriangle className={`w-3.5 h-3.5 ${somenteGargalos ? 'text-white' : 'text-red-500'}`} />
            <span>{somenteGargalos ? '🚨 Gargalos Ativos (>100%)' : 'Filtrar Gargalos (>100%)'}</span>
          </button>
        </div>
      </div>

      {/* KPIs Executivos APS */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">Carga Programada</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {resultado.totalHorasProgramadas.toFixed(1)} h
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Horizonte de {resultado.horizonteDias} dias
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">OPs em Carteira</span>
            <Factory className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-1.5">
            {resultado.totalOpsAbertas}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Pai, filhas e padrão não concluídas
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">Máquinas em Gargalo</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                resultado.maquinasEmGargalo > 0 ? 'text-red-500' : 'text-emerald-500'
              }`}
            />
          </div>
          <div
            className={`text-2xl font-extrabold font-mono tabular-nums mt-1.5 ${
              resultado.maquinasEmGargalo > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {resultado.maquinasEmGargalo}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {modo === 'infinita'
              ? 'Dias com ocupação acima de 100%'
              : 'Balanceado em capacidade finita'}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
            <span className="text-xs font-semibold">Risco de Atraso</span>
            <CalendarRange
              className={`w-4 h-4 ${
                resultado.opsComAtraso > 0 ? 'text-amber-500' : 'text-emerald-500'
              }`}
            />
          </div>
          <div
            className={`text-2xl font-extrabold font-mono tabular-nums mt-1.5 ${
              resultado.opsComAtraso > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {resultado.opsComAtraso} OP(s)
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Fim previsto posterior à entrega alvo
          </div>
        </div>
      </div>

      {/* Alerta Operacional APS */}
      {(resultado.maquinasEmGargalo > 0 || resultado.opsComAtraso > 0) && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-xs text-amber-950 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              {resultado.maquinasEmGargalo > 0 && (
                <>
                  <strong>Gargalo detectado:</strong> {resultado.maquinasEmGargalo} máquina(s)
                  ultrapassam 100% da capacidade diária no cenário bruto.{' '}
                </>
              )}
              {resultado.opsComAtraso > 0 && (
                <>
                  <strong>Prazo crítico:</strong> {resultado.opsComAtraso} OP(s) terminam após a
                  previsão de entrega.
                </>
              )}
            </span>
          </div>
          {modo === 'infinita' && resultado.maquinasEmGargalo > 0 && (
            <button
              type="button"
              onClick={() => setModo('finita')}
              className="px-3 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] shrink-0 cursor-pointer whitespace-nowrap"
            >
              Simular Nivelamento Finito →
            </button>
          )}
        </div>
      )}

      {/* Subnavegação de Visões APS */}
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <button
          type="button"
          onClick={() => setAbaAtiva('matriz')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            abaAtiva === 'matriz'
              ? 'bg-white dark:bg-amber-600 text-slate-900 dark:text-white'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Matriz de Carga Diária ({maquinasVisiveis.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setAbaAtiva('gantt')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            abaAtiva === 'gantt'
              ? 'bg-white dark:bg-amber-600 text-slate-900 dark:text-white'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <CalendarRange className="w-3.5 h-3.5" />
          <span>Linha do Tempo / Gantt de OPs ({opsAgrupadasGantt.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setAbaAtiva('fila')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            abaAtiva === 'fila'
              ? 'bg-white dark:bg-amber-600 text-slate-900 dark:text-white'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Clock className="w-3.5 h-3.5" />
          <span>Fila de Etapas por Máquina</span>
        </button>
      </div>

      {/* Estado de Loading Skeleton */}
      {carregando && !onlineData ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
          {[1, 2, 3, 4].map((row) => (
            <div
              key={row}
              className="h-10 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : null}

      {/* ABA 1: MATRIZ DE CARGA DIÁRIA POR MÁQUINA */}
      {!carregando && abaAtiva === 'matriz' && (
        <div className="space-y-4">
          {maquinasVisiveis.length === 0 ? (
            <div className="p-8 text-center rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Nenhuma máquina encontrada para os filtros selecionados.
              </p>
              <button
                type="button"
                onClick={() => {
                  setFiltroMaquina('');
                  setSomenteGargalos(false);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-amber-600 text-white text-xs font-bold cursor-pointer"
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-3 sticky left-0 z-10 bg-slate-50 dark:bg-slate-800 min-w-[210px] border-r border-slate-200 dark:border-slate-800">
                        Posto / Capacidade Efetiva
                      </th>
                      <th className="py-2.5 px-2.5 text-right min-w-[90px] border-r border-slate-200 dark:border-slate-800">
                        Carga Total
                      </th>
                      {resultado.diasHorizon.map((d) => (
                        <th
                          key={d.dataIso}
                          className={`py-2.5 px-2 text-center min-w-[78px] font-mono tabular-nums ${
                            d.isFimDeSemana ? 'text-slate-400 dark:text-slate-500' : ''
                          }`}
                        >
                          {d.labelDia}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {maquinasVisiveis.map((m) => (
                      <tr
                        key={m.codigoMaquina}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className="py-2.5 px-3 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-slate-900 dark:text-white">
                              {m.codigoMaquina}
                            </span>
                            <span
                              className={`text-[10px] font-bold font-mono tabular-nums ${
                                m.ehGargalo
                                  ? 'text-red-600 dark:text-red-400'
                                  : m.statusOperacional === 'Parada'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {m.ehGargalo ? `GARGALO ${m.picoOcupacaoPercent}%` : m.statusOperacional}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-[195px]">
                            {m.nomeMaquina}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                            {m.capacidadeHorasDia}h × {m.eficiencia}% = {m.horasDisponiveisDia}h/dia
                          </div>
                        </td>

                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-slate-200 dark:border-slate-800">
                          <div className="font-bold text-slate-900 dark:text-slate-100">
                            {m.horasTotaisProgramadas.toFixed(1)}h
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {m.ocupacaoMediaPercent}% méd.
                          </div>
                        </td>

                        {m.dias.map((dia) => {
                          const isOff = dia.horasCapacidade <= 0 && dia.horasAlocadas <= 0;
                          const isSelected =
                            celulaSelecionada?.codigoMaquina === m.codigoMaquina &&
                            celulaSelecionada?.dia.dataIso === dia.dataIso;
                          const toneClass = isOff
                            ? 'bg-slate-50/70 dark:bg-slate-950/50 text-slate-400'
                            : dia.sobrecarga
                            ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                            : dia.ocupacaoPercent >= 85
                            ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                            : dia.horasAlocadas > 0
                            ? 'bg-emerald-50/60 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300'
                            : 'text-slate-400';
                          const barClass = dia.sobrecarga
                            ? 'bg-red-600'
                            : dia.ocupacaoPercent >= 85
                            ? 'bg-amber-500'
                            : 'bg-emerald-500';

                          return (
                            <td
                              key={dia.dataIso}
                              onClick={() => {
                                if (dia.blocos.length > 0) {
                                  setCelulaSelecionada({
                                    codigoMaquina: m.codigoMaquina,
                                    nomeMaquina: m.nomeMaquina,
                                    dia,
                                  });
                                }
                              }}
                              title={
                                dia.blocos.length > 0
                                  ? `${m.codigoMaquina} em ${dia.labelDia}: ${dia.horasAlocadas}h / ${dia.horasCapacidade}h (${dia.ocupacaoPercent}%)`
                                  : isOff
                                  ? 'Sem turno programado'
                                  : `Livre (${dia.horasCapacidade}h disponíveis)`
                              }
                              className={`p-1.5 text-center border-r border-slate-100 dark:border-slate-800/70 align-middle transition-colors ${toneClass} ${
                                dia.blocos.length > 0 ? 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-amber-500' : ''
                              } ${isSelected ? 'ring-2 ring-inset ring-amber-500' : ''}`}
                            >
                              {isOff ? (
                                <span className="text-[10px]">—</span>
                              ) : dia.horasAlocadas > 0 ? (
                                <div className="space-y-1 font-mono tabular-nums">
                                  <div className="text-[11px] font-bold">
                                    {dia.horasAlocadas.toFixed(1)}h
                                  </div>
                                  <div className="w-full h-1 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                                    <div
                                      className={`h-full ${barClass}`}
                                      style={{ width: `${Math.min(100, dia.ocupacaoPercent)}%` }}
                                    />
                                  </div>
                                  <div className="text-[9px] font-semibold">
                                    {dia.ocupacaoPercent}%
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[10px] font-mono tabular-nums text-slate-400">
                                  0h
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Painel de Detalhamento ao Clicar em um Dia/Máquina */}
          {celulaSelecionada && (
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Detalhamento de Carga: {celulaSelecionada.codigoMaquina} —{' '}
                    {celulaSelecionada.nomeMaquina} ({celulaSelecionada.dia.labelDia})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Alocado: {celulaSelecionada.dia.horasAlocadas.toFixed(2)}h / Capacidade efetiva:{' '}
                    {celulaSelecionada.dia.horasCapacidade.toFixed(2)}h (
                    {celulaSelecionada.dia.ocupacaoPercent}%)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCelulaSelecionada(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {celulaSelecionada.dia.blocos.map((b, idx) => (
                  <div
                    key={`${b.opId}-${b.numeroEtapa}-${idx}`}
                    className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => onConsultarOP(b.opId)}
                        className="font-mono font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer shrink-0"
                      >
                        {b.opId}
                      </button>
                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {b.produto}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-400 truncate">
                        Etapa {b.numeroEtapa} ({b.descricaoEtapa})
                      </span>
                    </div>
                    <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
                      {b.atrasada && (
                        <span className="text-[10px] font-bold text-red-600 dark:text-red-400">
                          FORA DO PRAZO
                        </span>
                      )}
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {b.horasAlocadas.toFixed(2)}h
                      </span>
                      {podeReagendar && (() => {
                        const opRef = ordens.find((o) => o.id === b.opId);
                        if (!opRef) return null;
                        const dataBaseRef = opRef.dataInicio || hojeIso;
                        return (
                          <div className="flex items-center gap-1 ml-2">
                            <button
                              type="button"
                              title="Adiantar 1 dia (-1d)"
                              onClick={() => {
                                const d = new Date(dataBaseRef + 'T00:00:00');
                                d.setDate(d.getDate() - 1);
                                void onReagendarOrdem(b.opId, { dataInicio: d.toISOString().slice(0, 10) });
                              }}
                              className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[10px] font-mono font-bold text-slate-700 dark:text-slate-300 cursor-pointer active:scale-95"
                            >
                              -1d
                            </button>
                            <button
                              type="button"
                              title="Reagendar Início para Hoje"
                              onClick={() => {
                                void onReagendarOrdem(b.opId, { dataInicio: hojeIso });
                              }}
                              className="px-1.5 py-0.5 rounded bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 text-[10px] font-bold text-amber-800 dark:text-amber-300 cursor-pointer active:scale-95"
                            >
                              Hoje
                            </button>
                            <button
                              type="button"
                              title="Postergar 1 dia (+1d)"
                              onClick={() => {
                                const d = new Date(dataBaseRef + 'T00:00:00');
                                d.setDate(d.getDate() + 1);
                                void onReagendarOrdem(b.opId, { dataInicio: d.toISOString().slice(0, 10) });
                              }}
                              className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[10px] font-mono font-bold text-slate-700 dark:text-slate-300 cursor-pointer active:scale-95"
                            >
                              +1d
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ABA 2: LINHA DO TEMPO / GANTT DE OPS */}
      {!carregando && abaAtiva === 'gantt' && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          {opsAgrupadasGantt.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhuma Ordem de Produção em aberto no cronograma.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3 sticky left-0 z-10 bg-slate-50 dark:bg-slate-800 min-w-[270px] border-r border-slate-200 dark:border-slate-800">
                      Ordem / Produto / Datas
                    </th>
                    <th className="py-2.5 px-2.5 text-right min-w-[75px] border-r border-slate-200 dark:border-slate-800">
                      Saldo
                    </th>
                    {resultado.diasHorizon.map((d) => (
                      <th
                        key={d.dataIso}
                        className={`py-2.5 px-1 text-center min-w-[56px] font-mono tabular-nums ${
                          d.isFimDeSemana ? 'text-slate-400' : ''
                        }`}
                      >
                        {d.labelDia.split(' ')[1]}
                      </th>
                    ))}
                    {podeReagendar && (
                      <th className="py-2.5 px-3 text-right min-w-[110px]">Reagendar</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {opsAgrupadasGantt.map(({ item: op, isFilha }) => {
                    const startIdxRaw = horizonIndexByIso.get(op.dataInicioPlanejada);
                    const endIdxRaw = horizonIndexByIso.get(op.dataFimPrevista);
                    const firstIso = resultado.diasHorizon[0]?.dataIso || '';
                    const lastIso =
                      resultado.diasHorizon[resultado.diasHorizon.length - 1]?.dataIso || '';
                    const spansHorizon =
                      op.dataFimPrevista >= firstIso && op.dataInicioPlanejada <= lastIso;
                    const barStart =
                      startIdxRaw !== undefined
                        ? startIdxRaw
                        : op.dataInicioPlanejada < firstIso
                        ? 0
                        : resultado.diasHorizon.length;
                    const barEnd =
                      endIdxRaw !== undefined
                        ? endIdxRaw
                        : op.dataFimPrevista > lastIso
                        ? resultado.diasHorizon.length - 1
                        : -1;

                    const isEditando = editandoOpId === op.opId;

                    return (
                      <React.Fragment key={op.opId}>
                        <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td
                            className={`py-2.5 px-3 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 ${
                              isFilha ? 'pl-7' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                {isFilha && <span className="text-slate-400">↳</span>}
                                <button
                                  type="button"
                                  onClick={() => onConsultarOP(op.opId)}
                                  className="font-mono font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer shrink-0"
                                >
                                  {op.opId}
                                </button>
                                <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                                  {PRIORITY_LABEL[op.prioridade]}
                                </span>
                              </div>
                              {op.atrasoDias > 0 && (
                                <span className="text-[10px] font-bold font-mono tabular-nums text-red-600 dark:text-red-400 shrink-0">
                                  +{op.atrasoDias}d atraso
                                </span>
                              )}
                            </div>
                            <div className="text-slate-800 dark:text-slate-200 font-medium truncate max-w-[235px]">
                              {op.produto}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                              {formatShortBr(op.dataInicioPlanejada)} →{' '}
                              {formatShortBr(op.dataFimPrevista)} · Meta:{' '}
                              {formatShortBr(op.previsaoEntrega)} · {op.maquinasEnvolvidas.join(', ')}
                            </div>
                          </td>

                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-slate-200 dark:border-slate-800">
                            <div className="font-bold text-slate-800 dark:text-slate-100">
                              {op.horasRestantes.toFixed(1)}h
                            </div>
                            <div className="text-[10px] text-slate-400">{op.quantidade} pç</div>
                          </td>

                          {resultado.diasHorizon.map((d, dIdx) => {
                            const activeDay =
                              spansHorizon && dIdx >= barStart && dIdx <= barEnd;
                            const dayHasLoad = op.etapasAlocadas.some(
                              (et) => (et.alocacaoPorDia[d.dataIso] || 0) > 0
                            );
                            const barTone =
                              op.atrasoDias > 0
                                ? 'bg-red-600'
                                : op.tipoOp === 'pai_montagem'
                                ? 'bg-amber-600'
                                : op.status === 'producao' || op.status === 'teste'
                                ? 'bg-emerald-600'
                                : 'bg-slate-700 dark:bg-slate-500';

                            return (
                              <td
                                key={d.dataIso}
                                className={`px-0.5 py-2 border-r border-slate-100 dark:border-slate-800/60 ${
                                  d.isFimDeSemana && !incluirFinsDeSemana
                                    ? 'bg-slate-50/70 dark:bg-slate-950/50'
                                    : ''
                                }`}
                              >
                                {activeDay && (
                                  <div
                                    title={`${op.opId}: ${op.dataInicioPlanejada} → ${op.dataFimPrevista} (${op.horasRestantes}h)`}
                                    className={`h-3.5 rounded-xs ${barTone} ${
                                      dayHasLoad ? 'opacity-100' : 'opacity-45'
                                    }`}
                                  />
                                )}
                              </td>
                            );
                          })}

                          {podeReagendar && (
                            <td className="py-2 px-3 text-right">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  title="Adiantar 1 dia (-1d)"
                                  onClick={() => {
                                    const d = new Date(op.dataInicioPlanejada + 'T00:00:00');
                                    d.setDate(d.getDate() - 1);
                                    void onReagendarOrdem(op.opId, { dataInicio: d.toISOString().slice(0, 10) });
                                  }}
                                  className="px-1.5 py-1 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[10px] font-mono font-bold text-slate-700 dark:text-slate-300 cursor-pointer active:scale-95"
                                >
                                  -1d
                                </button>
                                <button
                                  type="button"
                                  title="Reagendar Início para Hoje"
                                  onClick={() => {
                                    void onReagendarOrdem(op.opId, { dataInicio: hojeIso });
                                  }}
                                  className="px-1.5 py-1 rounded bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 text-[10px] font-bold text-amber-800 dark:text-amber-300 cursor-pointer active:scale-95"
                                >
                                  Hoje
                                </button>
                                <button
                                  type="button"
                                  title="Postergar 1 dia (+1d)"
                                  onClick={() => {
                                    const d = new Date(op.dataInicioPlanejada + 'T00:00:00');
                                    d.setDate(d.getDate() + 1);
                                    void onReagendarOrdem(op.opId, { dataInicio: d.toISOString().slice(0, 10) });
                                  }}
                                  className="px-1.5 py-1 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[10px] font-mono font-bold text-slate-700 dark:text-slate-300 cursor-pointer active:scale-95"
                                >
                                  +1d
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    isEditando ? setEditandoOpId(null) : iniciarEdicaoOp(op)
                                  }
                                  title="Ajuste detalhado de início, entrega e prioridade"
                                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>{isEditando ? 'Fechar' : 'Ajustar'}</span>
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>

                        {isEditando && (
                          <tr className="bg-slate-50 dark:bg-slate-800/40">
                            <td
                              colSpan={resultado.diasHorizon.length + (podeReagendar ? 3 : 2)}
                              className="p-3"
                            >
                              <div className="flex flex-wrap items-end gap-3">
                                <div>
                                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                                    Novo Início Planejado
                                  </label>
                                  <input
                                    type="date"
                                    value={formInicio}
                                    onChange={(e) => setFormInicio(e.target.value)}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                                    Previsão de Entrega
                                  </label>
                                  <input
                                    type="date"
                                    value={formEntrega}
                                    onChange={(e) => setFormEntrega(e.target.value)}
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono tabular-nums"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                                    Prioridade APS
                                  </label>
                                  <select
                                    value={formPrioridade}
                                    onChange={(e) =>
                                      setFormPrioridade(e.target.value as PrioridadeOrdem)
                                    }
                                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                                  >
                                    <option value="urgente">Urgente</option>
                                    <option value="alta">Alta</option>
                                    <option value="media">Média</option>
                                    <option value="baixa">Baixa</option>
                                  </select>
                                </div>
                                <button
                                  type="button"
                                  disabled={salvandoAgenda}
                                  onClick={() => void salvarEdicaoOp(op.opId)}
                                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-amber-600 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>{salvandoAgenda ? 'Salvando...' : 'Aplicar Reagendamento'}</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ABA 3: FILA SEQUENCIAL POR MÁQUINA */}
      {!carregando && abaAtiva === 'fila' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {maquinasVisiveis.map((m) => (
            <div
              key={m.codigoMaquina}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col"
            >
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    <span className="font-mono">{m.codigoMaquina}</span> · {m.nomeMaquina}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Disp. efetiva: {m.horasDisponiveisDia}h/dia · Carga horizonte:{' '}
                    {m.horasTotaisProgramadas.toFixed(1)}h ({m.ocupacaoMediaPercent}%)
                  </div>
                </div>
                {m.ehGargalo && (
                  <span className="text-[10px] font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
                    PICO {m.picoOcupacaoPercent}%
                  </span>
                )}
              </div>

              {m.filaEtapas.length === 0 ? (
                <div className="p-5 text-xs text-slate-400 text-center">
                  Nenhuma etapa pendente alocada nesta máquina.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {m.filaEtapas.map((et, i) => (
                    <div
                      key={`${et.opId}-${et.numeroEtapa}-${i}`}
                      className="p-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onConsultarOP(et.opId)}
                            className="font-mono font-bold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                          >
                            {et.opId}
                          </button>
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {et.produto}
                          </span>
                          {et.bloqueadaPorFilhas && (
                            <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                              Aguarda OPs Filhas
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Etapa {et.numeroEtapa}: {et.descricaoEtapa}
                        </div>
                      </div>

                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {et.horasNecessarias.toFixed(2)}h ({et.saldoPecas} pç)
                        </div>
                        <div
                          className={`text-[10px] ${
                            et.atrasoEntregaDias > 0
                              ? 'text-red-600 dark:text-red-400 font-bold'
                              : 'text-slate-400'
                          }`}
                        >
                          {formatShortBr(et.dataInicioPrevista)} → {formatShortBr(et.dataFimPrevista)}
                          {et.atrasoEntregaDias > 0 ? ` (+${et.atrasoEntregaDias}d)` : ''}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
