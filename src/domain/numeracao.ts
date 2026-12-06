/**
 * Numeração hierárquica de OPs e desenhos (docs/03_regras_negocio.md §9).
 *
 * OP:      0001 (pai) · 0001.001 (filha) · 0001.001.001 (neta)
 * Desenho: FFF.TTT.NNN (família . tipo de componente . número do desenho)
 */

export const DIGITOS_OP_PAI = 4;
export const DIGITOS_OP_FILHA = 3;

/** Formato novo: 4+ dígitos, seguidos de grupos ".ddd". */
export const RE_ID_OP = /^\d{4,}(?:\.\d{3})*$/;
export const RE_NUMERO_DESENHO = /^\d{3}\.\d{3}\.\d{3}$/;

export const ehIdOpHierarquico = (id: string): boolean => RE_ID_OP.test(String(id).trim());
export const ehNumeroDesenhoValido = (numero: string): boolean =>
  RE_NUMERO_DESENHO.test(String(numero).trim());

/** Número sequencial da OP pai contido no id (aceita também o formato antigo OP-###). */
const numeroPaiDoId = (id: string): number => {
  const s = String(id).trim();
  const novo = s.match(/^(\d+)(?:\.|$)/);
  if (novo) return parseInt(novo[1], 10);
  const antigo = s.match(/^OP-(\d+)/i);
  if (antigo) return parseInt(antigo[1], 10);
  return 0;
};

/** Próximo id de OP pai a partir dos ids existentes: 0001, 0002... */
export const proximoIdOpPai = (idsExistentes: string[]): string => {
  const maior = idsExistentes.reduce((acc, id) => Math.max(acc, numeroPaiDoId(id)), 0);
  return String(maior + 1).padStart(DIGITOS_OP_PAI, '0');
};

/** Id da filha número `indice` (começando em 1) de uma OP: 0001 + 2 -> 0001.002 */
export const idOpFilha = (idPai: string, indice: number): string =>
  `${String(idPai).trim()}.${String(indice).padStart(DIGITOS_OP_FILHA, '0')}`;

/** Id da OP pai imediata (0001.002 -> 0001), ou null se já for a raiz. */
export const idOpPaiDe = (id: string): string | null => {
  const s = String(id).trim();
  const i = s.lastIndexOf('.');
  return ehIdOpHierarquico(s) && i > 0 ? s.slice(0, i) : null;
};

// ---------------------------------------------------------------------------
// Revisão do desenho (Rev. A, B... AA): campo separado do número.
// A OP guarda a revisão com que foi liberada; se o produto passar para uma
// revisão nova, a OP fica marcada como "revisão antiga".
// ---------------------------------------------------------------------------
export const REVISAO_INICIAL = 'A';
export const RE_REVISAO = /^[A-Z]{1,2}$/;

export const normalizarRevisao = (rev?: string | null): string =>
  String(rev ?? '').trim().toUpperCase();

export const ehRevisaoValida = (rev: string): boolean => RE_REVISAO.test(normalizarRevisao(rev));

/** "001.002.001 Rev. B" (ou só o número, se não houver revisão). */
export const formatarDesenho = (numero?: string | null, revisao?: string | null): string => {
  const n = String(numero ?? '').trim();
  const r = normalizarRevisao(revisao);
  if (!n) return '—';
  return r ? `${n} Rev. ${r}` : n;
};

/**
 * Compara a revisão da OP com a revisão atual do desenho do produto.
 * Retorna as duas quando a OP está numa revisão antiga; senão null.
 */
export const revisaoDesatualizada = (
  op: { produtoId?: number; revisaoDesenho?: string },
  produtos: Array<{ id: number; revisaoDesenho?: string }>
): { daOp: string; atual: string } | null => {
  const prod = produtos.find((p) => p.id === op.produtoId);
  const atual = normalizarRevisao(prod?.revisaoDesenho);
  const daOp = normalizarRevisao(op.revisaoDesenho);
  if (!atual || !daOp || atual === daOp) return null;
  return { daOp, atual };
};
