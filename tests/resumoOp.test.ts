import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApontamentoMES, OrdemProducao } from '../src/types.ts';
import { avisosConclusaoOp, resumoExecucaoOp } from '../src/domain/mes.ts';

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

test('resumo calcula peças em processo e rendimento pelas peças iniciadas', () => {
  const op = {
    id: '0001.001',
    quantidade: 10,
    etapas: [
      { id: 1, numeroEtapa: 10, descricaoEtapa: 'Corte', codigoMaquinaPadrao: 'SR-01', tempoCicloMinutos: 1, saldoResidual: 0, statusExecucao: 'Concluída' },
      { id: 2, numeroEtapa: 20, descricaoEtapa: 'Torno', codigoMaquinaPadrao: 'TR-01', tempoCicloMinutos: 1, saldoResidual: 0, statusExecucao: 'Em Execução' },
      { id: 3, numeroEtapa: 30, descricaoEtapa: 'Furo', codigoMaquinaPadrao: 'CNC-01', tempoCicloMinutos: 1, saldoResidual: 0, statusExecucao: 'Pendente' },
    ],
  } as unknown as OrdemProducao;
  const ap = (numeroEtapa: number, qtdBoas: number, refugo: number) =>
    ({ numOp: '0001.001', numeroEtapa, qtdBoas, refugo, status: 'Concluido', validacaoStatus: 'Aprovado' }) as unknown as ApontamentoMES;
  const r = resumoExecucaoOp(op, [ap(10, 8, 2), ap(20, 7, 1)]);
  assert.equal(r.pecasBoas, 0);
  assert.equal(r.pecasIniciadas, 10);
  assert.equal(r.emProcesso, 7);
  assert.equal(r.rendimento, 70);
  assert.equal(resumoExecucaoOp(op, []).rendimento, null);
});

test('concluir OP avisa quando falta produção, filhas ou há apontamento aberto', () => {
  const pai = { id: '0001', quantidade: 10, etapas: [{ numeroEtapa: 10 }] } as unknown as OrdemProducao;
  const filha = { id: '0001.001', opPaiId: '0001', status: 'producao' } as unknown as OrdemProducao;
  const aberto = { numOp: '0001', status: 'Ativo' } as unknown as ApontamentoMES;
  const avisos = avisosConclusaoOp(pai, [pai, filha], [aberto]);
  assert.equal(avisos.length, 3);
  assert.match(avisos[1], /0001\.001/);
  const pronto = { numOp: '0001', numeroEtapa: 10, qtdBoas: 10, refugo: 0, status: 'Concluido', validacaoStatus: 'Aprovado' } as unknown as ApontamentoMES;
  assert.deepEqual(avisosConclusaoOp(pai, [pai], [pronto]), []);
});
