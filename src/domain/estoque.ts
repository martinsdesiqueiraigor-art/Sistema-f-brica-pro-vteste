import { BoM, MaterialEstoque, OrdemProducao, ReservaMaterialOP } from '../types';
import { fmtNum, round3 } from './formatters';

export interface BaixaBackflushItem {
  materialId: number;
  nome: string;
  qtd: number;
  unidade: string;
}

export const calcularDisponibilidadeMaterial = (
  material?: Pick<MaterialEstoque, 'quantidade' | 'reservado'>,
  reservaPreviaDestaOp = 0
) => {
  const saldoFisico = material ? material.quantidade : 0;
  const reservadoTotal = material ? material.reservado || 0 : 0;
  const reservadoPorOutras = Math.max(0, round3(reservadoTotal - reservaPreviaDestaOp));
  const saldoDisponivelReal = round3(Math.max(0, saldoFisico - reservadoPorOutras));
  return {
    saldoFisico,
    reservadoTotal,
    reservadoPorOutras,
    saldoDisponivelReal,
  };
};

export interface ComponenteExplodidoBoM {
  produtoId: number;
  produtoNome: string;
  codigo?: string;
  numeroDesenho?: string;
  fatorPorUnidade: number;
  quantidadeTotal: number;
  bom?: BoM;
  reservas: ReservaMaterialOP[];
  statusEstoque: 'Liberado' | 'Pendente de Matéria-Prima';
}

export const calcularReservasOp = ({
  bom,
  materiais,
  quantidade,
  reservasAnterioresOp = [],
}: {
  bom?: BoM;
  materiais: MaterialEstoque[];
  quantidade: number;
  reservasAnterioresOp?: ReservaMaterialOP[];
}): {
  reservas: ReservaMaterialOP[];
  statusEstoque: 'Liberado' | 'Pendente de Matéria-Prima';
} => {
  // Itens com componenteProdutoId são semiacabados internos que geram OPs Filhas próprias
  const itensEstoqueDireto = (bom?.itens || []).filter((item) => !item.componenteProdutoId);

  const reservas: ReservaMaterialOP[] = itensEstoqueDireto.map((item) => {
    const qtdNecessaria = round3(item.quantidadePorUnidade * quantidade);
    const mat = materiais.find(
      (m) => m.id === item.materialId || m.nome.toLowerCase() === item.materialNome.toLowerCase()
    );

    const reservaPreviaDestaOp =
      reservasAnterioresOp.find(
        (r) =>
          r.materialId === item.materialId ||
          r.materialNome.toLowerCase() === item.materialNome.toLowerCase()
      )?.quantidadeReservada || 0;

    const { saldoDisponivelReal } = calcularDisponibilidadeMaterial(mat, reservaPreviaDestaOp);
    const atendido = saldoDisponivelReal >= qtdNecessaria;
    const quantidadeReservada = round3(Math.min(qtdNecessaria, saldoDisponivelReal));
    const faltante = atendido ? 0 : round3(qtdNecessaria - saldoDisponivelReal);

    const detalheCalculo =
      item.tipoConsumo === 'linear_metros' && item.medidaMm
        ? `${item.nomePeca ? `${item.nomePeca}: ` : ''}${item.qtdPecasPorProduto || 1}x ${item.medidaMm}mm (+${item.perdaCorteMm || 0}mm corte) = ${item.quantidadePorUnidade.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} m/un`
        : `${fmtNum(item.quantidadePorUnidade)} ${item.unidade || mat?.unidade || 'un'}/un`;

    return {
      materialId: item.materialId || mat?.id || 0,
      materialNome: item.materialNome,
      quantidadeNecessaria: qtdNecessaria,
      quantidadeReservada,
      unidade: item.unidade || mat?.unidade || 'un',
      atendido,
      faltante,
      detalheCalculo,
    };
  });

  const temItensEstoque = reservas.length > 0;
  const todosAtendidos = !temItensEstoque || reservas.every((r) => r.atendido);
  const statusEstoque: 'Liberado' | 'Pendente de Matéria-Prima' = todosAtendidos
    ? 'Liberado'
    : 'Pendente de Matéria-Prima';

  return { reservas, statusEstoque };
};

