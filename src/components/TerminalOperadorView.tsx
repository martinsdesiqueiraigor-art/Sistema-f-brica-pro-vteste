import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Play,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Wrench,
  User,
  RotateCcw,
  ShieldAlert,
  Flame,
  Check,
  X,
  History,
  Timer,
  Info,
  Calendar,
  Layers,
  Lock,
  ShieldCheck,
  AlertCircle,
  BookOpen,
  Sparkles,
  QrCode,
  ScanLine,
  Maximize2,
  Minimize2,
  FileText,
} from 'lucide-react';
import {
  OrdemProducao,
  CentroTrabalho,
  ApontamentoMES,
  ParadaMaquina,
  OperadorMES,
  EtapaExecucaoOP,
  DesenhoAnexo,
  ParametrosSistema,
  Produto,
} from '../types';
import {
  apontamentosConcluidosHoje,
  formatarDesenho,
  formatarDuracaoHMS,
  revisaoDesatualizada,
  getEtapaBloqueioStatus as calcularBloqueioEtapa,
  getLimiteMaximoApontamento as calcularLimiteApontamento,
  parseScanCode,
} from '../domain';
import { useBarcodeHidScanner } from '../hooks';
import { BarcodeScannerModal } from './modals/BarcodeScannerModal';
import { DesenhoViewerModal } from './modals/DesenhoViewerModal';
import { RetomarParadaModal } from './modals/RetomarParadaModal';

const MOTIVOS_REFUGO_PADRAO = [
  'Dimensão fora da tolerância',
  'Acabamento superficial / Rugosidade',
  'Rebarba / Trinca no material',
  'Porosidade / Defeito da matéria-prima',
  'Desgaste ou quebra de ferramenta',
  'Ajuste incorreto de máquina / Setup',
];

interface Props {
  ordens: OrdemProducao[];
  centros: CentroTrabalho[];
  operadores: OperadorMES[];
  apontamentos: ApontamentoMES[];
  paradas: ParadaMaquina[];
  desenhos?: DesenhoAnexo[];
  produtos?: Produto[];
  parametrosSistema?: ParametrosSistema;
  operadorAtivo: OperadorMES;
  onMudarOperador: (op: OperadorMES) => void;
  onIniciarProducao: (numOp: string, numeroEtapa: number, codigoMaquina: string) => Promise<boolean> | void;
  onFecharApontamento: (id: number, qtdBoas: number, refugo: number, motivoRefugo?: string) => Promise<boolean> | void;
  onRegistrarParada: (codigoMaquina: string, motivo: ParadaMaquina['motivo'], observacoes?: string) => Promise<boolean> | void;
  onRetomarParada: (id: number, comentarioRetomada?: string) => Promise<boolean> | void;
  isSubmitting?: boolean;
}

