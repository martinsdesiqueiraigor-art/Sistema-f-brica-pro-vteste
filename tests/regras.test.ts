import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ApontamentoMES, ParadaMaquina } from '../src/types.ts';
import { calcularReservasOp, explodirNecessidadesBomMultinivel } from '../src/domain/estoque.ts';
import { calcularOeeGlobal, calcularParetoParadas } from '../src/domain/indicadores.ts';
import { exigeComentarioRetomada, gerarEtapasDaOp } from '../src/domain/mes.ts';
import {
  BOMS_INICIAIS,
  CENTROS_INICIAIS,
  MATERIAIS_INICIAIS,
  PRODUTOS_INICIAIS,
  ROTEIROS_INICIAIS,
} from '../src/services/defaultSeed.ts';

test('explosão da BOM do cilindro gera 7 componentes fabricados', () => {
  const ex = explodirNecessidadesBomMultinivel({
    produtoId: 1,
    quantidade: 2,
    produtos: PRODUTOS_INICIAIS,
    boms: BOMS_INICIAIS,
    materiais: MATERIAIS_INICIAIS,
  });
  assert.ok(ex.ehMultinivel);
  assert.equal(ex.componentesFilhos.length, 7);
  assert.ok(ex.componentesFilhos.every((c) => c.quantidadeTotal === 2));
  // a pai reserva só os kits comprados (vedação e fixação)
  assert.deepEqual(ex.reservasPai.map((r) => r.materialId).sort(), [7, 8]);
});

test('reserva marca falta quando o saldo disponível não cobre a necessidade', () => {
  const bomPistao = BOMS_INICIAIS.find((b) => b.produtoId === 4)!;
  // Barra Ø110: 3 m em estoque, 0,9 m já reservado -> 2,1 m livres; 30 pistões pedem 2,7 m
  const { reservas, statusEstoque } = calcularReservasOp({ bom: bomPistao, materiais: MATERIAIS_INICIAIS, quantidade: 30 });
  assert.equal(statusEstoque, 'Pendente de Matéria-Prima');
  assert.equal(reservas[0].quantidadeNecessaria, 2.7);
  assert.equal(reservas[0].quantidadeReservada, 2.1);
  assert.equal(reservas[0].faltante, 0.6);
});

test('etapas da OP seguem o roteiro em 10, 20, 30...', () => {
  const etapas = gerarEtapasDaOp({ produtoId: 3, produtoNome: 'Haste', quantidade: 5, roteiros: ROTEIROS_INICIAIS, baseTimestamp: 0 });
  assert.deepEqual(etapas.map((e) => e.numeroEtapa), [10, 20, 30, 40, 50, 60]);
  assert.deepEqual(etapas.map((e) => e.codigoMaquinaPadrao), ['SR-01', 'TR-01', 'TT-01', 'RET-01', 'CRO-01', 'INS-01']);
  assert.ok(etapas.every((e) => e.saldoResidual === 5 && e.statusExecucao === 'Pendente'));
});

const apont = (qtdBoas: number, refugo: number, extra: Partial<ApontamentoMES> = {}): ApontamentoMES => ({
  id: Math.random(),
  numOp: '0001.001',
  numeroEtapa: 10,
  descricaoEtapa: 'Corte',
  operadorMatricula: '1024',
  operadorNome: 'Carlos Silva',
  codigoMaquina: 'SR-01',
  qtdBoas,
  refugo,
  dataHoraInicio: '2026-12-06T10:00:00Z',
  status: 'Concluido',
  ...extra,
});

test('OEE sem produção avisa que não há medição', () => {
  const r = calcularOeeGlobal({ centros: CENTROS_INICIAIS, paradas: [], apontamentos: [] });
  assert.equal(r.temProducao, false);
});

test('OEE: qualidade = boas / (boas + refugo), ignorando rejeitados', () => {
  const r = calcularOeeGlobal({
    centros: CENTROS_INICIAIS,
    paradas: [],
    apontamentos: [apont(9, 1), apont(50, 50, { validacaoStatus: 'Rejeitado' })],
  });
  assert.equal(r.temProducao, true);
  assert.equal(r.taxaQualidade, 90);
  assert.equal(r.taxaDisponibilidade, 100);
});

test('OEE: máquina parada derruba a disponibilidade', () => {
  const parada: ParadaMaquina = {
    id: 1,
    codigoMaquina: 'TR-01',
    operadorMatricula: '1024',
    operadorNome: 'Carlos Silva',
    motivo: 'Setup / Troca de Dispositivo',
    status: 'Ativa',
    dataHoraInicio: '2026-12-06T10:00:00Z',
  };
  const r = calcularOeeGlobal({ centros: CENTROS_INICIAIS, paradas: [parada], apontamentos: [apont(10, 0)] });
  assert.equal(r.centrosParados, 1);
  assert.equal(r.taxaDisponibilidade, Math.round((10 / 11) * 100));
});

test('Pareto ordena motivos pelos minutos perdidos e acumula até 100%', () => {
  const base = { operadorMatricula: '1024', operadorNome: 'C', status: 'Encerrada' as const, codigoMaquina: 'TR-01' };
  const paradas: ParadaMaquina[] = [
    { ...base, id: 1, motivo: 'Setup / Troca de Dispositivo', dataHoraInicio: '2026-12-06T10:00:00Z', dataHoraFim: '2026-12-06T10:30:00Z' },
    { ...base, id: 2, motivo: 'Falta de Matéria-Prima', dataHoraInicio: '2026-12-06T11:00:00Z', dataHoraFim: '2026-12-06T12:30:00Z' },
  ];
  const r = calcularParetoParadas({ paradas });
  assert.deepEqual(r.map((i) => i.motivo), ['Falta de Matéria-Prima', 'Setup / Troca de Dispositivo']);
  assert.equal(r[0].minutosPerdidos, 90);
  assert.equal(r[r.length - 1].percentualAcumulado, 100);
});

test('parada longa exige comentário na retomada', () => {
  const agora = Date.parse('2026-12-06T10:20:00Z');
  assert.ok(exigeComentarioRetomada({ dataHoraInicio: '2026-12-06T10:00:00Z' }, 15, agora));
  assert.ok(!exigeComentarioRetomada({ dataHoraInicio: '2026-12-06T10:10:00Z' }, 15, agora));
});
