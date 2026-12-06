import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehNumeroDesenhoValido } from '../src/domain/numeracao.ts';
import {
  BOMS_INICIAIS,
  CENTROS_INICIAIS,
  MATERIAIS_INICIAIS,
  ORDENS_INICIAIS,
  PRODUTOS_INICIAIS,
  ROTEIROS_INICIAIS,
} from '../src/services/defaultSeed.ts';

test('todo produto tem desenho no formato 001.TTT.NNN', () => {
  for (const p of PRODUTOS_INICIAIS) {
    assert.ok(p.numeroDesenho && ehNumeroDesenhoValido(p.numeroDesenho), `${p.nome}: ${p.numeroDesenho}`);
    assert.ok(p.numeroDesenho!.startsWith('001.'));
  }
});

test('todo roteiro usa máquinas que existem', () => {
  const codigos = new Set(CENTROS_INICIAIS.map((c) => c.codigo));
  for (const r of ROTEIROS_INICIAIS)
    for (const c of r.componentes)
      for (const o of c.operacoes) assert.ok(codigos.has(o.codigoMaquinaPadrao!), `${r.produtoNome}: ${o.codigoMaquinaPadrao}`);
});

test('todo produto fabricado tem estrutura e roteiro', () => {
  for (const p of PRODUTOS_INICIAIS) {
    assert.ok(BOMS_INICIAIS.some((b) => b.produtoId === p.id), `sem BOM: ${p.nome}`);
    assert.ok(ROTEIROS_INICIAIS.some((r) => r.produtoId === p.id), `sem roteiro: ${p.nome}`);
  }
});

test('OP de exemplo 0001 tem 7 filhas numeradas 0001.001 a 0001.007', () => {
  const pai = ORDENS_INICIAIS.find((o) => o.id === '0001')!;
  assert.equal(pai.tipoOp, 'pai_montagem');
  const filhas = ORDENS_INICIAIS.filter((o) => o.opPaiId === '0001').map((o) => o.id);
  assert.deepEqual(filhas, ['0001.001', '0001.002', '0001.003', '0001.004', '0001.005', '0001.006', '0001.007']);
  for (const o of ORDENS_INICIAIS) assert.equal(o.statusEstoque, 'Liberado', o.id);
});

test('reservado do estoque bate com as reservas das OPs e não passa do saldo', () => {
  for (const m of MATERIAIS_INICIAIS) {
    const soma = ORDENS_INICIAIS.flatMap((o) => o.reservasMaterial || [])
      .filter((r) => r.materialId === m.id)
      .reduce((s, r) => s + r.quantidadeReservada, 0);
    assert.ok(Math.abs((m.reservado || 0) - soma) < 0.001, m.nome);
    assert.ok((m.reservado || 0) <= m.quantidade, m.nome);
  }
});

test('camisa reserva 0,785 m de tubo por peça (780 mm + 5 mm de corte)', () => {
  const camisa = ORDENS_INICIAIS.find((o) => o.id === '0001.001')!;
  const tubo = camisa.reservasMaterial!.find((r) => r.materialId === 1)!;
  assert.equal(tubo.quantidadeNecessaria, 7.85);
});
