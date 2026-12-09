import React, { useState } from 'react';
import { Plus, ArrowDownUp, Search, Edit3, Trash2, AlertTriangle, CheckCircle2, Lock, Package, Layers, ShieldAlert } from 'lucide-react';
import { MaterialEstoque } from '../types';
import { fmtNum, round3 } from '../domain';

interface Props {
  materiais: MaterialEstoque[];
  onAbrirNovoMaterial: () => void;
  onAbrirMovimentacao: () => void;
  onEditarMaterial: (material: MaterialEstoque) => void;
  onExcluirMaterial: (id: number) => void;
}

export const EstoqueView: React.FC<Props> = ({
  materiais,
  onAbrirNovoMaterial,
  onAbrirMovimentacao,
  onEditarMaterial,
  onExcluirMaterial,
}) => {
  const [busca, setBusca] = useState('');
  const [categoriaFiltro, setCategoriaFiltro] = useState('todas');

  const filtrados = materiais.filter((m) => {
    if (categoriaFiltro !== 'todas' && m.categoria !== categoriaFiltro) return false;
    if (busca.trim()) {
      const b = busca.toLowerCase();
      return m.nome.toLowerCase().includes(b) || m.localizacao.toLowerCase().includes(b);
    }
    return true;
  });

  // Métricas de Almoxarifado em Tempo Real
  const totalItens = materiais.length;
  // Somar metros com peças e jogos não faz sentido: soma por unidade.
  const somarPorUnidade = (valor: (m: (typeof materiais)[number]) => number): string => {
    const porUnidade = new Map<string, number>();
    materiais.forEach((m) => {
      const u = (m.unidade || 'un').trim();
      porUnidade.set(u, round3((porUnidade.get(u) || 0) + valor(m)));
    });
    const partes = [...porUnidade.entries()]
      .filter(([, v]) => v > 0)
      .map(([u, v]) => `${fmtNum(v)} ${u === 'metros' ? 'm' : u}`);
    return partes.length > 0 ? partes.join(' · ') : '0';
  };
  const totalFisico = somarPorUnidade((m) => m.quantidade || 0);
  const totalReservado = somarPorUnidade((m) => m.reservado || 0);
  const totalDisponivel = somarPorUnidade((m) => Math.max(0, (m.quantidade || 0) - (m.reservado || 0)));
  const itensCriticos = materiais.filter((m) => {
    const disp = round3((m.quantidade || 0) - (m.reservado || 0));
    return disp <= 0 || (m.quantidade || 0) <= (m.minimo || 0);
  }).length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            Estoque & Almoxarifado
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Gestão com verificação de disponibilidade, reserva em OPs e baixa automática (Backflush)
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            id="btnEstoqueMovimentar"
            type="button"
            onClick={onAbrirMovimentacao}
            className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-md transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowDownUp className="w-4 h-4" />
            <span>Movimentar (+/-)</span>
          </button>
          <button
            id="btnNovoMaterialHeader"
            type="button"
            onClick={onAbrirNovoMaterial}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white rounded-lg text-xs font-bold shadow-md hover:shadow-lg transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Item</span>
          </button>
        </div>
      </div>

      {/* KPI Cards de Controle de Estoque */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-600 dark:text-blue-400">
            <Package className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-semibold text-slate-400 uppercase block">Total SKUs</span>
            <strong className="text-base font-extrabold text-slate-800 dark:text-slate-100">{totalItens} itens</strong>
          </div>
        </div>

        <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
            <Layers className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-semibold text-slate-400 uppercase block">Saldo Físico</span>
            <strong className="text-sm font-extrabold text-slate-800 dark:text-slate-100 leading-snug block">{totalFisico}</strong>
          </div>
        </div>

        <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/20 dark:bg-amber-950/10 shadow-xs flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400">
            <Lock className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 uppercase block">Reservado OPs</span>
            <strong className="text-sm font-extrabold text-amber-700 dark:text-amber-300 leading-snug block">{totalReservado}</strong>
          </div>
        </div>

        <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/20 dark:bg-emerald-950/10 shadow-xs flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 uppercase block">Disponível Real</span>
            <strong className="text-sm font-extrabold text-emerald-700 dark:text-emerald-300 leading-snug block">{totalDisponivel}</strong>
          </div>
        </div>

        <div className="p-3 bg-white dark:bg-slate-900 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/20 dark:bg-red-950/10 shadow-xs flex items-center gap-3 col-span-2 lg:col-span-1">
          <div className="p-2.5 rounded-lg bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-400">
            <ShieldAlert className="w-4 h-4" />
          </div>
          <div>
            <span className="text-[10px] font-semibold text-red-600 dark:text-red-400 uppercase block">Alertas Ruptura</span>
            <strong className="text-base font-extrabold text-red-700 dark:text-red-400">{itensCriticos} itens</strong>
          </div>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar material ou localização..."
            className="w-full pl-9 pr-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-200 outline-hidden"
          />
        </div>

        <select
          value={categoriaFiltro}
          onChange={(e) => setCategoriaFiltro(e.target.value)}
          className="w-full sm:w-56 px-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300"
        >
          <option value="todas">Todas as Categorias</option>
          <option value="Matéria-prima">Matéria-prima</option>
          <option value="Produtos Acabados">Produtos Acabados</option>
          <option value="Insumos">Insumos</option>
          <option value="Componentes">Componentes</option>
        </select>
      </div>

      {/* Tabela de Estoque */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-800">
              <th className="py-3 px-4">ITEM / MATERIAL</th>
              <th className="py-3 px-4">CATEGORIA</th>
              <th className="py-3 px-4 text-center">SALDO FÍSICO</th>
              <th className="py-3 px-4 text-center">RESERVADO (OPs)</th>
              <th className="py-3 px-4 text-center">DISPONÍVEL REAL</th>
              <th className="py-3 px-4 text-center">ESTOQUE MÍNIMO</th>
              <th className="py-3 px-4">LOCALIZAÇÃO</th>
              <th className="py-3 px-4">STATUS</th>
              <th className="py-3 px-4 text-right">AÇÕES</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtrados.map((m) => {
              const reservado = round3(m.reservado || 0);
              const disponivel = round3(Math.max(0, m.quantidade - reservado));
              const isRuptura = disponivel <= 0;
              const isAbaixoMinimo = !isRuptura && disponivel < m.minimo;
              const isLinear = (m.unidade === 'metros' || m.unidade === 'm') && m.comprimentoBarraPadrao;

              return (
                <tr key={m.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors">
                  <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                    {m.nome}
                  </td>
                  <td className="py-3 px-4 text-slate-500">
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[11px]">
                      {m.categoria}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-center font-mono font-bold text-slate-800 dark:text-slate-200 text-sm">
                    <div>
                      {fmtNum(m.quantidade)} <span className="text-xs font-normal text-slate-400">{m.unidade || 'un'}</span>
                    </div>
                    {isLinear && m.comprimentoBarraPadrao && (
                      <span className="text-[10px] font-normal text-slate-400 block">
                        ≈ {fmtNum(Math.round((m.quantidade / m.comprimentoBarraPadrao) * 10) / 10)} barras de {m.comprimentoBarraPadrao}m
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-center">
                    {reservado > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 font-mono font-bold text-xs border border-amber-200 dark:border-amber-800">
                        <Lock className="w-3 h-3" />
                        {fmtNum(reservado)} {m.unidade || 'un'}
                      </span>
                    ) : (
                      <span className="text-slate-400 font-mono text-xs">0 {m.unidade || 'un'}</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-center font-mono font-bold text-sm">
                    <span className={disponivel > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                      {fmtNum(disponivel)} <span className="text-xs font-normal text-slate-400">{m.unidade || 'un'}</span>
                    </span>
                    {isLinear && m.comprimentoBarraPadrao && (
                      <span className="text-[10px] font-normal text-slate-400 block">
                        ≈ {fmtNum(Math.round((disponivel / m.comprimentoBarraPadrao) * 10) / 10)} barras de {m.comprimentoBarraPadrao}m
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-center font-mono text-slate-500">
                    {fmtNum(m.minimo)} {m.unidade || 'un'}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                    {m.localizacao || '-'}
                  </td>
                  <td className="py-3 px-4">
                    {isRuptura ? (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Ruptura Total
                      </span>
                    ) : isAbaixoMinimo ? (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 inline-flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Abaixo Mínimo
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> Disponível
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => onEditarMaterial(m)}
                        title="Editar Material"
                        className="p-1.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onExcluirMaterial(m.id)}
                        title="Excluir Material"
                        className="p-1.5 rounded text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
