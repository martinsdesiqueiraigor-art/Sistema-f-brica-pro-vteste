/**
 * Dados de exemplo: Cilindro Hidráulico CH-100x60 (docs/07_dados_exemplo.md).
 *
 * Números plausíveis, NÃO reais, para testes e demonstração.
 * Fonte única: usada pelo modo offline (navegador) e pelo seed do servidor
 * (server/sqliteDb.ts -> seedInitialData).
 */
import {
  ApontamentoMES,
  BoM,
  CentroTrabalho,
  InspecaoQualidade,
  ItemBoM,
  LogAuditoria,
  MaterialEstoque,
  OperadorMES,
  OrdemProducao,
  OrdemServico,
  ParadaMaquina,
  Produto,
  RoteiroProduto,
} from '../types';
import { calcularReservasOp, explodirNecessidadesBomMultinivel } from '../domain/estoque';
import { gerarEtapasDaOp } from '../domain/mes';
import { round3 } from '../domain/formatters';
import { idOpFilha } from '../domain/numeracao';

const hoje = new Date().toISOString().split('T')[0];
const d5 = new Date(Date.now() + 86400000 * 5).toISOString().split('T')[0];

const NOME_CILINDRO = 'Cilindro Hidráulico CH-100x60';

export const OPERADORES_INICIAIS: OperadorMES[] = [
  { matricula: '1024', nome: 'Carlos Silva', turno: 'Turno A', ativo: true },
  { matricula: '1025', nome: 'Maria Santos', turno: 'Turno A', ativo: true },
  { matricula: '1026', nome: 'João Pereira', turno: 'Turno B', ativo: true },
  { matricula: '1027', nome: 'Alexandre Souza', turno: 'Turno B', ativo: true },
  { matricula: '1028', nome: 'Mariana Costa', turno: 'Turno C', ativo: true },
];

// ---------------------------------------------------------------------------
// Produtos (desenho = família 001 . tipo . número)
// ---------------------------------------------------------------------------
const semi = (
  id: number,
  nome: string,
  codigo: string,
  numeroDesenho: string,
  spec: string
): Produto => ({ id, nome, codigo, numeroDesenho, revisaoDesenho: 'A', categoria: 'Componentes', tipoItem: 'semiacabado', spec, ativo: true });

export const PRODUTOS_INICIAIS: Produto[] = [
  {
    id: 1,
    nome: NOME_CILINDRO,
    codigo: 'CH-100x60',
    numeroDesenho: '001.000.001',
    revisaoDesenho: 'A',
    categoria: 'Cilindros Hidráulicos',
    tipoItem: 'acabado',
    spec: 'Dados de exemplo · Camisa Ø100 · Haste Ø60 · Curso aprox. 500 mm · Teste a 1,5x a pressão nominal',
    ativo: true,
  },
  semi(2, 'Camisa Ø100 x 760 (CH-100x60)', 'CAM-100', '001.001.001', 'Tubo ST52 Ø121 x Ø95 · Corte 780 mm · Acabado Ø120 x Ø100 x 760 mm · Brunido Ra 0,4–0,8 µm'),
  semi(3, 'Haste Ø60 x 830 (CH-100x60)', 'HAS-060', '001.002.001', 'Barra C45 Ø65 · Corte 850 mm · Acabado Ø60 x 830 mm · Temperada e cromada'),
  semi(4, 'Pistão Ø100 (CH-100x60)', 'PIS-100', '001.003.001', 'Barra C45 Ø110 · Corte 85 mm · Acabado Ø100 x 80 mm'),
  semi(5, 'Tampa dianteira (guia) Ø120 (CH-100x60)', 'TAD-120', '001.004.001', 'Barra C45 Ø130 · Corte 85 mm · Acabado Ø120 x 80 mm · Furo passante Ø60,5'),
  semi(6, 'Tampa traseira Ø120 (CH-100x60)', 'TAT-120', '001.004.002', 'Barra C45 Ø130 · Corte 60 mm · Acabado Ø120 x 50 mm'),
  semi(7, 'Olhal da haste (CH-100x60)', 'OLH-060', '001.005.001', 'Bloco de aço 150 x 100 x 80 · Furo de pino e rosca interna'),
  semi(8, 'Olhal da tampa (CH-100x60)', 'OLT-120', '001.005.002', 'Bloco de aço 130 x 100 x 70 · Furo de pino'),
];

