import React, { useEffect, useState } from 'react';
import {
  Printer,
  FileDown,
  CheckCircle2,
  Clock,
  Layers,
  AlertTriangle,
  Package,
  Lock,
  QrCode,
  GitBranch,
  FileText,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { OrdemProducao, ApontamentoMES, DesenhoAnexo } from '../types';
import { buildQrEtapa, buildQrOp, formatarDesenho, parseScanCode, resumoExecucaoOp, rotuloStatusOrdem } from '../domain';
import { QrCodeImg } from './QrCodeImg';
import { BarcodeScannerModal } from './modals/BarcodeScannerModal';
import { DesenhoViewerModal } from './modals/DesenhoViewerModal';

interface Props {
  ordens: OrdemProducao[];
  apontamentos: ApontamentoMES[];
  desenhos?: DesenhoAnexo[];
  opInicialId?: string;
}

export const ConsultaOPView: React.FC<Props> = ({
  ordens,
  apontamentos,
  desenhos = [],
  opInicialId,
}) => {
  const [opSelecionadaId, setOpSelecionadaId] = useState<string>(opInicialId || ordens[0]?.id || '');
  const [modalImprimirOpen, setModalImprimirOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [desenhoViewerOpen, setDesenhoViewerOpen] = useState(false);
  const [avisoCsv, setAvisoCsv] = useState<string | null>(null);
  const [verFilhas, setVerFilhas] = useState(false);

  useEffect(() => {
    if (opInicialId) {
      setOpSelecionadaId(opInicialId);
    }
  }, [opInicialId]);

  const opAtual = ordens.find((o) => o.id === opSelecionadaId) || ordens[0];
  const opPai = opAtual?.opPaiId ? ordens.find((o) => o.id === opAtual.opPaiId) : undefined;
  const opsFilhas = opAtual ? ordens.filter((o) => o.opPaiId === opAtual.id) : [];

  const desenhoOP = opAtual
    ? desenhos.find((d) => d.opId === opAtual.id) ||
      (opAtual.produtoId ? desenhos.find((d) => d.produtoId === opAtual.produtoId) : undefined)
    : undefined;

  const apontamentosOP = apontamentos.filter(
    (a) => a.numOp === opAtual?.id && a.status === 'Concluido' && a.qtdBoas !== null
  );
  const apontamentosValidos = apontamentosOP.filter((a) => a.validacaoStatus !== 'Rejeitado');

  const resumoPecas = opAtual ? resumoExecucaoOp(opAtual, apontamentos) : null;
  const totalProduzido = resumoPecas?.pecasBoas ?? 0;
  const totalRefugo = resumoPecas?.refugo ?? 0;
  const pecasEmProcesso = resumoPecas?.emProcesso ?? 0;
  const taxaAproveitamento = resumoPecas?.rendimento ?? null;

  const exportarCSVOP = () => {
    if (!opAtual || apontamentosOP.length === 0) {
      setAvisoCsv('Nenhum apontamento concluído para exportar nesta OP.');
      return;
    }
    setAvisoCsv(null);

    let csv = 'OP,Etapa,Descricao,Operador,Maquina,Pecas_Boas,Refugo,Data_Inicio,Data_Fim\n';
    apontamentosOP.forEach((a) => {
      csv += `${a.numOp},${a.numeroEtapa},"${a.descricaoEtapa}","${a.operadorNome} (${a.operadorMatricula})",${a.codigoMaquina},${a.qtdBoas},${a.refugo},${a.dataHoraInicio},${a.dataHoraFim || ''}\n`;
    });

    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apontamentos_${opAtual.id}_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImprimir = () => {
    window.print();
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho e Seletor de OP */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            Consulta & Rastreabilidade de OP
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Histórico completo de apontamentos, saldo de etapas e folha de processo do chão de fábrica
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <label className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Selecionar OP:
          </label>
          <select
            value={opSelecionadaId}
            onChange={(e) => setOpSelecionadaId(e.target.value)}
            className="text-xs font-bold px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none focus:border-amber-500 min-w-[200px]"
          >
            {ordens.map((o) => (
              <option key={o.id} value={o.id}>
                {o.id} - {o.produto} ({rotuloStatusOrdem(o.status)})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            title="Ler QR Code ou código de barras de uma OP"
          >
            <QrCode className="w-4 h-4 text-amber-500" />
            <span>Bipar OP</span>
          </button>

          {desenhoOP && (
            <button
              type="button"
              onClick={() => setDesenhoViewerOpen(true)}
              className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              title="Visualizar Desenho Técnico anexo (PDF / Imagem)"
            >
              <FileText className="w-4 h-4" />
              <span>Desenho Técnico</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setModalImprimirOpen(true)}
            className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs hover:shadow-md transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            title="Imprimir folha de processo da OP com QR Codes"
          >
            <Printer className="w-4 h-4" />
            <span>Ficha de Fabricação</span>
          </button>
        </div>
      </div>

      {avisoCsv && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{avisoCsv}</span>
          </div>
          <button
            type="button"
            onClick={() => setAvisoCsv(null)}
            className="text-[11px] font-bold underline cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {opAtual ? (
        <>
          {/* Informações Gerais da OP */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800 mb-5">
              <div>
                <div className="flex items-center gap-3">
                  <span className="text-xl font-black text-slate-900 dark:text-white">
                    {opAtual.id}
                  </span>
                  <span className="text-base font-bold text-slate-700 dark:text-slate-200">
                    {opAtual.produto}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider ${
                      opAtual.status === 'concluido'
                        ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                        : opAtual.status === 'producao'
                        ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                        : opAtual.status === 'teste'
                        ? 'bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {rotuloStatusOrdem(opAtual.status)}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Desenho Técnico: <strong className="text-slate-700 dark:text-slate-300">{formatarDesenho(opAtual.numeroDesenho, opAtual.revisaoDesenho)}</strong> · Série: {opAtual.serie} · Início: {opAtual.dataInicio}
                </p>

                {(opPai || opsFilhas.length > 0) && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300">
                      <GitBranch className="w-3.5 h-3.5 text-amber-500" />
                      Rastreabilidade Multinível:
                    </span>
                    {opPai && (
                      <button
                        type="button"
                        onClick={() => setOpSelecionadaId(opPai.id)}
                        className="px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 font-mono font-bold hover:underline cursor-pointer"
                      >
                        OP Pai: {opPai.id} ({opPai.produto})
                      </button>
                    )}
                    {opsFilhas.map((filha) => (
                      <button
                        key={filha.id}
                        type="button"
                        onClick={() => setOpSelecionadaId(filha.id)}
                        className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-mono font-semibold hover:underline cursor-pointer"
                      >
                        Filha {filha.id} · {filha.produto} ({filha.status})
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <div className="text-2xl font-black font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {opAtual.progresso}%
                  </div>
                  <div className="text-[11px] text-slate-400 font-medium">Progresso da OP</div>
                </div>
                <QrCodeImg value={buildQrOp(opAtual.id)} size={68} label={opAtual.id} />
              </div>
            </div>

            {/* Grid de Resumo */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800">
                <span className="text-[11px] text-slate-400 font-semibold uppercase">Meta Total</span>
                <p className="text-lg font-bold text-slate-800 dark:text-slate-100 mt-0.5">
                  {opAtual.quantidade} peças
                </p>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800">
                <span className="text-[11px] text-slate-400 font-semibold uppercase">Peças Prontas</span>
                <p className="text-lg font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                  {totalProduzido} un
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {pecasEmProcesso > 0 ? `+ ${pecasEmProcesso} em processo` : 'saíram da última etapa'}
                </p>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800">
                <span className="text-[11px] text-slate-400 font-semibold uppercase">Refugo Total</span>
                <p className="text-lg font-bold text-red-600 dark:text-red-400 mt-0.5">
                  {totalRefugo} un
                </p>
              </div>

              <div className="p-3 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800">
                <span className="text-[11px] text-slate-400 font-semibold uppercase">Rendimento / Yield</span>
                <p className="text-lg font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                  {taxaAproveitamento === null ? '—' : `${taxaAproveitamento}%`}
                </p>
              </div>
            </div>
          </div>

          {/* Status das OPs filhas */}
          {opsFilhas.length > 0 && (() => {
            const contagem = {
              concluido: opsFilhas.filter((f) => f.status === 'concluido').length,
              producao: opsFilhas.filter((f) => f.status === 'producao').length,
            };
            const outras = opsFilhas.length - contagem.concluido - contagem.producao;
            return (
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
                <button
                  type="button"
                  onClick={() => setVerFilhas((v) => !v)}
                  aria-expanded={verFilhas}
                  className="w-full flex items-center justify-between gap-3 p-5 text-left cursor-pointer"
                >
                  <div>
                    <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                      <GitBranch className="w-5 h-5 text-amber-500" />
                      Status das OPs filhas ({opsFilhas.length})
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {contagem.concluido} concluída(s) · {contagem.producao} em produção · {outras} aguardando
                    </p>
                  </div>
                  {verFilhas ? (
                    <ChevronDown className="w-5 h-5 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-5 h-5 text-slate-400 shrink-0" />
                  )}
                </button>
                {verFilhas && (
                  <div className="px-5 pb-5 grid grid-cols-1 gap-3 md:grid-cols-2">
                    {opsFilhas.map((filha) => {
                      const r = resumoExecucaoOp(filha, apontamentos);
                      const pct = Math.max(0, Math.min(100, filha.progresso || 0));
                      return (
                        <button
                          key={filha.id}
                          type="button"
                          onClick={() => {
                            setOpSelecionadaId(filha.id);
                            setVerFilhas(false);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          className="w-full min-w-0 text-left p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 hover:border-amber-400 cursor-pointer"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-mono font-bold text-amber-700 dark:text-amber-400 text-sm">{filha.id}</div>
                              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">{filha.produto}</div>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                                filha.status === 'concluido'
                                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                                  : filha.status === 'producao'
                                  ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                                  : filha.status === 'teste'
                                  ? 'bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300'
                                  : 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {filha.status}
                            </span>
                          </div>
                          <div className="mt-2.5 flex items-center gap-2">
                            <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-amber-500'}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="text-xs font-bold font-mono tabular-nums text-slate-700 dark:text-slate-200 w-10 text-right">{pct}%</span>
                          </div>
                          <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                            <div>
                              <div className="text-slate-400 uppercase font-semibold text-[10px]">Prontas</div>
                              <div className="font-bold text-emerald-600 dark:text-emerald-400">{r.pecasBoas}/{filha.quantidade}</div>
                            </div>
                            <div>
                              <div className="text-slate-400 uppercase font-semibold text-[10px]">Refugo</div>
                              <div className={`font-bold ${r.refugo > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-600 dark:text-slate-300'}`}>{r.refugo}</div>
                            </div>
                            <div>
                              <div className="text-slate-400 uppercase font-semibold text-[10px]">Etapas</div>
                              <div className="font-bold text-slate-700 dark:text-slate-200">{r.etapasConcluidas}/{r.totalEtapas}</div>
                            </div>
                          </div>
                          {r.etapaAtual && filha.status !== 'concluido' && (
                            <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              Etapa atual: <span className="font-semibold text-slate-700 dark:text-slate-300">{r.etapaAtual}</span>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Matérias-Primas & Insumos Alocados (BoM) */}
          {opAtual.reservasMaterial && opAtual.reservasMaterial.length > 0 && (
            <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                  <Package className="w-5 h-5 text-amber-500" />
                  <span>Matérias-Primas & Insumos Alocados (BoM)</span>
                </h3>
                <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5" />
                  Status Estoque: {opAtual.statusEstoque || 'Liberado'}
                </span>
              </div>

              <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {opAtual.reservasMaterial.map((res, i) => (
                  <div key={i} className="py-3 space-y-1.5">
                    <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">{res.materialNome}</div>
                    {res.detalheCalculo && (
                      <div className="text-[11px] text-amber-700 dark:text-amber-400 font-mono">{res.detalheCalculo}</div>
                    )}
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500">
                        Necessário{' '}
                        <strong className="font-mono text-slate-700 dark:text-slate-300">
                          {(Math.round(res.quantidadeNecessaria * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                        </strong>
                        {' · '}Reservado{' '}
                        <strong className="font-mono text-emerald-600 dark:text-emerald-400">
                          {(Math.round(res.quantidadeReservada * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                        </strong>
                      </span>
                      {res.atendido ? (
                        <span className="shrink-0 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                          Atendido
                        </span>
                      ) : (
                        <span className="shrink-0 px-2 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">
                          Faltam {(Math.round(res.faltante * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase text-[10px]">
                      <th className="py-2.5 px-3">Item / Insumo</th>
                      <th className="py-2.5 px-3 text-center">Qtd Necessária (Lote)</th>
                      <th className="py-2.5 px-3 text-center">Qtd Reservada</th>
                      <th className="py-2.5 px-3 text-right">Status da Reserva</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {opAtual.reservasMaterial.map((res, i) => (
                      <tr key={i} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <td className="py-2.5 px-3 font-semibold text-slate-800 dark:text-slate-100">
                          <div>{res.materialNome}</div>
                          {res.detalheCalculo && (
                            <div className="text-[10px] font-normal text-amber-700 dark:text-amber-400 font-mono mt-0.5">
                              {res.detalheCalculo}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-700 dark:text-slate-300">
                          {(Math.round(res.quantidadeNecessaria * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-emerald-600 dark:text-emerald-400 font-bold">
                          {(Math.round(res.quantidadeReservada * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {res.atendido ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                              <CheckCircle2 className="w-3 h-3" /> 100% Atendido
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">
                              <AlertTriangle className="w-3 h-3" /> Faltam {(Math.round(res.faltante * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Etapas de Execução do Roteiro */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-xs">
            <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2 mb-4">
              <Layers className="w-5 h-5 text-amber-500" />
              <span>Etapas de Execução da OP</span>
            </h3>

            {opAtual.etapas && opAtual.etapas.length > 0 ? (
              <>
              <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {opAtual.etapas.map((et) => (
                  <div key={et.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        Etapa {et.numeroEtapa} · <span className="font-mono">{et.codigoMaquinaPadrao}</span>
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          et.statusExecucao === 'Concluída'
                            ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                            : et.statusExecucao === 'Em Execução'
                            ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {et.statusExecucao}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">{et.descricaoEtapa}</div>
                    <div className="text-xs text-slate-500">
                      Ciclo {et.tempoCicloMinutos} min · Saldo{' '}
                      <strong
                        className={
                          et.saldoResidual === 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }
                      >
                        {et.saldoResidual} un
                      </strong>
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase text-[10px]">
                      <th className="py-2.5 px-3">Etapa</th>
                      <th className="py-2.5 px-3">Descrição da Operação</th>
                      <th className="py-2.5 px-3">Máquina Padrão</th>
                      <th className="py-2.5 px-3 text-right">Tempo Ciclo</th>
                      <th className="py-2.5 px-3 text-right">Saldo Residual</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {opAtual.etapas.map((et) => (
                      <tr key={et.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <td className="py-3 px-3 font-bold text-slate-700 dark:text-slate-300">
                          Etapa {et.numeroEtapa}
                        </td>
                        <td className="py-3 px-3 font-semibold text-slate-800 dark:text-slate-100">
                          {et.descricaoEtapa}
                        </td>
                        <td className="py-3 px-3 font-mono font-medium">{et.codigoMaquinaPadrao}</td>
                        <td className="py-3 px-3 text-right text-slate-500">{et.tempoCicloMinutos} min</td>
                        <td className="py-3 px-3 text-right font-bold">
                          <span
                            className={
                              et.saldoResidual === 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }
                          >
                            {et.saldoResidual} un
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                              et.statusExecucao === 'Concluída'
                                ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                                : et.statusExecucao === 'Em Execução'
                                ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {et.statusExecucao}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            ) : (
              <p className="text-xs text-slate-400 py-4">Nenhuma etapa individual cadastrada nesta OP.</p>
            )}
          </div>

          {/* Tabela de Apontamentos de Chão de Fábrica */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 border border-slate-200 dark:border-slate-800 shadow-xs">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 mb-4">
              <h3 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Clock className="w-5 h-5 text-blue-500" />
                <span>Apontamentos Realizados pelos Operadores</span>
              </h3>

              {apontamentosOP.length > 0 && (
                <button
                  type="button"
                  onClick={exportarCSVOP}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  <span>Exportar CSV</span>
                </button>
              )}
            </div>

            {apontamentosOP.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                Nenhum apontamento finalizado registrado para esta OP até o momento.
              </p>
            ) : (
              <>
              <div className="sm:hidden divide-y divide-slate-100 dark:divide-slate-800">
                {apontamentosOP.map((a) => (
                  <div key={a.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-500">
                        {new Date(a.dataHoraInicio).toLocaleDateString('pt-BR')}{' '}
                        {new Date(a.dataHoraInicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span
                        className={`font-semibold ${
                          a.validacaoStatus === 'Pendente'
                            ? 'text-amber-600 dark:text-amber-400'
                            : a.validacaoStatus === 'Rejeitado'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {a.validacaoStatus === 'Pendente' ? 'Pendente' : a.validacaoStatus === 'Rejeitado' ? 'Rejeitado' : 'Aprovado'}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                      Etapa {a.numeroEtapa} - {a.descricaoEtapa}
                    </div>
                    <div className="text-xs text-slate-500">
                      {a.operadorNome} #{a.operadorMatricula} · <span className="font-mono">{a.codigoMaquina}</span>
                    </div>
                    <div className="text-xs">
                      <strong className="text-emerald-600 dark:text-emerald-400">{a.qtdBoas} boas</strong>
                      {' · '}
                      <strong className="text-red-600">{a.refugo || 0} refugo</strong>
                      {(a.justificativaSupervisor || a.motivoRefugo) && (
                        <span className="text-slate-400 italic"> · {a.justificativaSupervisor || a.motivoRefugo}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 uppercase text-[10px]">
                      <th className="py-2.5 px-3">Data / Hora</th>
                      <th className="py-2.5 px-3">Operador</th>
                      <th className="py-2.5 px-3">Etapa</th>
                      <th className="py-2.5 px-3">Máquina</th>
                      <th className="py-2.5 px-3 text-right">Peças Boas</th>
                      <th className="py-2.5 px-3 text-right">Refugo</th>
                      <th className="py-2.5 px-3">Validação</th>
                      <th className="py-2.5 px-3">Observações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {apontamentosOP.map((a) => (
                      <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                        <td className="py-2.5 px-3 font-mono text-slate-500">
                          {new Date(a.dataHoraInicio).toLocaleDateString('pt-BR')}{' '}
                          {new Date(a.dataHoraInicio).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                        </td>
                        <td className="py-2.5 px-3 font-medium">
                          {a.operadorNome} <span className="text-slate-400 font-normal">#{a.operadorMatricula}</span>
                        </td>
                        <td className="py-2.5 px-3">Etapa {a.numeroEtapa} - {a.descricaoEtapa}</td>
                        <td className="py-2.5 px-3 font-mono font-bold text-slate-700 dark:text-slate-300">{a.codigoMaquina}</td>
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                          {a.qtdBoas} un
                        </td>
                        <td className="py-2.5 px-3 text-right text-red-600 font-semibold font-mono tabular-nums">
                          {a.refugo > 0 ? `${a.refugo} un` : '0'}
                        </td>
                        <td className="py-2.5 px-3 font-semibold">
                          {a.validacaoStatus === 'Pendente' ? (
                            <span className="text-amber-600 dark:text-amber-400">Pendente</span>
                          ) : a.validacaoStatus === 'Rejeitado' ? (
                            <span className="text-red-600 dark:text-red-400">Rejeitado</span>
                          ) : (
                            <span className="text-emerald-600 dark:text-emerald-400">Aprovado</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-400 italic">
                          {a.justificativaSupervisor || a.motivoRefugo || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
        </>
      ) : (
        <p className="text-center py-10 text-slate-400">Selecione uma Ordem de Produção acima.</p>
      )}

      {/* Modal / Visualização de Impressão da Ficha de Produção */}
      {modalImprimirOpen && opAtual && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/70 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalImprimirOpen(false);
          }}
        >
          <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto bg-white rounded-2xl shadow-2xl p-4 sm:p-8 text-black font-mono">
            {/* Cabeçalho da Ordem */}
            <div className="border-b-2 border-black pb-4 text-center">
              <h1 className="text-lg sm:text-2xl font-black uppercase tracking-wider">CASILLAS FÁBRICA - MES / PCP</h1>
              <h2 className="text-sm sm:text-base font-bold mt-1 text-slate-800">ORDEM DE PRODUÇÃO & FICHA DE CHÃO DE FÁBRICA</h2>
              <p className="text-[11px] sm:text-xs text-slate-600 mt-1">
                Documento de rastreabilidade de processo para fabricação mecânica e hidráulica
              </p>
            </div>

            {/* Dados Principais + QR Code da OP */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 py-4 sm:py-5 border-b border-black text-[11px] sm:text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 flex-1 w-full">
                <div>
                  <p><strong>Nº DA ORDEM (OP):</strong> {opAtual.id}</p>
                  <p className="mt-1"><strong>PRODUTO:</strong> {opAtual.produto}</p>
                  <p className="mt-1"><strong>DESENHO Nº:</strong> {formatarDesenho(opAtual.numeroDesenho, opAtual.revisaoDesenho)}</p>
                  <p className="mt-1"><strong>SÉRIE TÉCNICA:</strong> {opAtual.serie}</p>
                  {opPai && (
                    <p className="mt-1"><strong>OP PAI (MONTAGEM):</strong> {opPai.id} - {opPai.produto}</p>
                  )}
                  {opsFilhas.length > 0 && (
                    <p className="mt-1">
                      <strong>OPs FILHAS:</strong> {opsFilhas.map((f) => `${f.id} (${f.produto})`).join(', ')}
                    </p>
                  )}
                </div>
                <div>
                  <p><strong>QUANTIDADE PROGRAMADA:</strong> {opAtual.quantidade} peças</p>
                  <p className="mt-1"><strong>DATA DE CRIAÇÃO:</strong> {opAtual.dataInicio}</p>
                  <p className="mt-1"><strong>STATUS DA OP:</strong> {rotuloStatusOrdem(opAtual.status).toUpperCase()}</p>
                  <p className="mt-1"><strong>STATUS ESTOQUE:</strong> {opAtual.statusEstoque || 'LIBERADO'}</p>
                  <p className="mt-1"><strong>RESPONSÁVEL PCP:</strong> {opAtual.operador}</p>
                </div>
              </div>
              <div className="flex flex-col items-center shrink-0">
                <QrCodeImg
                  value={buildQrOp(opAtual.id)}
                  size={84}
                  label={buildQrOp(opAtual.id)}
                  className="border-black"
                />
                <span className="text-[9px] text-slate-600 mt-1">QR Identificação OP</span>
              </div>
            </div>

            {/* Matéria-Prima & Insumos Alocados */}
            {opAtual.reservasMaterial && opAtual.reservasMaterial.length > 0 && (
              <div className="py-4 border-b border-black">
                <h3 className="text-xs font-bold uppercase mb-2 text-slate-900">
                  Relação de Matérias-Primas & Insumos Alocados (BoM)
                </h3>
                <div className="overflow-x-auto print:overflow-visible">
                  <table className="w-full min-w-[540px] border-collapse border border-black text-[10px] sm:text-[11px]">
                    <thead>
                      <tr className="bg-slate-100">
                        <th className="border border-black p-1 sm:p-1.5 text-left">Insumo / Especificação</th>
                        <th className="border border-black p-1 sm:p-1.5 text-center whitespace-nowrap">Demanda Lote</th>
                        <th className="border border-black p-1 sm:p-1.5 text-center whitespace-nowrap">Reservado</th>
                        <th className="border border-black p-1 sm:p-1.5 text-center">Conferência Almoxarife</th>
                      </tr>
                    </thead>
                    <tbody>
                      {opAtual.reservasMaterial.map((res, idx) => (
                        <tr key={idx}>
                          <td className="border border-black p-1 sm:p-1.5 font-medium">
                            <div>{res.materialNome}</div>
                            {res.detalheCalculo && (
                              <div className="text-[10px] text-slate-600">{res.detalheCalculo}</div>
                            )}
                          </td>
                          <td className="border border-black p-1 sm:p-1.5 text-center font-bold whitespace-nowrap">
                            {(Math.round(res.quantidadeNecessaria * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                          </td>
                          <td className="border border-black p-1 sm:p-1.5 text-center whitespace-nowrap">
                            {(Math.round(res.quantidadeReservada * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                          </td>
                          <td className="border border-black p-1 sm:p-1.5 text-center text-slate-500 whitespace-nowrap">
                            {res.atendido ? '[  ] Liberado / Visto: ______' : '[  ] Pendente Suprimento'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Roteiro e Etapas */}
            <div className="py-4 sm:py-5">
              <h3 className="text-xs sm:text-sm font-bold uppercase mb-3 text-slate-900">
                Roteiro de Operações & Rastreabilidade Chão de Fábrica
              </h3>
              <div className="overflow-x-auto print:overflow-visible">
                <table className="w-full min-w-[640px] border-collapse border border-black text-[10px] sm:text-xs">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-black p-1 sm:p-1.5 text-center whitespace-nowrap">QR Etapa</th>
                      <th className="border border-black p-1 sm:p-1.5 text-left whitespace-nowrap">Etapa</th>
                      <th className="border border-black p-1 sm:p-1.5 text-left">Operação</th>
                      <th className="border border-black p-1 sm:p-1.5 text-left whitespace-nowrap">Máquina</th>
                      <th className="border border-black p-1 sm:p-1.5 text-right whitespace-nowrap">Tempo</th>
                      <th className="border border-black p-1 sm:p-1.5 text-center whitespace-nowrap">Visto Operador</th>
                      <th className="border border-black p-1 sm:p-1.5 text-center whitespace-nowrap">Data / Hora</th>
                    </tr>
                  </thead>
                  <tbody>
                    {opAtual.etapas?.map((et) => (
                      <tr key={et.id}>
                        <td className="border border-black p-1 text-center">
                          <QrCodeImg
                            value={buildQrEtapa(opAtual.id, et.numeroEtapa)}
                            size={40}
                            className="border-slate-300 p-0.5 mx-auto"
                          />
                        </td>
                        <td className="border border-black p-1 sm:p-1.5 font-bold whitespace-nowrap">{et.numeroEtapa}</td>
                        <td className="border border-black p-1 sm:p-1.5">{et.descricaoEtapa}</td>
                        <td className="border border-black p-1 sm:p-1.5 whitespace-nowrap">{et.codigoMaquinaPadrao}</td>
                        <td className="border border-black p-1 sm:p-1.5 text-right whitespace-nowrap">{et.tempoCicloMinutos} min</td>
                        <td className="border border-black p-1 sm:p-1.5 text-center text-slate-400 whitespace-nowrap">
                          {et.statusExecucao === 'Concluída' ? 'OK' : '___________'}
                        </td>
                        <td className="border border-black p-1 sm:p-1.5 text-center text-slate-400 whitespace-nowrap">
                          {et.statusExecucao === 'Concluída' ? 'Concluído' : '__/__ __:__'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Campo de Assinaturas */}
            <div className="grid grid-cols-2 gap-8 pt-8 mt-6 border-t border-black text-center text-xs">
              <div>
                <div className="border-t border-black w-3/4 mx-auto pt-1 font-bold">Operador Responsável</div>
                <p className="text-[10px] text-slate-500 mt-0.5">Apontamento de início e fim no terminal</p>
              </div>
              <div>
                <div className="border-t border-black w-3/4 mx-auto pt-1 font-bold">Inspetor de Qualidade / Supervisor</div>
                <p className="text-[10px] text-slate-500 mt-0.5">Liberação final e teste de pressão</p>
              </div>
            </div>

            <div className="mt-8 flex justify-end gap-3 no-print">
              <button
                type="button"
                onClick={() => setModalImprimirOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                Fechar
              </button>
              <button
                type="button"
                onClick={handleImprimir}
                className="px-5 py-2 rounded-lg bg-black text-white text-xs font-bold hover:bg-slate-800 transition-all flex items-center gap-2 cursor-pointer shadow-md"
              >
                <Printer className="w-4 h-4" />
                <span>Imprimir Agora</span>
              </button>
            </div>
          </div>
        </div>
      )}
      <BarcodeScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        titulo="Consultar OP via Código / QR"
        subtitulo="Leia o QR Code impresso na Ficha de Fabricação da OP"
        onDetected={(raw) => {
          const parsed = parseScanCode(raw, { ordens, centros: [], operadores: [] });
          if (parsed.kind === 'op' || parsed.kind === 'etapa') {
            const exists = ordens.find((o) => o.id === parsed.opId);
            if (exists) {
              setOpSelecionadaId(exists.id);
              setAvisoCsv(null);
            } else {
              setAvisoCsv(`Ordem "${parsed.opId}" não localizada.`);
            }
          } else {
            setAvisoCsv(`Código "${raw}" não corresponde a uma OP válida.`);
          }
        }}
      />

      <DesenhoViewerModal
        isOpen={desenhoViewerOpen}
        onClose={() => setDesenhoViewerOpen(false)}
        desenho={desenhoOP || null}
        produtoNome={opAtual?.produto}
        numeroDesenho={opAtual?.numeroDesenho}
      />
    </div>
  );
};