export const explodirNecessidadesBomMultinivel = ({
  produtoId,
  quantidade,
  produtos,
  boms,
  materiais,
}: {
  produtoId?: number;
  quantidade: number;
  produtos: Array<{ id: number; nome: string; codigo?: string; numeroDesenho?: string; tipoItem?: string }>;
  boms: BoM[];
  materiais: MaterialEstoque[];
}): {
  bomPai?: BoM;
  ehMultinivel: boolean;
  componentesFilhos: ComponenteExplodidoBoM[];
  reservasPai: ReservaMaterialOP[];
  statusEstoquePai: 'Liberado' | 'Pendente de Matéria-Prima';
  statusEstoqueGeral: 'Liberado' | 'Pendente de Matéria-Prima';
} => {
  const prodPai = produtos.find((p) => p.id === produtoId);
  const bomPai = boms.find(
    (b) => b.produtoId === produtoId || (prodPai && b.nome.toLowerCase() === prodPai.nome.toLowerCase())
  );

  const { reservas: reservasPai, statusEstoque: statusEstoquePai } = calcularReservasOp({
    bom: bomPai,
    materiais,
    quantidade,
  });

  const subItens = (bomPai?.itens || []).filter((it) => Boolean(it.componenteProdutoId));
  const componentesFilhos: ComponenteExplodidoBoM[] = [];

  for (const sub of subItens) {
    const compProd = produtos.find((p) => p.id === sub.componenteProdutoId);
    const compBom = boms.find(
      (b) =>
        b.produtoId === sub.componenteProdutoId ||
        (compProd && b.nome.toLowerCase() === compProd.nome.toLowerCase())
    );
    const fator = sub.qtdPecasPorProduto || sub.quantidadePorUnidade || 1;
    const qtdFilha = round3(fator * quantidade);
    const resFilha = calcularReservasOp({
      bom: compBom,
      materiais,
      quantidade: qtdFilha,
    });

    componentesFilhos.push({
      produtoId: sub.componenteProdutoId!,
      produtoNome: compProd?.nome || sub.componenteProdutoNome || sub.materialNome,
      codigo: compProd?.codigo,
      numeroDesenho: compProd?.numeroDesenho,
      fatorPorUnidade: fator,
      quantidadeTotal: qtdFilha,
      bom: compBom,
      reservas: resFilha.reservas,
      statusEstoque: resFilha.statusEstoque,
    });
  }

  const ehMultinivel = componentesFilhos.length > 0;
  const statusEstoqueGeral: 'Liberado' | 'Pendente de Matéria-Prima' =
    statusEstoquePai === 'Liberado' && componentesFilhos.every((c) => c.statusEstoque === 'Liberado')
      ? 'Liberado'
      : 'Pendente de Matéria-Prima';

  return {
    bomPai,
    ehMultinivel,
    componentesFilhos,
    reservasPai,
    statusEstoquePai,
    statusEstoqueGeral,
  };
};

export const aplicarDeltaReservaEstoque = (
  materiais: MaterialEstoque[],
  reservasNovas: ReservaMaterialOP[] = [],
  reservasAnteriores: ReservaMaterialOP[] = []
): MaterialEstoque[] => {
  return materiais.map((mat) => {
    const resAntiga =
      reservasAnteriores.find((r) => r.materialId === mat.id)?.quantidadeReservada || 0;
    const resNova =
      reservasNovas.find((r) => r.materialId === mat.id)?.quantidadeReservada || 0;
    const delta = round3(resNova - resAntiga);
    if (delta !== 0) {
      return {
        ...mat,
        reservado: round3(Math.max(0, (mat.reservado || 0) + delta)),
      };
    }
    return mat;
  });
};

export const liberarReservasOpNoEstoque = (
  materiais: MaterialEstoque[],
  reservasOp: ReservaMaterialOP[] = []
): MaterialEstoque[] => {
  if (reservasOp.length === 0) return materiais;
  return materiais.map((mat) => {
    const res = reservasOp.find((r) => r.materialId === mat.id);
    if (res && res.quantidadeReservada > 0) {
      return {
        ...mat,
        reservado: round3(Math.max(0, (mat.reservado || 0) - res.quantidadeReservada)),
      };
    }
    return mat;
  });
};

