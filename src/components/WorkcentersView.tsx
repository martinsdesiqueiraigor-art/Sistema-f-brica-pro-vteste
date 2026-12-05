import React, { useMemo, useState } from 'react';
import { Plus, Edit3, Trash2, UserCheck, AlertTriangle, CheckCircle2, QrCode, Clock } from 'lucide-react';
import { ApontamentoMES, CentroTrabalho, OrdemProducao, ParadaMaquina, RoteiroProduto } from '../types';
import { calcularCapacidadePecasDia } from '../domain';
import { QrLabelsModal } from './modals/QrLabelsModal';

interface Props {
  centros: CentroTrabalho[];
  paradas?: ParadaMaquina[];
  roteiros?: RoteiroProduto[];
  apontamentos?: ApontamentoMES[];
  ordens?: OrdemProducao[];
  onAbrirNovoCentro: () => void;
  onEditarCentro: (centro: CentroTrabalho) => void;
  onExcluirCentro: (id: number) => void;
  onAlternarStatus?: (id: number, novoStatus: 'Ativa' | 'Parada' | 'Manutenção') => void;
  onVerCargaMaquinas?: () => void;
}

interface OperacaoDisponivel {
  key: string;
  label: string;
  tempoMinutos: number;
  origem: 'ativa' | 'compativel' | 'geral';
}

