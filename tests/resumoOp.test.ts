import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApontamentoMES, OrdemProducao } from '../src/types.ts';
import { avisosConclusaoOp, descontarRefugoEtapasSeguintes, resumoExecucaoOp } from '../src/domain/mes.ts';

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

test('refugo de uma etapa sai do saldo das etapas seguintes', () => {
  const etapas = [
    { numeroEtapa: 10, saldoResidual: 0, statusExecucao: 'Concluída' },
    { numeroEtapa: 20, saldoResidual: 10, statusExecucao: 'Pendente' },
    { numeroEtapa: 30, saldoResidual: 2, statusExecucao: 'Pendente' },
  ];
  const r = descontarRefugoEtapasSeguintes(etapas, 10, 2);
  assert.deepEqual(r.map((e) => e.saldoResidual), [0, 8, 0]);
  assert.equal(r[2].statusExecucao, 'Concluída');
  assert.equal(descontarRefugoEtapasSeguintes(etapas, 10, 0), etapas);
});

test('ritmo do dashboard conta só peças prontas (última etapa), no dia local', async () => {
  const { calcularRitmoProducaoDiaria, apontamentosDePecasProntas } = await import('../src/domain/indicadores.ts');
  const op = { id: '0001.001', etapas: [{ numeroEtapa: 10 }, { numeroEtapa: 20 }] } as unknown as OrdemProducao;
  const agora = new Date(2026, 11, 9, 15, 0, 0).getTime();
  const fim = new Date(2026, 11, 9, 14, 0, 0).toISOString();
  const ap = (numeroEtapa: number, qtdBoas: number) =>
    ({ numOp: '0001.001', numeroEtapa, qtdBoas, refugo: 0, status: 'Concluido', validacaoStatus: 'Aprovado', dataHoraInicio: fim, dataHoraFim: fim }) as unknown as ApontamentoMES;
  const aps = [ap(10, 8), ap(20, 8)];
  assert.equal(apontamentosDePecasProntas(aps, [op]).length, 1);
  const ritmo = calcularRitmoProducaoDiaria({ apontamentos: aps, ordens: [op], dias: 7, agoraMs: agora });
  assert.equal(ritmo[6].pecasBoas, 8);
  assert.equal(ritmo[6].isToday, true);
});

test('meta do Andon usa o ciclo da próxima etapa que espera na máquina', async () => {
  const { cicloProximaEtapaDaMaquina, calcularCapacidadePecasDia } = await import('../src/domain/indicadores.ts');
  const ordens = [
    { id: '0001', status: 'concluido', etapas: [{ codigoMaquinaPadrao: 'TR-01', statusExecucao: 'Pendente', tempoCicloMinutos: 99 }] },
    { id: '0001.001', status: 'producao', etapas: [
      { codigoMaquinaPadrao: 'TR-01', statusExecucao: 'Concluída', tempoCicloMinutos: 40 },
      { codigoMaquinaPadrao: 'TR-01', statusExecucao: 'Pendente', tempoCicloMinutos: 30 },
    ] },
  ] as unknown as OrdemProducao[];
  assert.equal(cicloProximaEtapaDaMaquina('TR-01', ordens), 30);
  assert.equal(cicloProximaEtapaDaMaquina('XX', ordens), null);
  // Torno 16 h × 90% ÷ 30 min = 28 pç/dia (mesmo número de Postos & Máquinas)
  assert.equal(calcularCapacidadePecasDia(16, 90, 30), 28);
});
