import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Maximize2,
  Minimize2,
  Play,
  Search,
  User,
  Wrench,
  X,
  PauseCircle,
  RotateCcw,
  QrCode,
} from 'lucide-react';
import {
  ApontamentoMES,
  CentroTrabalho,
  OrdemProducao,
  ParadaMaquina,
  ParametrosSistema,
} from '../types';
import {
  avaliarStatusAndonCentros,
  calcularCapacidadePecasDia,
  cicloProximaEtapaDaMaquina,
  formatarDuracaoHMS,
  parseScanCode,
} from '../domain';
import { useBarcodeHidScanner } from '../hooks';
import { BarcodeScannerModal } from './modals/BarcodeScannerModal';
import { RetomarParadaModal } from './modals/RetomarParadaModal';

type FiltroStatusAndon = 'todas' | 'produzindo' | 'disponivel' | 'manutencao' | 'parada';

interface Props {
  centros: CentroTrabalho[];
  apontamentos: ApontamentoMES[];
  paradas: ParadaMaquina[];
  ordens: OrdemProducao[];
  parametrosSistema?: ParametrosSistema;
  onIrParaTerminal: () => void;
  onRegistrarParada: (
    codigoMaquina: string,
    motivo: ParadaMaquina['motivo'],
    observacoes?: string
  ) => void;
  onRetomarParada: (
    idParada: number,
    comentarioRetomada?: string
  ) => Promise<boolean | void> | void;
  onAlternarStatusMaquina: (
    idCentro: number,
    novoStatus: 'Ativa' | 'Parada' | 'Manutenção'
  ) => void;
}

