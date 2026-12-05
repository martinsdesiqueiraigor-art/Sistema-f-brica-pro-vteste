import React, { useState } from 'react';
import {
  Plus,
  CheckCircle2,
  Eye,
  Edit3,
  Trash2,
  Calendar,
  AlertTriangle,
  Lock,
  Layers,
  Wrench,
} from 'lucide-react';
import { ApontamentoMES, OrdemProducao, StatusOrdem } from '../types';
import { getLiberacaoMontagemStatus, getResumoEtapasComPecas } from '../domain';

interface Props {
  ordens: OrdemProducao[];
  apontamentos?: ApontamentoMES[];
  onAbrirNovaOrdem: () => void;
  onFinalizarOrdem: (id: string) => void;
  onEditarOrdem: (ordem: OrdemProducao) => void;
  onExcluirOrdem: (id: string) => void;
  onMudarStatus: (id: string, novoStatus: StatusOrdem) => void;
  onConsultarOP?: (id: string) => void;
}

const COLUNAS: { id: StatusOrdem; titulo: string; cor: string; borda: string; badge: string }[] = [
  {
    id: 'planejado',
    titulo: '📅 Planejado',
    cor: 'bg-blue-50/60 dark:bg-blue-950/20',
    borda: 'border-blue-200 dark:border-blue-900',
    badge: 'bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-300',
  },
  {
    id: 'producao',
    titulo: '🔄 Em Produção',
    cor: 'bg-amber-50/60 dark:bg-amber-950/20',
    borda: 'border-amber-200 dark:border-amber-900',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300',
  },
  {
    id: 'teste',
    titulo: '🔬 Teste Hidráulico',
    cor: 'bg-purple-50/60 dark:bg-purple-950/20',
    borda: 'border-purple-200 dark:border-purple-900',
    badge: 'bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-300',
  },
  {
    id: 'concluido',
    titulo: '✅ Concluído',
    cor: 'bg-emerald-50/60 dark:bg-emerald-950/20',
    borda: 'border-emerald-200 dark:border-emerald-900',
    badge: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300',
  },
];