export const TerminalOperadorView: React.FC<Props> = ({
  ordens,
  centros,
  operadores,
  apontamentos,
  paradas,
  desenhos = [],
  produtos = [],
  parametrosSistema,
  operadorAtivo,
  onMudarOperador,
  onIniciarProducao,
  onFecharApontamento,
  onRegistrarParada,
  onRetomarParada,
  isSubmitting = false,
}) => {
  // Estado do formulário de início
  const [opSelecionada, setOpSelecionada] = useState<string>('');
  const [etapaSelecionada, setEtapaSelecionada] = useState<number | ''>('');
  const [maquinaSelecionada, setMaquinaSelecionada] = useState<string>('');

  // Guia de regras expansível
  const [mostrarRegras, setMostrarRegras] = useState(false);

  // Fase 3: Modo Kiosk & Leitor QR/Barras (Câmera + USB HID)
  const [modoKiosk, setModoKiosk] = useState(false);
  const [abaTerminal, setAbaTerminal] = useState<'producao' | 'desenho' | 'ordens' | 'paradas' | 'historico'>('producao');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerInputText, setScannerInputText] = useState('');
  const scannerInputRef = React.useRef<HTMLInputElement>(null);
  const [scanFeedback, setScanFeedback] = useState<{
    mensagem: string;
    tipo: 'success' | 'warning' | 'error';
  } | null>(null);
  const [desenhoParaVisualizar, setDesenhoParaVisualizar] = useState<{
    desenho: DesenhoAnexo;
    produtoNome?: string;
    numeroDesenho?: string;
  } | null>(null);
  const [paradaParaRetomar, setParadaParaRetomar] = useState<ParadaMaquina | null>(null);

  // Estado do modal/card de fechamento de apontamento
  const [apontamentoParaFechar, setApontamentoParaFechar] = useState<ApontamentoMES | null>(null);
  const [qtdBoasInput, setQtdBoasInput] = useState<number>(0);
  const [refugoInput, setRefugoInput] = useState<number>(0);
  const [motivoRefugoInput, setMotivoRefugoInput] = useState<string>('');

  // Auto-foco inteligente no leitor de código de barras para chão de fábrica
  useEffect(() => {
    if (!apontamentoParaFechar && !scannerOpen && !paradaParaRetomar && !desenhoParaVisualizar) {
      const timer = setTimeout(() => {
        // Apenas foca se o foco não estiver em outro campo interativo de formulário
        const activeTag = document.activeElement?.tagName?.toLowerCase();
        if (activeTag !== 'input' && activeTag !== 'select' && activeTag !== 'textarea') {
          scannerInputRef.current?.focus();
        }
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [modoKiosk, apontamentoParaFechar, scannerOpen, paradaParaRetomar, desenhoParaVisualizar]);

  // Feedback visual animado para etapa/apontamento recém-concluído
  const [etapaRecemConcluida, setEtapaRecemConcluida] = useState<{
    apontamentoId: number;
    numOp: string;
    numeroEtapa: number;
    descricaoEtapa: string;
    qtdBoas: number;
    refugo: number;
    concluiuEtapa: boolean;
    timestamp: number;
  } | null>(null);

  useEffect(() => {
    if (!etapaRecemConcluida) return;
    const timer = setTimeout(() => {
      setEtapaRecemConcluida(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [etapaRecemConcluida]);

  useEffect(() => {
    if (!scanFeedback) return;
    const t = setTimeout(() => setScanFeedback(null), 5000);
    return () => clearTimeout(t);
  }, [scanFeedback]);

  // Estado do formulário de parada de máquina
  const [paradaMaquinaCodigo, setParadaMaquinaCodigo] = useState<string>('');
  const [paradaMotivo, setParadaMotivo] = useState<ParadaMaquina['motivo']>('Setup / Troca de Dispositivo');
  const [paradaObs, setParadaObs] = useState<string>('');

  // Erros de formulário inline (sem window.alert)
  const [erroInicio, setErroInicio] = useState<string | null>(null);
  const [erroFechamento, setErroFechamento] = useState<string | null>(null);
  const [erroParada, setErroParada] = useState<string | null>(null);

  // Timer para atualizar o tempo decorrido ao vivo
  const [, setTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(interval);
  }, []);

  // Filtrar OPs ativas que possuem etapas com saldo residual > 0
  const opsDisponiveis = ordens.filter(
    (o) => o.status !== 'concluido' && (o.etapas?.some((e) => e.saldoResidual > 0) ?? true)
  );

  // Etapas disponíveis para a OP selecionada
  const ordemAtual = ordens.find((o) => o.id === opSelecionada);
  const etapasDisponiveis = ordemAtual?.etapas?.filter((e) => e.saldoResidual > 0) || [];

  // Definir máquina padrão ao selecionar a etapa
  useEffect(() => {
    if (etapaSelecionada !== '' && ordemAtual?.etapas) {
      const etapaObj = ordemAtual.etapas.find((e) => e.numeroEtapa === etapaSelecionada);
      if (etapaObj?.codigoMaquinaPadrao) {
        setMaquinaSelecionada(etapaObj.codigoMaquinaPadrao);
      }
    }
  }, [etapaSelecionada, ordemAtual]);

  // Atividades ativas do operador atual
  const atividadesAtivas = apontamentos.filter(
    (a) => a.operadorMatricula === operadorAtivo.matricula && a.status === 'Ativo'
  );

  // Paradas ativas de máquinas
  const paradasAtivas = paradas.filter((p) => p.status === 'Ativa');

  // Histórico do turno atual (apontamentos fechados do operador hoje)
  const encontrarDesenhoDaOp = (op?: OrdemProducao): DesenhoAnexo | undefined => {
    if (!op) return undefined;
    return (
      desenhos.find((d) => d.opId === op.id) ||
      (op.produtoId ? desenhos.find((d) => d.produtoId === op.produtoId) : undefined)
    );
  };
  const desenhoOrdemAtual = encontrarDesenhoDaOp(ordemAtual);
  const revisaoAntiga = ordemAtual ? revisaoDesatualizada(ordemAtual, produtos) : null;
  const desenhosDaOrdemAtual = ordemAtual
    ? desenhos.filter(
        (d) => d.opId === ordemAtual.id || (!d.opId && ordemAtual.produtoId !== undefined && d.produtoId === ordemAtual.produtoId)
      )
    : [];

  const historicoHoje = apontamentosConcluidosHoje(apontamentos, operadorAtivo.matricula);
  const historicoHojeValidos = historicoHoje.filter(
    (a) => a.validacaoStatus !== 'Rejeitado'
  );

  const totalProduzidoHoje = historicoHojeValidos.reduce((acc, a) => acc + (a.qtdBoas || 0), 0);
  const totalRefugoHoje = historicoHojeValidos.reduce((acc, a) => acc + (a.refugo || 0), 0);

  // Formatação de duração em HH:MM:SS
  const formatarDuracao = (inicioIso: string) => formatarDuracaoHMS(inicioIso);

  const getEtapaBloqueioStatus = (op: OrdemProducao, et: EtapaExecucaoOP) =>
    calcularBloqueioEtapa(op, et, apontamentos, ordens);

  const getLimiteMaximoParaApontamento = (ap: ApontamentoMES) =>
    calcularLimiteApontamento(ap, ordens, apontamentos);

  const handleIniciar = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroInicio(null);
    if (!opSelecionada || etapaSelecionada === '' || !maquinaSelecionada) {
      setErroInicio('Selecione a OP, a etapa do roteiro e a máquina.');
      return;
    }

    // Validação preventiva no cliente: Etapa bloqueada
    if (ordemAtual) {
      const etapaObj = ordemAtual.etapas?.find((et) => et.numeroEtapa === Number(etapaSelecionada));
      if (etapaObj) {
        const statusBloqueio = getEtapaBloqueioStatus(ordemAtual, etapaObj);
        if (statusBloqueio.bloqueada) {
          setErroInicio(`Etapa Bloqueada: ${statusBloqueio.motivo}.`);
          return;
        }
      }
    }

    const ok = await onIniciarProducao(opSelecionada, Number(etapaSelecionada), maquinaSelecionada);
    if (ok !== false) {
      setEtapaSelecionada('');
    }
  };

  const abrirModalFechar = (ap: ApontamentoMES) => {
    setErroFechamento(null);
    setApontamentoParaFechar(ap);
    const limite = getLimiteMaximoParaApontamento(ap);
    const op = ordens.find((o) => o.id === ap.numOp);
    const etapa = op?.etapas?.find((e) => e.numeroEtapa === ap.numeroEtapa);
    const saldoSugerido = Math.min(etapa?.saldoResidual ?? 1, limite.maximo > 0 ? limite.maximo : 1);
    setQtdBoasInput(saldoSugerido > 0 ? saldoSugerido : 1);
    setRefugoInput(0);
    setMotivoRefugoInput('');
  };

  const handleConfirmarFechamento = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apontamentoParaFechar) return;
    setErroFechamento(null);

    if (qtdBoasInput < 0 || refugoInput < 0) {
      setErroFechamento('Quantidades não podem ser negativas.');
      return;
    }

    const limite = getLimiteMaximoParaApontamento(apontamentoParaFechar);
    const opObj = ordens.find((o) => o.id === apontamentoParaFechar.numOp);
    const etapasArr = opObj?.etapas || [];
    const idxEtapa = etapasArr.findIndex((e) => e.numeroEtapa === apontamentoParaFechar.numeroEtapa);
    const boasJaConcluidasEtapa = apontamentos.filter(
      (a) =>
        a.numOp === apontamentoParaFechar.numOp &&
        a.numeroEtapa === apontamentoParaFechar.numeroEtapa &&
        a.status === 'Concluido' &&
        a.validacaoStatus !== 'Rejeitado' &&
        a.id !== apontamentoParaFechar.id
    ).reduce((acc, a) => acc + (a.qtdBoas || 0), 0);

    const maxBoasPermitidas = idxEtapa <= 0
      ? Math.max(0, (opObj?.quantidade || 0) - boasJaConcluidasEtapa)
      : limite.maximo;

    const excedeuLimite = idxEtapa <= 0
      ? qtdBoasInput > maxBoasPermitidas
      : (qtdBoasInput + refugoInput) > limite.maximo;

    if (excedeuLimite) {
      setErroFechamento(
        idxEtapa <= 0
          ? `Regra MES Violada: Peças boas informadas (${qtdBoasInput}) excedem o saldo restante da OP (${maxBoasPermitidas} peças).`
          : `Regra MES Violada: Quantidade informada (${qtdBoasInput + refugoInput}) excede o saldo liberado (${limite.maximo} peças) pela ${limite.origem}.`
      );
      return;
    }

    if (refugoInput > 0 && !motivoRefugoInput.trim()) {
      setErroFechamento('O motivo do refugo é obrigatório quando há peças refugadas.');
      return;
    }

    const opAtual = ordens.find((o) => o.id === apontamentoParaFechar.numOp);
    const etapaAtual = opAtual?.etapas?.find((et) => et.numeroEtapa === apontamentoParaFechar.numeroEtapa);
    const total = qtdBoasInput + refugoInput;
    const novoSaldoEstimado = Math.max(0, (etapaAtual?.saldoResidual ?? 0) - total);
    const concluiuEtapa = novoSaldoEstimado === 0;

    const ok = await onFecharApontamento(
      apontamentoParaFechar.id,
      qtdBoasInput,
      refugoInput,
      refugoInput > 0 ? motivoRefugoInput : undefined
    );

    if (ok !== false) {
      setEtapaRecemConcluida({
        apontamentoId: apontamentoParaFechar.id,
        numOp: apontamentoParaFechar.numOp,
        numeroEtapa: apontamentoParaFechar.numeroEtapa,
        descricaoEtapa: apontamentoParaFechar.descricaoEtapa,
        qtdBoas: qtdBoasInput,
        refugo: refugoInput,
        concluiuEtapa,
        timestamp: Date.now(),
      });
      setApontamentoParaFechar(null);
    }
  };

  const handleDispararParada = async (e: React.FormEvent) => {
    e.preventDefault();
    setErroParada(null);
    if (!paradaMaquinaCodigo) {
      setErroParada('Selecione qual máquina está parando.');
      return;
    }
    const ok = await onRegistrarParada(paradaMaquinaCodigo, paradaMotivo, paradaObs);
    if (ok !== false) {
      setParadaMaquinaCodigo('');
      setParadaObs('');
    }
  };

  const toggleModoKiosk = () => {
    const next = !modoKiosk;
    setModoKiosk(next);
    try {
      if (next && document.documentElement.requestFullscreen && !document.fullscreenElement) {
        void document.documentElement.requestFullscreen().catch(() => {});
      } else if (!next && document.fullscreenElement && document.exitFullscreen) {
        void document.exitFullscreen().catch(() => {});
      }
    } catch {
      // ambientes iframe podem restringir Fullscreen API nativa; layout Kiosk CSS segue ativo
    }
  };

  const handleCodigoLido = (rawCode: string) => {
    const parsed = parseScanCode(rawCode, { ordens, centros, operadores });
    setErroInicio(null);

    if (parsed.kind === 'operador') {
      const opUser = operadores.find(
        (o) => o.matricula.toUpperCase() === parsed.matricula.toUpperCase() && o.ativo !== false
      );
      if (!opUser) {
        setScanFeedback({
          mensagem: `Crachá #${parsed.matricula} não encontrado entre operadores ativos.`,
          tipo: 'error',
        });
        return;
      }
      onMudarOperador(opUser);
      setScanFeedback({
        mensagem: `Operador alterado via crachá: ${opUser.nome} (#${opUser.matricula} · ${opUser.turno}).`,
        tipo: 'success',
      });
      return;
    }

    if (parsed.kind === 'parada_maquina') {
      const maq = centros.find((c) => c.codigo === parsed.codigoMaquina);
      if (!maq) {
        setScanFeedback({
          mensagem: `Máquina "${parsed.codigoMaquina}" não localizada.`,
          tipo: 'error',
        });
        return;
      }
      setParadaMaquinaCodigo(maq.codigo);
      setAbaTerminal('paradas');
      setScanFeedback({
        mensagem: `Máquina ${maq.codigo} selecionada no painel Andon de Parada.`,
        tipo: 'warning',
      });
      return;
    }

    if (parsed.kind === 'etapa') {
      const opObj = ordens.find((o) => o.id === parsed.opId);
      if (!opObj) {
        setScanFeedback({ mensagem: `OP "${parsed.opId}" não encontrada.`, tipo: 'error' });
        return;
      }
      const apAtivoEtapa = atividadesAtivas.find(
        (a) => a.numOp === opObj.id && a.numeroEtapa === parsed.numeroEtapa
      );
      if (apAtivoEtapa) {
        abrirModalFechar(apAtivoEtapa);
        setScanFeedback({
          mensagem: `Abrindo fechamento da ${opObj.id} · Etapa ${parsed.numeroEtapa}.`,
          tipo: 'success',
        });
        return;
      }
      const etObj = opObj.etapas?.find((e) => e.numeroEtapa === parsed.numeroEtapa);
      if (!etObj) {
        setScanFeedback({
          mensagem: `Etapa ${parsed.numeroEtapa} não localizada na ${opObj.id}.`,
          tipo: 'error',
        });
        return;
      }
      if (etObj.statusExecucao === 'Concluída' || etObj.saldoResidual <= 0) {
        setScanFeedback({
          mensagem: `${opObj.id} · Etapa ${etObj.numeroEtapa} já está 100% concluída.`,
          tipo: 'warning',
        });
        return;
      }
      const bloq = getEtapaBloqueioStatus(opObj, etObj);
      setOpSelecionada(opObj.id);
      setAbaTerminal('producao');
      setEtapaSelecionada(etObj.numeroEtapa);
      setMaquinaSelecionada(etObj.codigoMaquinaPadrao);
      if (bloq.bloqueada) {
        setErroInicio(`Etapa Bloqueada: ${bloq.motivo}.`);
        setScanFeedback({
          mensagem: `${opObj.id} · Etapa ${etObj.numeroEtapa} selecionada, porém bloqueada (${bloq.motivo}).`,
          tipo: 'warning',
        });
      } else {
        setScanFeedback({
          mensagem: `${opObj.id} · Etapa ${etObj.numeroEtapa} (${etObj.codigoMaquinaPadrao}) pronta para iniciar.`,
          tipo: 'success',
        });
      }
      return;
    }

    if (parsed.kind === 'op') {
      const opObj = ordens.find((o) => o.id === parsed.opId);
      if (!opObj) {
        setScanFeedback({ mensagem: `OP "${parsed.opId}" não encontrada.`, tipo: 'error' });
        return;
      }
      if (opObj.status === 'concluido') {
        setScanFeedback({ mensagem: `OP ${opObj.id} já está concluída.`, tipo: 'warning' });
        return;
      }
      const proxEtapa = opObj.etapas?.find((e) => {
        if (e.saldoResidual <= 0 || e.statusExecucao === 'Concluída') return false;
        return !getEtapaBloqueioStatus(opObj, e).bloqueada;
      });
      setOpSelecionada(opObj.id);
      setAbaTerminal('producao');
      if (proxEtapa) {
        setEtapaSelecionada(proxEtapa.numeroEtapa);
        setMaquinaSelecionada(proxEtapa.codigoMaquinaPadrao);
        setScanFeedback({
          mensagem: `${opObj.id} selecionada — próxima etapa liberada: Etapa ${proxEtapa.numeroEtapa} (${proxEtapa.codigoMaquinaPadrao}).`,
          tipo: 'success',
        });
      } else {
        setEtapaSelecionada('');
        setScanFeedback({
          mensagem: `${opObj.id} selecionada. Escolha uma etapa disponível.`,
          tipo: 'warning',
        });
      }
      return;
    }

    if (parsed.kind === 'maquina') {
      const maq = centros.find((c) => c.codigo === parsed.codigoMaquina);
      if (!maq) {
        setScanFeedback({
          mensagem: `Máquina "${parsed.codigoMaquina}" não cadastrada.`,
          tipo: 'error',
        });
        return;
      }
      const apMeu = atividadesAtivas.find((a) => a.codigoMaquina === maq.codigo);
      if (apMeu) {
        abrirModalFechar(apMeu);
        setScanFeedback({
          mensagem: `Máquina ${maq.codigo} em operação — abrindo fechamento da ${apMeu.numOp}.`,
          tipo: 'success',
        });
        return;
      }
      const parada = paradasAtivas.find((p) => p.codigoMaquina === maq.codigo);
      if (parada) {
        setScanFeedback({
          mensagem: `Máquina ${maq.codigo} está PARADA (${parada.motivo}). Retome antes de apontar.`,
          tipo: 'error',
        });
        return;
      }
      const ocupadaPorOutro = apontamentos.find(
        (a) => a.codigoMaquina === maq.codigo && a.status === 'Ativo'
      );
      if (ocupadaPorOutro) {
        setScanFeedback({
          mensagem: `Máquina ${maq.codigo} ocupada por ${ocupadaPorOutro.operadorNome} (${ocupadaPorOutro.numOp}).`,
          tipo: 'warning',
        });
        return;
      }

      setMaquinaSelecionada(maq.codigo);
      if (!opSelecionada) {
        for (const opCand of opsDisponiveis) {
          const etCand = opCand.etapas?.find(
            (et) =>
              et.codigoMaquinaPadrao === maq.codigo &&
              et.saldoResidual > 0 &&
              et.statusExecucao !== 'Concluída' &&
              !getEtapaBloqueioStatus(opCand, et).bloqueada
          );
          if (etCand) {
            setOpSelecionada(opCand.id);
            setAbaTerminal('producao');
            setEtapaSelecionada(etCand.numeroEtapa);
            setScanFeedback({
              mensagem: `Posto ${maq.codigo} selecionado com ${opCand.id} · Etapa ${etCand.numeroEtapa}.`,
              tipo: 'success',
            });
            return;
          }
        }
      }
      setScanFeedback({
        mensagem: `Máquina ${maq.codigo} (${maq.nome}) selecionada.`,
        tipo: 'success',
      });
      return;
    }

    setScanFeedback({
      mensagem: `Código "${rawCode}" não reconhecido (use 0001.002, 0001.002:10, SR-01 ou matrícula).`,
      tipo: 'warning',
    });
  };

  useBarcodeHidScanner({
    enabled:
      !apontamentoParaFechar && !scannerOpen && !paradaParaRetomar && !desenhoParaVisualizar,
    onScan: handleCodigoLido,
  });

  return (
    <div
      className={
        modoKiosk
          ? 'fixed inset-0 z-50 bg-slate-100 dark:bg-slate-950 p-4 sm:p-6 overflow-y-auto space-y-5'
          : 'space-y-6'
      }
    >
      {/* Topo do Terminal: Operador Ativo e Quick Switch */}
      <div className="bg-slate-900 text-white rounded-2xl p-5 shadow-xl border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-amber-500 to-amber-600 flex items-center justify-center text-xl font-bold shadow-md shadow-amber-500/20">
            {operadorAtivo.nome.charAt(0)}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-slate-100">{operadorAtivo.nome}</h2>
              <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                Matrícula #{operadorAtivo.matricula}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-2">
              <span>Terminal MES Chão de Fábrica</span>
              <span>•</span>
              <span className="text-emerald-400 font-medium">{operadorAtivo.turno}</span>
            </p>
          </div>
        </div>

        {/* Troca Rápida de Operador + Regras + Kiosk */}
        <div className="flex flex-wrap items-center gap-2 bg-slate-950/70 p-2 rounded-xl border border-slate-800">
          <User className="w-4 h-4 text-slate-400 ml-1" />
          <select
            value={operadorAtivo.matricula}
            onChange={(e) => {
              const op = operadores.find((o) => o.matricula === e.target.value);
              if (op) onMudarOperador(op);
            }}
            className="bg-slate-800 text-white text-xs font-semibold px-2.5 py-2 rounded-lg border border-slate-700 outline-none focus:border-amber-500 min-h-[40px]"
          >
            {operadores.map((op) => (
              <option key={op.matricula} value={op.matricula}>
                {op.nome} (#{op.matricula} - {op.turno})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setMostrarRegras(!mostrarRegras)}
            className={`px-3 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer min-h-[40px] whitespace-nowrap ${
              mostrarRegras
                ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
                : 'bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700'
            }`}
            title="Ver regras de validação do chão de fábrica"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Regras MES</span>
          </button>

          <button
            type="button"
            onClick={toggleModoKiosk}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer min-h-[40px] whitespace-nowrap ${
              modoKiosk
                ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-md'
                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
            }`}
            title={modoKiosk ? 'Voltar ao painel padrão' : 'Abrir Terminal em Tela Cheia (Tablet / Kiosk)'}
          >
            {modoKiosk ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            <span>{modoKiosk ? 'Sair do Kiosk' : 'Modo Kiosk'}</span>
          </button>
        </div>
      </div>

      {/* Barra de Leitura Rápida: USB HID + Câmera QR */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-3.5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row items-stretch md:items-center gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!scannerInputText.trim()) return;
            handleCodigoLido(scannerInputText);
            setScannerInputText('');
          }}
          className="flex-1 flex items-center gap-2"
        >
          <div className="relative flex-1">
            <ScanLine className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-amber-500 pointer-events-none" />
            <input
              ref={scannerInputRef}
              type="text"
              data-scanner-input="true"
              value={scannerInputText}
              onChange={(e) => setScannerInputText(e.target.value)}
              placeholder="Bipe crachá, OP (0001.002), Etapa ou Máquina (SR-01) e pressione Enter..."
              className="w-full pl-9 pr-3 py-2.5 min-h-[46px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-mono text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-amber-500 shadow-inner"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2.5 min-h-[46px] rounded-lg bg-slate-900 dark:bg-amber-600 hover:bg-slate-800 dark:hover:bg-amber-500 text-white text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 transition-all shadow-xs active:scale-95"
          >
            Aplicar
          </button>
        </form>

        <div className="flex items-center justify-between md:justify-end gap-2.5">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap">
            Leitor USB HID ativo
          </span>
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="px-4 py-2.5 min-h-[42px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs flex items-center gap-2 cursor-pointer whitespace-nowrap shrink-0"
          >
            <QrCode className="w-4 h-4" />
            <span>Ler QR (Câmera)</span>
          </button>
        </div>
      </div>

      {scanFeedback && (
        <div
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            scanFeedback.tipo === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : scanFeedback.tipo === 'warning'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-300 dark:border-red-800 text-red-800 dark:text-red-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 shrink-0" />
            <span>{scanFeedback.mensagem}</span>
          </div>
          <button
            type="button"
            onClick={() => setScanFeedback(null)}
            className="text-xs opacity-75 hover:opacity-100 px-2 py-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* Painel Expansível de Regras de Chão de Fábrica */}
      {mostrarRegras && (
        <div className="bg-gradient-to-br from-amber-50 to-orange-50 dark:from-slate-900 dark:to-slate-800 rounded-2xl p-5 border border-amber-200 dark:border-amber-900/60 shadow-md animate-in slide-in-from-top-2 duration-150">
          <div className="flex items-center justify-between pb-3 border-b border-amber-200 dark:border-amber-900/50 mb-3">
            <div className="flex items-center gap-2 text-amber-900 dark:text-amber-300 font-bold text-sm">
              <BookOpen className="w-4 h-4" />
              <span>Normas Industriais de Apontamento & Travamento (MES Chão de Fábrica)</span>
            </div>
            <button
              type="button"
              onClick={() => setMostrarRegras(false)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs font-semibold"
            >
              Fechar Guia ✕
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="bg-white dark:bg-slate-950/70 p-3 rounded-xl border border-amber-100 dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 mb-1 text-emerald-600 dark:text-emerald-400">
                <Lock className="w-3.5 h-3.5" />
                <span>1. Início em Fluxo Contínuo</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 text-[11px]">
                Qualquer etapa pode iniciar a produção assim que a etapa anterior já tiver sido iniciada (<strong>'Em Execução'</strong> ou <strong>'Concluída'</strong>), sem necessidade de aguardar o término da etapa anterior.
              </p>
            </div>

            <div className="bg-white dark:bg-slate-950/70 p-3 rounded-xl border border-amber-100 dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 mb-1 text-blue-600 dark:text-blue-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>2. Teto da Etapa Anterior</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 text-[11px]">
                Nenhuma máquina pode apontar quantidade (boas + refugo) superior ao somatório de peças boas aprovadas pela etapa imediatamente anterior.
              </p>
            </div>

            <div className="bg-white dark:bg-slate-950/70 p-3 rounded-xl border border-amber-100 dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 mb-1 text-purple-600 dark:text-purple-400">
                <User className="w-3.5 h-3.5" />
                <span>3. Operação Multi-Máquina</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 text-[11px]">
                O operador pode assumir <strong>múltiplas atividades simultâneas</strong> em máquinas distintas (ex: CNC e serra), com cronômetros de ciclo independentes.
              </p>
            </div>

            <div className="bg-white dark:bg-slate-950/70 p-3 rounded-xl border border-amber-100 dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 mb-1 text-cyan-600 dark:text-cyan-400">
                <Layers className="w-3.5 h-3.5" />
                <span>4. Máquina Exclusiva</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 text-[11px]">
                Uma máquina em operação ativa fica travada para novas tarefas até que o apontamento corrente seja encerrado.
              </p>
            </div>

            <div className="bg-white dark:bg-slate-950/70 p-3 rounded-xl border border-amber-100 dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 mb-1 text-red-600 dark:text-red-400">
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>5. Bloqueio por Andon / Parada</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 text-[11px]">
                Máquinas com parada ativa (quebra, setup, falta MP) bloqueiam automaticamente qualquer novo apontamento até retorno da operação.
              </p>
            </div>

            <div className="bg-white dark:bg-slate-950/70 p-3 rounded-xl border border-amber-100 dark:border-slate-800">
              <div className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5 mb-1 text-amber-600 dark:text-amber-400">
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>6. Rastreabilidade de Refugo</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300 text-[11px]">
                Qualquer peça refugada exige categorização e justificativa de não-conformidade obrigatória para controle de qualidade e auditoria.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Abas do terminal */}
      <div
        role="tablist"
        aria-label="Seções do terminal"
        className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
      >
        {([
          { id: 'producao', rotulo: 'Produção', alerta: 0 },
          { id: 'desenho', rotulo: 'Desenho', alerta: revisaoAntiga ? 1 : 0 },
          { id: 'ordens', rotulo: 'Ordens', alerta: 0 },
          { id: 'paradas', rotulo: 'Paradas', alerta: paradasAtivas.length },
          { id: 'historico', rotulo: 'Histórico', alerta: 0 },
        ] as const).map((a) => (
          <button
            key={a.id}
            type="button"
            role="tab"
            aria-selected={abaTerminal === a.id}
            onClick={() => setAbaTerminal(a.id)}
            className={`relative min-h-11 px-0.5 rounded-lg text-[11px] sm:text-sm font-bold transition-colors cursor-pointer ${
              abaTerminal === a.id
                ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white shadow-[inset_0_-2px_0_var(--color-amber-500)]'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {a.rotulo}
            {a.alerta > 0 && (
              <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                {a.alerta}
              </span>
            )}
          </button>
        ))}
      </div>

      {abaTerminal === 'producao' && (
      <>
      {/* KPI Cards Rápidos do Chão de Fábrica */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-100 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
            <Timer className="w-5 h-5" />
          </div>
          <div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100">{atividadesAtivas.length}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Atividades Ativas</div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">{totalProduzidoHoje}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Peças Boas Hoje</div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center font-bold">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <div className="text-2xl font-bold font-mono tabular-nums text-red-600 dark:text-red-400">{totalRefugoHoje}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Refugos Registrados</div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold">
            <Flame className="w-5 h-5" />
          </div>
          <div>
            <div className="text-2xl font-bold font-mono tabular-nums text-slate-800 dark:text-slate-100">
              {totalProduzidoHoje + totalRefugoHoje > 0
                ? `${Math.round((totalProduzidoHoje / (totalProduzidoHoje + totalRefugoHoje)) * 100)}%`
                : '—'}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">Qualidade do Turno</div>
          </div>
        </div>
      </div>

      {/* Grid Principal: Iniciar Produção + Atividades em Andamento */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Painel 1: Iniciar Produção */}
        <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
              <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Play className="w-4 h-4 text-emerald-500" />
                <span>Iniciar Produção (Apontamento)</span>
              </h3>
              <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 font-medium">
                Ponto de Trabalho
              </span>
            </div>

            <form onSubmit={handleIniciar} className="space-y-4">
              {erroInicio && (
                <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{erroInicio}</span>
                </div>
              )}
              {/* Indicador Informativo Multi-Máquinas */}
              {atividadesAtivas.length > 0 && (
                <div className="p-3 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/60 rounded-xl text-xs text-blue-800 dark:text-blue-300 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2">
                    <RotateCcw className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                    <div>
                      <span className="font-bold">Modo Multi-Máquinas Ativo:</span>
                      <p className="text-[11px] text-blue-700 dark:text-blue-400 mt-0.5">
                        Você possui <strong>{atividadesAtivas.length} tarefa(s)</strong> em andamento. Você pode iniciar postos adicionais em paralelo.
                      </p>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-300 shrink-0">
                    Simultâneo
                  </span>
                </div>
              )}

              {/* Seleção de OP */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    1. Selecione a Ordem de Produção (OP) *
                  </label>
                  {desenhoOrdemAtual && ordemAtual && (
                    <button
                      type="button"
                      onClick={() =>
                        setDesenhoParaVisualizar({
                          desenho: desenhoOrdemAtual,
                          produtoNome: ordemAtual.produto,
                          numeroDesenho: formatarDesenho(ordemAtual.numeroDesenho, ordemAtual.revisaoDesenho),
                        })
                      }
                      className="px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <FileText className="w-3 h-3" />
                      <span>Desenho Técnico</span>
                    </button>
                  )}
                </div>
                <select
                  value={opSelecionada}
                  onChange={(e) => {
                    setOpSelecionada(e.target.value);
                    setEtapaSelecionada('');
                  }}
                  className="w-full text-xs font-medium p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-amber-500"
                  required
                >
                  <option value="">-- Selecione uma OP em andamento --</option>
                  {opsDisponiveis.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.id} - {op.produto} (Meta: {op.quantidade} un | {op.progresso}%)
                    </option>
                  ))}
                </select>
                {ordemAtual?.numeroDesenho && (
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Desenho: <strong className="font-mono">{formatarDesenho(ordemAtual.numeroDesenho, ordemAtual.revisaoDesenho)}</strong>
                  </p>
                )}
                {revisaoAntiga && (
                  <div
                    role="alert"
                    data-testid="aviso-revisao-antiga"
                    className="mt-2 p-2.5 rounded-lg border border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      <strong>Revisão antiga do desenho.</strong> Esta OP foi liberada na Rev. {revisaoAntiga.daOp}, mas o
                      desenho atual é a Rev. {revisaoAntiga.atual}. Confirme com o PCP antes de produzir.
                    </span>
                  </div>
                )}
              </div>

              {/* Seleção da Etapa com Saldo Residual e Validação de Roteiro */}
              {opSelecionada && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                      2. Etapa do Roteiro de Fabricação *
                    </label>
                    <span className="text-[10px] text-slate-400 font-medium">
                      Permitido início assim que a anterior for iniciada
                    </span>
                  </div>

                  {etapasDisponiveis.length > 0 ? (
                    <>
                      <select
                        value={etapaSelecionada}
                        onChange={(e) => setEtapaSelecionada(Number(e.target.value))}
                        className="w-full text-xs font-medium p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-amber-500"
                        required
                      >
                        <option value="">-- Selecione a Etapa do Roteiro --</option>
                        {etapasDisponiveis.map((et) => {
                          const statusBloqueio = ordemAtual
                            ? getEtapaBloqueioStatus(ordemAtual, et)
                            : { bloqueada: false, motivo: null, pecasLiberadas: 0, etapaAnteriorNumero: null, etapaAnteriorStatus: null };
                          return (
                            <option
                              key={et.id}
                              value={et.numeroEtapa}
                              disabled={statusBloqueio.bloqueada}
                            >
                              {statusBloqueio.bloqueada
                                ? '[BLOQUEADA - AGUARDA INÍCIO] '
                                : statusBloqueio.etapaAnteriorStatus === 'Em Execução'
                                ? '[FLUXO CONTÍNUO] '
                                : ''}
                              Etapa {et.numeroEtapa}: {et.descricaoEtapa}
                              {statusBloqueio.bloqueada
                                ? ` (${statusBloqueio.motivo})`
                                : statusBloqueio.etapaAnteriorStatus === 'Em Execução'
                                ? ` (Etapa ${statusBloqueio.etapaAnteriorNumero} em andamento | Saldo: ${et.saldoResidual} un)`
                                : ` (Saldo Residual: ${et.saldoResidual} un)`}
                            </option>
                          );
                        })}
                      </select>

                      {/* Feedback Visual Dinâmico sobre a Etapa Selecionada */}
                      {etapaSelecionada !== '' && ordemAtual && (() => {
                        const etObj = ordemAtual.etapas?.find((e) => e.numeroEtapa === etapaSelecionada);
                        if (!etObj) return null;
                        const statusBloqueio = getEtapaBloqueioStatus(ordemAtual, etObj);

                        if (statusBloqueio.bloqueada) {
                          return (
                            <div className="mt-2.5 p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-900 text-xs text-red-800 dark:text-red-300 flex items-start gap-2">
                              <Lock className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                              <div>
                                <span className="font-bold">Etapa Bloqueada (Fluxo Contínuo):</span>
                                <p className="text-[11px] mt-0.5 text-red-700 dark:text-red-400">
                                  {statusBloqueio.motivo}. A etapa anterior da mesma OP precisa ter sido iniciada para liberar o processamento desta etapa.
                                </p>
                              </div>
                            </div>
                          );
                        }

                        if (statusBloqueio.etapaAnteriorStatus === 'Em Execução') {
                          return (
                            <div className="mt-2.5 p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-900 text-xs text-blue-800 dark:text-blue-300 flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <RotateCcw className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                                <span>
                                  <strong>Fluxo Contínuo Liberado:</strong> A Etapa {statusBloqueio.etapaAnteriorNumero} está em andamento. Você pode produzir em paralelo sem aguardar o fim dela!
                                </span>
                              </div>
                              <span className="px-2 py-0.5 rounded bg-blue-200 dark:bg-blue-900 text-blue-800 dark:text-blue-200 text-[10px] font-bold shrink-0">
                                Sobreposição Ativa
                              </span>
                            </div>
                          );
                        }

                        return (
                          <div className="mt-2.5 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>
                                Sequenciamento validado! Etapa liberada para execução imediata.
                              </span>
                            </div>
                            <span className="px-2 py-0.5 rounded bg-emerald-200 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200 text-[10px] font-bold shrink-0">
                              Liberada
                            </span>
                          </div>
                        );
                      })()}
                    </>
                  ) : (
                    <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/50 rounded-lg text-xs text-amber-700 dark:text-amber-300">
                      Todas as etapas cadastradas desta OP já foram concluídas ou ela não possui etapas residuais.
                    </div>
                  )}
                </div>
              )}

              {/* Seleção da Máquina / Centro */}
              {opSelecionada && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    3. Máquina / Posto Operacional *
                  </label>
                  <select
                    value={maquinaSelecionada}
                    onChange={(e) => setMaquinaSelecionada(e.target.value)}
                    className="w-full text-xs font-medium p-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-amber-500"
                    required
                  >
                    <option value="">-- Selecione a Máquina --</option>
                    {centros.map((c) => {
                      const isParada = paradasAtivas.some((p) => p.codigoMaquina === c.codigo);
                      const ocupacao = apontamentos.find(
                        (a) => a.codigoMaquina === c.codigo && a.status === 'Ativo'
                      );
                      const isOcupada = !!ocupacao;
                      return (
                        <option key={c.id} value={c.codigo} disabled={isParada || isOcupada}>
                          {c.codigo} - {c.nome}{' '}
                          {isParada
                            ? '(PARADA ATIVA)'
                            : isOcupada
                            ? `(EM USO: OP ${ocupacao.numOp} - ${ocupacao.operadorNome})`
                            : '(DISPONÍVEL)'}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {(() => {
                const etapaObj =
                  ordemAtual && etapaSelecionada !== ''
                    ? ordemAtual.etapas?.find((e) => e.numeroEtapa === etapaSelecionada)
                    : null;
                const statusBloqueio =
                  ordemAtual && etapaObj
                    ? getEtapaBloqueioStatus(ordemAtual, etapaObj)
                    : { bloqueada: false };
                const estaDesabilitado =
                  !opSelecionada ||
                  etapaSelecionada === '' ||
                  !maquinaSelecionada ||
                  statusBloqueio.bloqueada;

                return (
                  <button
                    type="submit"
                    disabled={estaDesabilitado}
                    className="w-full min-h-[44px] py-3 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 mt-4 cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>Iniciar Cronômetro de Produção</span>
                  </button>
                );
              })()}
            </form>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>O início registra o timestamp exato para cálculo do tempo de ciclo real e OEE.</span>
          </div>
        </div>

        {/* Painel 2: Atividades Ativas em Andamento */}
        <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
              <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-blue-500 animate-spin" />
                <span>Atividades em Andamento</span>
              </h3>
              <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 font-semibold">
                {atividadesAtivas.length} Operando
              </span>
            </div>

            {atividadesAtivas.length === 0 ? (
              <motion.div
                key="empty-activities"
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.25 }}
                className="text-center py-10 text-slate-400"
              >
                <Clock className="w-10 h-10 mx-auto text-slate-300 dark:text-slate-700 mb-2" />
                <p className="text-xs font-medium">Nenhuma atividade ativa no momento para este operador.</p>
                <p className="text-[11px] text-slate-500 mt-1">Selecione uma OP ao lado e clique em Iniciar Produção.</p>
              </motion.div>
            ) : (
              <div className="space-y-3">
                <AnimatePresence mode="popLayout">
                  {atividadesAtivas.map((ap) => (
                    <motion.div
                      key={ap.id}
                      layout
                      initial={{ opacity: 0, y: 12, scale: 0.97 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, x: 36, scale: 0.94, transition: { duration: 0.28, ease: 'easeInOut' } }}
                      transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                      className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-900/50 bg-blue-50/50 dark:bg-blue-950/20 flex flex-col gap-2.5"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-blue-900 dark:text-blue-300">
                              {ap.numOp}
                            </span>
                            <span className="text-[11px] px-1.5 py-0.5 rounded bg-blue-200 dark:bg-blue-900 text-blue-800 dark:text-blue-200 font-semibold">
                              Etapa {ap.numeroEtapa}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                              Máquina: {ap.codigoMaquina}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 dark:text-slate-300 font-medium mt-1">
                            {ap.descricaoEtapa}
                          </p>
                        </div>

                        {/* Cronômetro Dinâmico */}
                        <div className="text-right">
                          <div className="text-xs font-mono font-bold text-blue-700 dark:text-blue-400 flex items-center gap-1 justify-end">
                            <Clock className="w-3.5 h-3.5" />
                            <span>{formatarDuracao(ap.dataHoraInicio)}</span>
                          </div>
                          <span className="text-[10px] text-slate-400">Tempo decorrido</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-blue-100 dark:border-blue-900/40">
                        <span className="text-[11px] text-slate-500">
                          Início às {new Date(ap.dataHoraInicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        </span>
                        <div className="flex items-center gap-2">
                          {(() => {
                            const opAp = ordens.find((o) => o.id === ap.numOp);
                            const desAp = encontrarDesenhoDaOp(opAp);
                            if (!desAp || !opAp) return null;
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  setDesenhoParaVisualizar({
                                    desenho: desAp,
                                    produtoNome: opAp.produto,
                                    numeroDesenho: formatarDesenho(opAp.numeroDesenho, opAp.revisaoDesenho),
                                  })
                                }
                                className="min-h-[40px] px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5 text-amber-500" />
                                <span>Desenho</span>
                              </button>
                            );
                          })()}
                          <button
                            type="button"
                            onClick={() => abrirModalFechar(ap)}
                            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs hover:shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Fechar / Apontar Peças</span>
                          </button>
                        </div>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
              </div>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>Ao concluir, aponte as peças boas e refugo para atualizar o saldo residual da OP.</span>
          </div>
        </div>
      </div>

      </>
      )}

      {/* Banner Animado de Feedback Visual de Conclusão de Etapa */}
      <AnimatePresence>
        {etapaRecemConcluida && (
          <motion.div
            key={etapaRecemConcluida.timestamp}
            initial={{ opacity: 0, y: -16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -12, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 360, damping: 24 }}
            className="rounded-xl border border-emerald-300 dark:border-emerald-700 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 dark:from-emerald-950/70 dark:via-teal-950/60 dark:to-emerald-950/70 p-4 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-center gap-3">
              <motion.div
                initial={{ scale: 0, rotate: -45 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 450, damping: 18, delay: 0.05 }}
                className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-sm"
              >
                <CheckCircle2 className="w-5 h-5" />
              </motion.div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-extrabold text-emerald-900 dark:text-emerald-200">
                    {etapaRecemConcluida.concluiuEtapa
                      ? `Etapa ${etapaRecemConcluida.numeroEtapa} Concluída — ${etapaRecemConcluida.numOp}`
                      : `Apontamento Registrado — ${etapaRecemConcluida.numOp} (Etapa ${etapaRecemConcluida.numeroEtapa})`}
                  </span>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-200/80 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200">
                    <Sparkles className="w-3 h-3" />
                    +{etapaRecemConcluida.qtdBoas} boas
                    {etapaRecemConcluida.refugo > 0 ? ` • ${etapaRecemConcluida.refugo} refugo` : ''}
                  </span>
                </div>
                <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
                  {etapaRecemConcluida.descricaoEtapa}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setEtapaRecemConcluida(null)}
              className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:text-emerald-900 dark:hover:text-white self-end sm:self-center cursor-pointer px-2 py-1"
            >
              Dispensar ✕
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {abaTerminal === 'desenho' && (
        <div className="bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
          <div>
            <label htmlFor="terminalDesenhoOp" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Ordem de Produção
            </label>
            <select
              id="terminalDesenhoOp"
              value={opSelecionada}
              onChange={(e) => {
                setOpSelecionada(e.target.value);
                setEtapaSelecionada('');
              }}
              className="w-full min-h-11 text-sm font-medium px-3 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-amber-500"
            >
              <option value="">-- Selecione a OP para ver o desenho --</option>
              {opsDisponiveis.map((op) => (
                <option key={op.id} value={op.id}>
                  {op.id} - {op.produto}
                </option>
              ))}
            </select>
          </div>

          {!ordemAtual ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">Escolha uma OP (ou bipe o QR dela) para ver o desenho da peça.</p>
          ) : (
            <>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <p className="text-sm font-bold text-slate-800 dark:text-slate-100">{ordemAtual.produto}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Desenho <strong className="font-mono text-slate-700 dark:text-slate-200">{formatarDesenho(ordemAtual.numeroDesenho, ordemAtual.revisaoDesenho)}</strong>
                  {' · '}OP {ordemAtual.id}
                </p>
              </div>

              {revisaoAntiga && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg border border-amber-500 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    <strong>Revisão antiga do desenho.</strong> Esta OP foi liberada na Rev. {revisaoAntiga.daOp}, mas o desenho
                    atual é a Rev. {revisaoAntiga.atual}. Confirme com o PCP antes de produzir.
                  </span>
                </div>
              )}

              {desenhosDaOrdemAtual.length === 0 ? (
                <div className="p-4 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-center text-sm text-slate-500 dark:text-slate-400">
                  <FileText className="w-8 h-8 mx-auto mb-2 text-slate-400" />
                  Nenhum arquivo de desenho anexado a esta peça. A Engenharia anexa o PDF em <strong>Desenhos &amp; Produtos</strong>.
                </div>
              ) : (
                <ul className="space-y-2">
                  {desenhosDaOrdemAtual.map((d) => (
                    <li key={d.id}>
                      <button
                        type="button"
                        onClick={() =>
                          setDesenhoParaVisualizar({
                            desenho: d,
                            produtoNome: ordemAtual.produto,
                            numeroDesenho: formatarDesenho(ordemAtual.numeroDesenho, ordemAtual.revisaoDesenho),
                          })
                        }
                        className="w-full min-h-12 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-left flex items-center gap-3 cursor-pointer"
                      >
                        <FileText className="w-5 h-5 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-sm font-bold truncate">{d.nomeArquivo}</span>
                          <span className="block text-[11px] opacity-80">
                            {d.opId ? `Só desta OP (${d.opId})` : 'Desenho da peça'} · toque para abrir
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}

      {abaTerminal === 'ordens' && (
      <>
      {/* Lista de Ordens de Produção & Progresso das Etapas com Transição Animada */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
          <div>
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-500" />
              <span>Fila de Ordens de Produção & Etapas</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Acompanhamento visual do avanço das etapas no chão de fábrica (clique em uma etapa liberada para selecioná-la)
            </p>
          </div>
          <span className="text-xs px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold self-start sm:self-auto">
            {opsDisponiveis.length} OP(s) em fila
          </span>
        </div>

        {(() => {
          const opsParaExibir = ordens.filter(
            (o) => o.status !== 'concluido' || o.id === etapaRecemConcluida?.numOp
          );
          if (opsParaExibir.length === 0) {
            return (
              <p className="text-xs text-slate-400 text-center py-6">
                Nenhuma ordem de produção pendente no momento.
              </p>
            );
          }

          return (
            <div className="space-y-3">
              <AnimatePresence mode="popLayout">
                {opsParaExibir.map((op) => {
                  const isOpDestacada = etapaRecemConcluida?.numOp === op.id;

                  return (
                    <motion.div
                      key={op.id}
                      layout
                      initial={{ opacity: 0, y: 10 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        scale: isOpDestacada ? [1, 1.01, 1] : 1,
                      }}
                      exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.25 } }}
                      transition={{ duration: 0.3 }}
                      className={`p-4 rounded-xl border transition-colors ${
                        isOpDestacada
                          ? 'border-emerald-400 dark:border-emerald-600 bg-emerald-50/40 dark:bg-emerald-950/20 ring-2 ring-emerald-500/30'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300">
                            {op.id}
                          </span>
                          <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                            {op.produto}
                          </span>
                          {op.tipoOp === 'filha_componente' && op.opPaiId && (
                            <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300">
                              Filha de {op.opPaiId}
                            </span>
                          )}
                          {op.tipoOp === 'pai_montagem' && (
                            <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300">
                              OP Pai · Montagem
                            </span>
                          )}
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            • Lote: <strong className="text-slate-700 dark:text-slate-200 font-mono tabular-nums">{op.quantidade} un</strong>
                          </span>
                          {(() => {
                            const desOp = encontrarDesenhoDaOp(op);
                            if (!desOp) return null;
                            return (
                              <button
                                type="button"
                                onClick={() =>
                                  setDesenhoParaVisualizar({
                                    desenho: desOp,
                                    produtoNome: op.produto,
                                    numeroDesenho: formatarDesenho(op.numeroDesenho, op.revisaoDesenho),
                                  })
                                }
                                className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer hover:bg-blue-100"
                              >
                                <FileText className="w-3 h-3" />
                                <span>Desenho Técnico</span>
                              </button>
                            );
                          })()}
                          {op.status === 'concluido' && (
                            <motion.span
                              initial={{ scale: 0.8, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-600 text-white"
                            >
                              OP 100% Concluída
                            </motion.span>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 min-w-[160px]">
                          <div className="flex-1 h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                            <motion.div
                              className={`h-full rounded-full ${
                                op.progresso >= 100
                                  ? 'bg-emerald-500'
                                  : isOpDestacada
                                  ? 'bg-emerald-500'
                                  : 'bg-amber-500'
                              }`}
                              initial={false}
                              animate={{ width: `${op.progresso}%` }}
                              transition={{ type: 'spring', stiffness: 120, damping: 18 }}
                            />
                          </div>
                          <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-200 w-10 text-right">
                            {op.progresso}%
                          </span>
                        </div>
                      </div>

                      {/* Etapas da OP */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                        {(op.etapas || []).map((et) => {
                          const isEtapaRecemFechada =
                            isOpDestacada && etapaRecemConcluida?.numeroEtapa === et.numeroEtapa;
                          const bloqueio = getEtapaBloqueioStatus(op, et);
                          const isConcluida = et.statusExecucao === 'Concluída';
                          const isEmExecucao = et.statusExecucao === 'Em Execução';
                          const clicavel = !isConcluida && !bloqueio.bloqueada && et.saldoResidual > 0;

                          return (
                            <motion.button
                              key={et.id}
                              type="button"
                              layout
                              disabled={!clicavel}
                              onClick={() => {
                                if (!clicavel) return;
                                setOpSelecionada(op.id);
                                setEtapaSelecionada(et.numeroEtapa);
                                setAbaTerminal('producao');
                              }}
                              initial={false}
                              animate={
                                isEtapaRecemFechada
                                  ? {
                                      scale: [1, 1.05, 1],
                                      boxShadow: [
                                        '0 0 0 0 rgba(16, 185, 129, 0)',
                                        '0 0 0 6px rgba(16, 185, 129, 0.38)',
                                        '0 0 0 0 rgba(16, 185, 129, 0)',
                                      ],
                                    }
                                  : { scale: 1 }
                              }
                              transition={{ duration: 0.65, ease: 'easeOut' }}
                              className={`text-left p-2.5 rounded-lg border text-[11px] transition-colors relative ${
                                isConcluida
                                  ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                                  : isEmExecucao
                                  ? 'bg-blue-50 dark:bg-blue-950/30 border-blue-300 dark:border-blue-800 text-blue-900 dark:text-blue-200 hover:border-blue-400 cursor-pointer'
                                  : bloqueio.bloqueada
                                  ? 'bg-slate-100/80 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-400 cursor-not-allowed'
                                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-amber-400 cursor-pointer'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1 mb-1">
                                <span className="font-bold flex items-center gap-1">
                                  {isConcluida ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  ) : isEmExecucao ? (
                                    <RotateCcw className="w-3 h-3 text-blue-600 dark:text-blue-400 animate-spin shrink-0" />
                                  ) : bloqueio.bloqueada ? (
                                    <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                                  ) : (
                                    <Play className="w-3 h-3 text-amber-500 shrink-0" />
                                  )}
                                  Etapa {et.numeroEtapa}
                                </span>
                                <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-black/5 dark:bg-white/10">
                                  {et.codigoMaquinaPadrao}
                                </span>
                              </div>

                              <div className="truncate font-medium opacity-90" title={et.descricaoEtapa}>
                                {et.descricaoEtapa}
                              </div>

                              <div className="mt-1.5 flex items-center justify-between text-[10px] font-semibold">
                                <span>
                                  {isConcluida
                                    ? 'Concluída'
                                    : isEmExecucao
                                    ? 'Em Execução'
                                    : bloqueio.bloqueada
                                    ? bloqueio.etapaAnteriorNumero === null
                                      ? 'Aguardando OPs filhas'
                                      : 'Aguardando anterior'
                                    : 'Liberada'}
                                </span>
                                <span className="font-mono">
                                  {isConcluida ? '0 un' : `Saldo: ${et.saldoResidual} un`}
                                </span>
                              </div>

                              <AnimatePresence>
                                {isEtapaRecemFechada && (
                                  <motion.span
                                    initial={{ opacity: 0, y: 4, scale: 0.85 }}
                                    animate={{ opacity: 1, y: 0, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.85 }}
                                    className="mt-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9px] font-bold"
                                  >
                                    <Check className="w-2.5 h-2.5" />
                                    {etapaRecemConcluida?.concluiuEtapa ? 'Etapa Finalizada!' : `+${etapaRecemConcluida?.qtdBoas} un apontadas`}
                                  </motion.span>
                                )}
                              </AnimatePresence>
                            </motion.button>
                          );
                        })}
                      </div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          );
        })()}
      </div>

      </>
      )}

      {abaTerminal === 'paradas' && (
      <>
      {/* Painel 3: Gestão de Paradas de Máquina (Andon / Stoppage Management) */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-red-200 dark:border-red-950 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-red-100 dark:border-red-950 mb-4">
          <div>
            <h3 className="text-base font-bold text-red-700 dark:text-red-400 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-500" />
              <span>Gestão de Paradas de Máquina (Andon)</span>
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Acione paradas para alertar manutenção, logística ou liderança e pausar o OEE da máquina.
            </p>
          </div>

          <span className="text-xs px-2.5 py-1 rounded-full bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300 font-bold self-start sm:self-auto">
            {paradasAtivas.length} Máquina(s) Parada(s)
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Formulário para Disparar Parada */}
          <form onSubmit={handleDispararParada} className="space-y-3 bg-red-50/50 dark:bg-red-950/20 p-4 rounded-xl border border-red-100 dark:border-red-900/40">
            <h4 className="text-xs font-bold text-red-900 dark:text-red-300 uppercase tracking-wider">
              Disparar Nova Parada
            </h4>
            {erroParada && (
              <div className="p-2 rounded-lg bg-red-100 dark:bg-red-950/60 border border-red-300 dark:border-red-800 text-[11px] text-red-800 dark:text-red-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{erroParada}</span>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Máquina a Interromper *
              </label>
              <select
                value={paradaMaquinaCodigo}
                onChange={(e) => setParadaMaquinaCodigo(e.target.value)}
                className="w-full text-xs p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-red-500"
                required
              >
                <option value="">-- Selecione a Máquina --</option>
                {centros.map((c) => (
                  <option key={c.id} value={c.codigo}>
                    {c.codigo} - {c.nome}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Motivo da Interrupção *
              </label>
              <select
                value={paradaMotivo}
                onChange={(e) => setParadaMotivo(e.target.value as any)}
                className="w-full text-xs p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-red-500"
              >
                <option value="Falta de Matéria-Prima">Falta de Matéria-Prima</option>
                <option value="Quebra de Ferramenta / Componente">Quebra de Ferramenta / Componente</option>
                <option value="Setup / Troca de Dispositivo">Setup / Troca de Dispositivo</option>
                <option value="Manutenção Preventiva">Manutenção Preventiva</option>
                <option value="Aguardando Inspeção de Qualidade">Aguardando Inspeção de Qualidade</option>
                <option value="Outro">Outro Motivo</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Observações Adicionais
              </label>
              <input
                type="text"
                placeholder="Ex: Quebra da pastilha de corte ou vazamento"
                value={paradaObs}
                onChange={(e) => setParadaObs(e.target.value)}
                className="w-full text-xs p-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-red-500"
              />
            </div>

            <button
              type="submit"
              className="w-full py-2 px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-xs hover:shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Registrar Parada Imediata</span>
            </button>
          </form>

          {/* Lista de Paradas Ativas no Chão de Fábrica */}
          <div className="lg:col-span-2 space-y-2.5">
            <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-2">
              Máquinas Interrompidas Atualmente
            </h4>

            {paradasAtivas.length === 0 ? (
              <div className="p-6 text-center border border-dashed border-emerald-300 dark:border-emerald-900 rounded-xl bg-emerald-50/40 dark:bg-emerald-950/10 text-emerald-700 dark:text-emerald-400 text-xs font-medium flex items-center justify-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span>Excelente! Nenhuma máquina com parada ativa neste momento. Parque 100% operacional.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {paradasAtivas.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-lg border border-red-300 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-xs text-red-800 dark:text-red-300">
                          {p.codigoMaquina}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          • {p.motivo}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-200 dark:bg-red-900 text-red-800 dark:text-red-200 font-mono font-bold">
                          {formatarDuracao(p.dataHoraInicio)}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        Acionado por {p.operadorNome} às {new Date(p.dataHoraInicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        {p.observacoes ? ` — "${p.observacoes}"` : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setParadaParaRetomar(p)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs hover:shadow-md transition-all flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <Wrench className="w-3.5 h-3.5" />
                      <span>Retomar Produção</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      </>
      )}

      {abaTerminal === 'historico' && (
      <>
      {/* Histórico do Dia do Operador */}
      <div className="bg-white dark:bg-slate-900 rounded-xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
          <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <span>Histórico de Apontamentos Realizados Hoje ({operadorAtivo.nome})</span>
          </h3>
          <span className="text-xs text-slate-400 font-medium">
            Total apontado: {totalProduzidoHoje} peças boas
          </span>
        </div>

        {historicoHoje.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6">
            Nenhum apontamento finalizado hoje para este operador.
          </p>
        ) : (
          <>
          <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
            {historicoHoje.map((item) => (
              <div
                key={item.id}
                className={`py-3 px-1 space-y-1 ${
                  etapaRecemConcluida?.apontamentoId === item.id ? 'bg-emerald-500/10 rounded-lg' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-800 dark:text-slate-200">
                    {item.numOp} · Etapa {item.numeroEtapa}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      item.validacaoStatus === 'Pendente'
                        ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        : item.validacaoStatus === 'Rejeitado'
                        ? 'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                        : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {item.validacaoStatus === 'Pendente'
                      ? 'Pendente Supervisão'
                      : item.validacaoStatus === 'Rejeitado'
                      ? 'Rejeitado'
                      : 'Fechado'}
                  </span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">{item.descricaoEtapa}</div>
                <div className="text-xs text-slate-500">
                  <span className="font-mono">{item.codigoMaquina}</span>
                  {' · '}
                  {new Date(item.dataHoraInicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  {item.dataHoraFim
                    ? ` às ${new Date(item.dataHoraFim).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
                    : ''}
                  {' · '}
                  <strong className="text-emerald-600 dark:text-emerald-400">{item.qtdBoas} boas</strong>
                  {' · '}
                  <strong className="text-red-600 dark:text-red-400">{item.refugo || 0} refugo</strong>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase text-[10px]">
                  <th className="py-2.5 px-3">OP</th>
                  <th className="py-2.5 px-3">Etapa</th>
                  <th className="py-2.5 px-3">Máquina</th>
                  <th className="py-2.5 px-3 text-right">Peças Boas</th>
                  <th className="py-2.5 px-3 text-right">Refugo</th>
                  <th className="py-2.5 px-3">Horário</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                <AnimatePresence initial={false}>
                  {historicoHoje.map((item) => {
                    const recemAdicionado = etapaRecemConcluida?.apontamentoId === item.id;
                    return (
                      <motion.tr
                        key={item.id}
                        initial={{ opacity: 0, y: -10, backgroundColor: 'rgba(16, 185, 129, 0.22)' }}
                        animate={{
                          opacity: 1,
                          y: 0,
                          backgroundColor: recemAdicionado ? 'rgba(16, 185, 129, 0.12)' : 'rgba(16, 185, 129, 0)',
                        }}
                        transition={{ duration: 0.45 }}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      >
                        <td className="py-2.5 px-3 font-bold text-slate-800 dark:text-slate-200">{item.numOp}</td>
                        <td className="py-2.5 px-3">{item.descricaoEtapa} (Etapa {item.numeroEtapa})</td>
                        <td className="py-2.5 px-3 font-mono">{item.codigoMaquina}</td>
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                          {item.qtdBoas} un
                        </td>
                        <td className="py-2.5 px-3 text-right text-red-600 dark:text-red-400 font-semibold">
                          {item.refugo > 0 ? `${item.refugo} un` : '0'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400">
                          {new Date(item.dataHoraInicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                          {item.dataHoraFim ? ` ➔ ${new Date(item.dataHoraFim).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : ''}
                        </td>
                        <td className="py-2.5 px-3">
                          {item.validacaoStatus === 'Pendente' ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                              Pendente Supervisão
                            </span>
                          ) : item.validacaoStatus === 'Rejeitado' ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300">
                              Rejeitado
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400">
                              Fechado
                            </span>
                          )}
                        </td>
                      </motion.tr>
                    );
                  })}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      </>
      )}

      {/* Modal / Dialog de Fechamento de Apontamento com Validações MES */}
      <AnimatePresence>
        {apontamentoParaFechar && (() => {
          const limite = getLimiteMaximoParaApontamento(apontamentoParaFechar);
          const totalApontando = qtdBoasInput + refugoInput;
          const opObj = ordens.find((o) => o.id === apontamentoParaFechar.numOp);
          const etapasArr = opObj?.etapas || [];
          const idxEtapa = etapasArr.findIndex((e) => e.numeroEtapa === apontamentoParaFechar.numeroEtapa);
          const boasJaConcluidasEtapa = apontamentos.filter(
            (a) =>
              a.numOp === apontamentoParaFechar.numOp &&
              a.numeroEtapa === apontamentoParaFechar.numeroEtapa &&
              a.status === 'Concluido' &&
              a.validacaoStatus !== 'Rejeitado' &&
              a.id !== apontamentoParaFechar.id
          ).reduce((acc, a) => acc + (a.qtdBoas || 0), 0);

          const maxBoasPermitidas = idxEtapa <= 0
            ? Math.max(0, (opObj?.quantidade || 0) - boasJaConcluidasEtapa)
            : limite.maximo;

          // Botões rápidos: na 1ª etapa o teto inclui tolerância de refugo; as peças
          // boas nunca passam do que falta da meta da OP.
          const qtdConcluir = Math.max(0, Math.min(maxBoasPermitidas, limite.maximo));

          const excedeuLimite = idxEtapa <= 0
            ? qtdBoasInput > maxBoasPermitidas
            : totalApontando > limite.maximo;

          const refugoSemMotivo = refugoInput > 0 && !motivoRefugoInput.trim();
          const invalidoSemPecas = false; // Permitir apontar 0 peças se necessário

          return (
            <motion.div
              key="modal-fechar-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
            >
              <motion.div
                key="modal-fechar-box"
                initial={{ opacity: 0, scale: 0.94, y: 14 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.92, y: -12 }}
                transition={{ type: 'spring', stiffness: 360, damping: 26 }}
                className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 text-slate-800 dark:text-slate-100 max-h-[90vh] overflow-y-auto"
              >
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 mb-4">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                  <h3 className="text-base font-bold">
                    Fechar Apontamento — {apontamentoParaFechar.numOp}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setApontamentoParaFechar(null)}
                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Informações da Operação & Limites Industriais */}
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-xl mb-4 text-xs space-y-2 border border-slate-200 dark:border-slate-700/60">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Etapa do Roteiro:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    Etapa {apontamentoParaFechar.numeroEtapa} — {apontamentoParaFechar.descricaoEtapa}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Máquina / Posto:</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {apontamentoParaFechar.codigoMaquina} (Duração: {formatarDuracao(apontamentoParaFechar.dataHoraInicio)})
                  </span>
                </div>

                {/* Banner de Teto Máximo Liberado */}
                <div className="pt-2 mt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between bg-emerald-50/50 dark:bg-emerald-950/20 p-2 rounded-lg">
                  <div>
                    <span className="font-bold text-emerald-800 dark:text-emerald-300 block">
                      Teto Máximo Permitido: {limite.maximo} un
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                      Regra de Chão de Fábrica: {limite.origem}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setQtdBoasInput(qtdConcluir);
                      setRefugoInput(0);
                    }}
                    className="text-[10px] px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer transition-colors"
                  >
                    Sugerir Máx ({qtdConcluir})
                  </button>
                </div>
              </div>

              {/* Alerta de Violação de Quantidade Excedente */}
              {excedeuLimite && (
                <div className="p-3 mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-900 text-xs text-red-800 dark:text-red-300 flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                  <div>
                    <span className="font-bold">Regra de Apontamento Violada:</span>
                    <p className="mt-0.5 text-[11px] text-red-700 dark:text-red-400">
                      A soma apontada ({totalApontando} un) excede o saldo liberado pela etapa anterior ({limite.maximo} un).
                      O chão de fábrica não pode processar quantidade superior à liberada pela etapa precedente!
                    </p>
                  </div>
                </div>
              )}

              {/* Alerta de erro inline do fechamento */}
              {erroFechamento && (
                <div className="p-3 mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-900 text-xs text-red-800 dark:text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{erroFechamento}</span>
                </div>
              )}

              <form onSubmit={handleConfirmarFechamento} className="space-y-4">
                {/* Botões de Ação Rápida em 1 Clique */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setQtdBoasInput(qtdConcluir);
                      setRefugoInput(0);
                    }}
                    className="flex-1 min-h-[44px] px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all"
                  >
                    <Check className="w-4 h-4" />
                    <span>Concluir 100% ({qtdConcluir} un)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQtdBoasInput(0);
                      setRefugoInput(0);
                    }}
                    className="min-h-[44px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold text-xs cursor-pointer active:scale-95"
                  >
                    Zerar
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-emerald-700 dark:text-emerald-400 mb-1">
                      Peças Boas Aprovadas *
                    </label>
                    <input
                      type="number"
                      min="0"
                      max={limite.maximo}
                      value={qtdBoasInput}
                      onChange={(e) => setQtdBoasInput(Math.max(0, parseInt(e.target.value) || 0))}
                      className="w-full text-lg font-mono font-bold tabular-nums min-h-[48px] p-2.5 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 outline-none focus:ring-2 focus:ring-emerald-500 text-center"
                      required
                    />
                    <div className="grid grid-cols-4 gap-1.5 mt-2">
                      {[-5, -1, 1, 5].map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() =>
                            setQtdBoasInput((v) =>
                              Math.min(limite.maximo, Math.max(0, v + delta))
                            )
                          }
                          className="min-h-[46px] rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-sm font-mono font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/60 active:scale-95 cursor-pointer transition-all shadow-xs flex items-center justify-center"
                        >
                          {delta > 0 ? `+${delta}` : delta}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-red-700 dark:text-red-400 mb-1">
                      Peças Refugadas
                    </label>
                    <input
                      type="number"
                      min="0"
                      max={limite.maximo}
                      value={refugoInput}
                      onChange={(e) => setRefugoInput(Math.max(0, parseInt(e.target.value) || 0))}
                      className="w-full text-lg font-mono font-bold tabular-nums min-h-[48px] p-2.5 rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-slate-800 text-red-600 dark:text-red-400 outline-none focus:ring-2 focus:ring-red-500 text-center"
                    />
                    <div className="grid grid-cols-4 gap-1.5 mt-2">
                      {[-5, -1, 1, 5].map((delta) => (
                        <button
                          key={delta}
                          type="button"
                          onClick={() =>
                            setRefugoInput((v) =>
                              Math.min(limite.maximo, Math.max(0, v + delta))
                            )
                          }
                          className="min-h-[46px] rounded-lg border border-red-300 dark:border-red-800 bg-red-50/80 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-sm font-mono font-bold hover:bg-red-100 dark:hover:bg-red-900/60 active:scale-95 cursor-pointer transition-all shadow-xs flex items-center justify-center"
                        >
                          {delta > 0 ? `+${delta}` : delta}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Resumo da soma atual */}
                <div className="flex items-center justify-between text-[11px] px-1 text-slate-500 dark:text-slate-400">
                  <span>Total apontado nesta baixa:</span>
                  <span className={`font-mono font-bold ${excedeuLimite ? 'text-red-600' : 'text-slate-700 dark:text-slate-300'}`}>
                    {totalApontando} de {limite.maximo} peças permitidas
                  </span>
                </div>

                {/* Campo e Categorias de Refugo (Obrigatório se refugo > 0) */}
                {refugoInput > 0 && (
                  <div className="space-y-2 p-3 bg-red-50/50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 rounded-xl">
                    <label className="block text-xs font-bold text-red-800 dark:text-red-300">
                      Motivo / Causa da Não-Conformidade * <span className="text-[10px] font-normal text-red-600">(Obrigatório no MES)</span>
                    </label>

                    {/* Chips de Motivos Padronizados */}
                    <div className="flex flex-wrap gap-1.5">
                      {MOTIVOS_REFUGO_PADRAO.map((motivo) => (
                        <button
                          key={motivo}
                          type="button"
                          onClick={() => setMotivoRefugoInput(motivo)}
                          className={`text-[10px] px-2 py-1 rounded-md border transition-all cursor-pointer ${
                            motivoRefugoInput === motivo
                              ? 'bg-red-600 text-white border-red-600 font-bold shadow-xs'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-red-400'
                          }`}
                        >
                          {motivo}
                        </button>
                      ))}
                    </div>

                    <input
                      type="text"
                      placeholder="Selecione acima ou digite detalhadamente o motivo..."
                      value={motivoRefugoInput}
                      onChange={(e) => setMotivoRefugoInput(e.target.value)}
                      className="w-full text-xs p-2.5 rounded-lg border border-red-300 dark:border-red-900 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-red-500 min-h-[44px]"
                      required
                    />
                  </div>
                )}

                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setApontamentoParaFechar(null)}
                    className="min-h-[48px] flex-1 py-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer active:scale-95"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || invalidoSemPecas || excedeuLimite || refugoSemMotivo}
                    className="min-h-[48px] flex-1 py-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold shadow-md hover:shadow-lg transition-all cursor-pointer active:scale-95 flex items-center justify-center gap-2"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{isSubmitting ? 'Salvando...' : 'Confirmar e Baixar Saldo'}</span>
                  </button>
                </div>
              </form>
              </motion.div>
            </motion.div>
          );
        })()}
      </AnimatePresence>
      <BarcodeScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        titulo="Leitor QR / Código de Barras (MES)"
        subtitulo="Leia crachá do operador, Ficha de OP, Etapa ou Máquina"
        onDetected={handleCodigoLido}
      />

      <DesenhoViewerModal
        isOpen={desenhoParaVisualizar !== null}
        onClose={() => setDesenhoParaVisualizar(null)}
        desenho={desenhoParaVisualizar?.desenho || null}
        produtoNome={desenhoParaVisualizar?.produtoNome}
        numeroDesenho={desenhoParaVisualizar?.numeroDesenho}
      />

      <RetomarParadaModal
        parada={paradaParaRetomar}
        minMinutosComentario={parametrosSistema?.comentarioParadaMin ?? 15}
        onClose={() => setParadaParaRetomar(null)}
        onConfirmar={onRetomarParada}
        isSubmitting={isSubmitting}
      />
    </div>
  );
};
