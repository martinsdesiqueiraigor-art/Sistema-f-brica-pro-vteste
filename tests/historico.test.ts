import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApontamentoMES } from '../src/types.ts';
import { apontamentosConcluidosHoje } from '../src/domain/mes.ts';

const local = (a: number, m: number, d: number, h: number, min = 0) =>
  new Date(a, m - 1, d, h, min).toISOString();

const base = {
  operadorMatricula: '1024',
  status: 'Concluido',
} as unknown as ApontamentoMES;

test('histórico de hoje inclui apontamento iniciado em outro dia e fechado hoje', () => {
  const agora = new Date(2026, 11, 9, 14, 37).getTime();
  const lista = [
    { ...base, id: 1, dataHoraInicio: local(2026, 12, 9, 14, 29), dataHoraFim: local(2026, 12, 9, 14, 29) },
    { ...base, id: 2, dataHoraInicio: local(2026, 12, 6, 4, 54), dataHoraFim: local(2026, 12, 9, 14, 24) },
    { ...base, id: 3, dataHoraInicio: local(2026, 12, 5, 8), dataHoraFim: local(2026, 12, 5, 9) },
    { ...base, id: 4, operadorMatricula: '2048', dataHoraInicio: local(2026, 12, 9, 8), dataHoraFim: local(2026, 12, 9, 9) },
    { ...base, id: 5, status: 'Ativo', dataHoraInicio: local(2026, 12, 9, 10) },
  ] as ApontamentoMES[];
  const ids = apontamentosConcluidosHoje(lista, '1024', agora).map((a) => a.id);
  assert.deepEqual(ids, [1, 2]);
});

test('histórico de hoje usa o dia local, não o dia UTC', () => {
  // 22:30 no Brasil já é o dia seguinte em UTC
  const agora = new Date(2026, 11, 9, 23, 0).getTime();
  const lista = [
    { ...base, id: 1, dataHoraInicio: local(2026, 12, 9, 22), dataHoraFim: local(2026, 12, 9, 22, 30) },
  ] as ApontamentoMES[];
  assert.equal(apontamentosConcluidosHoje(lista, '1024', agora).length, 1);
});