export const KanbanView: React.FC<Props> = ({
  ordens,
  apontamentos = [],
  onAbrirNovaOrdem,
  onFinalizarOrdem,
  onEditarOrdem,
  onExcluirOrdem,
  onMudarStatus,
  onConsultarOP,
}) => {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const hojeStr = new Date().toISOString().split('T')[0];

  const handleDragStart = (e: React.DragEvent, id: string) => {
    e.dataTransfer.setData('text/plain', id);
    setDraggedId(id);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDrop = (e: React.DragEvent, targetStatus: StatusOrdem) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain') || draggedId;
    if (id) {
      onMudarStatus(id, targetStatus);
    }
    setDraggedId(null);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <span>📋</span> Kanban de Produção
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Acompanhe peças produzidas, saldo por operação e vínculo Pai/Filha entre OPs
          </p>
        </div>

        <button
          id="btnKanbanNovaOrdem"
          type="button"
          onClick={onAbrirNovaOrdem}
          className="px-4 py-2 bg-slate-800 dark:bg-amber-600 text-white rounded-lg text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Nova Ordem (OP)</span>
        </button>
      </div>

      {/* Grid de Colunas Kanban */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
        {COLUNAS.map((col) => {
          const cards = ordens.filter((o) => o.status === col.id);
          return (
            <div
              key={col.id}
              id={`kanbanColuna-${col.id}`}
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, col.id)}
              className={`rounded-xl border ${col.borda} ${col.cor} p-3 min-h-[520px] flex flex-col transition-colors`}
            >
              {/* Cabeçalho da coluna */}
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200/80 dark:border-slate-800">
                <span className="font-bold text-xs text-slate-800 dark:text-slate-200">{col.titulo}</span>
                <span className={`text-[11px] font-bold font-mono tabular-nums px-2 py-0.5 rounded-full ${col.badge}`}>
                  {cards.length}
                </span>
              </div>

              {/* Lista de cartões */}
              <div className="space-y-3 flex-1">
                {cards.length === 0 ? (
                  <div className="h-32 flex items-center justify-center border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-400 text-center p-4">
                    Nenhuma ordem nesta etapa.
                  </div>
                ) : (
                  cards.map((ordem) => {
                    const etapasResumo = getResumoEtapasComPecas(ordem, apontamentos);
                    const libMontagem =
                      ordem.tipoOp === 'pai_montagem'
                        ? getLiberacaoMontagemStatus(ordem, ordens, apontamentos)
                        : null;
                    const atrasada =
                      Boolean(ordem.previsaoEntrega) &&
                      ordem.status !== 'concluido' &&
                      (ordem.previsaoEntrega || '') < hojeStr;

                    const cardHighlight = atrasada
                      ? 'border-red-400 dark:border-red-700 ring-2 ring-red-500/30 bg-gradient-to-b from-red-50/40 to-white dark:from-red-950/30 dark:to-slate-900 shadow-sm'
                      : ordem.prioridade === 'urgente'
                      ? 'border-amber-400 dark:border-amber-700 ring-2 ring-amber-500/25 bg-gradient-to-b from-amber-50/30 to-white dark:from-amber-950/20 dark:to-slate-900 shadow-sm'
                      : ordem.status === 'producao'
                      ? 'border-blue-400/80 dark:border-blue-700 ring-2 ring-blue-500/20 bg-gradient-to-b from-blue-50/25 to-white dark:from-blue-950/20 dark:to-slate-900 shadow-sm'
                      : ordem.status === 'concluido'
                      ? 'border-emerald-400/80 dark:border-emerald-700 ring-2 ring-emerald-500/20 bg-gradient-to-b from-emerald-50/25 to-white dark:from-emerald-950/20 dark:to-slate-900 shadow-xs'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900 shadow-xs';

                    return (
                      <div
                        key={ordem.id}
                        draggable
                        onDragStart={(e) => handleDragStart(e, ordem.id)}
                        className={`rounded-lg p-3.5 border transition-all cursor-grab active:cursor-grabbing space-y-2.5 hover:shadow-md ${cardHighlight}`}
                      >
                        {/* Identificação OP + Meta */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {ordem.status === 'producao' && (
                                <span className="inline-block w-2 h-2 rounded-full bg-blue-500 animate-pulse shrink-0" title="Em produção ativa" />
                              )}
                              {atrasada && (
                                <span className="inline-block w-2 h-2 rounded-full bg-red-500 shrink-0" title="Atrasada" />
                              )}
                              <span className="text-[11px] font-mono font-extrabold text-amber-600 dark:text-amber-500 tabular-nums">
                                {ordem.id}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700">·</span>
                              <span className="text-[11px] font-mono font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                                Meta {ordem.quantidade} pç
                              </span>
                            </div>
                            <h4 className="font-bold text-xs text-slate-900 dark:text-slate-100 leading-snug mt-0.5">
                              {ordem.produto}
                            </h4>
                          </div>
                          {ordem.prioridade === 'urgente' && (
                            <span className="text-[9px] px-1.5 py-0.5 bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400 font-bold uppercase rounded-xs shrink-0">
                              Urgente
                            </span>
                          )}
                        </div>

                        {/* Metadados: Vínculo Pai/Filha, Entrega e Estoque */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-slate-500 dark:text-slate-400">
                          {ordem.tipoOp === 'filha_componente' && ordem.opPaiId && (
                            <span className="font-mono font-semibold text-blue-700 dark:text-blue-300">
                              Filha de {ordem.opPaiId}
                            </span>
                          )}
                          {libMontagem?.ehMontagemPai && (
                            <span className="inline-flex items-center gap-1 font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                              <Layers className="w-3 h-3" />
                              OP Pai: {libMontagem.filhasConcluidas}/{libMontagem.totalFilhas} filhas · {libMontagem.qtdJogosLiberados}/{ordem.quantidade} cj
                            </span>
                          )}
                          {ordem.previsaoEntrega && (
                            <span
                              className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                                atrasada
                                  ? 'text-red-600 dark:text-red-400 font-bold'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {atrasada ? <AlertTriangle className="w-3 h-3" /> : <Calendar className="w-3 h-3" />}
                              {atrasada ? `Atrasada (${ordem.previsaoEntrega})` : `Entrega ${ordem.previsaoEntrega}`}
                            </span>
                          )}
                          {ordem.statusEstoque && (
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                ordem.statusEstoque === 'Liberado'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              <Lock className="w-2.5 h-2.5" />
                              {ordem.statusEstoque === 'Liberado' ? 'MP Liberada' : 'Pendente MP'}
                            </span>
                          )}
                        </div>

                        {/* Operador Responsável */}
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                          <span>Responsável:</span>
                          <span className="font-medium text-slate-700 dark:text-slate-300">{ordem.operador}</span>
                        </div>

                        {/* Operações do Roteiro em Peças */}
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                          <div className="flex items-center justify-between text-[10px] font-semibold text-slate-400">
                            <span>Operações (peças boas / meta)</span>
                            <span>Saldo</span>
                          </div>

                          {etapasResumo.length > 0 ? (
                            <div className="space-y-1.5">
                              {etapasResumo.map((et) => (
                                <div
                                  key={et.id}
                                  className="p-2 rounded-md border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-[11px] space-y-0.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                                      Et. {et.numeroEtapa} · {et.descricaoEtapa}
                                    </span>
                                    <span
                                      className={`font-mono font-bold tabular-nums shrink-0 ${
                                        et.saldo === 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-amber-600 dark:text-amber-400'
                                      }`}
                                    >
                                      {et.saldo === 0 ? 'Concluída' : `${et.saldo} pç`}
                                    </span>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                                    <span className="inline-flex items-center gap-1 truncate">
                                      <Wrench className="w-2.5 h-2.5 shrink-0" />
                                      <span className="font-mono">{et.codigoMaquinaPadrao}</span>
                                      {et.emExecucao && (
                                        <span className="text-blue-600 dark:text-blue-400 font-semibold truncate">
                                          · Em execução{et.operadorAtivo ? ` (${et.operadorAtivo})` : ''}
                                        </span>
                                      )}
                                    </span>
                                    <span className="font-mono tabular-nums shrink-0 text-slate-700 dark:text-slate-300 font-semibold">
                                      {et.boas}/{et.meta} pç
                                      {et.refugo > 0 && (
                                        <span className="text-red-600 dark:text-red-400"> (+{et.refugo} ref.)</span>
                                      )}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-400 italic py-1">
                              {ordem.etapaAtual || 'Sem etapas detalhadas'}
                            </div>
                          )}
                        </div>

                        {/* Botões de Ação do Card */}
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                          <div className="flex items-center gap-1">
                            {onConsultarOP && (
                              <button
                                type="button"
                                onClick={() => onConsultarOP(ordem.id)}
                                title="Ver Ficha da OP"
                                className="p-1.5 rounded text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onEditarOrdem(ordem)}
                              title="Editar Ordem"
                              className="p-1.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onExcluirOrdem(ordem.id)}
                              title="Excluir Ordem"
                              className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {ordem.status !== 'concluido' ? (
                              <button
                                type="button"
                                onClick={() => onFinalizarOrdem(ordem.id)}
                                title="Concluir Ordem"
                                className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Concluir</span>
                              </button>
                            ) : (
                              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Liberada
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

