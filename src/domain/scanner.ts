import type { CentroTrabalho, OperadorMES, OrdemProducao } from '../types';

// OP no formato antigo (OP-001) ou hierárquico (0001, 0001.002).
const PADRAO_OP = '(?:OP-[A-Z0-9-]+|\\d{4,}(?:\\.\\d{3})*)';
const RE_OP_ETAPA = new RegExp(`^(${PADRAO_OP})[:#](\\d+)$`, 'i');
const RE_OP = new RegExp(`^${PADRAO_OP}$`, 'i');

export type ScanPayload =
  | { kind: 'operador'; matricula: string; raw: string }
  | { kind: 'op'; opId: string; raw: string }
  | { kind: 'etapa'; opId: string; numeroEtapa: number; raw: string }
  | { kind: 'maquina'; codigoMaquina: string; raw: string }
  | { kind: 'parada_maquina'; codigoMaquina: string; raw: string }
  | { kind: 'desconhecido'; raw: string };

export const buildQrOperador = (matricula: string): string =>
  `FPRO:OPE:${String(matricula).trim()}`;

export const buildQrOp = (opId: string): string =>
  `FPRO:OP:${String(opId).trim()}`;

export const buildQrEtapa = (opId: string, numeroEtapa: number): string =>
  `FPRO:ETAPA:${String(opId).trim()}:${Number(numeroEtapa)}`;

export const buildQrMaquina = (codigo: string): string =>
  `FPRO:MAQ:${String(codigo).trim()}`;

export const buildQrParadaMaquina = (codigo: string): string =>
  `FPRO:PARAR:${String(codigo).trim()}`;

const resolveOpId = (candidate: string, ordens: OrdemProducao[]): string => {
  const norm = candidate.trim().toUpperCase();
  const found = ordens.find((o) => o.id.toUpperCase() === norm);
  return found ? found.id : norm;
};

const resolveMaquina = (candidate: string, centros: CentroTrabalho[]): string => {
  const norm = candidate.trim().toUpperCase();
  const found = centros.find((c) => c.codigo.toUpperCase() === norm);
  return found ? found.codigo : norm;
};

export const parseScanCode = (
  rawInput: string,
  context: {
    ordens: OrdemProducao[];
    centros: CentroTrabalho[];
    operadores: OperadorMES[];
  }
): ScanPayload => {
  const raw = rawInput.trim();
  if (!raw) {
    return { kind: 'desconhecido', raw };
  }

  // Normalizar delimitador ';' (alguns leitores USB em teclado ABNT2 enviam ';' no lugar de ':')
  const normalized = raw.replace(/;/g, ':').trim();
  const upper = normalized.toUpperCase();

  // 1. Formato estruturado FPRO:<TIPO>:<VALOR>...
  if (upper.startsWith('FPRO:')) {
    const parts = normalized.split(':');
    const tipo = (parts[1] || '').toUpperCase();
    const arg1 = (parts[2] || '').trim();
    const arg2 = (parts[3] || '').trim();

    if ((tipo === 'OPE' || tipo === 'OPERADOR' || tipo === 'MAT') && arg1) {
      return { kind: 'operador', matricula: arg1, raw };
    }
    if (tipo === 'OP' && arg1) {
      return { kind: 'op', opId: resolveOpId(arg1, context.ordens), raw };
    }
    if (tipo === 'ETAPA' && arg1 && arg2) {
      const numEt = parseInt(arg2, 10);
      if (Number.isFinite(numEt) && numEt > 0) {
        return {
          kind: 'etapa',
          opId: resolveOpId(arg1, context.ordens),
          numeroEtapa: numEt,
          raw,
        };
      }
    }
    if ((tipo === 'MAQ' || tipo === 'MAQUINA' || tipo === 'CENTRO') && arg1) {
      return {
        kind: 'maquina',
        codigoMaquina: resolveMaquina(arg1, context.centros),
        raw,
      };
    }
    if ((tipo === 'PARAR' || tipo === 'ANDON' || tipo === 'PARADA') && arg1) {
      return {
        kind: 'parada_maquina',
        codigoMaquina: resolveMaquina(arg1, context.centros),
        raw,
      };
    }
  }

  // 2. Prefixos curtos sem FPRO (ex: OPE:1024, OP:0001, MAQ:SR-01, PARAR:SR-01)
  if (upper.startsWith('OPE:') || upper.startsWith('MAT:')) {
    const mat = normalized.split(':')[1]?.trim();
    if (mat) return { kind: 'operador', matricula: mat, raw };
  }
  if (upper.startsWith('PARAR:') || upper.startsWith('ANDON:')) {
    const cod = normalized.split(':')[1]?.trim();
    if (cod) return { kind: 'parada_maquina', codigoMaquina: resolveMaquina(cod, context.centros), raw };
  }
  if (upper.startsWith('MAQ:')) {
    const cod = normalized.split(':')[1]?.trim();
    if (cod) return { kind: 'maquina', codigoMaquina: resolveMaquina(cod, context.centros), raw };
  }
  if (upper.startsWith('OP:')) {
    const op = normalized.split(':')[1]?.trim();
    if (op) return { kind: 'op', opId: resolveOpId(op, context.ordens), raw };
  }

  // 3. OP + Etapa direto (ex: 0001.002:10, OP-001#10)
  const opEtapaMatch = upper.match(RE_OP_ETAPA);
  if (opEtapaMatch) {
    const numEt = parseInt(opEtapaMatch[2], 10);
    if (Number.isFinite(numEt) && numEt > 0) {
      return {
        kind: 'etapa',
        opId: resolveOpId(opEtapaMatch[1], context.ordens),
        numeroEtapa: numEt,
        raw,
      };
    }
  }

  // 4. Matrícula só com dígitos tem prioridade sobre OP pai de 4 dígitos
  //    (ex: "1024"). Para digitar essa OP, use "OP:1024" ou o QR da OP.
  const matDireta = normalized.replace(/^#/, '').trim();
  if (/^\d+$/.test(matDireta) && context.operadores.some((o) => o.matricula === matDireta)) {
    return { kind: 'operador', matricula: matDireta, raw };
  }

  // 5. Código direto de OP (ex: 0001, 0001.002 ou OP-001)
  const opMatch = context.ordens.find((o) => o.id.toUpperCase() === upper);
  if (opMatch || RE_OP.test(upper)) {
    return { kind: 'op', opId: resolveOpId(upper, context.ordens), raw };
  }

  // 6. Código direto de Máquina (ex: SR-01, CNC-01)
  const maqMatch = context.centros.find((c) => c.codigo.toUpperCase() === upper);
  if (maqMatch) {
    return { kind: 'maquina', codigoMaquina: maqMatch.codigo, raw };
  }

  // 7. Matrícula direta de Operador (ex: 1024 ou #1024)
  const cleanMat = normalized.replace(/^#/, '').trim();
  const opUserMatch = context.operadores.find((op) => op.matricula.toUpperCase() === cleanMat.toUpperCase());
  if (opUserMatch) {
    return { kind: 'operador', matricula: opUserMatch.matricula, raw };
  }

  return { kind: 'desconhecido', raw };
};
