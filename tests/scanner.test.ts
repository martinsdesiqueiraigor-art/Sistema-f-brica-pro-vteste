import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQrEtapa, buildQrOp, parseScanCode } from '../src/domain/scanner.ts';
import { CENTROS_INICIAIS, OPERADORES_INICIAIS, ORDENS_INICIAIS } from '../src/services/defaultSeed.ts';

const ctx = { ordens: ORDENS_INICIAIS, operadores: OPERADORES_INICIAIS, centros: CENTROS_INICIAIS };

test('QR da OP e da etapa voltam para a mesma OP e etapa', () => {
  assert.deepEqual(parseScanCode(buildQrOp('0001.002'), ctx), { kind: 'op', opId: '0001.002', raw: 'FPRO:OP:0001.002' });
  const et = parseScanCode(buildQrEtapa('0001.003', 20), ctx);
  assert.equal(et.kind, 'etapa');
  assert.equal(et.kind === 'etapa' && et.opId, '0001.003');
  assert.equal(et.kind === 'etapa' && et.numeroEtapa, 20);
});

test('OP digitada direto, com e sem etapa', () => {
  assert.equal(parseScanCode('0001', ctx).kind, 'op');
  assert.equal(parseScanCode('0001.002', ctx).kind, 'op');
  const et = parseScanCode('0001.002:10', ctx);
  assert.equal(et.kind, 'etapa');
});

test('matrícula só com dígitos tem prioridade; OP:1024 força OP', () => {
  assert.deepEqual(parseScanCode('1024', ctx), { kind: 'operador', matricula: '1024', raw: '1024' });
  assert.equal(parseScanCode('OP:1024', ctx).kind, 'op');
});

test('máquina e formato antigo de OP continuam funcionando', () => {
  assert.equal(parseScanCode('TR-01', ctx).kind, 'maquina');
  assert.equal(parseScanCode('OP-001', ctx).kind, 'op');
});

test('leitor USB com ; no lugar de :', () => {
  const et = parseScanCode('FPRO;ETAPA;0001.001;10', ctx);
  assert.equal(et.kind, 'etapa');
});