// ---------------------------------------------------------------------------
// Postos de trabalho (11)
// ---------------------------------------------------------------------------
const centro = (
  id: number,
  codigo: string,
  nome: string,
  capacidadeHorasDia: number,
  operador: string,
  capacidade = 40,
  eficiencia = 92
): CentroTrabalho => ({ id, codigo, nome, capacidade, capacidadeHorasDia, eficiencia, operador, status: 'ativo', statusOperacional: 'Ativa' });

export const CENTROS_INICIAIS: CentroTrabalho[] = [
  centro(1, 'SR-01', 'Serra de fita', 8, 'Carlos Silva', 90, 95),
  centro(2, 'TR-01', 'Torno CNC', 16, 'Alexandre Souza', 20, 90),
  centro(3, 'CNC-01', 'Centro de usinagem CNC', 16, 'Alexandre Souza', 30, 90),
  centro(4, 'BRU-01', 'Brunidora horizontal', 8, 'João Pereira', 16, 92),
  centro(5, 'RET-01', 'Retificadora cilíndrica', 8, 'João Pereira', 16, 92),
  centro(6, 'TT-01', 'Forno de tratamento térmico', 16, 'João Pereira', 40, 95),
  centro(7, 'CRO-01', 'Cromagem', 16, 'Mariana Costa', 20, 90),
  centro(8, 'MON-01', 'Bancada de montagem', 8, 'Maria Santos', 8, 93),
  centro(9, 'TST-01', 'Bancada de teste hidrostático', 8, 'Mariana Costa', 24, 98),
  centro(10, 'PIN-01', 'Cabine de pintura', 8, 'Maria Santos', 16, 94),
  centro(11, 'INS-01', 'Inspeção (qualidade)', 8, 'Carlos Silva', 48, 98),
];

// ---------------------------------------------------------------------------
// Estoque: matérias-primas, compradas e acabado
// ---------------------------------------------------------------------------
const MATERIAIS_BASE: MaterialEstoque[] = [
  { id: 1, nome: 'Tubo ST52 Ø121 x Ø95', categoria: 'Matéria-prima', quantidade: 18, minimo: 6, localizacao: 'Rua A - Rack 01', unidade: 'metros', reservado: 0, comprimentoBarraPadrao: 6 },
  { id: 2, nome: 'Barra C45 Ø65', categoria: 'Matéria-prima', quantidade: 15, minimo: 5, localizacao: 'Rua A - Rack 02', unidade: 'metros', reservado: 0, comprimentoBarraPadrao: 6 },
  { id: 3, nome: 'Barra C45 Ø110', categoria: 'Matéria-prima', quantidade: 3, minimo: 1, localizacao: 'Rua A - Rack 03', unidade: 'metros', reservado: 0, comprimentoBarraPadrao: 3 },
  { id: 4, nome: 'Barra C45 Ø130', categoria: 'Matéria-prima', quantidade: 4, minimo: 1.5, localizacao: 'Rua A - Rack 04', unidade: 'metros', reservado: 0, comprimentoBarraPadrao: 3 },
  { id: 5, nome: 'Bloco de aço 150x100x80', categoria: 'Matéria-prima', quantidade: 20, minimo: 6, localizacao: 'Rua B - Prateleira 01', unidade: 'un', reservado: 0 },
  { id: 6, nome: 'Bloco de aço 130x100x70', categoria: 'Matéria-prima', quantidade: 20, minimo: 6, localizacao: 'Rua B - Prateleira 02', unidade: 'un', reservado: 0 },
  { id: 7, nome: 'Kit de vedação Ø100/60', categoria: 'Insumos', quantidade: 25, minimo: 8, localizacao: 'Almoxarifado B1', unidade: 'jogos', reservado: 0 },
  { id: 8, nome: 'Kit de fixação CH-100x60', categoria: 'Componentes', quantidade: 25, minimo: 8, localizacao: 'Almoxarifado B2', unidade: 'jogos', reservado: 0 },
  { id: 9, nome: `${NOME_CILINDRO} (Acabado)`, categoria: 'Produtos Acabados', quantidade: 0, minimo: 2, localizacao: 'Expedição', unidade: 'peças', reservado: 0 },
];

