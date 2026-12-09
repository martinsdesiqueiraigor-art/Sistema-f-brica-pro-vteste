import React, { useState } from 'react';
import { Plus, Play, CheckCircle2, Edit3, Trash2, Search, Filter, GitBranch, Package, Lock, ChevronDown, ChevronUp, AlertCircle, Layers } from 'lucide-react';
import { ApontamentoMES, OrdemProducao, StatusOrdem, Produto } from '../types';
import { getLiberacaoMontagemStatus } from '../domain';

interface Props {
  ordens: OrdemProducao[];
  produtos: Produto[];
  apontamentos?: ApontamentoMES[];
  onAbrirNovaOrdem: () => void;
  onFinalizarOrdem: (id: string) => void;
  onEditarOrdem: (ordem: OrdemProducao) => void;
  onExcluirOrdem: (id: string) => void;
  onVerRoteiroProduto: (produtoNome: string) => void;
  onConsultarOP?: (id: string) => void;
  onApontarTerminal?: (id: string) => void;
}

export const ProducaoView: React.FC<Props> = ({
  ordens,
  produtos,
  apontamentos = [],
  onAbrirNovaOrdem,
  onFinalizarOrdem,
  onEditarOrdem,
  onExcluirOrdem,
  onVerRoteiroProduto,
  onConsultarOP,
  onApontarTerminal,
}) => {
  const [filtroStatus, setFiltroStatus] = useState<string>('todos');
  const [busca, setBusca] = useState('');
  const [opReservasAberta, setOpReservasAberta] = useState<string | null>(null);
  void produtos;

  const ordensFiltradas = ordens.filter((o) => {
    if (filtroStatus !== 'todos' && o.status !== filtroStatus) return false;
    if (busca.trim()) {
      const termo = busca.toLowerCase();
      const matchId = o.id.toLowerCase().includes(termo);
      const matchProd = o.produto.toLowerCase().includes(termo);
      const matchOp = o.operador.toLowerCase().includes(termo);
      const matchPai = (o.opPaiId || '').toLowerCase().includes(termo);
      return matchId || matchProd || matchOp || matchPai;
    }
    return true;
  });

  const getStatusBadge = (status: StatusOrdem) => {
    switch (status) {
      case 'producao':
        return <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">Em Produção</span>;
      case 'teste':
        return <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300">Teste Hidráulico</span>;
      case 'concluido':
        return <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">Concluído</span>;
      case 'planejado':
        return <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300">Planejado</span>;
      case 'pendente':
        return <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">⏳ Pendente</span>;
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            Gestão de Ordens de Produção (OP)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Acompanhe o apontamento de chão de fábrica, lotes, OPs filhas e etapas de fabricação
          </p>
        </div>

        <button
          id="btnProducaoNovaOrdem"
          type="button"
          onClick={onAbrirNovaOrdem}
          className="px-4 py-2 bg-slate-800 dark:bg-amber-600 text-white rounded-lg text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Nova Ordem de Produção</span>
        </button>
      </div>

      {/* Filtros e Busca */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por OP, OP Pai, produto ou operador..."
            className="w-full pl-9 pr-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Filter className="w-4 h-4 text-slate-400 shrink-0" />
          <select
            value={filtroStatus}
            onChange={(e) => setFiltroStatus(e.target.value)}
            className="w-full sm:w-48 px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            <option value="todos">Todos os Status ({ordens.length})</option>
            <option value="producao">Em Produção</option>
            <option value="teste">Em Teste</option>
            <option value="planejado">Planejadas</option>
            <option value="concluido">Concluídas</option>
            <option value="pendente">Pendentes</option>
          </select>
        </div>
      </div>

      {/* Lista de Ordens */}
      <div className="space-y-3">
        {ordensFiltradas.length === 0 ? (
          <div className="p-8 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 text-sm">
            Nenhuma ordem de produção encontrada com os filtros selecionados.
            <div className="mt-3">
              <button
                onClick={onAbrirNovaOrdem}
                className="px-4 py-1.5 bg-amber-600 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                Criar Nova Ordem Agora
              </button>
            </div>
          </div>
        ) : (
          ordensFiltradas.map((ordem) => {
            const libMontagem =
              ordem.tipoOp === 'pai_montagem'
                ? getLiberacaoMontagemStatus(ordem, ordens, apontamentos)
                : null;
            const hojeIso = new Date().toISOString().slice(0, 10);
            const atrasada = Boolean(
              ordem.previsaoEntrega &&
              ordem.status !== 'concluido' &&
              ordem.previsaoEntrega < hojeIso
            );
            const cardHighlight = atrasada
              ? 'border-red-400 dark:border-red-700 ring-2 ring-red-500/30 bg-gradient-to-b from-red-50/40 to-white dark:from-red-950/30 dark:to-slate-900 shadow-sm'
              : ordem.prioridade === 'urgente'
              ? 'border-amber-400 dark:border-amber-700 ring-2 ring-amber-500/25 bg-gradient-to-b from-amber-50/30 to-white dark:from-amber-950/20 dark:to-slate-900 shadow-sm'
              : ordem.status === 'producao'
              ? 'border-blue-400/80 dark:border-blue-700 ring-2 ring-blue-500/20 bg-gradient-to-b from-blue-50/25 to-white dark:from-blue-950/20 dark:to-slate-900 shadow-sm'
              : ordem.status === 'concluido'
              ? 'border-emerald-400/80 dark:border-emerald-700 ring-2 ring-emerald-500/20 bg-gradient-to-b from-emerald-50/25 to-white dark:from-emerald-950/20 dark:to-slate-900 shadow-xs'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs hover:border-slate-300 dark:hover:border-slate-700';

            return (
            <div
              key={ordem.id}
              className={`p-4 rounded-xl border transition-all space-y-3 hover:shadow-md ${cardHighlight}`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 flex-wrap">
                  {ordem.status === 'producao' && (
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-500 animate-pulse shrink-0" title="Em produção ativa" />
                  )}
                  {atrasada && (
                    <span className="w-2.5 h-2.5 rounded-full bg-red-500 shrink-0" title="OP atrasada" />
                  )}
                  <span className="font-mono font-extrabold text-sm text-amber-600 dark:text-amber-500 tabular-nums">
                    {ordem.id}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">
                    {ordem.produto}
                  </h3>
                  {ordem.tipoOp === 'filha_componente' && ordem.opPaiId && (
                    <span className="text-[11px] font-mono font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60 px-2 py-0.5 rounded border border-blue-200 dark:border-blue-800">
                      Filha de {ordem.opPaiId}
                    </span>
                  )}
                  {libMontagem?.ehMontagemPai && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800 tabular-nums">
                      <Layers className="w-3 h-3" />
                      OP Pai · {libMontagem.filhasConcluidas}/{libMontagem.totalFilhas} filhas · {libMontagem.qtdJogosLiberados}/{ordem.quantidade} cj ({libMontagem.modo === 'estrito_100' ? '100% Filhas' : 'Jogo Completo'})
                    </span>
                  )}
                  {ordem.prioridade === 'urgente' && (
                    <span className="text-[10px] px-1.5 py-0.5 bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-400 font-bold uppercase rounded-xs">
                      Urgente
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
                  {getStatusBadge(ordem.status)}
                  {ordem.statusEstoque && (
                    <span
                      title={
                        ordem.statusEstoque === 'Liberado'
                          ? 'Insumos 100% reservados no estoque para fabricação'
                          : 'Aguardando chegada de matéria-prima no almoxarifado'
                      }
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1 ${
                        ordem.statusEstoque === 'Liberado'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300'
                      }`}
                    >
                      <Lock className="w-3 h-3" />
                      {ordem.statusEstoque}
                    </span>
                  )}
                  {onConsultarOP && (
                    <button
                      type="button"
                      onClick={() => onConsultarOP(ordem.id)}
                      title="Ver Ficha e Rastreabilidade desta OP"
                      className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Search className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onVerRoteiroProduto(ordem.produto)}
                    title="Ver Roteiro de Fabricação deste Produto"
                    className="p-1 rounded text-slate-400 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <GitBranch className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditarOrdem(ordem)}
                    title="Editar Ordem"
                    className="p-1 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onExcluirOrdem(ordem.id)}
                    title="Excluir Ordem"
                    className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Informações detalhadas */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-slate-600 dark:text-slate-400 pt-1">
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block font-semibold">Lote / Qtd</span>
                  <strong className="text-slate-800 dark:text-slate-200 text-sm font-mono tabular-nums">{ordem.quantidade} unidades</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block font-semibold">Início / Entrega</span>
                  <span className="font-medium font-mono tabular-nums">{ordem.dataInicio}</span>
                  {ordem.previsaoEntrega && (
                    <span className="text-slate-400 text-[11px] block font-mono tabular-nums">Até {ordem.previsaoEntrega}</span>
                  )}
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block font-semibold">Operador</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">{ordem.operador}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-400 block font-semibold">Etapa Atual</span>
                  <span className="font-semibold text-amber-600 dark:text-amber-400 truncate block">
                    {ordem.etapaAtual || 'Em execução'}
                  </span>
                </div>
              </div>

              {/* Se houver reservas de matéria-prima, botão para ver detalhes */}
              {ordem.reservasMaterial && ordem.reservasMaterial.length > 0 && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => setOpReservasAberta(opReservasAberta === ordem.id ? null : ordem.id)}
                    className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:text-amber-800 flex items-center gap-1.5 cursor-pointer bg-amber-50/60 dark:bg-amber-950/20 px-2.5 py-1 rounded-md border border-amber-200/60 dark:border-amber-900/40 w-fit"
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>Insumos & Reservas BoM ({ordem.reservasMaterial.length} materiais)</span>
                    {opReservasAberta === ordem.id ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {/* Painel Expansível de Reservas */}
                  {opReservasAberta === ordem.id && (
                    <div className="mt-2 p-3 bg-slate-50 dark:bg-slate-800/80 rounded-lg border border-slate-200 dark:border-slate-700 text-xs space-y-2 animate-in fade-in duration-150">
                      <div className="flex items-center justify-between font-bold text-[11px] text-slate-700 dark:text-slate-300 pb-1 border-b border-slate-200 dark:border-slate-700">
                        <span>Alocação de Matéria-Prima & Insumos</span>
                        <span className="text-slate-400 font-normal">Baixa automática vinculada ao apontamento</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {ordem.reservasMaterial.map((res, idx) => (
                          <div
                            key={idx}
                            className="p-2 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 dark:text-slate-200 truncate">{res.materialNome}</div>
                              {res.detalheCalculo && (
                                <div className="text-[10px] text-amber-700 dark:text-amber-400 font-mono">
                                  {res.detalheCalculo}
                                </div>
                              )}
                              <div className="text-[10px] text-slate-400 font-mono">
                                Demanda: {(Math.round(res.quantidadeNecessaria * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade} | Reservado: {(Math.round(res.quantidadeReservada * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                              </div>
                            </div>
                            <div className="shrink-0">
                              {res.atendido ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                  <CheckCircle2 className="w-3 h-3" /> 100% Reservado
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">
                                  <AlertCircle className="w-3 h-3" /> Faltam {(Math.round(res.faltante * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {res.unidade}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Barra de Progresso e Ações Rápidas */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex-1 max-w-md">
                  <div className="flex justify-between text-[11px] mb-1">
                    <span className="text-slate-400 font-medium">Progresso de Fabricação</span>
                    <strong className="text-slate-800 dark:text-slate-200">{ordem.progresso}%</strong>
                  </div>
                  <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-600 dark:bg-amber-500 rounded-full transition-all duration-300"
                      style={{ width: `${ordem.progresso}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  {ordem.status !== 'concluido' && (
                    <>
                      {onApontarTerminal && (
                        <button
                          type="button"
                          onClick={() => onApontarTerminal(ordem.id)}
                          title="O progresso da OP vem dos apontamentos feitos no Terminal do Operador"
                          className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1 shadow-xs cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Apontar no Terminal</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onFinalizarOrdem(ordem.id)}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1 shadow-xs cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Concluir</span>
                      </button>
                    </>
                  )}
                  {ordem.status === 'concluido' && (
                    <span className="text-xs text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" /> Concluída e Inspecionada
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
};
