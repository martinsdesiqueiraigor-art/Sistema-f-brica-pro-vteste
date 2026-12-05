import React from 'react';
import { Plus, Edit3, Trash2, Layers, CheckCircle2, AlertTriangle, PackageCheck } from 'lucide-react';
import { BoM, MaterialEstoque } from '../types';

interface Props {
  boms: BoM[];
  materiais?: MaterialEstoque[];
  onAbrirNovaBom: () => void;
  onEditarBom: (bom: BoM) => void;
  onExcluirBom: (id: number) => void;
}

export const BomView: React.FC<Props> = ({
  boms,
  materiais = [],
  onAbrirNovaBom,
  onEditarBom,
  onExcluirBom,
}) => {
  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <span>📐</span> Estruturas de Produto (BoM - Bill of Materials)
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Lista técnica de componentes, subconjuntos e matérias-primas por produto
          </p>
        </div>

        <button
          type="button"
          onClick={onAbrirNovaBom}
          className="px-4 py-2 bg-slate-800 dark:bg-amber-600 text-white rounded-lg text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>+ Nova BoM</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {boms.length === 0 ? (
          <div className="col-span-full p-8 text-center bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 text-sm">
            Nenhuma estrutura cadastrada.
          </div>
        ) : (
          boms.map((bom) => {
            const coberturaEstoque = (() => {
              if (!materiais.length || !bom.itens || bom.itens.length === 0) return null;
              let maxUnidades = Infinity;
              let itemGargalo = '';

              for (const item of bom.itens) {
                if (item.componenteProdutoId) continue;
                const mat = materiais.find(
                  (m) =>
                    (item.materialId && m.id === item.materialId) ||
                    m.nome.toLowerCase() === item.materialNome.toLowerCase()
                );
                if (!mat) {
                  maxUnidades = 0;
                  itemGargalo = item.materialNome;
                  break;
                }
                const disp = Math.max(0, (mat.quantidade || 0) - (mat.reservado || 0));
                const qtdPorUn = item.quantidadePorUnidade || 1;
                const possiveis = Math.floor(disp / qtdPorUn);
                if (possiveis < maxUnidades) {
                  maxUnidades = possiveis;
                  itemGargalo = item.materialNome;
                }
              }

              if (maxUnidades === Infinity) return null;
              return { maxUnidades, itemGargalo };
            })();

            return (
              <div
                key={bom.id}
                className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-4 shadow-xs space-y-3"
              >
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">🔩</span>
                    <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100">{bom.nome}</h3>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    {bom.itens && bom.itens.length > 0 ? bom.itens.length : bom.componentes.length} itens
                  </span>
                </div>

                {coberturaEstoque && (
                  <div className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-100 dark:border-slate-800 font-mono">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">Estoque de Insumos:</span>
                    {coberturaEstoque.maxUnidades > 0 ? (
                      <span className="font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 text-[11px]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Cobre até {coberturaEstoque.maxUnidades} lotes/un</span>
                      </span>
                    ) : (
                      <span className="font-bold text-red-600 dark:text-red-400 flex items-center gap-1 text-[11px]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Falta estoque ({coberturaEstoque.itemGargalo})</span>
                      </span>
                    )}
                  </div>
                )}

              {/* Árvore de Componentes e Medidas */}
              <div className="py-2.5 px-3 bg-slate-50 dark:bg-slate-800/50 rounded-lg font-mono text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
                <div className="font-bold text-amber-700 dark:text-amber-400">
                  📦 {bom.nome} (1 unidade montada)
                </div>
                {bom.itens && bom.itens.length > 0 ? (
                  bom.itens.map((item, i) => {
                    const isSubproduto = Boolean(item.componenteProdutoId);
                    return (
                      <div
                        key={i}
                        className="pl-4 text-slate-600 dark:text-slate-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 border-b border-slate-200/50 dark:border-slate-700/40 pb-1 last:border-none last:pb-0"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-slate-400">├──</span>
                          <span>{isSubproduto ? '⚙️' : item.tipoConsumo === 'linear_metros' ? '📏' : '🔩'}</span>
                          {isSubproduto ? (
                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 shrink-0">
                              OP Filha · Semiacabado
                            </span>
                          ) : item.tipoConsumo === 'linear_metros' && item.nomePeca ? (
                            <span className="font-bold text-amber-700 dark:text-amber-400 shrink-0">[{item.nomePeca}]</span>
                          ) : null}
                          <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                            {isSubproduto ? item.componenteProdutoNome || item.materialNome : item.materialNome}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 pl-6 sm:pl-0 shrink-0 tabular-nums">
                          {isSubproduto ? (
                            <strong className="text-amber-700 dark:text-amber-400">
                              {(item.qtdPecasPorProduto || item.quantidadePorUnidade).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} un/un (gera OP)
                            </strong>
                          ) : item.tipoConsumo === 'linear_metros' && item.medidaMm ? (
                            <>
                              {item.qtdPecasPorProduto || 1}x {item.medidaMm}mm (+{item.perdaCorteMm || 0}mm) →{' '}
                              <strong className="text-slate-800 dark:text-slate-200">
                                {item.quantidadePorUnidade.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} m/un
                              </strong>
                            </>
                          ) : (
                            <strong className="text-slate-800 dark:text-slate-200">
                              {item.quantidadePorUnidade.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} {item.unidade || 'un'}/un
                            </strong>
                          )}
                        </span>
                      </div>
                    );
                  })
                ) : (
                  bom.componentes.map((c, i) => (
                    <div key={i} className="pl-4 text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                      <span className="text-slate-400">├──</span>
                      <span>🔩 {c}</span>
                    </div>
                  ))
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => onEditarBom(bom)}
                  className="px-2.5 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded font-medium flex items-center gap-1"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Editar</span>
                </button>
                <button
                  type="button"
                  onClick={() => onExcluirBom(bom.id)}
                  className="px-2.5 py-1 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded font-medium flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir</span>
                </button>
              </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