export const PainelAndonView: React.FC<Props> = ({
  centros,
  apontamentos,
  paradas,
  ordens,
  parametrosSistema,
  onIrParaTerminal,
  onRegistrarParada,
  onRetomarParada,
  onAlternarStatusMaquina,
}) => {
  const [filtroStatus, setFiltroStatus] = useState<FiltroStatusAndon>('todas');
  const [busca, setBusca] = useState('');
  const [modoTV, setModoTV] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanAcaoMaquina, setScanAcaoMaquina] = useState<{
    codigo: string;
    mensagem: string;
  } | null>(null);

  // Modal rápido de acionamento de parada Andon
  const [maquinaParaParar, setMaquinaParaParar] = useState<CentroTrabalho | null>(null);
  const [motivoParada, setMotivoParada] = useState<ParadaMaquina['motivo']>(
    'Setup / Troca de Dispositivo'
  );
  const [obsParada, setObsParada] = useState('');
  const [paradaParaRetomar, setParadaParaRetomar] = useState<ParadaMaquina | null>(null);

  // Relógio ao vivo (1s) para cronômetros e hora atual
  const [agoraMs, setAgoraMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setAgoraMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const formatarDuracao = (inicioIso: string) => formatarDuracaoHMS(inicioIso, agoraMs);

  // Enriquecer cada máquina com seu estado real no chão de fábrica via camada de domínio
  const maquinasEnriquecidas = avaliarStatusAndonCentros({
    centros,
    apontamentos,
    paradas,
    ordens,
    agoraMs,
  });

  // Contadores gerais
  const totalMaquinas = maquinasEnriquecidas.length;
  const qtdProduzindo = maquinasEnriquecidas.filter((m) => m.estado === 'produzindo').length;
  const qtdDisponiveis = maquinasEnriquecidas.filter((m) => m.estado === 'disponivel').length;
  const qtdManutencao = maquinasEnriquecidas.filter((m) => m.estado === 'manutencao').length;
  const qtdParadas = maquinasEnriquecidas.filter((m) => m.estado === 'parada').length;

  // Aplicar filtro e busca
  const maquinasFiltradas = maquinasEnriquecidas.filter((item) => {
    if (filtroStatus !== 'todas' && item.estado !== filtroStatus) return false;
    if (busca.trim()) {
      const termo = busca.toLowerCase();
      const matchCod = item.centro.codigo.toLowerCase().includes(termo);
      const matchNome = item.centro.nome.toLowerCase().includes(termo);
      const matchOp = item.apontamentoAtivo?.numOp.toLowerCase().includes(termo);
      const matchOperador =
        item.apontamentoAtivo?.operadorNome.toLowerCase().includes(termo) ||
        item.centro.operador.toLowerCase().includes(termo);
      return matchCod || matchNome || matchOp || matchOperador;
    }
    return true;
  });

  const handleConfirmarParada = (e: React.FormEvent) => {
    e.preventDefault();
    if (!maquinaParaParar) return;
    onRegistrarParada(maquinaParaParar.codigo, motivoParada, obsParada.trim() || undefined);
    setMaquinaParaParar(null);
    setObsParada('');
  };

  const handleCodigoBipado = (raw: string) => {
    const parsed = parseScanCode(raw, { ordens, centros, operadores: [] });
    if (parsed.kind === 'parada_maquina') {
      const centro = centros.find((c) => c.codigo === parsed.codigoMaquina);
      if (!centro) {
        setScanAcaoMaquina({
          codigo: parsed.codigoMaquina,
          mensagem: `Máquina "${parsed.codigoMaquina}" não encontrada.`,
        });
        return;
      }
      setFiltroStatus('todas');
      setBusca(centro.codigo);
      const paradaExistente = paradas.find(
        (p) => p.codigoMaquina === centro.codigo && p.status === 'Ativa'
      );
      if (paradaExistente) {
        setScanAcaoMaquina({
          codigo: centro.codigo,
          mensagem: `Máquina ${centro.codigo} já está com parada ativa (${paradaExistente.motivo}).`,
        });
      } else {
        setMaquinaParaParar(centro);
        setMotivoParada('Setup / Troca de Dispositivo');
        setObsParada('');
        setScanAcaoMaquina(null);
      }
      return;
    }

    if (parsed.kind === 'maquina') {
      const centro = centros.find((c) => c.codigo === parsed.codigoMaquina);
      if (centro) {
        setFiltroStatus('todas');
        setBusca(centro.codigo);
        setScanAcaoMaquina({
          codigo: centro.codigo,
          mensagem: `Posto ${centro.codigo} (${centro.nome}) selecionado via leitor QR/USB.`,
        });
      }
      return;
    }

    if (parsed.kind === 'op' || parsed.kind === 'etapa') {
      setFiltroStatus('todas');
      setBusca(parsed.opId);
      setScanAcaoMaquina({
        codigo: parsed.opId,
        mensagem: `Painel filtrado pela ordem ${parsed.opId}.`,
      });
      return;
    }

    setScanAcaoMaquina({
      codigo: raw,
      mensagem: `Código "${raw}" não reconhecido para máquina ou OP.`,
    });
  };

  useBarcodeHidScanner({
    enabled: !maquinaParaParar && !scannerOpen && !paradaParaRetomar,
    onScan: handleCodigoBipado,
  });

  const horaAtualStr = new Date(agoraMs).toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <div
      className={
        modoTV
          ? 'fixed inset-0 z-50 bg-slate-950 text-slate-100 p-4 sm:p-6 overflow-y-auto space-y-5'
          : 'space-y-5'
      }
    >
      {/* Cabeçalho do Painel Andon */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1
            className={`text-2xl font-bold flex items-center gap-2.5 ${
              modoTV ? 'text-white' : 'text-slate-800 dark:text-slate-100'
            }`}
          >
            <Activity className="w-6 h-6 text-amber-500 shrink-0" />
            <span>Painel Andon — Status das Máquinas</span>
          </h1>
          <p
            className={`text-xs mt-1 ${
              modoTV ? 'text-slate-400' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            Monitoramento em tempo real dos postos de trabalho, OPs em execução, operadores e paradas de fábrica
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div
            className={`px-3 py-1.5 rounded-lg border text-xs font-mono tabular-nums flex items-center gap-2 ${
              modoTV
                ? 'bg-slate-900 border-slate-800 text-slate-200'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-amber-500" />
            <span>{horaAtualStr}</span>
          </div>

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              modoTV
                ? 'bg-slate-900 border-slate-700 text-amber-300 hover:bg-slate-800'
                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title="Ler QR Code ou Código de Barras de Máquina / OP"
          >
            <QrCode className="w-3.5 h-3.5 text-amber-500" />
            <span>Ler QR</span>
          </button>

          <button
            type="button"
            onClick={onIrParaTerminal}
            className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-amber-600 dark:hover:bg-amber-500 text-white text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Terminal Operador</span>
          </button>

          <button
            type="button"
            onClick={() => setModoTV(!modoTV)}
            className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              modoTV
                ? 'bg-amber-600 border-amber-500 text-white hover:bg-amber-500'
                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {modoTV ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{modoTV ? 'Sair do Modo TV' : 'Modo TV'}</span>
          </button>
        </div>
      </div>

      {scanAcaoMaquina && (() => {
        const maqInfo = maquinasEnriquecidas.find(
          (m) => m.centro.codigo === scanAcaoMaquina.codigo
        );
        return (
          <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-semibold">
              <QrCode className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{scanAcaoMaquina.mensagem}</span>
            </div>
            <div className="flex items-center gap-2">
              {maqInfo?.paradaAtiva && (
                <button
                  type="button"
                  onClick={() => {
                    setParadaParaRetomar(maqInfo.paradaAtiva!);
                    setScanAcaoMaquina(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                >
                  Retomar {maqInfo.centro.codigo}
                </button>
              )}
              {maqInfo && !maqInfo.paradaAtiva && (
                <button
                  type="button"
                  onClick={() => {
                    setMaquinaParaParar(maqInfo.centro);
                    setScanAcaoMaquina(null);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold cursor-pointer"
                >
                  Parar {maqInfo.centro.codigo}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setScanAcaoMaquina(null);
                  setBusca('');
                }}
                className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 font-semibold cursor-pointer"
              >
                Limpar
              </button>
            </div>
          </div>
        );
      })()}

      {/* Resumo Numérico do Parque Fabril */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div
          className={`p-4 rounded-xl border ${
            modoTV
              ? 'bg-slate-900 border-slate-800'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <span className="text-xs font-medium text-slate-400 block">Em Produção</span>
          <div className="mt-1 flex items-baseline justify-between">
            <strong className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {qtdProduzindo}
            </strong>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              de {totalMaquinas} máquinas
            </span>
          </div>
        </div>

        <div
          className={`p-4 rounded-xl border ${
            modoTV
              ? 'bg-slate-900 border-slate-800'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <span className="text-xs font-medium text-slate-400 block">Disponíveis</span>
          <div className="mt-1 flex items-baseline justify-between">
            <strong
              className={`text-2xl font-extrabold font-mono tabular-nums ${
                modoTV ? 'text-slate-100' : 'text-slate-800 dark:text-slate-100'
              }`}
            >
              {qtdDisponiveis}
            </strong>
            <span className="text-xs text-slate-400">prontas p/ uso</span>
          </div>
        </div>

        <div
          className={`p-4 rounded-xl border ${
            modoTV
              ? 'bg-slate-900 border-slate-800'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <span className="text-xs font-medium text-slate-400 block">Em Manutenção</span>
          <div className="mt-1 flex items-baseline justify-between">
            <strong className="text-2xl font-extrabold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {qtdManutencao}
            </strong>
            <span className="text-xs text-slate-400">preventiva / setup</span>
          </div>
        </div>

        <div
          className={`p-4 rounded-xl border ${
            qtdParadas > 0
              ? 'border-red-400 dark:border-red-800 bg-red-50/40 dark:bg-red-950/30'
              : modoTV
              ? 'bg-slate-900 border-slate-800'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <span
            className={`text-xs font-medium block ${
              qtdParadas > 0 ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-slate-400'
            }`}
          >
            Paradas Ativas (Andon)
          </span>
          <div className="mt-1 flex items-baseline justify-between">
            <strong
              className={`text-2xl font-extrabold font-mono tabular-nums ${
                qtdParadas > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-500'
              }`}
            >
              {qtdParadas}
            </strong>
            <span className="text-xs text-slate-400">
              {qtdParadas > 0 ? 'requer atenção' : 'sem paradas'}
            </span>
          </div>
        </div>
      </div>

      {/* Barra de Filtros e Busca */}
      <div
        className={`flex flex-col md:flex-row md:items-center justify-between gap-3 p-3 rounded-xl border ${
          modoTV
            ? 'bg-slate-900 border-slate-800'
            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
        }`}
      >
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/90 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'todas', label: `Todas (${totalMaquinas})` },
              { id: 'produzindo', label: `Produzindo (${qtdProduzindo})` },
              { id: 'disponivel', label: `Disponíveis (${qtdDisponiveis})` },
              { id: 'manutencao', label: `Manutenção (${qtdManutencao})` },
              { id: 'parada', label: `Paradas (${qtdParadas})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFiltroStatus(tab.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filtroStatus === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar máquina, código, OP ou operador..."
            className={`w-full pl-9 pr-3 py-1.5 rounded-lg border text-xs outline-none focus:ring-2 focus:ring-amber-500 ${
              modoTV
                ? 'bg-slate-800 border-slate-700 text-slate-100 placeholder-slate-400'
                : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100'
            }`}
          />
        </div>
      </div>

      {/* Grade de Cards de Status por Máquina */}
      {maquinasFiltradas.length === 0 ? (
        <div
          className={`p-10 text-center rounded-xl border ${
            modoTV
              ? 'bg-slate-900 border-slate-800 text-slate-400'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500'
          }`}
        >
          <p className="text-sm font-medium">Nenhuma máquina encontrada para os filtros selecionados.</p>
          <button
            type="button"
            onClick={() => {
              setFiltroStatus('todas');
              setBusca('');
            }}
            className="mt-3 px-4 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold cursor-pointer"
          >
            Limpar Filtros
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          <AnimatePresence mode="popLayout">
            {maquinasFiltradas.map(
              ({ centro, estado, paradaAtiva, apontamentoAtivo, opAtiva, boasHoje, refugoHoje }) => {
                const isParada = estado === 'parada';
                const isManutencao = estado === 'manutencao';
                const isProduzindo = estado === 'produzindo';

                const cardBorder = isParada
                  ? 'border-red-400 dark:border-red-700 bg-red-50/40 dark:bg-red-950/25'
                  : isProduzindo
                  ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50/30 dark:bg-emerald-950/20'
                  : isManutencao
                  ? 'border-amber-400 dark:border-amber-700 bg-amber-50/30 dark:bg-amber-950/20'
                  : modoTV
                  ? 'border-slate-800 bg-slate-900'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900';

                return (
                  <motion.div
                    key={centro.id}
                    layout
                    initial={{ opacity: 0, scale: 0.97 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.96 }}
                    transition={{ duration: 0.18 }}
                    className={`rounded-xl border p-5 flex flex-col justify-between gap-4 ${cardBorder}`}
                  >
                    {/* Topo do Card: Código + Nome + Estado explícito com ícone e texto */}
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200/70 dark:border-slate-800">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                            <span className="font-bold text-slate-600 dark:text-slate-300">
                              {centro.codigo}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{centro.capacidadeHorasDia ?? 8}h/dia</span>
                            <span aria-hidden="true">·</span>
                            <span>OEE {centro.eficiencia}%</span>
                          </div>
                          <h3
                            className={`text-base font-bold mt-0.5 truncate ${
                              modoTV ? 'text-white' : 'text-slate-900 dark:text-slate-100'
                            }`}
                            title={centro.nome}
                          >
                            {centro.nome}
                          </h3>
                        </div>

                        <div
                          className={`flex items-center gap-1.5 text-xs font-bold shrink-0 whitespace-nowrap ${
                            isParada
                              ? 'text-red-600 dark:text-red-400'
                              : isProduzindo
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : isManutencao
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {isParada && <AlertTriangle className="w-4 h-4 shrink-0" />}
                          {isProduzindo && <RotateCcw className="w-4 h-4 shrink-0 animate-spin" />}
                          {isManutencao && <Wrench className="w-4 h-4 shrink-0" />}
                          {estado === 'disponivel' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                          <span>
                            {isParada
                              ? 'PARADA'
                              : isProduzindo
                              ? 'PRODUZINDO'
                              : isManutencao
                              ? 'MANUTENÇÃO'
                              : 'DISPONÍVEL'}
                          </span>
                        </div>
                      </div>

                      {/* Corpo Dinâmico Conforme Estado Real */}
                      {isParada && (
                        <div className="space-y-2 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-red-700 dark:text-red-300 font-semibold">
                              {paradaAtiva ? paradaAtiva.motivo : 'Parada operacional acionada'}
                            </span>
                            {paradaAtiva && (
                              <span className="font-mono font-bold tabular-nums text-red-700 dark:text-red-300">
                                {formatarDuracao(paradaAtiva.dataHoraInicio)}
                              </span>
                            )}
                          </div>
                          {paradaAtiva && (
                            <p className="text-slate-500 dark:text-slate-400">
                              Acionada por {paradaAtiva.operadorNome} às{' '}
                              {new Date(paradaAtiva.dataHoraInicio).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                              {paradaAtiva.observacoes ? ` — "${paradaAtiva.observacoes}"` : ''}
                            </p>
                          )}
                        </div>
                      )}

                      {isProduzindo && apontamentoAtivo && (
                        <div className="space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                              {apontamentoAtivo.numOp} · Etapa {apontamentoAtivo.numeroEtapa}
                            </span>
                            <span className="font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-300 flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              {formatarDuracao(apontamentoAtivo.dataHoraInicio)}
                            </span>
                          </div>
                          <p
                            className={`font-medium truncate ${
                              modoTV ? 'text-slate-200' : 'text-slate-700 dark:text-slate-200'
                            }`}
                            title={`${opAtiva?.produto || ''} — ${apontamentoAtivo.descricaoEtapa}`}
                          >
                            {opAtiva?.produto ? `${opAtiva.produto} — ` : ''}
                            {apontamentoAtivo.descricaoEtapa}
                          </p>
                          <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                            <User className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Operador: <strong className="text-slate-700 dark:text-slate-200">{apontamentoAtivo.operadorNome}</strong> (#{apontamentoAtivo.operadorMatricula})
                            </span>
                          </div>
                        </div>
                      )}

                      {isManutencao && (
                        <div className="space-y-1.5 text-xs text-amber-800 dark:text-amber-300">
                          <p className="font-medium">
                            Posto em manutenção preventiva ou ajuste técnico de dispositivo.
                          </p>
                          <p className="text-slate-500 dark:text-slate-400">
                            Responsável padrão: {centro.operador}
                          </p>
                        </div>
                      )}

                      {estado === 'disponivel' && (
                        <div className="space-y-1.5 text-xs">
                          <p className="text-slate-500 dark:text-slate-400">
                            Máquina livre aguardando apontamento de OP no terminal.
                          </p>
                          <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                            <User className="w-3.5 h-3.5 shrink-0" />
                            <span>Operador padrão: {centro.operador}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Rodapé: Produção do Dia + Ações Operacionais */}
                    <div className="pt-3 border-t border-slate-200/70 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>
                          Hoje:{' '}
                          <strong className="text-emerald-600 dark:text-emerald-400">
                            {boasHoje} boas
                          </strong>
                          {' · '}
                          <strong className={refugoHoje > 0 ? 'text-red-500' : 'text-slate-400'}>
                            {refugoHoje} refugo
                          </strong>
                        </span>
                        <span>
                          {(() => {
                            const etapaAtiva =
                              apontamentoAtivo && opAtiva?.etapas
                                ? opAtiva.etapas.find(
                                    (e) => e.numeroEtapa === apontamentoAtivo.numeroEtapa
                                  )
                                : undefined;
                            // Mesma conta de Postos & Máquinas: horas/dia × eficiência ÷ ciclo.
                            // Livre: usa a próxima etapa que espera nesta máquina.
                            const cicloMeta = etapaAtiva
                              ? etapaAtiva.tempoCicloMinutos
                              : cicloProximaEtapaDaMaquina(centro.codigo, ordens);
                            const metaDia = cicloMeta
                              ? calcularCapacidadePecasDia(
                                  centro.capacidadeHorasDia ?? 8,
                                  centro.eficiencia,
                                  cicloMeta
                                )
                              : centro.capacidade;
                            return metaDia > 0
                              ? `Meta (${metaDia} pç): ${Math.min(100, Math.round((boasHoje / metaDia) * 100))}%`
                              : `${centro.capacidadeHorasDia ?? 8}h/dia`;
                          })()}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        {isParada ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (paradaAtiva) {
                                setParadaParaRetomar(paradaAtiva);
                              } else {
                                onAlternarStatusMaquina(centro.id, 'Ativa');
                              }
                            }}
                            className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <Wrench className="w-3.5 h-3.5" />
                            <span>Retomar Máquina</span>
                          </button>
                        ) : isManutencao ? (
                          <button
                            type="button"
                            onClick={() => onAlternarStatusMaquina(centro.id, 'Ativa')}
                            className="flex-1 py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Liberar Máquina</span>
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={onIrParaTerminal}
                              className="flex-1 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5" />
                              <span>{isProduzindo ? 'Ver Apontamento' : 'Apontar OP'}</span>
                            </button>

                            {!isProduzindo && (
                              <button
                                type="button"
                                onClick={() => onAlternarStatusMaquina(centro.id, 'Manutenção')}
                                title="Colocar em manutenção"
                                className="py-2 px-3 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                              >
                                Manutenção
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                setMaquinaParaParar(centro);
                                setMotivoParada('Setup / Troca de Dispositivo');
                                setObsParada('');
                              }}
                              title="Acionar parada Andon"
                              className="py-2 px-3 rounded-lg border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-semibold transition-colors flex items-center gap-1 whitespace-nowrap cursor-pointer"
                            >
                              <PauseCircle className="w-3.5 h-3.5" />
                              <span>Parar</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </motion.div>
                );
              }
            )}
          </AnimatePresence>
        </div>
      )}

      {/* Modal Rápido para Acionar Parada Andon */}
      <AnimatePresence>
        {maquinaParaParar && (
          <motion.div
            key="andon-stop-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
            onClick={(e) => {
              if (e.target === e.currentTarget) setMaquinaParaParar(null);
            }}
          >
            <motion.div
              key="andon-stop-box"
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 8 }}
              transition={{ duration: 0.18 }}
              className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-5 text-slate-800 dark:text-slate-100"
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 mb-4">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-5 h-5 text-red-500" />
                  <h3 className="text-base font-bold">
                    Acionar Parada — {maquinaParaParar.codigo}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setMaquinaParaParar(null)}
                  className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleConfirmarParada} className="space-y-4">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Máquina: <strong className="text-slate-800 dark:text-slate-200">{maquinaParaParar.nome}</strong>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                    Motivo da Parada *
                  </label>
                  <select
                    value={motivoParada}
                    onChange={(e) => setMotivoParada(e.target.value as ParadaMaquina['motivo'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-medium"
                  >
                    <option value="Setup / Troca de Dispositivo">Setup / Troca de Dispositivo</option>
                    <option value="Falta de Matéria-Prima">Falta de Matéria-Prima</option>
                    <option value="Quebra de Ferramenta / Componente">Quebra de Ferramenta / Componente</option>
                    <option value="Manutenção Preventiva">Manutenção Preventiva</option>
                    <option value="Aguardando Inspeção de Qualidade">Aguardando Inspeção de Qualidade</option>
                    <option value="Outro">Outro</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1 text-slate-700 dark:text-slate-300">
                    Observações (opcional)
                  </label>
                  <input
                    type="text"
                    value={obsParada}
                    onChange={(e) => setObsParada(e.target.value)}
                    placeholder="Ex: Aguardando ajuste de ferramenta..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setMaquinaParaParar(null)}
                    className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Confirmar Parada
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <BarcodeScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        titulo="Leitor Andon — Máquina ou OP"
        subtitulo="Bipe o QR Code do posto de trabalho, parada Andon ou Ordem de Produção"
        onDetected={handleCodigoBipado}
      />

      <RetomarParadaModal
        parada={paradaParaRetomar}
        minMinutosComentario={parametrosSistema?.comentarioParadaMin ?? 15}
        onClose={() => setParadaParaRetomar(null)}
        onConfirmar={onRetomarParada}
      />
    </div>
  );
};
