/**
 * Testes da API com um banco SQLite novo, numa pasta temporária.
 * Sobe o mesmo roteador do servidor (server/routes.ts) numa porta livre.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'casillas-teste-'));
process.env.FABRICA_DATA_DIR = dataDir;
process.env.JWT_SECRET = 'segredo-de-teste';
delete process.env.ADMIN_PASSCODE;

let server: Server;
let base = '';
let tokenAdmin = '';
let tokenOperador = '';

type Resp = { status: number; body: any };
const api = async (metodo: string, rota: string, corpo?: unknown, token?: string): Promise<Resp> => {
  const r = await fetch(`${base}/api/v1${rota}`, {
    method: metodo,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const texto = await r.text();
  return { status: r.status, body: texto ? JSON.parse(texto) : null };
};

before(async () => {
  const { default: express } = await import('express');
  const { createApiRouter } = await import('../server/routes.ts');
  const app = express();
  app.use(express.json({ limit: '15mb' }));
  app.use('/api/v1', createApiRouter());
  await new Promise<void>((ok) => {
    server = app.listen(0, '127.0.0.1', () => ok());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server?.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('acesso e segurança', () => {
  test('saúde responde sem login, dados exigem login', async () => {
    assert.equal((await api('GET', '/health')).status, 200);
    assert.equal((await api('GET', '/snapshot')).status, 401);
  });

  test('primeiro administrador é criado uma vez só', async () => {
    const r = await api('POST', '/auth/bootstrap-admin', { username: 'admin', password: 'Teste@2026' });
    assert.equal(r.status, 201);
    tokenAdmin = r.body.accessToken;
    assert.ok(tokenAdmin);
    const de_novo = await api('POST', '/auth/bootstrap-admin', { username: 'outro', password: 'Teste@2026' });
    assert.notEqual(de_novo.status, 201);
  });

  test('admin cria um operador', async () => {
    const r = await api(
      'POST',
      '/usuarios',
      { username: 'carlos', name: 'Carlos Silva', password: 'senha123', role: 'operador', matricula: '1024' },
      tokenAdmin
    );
    assert.ok(r.status === 200 || r.status === 201, JSON.stringify(r.body));
    const login = await api('POST', '/auth/login', { username: 'carlos', password: 'senha123' });
    assert.equal(login.status, 200);
    tokenOperador = login.body.accessToken;
  });

  test('senha errada dá mensagem genérica e bloqueia na 5ª tentativa', async () => {
    await api('POST', '/usuarios', { username: 'maria', name: 'Maria', password: 'senha123', role: 'producao' }, tokenAdmin);
    for (let i = 1; i <= 4; i++) {
      const r = await api('POST', '/auth/login', { username: 'maria', password: 'errada' });
      assert.equal(r.status, 401);
      assert.equal(r.body.error.code, 'INVALID_CREDENTIALS');
    }
    const quinta = await api('POST', '/auth/login', { username: 'maria', password: 'errada' });
    assert.equal(quinta.status, 429);
    const certaMasBloqueada = await api('POST', '/auth/login', { username: 'maria', password: 'senha123' });
    assert.equal(certaMasBloqueada.status, 429);
    assert.equal(certaMasBloqueada.body.error.code, 'ACCOUNT_LOCKED');
  });

  test('usuário inexistente recebe a mesma mensagem genérica', async () => {
    const r = await api('POST', '/auth/login', { username: 'ninguem', password: 'x' });
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'INVALID_CREDENTIALS');
  });

  test('operador não cadastra produto nem cria OP', async () => {
    assert.equal((await api('POST', '/produtos', { nome: 'X', codigo: 'X' }, tokenOperador)).status, 403);
    assert.equal((await api('POST', '/ordens', { produto: 'X', quantidade: 1 }, tokenOperador)).status, 403);
  });
});

describe('dados de exemplo e numeração', () => {
  test('banco novo vem com o cilindro, a OP 0001 e as filhas', async () => {
    const r = await api('GET', '/snapshot', undefined, tokenAdmin);
    assert.equal(r.status, 200);
    const ids = r.body.ordens.map((o: any) => o.id);
    assert.deepEqual(ids, ['0001', '0001.001', '0001.002', '0001.003', '0001.004', '0001.005', '0001.006', '0001.007']);
    assert.equal(r.body.centros.length, 11);
    assert.equal(r.body.produtos[0].numeroDesenho, '001.000.001');
  });

  test('nova OP do cilindro vira 0002 com filhas 0002.001 a 0002.007 e reserva estoque', async () => {
    const antes = (await api('GET', '/snapshot', undefined, tokenAdmin)).body;
    const tuboAntes = antes.materiais.find((m: any) => m.id === 1).reservado;
    const r = await api(
      'POST',
      '/ordens',
      {
        produto: 'Cilindro Hidráulico CH-100x60',
        produtoId: 1,
        quantidade: 2,
        dataInicio: '2026-12-07',
        previsaoEntrega: '2026-12-12',
        status: 'planejado',
        operador: 'Maria Santos',
        prioridade: 'media',
      },
      tokenAdmin
    );
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const ordens = r.body.data.ordens;
    const novas = ordens.filter((o: any) => o.id === '0002' || o.opPaiId === '0002').map((o: any) => o.id);
    assert.deepEqual(novas, ['0002', '0002.001', '0002.002', '0002.003', '0002.004', '0002.005', '0002.006', '0002.007']);
    assert.equal(ordens[0].id, '0002', 'a OP mais nova vem primeiro');
    const camisa = ordens.find((o: any) => o.id === '0002.001');
    assert.equal(camisa.numeroDesenho, '001.001.001');
    const tuboDepois = r.body.data.materiais.find((m: any) => m.id === 1).reservado;
    assert.ok(Math.abs(tuboDepois - tuboAntes - 1.57) < 0.001, `tubo: ${tuboAntes} -> ${tuboDepois}`);
  });

  test('desenho fora do formato é recusado; no formato é aceito', async () => {
    const ruim = await api('POST', '/produtos', { nome: 'Haste Ø50', codigo: 'HAS-050', numeroDesenho: '12.3' }, tokenAdmin);
    assert.equal(ruim.status, 400);
    assert.equal(ruim.body.error.code, 'DESENHO_INVALIDO');
    const bom = await api(
      'POST',
      '/produtos',
      { nome: 'Haste Ø50', codigo: 'HAS-050', numeroDesenho: '001.002.002', tipoItem: 'semiacabado' },
      tokenAdmin
    );
    assert.equal(bom.status, 201);
    assert.ok(bom.body.data.produtos.some((p: any) => p.numeroDesenho === '001.002.002'));
  });
});

describe('chão de fábrica (apontamento)', () => {
  const iniciar = (numOp: string, numeroEtapa: number, codigoMaquina: string) =>
    api('POST', '/apontamentos/iniciar', { numOp, numeroEtapa, codigoMaquina, operadorMatricula: '1024', operadorNome: 'Carlos Silva' }, tokenOperador);

  let apontamentoId = 0;

  test('não pula etapa: a 20 só começa depois da 10', async () => {
    const r = await iniciar('0001.003', 20, 'TR-01');
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'MES_FLUXO_BLOQUEADO');
  });

  test('montagem (OP pai) fica bloqueada até as filhas produzirem', async () => {
    const r = await iniciar('0001', 10, 'MON-01');
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'MES_MONTAGEM_BLOQUEADA_FILHAS');
  });

  test('inicia a etapa 10 do pistão na serra', async () => {
    const r = await iniciar('0001.003', 10, 'SR-01');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ap = r.body.data.apontamentos.find((a: any) => a.numOp === '0001.003' && a.status === 'Ativo');
    assert.ok(ap);
    apontamentoId = ap.id;
  });

  test('máquina ocupada não aceita outro apontamento', async () => {
    const r = await iniciar('0001.004', 10, 'SR-01');
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'MES_MAQUINA_OCUPADA');
  });

  test('refugo sem motivo é recusado', async () => {
    const r = await api('POST', `/apontamentos/${apontamentoId}/fechar`, { qtdBoas: 5, refugo: 1 }, tokenOperador);
    assert.equal(r.status, 422);
    assert.equal(r.body.error.code, 'MES_REFUGO_SEM_MOTIVO');
  });

  test('não aponta mais peças que o lote (trava de teto)', async () => {
    const r = await api('POST', `/apontamentos/${apontamentoId}/fechar`, { qtdBoas: 11, refugo: 0 }, tokenOperador);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'MES_TETO_EXCEDIDO');
  });

  test('fecha com 9 boas e 1 refugo com motivo', async () => {
    const r = await api(
      'POST',
      `/apontamentos/${apontamentoId}/fechar`,
      { qtdBoas: 9, refugo: 1, motivoRefugo: 'Medida fora da tolerância' },
      tokenOperador
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ap = r.body.data.apontamentos.find((a: any) => a.id === apontamentoId);
    assert.equal(ap.status, 'Concluido');
    assert.equal(ap.qtdBoas, 9);
    // o refugo da etapa 10 sai do saldo das etapas seguintes (10 - 1 = 9)
    const pistao = r.body.data.ordens.find((o: any) => o.id === '0001.003');
    assert.equal(pistao.etapas[0].saldoResidual, 0);
    assert.equal(pistao.etapas[1].saldoResidual, 9);
    // máquina liberada
    const livre = await iniciar('0001.004', 10, 'SR-01');
    assert.equal(livre.status, 200, JSON.stringify(livre.body));
  });
});

describe('revisão do desenho', () => {
  const haste = async () => (await api('GET', '/snapshot', undefined, tokenAdmin)).body;

  test('dados de exemplo começam na Rev. A, e as OPs também', async () => {
    const s = await haste();
    assert.equal(s.produtos.find((p: any) => p.id === 3).revisaoDesenho, 'A');
    assert.equal(s.ordens.find((o: any) => o.id === '0001.002').revisaoDesenho, 'A');
  });

  test('revisão inválida é recusada', async () => {
    const r = await api(
      'POST',
      '/produtos',
      { id: 3, nome: 'Haste Ø60 x 830 (CH-100x60)', codigo: 'HAS-060', numeroDesenho: '001.002.001', revisaoDesenho: '2', tipoItem: 'semiacabado' },
      tokenAdmin
    );
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'REVISAO_INVALIDA');
  });

  test('haste passa para Rev. B: OP antiga fica na A, OP nova sai na B', async () => {
    const r = await api(
      'POST',
      '/produtos',
      { id: 3, nome: 'Haste Ø60 x 830 (CH-100x60)', codigo: 'HAS-060', numeroDesenho: '001.002.001', revisaoDesenho: 'b', tipoItem: 'semiacabado' },
      tokenAdmin
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.produtos.find((p: any) => p.id === 3).revisaoDesenho, 'B');
    assert.equal(r.body.data.ordens.find((o: any) => o.id === '0001.002').revisaoDesenho, 'A');

    const nova = await api(
      'POST',
      '/ordens',
      { produto: 'Cilindro Hidráulico CH-100x60', produtoId: 1, quantidade: 1, dataInicio: '2026-12-08', status: 'planejado', operador: 'Maria Santos' },
      tokenAdmin
    );
    assert.equal(nova.status, 201, JSON.stringify(nova.body));
    const pai = nova.body.data.ordens[0];
    const hasteNova = nova.body.data.ordens.find((o: any) => o.opPaiId === pai.id && o.produtoId === 3);
    assert.equal(hasteNova.revisaoDesenho, 'B');
  });
});