export const calcularBackflushApontamento = ({
  op,
  etapaIndex,
  totalEtapas,
  bomOp,
  materiais,
  qtdBoas,
  refugo,
}: {
  op: OrdemProducao;
  etapaIndex: number;
  totalEtapas: number;
  bomOp?: BoM;
  materiais: MaterialEstoque[];
  qtdBoas: number;
  refugo: number;
}): BaixaBackflushItem[] => {
  const materiaisBaixados: BaixaBackflushItem[] = [];
  if (!op.reservasMaterial || op.reservasMaterial.length === 0) {
    return materiaisBaixados;
  }

  const isPrimeiraEtapa = etapaIndex === 0;
  const isUltimaEtapa = etapaIndex === totalEtapas - 1;
  const etapaUnica = totalEtapas <= 1;

  materiais.forEach((mat) => {
    const deveBaixar =
      etapaUnica ||
      (isPrimeiraEtapa && mat.categoria === 'Matéria-prima') ||
      (isUltimaEtapa && mat.categoria !== 'Matéria-prima');

    if (!deveBaixar) return;

    const res = op.reservasMaterial?.find((r) => r.materialId === mat.id);
    if (!res) return;

    const itemBom = bomOp?.itens?.find((i) => i.materialId === mat.id);
    const fator = itemBom?.quantidadePorUnidade || 1;
    const qtdConsumir = round3((qtdBoas + refugo) * fator);

    if (qtdConsumir > 0) {
      materiaisBaixados.push({
        materialId: mat.id,
        nome: mat.nome,
        qtd: qtdConsumir,
        unidade: mat.unidade || 'un',
      });
    }
  });

  return materiaisBaixados;
};

export const aplicarBackflushEEntradaAcabados = ({
  materiais,
  baixas,
  produtoNome,
  isUltimaEtapa,
  qtdBoas,
}: {
  materiais: MaterialEstoque[];
  baixas: BaixaBackflushItem[];
  produtoNome: string;
  isUltimaEtapa: boolean;
  qtdBoas: number;
}): MaterialEstoque[] => {
  if (baixas.length === 0 && !(isUltimaEtapa && qtdBoas > 0)) {
    return materiais;
  }

  return materiais.map((mat) => {
    let novaQtd = mat.quantidade;
    let novoReservado = mat.reservado || 0;

    const baixa = baixas.find((b) => b.materialId === mat.id);
    if (baixa) {
      novaQtd = round3(Math.max(0, novaQtd - baixa.qtd));
      novoReservado = round3(Math.max(0, novoReservado - baixa.qtd));
    }

    if (
      isUltimaEtapa &&
      qtdBoas > 0 &&
      mat.categoria === 'Produtos Acabados' &&
      (mat.nome.toLowerCase().includes(produtoNome.toLowerCase()) ||
        produtoNome.toLowerCase().includes(mat.nome.toLowerCase()))
    ) {
      novaQtd = round3(novaQtd + qtdBoas);
    }

    if (novaQtd !== mat.quantidade || novoReservado !== (mat.reservado || 0)) {
      return {
        ...mat,
        quantidade: novaQtd,
        reservado: novoReservado,
      };
    }
    return mat;
  });
};

export const validarMovimentacaoEstoque = (
  material: MaterialEstoque | undefined,
  tipo: 'entrada' | 'saida',
  quantidade: number
): { ok: true } | { ok: false; mensagem: string } => {
  if (!material) {
    return { ok: false, mensagem: 'Material não encontrado no almoxarifado.' };
  }
  if (quantidade <= 0) {
    return { ok: false, mensagem: 'A quantidade deve ser maior que zero.' };
  }
  if (tipo === 'saida') {
    const livreReal = round3(Math.max(0, material.quantidade - (material.reservado || 0)));
    if (quantidade > livreReal) {
      return {
        ok: false,
        mensagem: `Saldo disponível insuficiente! Físico: ${round3(material.quantidade)}, Reservado OPs: ${round3(material.reservado || 0)}. Saldo livre para saída: ${livreReal} ${material.unidade || 'un'}`,
      };
    }
  }
  return { ok: true };
};
