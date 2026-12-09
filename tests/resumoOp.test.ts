import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApontamentoMES, OrdemProducao } from '../src/types.ts';
import { resumoExecucaoOp } from '../src/domain/mes.ts';

test('resumo da OP filha conta peças prontas só na última etapa e ignora rejeitados', () => {
  const op = {
    id: '0001.001',
    quantidade: 10,
    etapas: [
      { id: 1, numeroEtapa: 10, descricaoEtapa: 'Corte', codigoMaquinaPadrao: 'SR-01', tempoCicloMinutos: 1, saldoResidual: 0, statusExecucao: 'Concluída' },
      { id: 2, numeroEtapa: 20, descricaoEtapa: 'Torno', codigoMaquinaPadrao: 'TR-01', tempoCicloMinutos: 1, saldoResidual: 0, statusExecucao: 'Em Execução' },
    ],
  } as unknown as OrdemProducao;
  const ap = (numeroEtapa: number, qtdBoas: number, refugo: number, validacaoStatus = 'Aprovado') =>
    ({ numOp: '0001.001', numeroEtapa, qtdBoas, refugo, status: 'Concluido', validacaoStatus }) as unknown as ApontamentoMES;
  const r = resumoExecucaoOp(op, [ap(10, 10, 1), ap(20, 4, 0), ap(20, 3, 2, 'Rejeitado')]);
  assert.equal(r.pecasBoas, 4);
  assert.equal(r.refugo, 1);
  assert.equal(r.etapasConcluidas, 1);
  assert.equal(r.totalEtapas, 2);
  assert.equal(r.etapaAtual, 'Et.20 Torno');
});
