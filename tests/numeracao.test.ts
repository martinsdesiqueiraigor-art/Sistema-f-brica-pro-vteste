import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ehIdOpHierarquico,
  ehNumeroDesenhoValido,
  idOpFilha,
  idOpPaiDe,
  proximoIdOpPai,
} from '../src/domain/numeracao.ts';

test('primeira OP pai é 0001', () => {
  assert.equal(proximoIdOpPai([]), '0001');
});

test('próxima OP pai ignora as filhas e continua a sequência', () => {
  assert.equal(proximoIdOpPai(['0001', '0001.001', '0001.007', '0002', '0002.003']), '0003');
});

test('banco com formato antigo OP-### continua a sequência', () => {
  assert.equal(proximoIdOpPai(['OP-001', 'OP-007']), '0008');
});

test('filha usa a pai como prefixo, com 3 dígitos', () => {
  assert.equal(idOpFilha('0001', 1), '0001.001');
  assert.equal(idOpFilha('0012', 15), '0012.015');
  assert.equal(idOpFilha('0001.002', 3), '0001.002.003');
});

test('pai de uma filha', () => {
  assert.equal(idOpPaiDe('0001.002'), '0001');
  assert.equal(idOpPaiDe('0001.002.003'), '0001.002');
  assert.equal(idOpPaiDe('0001'), null);
});

test('reconhece ids de OP no formato novo', () => {
  assert.ok(ehIdOpHierarquico('0001'));
  assert.ok(ehIdOpHierarquico('0001.002'));
  assert.ok(!ehIdOpHierarquico('OP-001'));
  assert.ok(!ehIdOpHierarquico('1.2'));
});

test('número de desenho família.tipo.desenho', () => {
  assert.ok(ehNumeroDesenhoValido('001.002.001'));
  assert.ok(!ehNumeroDesenhoValido('01.002.001'));
  assert.ok(!ehNumeroDesenhoValido('DES-100'));
  assert.ok(!ehNumeroDesenhoValido('001.002'));
});

import { ehRevisaoValida, formatarDesenho, revisaoDesatualizada } from '../src/domain/numeracao.ts';

test('revisão do desenho: uma ou duas letras', () => {
  assert.ok(ehRevisaoValida('A'));
  assert.ok(ehRevisaoValida('b'));
  assert.ok(ehRevisaoValida('AA'));
  assert.ok(!ehRevisaoValida(''));
  assert.ok(!ehRevisaoValida('1'));
  assert.ok(!ehRevisaoValida('ABC'));
});

test('desenho formatado com a revisão', () => {
  assert.equal(formatarDesenho('001.002.001', 'b'), '001.002.001 Rev. B');
  assert.equal(formatarDesenho('001.002.001', undefined), '001.002.001');
  assert.equal(formatarDesenho(undefined, 'A'), '—');
});

test('OP em revisão antiga é detectada', () => {
  const produtos = [{ id: 3, revisaoDesenho: 'B' }];
  assert.deepEqual(revisaoDesatualizada({ produtoId: 3, revisaoDesenho: 'A' }, produtos), { daOp: 'A', atual: 'B' });
  assert.equal(revisaoDesatualizada({ produtoId: 3, revisaoDesenho: 'B' }, produtos), null);
  assert.equal(revisaoDesatualizada({ produtoId: 3 }, produtos), null);
  assert.equal(revisaoDesatualizada({ produtoId: 99, revisaoDesenho: 'A' }, produtos), null);
});
