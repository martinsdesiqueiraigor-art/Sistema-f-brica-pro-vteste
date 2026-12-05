import React, { useState, useEffect } from 'react';
import { X, CheckCircle2, AlertCircle, Plus, Trash2, Ruler, Package } from 'lucide-react';
import { BoM, CentroTrabalho, InspecaoQualidade, MaterialEstoque, Produto, ItemBoM } from '../../types';
import { calcularConsumoLinearMetros, isMaterialLinear, round3 } from '../../domain';

// Modal BoM Estruturada (com Medida em mm -> Metros para Barras/Tubos e Quantidade Exata para Insumos)
export const ModalNovaBom: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  produtos: Produto[];
  materiais?: MaterialEstoque[];
  bomParaEditar: BoM | null;
  onSalvar: (dados: { id?: number; nome: string; produtoId?: number; componentes: string[]; itens: ItemBoM[] }) => void;
}> = ({ isOpen, onClose, produtos, materiais = [], bomParaEditar, onSalvar }) => {
  const [nome, setNome] = useState('');
  const [produtoId, setProdutoId] = useState<number | undefined>(undefined);
  const [itens, setItens] = useState<ItemBoM[]>([]);
  const [erro, setErro] = useState('');

  // Campos para adicionar novo item na BoM
  const materiaisSelecionaveis = materiais.filter((m) => m.categoria !== 'Produtos Acabados');
  const [origemItem, setOrigemItem] = useState<'estoque' | 'semiacabado'>('estoque');
  const [matSelecionadoId, setMatSelecionadoId] = useState<number>(0);
  const [subProdutoId, setSubProdutoId] = useState<number>(0);
  const [qtdSubProduto, setQtdSubProduto] = useState<number>(1);
  const [nomePeca, setNomePeca] = useState('');
  const [medidaMm, setMedidaMm] = useState<number>(500);
  const [perdaCorteMm, setPerdaCorteMm] = useState<number>(5);
  const [qtdPecasPorProduto, setQtdPecasPorProduto] = useState<number>(1);
  const [qtdInsumo, setQtdInsumo] = useState<number>(1);

  const subprodutosSelecionaveis = produtos.filter(
    (p) => p.id !== produtoId && (p.tipoItem === 'semiacabado' || p.tipoItem !== 'materia_prima')
  );

  useEffect(() => {
    if (bomParaEditar) {
      setNome(bomParaEditar.nome);
      setProdutoId(bomParaEditar.produtoId);
      setItens(bomParaEditar.itens ? [...bomParaEditar.itens] : []);
    } else {
      const p0 = produtos[0];
      setNome(p0?.nome || '');
      setProdutoId(p0?.id);
      setItens([]);
    }
    const m0 = materiaisSelecionaveis[0];
    if (m0) setMatSelecionadoId(m0.id);
    const sub0 = produtos.find((p) => p.tipoItem === 'semiacabado') || produtos[1] || produtos[0];
    if (sub0) setSubProdutoId(sub0.id);
    setOrigemItem('estoque');
    setQtdSubProduto(1);
    setNomePeca('');
    setMedidaMm(500);
    setPerdaCorteMm(5);
    setQtdPecasPorProduto(1);
    setQtdInsumo(1);
    setErro('');
  }, [bomParaEditar, isOpen, produtos]);

  if (!isOpen) return null;

  const matAtual =
    materiaisSelecionaveis.find((m) => m.id === matSelecionadoId) || materiaisSelecionaveis[0];
  const subAtual =
    subprodutosSelecionaveis.find((p) => p.id === subProdutoId) || subprodutosSelecionaveis[0];
  const isLinear = isMaterialLinear(matAtual);
  const metrosCalculadosUnitario = calcularConsumoLinearMetros(
    medidaMm,
    perdaCorteMm,
    qtdPecasPorProduto
  );

  const handleAdicionarItem = () => {
    if (origemItem === 'semiacabado') {
      if (!subAtual) {
        setErro('Cadastre ao menos um item semiacabado no catálogo de Produtos primeiro.');
        return;
      }
      if (qtdSubProduto <= 0) {
        setErro('Informe a quantidade de peças deste subcomponente por unidade montada.');
        return;
      }
      const novoItem: ItemBoM = {
        componenteProdutoId: subAtual.id,
        componenteProdutoNome: subAtual.nome,
        materialNome: subAtual.nome,
        tipoConsumo: 'unitario',
        nomePeca: nomePeca.trim() || subAtual.nome,
        qtdPecasPorProduto: Math.max(1, Math.round(qtdSubProduto)),
        quantidadePorUnidade: round3(qtdSubProduto),
        unidade: 'un',
      };
      setItens((prev) => [...prev, novoItem]);
      setNomePeca('');
      setErro('');
      return;
    }

    if (!matAtual) {
      setErro('Cadastre ao menos uma matéria-prima ou insumo no Estoque primeiro.');
      return;
    }

    if (isLinear) {
      if (medidaMm <= 0) {
        setErro('Informe a medida de corte da peça em milímetros (mm).');
        return;
      }
      const novoItem: ItemBoM = {
        materialId: matAtual.id,
        materialNome: matAtual.nome,
        tipoConsumo: 'linear_metros',
        nomePeca: nomePeca.trim() || 'Peça Cortada',
        medidaMm: Math.max(1, medidaMm),
        perdaCorteMm: Math.max(0, perdaCorteMm),
        qtdPecasPorProduto: Math.max(1, qtdPecasPorProduto),
        quantidadePorUnidade: metrosCalculadosUnitario,
        unidade: 'metros',
      };
      setItens((prev) => [...prev, novoItem]);
      setNomePeca('');
      setErro('');
    } else {
      if (qtdInsumo <= 0) {
        setErro('Informe a quantidade do insumo/componente maior que zero.');
        return;
      }
      const novoItem: ItemBoM = {
        materialId: matAtual.id,
        materialNome: matAtual.nome,
        tipoConsumo: 'unitario',
        quantidadePorUnidade: round3(qtdInsumo),
        unidade: matAtual.unidade || 'un',
      };
      setItens((prev) => [...prev, novoItem]);
      setErro('');
    }
  };

  const handleRemoverItem = (idx: number) => {
    setItens((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) {
      setErro('Informe o nome do produto.');
      return;
    }
    if (itens.length === 0) {
      setErro('Adicione pelo menos 1 matéria-prima ou insumo à estrutura do produto.');
      return;
    }

    const componentesResumo = itens.map((it) =>
      it.componenteProdutoId
        ? `${it.componenteProdutoNome || it.materialNome} (OP Filha)`
        : it.tipoConsumo === 'linear_metros'
        ? `${it.nomePeca || 'Peça'} (${it.materialNome} - ${it.medidaMm}mm)`
        : `${it.materialNome}`
    );

    const prodMatch = produtos.find((p) => p.nome.toLowerCase() === nome.trim().toLowerCase());

    onSalvar({
      id: bomParaEditar?.id,
      nome: nome.trim(),
      produtoId: produtoId || prodMatch?.id,
      componentes: componentesResumo,
      itens,
    });
    onClose();
  };

  return (
    <div
      id="modalNovaBom"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 my-8 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-bold flex items-center gap-2">
              <span>📐</span> {bomParaEditar ? 'Editar Estrutura & Medidas (BoM)' : 'Nova Estrutura de Produto & Medidas (BoM)'}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Defina as medidas das peças em barras/tubos (calculado em metros) e as quantidades exatas dos insumos
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        {erro && (
          <div className="mt-3 p-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 rounded-lg text-xs flex items-center gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{erro}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Seleção do Produto */}
          <div>
            <label htmlFor="fBomNomeSelect" className="block text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-1">
              Produto / Conjunto Acabado *
            </label>
            <select
              id="fBomNomeSelect"
              value={nome}
              onChange={(e) => {
                setNome(e.target.value);
                const p = produtos.find((x) => x.nome === e.target.value);
                setProdutoId(p?.id);
              }}
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-semibold"
              required
            >
              {produtos.map((p) => (
                <option key={p.id} value={p.nome}>
                  {p.nome} ({p.codigo})
                </option>
              ))}
            </select>
          </div>

          {/* Bloco Adicionar Material / Insumo / Subproduto Fabricado */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setOrigemItem('estoque')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    origemItem === 'estoque'
                      ? 'bg-slate-900 dark:bg-amber-600 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Matéria-Prima / Insumo (Estoque)
                </button>
                <button
                  type="button"
                  onClick={() => setOrigemItem('semiacabado')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    origemItem === 'semiacabado'
                      ? 'bg-amber-600 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  Subconjunto Fabricado (OP Filha)
                </button>
              </div>
              {origemItem === 'estoque' && matAtual && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                  Unidade Estoque: <strong>{matAtual.unidade || 'un'}</strong>
                </span>
              )}
            </div>

            {origemItem === 'semiacabado' ? (
              <div className="space-y-2.5">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                    Item Fabricado Interno (Gera OP Filha automática com roteiro próprio)
                  </label>
                  <select
                    value={subAtual?.id || ''}
                    onChange={(e) => setSubProdutoId(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-semibold"
                  >
                    {subprodutosSelecionaveis.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.nome} [{p.codigo}] {p.tipoItem === 'semiacabado' ? '· Semiacabado' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
                  <div className="flex-1">
                    <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                      Quantidade por 1 unidade do produto pai
                    </label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={qtdSubProduto}
                      onChange={(e) => setQtdSubProduto(Math.max(1, parseInt(e.target.value) || 1))}
                      className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono font-bold"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleAdicionarItem}
                    className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Vincular Subconjunto
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <select
                    value={matAtual?.id || ''}
                    onChange={(e) => setMatSelecionadoId(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-semibold"
                  >
                    {materiaisSelecionaveis.map((m) => (
                      <option key={m.id} value={m.id}>
                        [{m.categoria}] {m.nome} — Saldo: {m.quantidade} {m.unidade || 'un'}
                      </option>
                    ))}
                  </select>
                </div>

                {isLinear ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      <div className="col-span-2 sm:col-span-1">
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Nome da Peça</label>
                        <input
                          type="text"
                          value={nomePeca}
                          onChange={(e) => setNomePeca(e.target.value)}
                          placeholder="Ex: Haste, Camisa"
                          className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Medida Peça (mm)</label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={medidaMm}
                          onChange={(e) => setMedidaMm(parseFloat(e.target.value) || 0)}
                          className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Perda Serra (mm)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          value={perdaCorteMm}
                          onChange={(e) => setPerdaCorteMm(parseFloat(e.target.value) || 0)}
                          className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">Qtd Peças/Unid</label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={qtdPecasPorProduto}
                          onChange={(e) => setQtdPecasPorProduto(parseInt(e.target.value) || 1)}
                          className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono font-bold"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
                      <span className="text-[11px] font-mono text-amber-700 dark:text-amber-400 font-semibold">
                        📐 Cálculo em Metros: ({medidaMm}mm + {perdaCorteMm}mm) × {qtdPecasPorProduto} ÷ 1000 ={' '}
                        <strong>{metrosCalculadosUnitario.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} m/un</strong>
                      </span>
                      <button
                        type="button"
                        onClick={handleAdicionarItem}
                        className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold flex items-center gap-1 self-end cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Adicionar Barra/Tubo
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2.5">
                    <div className="flex-1">
                      <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                        Quantidade Utilizada por 1 Produto ({matAtual?.unidade || 'un'})
                      </label>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={qtdInsumo}
                        onChange={(e) => setQtdInsumo(parseFloat(e.target.value) || 0)}
                        className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono font-bold"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAdicionarItem}
                      className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-900 dark:bg-amber-600 dark:hover:bg-amber-500 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Adicionar Insumo
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Lista de Itens Adicionados */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
              <span>Itens da Estrutura Técnica ({itens.length})</span>
              <span className="text-[11px] font-normal text-slate-400">
                Base para explosão de OPs filhas, reserva e baixa automática (Backflush)
              </span>
            </div>

            {itens.length === 0 ? (
              <div className="p-4 text-center text-xs text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg">
                Nenhum item adicionado ainda. Selecione os materiais ou subconjuntos acima e clique em Adicionar.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg">
                {itens.map((it, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 bg-white dark:bg-slate-900 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {it.componenteProdutoId ? (
                          <span className="text-amber-700 dark:text-amber-400 font-bold mr-1.5">[OP Filha · Semiacabado]</span>
                        ) : it.tipoConsumo === 'linear_metros' && it.nomePeca ? (
                          <span className="text-amber-600 dark:text-amber-400 mr-1.5">[{it.nomePeca}]</span>
                        ) : null}
                        {it.componenteProdutoNome || it.materialNome}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        {it.componenteProdutoId
                          ? `Subconjunto fabricado: ${it.qtdPecasPorProduto || it.quantidadePorUnidade} un/un (dispara OP dependente)`
                          : it.tipoConsumo === 'linear_metros'
                          ? `${it.qtdPecasPorProduto || 1}x peça de ${it.medidaMm}mm (+${it.perdaCorteMm || 0}mm corte) = ${it.quantidadePorUnidade.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} metros/un`
                          : `Consumo: ${it.quantidadePorUnidade.toLocaleString('pt-BR', { maximumFractionDigits: 3 })} ${it.unidade || 'un'}/un`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoverItem(idx)}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer shrink-0"
                      title="Remover item"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer">
              Cancelar
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-slate-800 dark:bg-amber-600 rounded-lg shadow-md flex items-center gap-1.5 cursor-pointer">
              <CheckCircle2 className="w-4 h-4" />
              Salvar Estrutura BoM
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// Modal Centro de Trabalho
export const ModalNovoCentro: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  centroParaEditar: CentroTrabalho | null;
  onSalvar: (dados: {
    id?: number;
    nome: string;
    capacidade: number;
    capacidadeHorasDia?: number;
    eficiencia: number;
    operador: string;
  }) => void;
}> = ({ isOpen, onClose, centroParaEditar, onSalvar }) => {
  const [nome, setNome] = useState('');
  const [capacidadeHorasDia, setCapacidadeHorasDia] = useState(8);
  const [eficiencia, setEficiencia] = useState(90);
  const [operador, setOperador] = useState('');

  useEffect(() => {
    if (centroParaEditar) {
      setNome(centroParaEditar.nome);
      setCapacidadeHorasDia(centroParaEditar.capacidadeHorasDia ?? 8);
      setEficiencia(centroParaEditar.eficiencia);
      setOperador(centroParaEditar.operador);
    } else {
      setNome('');
      setCapacidadeHorasDia(8);
      setEficiencia(90);
      setOperador('');
    }
  }, [centroParaEditar, isOpen]);

  if (!isOpen) return null;

  return (
    <div
      id="modalNovoCentro"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <span>🔧</span> {centroParaEditar ? 'Editar Centro' : 'Novo Centro de Trabalho'}
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const horasValidas = Math.min(24, Math.max(0.5, capacidadeHorasDia || 8));
            const effValida = Math.min(100, Math.max(1, eficiencia));
            const capEstimada = centroParaEditar?.capacidade || Math.max(1, Math.round(horasValidas * 4));
            onSalvar({
              id: centroParaEditar?.id,
              nome: nome.trim(),
              capacidade: capEstimada,
              capacidadeHorasDia: horasValidas,
              eficiencia: effValida,
              operador: operador.trim() || 'Não atribuído',
            });
            onClose();
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label htmlFor="fCentroNomeInput" className="block text-sm font-semibold mb-1">
              Nome do Centro *
            </label>
            <input
              id="fCentroNomeInput"
              type="text"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex: Torno CNC, Solda Robotizada..."
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fCentroCapacidadeInput" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Carga Disponível (horas/dia)
              </label>
              <input
                id="fCentroCapacidadeInput"
                type="number"
                min="0.5"
                max="24"
                step="0.5"
                value={capacidadeHorasDia}
                onChange={(e) => setCapacidadeHorasDia(parseFloat(e.target.value) || 8)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono tabular-nums"
              />
              <span className="text-[10px] text-slate-400 block mt-1">
                Ex: 8h (1 turno), 16h (2 turnos)
              </span>
            </div>

            <div>
              <label htmlFor="fCentroEficienciaInput" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Eficiência (%)
              </label>
              <input
                id="fCentroEficienciaInput"
                type="number"
                min="1"
                max="100"
                value={eficiencia}
                onChange={(e) => setEficiencia(parseInt(e.target.value) || 1)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div>
            <label htmlFor="fCentroOperadorInput" className="block text-sm font-semibold mb-1">
              Operador Responsável
            </label>
            <input
              id="fCentroOperadorInput"
              type="text"
              value={operador}
              onChange={(e) => setOperador(e.target.value)}
              placeholder="Ex: Carlos Silva"
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg">
              Cancelar
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-slate-800 dark:bg-amber-600 rounded-lg shadow-md flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Salvar Centro
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// Modal Inspeção Qualidade
export const ModalNovaInspecao: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  produtos: Produto[];
  inspecaoParaEditar: InspecaoQualidade | null;
  onSalvar: (dados: {
    id?: number;
    produto: string;
    tipo: 'Hidráulico' | 'Dimensional' | 'Visual' | 'Funcional';
    resultado: 'aprovado' | 'reprovado' | 'pendente';
    observacoes: string;
  }) => void;
}> = ({ isOpen, onClose, produtos, inspecaoParaEditar, onSalvar }) => {
  const [produto, setProduto] = useState('');
  const [tipo, setTipo] = useState<'Hidráulico' | 'Dimensional' | 'Visual' | 'Funcional'>('Hidráulico');
  const [resultado, setResultado] = useState<'aprovado' | 'reprovado' | 'pendente'>('aprovado');
  const [observacoes, setObservacoes] = useState('');

  useEffect(() => {
    if (inspecaoParaEditar) {
      setProduto(inspecaoParaEditar.produto);
      setTipo(inspecaoParaEditar.tipo);
      setResultado(inspecaoParaEditar.resultado);
      setObservacoes(inspecaoParaEditar.observacoes || '');
    } else {
      setProduto(produtos[0]?.nome || '');
      setTipo('Hidráulico');
      setResultado('aprovado');
      setObservacoes('');
    }
  }, [inspecaoParaEditar, isOpen, produtos]);

  if (!isOpen) return null;

  return (
    <div
      id="modalNovaInspecao"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <span>✅</span> {inspecaoParaEditar ? 'Editar Inspeção' : 'Nova Inspeção de Qualidade'}
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSalvar({
              id: inspecaoParaEditar?.id,
              produto: produto.trim(),
              tipo,
              resultado,
              observacoes: observacoes.trim(),
            });
            onClose();
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label htmlFor="fInspecaoProdutoInput" className="block text-sm font-semibold mb-1">
              Produto / Ordem *
            </label>
            <input
              id="fInspecaoProdutoInput"
              type="text"
              list="lista-produtos-insp"
              value={produto}
              onChange={(e) => setProduto(e.target.value)}
              placeholder="Ex: CH-001 - Cilindro Série 150"
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
              required
            />
            <datalist id="lista-produtos-insp">
              {produtos.map((p) => (
                <option key={p.id} value={p.nome} />
              ))}
            </datalist>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fInspecaoTipoSelect" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Tipo de Teste *
              </label>
              <select
                id="fInspecaoTipoSelect"
                value={tipo}
                onChange={(e) => setTipo(e.target.value as any)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
              >
                <option value="Hidráulico">Hidráulico (Pressão)</option>
                <option value="Dimensional">Dimensional</option>
                <option value="Visual">Visual / Acabamento</option>
                <option value="Funcional">Funcional</option>
              </select>
            </div>

            <div>
              <label htmlFor="fInspecaoResultadoSelect" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Resultado *
              </label>
              <select
                id="fInspecaoResultadoSelect"
                value={resultado}
                onChange={(e) => setResultado(e.target.value as any)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-semibold"
              >
                <option value="aprovado">✅ Aprovado</option>
                <option value="reprovado">❌ Reprovado</option>
                <option value="pendente">⏳ Pendente</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="fInspecaoObsTextarea" className="block text-sm font-semibold mb-1">
              Observações / Laudo
            </label>
            <textarea
              id="fInspecaoObsTextarea"
              rows={2}
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              placeholder="Valores medidos, pressões atingidas, observações técnicas..."
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg">
              Cancelar
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-slate-800 dark:bg-amber-600 rounded-lg shadow-md flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Salvar Laudo
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// Modal Material de Estoque
export const ModalNovoMaterial: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  materialParaEditar: MaterialEstoque | null;
  onSalvar: (dados: {
    id?: number;
    nome: string;
    categoria: 'Matéria-prima' | 'Produtos Acabados' | 'Insumos' | 'Componentes';
    quantidade: number;
    minimo: number;
    localizacao: string;
    unidade?: string;
    comprimentoBarraPadrao?: number;
  }) => void;
}> = ({ isOpen, onClose, materialParaEditar, onSalvar }) => {
  const [nome, setNome] = useState('');
  const [categoria, setCategoria] = useState<'Matéria-prima' | 'Produtos Acabados' | 'Insumos' | 'Componentes'>('Matéria-prima');
  const [quantidade, setQuantidade] = useState(12);
  const [minimo, setMinimo] = useState(6);
  const [localizacao, setLocalizacao] = useState('');
  const [unidade, setUnidade] = useState('metros');
  const [comprimentoBarraPadrao, setComprimentoBarraPadrao] = useState<number>(6);

  useEffect(() => {
    if (materialParaEditar) {
      setNome(materialParaEditar.nome);
      setCategoria(materialParaEditar.categoria);
      setQuantidade(materialParaEditar.quantidade);
      setMinimo(materialParaEditar.minimo);
      setLocalizacao(materialParaEditar.localizacao);
      setUnidade(materialParaEditar.unidade || 'un');
      setComprimentoBarraPadrao(materialParaEditar.comprimentoBarraPadrao || 6);
    } else {
      setNome('');
      setCategoria('Matéria-prima');
      setQuantidade(12);
      setMinimo(6);
      setLocalizacao('Almoxarifado Central');
      setUnidade('metros');
      setComprimentoBarraPadrao(6);
    }
  }, [materialParaEditar, isOpen]);

  if (!isOpen) return null;

  return (
    <div
      id="modalNovoMaterial"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <span>📦</span> {materialParaEditar ? 'Editar Item no Estoque' : 'Novo Item no Estoque'}
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSalvar({
              id: materialParaEditar?.id,
              nome: nome.trim(),
              categoria,
              quantidade: round3(Math.max(0, quantidade)),
              minimo: round3(Math.max(0, minimo)),
              localizacao: localizacao.trim(),
              unidade,
              comprimentoBarraPadrao: unidade === 'metros' ? Math.max(0.5, comprimentoBarraPadrao) : undefined,
            });
            onClose();
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label htmlFor="fMaterialNomeInput" className="block text-sm font-semibold mb-1">
              Nome do Material / Insumo *
            </label>
            <input
              id="fMaterialNomeInput"
              type="text"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex: Barra Aço SAE 1045 Ø50mm, Kit Vedação..."
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fMaterialCategoriaSelect" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Categoria
              </label>
              <select
                id="fMaterialCategoriaSelect"
                value={categoria}
                onChange={(e) => setCategoria(e.target.value as any)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
              >
                <option value="Matéria-prima">Matéria-prima</option>
                <option value="Produtos Acabados">Produtos Acabados</option>
                <option value="Insumos">Insumos</option>
                <option value="Componentes">Componentes</option>
              </select>
            </div>

            <div>
              <label htmlFor="fMaterialUnidadeSelect" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Unidade de Controle
              </label>
              <select
                id="fMaterialUnidadeSelect"
                value={unidade}
                onChange={(e) => setUnidade(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
              >
                <option value="metros">metros (barras / tubos)</option>
                <option value="un">un (unidades)</option>
                <option value="peças">peças</option>
                <option value="jogos">jogos / kits</option>
                <option value="litros">litros</option>
                <option value="kg">kg (quilos)</option>
              </select>
            </div>
          </div>

          {unidade === 'metros' && (
            <div className="p-2.5 rounded-lg bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50">
              <label htmlFor="fBarraPadraoInput" className="block text-[11px] font-bold text-amber-900 dark:text-amber-300 mb-1">
                Comprimento Comercial por Barra (metros - opcional)
              </label>
              <input
                id="fBarraPadraoInput"
                type="number"
                min="0.5"
                step="0.5"
                value={comprimentoBarraPadrao}
                onChange={(e) => setComprimentoBarraPadrao(parseFloat(e.target.value) || 6)}
                className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 rounded-lg text-xs font-mono"
              />
              <span className="text-[10px] text-amber-700 dark:text-amber-400 block mt-1">
                Equivale a {(quantidade / (comprimentoBarraPadrao || 6)).toFixed(1)} barras de {comprimentoBarraPadrao}m em estoque.
              </span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fMaterialQtdInput" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Saldo Atual ({unidade})
              </label>
              <input
                id="fMaterialQtdInput"
                type="number"
                min="0"
                step="0.01"
                value={quantidade}
                onChange={(e) => setQuantidade(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono"
                required
              />
            </div>

            <div>
              <label htmlFor="fMaterialMinimoInput" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Estoque Mínimo ({unidade})
              </label>
              <input
                id="fMaterialMinimoInput"
                type="number"
                min="0"
                step="0.01"
                value={minimo}
                onChange={(e) => setMinimo(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono"
                required
              />
            </div>
          </div>

          <div>
            <label htmlFor="fMaterialLocInput" className="block text-sm font-semibold mb-1">
              Localização Física
            </label>
            <input
              id="fMaterialLocInput"
              type="text"
              value={localizacao}
              onChange={(e) => setLocalizacao(e.target.value)}
              placeholder="Ex: Rua A - Prateleira 2, Almoxarifado B..."
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg">
              Cancelar
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-slate-800 dark:bg-amber-600 rounded-lg shadow-md flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Salvar Estoque
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// Modal Movimentação de Estoque
export const ModalMovimentacao: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  materiais: MaterialEstoque[];
  onMovimentar: (materialId: number, tipo: 'entrada' | 'saida', quantidade: number) => void;
}> = ({ isOpen, onClose, materiais, onMovimentar }) => {
  const [materialId, setMaterialId] = useState<number>(materiais[0]?.id || 0);
  const [tipo, setTipo] = useState<'entrada' | 'saida'>('entrada');
  const [quantidade, setQuantidade] = useState<number>(1);
  const [erro, setErro] = useState('');

  if (!isOpen) return null;

  const matObj = materiais.find((m) => m.id === materialId) || materiais[0];

  return (
    <div
      id="modalMovimentacao"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 text-slate-800 dark:text-slate-100">
        <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <span>📊</span> Movimentação de Estoque
          </h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
            <X className="w-5 h-5" />
          </button>
        </div>

        {erro && (
          <div className="mt-3 p-2 bg-red-50 text-red-600 rounded text-xs flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5" />
            {erro}
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const livreReal = matObj ? round3(Math.max(0, matObj.quantidade - (matObj.reservado || 0))) : 0;
            if (tipo === 'saida' && matObj && livreReal < quantidade) {
              setErro(`Saldo disponível insuficiente! Físico: ${round3(matObj.quantidade)}, Reservado OPs: ${round3(matObj.reservado || 0)}. Saldo livre para saída: ${livreReal} ${matObj.unidade || 'un'}`);
              return;
            }
            onMovimentar(materialId || materiais[0]?.id, tipo, round3(Math.max(0.01, quantidade)));
            onClose();
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label htmlFor="fMovMaterialSelect" className="block text-sm font-semibold mb-1">
              Material *
            </label>
            <select
              id="fMovMaterialSelect"
              value={materialId || materiais[0]?.id}
              onChange={(e) => {
                setMaterialId(Number(e.target.value));
                setErro('');
              }}
              className="w-full px-3.5 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm"
            >
              {materiais.map((m) => {
                const livre = round3(Math.max(0, m.quantidade - (m.reservado || 0)));
                return (
                  <option key={m.id} value={m.id}>
                    {m.nome} [Físico: {round3(m.quantidade)} | Livre: {livre} {m.unidade || 'un'}]
                  </option>
                );
              })}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fMovTipoSelect" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Tipo de Operação *
              </label>
              <select
                id="fMovTipoSelect"
                value={tipo}
                onChange={(e) => setTipo(e.target.value as 'entrada' | 'saida')}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-semibold"
              >
                <option value="entrada">📥 Entrada (Compra/Produzido)</option>
                <option value="saida">📤 Saída (Consumo/Envio)</option>
              </select>
            </div>

            <div>
              <label htmlFor="fMovQtdInput" className="block text-xs font-semibold mb-1 text-slate-600 dark:text-slate-400">
                Quantidade ({matObj?.unidade || 'un'}) *
              </label>
              <input
                id="fMovQtdInput"
                type="number"
                min="0.01"
                step="0.01"
                value={quantidade}
                onChange={(e) => setQuantidade(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-semibold font-mono"
                required
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg">
              Cancelar
            </button>
            <button type="submit" className="px-5 py-2 text-sm font-semibold text-white bg-slate-800 dark:bg-amber-600 rounded-lg shadow-md flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" />
              Confirmar Movimentação
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