// ---------------------------------------------------------------------------
// Estruturas (BOM)
// ---------------------------------------------------------------------------
const PERDA_CORTE_MM = 5;

const itemLinear = (materialId: number, nomePeca: string, medidaMm: number): ItemBoM => ({
  materialId,
  materialNome: MATERIAIS_BASE.find((m) => m.id === materialId)!.nome,
  tipoConsumo: 'linear_metros',
  nomePeca,
  medidaMm,
  perdaCorteMm: PERDA_CORTE_MM,
  qtdPecasPorProduto: 1,
  quantidadePorUnidade: round3((medidaMm + PERDA_CORTE_MM) / 1000),
  unidade: 'metros',
});

const itemUnitario = (materialId: number, quantidade = 1, nomePeca?: string): ItemBoM => {
  const mat = MATERIAIS_BASE.find((m) => m.id === materialId)!;
  return {
    materialId,
    materialNome: mat.nome,
    tipoConsumo: 'unitario',
    nomePeca,
    quantidadePorUnidade: quantidade,
    unidade: mat.unidade,
  };
};

const itemFabricado = (produtoId: number, nomePeca: string): ItemBoM => {
  const prod = PRODUTOS_INICIAIS.find((p) => p.id === produtoId)!;
  return {
    componenteProdutoId: produtoId,
    componenteProdutoNome: prod.nome,
    materialNome: prod.nome,
    tipoConsumo: 'unitario',
    nomePeca,
    qtdPecasPorProduto: 1,
    quantidadePorUnidade: 1,
    unidade: 'un',
  };
};

const descreverItem = (it: ItemBoM): string => {
  if (it.componenteProdutoId) return `[Semiacabado -> OP Filha] ${it.materialNome} (1 un/un)`;
  if (it.tipoConsumo === 'linear_metros') return `${it.nomePeca} (${it.materialNome} - ${it.medidaMm}mm)`;
  return it.materialNome;
};

const bom = (id: number, produtoId: number, itens: ItemBoM[]): BoM => ({
  id,
  nome: PRODUTOS_INICIAIS.find((p) => p.id === produtoId)!.nome,
  produtoId,
  componentes: itens.map(descreverItem),
  itens,
});

export const BOMS_INICIAIS: BoM[] = [
  bom(1, 1, [
    itemFabricado(2, 'Camisa'),
    itemFabricado(3, 'Haste'),
    itemFabricado(4, 'Pistão'),
    itemFabricado(5, 'Tampa dianteira'),
    itemFabricado(6, 'Tampa traseira'),
    itemFabricado(7, 'Olhal da haste'),
    itemFabricado(8, 'Olhal da tampa'),
    itemUnitario(7),
    itemUnitario(8),
  ]),
  bom(2, 2, [itemLinear(1, 'Camisa', 780)]),
  bom(3, 3, [itemLinear(2, 'Haste', 850)]),
  bom(4, 4, [itemLinear(3, 'Pistão', 85)]),
  bom(5, 5, [itemLinear(4, 'Tampa dianteira', 85)]),
  bom(6, 6, [itemLinear(4, 'Tampa traseira', 60)]),
  bom(7, 7, [itemUnitario(5, 1, 'Olhal da haste')]),
  bom(8, 8, [itemUnitario(6, 1, 'Olhal da tampa')]),
];

// ---------------------------------------------------------------------------
// Roteiros (só as operações essenciais)
// ---------------------------------------------------------------------------
type OpDef = [maquina: string, titulo: string, tempo: number, descricao?: string];

let proxIdOperacao = 1;
const roteiro = (id: number, produtoId: number, nomeComponente: string, ops: OpDef[]): RoteiroProduto => {
  const prod = PRODUTOS_INICIAIS.find((p) => p.id === produtoId)!;
  return {
    id,
    produtoId,
    produtoNome: prod.nome,
    numeroDesenho: prod.numeroDesenho,
    componentes: [
      {
        id,
        nome: nomeComponente,
        operacoes: ops.map(([maquina, titulo, tempo, descricao]) => ({
          id: proxIdOperacao++,
          titulo,
          descricao,
          centro: CENTROS_INICIAIS.find((c) => c.codigo === maquina)!.nome,
          codigoMaquinaPadrao: maquina,
          tempo,
          concluida: false,
        })),
      },
    ],
  };
};