export const WorkcentersView: React.FC<Props> = ({
  centros,
  paradas = [],
  roteiros = [],
  apontamentos = [],
  ordens = [],
  onAbrirNovoCentro,
  onEditarCentro,
  onExcluirCentro,
  onAlternarStatus,
  onVerCargaMaquinas,
}) => {
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [operacaoSelecionada, setOperacaoSelecionada] = useState<Record<number, string>>({});
  const paradasAtivas = paradas.filter((p) => p.status === 'Ativa');

  const todasOperacoes = useMemo(() => {
    const lista: Array<{
      key: string;
      produtoNome: string;
      compNome: string;
      titulo: string;
      codigoMaquina?: string;
      centroNome: string;
      tempo: number;
    }> = [];
    roteiros.forEach((rot) => {
      rot.componentes.forEach((comp) => {
        comp.operacoes.forEach((op) => {
          lista.push({
            key: `${rot.id}:${comp.id}:${op.id}`,
            produtoNome: rot.produtoNome,
            compNome: comp.nome,
            titulo: op.titulo,
            codigoMaquina: op.codigoMaquinaPadrao,
            centroNome: op.centro,
            tempo: op.tempo,
          });
        });
      });
    });
    return lista;
  }, [roteiros]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <span>🔧</span> Postos de Trabalho & Máquinas (MES)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Disponibilidade em horas/dia e capacidade dinâmica de peças/dia calculada pelo tempo de ciclo da peça
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          {onVerCargaMaquinas && (
            <button
              type="button"
              onClick={onVerCargaMaquinas}
              className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Clock className="w-4 h-4 text-amber-500" />
              <span>Carga & Agenda (APS)</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setQrModalOpen(true)}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <QrCode className="w-4 h-4 text-amber-500" />
            <span>Etiquetas QR Máquinas</span>
          </button>

          <button
            type="button"
            onClick={onAbrirNovoCentro}
            className="px-4 py-2 bg-slate-900 dark:bg-amber-600 hover:bg-slate-800 text-white rounded-lg text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ Nova Máquina / Centro</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {centros.map((c) => {
          const paradaAtiva = paradasAtivas.find((p) => p.codigoMaquina === c.codigo);
          const isParada = Boolean(paradaAtiva) || c.status === 'parado' || c.statusOperacional === 'Parada';
          const isManutencao = c.status === 'manutencao' || c.statusOperacional === 'Manutenção';
          const horasDia = c.capacidadeHorasDia ?? 8;

          const apAtivo = apontamentos.find(
            (a) => a.codigoMaquina === c.codigo && a.status === 'Ativo'
          );
          const opAtiva = apAtivo ? ordens.find((o) => o.id === apAtivo.numOp) : undefined;
          const etapaAtiva = opAtiva?.etapas?.find((e) => e.numeroEtapa === apAtivo?.numeroEtapa);

          const opcoesCentro: OperacaoDisponivel[] = [];
          if (apAtivo && etapaAtiva) {
            opcoesCentro.push({
              key: `ativa:${apAtivo.id}`,
              label: `[Em Curso · ${apAtivo.numOp}] ${opAtiva?.produto || ''} — ${etapaAtiva.descricaoEtapa} (${etapaAtiva.tempoCicloMinutos} min/pç)`,
              tempoMinutos: etapaAtiva.tempoCicloMinutos,
              origem: 'ativa',
            });
          }

          const compativeis = todasOperacoes.filter(
            (op) =>
              op.codigoMaquina === c.codigo ||
              (op.centroNome && c.nome.toLowerCase().includes(op.centroNome.toLowerCase()))
          );
          const listaBase = compativeis.length > 0 ? compativeis : todasOperacoes;
          listaBase.forEach((op) => {
            opcoesCentro.push({
              key: op.key,
              label: `${op.produtoNome} · ${op.titulo} (${op.tempo} min/pç)`,
              tempoMinutos: op.tempo,
              origem: compativeis.length > 0 ? 'compativel' : 'geral',
            });
          });

          const keySelecionada = operacaoSelecionada[c.id] || opcoesCentro[0]?.key || '';
          const opEscolhida = opcoesCentro.find((o) => o.key === keySelecionada) || opcoesCentro[0];
          const pecasDiaCalculadas = opEscolhida
            ? calcularCapacidadePecasDia(horasDia, c.eficiencia, opEscolhida.tempoMinutos)
            : c.capacidade;

          const cardHighlight = isParada
            ? 'border-red-500/80 dark:border-red-700 ring-2 ring-red-500/30 bg-gradient-to-b from-red-50/40 to-white dark:from-red-950/30 dark:to-slate-900 shadow-sm'
            : isManutencao
            ? 'border-amber-500/80 dark:border-amber-700 ring-2 ring-amber-500/25 bg-gradient-to-b from-amber-50/30 to-white dark:from-amber-950/20 dark:to-slate-900 shadow-sm'
            : apAtivo
            ? 'border-emerald-500/80 dark:border-emerald-700 ring-2 ring-emerald-500/25 bg-gradient-to-b from-emerald-50/30 to-white dark:from-emerald-950/20 dark:to-slate-900 shadow-sm'
            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs hover:border-slate-300 dark:hover:border-slate-700';

          return (
            <div
              key={c.id}
              className={`rounded-xl border p-4 space-y-3 flex flex-col justify-between transition-all hover:shadow-md ${cardHighlight}`}
            >
              <div>
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2 min-w-0">
                    {apAtivo && (
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0" title="Produzindo agora" />
                    )}
                    {isParada && (
                      <span className="w-2.5 h-2.5 rounded-full bg-red-500 shrink-0" title="Máquina parada" />
                    )}
                    <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0">
                      {c.codigo || `M-${c.id}`}
                    </span>
                    <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 truncate" title={c.nome}>
                      {c.nome}
                    </h3>
                  </div>

                  {isParada ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 flex items-center gap-1 shrink-0 animate-pulse">
                      <AlertTriangle className="w-3 h-3" />
                      <span>PARADA</span>
                    </span>
                  ) : isManutencao ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 shrink-0">
                      MANUTENÇÃO
                    </span>
                  ) : apAtivo ? (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 flex items-center gap-1 shrink-0">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>PRODUZINDO</span>
                    </span>
                  ) : (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 flex items-center gap-1 shrink-0">
                      <CheckCircle2 className="w-3 h-3 text-slate-400" />
                      <span>DISPONÍVEL</span>
                    </span>
                  )}
                </div>

                {apAtivo && opAtiva && (
                  <div className="mt-2 p-2 rounded-lg bg-emerald-50/90 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/80 text-[11px] space-y-0.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                        OP {apAtivo.numOp}
                      </span>
                      <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400 font-mono">
                        Etapa {apAtivo.numeroEtapa}
                      </span>
                    </div>
                    <div className="text-slate-700 dark:text-slate-300 font-medium truncate">
                      {opAtiva.produto}
                    </div>
                  </div>
                )}

                {paradaAtiva && (
                  <div className="mt-2 p-2 rounded bg-red-100 dark:bg-red-950/60 text-[11px] text-red-800 dark:text-red-200 font-medium">
                    🚨 <strong>Motivo da parada:</strong> {paradaAtiva.motivo}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 text-xs pt-3">
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-800/60">
                    <span className="text-[10px] uppercase text-slate-400 font-semibold block">Disponibilidade</span>
                    <strong className="text-slate-800 dark:text-slate-200 font-mono tabular-nums flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-500" />
                      {horasDia} h/dia
                    </strong>
                  </div>
                  <div className="p-2 rounded bg-slate-50 dark:bg-slate-800/60">
                    <span className="text-[10px] uppercase text-slate-400 font-semibold block">Eficiência OEE</span>
                    <strong className="text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">{c.eficiencia}%</strong>
                  </div>

                  {/* Simulador dinâmico de capacidade baseado no tempo de processo da peça */}
                  <div className="col-span-2 p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[10px] uppercase text-slate-500 dark:text-slate-400 font-bold">
                        Peça / Operação em Análise
                      </label>
                      {apAtivo && (
                        <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                          ● Usinando {apAtivo.numOp}
                        </span>
                      )}
                    </div>

                    {opcoesCentro.length > 0 ? (
                      <select
                        value={keySelecionada}
                        onChange={(e) =>
                          setOperacaoSelecionada((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-800 dark:text-slate-100"
                      >
                        {opcoesCentro.map((op) => (
                          <option key={op.key} value={op.key}>
                            {op.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="text-[11px] text-slate-400 italic">
                        Nenhuma operação de roteiro vinculada ainda.
                      </div>
                    )}

                    <div className="flex items-baseline justify-between pt-0.5">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {opEscolhida
                          ? `${opEscolhida.tempoMinutos} min/pç · ${horasDia}h × ${c.eficiencia}%`
                          : 'Referência padrão'}
                      </span>
                      <strong className="text-sm font-extrabold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                        {pecasDiaCalculadas} pç/dia
                      </strong>
                    </div>
                  </div>

                  <div className="col-span-2 p-2 rounded bg-slate-50 dark:bg-slate-800/60 flex items-center gap-2">
                    <UserCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <div className="truncate">
                      <span className="text-[10px] uppercase text-slate-400 block font-semibold">Operador Padrão</span>
                      <span className="font-medium text-slate-700 dark:text-slate-300">{c.operador}</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                {onAlternarStatus ? (
                  <select
                    value={isParada ? 'Parada' : isManutencao ? 'Manutenção' : 'Ativa'}
                    onChange={(e) => onAlternarStatus(c.id, e.target.value as any)}
                    className="text-[11px] p-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                  >
                    <option value="Ativa">🟢 Ativa</option>
                    <option value="Parada">🔴 Parada</option>
                    <option value="Manutenção">🟡 Manutenção</option>
                  </select>
                ) : <span />}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onEditarCentro(c)}
                    className="px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Editar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onExcluirCentro(c.id)}
                    className="px-2 py-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Excluir</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <QrLabelsModal
        isOpen={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        modo="maquinas"
        centros={centros}
      />
    </div>
  );
};
