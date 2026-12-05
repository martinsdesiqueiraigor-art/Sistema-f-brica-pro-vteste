import React, { useState } from 'react';
import { Plus, FileDown, Edit3, Trash2, LayoutGrid, Table2 } from 'lucide-react';
import { RoteiroProduto } from '../types';

interface Props {
  roteiros: RoteiroProduto[];
  onAbrirNovoRoteiroProduto: () => void;
  onAbrirNovoComponente: (roteiroId?: number) => void;
  onAbrirNovaOperacao: (roteiroId?: number, componenteId?: number) => void;
  onEditarOperacao: (roteiroId: number, componenteId: number, operacaoId: number) => void;
  onExcluirOperacao: (roteiroId: number, componenteId: number, operacaoId: number) => void;
  onExcluirComponente: (roteiroId: number, componenteId: number) => void;
  onExcluirRoteiro: (roteiroId: number) => void;
  onExportarPDF: () => void;
}

export const RoteiroView: React.FC<Props> = ({
  roteiros,
  onAbrirNovoRoteiroProduto,
  onAbrirNovoComponente,
  onAbrirNovaOperacao,
  onEditarOperacao,
  onExcluirOperacao,
  onExcluirComponente,
  onExcluirRoteiro,
  onExportarPDF,
}) => {
  const [viewMode, setViewMode] = useState<'cards' | 'tabela'>('cards');
  const [filtroRoteiroId, setFiltroRoteiroId] = useState<string>('todos');

  const roteirosFiltrados =
    filtroRoteiroId === 'todos'
      ? roteiros
      : roteiros.filter((r) => String(r.id) === filtroRoteiroId);

  const totalOperacoes = roteirosFiltrados.reduce(
    (acc, r) => acc + r.componentes.reduce((acc2, c) => acc2 + c.operacoes.length, 0),
    0
  );
  const totalComponentes = roteirosFiltrados.reduce((acc, r) => acc + r.componentes.length, 0);

  const linhasTabela = roteirosFiltrados.flatMap((roteiro) => {
    let etapaSeq = 10;
    return roteiro.componentes.flatMap((comp) =>
      comp.operacoes.map((op) => {
        const etapaAtual = etapaSeq;
        etapaSeq += 10;
        return {
          roteiroId: roteiro.id,
          produtoNome: roteiro.produtoNome,
          numeroDesenho: roteiro.numeroDesenho,
          componenteId: comp.id,
          componenteNome: comp.nome,
          etapa: etapaAtual,
          operacao: op,
        };
      })
    );
  });

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <span>🔄</span> Roteiro de Fabricação & Engenharia
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Estrutura de operações: Produto → Componentes → Operações e Centros de Trabalho
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('cards')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'cards'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span>Cards</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('tabela')}
              className={`px-2.5 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                viewMode === 'tabela'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>Tabela</span>
            </button>
          </div>

          <button
            id="btnRoteiroExportarPDF"
            type="button"
            onClick={onExportarPDF}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <FileDown className="w-4 h-4 text-slate-500" />
            <span>Exportar PDF</span>
          </button>
          <button
            id="btnNovoRoteiroProduto"
            type="button"
            onClick={onAbrirNovoRoteiroProduto}
            className="px-3.5 py-2 bg-slate-800 dark:bg-amber-600 text-white rounded-lg text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ Produto</span>
          </button>
          <button
            id="btnNovoComponenteRoteiro"
            type="button"
            onClick={() => onAbrirNovoComponente()}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>+ Componente</span>
          </button>
        </div>
      </div>

      {/* Resumo Geral + Filtro por Produto / Desenho */}
      <div className="p-3.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
          <span>
            Produtos: <strong>{roteirosFiltrados.length}</strong>
          </span>
          <span>•</span>
          <span>
            Componentes: <strong>{totalComponentes}</strong>
          </span>
          <span>•</span>
          <span>
            Operações Padrão: <strong>{totalOperacoes}</strong>
          </span>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="filtroRoteiroProduto"
            className="text-slate-500 dark:text-slate-400 font-semibold whitespace-nowrap"
          >
            Filtrar Produto / Desenho:
          </label>
          <select
            id="filtroRoteiroProduto"
            value={filtroRoteiroId}
            onChange={(e) => setFiltroRoteiroId(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-amber-500 min-w-[200px]"
          >
            <option value="todos">-- Todos os Produtos ({roteiros.length}) --</option>
            {roteiros.map((r) => (
              <option key={r.id} value={String(r.id)}>
                {r.produtoNome}
                {r.numeroDesenho ? ` (${r.numeroDesenho})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Visão em Cards ou Tabela */}
      {roteirosFiltrados.length === 0 ? (
        <div className="p-12 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 text-sm">
          Nenhum roteiro cadastrado.
          <div className="mt-3">
            <button
              type="button"
              onClick={onAbrirNovoRoteiroProduto}
              className="px-4 py-2 bg-amber-600 text-white text-xs font-bold rounded-lg cursor-pointer"
            >
              Vincular Primeiro Produto
            </button>
          </div>
        </div>
      ) : viewMode === 'tabela' ? (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-x-auto">
          {linhasTabela.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Nenhuma operação cadastrada para o filtro selecionado. Use "+ Componente" ou mude para Visão Cards para adicionar operações.
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 uppercase text-[10px]">
                  <th className="py-3 px-4">Produto / Desenho</th>
                  <th className="py-3 px-4">Componente</th>
                  <th className="py-3 px-4">Etapa</th>
                  <th className="py-3 px-4">Operação</th>
                  <th className="py-3 px-4">Máquina Padrão</th>
                  <th className="py-3 px-4 text-right">Tempo Ciclo</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {linhasTabela.map((row) => (
                  <tr
                    key={`${row.roteiroId}-${row.componenteId}-${row.operacao.id}`}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="py-2.5 px-4">
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        {row.produtoNome}
                      </div>
                      {row.numeroDesenho && (
                        <div className="text-[10px] font-mono text-slate-400">
                          {row.numeroDesenho}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-slate-700 dark:text-slate-300">
                      {row.componenteNome}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400">
                      {row.etapa}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {row.operacao.titulo}
                      </div>
                      {row.operacao.descricao && (
                        <div className="text-[11px] text-slate-400">{row.operacao.descricao}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-700 dark:text-slate-300">
                      {row.operacao.codigoMaquinaPadrao || row.operacao.centro}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-amber-600 dark:text-amber-400">
                      {row.operacao.tempo} min
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onAbrirNovaOperacao(row.roteiroId, row.componenteId)}
                          title="Adicionar operação neste componente"
                          className="p-1.5 text-slate-500 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onEditarOperacao(row.roteiroId, row.componenteId, row.operacao.id)
                          }
                          title="Editar Operação"
                          className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onExcluirOperacao(row.roteiroId, row.componenteId, row.operacao.id)
                          }
                          title="Excluir Operação"
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {roteirosFiltrados.map((roteiro) => {
            let tempoTotal = 0;
            roteiro.componentes.forEach((comp) => {
              comp.operacoes.forEach((op) => {
                tempoTotal += op.tempo;
              });
            });
            const horas = Math.floor(tempoTotal / 60);
            const minutos = tempoTotal % 60;

            return (
              <div
                key={roteiro.id}
                className="bg-white dark:bg-slate-900 rounded-xl border-2 border-slate-300 dark:border-slate-700 shadow-sm overflow-hidden"
              >
                {/* Header do Produto no Roteiro */}
                <div className="p-4 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl">📦</span>
                    <div>
                      <h3 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                        {roteiro.produtoNome}
                      </h3>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {roteiro.componentes.length} componentes • {tempoTotal} min (~{horas}h {minutos}min tempo total)
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onAbrirNovoComponente(roteiro.id)}
                      className="px-2.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-md text-xs font-semibold flex items-center gap-1 shadow-xs"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Componente</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onExcluirRoteiro(roteiro.id)}
                      title="Excluir Roteiro Completo"
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Lista de Componentes do Produto */}
                <div className="p-4 space-y-4">
                  {roteiro.componentes.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-800/40 rounded-lg">
                      Nenhum componente adicionado a este produto ainda.{' '}
                      <button
                        onClick={() => onAbrirNovoComponente(roteiro.id)}
                        className="text-amber-600 font-bold underline"
                      >
                        Adicionar Componente
                      </button>
                    </div>
                  ) : (
                    roteiro.componentes.map((comp) => (
                      <div
                        key={comp.id}
                        className="p-3.5 bg-slate-50/70 dark:bg-slate-800/40 rounded-lg border border-slate-200/80 dark:border-slate-800 space-y-2.5"
                      >
                        {/* Header do Componente */}
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="text-amber-600 dark:text-amber-500 font-bold">🔩</span>
                            <h4 className="text-xs font-extrabold text-slate-800 dark:text-slate-200 uppercase tracking-wide">
                              {comp.nome}
                            </h4>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-mono">
                              {comp.operacoes.length} ops
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onAbrirNovaOperacao(roteiro.id, comp.id)}
                              className="px-2 py-1 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 rounded text-[11px] font-semibold flex items-center gap-1"
                            >
                              <Plus className="w-3 h-3" />
                              <span>+ Op</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onExcluirComponente(roteiro.id, comp.id)}
                              title="Excluir Componente"
                              className="p-1 text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Tabela de Operações do Componente */}
                        <div className="space-y-1.5 pt-1">
                          {comp.operacoes.length === 0 ? (
                            <div className="text-[11px] text-slate-400 italic pl-6">
                              Nenhuma operação cadastrada para este componente.
                            </div>
                          ) : (
                            comp.operacoes.map((op, opIdx) => (
                              <div
                                key={op.id}
                                className="flex items-center justify-between gap-3 px-3 py-1.5 bg-white dark:bg-slate-900 rounded-md border border-slate-200/60 dark:border-slate-800 text-xs hover:border-slate-300 transition-colors"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <span className="font-mono text-slate-400 text-[11px] font-bold">
                                    #{opIdx + 1}
                                  </span>
                                  <div className="truncate">
                                    <strong className="text-slate-800 dark:text-slate-200">{op.titulo}</strong>
                                    {op.descricao && (
                                      <span className="text-slate-400 text-[11px] ml-2 hidden sm:inline truncate">
                                        • {op.descricao}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-3 shrink-0">
                                  <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
                                    {op.centro}
                                  </span>
                                  <span className="text-[11px] font-mono font-bold text-amber-600 dark:text-amber-500">
                                    {op.tempo} min
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onEditarOperacao(roteiro.id, comp.id, op.id)}
                                    title="Editar Operação"
                                    className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onExcluirOperacao(roteiro.id, comp.id, op.id)}
                                    title="Excluir Operação"
                                    className="p-1 text-slate-400 hover:text-red-600"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