export const ROTEIROS_INICIAIS: RoteiroProduto[] = [
  roteiro(1, 1, 'Montagem final', [
    ['MON-01', 'Limpeza e montagem do cilindro', 60, 'Desengraxe dos componentes, pistão na haste, vedações e fechamento com torque'],
    ['TST-01', 'Teste hidrostático e funcional', 20, 'Pressão de 1,5x a nominal, sem vazamento, e ciclos de avanço/retorno'],
    ['PIN-01', 'Pintura', 30, 'Pintura anticorrosiva'],
    ['INS-01', 'Inspeção final e embalagem', 10],
  ]),
  roteiro(2, 2, 'Fabricação da camisa', [
    ['SR-01', 'Corte do tubo (780 mm)', 5],
    ['TR-01', 'Torneamento de faces, roscas e sedes', 30],
    ['CNC-01', 'Furação dos orifícios de óleo', 15],
    ['BRU-01', 'Brunimento interno Ø100', 30, 'Rugosidade Ra 0,4–0,8 µm'],
    ['INS-01', 'Inspeção dimensional e rugosidade', 10],
  ]),
  roteiro(3, 3, 'Fabricação da haste', [
    ['SR-01', 'Corte da barra (850 mm)', 5],
    ['TR-01', 'Torneamento e rosca', 40],
    ['TT-01', 'Têmpera e revenimento', 120, 'Tempo por lote'],
    ['RET-01', 'Retificação pré-cromagem', 30],
    ['CRO-01', 'Cromagem dura', 90],
    ['INS-01', 'Inspeção de dureza, camada e rugosidade', 15],
  ]),
  roteiro(4, 4, 'Fabricação do pistão', [
    ['SR-01', 'Corte da barra (85 mm)', 5],
    ['TR-01', 'Torneamento externo e canais de vedação', 50],
    ['INS-01', 'Inspeção dimensional', 10],
  ]),
  roteiro(5, 5, 'Fabricação da tampa dianteira', [
    ['SR-01', 'Corte da barra (85 mm)', 5],
    ['TR-01', 'Torneamento e sede de vedação', 60],
    ['CNC-01', 'Furação e rosqueamento', 20],
    ['INS-01', 'Inspeção dimensional', 10],
  ]),
  roteiro(6, 6, 'Fabricação da tampa traseira', [
    ['SR-01', 'Corte da barra (60 mm)', 5],
    ['TR-01', 'Torneamento e sede de vedação', 60],
    ['CNC-01', 'Furação e rosqueamento', 20],
    ['INS-01', 'Inspeção dimensional', 10],
  ]),
  roteiro(7, 7, 'Fabricação do olhal da haste', [
    ['SR-01', 'Corte do bloco', 5],
    ['TR-01', 'Torneamento do corpo e rosca', 25],
    ['CNC-01', 'Fresamento e furação do olhal', 30],
    ['INS-01', 'Inspeção', 5],
  ]),
  roteiro(8, 8, 'Fabricação do olhal da tampa', [
    ['SR-01', 'Corte do bloco', 5],
    ['TR-01', 'Torneamento do corpo', 25],
    ['CNC-01', 'Fresamento e furação do olhal', 30],
    ['INS-01', 'Inspeção', 5],
  ]),
];

// ---------------------------------------------------------------------------
// OP de exemplo: 0001 (cilindro, 10 un) com 7 filhas 0001.001 a 0001.007
// Gerada pelas mesmas regras de domínio usadas na criação de OP.
// ---------------------------------------------------------------------------
const QTD_OP_EXEMPLO = 10;
const ID_OP_EXEMPLO = '0001';

const montarOpsExemplo = (): OrdemProducao[] => {
  const explosao = explodirNecessidadesBomMultinivel({
    produtoId: 1,
    quantidade: QTD_OP_EXEMPLO,
    produtos: PRODUTOS_INICIAIS,
    boms: BOMS_INICIAIS,
    materiais: MATERIAIS_BASE,
  });

  const base = (
    id: string,
    produto: Produto,
    quantidade: number,
    baseId: number
  ): OrdemProducao => {
    const etapas = gerarEtapasDaOp({
      produtoId: produto.id,
      produtoNome: produto.nome,
      quantidade,
      roteiros: ROTEIROS_INICIAIS,
      baseTimestamp: baseId,
    });
    return {
      id,
      produto: produto.nome,
      produtoId: produto.id,
      numeroDesenho: produto.numeroDesenho,
      revisaoDesenho: produto.revisaoDesenho,
      serie: produto.codigo,
      quantidade,
      dataInicio: hoje,
      previsaoEntrega: d5,
      status: 'planejado',
      progresso: 0,
      operador: 'Mariana Costa',
      prioridade: 'alta',
      etapaAtual: `Etapa ${etapas[0].numeroEtapa} - ${etapas[0].descricaoEtapa}`,
      etapas,
      modoLiberacaoMontagem: 'jogo_completo',
    };
  };

  const cilindro = PRODUTOS_INICIAIS[0];
  const pai: OrdemProducao = {
    ...base(ID_OP_EXEMPLO, cilindro, QTD_OP_EXEMPLO, 1000),
    observacoes: `OP de exemplo · Montagem final do ${NOME_CILINDRO} · Filhas ${idOpFilha(ID_OP_EXEMPLO, 1)} a ${idOpFilha(ID_OP_EXEMPLO, explosao.componentesFilhos.length)}.`,
    reservasMaterial: explosao.reservasPai,
    statusEstoque: explosao.statusEstoquePai,
    opPaiId: null,
    tipoOp: 'pai_montagem',
  };

  const filhas = explosao.componentesFilhos.map((comp, idx) => {
    const prod = PRODUTOS_INICIAIS.find((p) => p.id === comp.produtoId)!;
    const res = calcularReservasOp({ bom: comp.bom, materiais: MATERIAIS_BASE, quantidade: comp.quantidadeTotal });
    return {
      ...base(idOpFilha(ID_OP_EXEMPLO, idx + 1), prod, comp.quantidadeTotal, 2000 + idx * 1000),
      observacoes: `OP filha de ${ID_OP_EXEMPLO} (${NOME_CILINDRO}).`,
      reservasMaterial: res.reservas,
      statusEstoque: res.statusEstoque,
      opPaiId: ID_OP_EXEMPLO,
      tipoOp: 'filha_componente' as const,
    };
  });

  return [pai, ...filhas];
};

export const ORDENS_INICIAIS: OrdemProducao[] = montarOpsExemplo();

/** Estoque com o reservado das OPs de exemplo já aplicado. */
export const MATERIAIS_INICIAIS: MaterialEstoque[] = MATERIAIS_BASE.map((mat) => ({
  ...mat,
  reservado: round3(
    ORDENS_INICIAIS.reduce(
      (acc, op) =>
        acc + (op.reservasMaterial || []).filter((r) => r.materialId === mat.id).reduce((s, r) => s + r.quantidadeReservada, 0),
      0
    )
  ),
}));

export const ORDENS_SERVICO_INICIAIS: OrdemServico[] = [
  {
    id: 'OS-001',
    cliente: 'Cliente Exemplo Ltda',
    produto: NOME_CILINDRO,
    produtoId: 1,
    quantidade: QTD_OP_EXEMPLO,
    data: hoje,
    valor: 48000,
    status: 'planejado',
    observacoes: `Pedido de exemplo vinculado à OP ${ID_OP_EXEMPLO}.`,
  },
];

export const INSPECOES_INICIAIS: InspecaoQualidade[] = [
  {
    id: 1,
    produto: `${ID_OP_EXEMPLO} - ${NOME_CILINDRO}`,
    numOp: ID_OP_EXEMPLO,
    tipo: 'Hidráulico',
    resultado: 'pendente',
    observacoes: 'Aguardando as OPs filhas e a montagem final para o teste hidrostático.',
    data: hoje,
    inspetor: 'Carlos Silva',
  },
];

export const APONTAMENTOS_INICIAIS: ApontamentoMES[] = [];

export const PARADAS_INICIAIS: ParadaMaquina[] = [];

export const AUDIT_INICIAL: LogAuditoria[] = [
  {
    id: 1,
    usuario: 'Sistema',
    acao: 'Base Inicializada',
    detalhes: `Dados de exemplo carregados: ${NOME_CILINDRO} com 7 peças fabricadas, OP ${ID_OP_EXEMPLO} e filhas ${idOpFilha(ID_OP_EXEMPLO, 1)} a ${idOpFilha(ID_OP_EXEMPLO, 7)}.`,
    data: new Date().toISOString(),
  },
];
