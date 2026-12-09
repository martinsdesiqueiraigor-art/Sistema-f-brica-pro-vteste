import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { Response } from 'express';
import { rotuloStatusOrdem, round3 } from '../src/domain/formatters.ts';
import {
  calcularAgingOps,
  calcularOeePorMaquina,
  calcularParetoParadas,
  calcularProdutividadeOperadores,
} from '../src/domain/indicadores.ts';
import { calcularCargaMaquinasAPS } from '../src/domain/aps.ts';
import {
  REVISAO_INICIAL,
  ehNumeroDesenhoValido,
  ehRevisaoValida,
  idOpFilha,
  normalizarRevisao,
  proximoIdOpPai,
} from '../src/domain/numeracao.ts';
import type { AuthenticatedRequest, UserRole } from './auth.ts';
import {
  constantTimeMatch,
  extractBearerClaims,
  getEnvAdminPasscode,
  hashPassword,
  issueJwt,
  requireAuth,
  sendApiError,
  verifyPassword,
} from './auth.ts';
import {
  appendAudit,
  BACKUPS_DIR,
  buildFullSnapshot,
  DB_PATH,
  getDb,
  seedInitialData,
  todayDateStr,
  utcNowIso,
  withTransactionSync,
} from './sqliteDb.ts';

const UPLOADS_DESENHOS_DIR = path.resolve(process.cwd(), 'data', 'uploads', 'desenhos');
fs.mkdirSync(UPLOADS_DESENHOS_DIR, { recursive: true });
const MAX_DESENHO_BYTES = 10 * 1024 * 1024;
const ALLOWED_DESENHO_MIMES = new Map<string, string>([
  ['application/pdf', '.pdf'],
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
]);

const validateMagicBytes = (mimeType: string, buf: Buffer): boolean => {
  if (buf.length < 4) return false;
  if (mimeType === 'application/pdf') {
    return buf.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mimeType === 'image/png') {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mimeType === 'image/jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  return false;
};

const sanitizeDisplayFilename = (raw: string, ext: string): string => {
  const base = path.basename(String(raw || '').replace(/[\0\r\n]/g, '')).trim();
  const clean = base.replace(/[^a-zA-Z0-9._\-\s()]/g, '_').slice(0, 120);
  if (!clean) return `desenho${ext}`;
  return clean;
};

interface SseClient {
  id: number;
  res: Response;
}

let sseClients: SseClient[] = [];
let nextSseId = 1;

export const publishAndonEvent = (
  eventName: string,
  payload: Record<string, unknown> = {}
): void => {
  const frame = `data: ${JSON.stringify({
    event: eventName,
    payload,
    ts: utcNowIso(),
  })}\n\n`;
  sseClients.forEach((client) => {
    try {
      client.res.write(frame);
    } catch {
      // closed sockets are cleaned up on 'close'
    }
  });
};

const VALID_ROLES: UserRole[] = ['admin', 'engenheiro', 'producao', 'operador'];

const toNum = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const toNonNegInt = (v: unknown, fallback = 0): number =>
  Math.max(0, Math.round(toNum(v, fallback)));

const getLiberacaoMontagemDb = (opId: string) => {
  const db = getDb();
  const op = db
    .prepare(
      'SELECT id, quantidade, tipo_op, modo_liberacao_montagem FROM ordens_producao WHERE id = ?'
    )
    .get(opId) as
    | {
        id: string;
        quantidade: number;
        tipo_op: string | null;
        modo_liberacao_montagem: string | null;
      }
    | undefined;

  const modo = (op?.modo_liberacao_montagem || 'jogo_completo') as 'jogo_completo' | 'estrito_100';
  if (!op || op.tipo_op !== 'pai_montagem') {
    return {
      ehMontagemPai: false,
      modo,
      liberada: true,
      qtdJogosLiberados: Number(op?.quantidade || 0),
      totalFilhas: 0,
      filhasConcluidas: 0,
      motivoBloqueio: null as string | null,
    };
  }

  const filhas = db
    .prepare('SELECT id, produto, quantidade, status FROM ordens_producao WHERE op_pai_id = ?')
    .all(opId) as Array<{ id: string; produto: string; quantidade: number; status: string }>;

  if (filhas.length === 0) {
    return {
      ehMontagemPai: false,
      modo,
      liberada: true,
      qtdJogosLiberados: Number(op.quantidade),
      totalFilhas: 0,
      filhasConcluidas: 0,
      motivoBloqueio: null as string | null,
    };
  }

  const qtdPai = Math.max(1, Number(op.quantidade));
  const jogosPorFilha: number[] = [];
  const gargalos: string[] = [];
  let filhasConcluidas = 0;

  for (const f of filhas) {
    if (f.status === 'concluido') filhasConcluidas += 1;
    const fator = Math.max(0.0001, Number(f.quantidade) / qtdPai);
    const ultimaEtapa = db
      .prepare('SELECT numero_etapa FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa DESC LIMIT 1')
      .get(f.id) as { numero_etapa: number } | undefined;

    let boasFin = 0;
    if (ultimaEtapa) {
      const boasRow = db
        .prepare(
          "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'"
        )
        .get(f.id, ultimaEtapa.numero_etapa) as { total: number };
      boasFin = Number(boasRow.total || 0);
    }
    if (boasFin === 0 && f.status === 'concluido') {
      boasFin = Number(f.quantidade);
    }
    const jogos = Math.floor(boasFin / fator);
    jogosPorFilha.push(jogos);
    if (jogos === 0) gargalos.push(`${f.id} (${f.produto})`);
  }

  const qtdJogos = Math.min(Number(op.quantidade), ...jogosPorFilha);
  if (modo === 'estrito_100') {
    const liberada = filhasConcluidas === filhas.length;
    return {
      ehMontagemPai: true,
      modo,
      liberada,
      qtdJogosLiberados: liberada ? Number(op.quantidade) : 0,
      totalFilhas: filhas.length,
      filhasConcluidas,
      motivoBloqueio: liberada
        ? null
        : `Montagem Final bloqueada (Modo Estrito 100%): ${filhasConcluidas}/${filhas.length} OPs filhas concluídas.`,
    };
  }

  const liberada = qtdJogos > 0;
  return {
    ehMontagemPai: true,
    modo,
    liberada,
    qtdJogosLiberados: qtdJogos,
    totalFilhas: filhas.length,
    filhasConcluidas,
    motivoBloqueio: liberada
      ? null
      : `Aguardando 1º jogo completo das OPs filhas para liberar montagem (${gargalos.slice(0, 3).join(', ')}).`,
  };
};

const getLimiteMaximoApontamentoDb = (
  opId: string,
  numeroEtapa: number,
  apontamentoId: number
): { maximo: number; origem: string; etapaAnteriorNumero: number | null } => {
  const db = getDb();
  const op = db
    .prepare('SELECT quantidade FROM ordens_producao WHERE id = ?')
    .get(opId) as { quantidade: number } | undefined;
  const qtdOp = Number(op?.quantidade || 0);

  const etapas = db
    .prepare('SELECT numero_etapa, status_execucao FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa')
    .all(opId) as Array<{ numero_etapa: number; status_execucao: string }>;
  const idx = etapas.findIndex((e) => Number(e.numero_etapa) === numeroEtapa);

  const jaConcluidoRow = db
    .prepare(
      "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0) + COALESCE(refugo, 0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado' AND id != ?"
    )
    .get(opId, numeroEtapa, apontamentoId) as { total: number };
  const jaConcluido = Number(jaConcluidoRow.total || 0);

  const liberacaoPai = getLiberacaoMontagemDb(opId);
  const aplicarTetoPai = (maxBase: number, origemBase: string) => {
    if (!liberacaoPai.ehMontagemPai) return { maximo: maxBase, origem: origemBase };
    const saldoPelosFilhos = Math.max(0, liberacaoPai.qtdJogosLiberados - jaConcluido);
    if (saldoPelosFilhos < maxBase) {
      return {
        maximo: saldoPelosFilhos,
        origem: `Jogos completos concluídos nas OPs filhas (${liberacaoPai.qtdJogosLiberados} cj)`,
      };
    }
    return { maximo: maxBase, origem: origemBase };
  };

  if (idx <= 0) {
    const { maximo, origem } = aplicarTetoPai(
      Math.max(0, qtdOp - jaConcluido),
      `Meta da OP (${qtdOp} peças)`
    );
    return {
      maximo,
      origem,
      etapaAnteriorNumero: null,
    };
  }

  const ant = etapas[idx - 1];
  const boasAntRow = db
    .prepare(
      "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'"
    )
    .get(opId, ant.numero_etapa) as { total: number };
  const boasAnt = Number(boasAntRow.total || 0);

  const maxBase =
    ant.status_execucao === 'Concluída' || boasAnt > 0
      ? Math.max(0, boasAnt - jaConcluido)
      : Math.max(0, qtdOp - jaConcluido);

  const origemBase =
    boasAnt > 0
      ? `Peças Boas Aprovadas na Etapa ${ant.numero_etapa} (${boasAnt} peças)`
      : `Lote da OP em Fluxo Contínuo (${qtdOp} peças)`;

  const { maximo, origem } = aplicarTetoPai(maxBase, origemBase);

  return {
    maximo,
    origem,
    etapaAnteriorNumero: Number(ant.numero_etapa),
  };
};

const registrarEtapasParaOp = (
  opId: string,
  produtoId: number | null,
  produtoNome: string,
  quantidade: number
): string => {
  const db = getDb();
  const rot =
    (produtoId
      ? (db
          .prepare('SELECT id FROM roteiros WHERE produto_id = ? LIMIT 1')
          .get(produtoId) as { id: number } | undefined)
      : undefined) ||
    (db
      .prepare('SELECT id FROM roteiros WHERE LOWER(produto_nome) = LOWER(?) LIMIT 1')
      .get(produtoNome) as { id: number } | undefined);

  const etapas: Array<{
    num: number;
    desc: string;
    maq: string;
    tempo: number;
  }> = [];

  if (rot) {
    const comps = db
      .prepare('SELECT id, nome FROM roteiro_componentes WHERE roteiro_id = ? ORDER BY ordem, id')
      .all(rot.id) as Array<{ id: number; nome: string }>;
    let num = 10;
    const stmtOps = db.prepare(
      'SELECT titulo, codigo_maquina_padrao, tempo FROM roteiro_operacoes WHERE componente_id = ? ORDER BY ordem, id'
    );
    for (const comp of comps) {
      const ops = stmtOps.all(comp.id) as Array<{
        titulo: string;
        codigo_maquina_padrao: string | null;
        tempo: number;
      }>;
      for (const opr of ops) {
        etapas.push({
          num,
          desc: `${comp.nome}: ${opr.titulo}`,
          maq: opr.codigo_maquina_padrao || 'CNC-01',
          tempo: Number(opr.tempo || 20),
        });
        num += 10;
      }
    }
  }

  if (etapas.length === 0) {
    etapas.push(
      { num: 10, desc: 'Corte e Preparação de Matéria-Prima', maq: 'SR-01', tempo: 15 },
      { num: 20, desc: 'Torneamento e Mandrilamento de Precisão', maq: 'CNC-01', tempo: 25 },
      { num: 30, desc: 'Usinagem CNC de Canais e Roscas', maq: 'CNC-01', tempo: 20 },
      { num: 40, desc: 'Montagem Hidráulica e Teste de Estanqueidade', maq: 'TST-01', tempo: 30 }
    );
  }

  const insEt = db.prepare(
    "INSERT INTO op_etapas (op_id, numero_etapa, descricao_etapa, codigo_maquina_padrao, tempo_ciclo_minutos, saldo_residual, status_execucao) VALUES (?, ?, ?, ?, ?, ?, 'Pendente')"
  );
  for (const et of etapas) {
    insEt.run(opId, et.num, et.desc, et.maq, et.tempo, quantidade);
  }

  return `Etapa ${etapas[0].num} - ${etapas[0].desc}`;
};

export const createApiRouter = (): Router => {
  const router = Router();

  // ==================== HEALTH & AUTH ====================
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      engine: 'express-sqlite-wal',
      ts: utcNowIso(),
    });
  });

  router.get('/auth/status', (_req, res) => {
    const db = getDb();
    const row = db
      .prepare("SELECT COUNT(*) AS cnt FROM usuarios WHERE role = 'admin' AND ativo = 1")
      .get() as { cnt: number };
    const envPasscodeActive = Boolean(getEnvAdminPasscode());
    const adminConfigured = envPasscodeActive || Number(row.cnt) > 0;
    res.json({
      adminConfigured,
      envPasscodeActive,
      registrationLocked: adminConfigured,
    });
  });

  router.post('/auth/bootstrap-admin', (req, res) => {
    if (getEnvAdminPasscode()) {
      return sendApiError(
        res,
        409,
        'ADMIN_ALREADY_CONFIGURED',
        'Passcode de administrador já configurado nas variáveis de ambiente.'
      );
    }

    const body = req.body || {};
    const username = String(body.username || 'admin').trim();
    const name = String(body.name || 'Administrador PCP').trim();
    const password = String(body.password || '');

    if (username.length < 2 || !name || password.length < 6) {
      return sendApiError(
        res,
        400,
        'INVALID_BOOTSTRAP',
        'Informe usuário, nome e senha com pelo menos 6 caracteres.'
      );
    }

    const db = getDb();
    try {
      const user = withTransactionSync(db, () => {
        const countRow = db
          .prepare("SELECT COUNT(*) AS cnt FROM usuarios WHERE role = 'admin' AND ativo = 1")
          .get() as { cnt: number };
        if (Number(countRow.cnt) > 0) {
          throw Object.assign(new Error('ADMIN_ALREADY_CLAIMED'), { status: 409 });
        }
        const existsRow = db
          .prepare('SELECT 1 FROM usuarios WHERE username = ?')
          .get(username);
        if (existsRow) {
          throw Object.assign(new Error('USER_EXISTS'), { status: 409 });
        }

        db.prepare(
          `INSERT INTO usuarios (username, name, matricula, role, turno, password_hash, ativo, created_at)
           VALUES (?, ?, NULL, 'admin', 'Turno A', ?, 1, ?)`
        ).run(username, name, hashPassword(password), utcNowIso());

        appendAudit(
          db,
          name,
          'Administrador Inicial Configurado',
          `Conta inicial '${username}' criada no SQLite.`
        );

        return {
          username,
          name,
          role: 'admin' as UserRole,
          matricula: null,
          turno: 'Turno A',
        };
      });

      return res.status(201).json({
        accessToken: issueJwt(user),
        user,
      });
    } catch (err: unknown) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'ADMIN_ALREADY_CLAIMED') {
        return sendApiError(
          res,
          409,
          'ADMIN_ALREADY_CLAIMED',
          'Administrador inicial já foi configurado neste servidor.'
        );
      }
      if (code === 'USER_EXISTS') {
        return sendApiError(res, 409, 'USER_EXISTS', 'Este nome de usuário já existe.');
      }
      throw err;
    }
  });

  router.post('/auth/login', (req, res) => {
    const body = req.body || {};
    const username = String(body.username || '').trim();
    const password = String(body.password || '');

    if (!username || !password) {
      return sendApiError(res, 400, 'MISSING_CREDENTIALS', 'Informe usuário e senha.');
    }

    const envPass = getEnvAdminPasscode();
    if (username === 'admin' && envPass && constantTimeMatch(password, envPass)) {
      const user = {
        username: 'admin',
        name: 'Administrador PCP',
        role: 'admin' as UserRole,
        matricula: null,
        turno: 'Turno A',
        trocarSenhaProximoAcesso: false,
      };
      return res.json({ accessToken: issueJwt(user), user });
    }

    const db = getDb();
    const row = db
      .prepare('SELECT * FROM usuarios WHERE username = ? AND ativo = 1')
      .get(username) as
      | {
          username: string;
          name: string;
          matricula: string | null;
          role: UserRole;
          turno: string | null;
          password_hash: string;
          trocar_senha_proximo_acesso?: number;
          tentativas_falhas?: number;
          bloqueado_ate?: string | null;
        }
      | undefined;

    if (!row) {
      return sendApiError(res, 401, 'INVALID_CREDENTIALS', 'Usuário ou senha inválidos.');
    }

    const nowMs = Date.now();
    if (row.bloqueado_ate) {
      const lockMs = Date.parse(row.bloqueado_ate);
      if (!Number.isNaN(lockMs) && lockMs > nowMs) {
        const minRest = Math.max(1, Math.ceil((lockMs - nowMs) / 60000));
        return sendApiError(
          res,
          429,
          'ACCOUNT_LOCKED',
          `Conta temporariamente bloqueada após múltiplas tentativas inválidas. Aguarde ${minRest} min ou solicite desbloqueio ao administrador.`
        );
      }
    }

    if (!verifyPassword(password, row.password_hash)) {
      const nextTentativas = Number(row.tentativas_falhas || 0) + 1;
      const shouldLock = nextTentativas >= 5;
      const lockUntil = shouldLock ? new Date(nowMs + 15 * 60000).toISOString() : null;
      db.prepare(
        'UPDATE usuarios SET tentativas_falhas = ?, bloqueado_ate = ? WHERE username = ?'
      ).run(nextTentativas, lockUntil, row.username);
      if (shouldLock) {
        appendAudit(
          db,
          row.username,
          'Conta Bloqueada (Segurança)',
          `Bloqueio temporário de 15 minutos após ${nextTentativas} falhas de login.`
        );
      }
      return sendApiError(
        res,
        shouldLock ? 429 : 401,
        shouldLock ? 'ACCOUNT_LOCKED' : 'INVALID_CREDENTIALS',
        shouldLock
          ? 'Conta bloqueada por 15 minutos após 5 tentativas inválidas.'
          : 'Usuário ou senha inválidos.'
      );
    }

    if (Number(row.tentativas_falhas || 0) > 0 || row.bloqueado_ate) {
      db.prepare('UPDATE usuarios SET tentativas_falhas = 0, bloqueado_ate = NULL WHERE username = ?').run(
        row.username
      );
    }

    const user = {
      username: row.username,
      name: row.name,
      role: row.role,
      matricula: row.matricula,
      turno: row.turno,
      trocarSenhaProximoAcesso: Boolean(row.trocar_senha_proximo_acesso),
    };
    return res.json({ accessToken: issueJwt(user), user });
  });

  router.post('/auth/trocar-senha', requireAuth(), (req: AuthenticatedRequest, res) => {
    const senhaAtual = String(req.body?.senhaAtual || '');
    const novaSenha = String(req.body?.novaSenha || '');
    if (novaSenha.length < 6) {
      return sendApiError(
        res,
        400,
        'PASSWORD_TOO_SHORT',
        'A nova senha deve conter no mínimo 6 caracteres.'
      );
    }

    const db = getDb();
    const row = db
      .prepare('SELECT username, name, matricula, role, turno, password_hash, ativo FROM usuarios WHERE username = ?')
      .get(req.user!.username) as
      | {
          username: string;
          name: string;
          matricula: string | null;
          role: UserRole;
          turno: string | null;
          password_hash: string;
          ativo: number;
        }
      | undefined;

    if (!row || !row.ativo) {
      return sendApiError(
        res,
        400,
        'ENV_PASSCODE_MANAGED',
        'Esta conta é gerenciada pela variável de ambiente ADMIN_PASSCODE no servidor.'
      );
    }
    if (!verifyPassword(senhaAtual, row.password_hash)) {
      return sendApiError(res, 401, 'INVALID_CURRENT_PASSWORD', 'Senha atual incorreta.');
    }

    withTransactionSync(db, () => {
      db.prepare(
        'UPDATE usuarios SET password_hash = ?, trocar_senha_proximo_acesso = 0, tentativas_falhas = 0, bloqueado_ate = NULL WHERE username = ?'
      ).run(hashPassword(novaSenha), row.username);
      appendAudit(db, row.name, 'Senha Alterada pelo Usuário', `Usuário '${row.username}' atualizou sua senha.`);
    });

    const user = {
      username: row.username,
      name: row.name,
      role: row.role,
      matricula: row.matricula,
      turno: row.turno,
      trocarSenhaProximoAcesso: false,
    };
    return res.json({ ok: true, user });
  });

  router.get('/auth/me', requireAuth(), (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  router.post(
    '/auth/operador-badge',
    requireAuth(['admin', 'engenheiro', 'producao', 'operador']),
    (req, res) => {
      const matricula = String(req.body?.matricula || '').trim();
      const db = getDb();
      const op = db
        .prepare(
          'SELECT matricula, nome, turno, ativo, avatar FROM operadores_mes WHERE matricula = ? AND ativo = 1'
        )
        .get(matricula) as
        | { matricula: string; nome: string; turno: string; ativo: number; avatar: string | null }
        | undefined;
      if (!op) {
        return sendApiError(res, 404, 'OPERADOR_NAO_ENCONTRADO', 'Operador ativo não encontrado.');
      }
      return res.json({
        operador: {
          matricula: op.matricula,
          nome: op.nome,
          turno: op.turno,
          ativo: Boolean(op.ativo),
          avatar: op.avatar || undefined,
        },
      });
    }
  );

  // ==================== USUÁRIOS (ADMIN) ====================
  router.get('/usuarios', requireAuth(['admin']), (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        'SELECT username, name, matricula, role, turno, ativo, trocar_senha_proximo_acesso, tentativas_falhas, bloqueado_ate, created_at FROM usuarios ORDER BY created_at'
      )
      .all() as Array<Record<string, unknown>>;
    res.json({
      usuarios: rows.map((r) => ({
        username: String(r.username),
        name: String(r.name),
        matricula: r.matricula ? String(r.matricula) : undefined,
        role: String(r.role) as UserRole,
        turno: r.turno ? String(r.turno) : undefined,
        ativo: Boolean(r.ativo),
        trocarSenhaProximoAcesso: Boolean(r.trocar_senha_proximo_acesso),
        tentativasFalhas: Number(r.tentativas_falhas || 0),
        bloqueadoAte: r.bloqueado_ate ? String(r.bloqueado_ate) : null,
      })),
    });
  });

  router.post('/usuarios', requireAuth(['admin']), (req: AuthenticatedRequest, res) => {
    const body = req.body || {};
    const username = String(body.username || '').trim();
    const name = String(body.name || '').trim();
    const password = String(body.password || '');
    const role = String(body.role || 'operador') as UserRole;
    const matricula = body.matricula ? String(body.matricula).trim() : null;
    const turno = body.turno ? String(body.turno).trim() : null;

    if (!username || !name || password.length < 6 || !VALID_ROLES.includes(role)) {
      return sendApiError(
        res,
        400,
        'INVALID_USER_DATA',
        'Informe login, nome, perfil válido e senha com no mínimo 6 caracteres.'
      );
    }

    const db = getDb();
    const exists = db.prepare('SELECT 1 FROM usuarios WHERE username = ?').get(username);
    if (exists) {
      return sendApiError(res, 409, 'USER_EXISTS', 'Este login já está cadastrado.');
    }

    withTransactionSync(db, () => {
      db.prepare(
        `INSERT INTO usuarios (username, name, matricula, role, turno, password_hash, ativo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      ).run(username, name, matricula, role, turno, hashPassword(password), utcNowIso());
      appendAudit(db, req.user!.name, 'Usuário Criado', `${username} (${role})`);
    });

    return res.status(201).json({ ok: true });
  });

  router.patch('/usuarios/:username', requireAuth(['admin']), (req: AuthenticatedRequest, res) => {
    const targetUsername = String(req.params.username || '').trim();
    const ativo = req.body?.ativo;
    const role = req.body?.role ? String(req.body.role) : undefined;
    const db = getDb();

    const target = db
      .prepare('SELECT username, role, ativo FROM usuarios WHERE username = ?')
      .get(targetUsername) as { username: string; role: string; ativo: number } | undefined;
    if (!target) {
      return sendApiError(res, 404, 'USER_NOT_FOUND', 'Usuário não encontrado.');
    }

    if (role && !VALID_ROLES.includes(role as UserRole)) {
      return sendApiError(res, 400, 'INVALID_ROLE', 'Perfil inválido.');
    }

    try {
      withTransactionSync(db, () => {
        const nextAtivo = typeof ativo === 'boolean' ? (ativo ? 1 : 0) : target.ativo;
        const nextRole = role || target.role;

        if (target.role === 'admin' && (nextAtivo === 0 || nextRole !== 'admin')) {
          const otherAdmins = db
            .prepare(
              "SELECT COUNT(*) AS cnt FROM usuarios WHERE role = 'admin' AND ativo = 1 AND username != ?"
            )
            .get(targetUsername) as { cnt: number };
          if (Number(otherAdmins.cnt) === 0 && !getEnvAdminPasscode()) {
            throw Object.assign(new Error('LAST_ADMIN'), { status: 409 });
          }
        }

        db.prepare('UPDATE usuarios SET ativo = ?, role = ? WHERE username = ?').run(
          nextAtivo,
          nextRole,
          targetUsername
        );
        appendAudit(
          db,
          req.user!.name,
          'Usuário Atualizado',
          `${targetUsername} | Perfil: ${nextRole} | Ativo: ${Boolean(nextAtivo)}`
        );
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'LAST_ADMIN') {
        return sendApiError(
          res,
          409,
          'LAST_ADMIN',
          'Não é possível desativar ou rebaixar o último administrador ativo.'
        );
      }
      throw err;
    }

    return res.json({ ok: true });
  });

  router.post(
    '/usuarios/:username/reset-senha',
    requireAuth(['admin']),
    (req: AuthenticatedRequest, res) => {
      const targetUsername = String(req.params.username || '').trim();
      const novaSenha = String(req.body?.novaSenha || '');
      const exigirTroca = req.body?.trocarNoProximoAcesso !== false;

      if (novaSenha.length < 6) {
        return sendApiError(
          res,
          400,
          'PASSWORD_TOO_SHORT',
          'Informe uma senha temporária com no mínimo 6 caracteres.'
        );
      }

      const db = getDb();
      const target = db
        .prepare('SELECT username FROM usuarios WHERE username = ?')
        .get(targetUsername);
      if (!target) {
        return sendApiError(res, 404, 'USER_NOT_FOUND', 'Usuário não encontrado.');
      }

      withTransactionSync(db, () => {
        db.prepare(
          'UPDATE usuarios SET password_hash = ?, trocar_senha_proximo_acesso = ?, tentativas_falhas = 0, bloqueado_ate = NULL WHERE username = ?'
        ).run(hashPassword(novaSenha), exigirTroca ? 1 : 0, targetUsername);
        appendAudit(
          db,
          req.user!.name,
          'Senha Redefinida (Admin)',
          `Usuário '${targetUsername}' teve a senha redefinida.${exigirTroca ? ' Troca obrigatória no próximo acesso.' : ''}`
        );
      });

      return res.json({ ok: true });
    }
  );

  router.post(
    '/usuarios/:username/desbloquear',
    requireAuth(['admin']),
    (req: AuthenticatedRequest, res) => {
      const targetUsername = String(req.params.username || '').trim();
      const db = getDb();
      const target = db
        .prepare('SELECT username FROM usuarios WHERE username = ?')
        .get(targetUsername);
      if (!target) {
        return sendApiError(res, 404, 'USER_NOT_FOUND', 'Usuário não encontrado.');
      }

      withTransactionSync(db, () => {
        db.prepare(
          'UPDATE usuarios SET tentativas_falhas = 0, bloqueado_ate = NULL WHERE username = ?'
        ).run(targetUsername);
        appendAudit(
          db,
          req.user!.name,
          'Conta Desbloqueada (Admin)',
          `Bloqueio e contador de falhas zerados para '${targetUsername}'.`
        );
      });

      return res.json({ ok: true });
    }
  );

  // ==================== SNAPSHOT & SSE STREAM ====================
  router.get('/snapshot', requireAuth(), (_req, res) => {
    const db = getDb();
    res.json(buildFullSnapshot(db));
  });

  router.get('/stream/andon', (req, res) => {
    const claims = extractBearerClaims(req);
    if (!claims) {
      return sendApiError(
        res,
        401,
        'AUTH_REQUIRED',
        'Token Bearer inválido para stream Andon.'
      );
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const id = nextSseId++;
    sseClients.push({ id, res });
    res.write(`data: ${JSON.stringify({ event: 'connected', ts: utcNowIso() })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keep-alive\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients = sseClients.filter((c) => c.id !== id);
    });
  });

  // ==================== MES & ANDON ====================
  router.post(
    '/apontamentos/iniciar',
    requireAuth(['admin', 'engenheiro', 'producao', 'operador']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const numOp = String(body.numOp || '').trim();
      const numeroEtapa = toNonNegInt(body.numeroEtapa, 0);
      const codigoMaquina = String(body.codigoMaquina || '').trim();
      const opMat = String(body.operadorMatricula || req.user?.matricula || '1024').trim();
      const opNome = String(body.operadorNome || req.user?.name || 'Operador').trim();

      if (!numOp || !numeroEtapa || !codigoMaquina) {
        return sendApiError(
          res,
          400,
          'MES_DADOS_INCOMPLETOS',
          'Informe OP, etapa do roteiro e máquina.'
        );
      }

      const db = getDb();
      let multiAviso: string | undefined;

      try {
        const snapshot = withTransactionSync(db, () => {
          const parada = db
            .prepare(
              "SELECT motivo FROM paradas_maquina WHERE codigo_maquina = ? AND status = 'Ativa' LIMIT 1"
            )
            .get(codigoMaquina) as { motivo: string } | undefined;
          if (parada) {
            throw {
              status: 409,
              code: 'MES_MAQUINA_PARADA',
              message: `Máquina ${codigoMaquina} está parada no momento por: ${parada.motivo}! Retome a máquina antes de apontar.`,
            };
          }

          const ocupada = db
            .prepare(
              "SELECT op_id, numero_etapa, operador_nome FROM apontamentos_mes WHERE codigo_maquina = ? AND status = 'Ativo' LIMIT 1"
            )
            .get(codigoMaquina) as
            | { op_id: string; numero_etapa: number; operador_nome: string }
            | undefined;
          if (ocupada) {
            throw {
              status: 409,
              code: 'MES_MAQUINA_OCUPADA',
              message: `Máquina ${codigoMaquina} já está ocupada na OP ${ocupada.op_id} (Etapa ${ocupada.numero_etapa} - Operador: ${ocupada.operador_nome})!`,
            };
          }

          const ativasOp = db
            .prepare(
              "SELECT COUNT(*) AS cnt FROM apontamentos_mes WHERE operador_matricula = ? AND status = 'Ativo'"
            )
            .get(opMat) as { cnt: number };
          if (Number(ativasOp.cnt) > 0) {
            multiAviso = `ℹ️ Modo Multi-Máquina: Operador ${opNome} agora possui ${Number(ativasOp.cnt) + 1} atividades simultâneas ativas.`;
          }

          const op = db
            .prepare('SELECT id, status, tipo_op FROM ordens_producao WHERE id = ?')
            .get(numOp) as { id: string; status: string; tipo_op: string | null } | undefined;
          if (!op) {
            throw {
              status: 404,
              code: 'OP_NAO_ENCONTRADA',
              message: 'Ordem de Produção não encontrada.',
            };
          }

          const etapas = db
            .prepare('SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa')
            .all(numOp) as Array<{
            numero_etapa: number;
            descricao_etapa: string;
            saldo_residual: number;
            status_execucao: string;
          }>;
          const idx = etapas.findIndex((e) => Number(e.numero_etapa) === numeroEtapa);
          if (idx === -1) {
            throw {
              status: 404,
              code: 'ETAPA_NAO_ENCONTRADA',
              message: `Etapa ${numeroEtapa} não foi localizada no roteiro da OP ${numOp}.`,
            };
          }

          const etapaAtual = etapas[idx];
          if (etapaAtual.status_execucao === 'Concluída' || Number(etapaAtual.saldo_residual) <= 0) {
            throw {
              status: 409,
              code: 'MES_ETAPA_CONCLUIDA',
              message: `A Etapa ${numeroEtapa} (${etapaAtual.descricao_etapa}) já está 100% concluída com saldo residual zero!`,
            };
          }

          if (op.tipo_op === 'pai_montagem') {
            const lib = getLiberacaoMontagemDb(numOp);
            if (lib.ehMontagemPai) {
              if (!lib.liberada) {
                throw {
                  status: 409,
                  code: 'MES_MONTAGEM_BLOQUEADA_FILHAS',
                  message: `${lib.motivoBloqueio}`,
                };
              }
              if (lib.modo === 'jogo_completo') {
                const jaApontadoRow = db
                  .prepare(
                    "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0) + COALESCE(refugo, 0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'"
                  )
                  .get(numOp, numeroEtapa) as { total: number };
                const jaApontado = Number(jaApontadoRow.total || 0);
                if (lib.qtdJogosLiberados <= jaApontado) {
                  throw {
                    status: 409,
                    code: 'MES_MONTAGEM_SEM_SALDO_FILHAS',
                    message: `Montagem bloqueada: você já apontou ${jaApontado} cj nesta etapa e há ${lib.qtdJogosLiberados} jogo(s) completo(s) liberado(s) pelas OPs filhas.`,
                  };
                }
              }
            }
          }

          if (idx > 0 && etapas[idx - 1].status_execucao === 'Pendente') {
            const ant = etapas[idx - 1];
            throw {
              status: 409,
              code: 'MES_FLUXO_BLOQUEADO',
              message: `Etapa ${numeroEtapa} Bloqueada: A Etapa anterior ${ant.numero_etapa} (${ant.descricao_etapa}) ainda está 'Pendente'. Inicie a etapa anterior antes de iniciar esta etapa!`,
            };
          }

          db.prepare(
            `INSERT INTO apontamentos_mes
             (op_id, numero_etapa, descricao_etapa, operador_matricula, operador_nome, codigo_maquina, qtd_boas, refugo, data_hora_inicio, status)
             VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?, 'Ativo')`
          ).run(
            numOp,
            numeroEtapa,
            etapaAtual.descricao_etapa,
            opMat,
            opNome,
            codigoMaquina,
            utcNowIso()
          );

          db.prepare(
            "UPDATE op_etapas SET status_execucao = 'Em Execução' WHERE op_id = ? AND numero_etapa = ?"
          ).run(numOp, numeroEtapa);

          const novoStatusOp =
            op.status === 'planejado' || op.status === 'pendente' ? 'producao' : op.status;
          db.prepare(
            'UPDATE ordens_producao SET status = ?, etapa_atual = ? WHERE id = ?'
          ).run(novoStatusOp, `Etapa ${numeroEtapa} - ${etapaAtual.descricao_etapa}`, numOp);

          appendAudit(
            db,
            req.user!.name,
            'Apontamento Iniciado (MES)',
            `OP ${numOp} | Etapa ${numeroEtapa} (${etapaAtual.descricao_etapa}) | Máq: ${codigoMaquina} | Operador: ${opNome} (#${opMat})`
          );

          return buildFullSnapshot(db);
        });

        const notifications = [];
        if (multiAviso) notifications.push({ mensagem: multiAviso, tipo: 'warning' });
        notifications.push({
          mensagem: `Operador ${opNome} iniciou Etapa ${numeroEtapa} da OP ${numOp} em ${codigoMaquina}`,
          tipo: 'success',
        });
        publishAndonEvent('apontamento_iniciado', { codigoMaquina, numOp });
        return res.json({ ok: true, data: snapshot, notifications });
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err && 'message' in err) {
          const e = err as { status?: number; code: string; message: string };
          return sendApiError(res, e.status || 409, e.code, e.message);
        }
        throw err;
      }
    }
  );

  const aplicarEfeitosApontamentoDb = (
    db: ReturnType<typeof getDb>,
    opId: string,
    numeroEtapa: number,
    qtdBoas: number,
    refugo: number,
    actorName: string
  ) => {
    const totalAgora = qtdBoas + refugo;
    const baixas: Array<{ materialId: number; nome: string; qtd: number; unidade: string }> = [];
    if (totalAgora <= 0) {
      return baixas;
    }

    const op = db
      .prepare('SELECT * FROM ordens_producao WHERE id = ?')
      .get(opId) as {
      id: string;
      produto: string;
      produto_id: number | null;
      progresso: number;
      status: string;
      etapa_atual: string | null;
    };
    const etapas = db
      .prepare('SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa')
      .all(opId) as Array<{
      id: number;
      numero_etapa: number;
      saldo_residual: number;
      status_execucao: string;
    }>;
    const etapaIdx = etapas.findIndex((e) => Number(e.numero_etapa) === Number(numeroEtapa));
    const isPrimeira = etapaIdx === 0;
    const isUltima = etapaIdx === etapas.length - 1;
    const etapaUnica = etapas.length <= 1;

    const reservas = db
      .prepare('SELECT * FROM op_reservas_material WHERE op_id = ?')
      .all(op.id) as Array<{ material_id: number }>;

    let bomIdRow: { id: number } | undefined;
    if (op.produto_id) {
      bomIdRow = db
        .prepare('SELECT id FROM boms WHERE produto_id = ? LIMIT 1')
        .get(op.produto_id) as { id: number } | undefined;
    }
    if (!bomIdRow) {
      bomIdRow = db
        .prepare('SELECT id FROM boms WHERE LOWER(nome) = LOWER(?) LIMIT 1')
        .get(op.produto) as { id: number } | undefined;
    }

    const bomItens = bomIdRow
      ? (db
          .prepare('SELECT material_id, quantidade_por_unidade FROM bom_itens WHERE bom_id = ?')
          .all(bomIdRow.id) as Array<{ material_id: number | null; quantidade_por_unidade: number }>)
      : [];

    const matRows = db.prepare('SELECT * FROM materiais_estoque ORDER BY id').all() as Array<{
      id: number;
      nome: string;
      categoria: string;
      quantidade: number;
      reservado: number;
      unidade: string;
    }>;

    for (const mat of matRows) {
      const deveBaixar =
        etapaUnica ||
        (isPrimeira && mat.categoria === 'Matéria-prima') ||
        (isUltima && mat.categoria !== 'Matéria-prima');
      if (!deveBaixar) continue;
      if (!reservas.some((r) => Number(r.material_id) === Number(mat.id))) continue;

      const itemBom = bomItens.find((i) => Number(i.material_id) === Number(mat.id));
      const fator = itemBom ? Number(itemBom.quantidade_por_unidade) : 1;
      const qtdConsumir = round3(totalAgora * fator);
      if (qtdConsumir > 0) {
        baixas.push({
          materialId: Number(mat.id),
          nome: mat.nome,
          qtd: qtdConsumir,
          unidade: mat.unidade || 'un',
        });
        const novaQtd = round3(Math.max(0, Number(mat.quantidade) - qtdConsumir));
        const novoRes = round3(Math.max(0, Number(mat.reservado || 0) - qtdConsumir));
        db.prepare('UPDATE materiais_estoque SET quantidade = ?, reservado = ? WHERE id = ?').run(
          novaQtd,
          novoRes,
          mat.id
        );
        db.prepare(
          'UPDATE op_reservas_material SET quantidade_reservada = MAX(0, ROUND(quantidade_reservada - ?, 3)) WHERE op_id = ? AND material_id = ?'
        ).run(qtdConsumir, op.id, mat.id);
      }
    }

    if (isUltima && qtdBoas > 0) {
      for (const mat of matRows) {
        if (
          mat.categoria === 'Produtos Acabados' &&
          (mat.nome.toLowerCase().includes(op.produto.toLowerCase()) ||
            op.produto.toLowerCase().includes(mat.nome.toLowerCase()))
        ) {
          db.prepare('UPDATE materiais_estoque SET quantidade = ? WHERE id = ?').run(
            round3(Number(mat.quantidade) + qtdBoas),
            mat.id
          );
        }
      }
    }

    if (etapaIdx !== -1) {
      const etRow = etapas[etapaIdx];
      const novoSaldo = Math.max(0, Number(etRow.saldo_residual) - totalAgora);
      const novoStatusEt = novoSaldo === 0 ? 'Concluída' : 'Em Execução';
      db.prepare('UPDATE op_etapas SET saldo_residual = ?, status_execucao = ? WHERE id = ?').run(
        novoSaldo,
        novoStatusEt,
        etRow.id
      );
      // Refugo desta etapa nunca chega às etapas seguintes.
      if (refugo > 0) {
        db.prepare(
          "UPDATE op_etapas SET saldo_residual = MAX(0, saldo_residual - ?), status_execucao = CASE WHEN saldo_residual - ? <= 0 THEN 'Concluída' ELSE status_execucao END WHERE op_id = ? AND numero_etapa > ?"
        ).run(refugo, refugo, op.id, etRow.numero_etapa);
      }
    }

    const etapasPos = db
      .prepare('SELECT status_execucao FROM op_etapas WHERE op_id = ?')
      .all(op.id) as Array<{ status_execucao: string }>;
    const concluidas = etapasPos.filter((e) => e.status_execucao === 'Concluída').length;
    const totalEt = etapasPos.length;
    const novoProg =
      totalEt > 0
        ? Math.round((concluidas / totalEt) * 100)
        : Math.min(100, Number(op.progresso) + 20);
    const todas = totalEt > 0 && concluidas === totalEt;
    const novoStatusOp = todas ? 'concluido' : op.status;
    const etapaAtualTxt = todas ? 'Concluída e Liberada' : op.etapa_atual;
    db.prepare(
      'UPDATE ordens_producao SET progresso = ?, status = ?, etapa_atual = ? WHERE id = ?'
    ).run(novoProg, novoStatusOp, etapaAtualTxt, op.id);

    if (baixas.length > 0) {
      const resumo = baixas.map((b) => `${b.qtd} ${b.unidade} de ${b.nome}`).join(', ');
      appendAudit(
        db,
        actorName,
        'Baixa Automática (Backflush)',
        `OP ${opId} | Etapa ${numeroEtapa} | Insumos consumidos: ${resumo}`
      );
    }

    return baixas;
  };

  router.post(
    '/apontamentos/:id/fechar',
    requireAuth(['admin', 'engenheiro', 'producao', 'operador']),
    (req: AuthenticatedRequest, res) => {
      const apontamentoId = toNonNegInt(req.params.id, 0);
      const body = req.body || {};
      const qtdBoas = Number(body.qtdBoas ?? 0);
      const refugo = Number(body.refugo ?? 0);
      const motivoRefugo = String(body.motivoRefugo || '').trim() || null;
      const opNome = String(body.operadorNome || req.user!.name).trim();

      if (!Number.isFinite(qtdBoas) || !Number.isFinite(refugo) || qtdBoas < 0 || refugo < 0) {
        return sendApiError(
          res,
          400,
          'MES_QTD_NEGATIVA',
          'Quantidades de peças boas e refugos não podem ser negativas.'
        );
      }
      if (qtdBoas === 0 && refugo === 0) {
        return sendApiError(
          res,
          400,
          'MES_QTD_ZERO',
          'Informe ao menos 1 peça boa aprovada ou 1 refugo.'
        );
      }
      if (refugo > 0 && !motivoRefugo) {
        return sendApiError(
          res,
          422,
          'MES_REFUGO_SEM_MOTIVO',
          'Motivo do refugo é obrigatório para garantir o controle de qualidade e rastreabilidade.'
        );
      }

      const db = getDb();
      try {
        const result = withTransactionSync(db, () => {
          const ap = db
            .prepare('SELECT * FROM apontamentos_mes WHERE id = ?')
            .get(apontamentoId) as
            | {
                id: number;
                op_id: string;
                numero_etapa: number;
                codigo_maquina: string;
                status: string;
              }
            | undefined;
          if (!ap) {
            throw {
              status: 404,
              code: 'APONTAMENTO_NAO_ENCONTRADO',
              message: 'Apontamento não encontrado.',
            };
          }
          if (ap.status !== 'Ativo') {
            throw {
              status: 409,
              code: 'APONTAMENTO_JA_CONCLUIDO',
              message: 'Este apontamento já foi encerrado.',
            };
          }

          const liberacaoFechamento = getLiberacaoMontagemDb(ap.op_id);
          if (liberacaoFechamento.ehMontagemPai && !liberacaoFechamento.liberada) {
            throw {
              status: 409,
              code: 'MES_MONTAGEM_BLOQUEADA_FILHAS',
              message: `${liberacaoFechamento.motivoBloqueio}`,
            };
          }

          const { maximo, origem } = getLimiteMaximoApontamentoDb(
            ap.op_id,
            Number(ap.numero_etapa),
            apontamentoId
          );
          const totalAgora = qtdBoas + refugo;
          if (totalAgora > maximo) {
            throw {
              status: 409,
              code: 'MES_TETO_EXCEDIDO',
              message: `Apontamento Bloqueado: Quantidade informada (${totalAgora}) excede o saldo disponível (${maximo} peças) — ${origem}.`,
            };
          }

          const baixas = aplicarEfeitosApontamentoDb(
            db,
            ap.op_id,
            Number(ap.numero_etapa),
            qtdBoas,
            refugo,
            req.user!.name
          );

          db.prepare(
            "UPDATE apontamentos_mes SET qtd_boas = ?, refugo = ?, motivo_refugo = ?, data_hora_fim = ?, status = 'Concluido', validacao_status = 'Aprovado' WHERE id = ?"
          ).run(qtdBoas, refugo, motivoRefugo, utcNowIso(), apontamentoId);

          appendAudit(
            db,
            req.user!.name,
            'Apontamento Finalizado (MES)',
            `OP ${ap.op_id} | Etapa ${ap.numero_etapa} | Boas: ${qtdBoas} | Refugo: ${refugo}${motivoRefugo ? ` (Motivo: ${motivoRefugo})` : ''} | Operador: ${opNome}`
          );

          const notifications = [
            {
              mensagem: `Apontamento concluído: ${qtdBoas} peças boas e ${refugo} refugo(s) apontados na OP ${ap.op_id}!`,
              tipo: 'success',
            },
          ];
          if (baixas.length > 0) {
            const resumo = baixas.map((b) => `${b.qtd} ${b.unidade} de ${b.nome}`).join(', ');
            notifications.push({
              mensagem: `Baixa Automática de Estoque (Backflush): ${resumo} baixados do almoxarifado!`,
              tipo: 'success',
            });
          }

          return {
            codigoMaquina: ap.codigo_maquina,
            opId: ap.op_id,
            snapshot: buildFullSnapshot(db),
            notifications,
          };
        });

        publishAndonEvent('apontamento_fechado', {
          codigoMaquina: result.codigoMaquina,
          numOp: result.opId,
        });
        return res.json({
          ok: true,
          data: result.snapshot,
          notifications: result.notifications,
        });
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err && 'message' in err) {
          const e = err as { status?: number; code: string; message: string };
          return sendApiError(res, e.status || 409, e.code, e.message);
        }
        throw err;
      }
    }
  );

  // Fechamento Automático de Turno & Fila de Validação
  router.post(
    '/apontamentos/fechamento-turno',
    requireAuth(['admin', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const result = withTransactionSync(db, () => {
        const ativos = db
          .prepare("SELECT id, op_id, numero_etapa, operador_nome, codigo_maquina FROM apontamentos_mes WHERE status = 'Ativo'")
          .all() as Array<{
          id: number;
          op_id: string;
          numero_etapa: number;
          operador_nome: string;
          codigo_maquina: string;
        }>;

        const agora = utcNowIso();
        const stmtFechar = db.prepare(
          `UPDATE apontamentos_mes
           SET qtd_boas = 0, refugo = 0, data_hora_fim = ?, status = 'Concluido', fechado_automaticamente = 1, validacao_status = 'Pendente'
           WHERE id = ?`
        );
        for (const ap of ativos) {
          stmtFechar.run(agora, ap.id);
        }

        appendAudit(
          db,
          req.user!.name,
          'Fechamento de Fim de Turno',
          `${ativos.length} apontamento(s) em aberto encerrado(s) automaticamente e enviado(s) para Fila de Validação.`
        );

        return {
          qtdFechados: ativos.length,
          snapshot: buildFullSnapshot(db),
        };
      });

      publishAndonEvent('fechamento_turno', { qtdFechados: result.qtdFechados });
      return res.json({
        ok: true,
        data: result.snapshot,
        notifications: [
          {
            mensagem:
              result.qtdFechados > 0
                ? `Fim de turno aplicado: ${result.qtdFechados} apontamento(s) em aberto enviado(s) para a Fila de Validação do Supervisor.`
                : 'Nenhum apontamento em aberto encontrado para fechamento de turno.',
            tipo: result.qtdFechados > 0 ? 'warning' : 'success',
          },
        ],
      });
    }
  );

  router.post(
    '/validacao/:id/aprovar',
    requireAuth(['admin', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const apontamentoId = toNonNegInt(req.params.id, 0);
      const body = req.body || {};
      const qtdBoas = Number(body.qtdBoas ?? 0);
      const refugo = Number(body.refugo ?? 0);
      const motivoRefugo = String(body.motivoRefugo || '').trim() || null;
      const justificativaSupervisor = String(body.justificativaSupervisor || '').trim() || null;

      if (!Number.isFinite(qtdBoas) || !Number.isFinite(refugo) || qtdBoas < 0 || refugo < 0) {
        return sendApiError(
          res,
          400,
          'MES_QTD_NEGATIVA',
          'Quantidades de peças boas e refugos não podem ser negativas.'
        );
      }
      if (refugo > 0 && !motivoRefugo) {
        return sendApiError(
          res,
          422,
          'MES_REFUGO_SEM_MOTIVO',
          'Informe o motivo do refugo antes de aprovar.'
        );
      }

      const db = getDb();
      try {
        const result = withTransactionSync(db, () => {
          const ap = db
            .prepare('SELECT * FROM apontamentos_mes WHERE id = ?')
            .get(apontamentoId) as
            | {
                id: number;
                op_id: string;
                numero_etapa: number;
                status: string;
                validacao_status: string;
              }
            | undefined;
          if (!ap) {
            throw { status: 404, code: 'APONTAMENTO_NAO_ENCONTRADO', message: 'Apontamento não encontrado.' };
          }
          if (ap.status === 'Ativo') {
            throw { status: 409, code: 'APONTAMENTO_ATIVO', message: 'Encerre o apontamento antes de validar.' };
          }
          if (ap.validacao_status !== 'Pendente') {
            throw {
              status: 409,
              code: 'VALIDACAO_JA_PROCESSADA',
              message: `Este registro já possui status '${ap.validacao_status}'.`,
            };
          }

          const totalAgora = qtdBoas + refugo;
          if (totalAgora > 0) {
            const liberacao = getLiberacaoMontagemDb(ap.op_id);
            if (liberacao.ehMontagemPai && !liberacao.liberada) {
              throw {
                status: 409,
                code: 'MES_MONTAGEM_BLOQUEADA_FILHAS',
                message: `${liberacao.motivoBloqueio}`,
              };
            }
            const { maximo, origem } = getLimiteMaximoApontamentoDb(
              ap.op_id,
              Number(ap.numero_etapa),
              apontamentoId
            );
            if (totalAgora > maximo) {
              throw {
                status: 409,
                code: 'MES_TETO_EXCEDIDO',
                message: `Quantidade aprovada (${totalAgora}) excede o saldo disponível (${maximo} peças) — ${origem}.`,
              };
            }
          }

          const baixas = aplicarEfeitosApontamentoDb(
            db,
            ap.op_id,
            Number(ap.numero_etapa),
            qtdBoas,
            refugo,
            req.user!.name
          );

          db.prepare(
            `UPDATE apontamentos_mes
             SET qtd_boas = ?, refugo = ?, motivo_refugo = ?, validacao_status = 'Aprovado', validado_por = ?, validado_em = ?, justificativa_supervisor = ?
             WHERE id = ?`
          ).run(
            qtdBoas,
            refugo,
            motivoRefugo,
            req.user!.name,
            utcNowIso(),
            justificativaSupervisor,
            apontamentoId
          );

          appendAudit(
            db,
            req.user!.name,
            'Apontamento Validado (Supervisor)',
            `Apontamento #${apontamentoId} (OP ${ap.op_id} Et.${ap.numero_etapa}) APROVADO: ${qtdBoas} boas, ${refugo} refugo(s).${justificativaSupervisor ? ` Obs: ${justificativaSupervisor}` : ''}`
          );

          const notifications = [
            {
              mensagem: `Apontamento #${apontamentoId} (OP ${ap.op_id}) aprovado com ${qtdBoas} boas e ${refugo} refugo(s)!`,
              tipo: 'success',
            },
          ];
          if (baixas.length > 0) {
            const resumo = baixas.map((b) => `${b.qtd} ${b.unidade} de ${b.nome}`).join(', ');
            notifications.push({
              mensagem: `Backflush aplicado na aprovação: ${resumo}.`,
              tipo: 'success',
            });
          }

          return { snapshot: buildFullSnapshot(db), notifications };
        });

        publishAndonEvent('validacao_aprovada', { id: apontamentoId });
        return res.json({ ok: true, data: result.snapshot, notifications: result.notifications });
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err && 'message' in err) {
          const e = err as { status?: number; code: string; message: string };
          return sendApiError(res, e.status || 409, e.code, e.message);
        }
        throw err;
      }
    }
  );

  router.post(
    '/validacao/:id/rejeitar',
    requireAuth(['admin', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const apontamentoId = toNonNegInt(req.params.id, 0);
      const justificativaSupervisor = String(req.body?.justificativaSupervisor || '').trim();
      if (!justificativaSupervisor) {
        return sendApiError(
          res,
          422,
          'JUSTIFICATIVA_OBRIGATORIA',
          'Informe a justificativa do supervisor para rejeitar o apontamento.'
        );
      }

      const db = getDb();
      try {
        const snapshot = withTransactionSync(db, () => {
          const ap = db
            .prepare('SELECT * FROM apontamentos_mes WHERE id = ?')
            .get(apontamentoId) as
            | {
                id: number;
                op_id: string;
                numero_etapa: number;
                status: string;
                validacao_status: string;
              }
            | undefined;
          if (!ap) {
            throw { status: 404, code: 'APONTAMENTO_NAO_ENCONTRADO', message: 'Apontamento não encontrado.' };
          }
          if (ap.status === 'Ativo') {
            throw { status: 409, code: 'APONTAMENTO_ATIVO', message: 'Encerre o apontamento antes de validar.' };
          }
          if (ap.validacao_status !== 'Pendente') {
            throw {
              status: 409,
              code: 'VALIDACAO_JA_PROCESSADA',
              message: `Este registro já possui status '${ap.validacao_status}'.`,
            };
          }

          db.prepare(
            `UPDATE apontamentos_mes
             SET qtd_boas = 0, refugo = 0, validacao_status = 'Rejeitado', validado_por = ?, validado_em = ?, justificativa_supervisor = ?
             WHERE id = ?`
          ).run(req.user!.name, utcNowIso(), justificativaSupervisor, apontamentoId);

          const procRow = db
            .prepare(
              "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0) + COALESCE(refugo, 0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'"
            )
            .get(ap.op_id, ap.numero_etapa) as { total: number };
          const ativoRow = db
            .prepare(
              "SELECT 1 FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Ativo' LIMIT 1"
            )
            .get(ap.op_id, ap.numero_etapa);
          if (Number(procRow.total || 0) === 0 && !ativoRow) {
            db.prepare(
              "UPDATE op_etapas SET status_execucao = 'Pendente' WHERE op_id = ? AND numero_etapa = ? AND status_execucao != 'Concluída'"
            ).run(ap.op_id, ap.numero_etapa);
          }

          appendAudit(
            db,
            req.user!.name,
            'Apontamento Rejeitado (Supervisor)',
            `Apontamento #${apontamentoId} (OP ${ap.op_id} Et.${ap.numero_etapa}) REJEITADO. Justificativa: ${justificativaSupervisor}`
          );

          return buildFullSnapshot(db);
        });

        publishAndonEvent('validacao_rejeitada', { id: apontamentoId });
        return res.json({
          ok: true,
          data: snapshot,
          notifications: [
            {
              mensagem: `Apontamento #${apontamentoId} rejeitado e registrado na auditoria.`,
              tipo: 'warning',
            },
          ],
        });
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err && 'message' in err) {
          const e = err as { status?: number; code: string; message: string };
          return sendApiError(res, e.status || 409, e.code, e.message);
        }
        throw err;
      }
    }
  );

  router.post(
    '/paradas',
    requireAuth(['admin', 'engenheiro', 'producao', 'operador']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const codigoMaquina = String(body.codigoMaquina || '').trim();
      const motivo = String(body.motivo || 'Outro').trim();
      const observacoes = body.observacoes ? String(body.observacoes).trim() : null;
      const opMat = String(body.operadorMatricula || req.user?.matricula || '1024').trim();
      const opNome = String(body.operadorNome || req.user?.name || 'Operador').trim();

      if (!codigoMaquina) {
        return sendApiError(res, 400, 'MAQUINA_OBRIGATORIA', 'Informe o código da máquina.');
      }

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare(
          `INSERT INTO paradas_maquina
           (codigo_maquina, operador_matricula, operador_nome, motivo, status, data_hora_inicio, observacoes)
           VALUES (?, ?, ?, ?, 'Ativa', ?, ?)`
        ).run(codigoMaquina, opMat, opNome, motivo, utcNowIso(), observacoes);

        db.prepare(
          "UPDATE centros_trabalho SET status = 'parado', status_operacional = 'Parada' WHERE codigo = ?"
        ).run(codigoMaquina);

        appendAudit(
          db,
          req.user!.name,
          'Parada de Máquina Registrada',
          `Máquina: ${codigoMaquina} | Motivo: ${motivo} | Operador: ${opNome}`
        );
        return buildFullSnapshot(db);
      });

      publishAndonEvent('parada_registrada', { codigoMaquina, motivo });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: `Parada acionada em ${codigoMaquina}: ${motivo}`, tipo: 'error' }],
      });
    }
  );

  router.post(
    '/paradas/:id/retomar',
    requireAuth(['admin', 'engenheiro', 'producao', 'operador']),
    (req: AuthenticatedRequest, res) => {
      const idParada = toNonNegInt(req.params.id, 0);
      const opNome = String(req.body?.operadorNome || req.user!.name).trim();
      const comentarioRetomada = String(req.body?.comentarioRetomada || '').trim() || null;
      const db = getDb();

      const parada = db
        .prepare('SELECT id, codigo_maquina, data_hora_inicio, status FROM paradas_maquina WHERE id = ?')
        .get(idParada) as
        | { id: number; codigo_maquina: string; data_hora_inicio: string; status: string }
        | undefined;
      if (!parada) {
        return sendApiError(res, 404, 'PARADA_NAO_ENCONTRADA', 'Registro de parada não encontrado.');
      }

      const paramRow = db
        .prepare("SELECT valor FROM parametros_sistema WHERE chave = 'comentario_parada_min'")
        .get() as { valor: string } | undefined;
      const minMinutos = Math.max(1, Number(paramRow?.valor || 15));
      const inicioMs = Date.parse(parada.data_hora_inicio);
      const elapsedMin = Number.isNaN(inicioMs)
        ? 0
        : Math.max(0, Math.floor((Date.now() - inicioMs) / 60000));

      if (elapsedMin >= minMinutos && !comentarioRetomada) {
        return sendApiError(
          res,
          422,
          'PARADA_COMENTARIO_OBRIGATORIO',
          `Esta parada durou ${elapsedMin} min (limite configurado: ${minMinutos} min). Informe um comentário técnico antes de retomar.`
        );
      }

      const snapshot = withTransactionSync(db, () => {
        db.prepare(
          "UPDATE paradas_maquina SET status = 'Encerrada', data_hora_fim = ?, comentario_retomada = ? WHERE id = ?"
        ).run(utcNowIso(), comentarioRetomada, idParada);
        db.prepare(
          "UPDATE centros_trabalho SET status = 'ativo', status_operacional = 'Ativa' WHERE codigo = ?"
        ).run(parada.codigo_maquina);
        appendAudit(
          db,
          req.user!.name,
          'Parada Encerrada / Retomada',
          `Máquina: ${parada.codigo_maquina} restabelecida por ${opNome}${comentarioRetomada ? ` | Comentário: ${comentarioRetomada}` : ''}`
        );
        return buildFullSnapshot(db);
      });

      publishAndonEvent('parada_retomada', { codigoMaquina: parada.codigo_maquina });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          {
            mensagem: `Produção retomada com sucesso na máquina ${parada.codigo_maquina}!`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  router.patch(
    '/centros/:id/status',
    requireAuth(['admin', 'engenheiro', 'producao', 'operador']),
    (req: AuthenticatedRequest, res) => {
      const idCentro = toNonNegInt(req.params.id, 0);
      const novoStatus = String(req.body?.novoStatus || '') as 'Ativa' | 'Parada' | 'Manutenção';
      if (!['Ativa', 'Parada', 'Manutenção'].includes(novoStatus)) {
        return sendApiError(res, 400, 'STATUS_INVALIDO', 'Status operacional inválido.');
      }
      const statusLegado =
        novoStatus === 'Ativa' ? 'ativo' : novoStatus === 'Parada' ? 'parado' : 'manutencao';

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare(
          'UPDATE centros_trabalho SET status = ?, status_operacional = ? WHERE id = ?'
        ).run(statusLegado, novoStatus, idCentro);
        appendAudit(
          db,
          req.user!.name,
          'Status de Máquina Alterado',
          `Centro #${idCentro} -> ${novoStatus}`
        );
        return buildFullSnapshot(db);
      });

      publishAndonEvent('centro_status_alterado', { idCentro, novoStatus });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: `Status da máquina atualizado para ${novoStatus}`, tipo: 'success' }],
      });
    }
  );

  // ==================== PCP (OP & OS) ====================
  const calcularReservasDiretasDb = (
    produtoId: number | null,
    produtoNome: string,
    quantidade: number
  ) => {
    const db = getDb();
    const bomRow =
      (produtoId
        ? (db.prepare('SELECT id FROM boms WHERE produto_id = ? LIMIT 1').get(produtoId) as
            | { id: number }
            | undefined)
        : undefined) ||
      (db.prepare('SELECT id FROM boms WHERE LOWER(nome) = LOWER(?) LIMIT 1').get(produtoNome) as
        | { id: number }
        | undefined);

    if (!bomRow) {
      return {
        reservas: [] as Array<Record<string, unknown>>,
        statusEstoque: 'Liberado',
        subItens: [] as Array<{
          componente_produto_id: number;
          componente_produto_nome: string | null;
          material_nome: string;
          qtd_pecas_por_produto: number | null;
          quantidade_por_unidade: number;
        }>,
      };
    }

    const itens = db
      .prepare('SELECT * FROM bom_itens WHERE bom_id = ? ORDER BY id')
      .all(bomRow.id) as Array<{
      material_id: number | null;
      material_nome: string;
      componente_produto_id: number | null;
      componente_produto_nome: string | null;
      tipo_consumo: string;
      nome_peca: string | null;
      medida_mm: number | null;
      perda_corte_mm: number | null;
      qtd_pecas_por_produto: number | null;
      quantidade_por_unidade: number;
      unidade: string;
    }>;

    const subItens = itens
      .filter((it) => Boolean(it.componente_produto_id))
      .map((it) => ({
        componente_produto_id: Number(it.componente_produto_id),
        componente_produto_nome: it.componente_produto_nome,
        material_nome: it.material_nome,
        qtd_pecas_por_produto: it.qtd_pecas_por_produto,
        quantidade_por_unidade: Number(it.quantidade_por_unidade || 1),
      }));

    const diretos = itens.filter((it) => !it.componente_produto_id);
    const reservas: Array<Record<string, unknown>> = [];

    for (const it of diretos) {
      const qtdNec = round3(Number(it.quantidade_por_unidade) * quantidade);
      const mat =
        (it.material_id
          ? (db
              .prepare('SELECT id, quantidade, reservado, unidade FROM materiais_estoque WHERE id = ?')
              .get(it.material_id) as
              | { id: number; quantidade: number; reservado: number; unidade: string }
              | undefined)
          : undefined) ||
        (db
          .prepare(
            'SELECT id, quantidade, reservado, unidade FROM materiais_estoque WHERE LOWER(nome) = LOWER(?) LIMIT 1'
          )
          .get(it.material_nome) as
          | { id: number; quantidade: number; reservado: number; unidade: string }
          | undefined);

      const disp = mat
        ? round3(Math.max(0, Number(mat.quantidade) - Number(mat.reservado || 0)))
        : 0;
      const atendido = disp >= qtdNec;
      const qtdRes = round3(Math.min(qtdNec, disp));
      const faltante = atendido ? 0 : round3(qtdNec - disp);
      const detalhe =
        it.tipo_consumo === 'linear_metros' && it.medida_mm
          ? `${it.nome_peca ? `${it.nome_peca}: ` : ''}${it.qtd_pecas_por_produto || 1}x ${it.medida_mm}mm (+${it.perda_corte_mm || 0}mm corte)`
          : `${it.quantidade_por_unidade} ${it.unidade || 'un'}/un`;

      reservas.push({
        materialId: Number(it.material_id || mat?.id || 0),
        materialNome: it.material_nome,
        quantidadeNecessaria: qtdNec,
        quantidadeReservada: qtdRes,
        unidade: it.unidade || mat?.unidade || 'un',
        atendido,
        faltante,
        detalheCalculo: detalhe,
      });
    }

    const statusEstoque =
      reservas.length === 0 || reservas.every((r) => Boolean(r.atendido))
        ? 'Liberado'
        : 'Pendente de Matéria-Prima';

    return { reservas, statusEstoque, subItens };
  };

  router.post(
    '/ordens',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const opId = body.id ? String(body.id).trim() : null;
      const produto = String(body.produto || '').trim();
      const produtoId = body.produtoId ? Number(body.produtoId) : null;
      const serie = String(body.serie || 'Série Padrão').trim();
      const quantidade = Math.max(1, toNonNegInt(body.quantidade, 1));
      const dataInicio = String(body.dataInicio || todayDateStr()).trim();
      const previsaoEntrega = body.previsaoEntrega ? String(body.previsaoEntrega).trim() : null;
      const status = String(body.status || 'planejado').trim();
      const operador = String(body.operador || 'Carlos Silva').trim();
      const prioridade = String(body.prioridade || 'media').trim();
      const observacoes = body.observacoes ? String(body.observacoes).trim() : null;
      const reservas = Array.isArray(body.reservasMaterial) ? body.reservasMaterial : [];
      const statusEstoque = String(body.statusEstoque || 'Liberado').trim();
      const modoLiberacaoMontagem =
        body.modoLiberacaoMontagem === 'estrito_100' ? 'estrito_100' : 'jogo_completo';

      if (!produto) {
        return sendApiError(res, 400, 'PRODUTO_OBRIGATORIO', 'Informe o produto da OP.');
      }

      const db = getDb();
      if (opId) {
        const ant = db
          .prepare('SELECT * FROM ordens_producao WHERE id = ?')
          .get(opId) as { id: string; status: string; progresso: number; modo_liberacao_montagem?: string } | undefined;
        if (!ant) {
          return sendApiError(res, 404, 'OP_NAO_ENCONTRADA', `OP ${opId} não encontrada.`);
        }

        const out = withTransactionSync(db, () => {
          if (reservas.length > 0) {
            const antResMap = new Map<number, number>();
            const antResRows = db
              .prepare(
                'SELECT material_id, quantidade_reservada FROM op_reservas_material WHERE op_id = ?'
              )
              .all(opId) as Array<{ material_id: number; quantidade_reservada: number }>;
            antResRows.forEach((r) => antResMap.set(Number(r.material_id), Number(r.quantidade_reservada)));

            for (const r of reservas) {
              const mId = Number(r.materialId);
              const qtdRes = Math.max(0, round3(toNum(r.quantidadeReservada, 0)));
              const delta = round3(qtdRes - (antResMap.get(mId) || 0));
              if (delta !== 0) {
                db.prepare(
                  'UPDATE materiais_estoque SET reservado = MAX(0, ROUND(reservado + ?, 3)) WHERE id = ?'
                ).run(delta, mId);
              }
            }
            db.prepare('DELETE FROM op_reservas_material WHERE op_id = ?').run(opId);
            const insRes = db.prepare(
              `INSERT INTO op_reservas_material
               (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            );
            for (const r of reservas) {
              insRes.run(
                opId,
                Number(r.materialId),
                String(r.materialNome),
                round3(toNum(r.quantidadeNecessaria, 0)),
                Math.max(0, round3(toNum(r.quantidadeReservada, 0))),
                String(r.unidade || 'un'),
                r.atendido ? 1 : 0,
                Math.max(0, round3(toNum(r.faltante, 0))),
                r.detalheCalculo ? String(r.detalheCalculo) : null
              );
            }
          }

          const etapas = db
            .prepare('SELECT id, numero_etapa, descricao_etapa FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa')
            .all(opId) as Array<{ id: number; numero_etapa: number; descricao_etapa: string }>;

          let temSaldo = false;
          let refugoAnterior = 0;
          for (const et of etapas) {
            const procRow = db
              .prepare(
                "SELECT COALESCE(SUM(COALESCE(qtd_boas,0)+COALESCE(refugo,0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'"
              )
              .get(opId, et.numero_etapa) as { total: number };
            const proc = Number(procRow.total || 0);
            const novoSaldo = Math.max(0, quantidade - refugoAnterior - proc);
            const refRow = db
              .prepare(
                "SELECT COALESCE(SUM(COALESCE(refugo,0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'"
              )
              .get(opId, et.numero_etapa) as { total: number };
            refugoAnterior += Number(refRow.total || 0);
            if (novoSaldo > 0) temSaldo = true;
            const ativoRow = db
              .prepare(
                "SELECT 1 FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Ativo' LIMIT 1"
              )
              .get(opId, et.numero_etapa);
            const stExec =
              novoSaldo === 0 ? 'Concluída' : ativoRow || proc > 0 ? 'Em Execução' : 'Pendente';
            db.prepare(
              'UPDATE op_etapas SET saldo_residual = ?, status_execucao = ? WHERE id = ?'
            ).run(novoSaldo, stExec, et.id);
          }

          let novoProg = Number(ant.progresso);
          let novoStatus = status;
          let houveReabertura = false;
          if (etapas.length > 0) {
            const etFinal = etapas[etapas.length - 1];
            const boasFinRow = db
              .prepare(
                "SELECT COALESCE(SUM(COALESCE(qtd_boas,0)),0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND validacao_status != 'Rejeitado'"
              )
              .get(opId, etFinal.numero_etapa) as { total: number };
            const boasFin = Number(boasFinRow.total || 0);
            novoProg = Math.min(100, Math.max(0, Math.round((boasFin / quantidade) * 100)));
            if (temSaldo) {
              if (ant.status === 'concluido' || status === 'concluido') {
                novoStatus = boasFin > 0 ? 'producao' : 'planejado';
                houveReabertura = true;
              }
            } else {
              novoStatus = 'concluido';
              novoProg = 100;
            }
          }

          db.prepare(
            `UPDATE ordens_producao
             SET produto=?, produto_id=?, serie=?, quantidade=?, data_inicio=?, previsao_entrega=?, status=?, progresso=?, operador=?, prioridade=?, observacoes=?, status_estoque=?, modo_liberacao_montagem=?
             WHERE id=?`
          ).run(
            produto,
            produtoId,
            serie,
            quantidade,
            dataInicio,
            previsaoEntrega,
            novoStatus,
            novoProg,
            operador,
            prioridade,
            observacoes,
            statusEstoque,
            modoLiberacaoMontagem,
            opId
          );

          appendAudit(
            db,
            req.user!.name,
            houveReabertura ? 'OP Reaberta por Alteração de Lote (PCP)' : 'OP Atualizada',
            `${opId} - ${produto} (${quantidade} un)`
          );

          return {
            houveReabertura,
            progressoFinal: novoProg,
            snapshot: buildFullSnapshot(db),
          };
        });

        publishAndonEvent('ordem_atualizada', { opId });
        return res.json({
          ok: true,
          data: out.snapshot,
          notifications: [
            {
              mensagem: out.houveReabertura
                ? `Lote da OP ${opId} alterado para ${quantidade} un. Status reaberto para PRODUÇÃO e progresso recalculado para ${out.progressoFinal}%!`
                : `Ordem de Produção ${opId} atualizada com sucesso!`,
              tipo: out.houveReabertura ? 'warning' : 'success',
            },
          ],
        });
      }

      // Criar nova OP (com Explosão Multinível para OPs Filhas quando aplicável)
      const created = withTransactionSync(db, () => {
        const idsRows = db
          .prepare('SELECT id FROM ordens_producao')
          .all() as Array<{ id: string }>;
        const idOpPaiNova = proximoIdOpPai(idsRows.map((r) => String(r.id)));
        let contadorFilhas = 0;
        const nextOpId = (ehFilha = false) => ({
          id: ehFilha ? idOpFilha(idOpPaiNova, ++contadorFilhas) : idOpPaiNova,
          des: null as string | null,
        });

        const prodRow = produtoId
          ? (db
              .prepare('SELECT id, numero_desenho, revisao_desenho FROM produtos WHERE id = ?')
              .get(produtoId) as
              | { id: number; numero_desenho: string | null; revisao_desenho: string | null }
              | undefined)
          : undefined;

        const {
          reservas: reservasAutoPai,
          statusEstoque: statusEstoqueAutoPai,
          subItens,
        } = calcularReservasDiretasDb(produtoId, produto, quantidade);

        const reservasPai = reservas.length > 0 ? reservas : reservasAutoPai;
        const statusEstoquePai = reservas.length > 0 ? statusEstoque : statusEstoqueAutoPai;
        const tipoOpPai = subItens.length > 0 ? 'pai_montagem' : 'padrao';

        const paiIdent = nextOpId();
        const novoId = paiIdent.id;

        db.prepare(
          `INSERT INTO ordens_producao
           (id, produto, produto_id, numero_desenho, revisao_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, status_estoque, op_pai_id, tipo_op, modo_liberacao_montagem)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
        ).run(
          novoId,
          produto,
          produtoId,
          prodRow?.numero_desenho || paiIdent.des,
          prodRow?.numero_desenho ? prodRow.revisao_desenho || REVISAO_INICIAL : null,
          serie,
          quantidade,
          dataInicio,
          previsaoEntrega,
          status,
          status === 'concluido' ? 100 : 0,
          operador,
          prioridade,
          observacoes,
          statusEstoquePai,
          tipoOpPai,
          modoLiberacaoMontagem
        );

        const etapaInicial = registrarEtapasParaOp(novoId, produtoId, produto, quantidade);
        db.prepare('UPDATE ordens_producao SET etapa_atual = ? WHERE id = ?').run(
          etapaInicial,
          novoId
        );

        const insRes = db.prepare(
          `INSERT INTO op_reservas_material
           (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const r of reservasPai) {
          const qtdRes = Math.max(0, round3(toNum(r.quantidadeReservada, 0)));
          const mId = Number(r.materialId);
          if (qtdRes > 0) {
            db.prepare(
              'UPDATE materiais_estoque SET reservado = ROUND(reservado + ?, 3) WHERE id = ?'
            ).run(qtdRes, mId);
          }
          insRes.run(
            novoId,
            mId,
            String(r.materialNome),
            round3(toNum(r.quantidadeNecessaria, 0)),
            qtdRes,
            String(r.unidade || 'un'),
            r.atendido ? 1 : 0,
            Math.max(0, round3(toNum(r.faltante, 0))),
            r.detalheCalculo ? String(r.detalheCalculo) : null
          );
        }

        const filhasCriadas: string[] = [];
        let algumaPendente = statusEstoquePai !== 'Liberado';

        for (const sub of subItens) {
          const compProd = db
            .prepare('SELECT id, nome, codigo, numero_desenho, revisao_desenho FROM produtos WHERE id = ?')
            .get(sub.componente_produto_id) as
            | { id: number; nome: string; codigo: string; numero_desenho: string | null; revisao_desenho: string | null }
            | undefined;
          const compNome = compProd?.nome || sub.componente_produto_nome || sub.material_nome;
          const fator = Math.max(0.001, Number(sub.qtd_pecas_por_produto || sub.quantidade_por_unidade || 1));
          const qtdFilha = Math.max(1, Math.round(quantidade * fator));

          const { reservas: reservasFilha, statusEstoque: statusEstoqueFilha } =
            calcularReservasDiretasDb(sub.componente_produto_id, compNome, qtdFilha);
          if (statusEstoqueFilha !== 'Liberado') algumaPendente = true;

          const filhaIdent = nextOpId(true);
          filhasCriadas.push(filhaIdent.id);

          db.prepare(
            `INSERT INTO ordens_producao
             (id, produto, produto_id, numero_desenho, revisao_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, status_estoque, op_pai_id, tipo_op, modo_liberacao_montagem)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, 'filha_componente', ?)`
          ).run(
            filhaIdent.id,
            compNome,
            sub.componente_produto_id,
            compProd?.numero_desenho || filhaIdent.des,
            compProd?.numero_desenho ? compProd.revisao_desenho || REVISAO_INICIAL : null,
            compProd?.codigo || serie,
            qtdFilha,
            dataInicio,
            previsaoEntrega,
            'planejado',
            operador,
            prioridade,
            `OP Filha gerada automaticamente pela ${novoId} (${produto}).`,
            statusEstoqueFilha,
            novoId,
            modoLiberacaoMontagem
          );

          const etFilhaInicial = registrarEtapasParaOp(
            filhaIdent.id,
            sub.componente_produto_id,
            compNome,
            qtdFilha
          );
          db.prepare('UPDATE ordens_producao SET etapa_atual = ? WHERE id = ?').run(
            etFilhaInicial,
            filhaIdent.id
          );

          for (const rf of reservasFilha) {
            const qtdResF = Math.max(0, round3(toNum(rf.quantidadeReservada, 0)));
            const mIdF = Number(rf.materialId);
            if (qtdResF > 0) {
              db.prepare(
                'UPDATE materiais_estoque SET reservado = ROUND(reservado + ?, 3) WHERE id = ?'
              ).run(qtdResF, mIdF);
            }
            insRes.run(
              filhaIdent.id,
              mIdF,
              String(rf.materialNome),
              round3(toNum(rf.quantidadeNecessaria, 0)),
              qtdResF,
              String(rf.unidade || 'un'),
              rf.atendido ? 1 : 0,
              Math.max(0, round3(toNum(rf.faltante, 0))),
              rf.detalheCalculo ? String(rf.detalheCalculo) : null
            );
          }
        }

        appendAudit(
          db,
          req.user!.name,
          filhasCriadas.length > 0
            ? 'OP Pai + OPs Filhas Criadas (BOM Multinível)'
            : 'Nova OP Criada & Matéria-Prima Reservada',
          `${novoId} - ${produto} (${quantidade} un)${filhasCriadas.length > 0 ? ` | Filhas: ${filhasCriadas.join(', ')}` : ''} | Status Estoque: ${algumaPendente ? 'Pendente de Matéria-Prima' : 'Liberado'}`
        );

        return {
          novoId,
          filhasCriadas,
          algumaPendente,
          snapshot: buildFullSnapshot(db),
        };
      });

      publishAndonEvent('ordem_criada', { opId: created.novoId, filhas: created.filhasCriadas });
      return res.status(201).json({
        ok: true,
        data: created.snapshot,
        notifications: [
          {
            mensagem:
              created.filhasCriadas.length > 0
                ? `OP Pai ${created.novoId} e ${created.filhasCriadas.length} OPs filhas (${created.filhasCriadas.join(', ')}) criadas! ${!created.algumaPendente ? 'Materiais reservados.' : 'Atenção: há pendência de matéria-prima em componente.'}`
                : `Nova OP ${created.novoId} criada! ${!created.algumaPendente ? 'Insumos 100% reservados no estoque.' : 'Alerta: Pendente de matéria-prima no almoxarifado.'}`,
            tipo: !created.algumaPendente ? 'success' : 'warning',
          },
        ],
      });
    }
  );

  router.post(
    '/ordens/:id/avancar',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id || '').trim();
      const db = getDb();
      const alvo = db
        .prepare('SELECT id, produto, progresso, status FROM ordens_producao WHERE id = ?')
        .get(id) as { id: string; produto: string; progresso: number; status: string } | undefined;
      if (!alvo) {
        return sendApiError(res, 404, 'OP_NAO_ENCONTRADA', 'Ordem não encontrada.');
      }
      if (alvo.status === 'concluido') {
        return res.json({ ok: true, data: buildFullSnapshot(db), notifications: [] });
      }

      const novoProg = Math.min(100, Number(alvo.progresso) + 15);
      let novoStatus = alvo.status;
      if (novoProg >= 100) novoStatus = 'concluido';
      else if (novoProg >= 75 && alvo.status !== 'teste') novoStatus = 'teste';
      else if (novoProg >= 20 && alvo.status === 'planejado') novoStatus = 'producao';

      const snapshot = withTransactionSync(db, () => {
        db.prepare('UPDATE ordens_producao SET progresso = ?, status = ? WHERE id = ?').run(
          novoProg,
          novoStatus,
          id
        );
        appendAudit(db, req.user!.name, 'Etapa Avançada', `${id} - ${alvo.produto} (${novoProg}%)`);
        return buildFullSnapshot(db);
      });

      publishAndonEvent('ordem_atualizada', { opId: id });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          { mensagem: `Ordem ${id} avançou para ${novoProg}% (${rotuloStatusOrdem(novoStatus)})`, tipo: 'success' },
        ],
      });
    }
  );

  router.post(
    '/ordens/:id/finalizar',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id || '').trim();
      const db = getDb();
      const alvo = db
        .prepare('SELECT id, produto FROM ordens_producao WHERE id = ?')
        .get(id) as { id: string; produto: string } | undefined;
      if (!alvo) {
        return sendApiError(res, 404, 'OP_NAO_ENCONTRADA', 'Ordem não encontrada.');
      }

      const snapshot = withTransactionSync(db, () => {
        db.prepare(
          "UPDATE op_etapas SET saldo_residual = 0, status_execucao = 'Concluída' WHERE op_id = ?"
        ).run(id);
        db.prepare(
          "UPDATE ordens_producao SET progresso = 100, status = 'concluido', etapa_atual = 'Concluída e Liberada' WHERE id = ?"
        ).run(id);
        appendAudit(db, req.user!.name, 'OP Finalizada', `${id} - ${alvo.produto}`);
        return buildFullSnapshot(db);
      });

      publishAndonEvent('ordem_atualizada', { opId: id });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: `Ordem ${id} concluída com sucesso!`, tipo: 'success' }],
      });
    }
  );

  router.patch(
    '/ordens/:id/status',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id || '').trim();
      const novoStatus = String(req.body?.novoStatus || '').trim();
      if (!['planejado', 'producao', 'teste', 'concluido', 'pendente'].includes(novoStatus)) {
        return sendApiError(res, 400, 'STATUS_INVALIDO', 'Status de OP inválido.');
      }
      const db = getDb();
      const alvo = db
        .prepare('SELECT id, progresso FROM ordens_producao WHERE id = ?')
        .get(id) as { id: string; progresso: number } | undefined;
      if (!alvo) {
        return sendApiError(res, 404, 'OP_NAO_ENCONTRADA', 'Ordem não encontrada.');
      }

      const prog = novoStatus === 'concluido' ? 100 : Number(alvo.progresso);
      const snapshot = withTransactionSync(db, () => {
        db.prepare('UPDATE ordens_producao SET status = ?, progresso = ? WHERE id = ?').run(
          novoStatus,
          prog,
          id
        );
        appendAudit(db, req.user!.name, 'Status OP Alterado', `${id} -> ${novoStatus}`);
        return buildFullSnapshot(db);
      });

      publishAndonEvent('ordem_atualizada', { opId: id });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          {
            mensagem: `Ordem ${id} movida para ${novoStatus.toUpperCase()}`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  router.delete(
    '/ordens/:id',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const opId = String(req.params.id || '').trim();
      const db = getDb();
      const op = db
        .prepare('SELECT id, produto FROM ordens_producao WHERE id = ?')
        .get(opId) as { id: string; produto: string } | undefined;
      if (!op) {
        return sendApiError(res, 404, 'OP_NAO_ENCONTRADA', 'Ordem não encontrada.');
      }

      const snapshot = withTransactionSync(db, () => {
        const filhasRows = db
          .prepare('SELECT id FROM ordens_producao WHERE op_pai_id = ?')
          .all(opId) as Array<{ id: string }>;
        const targetIds = [...filhasRows.map((f) => f.id), opId];

        const stmtRes = db.prepare(
          'SELECT material_id, quantidade_reservada FROM op_reservas_material WHERE op_id = ?'
        );
        const stmtUpdMat = db.prepare(
          'UPDATE materiais_estoque SET reservado = MAX(0, ROUND(reservado - ?, 3)) WHERE id = ?'
        );
        const stmtDelOp = db.prepare('DELETE FROM ordens_producao WHERE id = ?');

        for (const tid of targetIds) {
          const resRows = stmtRes.all(tid) as Array<{
            material_id: number;
            quantidade_reservada: number;
          }>;
          for (const r of resRows) {
            if (Number(r.quantidade_reservada) > 0) {
              stmtUpdMat.run(Number(r.quantidade_reservada), r.material_id);
            }
          }
          stmtDelOp.run(tid);
        }

        appendAudit(
          db,
          req.user!.name,
          'OP Excluída',
          `${opId} - ${op.produto}${filhasRows.length > 0 ? ` (+ ${filhasRows.length} OPs filhas)` : ''}`
        );
        return buildFullSnapshot(db);
      });

      publishAndonEvent('ordem_excluida', { opId });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          { mensagem: `Ordem ${opId} excluída e reservas liberadas!`, tipo: 'warning' },
        ],
      });
    }
  );

  // Ordens de Serviço (OS)
  router.post(
    '/ordens-servico',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const osId = body.id ? String(body.id).trim() : null;
      const cliente = String(body.cliente || '').trim();
      const produto = String(body.produto || '').trim();
      const produtoId = body.produtoId ? Number(body.produtoId) : null;
      const quantidade = Math.max(1, toNonNegInt(body.quantidade, 1));
      const valor = Math.max(0, toNum(body.valor, 0));
      const status = String(body.status || 'planejado').trim();
      const observacoes = body.observacoes ? String(body.observacoes).trim() : null;

      if (!cliente || !produto) {
        return sendApiError(res, 400, 'OS_INVALIDA', 'Informe cliente e produto.');
      }

      const db = getDb();
      if (osId) {
        const snapshot = withTransactionSync(db, () => {
          db.prepare(
            'UPDATE ordens_servico SET cliente=?, produto=?, produto_id=?, quantidade=?, valor=?, status=?, observacoes=? WHERE id=?'
          ).run(cliente, produto, produtoId, quantidade, valor, status, observacoes, osId);
          appendAudit(db, req.user!.name, 'OS Atualizada', `${osId} - ${cliente}`);
          return buildFullSnapshot(db);
        });
        return res.json({
          ok: true,
          data: snapshot,
          notifications: [
            { mensagem: `Ordem de Serviço ${osId} atualizada!`, tipo: 'success' },
          ],
        });
      }

      const created = withTransactionSync(db, () => {
        const rows = db.prepare('SELECT id FROM ordens_servico').all() as Array<{ id: string }>;
        const maxNum = rows.reduce(
          (acc, r) => Math.max(acc, parseInt(String(r.id).replace(/\D/g, ''), 10) || 0),
          0
        );
        const novoId = `OS-${String(maxNum + 1).padStart(3, '0')}`;
        db.prepare(
          'INSERT INTO ordens_servico (id, cliente, produto, produto_id, quantidade, data, valor, status, observacoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(novoId, cliente, produto, produtoId, quantidade, todayDateStr(), valor, status, observacoes);
        appendAudit(db, req.user!.name, 'Nova OS Criada', `${novoId} - ${cliente} (${produto})`);
        return { novoId, snapshot: buildFullSnapshot(db) };
      });

      return res.status(201).json({
        ok: true,
        data: created.snapshot,
        notifications: [
          { mensagem: `Nova OS ${created.novoId} gerada para ${cliente}!`, tipo: 'success' },
        ],
      });
    }
  );

  router.delete(
    '/ordens-servico/:id',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id || '').trim();
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM ordens_servico WHERE id = ?').run(id);
        appendAudit(db, req.user!.name, 'OS Excluída', id);
        return buildFullSnapshot(db);
      });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: `OS ${id} excluída!`, tipo: 'warning' }],
      });
    }
  );

  // ==================== ENGENHARIA (PRODUTOS, ROTEIROS, BOMS, CENTROS) ====================
  router.post(
    '/produtos',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const id = body.id ? Number(body.id) : null;
      const nome = String(body.nome || '').trim();
      const codigo = String(body.codigo || '').trim();
      const categoria = String(body.categoria || '').trim();
      const tipoItem = ['materia_prima', 'insumo', 'semiacabado', 'acabado'].includes(
        String(body.tipoItem || 'acabado')
      )
        ? String(body.tipoItem || 'acabado')
        : 'acabado';
      const spec = String(body.spec || '').trim();
      const numeroDesenho = String(body.numeroDesenho || '').trim() || null;
      const revisaoDesenho = normalizarRevisao(body.revisaoDesenho) || REVISAO_INICIAL;

      if (!nome || !codigo) {
        return sendApiError(res, 400, 'PRODUTO_INVALIDO', 'Nome e código são obrigatórios.');
      }
      if (numeroDesenho && !ehNumeroDesenhoValido(numeroDesenho)) {
        return sendApiError(
          res,
          400,
          'DESENHO_INVALIDO',
          'Nº do desenho deve seguir o formato família.tipo.desenho, ex.: 001.002.001.'
        );
      }
      if (!ehRevisaoValida(revisaoDesenho)) {
        return sendApiError(res, 400, 'REVISAO_INVALIDA', 'Revisão do desenho deve ser uma ou duas letras, ex.: A, B, AA.');
      }

      const db = getDb();
      if (id) {
        const snapshot = withTransactionSync(db, () => {
          db.prepare(
            'UPDATE produtos SET nome = ?, codigo = ?, numero_desenho = ?, revisao_desenho = ?, categoria = ?, tipo_item = ?, spec = ? WHERE id = ?'
          ).run(nome, codigo, numeroDesenho, revisaoDesenho, categoria, tipoItem, spec, id);
          appendAudit(
            db,
            req.user!.name,
            'Produto Atualizado',
            `${nome} (${codigo}) [${tipoItem}]${numeroDesenho ? ` · Desenho ${numeroDesenho} Rev. ${revisaoDesenho}` : ''}`
          );
          return buildFullSnapshot(db);
        });
        return res.json({
          ok: true,
          data: snapshot,
          notifications: [
            { mensagem: `Produto "${nome}" atualizado no catálogo!`, tipo: 'success' },
          ],
        });
      }

      const snapshot = withTransactionSync(db, () => {
        db.prepare(
          'INSERT INTO produtos (nome, codigo, numero_desenho, revisao_desenho, categoria, tipo_item, spec, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
        ).run(nome, codigo, numeroDesenho, revisaoDesenho, categoria, tipoItem, spec);
        appendAudit(db, req.user!.name, 'Novo Produto Cadastrado', `${nome} (${codigo}) [${tipoItem}]`);
        return buildFullSnapshot(db);
      });

      return res.status(201).json({
        ok: true,
        data: snapshot,
        notifications: [
          { mensagem: `Produto "${nome}" cadastrado com sucesso!`, tipo: 'success' },
        ],
      });
    }
  );

  router.delete(
    '/produtos/:id',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const id = toNonNegInt(req.params.id, 0);
      const db = getDb();
      const prod = db
        .prepare('SELECT nome FROM produtos WHERE id = ?')
        .get(id) as { nome: string } | undefined;
      if (!prod) {
        return sendApiError(res, 404, 'PRODUTO_NAO_ENCONTRADO', 'Produto não encontrado.');
      }
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM produtos WHERE id = ?').run(id);
        appendAudit(db, req.user!.name, 'Produto Excluído', prod.nome);
        return buildFullSnapshot(db);
      });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          { mensagem: `Produto "${prod.nome}" excluído do catálogo!`, tipo: 'warning' },
        ],
      });
    }
  );

  // Roteiros
  router.post(
    '/roteiros',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const produtoId = Number(req.body?.produtoId);
      const produtoNome = String(req.body?.produtoNome || '').trim();
      if (!produtoId || !produtoNome) {
        return sendApiError(res, 400, 'ROTEIRO_INVALIDO', 'Produto inválido para o roteiro.');
      }
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        const rotInfo = db
          .prepare('INSERT INTO roteiros (produto_id, produto_nome) VALUES (?, ?)')
          .run(produtoId, produtoNome);
        const compInfo = db
          .prepare('INSERT INTO roteiro_componentes (roteiro_id, nome, ordem) VALUES (?, ?, 1)')
          .run(Number(rotInfo.lastInsertRowid), 'Componente Principal');
        db.prepare(
          "INSERT INTO roteiro_operacoes (componente_id, titulo, centro, codigo_maquina_padrao, tempo, concluida, ordem) VALUES (?, 'Corte e Preparação', 'Corte', 'SR-01', 15, 0, 1)"
        ).run(Number(compInfo.lastInsertRowid));
        appendAudit(db, req.user!.name, 'Roteiro Criado', produtoNome);
        return buildFullSnapshot(db);
      });
      return res.status(201).json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: `Roteiro criado para "${produtoNome}"!`, tipo: 'success' }],
      });
    }
  );

  router.delete(
    '/roteiros/:id',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const id = toNonNegInt(req.params.id, 0);
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM roteiros WHERE id = ?').run(id);
        appendAudit(db, req.user!.name, 'Roteiro Excluído', `Roteiro #${id}`);
        return buildFullSnapshot(db);
      });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: 'Roteiro do produto excluído!', tipo: 'warning' }],
      });
    }
  );

  router.post(
    '/roteiros/:id/componentes',
    requireAuth(['admin', 'engenheiro']),
    (req, res) => {
      const roteiroId = toNonNegInt(req.params.id, 0);
      const nomeComponente = String(req.body?.nomeComponente || '').trim();
      if (!nomeComponente) {
        return sendApiError(res, 400, 'COMPONENTE_INVALIDO', 'Informe o nome do componente.');
      }
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        const cntRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM roteiro_componentes WHERE roteiro_id = ?')
          .get(roteiroId) as { cnt: number };
        db.prepare(
          'INSERT INTO roteiro_componentes (roteiro_id, nome, ordem) VALUES (?, ?, ?)'
        ).run(roteiroId, nomeComponente, Number(cntRow.cnt) + 1);
        return buildFullSnapshot(db);
      });
      return res.status(201).json({
        ok: true,
        data: snapshot,
        notifications: [
          { mensagem: `Componente "${nomeComponente}" adicionado ao roteiro!`, tipo: 'success' },
        ],
      });
    }
  );

  router.delete(
    '/roteiros/:id/componentes/:compId',
    requireAuth(['admin', 'engenheiro']),
    (req, res) => {
      const compId = toNonNegInt(req.params.compId, 0);
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM roteiro_componentes WHERE id = ?').run(compId);
        return buildFullSnapshot(db);
      });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: 'Componente excluído do roteiro!', tipo: 'warning' }],
      });
    }
  );

  router.post(
    '/roteiros/:id/componentes/:compId/operacoes',
    requireAuth(['admin', 'engenheiro']),
    (req, res) => {
      const componenteId = toNonNegInt(req.params.compId, 0);
      const body = req.body || {};
      const operacaoId = body.operacaoId ? Number(body.operacaoId) : null;
      const titulo = String(body.titulo || '').trim();
      const descricao = String(body.descricao || '').trim();
      const centro = String(body.centro || '').trim();
      const tempo = Math.max(1, toNonNegInt(body.tempo, 10));

      if (!titulo || !centro) {
        return sendApiError(res, 400, 'OPERACAO_INVALIDA', 'Título e centro são obrigatórios.');
      }

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        if (operacaoId) {
          db.prepare(
            'UPDATE roteiro_operacoes SET titulo=?, descricao=?, centro=?, tempo=? WHERE id=?'
          ).run(titulo, descricao, centro, tempo, operacaoId);
        } else {
          const cntRow = db
            .prepare('SELECT COUNT(*) AS cnt FROM roteiro_operacoes WHERE componente_id = ?')
            .get(componenteId) as { cnt: number };
          db.prepare(
            'INSERT INTO roteiro_operacoes (componente_id, titulo, descricao, centro, tempo, concluida, ordem) VALUES (?, ?, ?, ?, ?, 0, ?)'
          ).run(componenteId, titulo, descricao, centro, tempo, Number(cntRow.cnt) + 1);
        }
        return buildFullSnapshot(db);
      });

      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: `Operação "${titulo}" salva no roteiro!`, tipo: 'success' }],
      });
    }
  );

  router.delete(
    '/roteiros/:id/componentes/:compId/operacoes/:opId',
    requireAuth(['admin', 'engenheiro']),
    (req, res) => {
      const opId = toNonNegInt(req.params.opId, 0);
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM roteiro_operacoes WHERE id = ?').run(opId);
        return buildFullSnapshot(db);
      });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: 'Operação excluída do roteiro!', tipo: 'warning' }],
      });
    }
  );

  // BoMs
  router.post(
    '/boms',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const id = body.id ? Number(body.id) : null;
      const nome = String(body.nome || '').trim();
      const produtoId = body.produtoId ? Number(body.produtoId) : null;
      const componentes = Array.isArray(body.componentes) ? body.componentes : [];
      const itens = Array.isArray(body.itens) ? body.itens : [];

      if (!nome) {
        return sendApiError(res, 400, 'BOM_INVALIDA', 'Nome do produto da BoM é obrigatório.');
      }

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        let bomId = id;
        if (bomId) {
          db.prepare(
            'UPDATE boms SET nome = ?, produto_id = ?, componentes_json = ? WHERE id = ?'
          ).run(nome, produtoId, JSON.stringify(componentes), bomId);
          db.prepare('DELETE FROM bom_itens WHERE bom_id = ?').run(bomId);
        } else {
          const info = db
            .prepare('INSERT INTO boms (nome, produto_id, componentes_json) VALUES (?, ?, ?)')
            .run(nome, produtoId, JSON.stringify(componentes));
          bomId = Number(info.lastInsertRowid);
        }

        const insItem = db.prepare(
          `INSERT INTO bom_itens
           (bom_id, material_id, material_nome, componente_produto_id, componente_produto_nome, tipo_consumo, nome_peca, medida_mm, perda_corte_mm, qtd_pecas_por_produto, quantidade_por_unidade, unidade)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const it of itens) {
          insItem.run(
            bomId,
            it.materialId ? Number(it.materialId) : null,
            String(it.materialNome || it.componenteProdutoNome || ''),
            it.componenteProdutoId ? Number(it.componenteProdutoId) : null,
            it.componenteProdutoNome ? String(it.componenteProdutoNome) : null,
            String(it.tipoConsumo || 'unitario'),
            it.nomePeca ? String(it.nomePeca) : null,
            it.medidaMm !== undefined && it.medidaMm !== null ? Number(it.medidaMm) : null,
            it.perdaCorteMm !== undefined && it.perdaCorteMm !== null ? Number(it.perdaCorteMm) : 0,
            it.qtdPecasPorProduto !== undefined && it.qtdPecasPorProduto !== null
              ? Number(it.qtdPecasPorProduto)
              : 1,
            round3(toNum(it.quantidadePorUnidade, 0)),
            String(it.unidade || 'un')
          );
        }

        appendAudit(
          db,
          req.user!.name,
          id ? 'BoM Atualizada' : 'BoM Criada',
          `${nome} (${itens.length} itens)`
        );
        return buildFullSnapshot(db);
      });

      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          {
            mensagem: id
              ? `Estrutura BoM de "${nome}" atualizada!`
              : `BoM criada para "${nome}"!`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  router.delete(
    '/boms/:id',
    requireAuth(['admin', 'engenheiro']),
    (req, res) => {
      const id = toNonNegInt(req.params.id, 0);
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM boms WHERE id = ?').run(id);
        return buildFullSnapshot(db);
      });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: 'BoM excluída!', tipo: 'warning' }],
      });
    }
  );

  // Centros de Trabalho
  router.post(
    '/centros',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const id = body.id ? Number(body.id) : null;
      const nome = String(body.nome || '').trim();
      const capacidadeHorasDia = Math.max(0.5, Math.min(24, toNum(body.capacidadeHorasDia, 8)));
      const capacidade = Math.max(1, toNonNegInt(body.capacidade, Math.round(capacidadeHorasDia * 4)));
      const eficiencia = Math.min(100, Math.max(1, toNonNegInt(body.eficiencia, 90)));
      const operador = String(body.operador || '').trim();

      if (!nome) {
        return sendApiError(res, 400, 'CENTRO_INVALIDO', 'Informe o nome do centro de trabalho.');
      }

      const db = getDb();
      if (id) {
        const snapshot = withTransactionSync(db, () => {
          db.prepare(
            'UPDATE centros_trabalho SET nome=?, capacidade=?, capacidade_horas_dia=?, eficiencia=?, operador_padrao=? WHERE id=?'
          ).run(nome, capacidade, capacidadeHorasDia, eficiencia, operador, id);
          appendAudit(db, req.user!.name, 'Centro Atualizado', `${nome} (${capacidadeHorasDia}h/dia)`);
          return buildFullSnapshot(db);
        });
        return res.json({
          ok: true,
          data: snapshot,
          notifications: [{ mensagem: `Centro "${nome}" atualizado!`, tipo: 'success' }],
        });
      }

      const created = withTransactionSync(db, () => {
        const cntRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM centros_trabalho')
          .get() as { cnt: number };
        const codigo = `M-${String(Number(cntRow.cnt) + 1).padStart(2, '0')}`;
        db.prepare(
          "INSERT INTO centros_trabalho (codigo, nome, capacidade, capacidade_horas_dia, eficiencia, operador_padrao, status, status_operacional) VALUES (?, ?, ?, ?, ?, ?, 'ativo', 'Ativa')"
        ).run(codigo, nome, capacidade, capacidadeHorasDia, eficiencia, operador);
        appendAudit(db, req.user!.name, 'Centro Criado', `${codigo} - ${nome} (${capacidadeHorasDia}h/dia)`);
        return { codigo, snapshot: buildFullSnapshot(db) };
      });

      publishAndonEvent('centro_criado', { codigo: created.codigo });
      return res.status(201).json({
        ok: true,
        data: created.snapshot,
        notifications: [
          {
            mensagem: `Novo centro "${nome}" cadastrado com código ${created.codigo}!`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  router.delete(
    '/centros/:id',
    requireAuth(['admin', 'engenheiro']),
    (req, res) => {
      const id = toNonNegInt(req.params.id, 0);
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM centros_trabalho WHERE id = ?').run(id);
        return buildFullSnapshot(db);
      });
      publishAndonEvent('centro_excluido', { id });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: 'Centro excluído!', tipo: 'warning' }],
      });
    }
  );

  // Qualidade
  router.post(
    '/inspecoes',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const id = body.id ? Number(body.id) : null;
      const produto = String(body.produto || '').trim();
      const tipo = String(body.tipo || 'Dimensional').trim();
      const resultado = String(body.resultado || 'pendente').trim();
      const observacoes = String(body.observacoes || '').trim();

      if (!produto) {
        return sendApiError(res, 400, 'INSPECAO_INVALIDA', 'Informe o produto inspecionado.');
      }

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        if (id) {
          db.prepare(
            'UPDATE inspecoes_qualidade SET produto=?, tipo=?, resultado=?, observacoes=? WHERE id=?'
          ).run(produto, tipo, resultado, observacoes, id);
        } else {
          db.prepare(
            'INSERT INTO inspecoes_qualidade (produto, tipo, resultado, observacoes, data, inspetor) VALUES (?, ?, ?, ?, ?, ?)'
          ).run(produto, tipo, resultado, observacoes, todayDateStr(), req.user!.name);
        }
        return buildFullSnapshot(db);
      });

      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          {
            mensagem: id
              ? 'Laudo de inspeção atualizado!'
              : `Nova inspeção registrada (${resultado})!`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  router.delete(
    '/inspecoes/:id',
    requireAuth(['admin', 'engenheiro']),
    (req, res) => {
      const id = toNonNegInt(req.params.id, 0);
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM inspecoes_qualidade WHERE id = ?').run(id);
        return buildFullSnapshot(db);
      });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: 'Inspeção excluída!', tipo: 'warning' }],
      });
    }
  );

  // Estoque
  router.post(
    '/materiais',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const id = body.id ? Number(body.id) : null;
      const nome = String(body.nome || '').trim();
      const categoria = String(body.categoria || 'Matéria-prima').trim();
      const quantidade = Math.max(0, round3(toNum(body.quantidade, 0)));
      const minimo = Math.max(0, round3(toNum(body.minimo, 0)));
      const localizacao = String(body.localizacao || '').trim();
      const unidade = String(body.unidade || 'un').trim();
      const compBarra =
        body.comprimentoBarraPadrao !== undefined && body.comprimentoBarraPadrao !== null
          ? toNum(body.comprimentoBarraPadrao, 0)
          : null;

      if (!nome) {
        return sendApiError(res, 400, 'MATERIAL_INVALIDO', 'Informe o nome do material.');
      }

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        if (id) {
          db.prepare(
            'UPDATE materiais_estoque SET nome=?, categoria=?, quantidade=?, minimo=?, localizacao=?, unidade=?, comprimento_barra_padrao=? WHERE id=?'
          ).run(nome, categoria, quantidade, minimo, localizacao, unidade, compBarra, id);
          appendAudit(db, req.user!.name, 'Material Atualizado', nome);
        } else {
          db.prepare(
            'INSERT INTO materiais_estoque (nome, categoria, quantidade, minimo, localizacao, unidade, reservado, comprimento_barra_padrao) VALUES (?, ?, ?, ?, ?, ?, 0, ?)'
          ).run(nome, categoria, quantidade, minimo, localizacao, unidade, compBarra);
          appendAudit(db, req.user!.name, 'Material Cadastrado', nome);
        }
        return buildFullSnapshot(db);
      });

      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          {
            mensagem: id
              ? `Item "${nome}" atualizado no estoque!`
              : `Material "${nome}" adicionado ao almoxarifado!`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  router.post(
    '/materiais/:id/movimentar',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const materialId = toNonNegInt(req.params.id, 0);
      const tipo = String(req.body?.tipo || '') as 'entrada' | 'saida';
      const quantidade = round3(toNum(req.body?.quantidade, 0));

      if (!['entrada', 'saida'].includes(tipo) || quantidade <= 0) {
        return sendApiError(
          res,
          400,
          'MOVIMENTACAO_INVALIDA',
          'Informe tipo (entrada/saida) e quantidade maior que zero.'
        );
      }

      const db = getDb();
      try {
        const result = withTransactionSync(db, () => {
          const mat = db
            .prepare('SELECT id, nome, quantidade, reservado, unidade FROM materiais_estoque WHERE id = ?')
            .get(materialId) as
            | {
                id: number;
                nome: string;
                quantidade: number;
                reservado: number;
                unidade: string;
              }
            | undefined;
          if (!mat) {
            throw {
              status: 404,
              code: 'MATERIAL_NAO_ENCONTRADO',
              message: 'Material não encontrado no almoxarifado.',
            };
          }

          if (tipo === 'saida') {
            const livreReal = round3(Math.max(0, Number(mat.quantidade) - Number(mat.reservado || 0)));
            if (quantidade > livreReal) {
              throw {
                status: 409,
                code: 'ESTOQUE_SALDO_INSUFICIENTE',
                message: `Saldo disponível insuficiente! Físico: ${round3(Number(mat.quantidade))}, Reservado OPs: ${round3(Number(mat.reservado || 0))}. Saldo livre para saída: ${livreReal} ${mat.unidade || 'un'}`,
              };
            }
          }

          const novoSaldo =
            tipo === 'entrada'
              ? round3(Number(mat.quantidade) + quantidade)
              : round3(Math.max(0, Number(mat.quantidade) - quantidade));

          db.prepare('UPDATE materiais_estoque SET quantidade = ? WHERE id = ?').run(
            novoSaldo,
            materialId
          );
          appendAudit(
            db,
            req.user!.name,
            'Movimentação Estoque',
            `${tipo.toUpperCase()}: ${quantidade} ${mat.unidade || 'un'} de ${mat.nome}`
          );

          return {
            nome: mat.nome,
            unidade: mat.unidade || 'un',
            snapshot: buildFullSnapshot(db),
          };
        });

        return res.json({
          ok: true,
          data: result.snapshot,
          notifications: [
            {
              mensagem: `${tipo === 'entrada' ? 'Entrada' : 'Saída'} de ${quantidade} ${result.unidade} de "${result.nome}" registrada!`,
              tipo: 'success',
            },
          ],
        });
      } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err && 'message' in err) {
          const e = err as { status?: number; code: string; message: string };
          return sendApiError(res, e.status || 409, e.code, e.message);
        }
        throw err;
      }
    }
  );

  router.delete(
    '/materiais/:id',
    requireAuth(['admin', 'engenheiro']),
    (req, res) => {
      const id = toNonNegInt(req.params.id, 0);
      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM materiais_estoque WHERE id = ?').run(id);
        return buildFullSnapshot(db);
      });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: 'Material excluído!', tipo: 'warning' }],
      });
    }
  );

  // ==================== AUDITORIA, BACKUP & RESET ====================
  router.delete('/auditoria', requireAuth(['admin']), (_req, res) => {
    const db = getDb();
    const snapshot = withTransactionSync(db, () => {
      db.prepare('DELETE FROM logs_auditoria').run();
      return buildFullSnapshot(db);
    });
    return res.json({
      ok: true,
      data: snapshot,
      notifications: [{ mensagem: 'Histórico de auditoria limpo!', tipo: 'warning' }],
    });
  });

  router.post(
    '/sistema/restore',
    requireAuth(['admin']),
    (req: AuthenticatedRequest, res) => {
      const dadosJson = String(req.body?.dadosJson || '');
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(dadosJson);
      } catch {
        return sendApiError(
          res,
          400,
          'BACKUP_INVALIDO',
          'Arquivo de backup inválido ou corrompido!'
        );
      }

      if (!parsed || typeof parsed !== 'object') {
        return sendApiError(
          res,
          400,
          'BACKUP_INVALIDO',
          'Estrutura de backup inválida!'
        );
      }

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        const tables = [
          'desenhos_anexos',
          'logs_auditoria',
          'paradas_maquina',
          'apontamentos_mes',
          'op_reservas_material',
          'op_etapas',
          'ordens_producao',
          'ordens_servico',
          'inspecoes_qualidade',
          'bom_itens',
          'boms',
          'roteiro_operacoes',
          'roteiro_componentes',
          'roteiros',
          'materiais_estoque',
          'centros_trabalho',
          'produtos',
          'operadores_mes',
        ];
        for (const t of tables) {
          db.prepare(`DELETE FROM ${t}`).run();
        }

        const operadores = Array.isArray(parsed.operadores) ? parsed.operadores : [];
        const insOpMes = db.prepare(
          'INSERT OR IGNORE INTO operadores_mes (matricula, nome, turno, ativo, avatar) VALUES (?, ?, ?, ?, ?)'
        );
        for (const o of operadores as Array<Record<string, unknown>>) {
          insOpMes.run(
            String(o.matricula),
            String(o.nome),
            String(o.turno || 'Turno A'),
            o.ativo === false ? 0 : 1,
            o.avatar ? String(o.avatar) : null
          );
        }

        const produtos = Array.isArray(parsed.produtos) ? parsed.produtos : [];
        const insProd = db.prepare(
          'INSERT OR IGNORE INTO produtos (id, nome, codigo, numero_desenho, categoria, tipo_item, spec, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const p of produtos as Array<Record<string, unknown>>) {
          insProd.run(
            Number(p.id),
            String(p.nome),
            String(p.codigo),
            p.numeroDesenho ? String(p.numeroDesenho) : null,
            p.categoria ? String(p.categoria) : null,
            p.tipoItem ? String(p.tipoItem) : 'acabado',
            p.spec ? String(p.spec) : null,
            p.ativo === false ? 0 : 1
          );
        }

        const centros = Array.isArray(parsed.centros) ? parsed.centros : [];
        const insCent = db.prepare(
          'INSERT OR IGNORE INTO centros_trabalho (id, codigo, nome, capacidade, capacidade_horas_dia, eficiencia, operador_padrao, status, status_operacional) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const c of centros as Array<Record<string, unknown>>) {
          insCent.run(
            Number(c.id),
            String(c.codigo),
            String(c.nome),
            Number(c.capacidade || 10),
            c.capacidadeHorasDia !== undefined && c.capacidadeHorasDia !== null
              ? Number(c.capacidadeHorasDia)
              : 8,
            Number(c.eficiencia || 90),
            String(c.operador || ''),
            String(c.status || 'ativo'),
            String(c.statusOperacional || 'Ativa')
          );
        }

        const materiais = Array.isArray(parsed.materiais) ? parsed.materiais : [];
        const insMat = db.prepare(
          'INSERT OR IGNORE INTO materiais_estoque (id, nome, categoria, quantidade, minimo, localizacao, unidade, reservado, comprimento_barra_padrao) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const m of materiais as Array<Record<string, unknown>>) {
          insMat.run(
            Number(m.id),
            String(m.nome),
            String(m.categoria || 'Matéria-prima'),
            round3(Number(m.quantidade || 0)),
            round3(Number(m.minimo || 0)),
            String(m.localizacao || ''),
            String(m.unidade || 'un'),
            round3(Number(m.reservado || 0)),
            m.comprimentoBarraPadrao !== undefined && m.comprimentoBarraPadrao !== null
              ? Number(m.comprimentoBarraPadrao)
              : null
          );
        }

        const boms = Array.isArray(parsed.boms) ? parsed.boms : [];
        const insBom = db.prepare(
          'INSERT OR IGNORE INTO boms (id, nome, produto_id, componentes_json) VALUES (?, ?, ?, ?)'
        );
        const insBomItem = db.prepare(
          'INSERT INTO bom_itens (bom_id, material_id, material_nome, componente_produto_id, componente_produto_nome, tipo_consumo, nome_peca, medida_mm, perda_corte_mm, qtd_pecas_por_produto, quantidade_por_unidade, unidade) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const b of boms as Array<Record<string, unknown>>) {
          insBom.run(
            Number(b.id),
            String(b.nome),
            b.produtoId ? Number(b.produtoId) : null,
            JSON.stringify(Array.isArray(b.componentes) ? b.componentes : [])
          );
          if (Array.isArray(b.itens)) {
            for (const it of b.itens as Array<Record<string, unknown>>) {
              insBomItem.run(
                Number(b.id),
                it.materialId ? Number(it.materialId) : null,
                String(it.materialNome || ''),
                it.componenteProdutoId ? Number(it.componenteProdutoId) : null,
                it.componenteProdutoNome ? String(it.componenteProdutoNome) : null,
                String(it.tipoConsumo || 'unitario'),
                it.nomePeca ? String(it.nomePeca) : null,
                it.medidaMm !== undefined && it.medidaMm !== null ? Number(it.medidaMm) : null,
                it.perdaCorteMm !== undefined && it.perdaCorteMm !== null
                  ? Number(it.perdaCorteMm)
                  : 0,
                it.qtdPecasPorProduto !== undefined && it.qtdPecasPorProduto !== null
                  ? Number(it.qtdPecasPorProduto)
                  : 1,
                round3(Number(it.quantidadePorUnidade || 0)),
                String(it.unidade || 'un')
              );
            }
          }
        }

        const roteiros = Array.isArray(parsed.roteiros) ? parsed.roteiros : [];
        const insRot = db.prepare(
          'INSERT OR IGNORE INTO roteiros (id, produto_id, produto_nome, numero_desenho) VALUES (?, ?, ?, ?)'
        );
        const insComp = db.prepare(
          'INSERT OR IGNORE INTO roteiro_componentes (id, roteiro_id, nome, ordem) VALUES (?, ?, ?, ?)'
        );
        const insOper = db.prepare(
          'INSERT OR IGNORE INTO roteiro_operacoes (id, componente_id, titulo, descricao, centro, codigo_maquina_padrao, tempo, concluida, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const r of roteiros as Array<Record<string, unknown>>) {
          insRot.run(
            Number(r.id),
            Number(r.produtoId),
            String(r.produtoNome || ''),
            r.numeroDesenho ? String(r.numeroDesenho) : null
          );
          if (Array.isArray(r.componentes)) {
            (r.componentes as Array<Record<string, unknown>>).forEach((c, cIdx) => {
              insComp.run(Number(c.id), Number(r.id), String(c.nome || ''), cIdx + 1);
              if (Array.isArray(c.operacoes)) {
                (c.operacoes as Array<Record<string, unknown>>).forEach((o, oIdx) => {
                  insOper.run(
                    Number(o.id),
                    Number(c.id),
                    String(o.titulo || ''),
                    o.descricao ? String(o.descricao) : null,
                    String(o.centro || ''),
                    o.codigoMaquinaPadrao ? String(o.codigoMaquinaPadrao) : null,
                    Number(o.tempo || 15),
                    o.concluida ? 1 : 0,
                    oIdx + 1
                  );
                });
              }
            });
          }
        }

        const ordens = Array.isArray(parsed.ordens) ? parsed.ordens : [];
        const insOp = db.prepare(
          'INSERT OR IGNORE INTO ordens_producao (id, produto, produto_id, numero_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, etapa_atual, status_estoque, op_pai_id, tipo_op, modo_liberacao_montagem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        const insEt = db.prepare(
          'INSERT INTO op_etapas (op_id, numero_etapa, descricao_etapa, codigo_maquina_padrao, tempo_ciclo_minutos, saldo_residual, status_execucao) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        const insRes = db.prepare(
          'INSERT INTO op_reservas_material (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const op of ordens as Array<Record<string, unknown>>) {
          insOp.run(
            String(op.id),
            String(op.produto || ''),
            op.produtoId ? Number(op.produtoId) : null,
            op.numeroDesenho ? String(op.numeroDesenho) : null,
            String(op.serie || ''),
            Number(op.quantidade || 1),
            String(op.dataInicio || todayDateStr()),
            op.previsaoEntrega ? String(op.previsaoEntrega) : null,
            String(op.status || 'planejado'),
            Number(op.progresso || 0),
            String(op.operador || ''),
            String(op.prioridade || 'media'),
            op.observacoes ? String(op.observacoes) : null,
            op.etapaAtual ? String(op.etapaAtual) : null,
            String(op.statusEstoque || 'Liberado'),
            op.opPaiId ? String(op.opPaiId) : null,
            op.tipoOp ? String(op.tipoOp) : 'padrao',
            op.modoLiberacaoMontagem ? String(op.modoLiberacaoMontagem) : 'jogo_completo'
          );
          if (Array.isArray(op.etapas)) {
            for (const et of op.etapas as Array<Record<string, unknown>>) {
              insEt.run(
                String(op.id),
                Number(et.numeroEtapa),
                String(et.descricaoEtapa || ''),
                String(et.codigoMaquinaPadrao || 'CNC-01'),
                Number(et.tempoCicloMinutos || 20),
                Number(et.saldoResidual || 0),
                String(et.statusExecucao || 'Pendente')
              );
            }
          }
          if (Array.isArray(op.reservasMaterial)) {
            for (const rm of op.reservasMaterial as Array<Record<string, unknown>>) {
              insRes.run(
                String(op.id),
                Number(rm.materialId || 0),
                String(rm.materialNome || ''),
                round3(Number(rm.quantidadeNecessaria || 0)),
                round3(Number(rm.quantidadeReservada || 0)),
                String(rm.unidade || 'un'),
                rm.atendido ? 1 : 0,
                round3(Number(rm.faltante || 0)),
                rm.detalheCalculo ? String(rm.detalheCalculo) : null
              );
            }
          }
        }

        const ordensServico = Array.isArray(parsed.ordensServico) ? parsed.ordensServico : [];
        const insOs = db.prepare(
          'INSERT OR IGNORE INTO ordens_servico (id, cliente, produto, produto_id, quantidade, data, valor, status, observacoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const os of ordensServico as Array<Record<string, unknown>>) {
          insOs.run(
            String(os.id),
            String(os.cliente || ''),
            String(os.produto || ''),
            os.produtoId ? Number(os.produtoId) : null,
            Number(os.quantidade || 1),
            String(os.data || todayDateStr()),
            Number(os.valor || 0),
            String(os.status || 'planejado'),
            os.observacoes ? String(os.observacoes) : null
          );
        }

        const inspecoes = Array.isArray(parsed.inspecoes) ? parsed.inspecoes : [];
        const insInsp = db.prepare(
          'INSERT OR IGNORE INTO inspecoes_qualidade (id, produto, num_op, tipo, resultado, pressao_ensaio_bar, tempo_sustentacao_min, estanqueidade, observacoes, data, inspetor) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const i of inspecoes as Array<Record<string, unknown>>) {
          insInsp.run(
            Number(i.id),
            String(i.produto || ''),
            i.numOp ? String(i.numOp) : null,
            String(i.tipo || 'Dimensional'),
            String(i.resultado || 'pendente'),
            i.pressaoEnsaioBar !== undefined && i.pressaoEnsaioBar !== null
              ? Number(i.pressaoEnsaioBar)
              : null,
            i.tempoSustentacaoMin !== undefined && i.tempoSustentacaoMin !== null
              ? Number(i.tempoSustentacaoMin)
              : null,
            i.estanqueidade ? String(i.estanqueidade) : null,
            i.observacoes ? String(i.observacoes) : null,
            i.data ? String(i.data) : null,
            i.inspetor ? String(i.inspetor) : null
          );
        }

        const apontamentos = Array.isArray(parsed.apontamentos) ? parsed.apontamentos : [];
        const insAp = db.prepare(
          'INSERT OR IGNORE INTO apontamentos_mes (id, op_id, numero_etapa, descricao_etapa, operador_matricula, operador_nome, codigo_maquina, qtd_boas, refugo, motivo_refugo, data_hora_inicio, data_hora_fim, status, validacao_status, fechado_automaticamente, validado_por, validado_em, justificativa_supervisor) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const a of apontamentos as Array<Record<string, unknown>>) {
          insAp.run(
            Number(a.id),
            String(a.numOp),
            Number(a.numeroEtapa),
            String(a.descricaoEtapa || ''),
            String(a.operadorMatricula || ''),
            String(a.operadorNome || ''),
            String(a.codigoMaquina || ''),
            a.qtdBoas !== undefined && a.qtdBoas !== null ? Number(a.qtdBoas) : null,
            Number(a.refugo || 0),
            a.motivoRefugo ? String(a.motivoRefugo) : null,
            String(a.dataHoraInicio || utcNowIso()),
            a.dataHoraFim ? String(a.dataHoraFim) : null,
            String(a.status || 'Concluido'),
            String(a.validacaoStatus || 'Aprovado'),
            a.fechadoAutomaticamente ? 1 : 0,
            a.validadoPor ? String(a.validadoPor) : null,
            a.validadoEm ? String(a.validadoEm) : null,
            a.justificativaSupervisor ? String(a.justificativaSupervisor) : null
          );
        }

        const paradas = Array.isArray(parsed.paradas) ? parsed.paradas : [];
        const insPar = db.prepare(
          'INSERT OR IGNORE INTO paradas_maquina (id, codigo_maquina, operador_matricula, operador_nome, motivo, status, data_hora_inicio, data_hora_fim, observacoes, comentario_retomada) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const p of paradas as Array<Record<string, unknown>>) {
          insPar.run(
            Number(p.id),
            String(p.codigoMaquina || ''),
            String(p.operadorMatricula || ''),
            String(p.operadorNome || ''),
            String(p.motivo || 'Outro'),
            String(p.status || 'Encerrada'),
            String(p.dataHoraInicio || utcNowIso()),
            p.dataHoraFim ? String(p.dataHoraFim) : null,
            p.observacoes ? String(p.observacoes) : null,
            p.comentarioRetomada ? String(p.comentarioRetomada) : null
          );
        }

        if (parsed.parametrosSistema && typeof parsed.parametrosSistema === 'object') {
          const ps = parsed.parametrosSistema as Record<string, unknown>;
          const now = utcNowIso();
          const upParam = db.prepare(
            'INSERT INTO parametros_sistema (chave, valor, atualizado_em) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em'
          );
          if (ps.fimTurno) upParam.run('fim_turno', String(ps.fimTurno), now);
          if (ps.comentarioParadaMin !== undefined) {
            upParam.run('comentario_parada_min', String(Math.max(1, Number(ps.comentarioParadaMin || 15))), now);
          }
        }

        const auditLog = Array.isArray(parsed.auditLog) ? parsed.auditLog : [];
        const insLog = db.prepare(
          'INSERT INTO logs_auditoria (usuario, acao, detalhes, data) VALUES (?, ?, ?, ?)'
        );
        for (const l of [...auditLog].reverse() as Array<Record<string, unknown>>) {
          insLog.run(
            String(l.usuario || ''),
            String(l.acao || ''),
            String(l.detalhes || ''),
            String(l.data || utcNowIso())
          );
        }
        appendAudit(db, req.user!.name, 'Restauração de Backup', 'Dados carregados de arquivo JSON');
        return buildFullSnapshot(db);
      });

      publishAndonEvent('sistema_restaurado', {});
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: 'Backup importado para SQLite com sucesso!', tipo: 'success' }],
      });
    }
  );

  // ==================== DESENHOS TÉCNICOS (PDF / PNG / JPEG) ====================
  router.post(
    '/desenhos',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const body = req.body || {};
      const produtoId = toNonNegInt(body.produtoId, 0);
      const opId = body.opId ? String(body.opId).trim() : null;
      const mimeType = String(body.mimeType || '').trim().toLowerCase();
      const rawBase64 = String(body.conteudoBase64 || '').trim();
      const rawFilename = String(body.nomeArquivo || '').trim();

      const ext = ALLOWED_DESENHO_MIMES.get(mimeType);
      if (!ext) {
        return sendApiError(
          res,
          400,
          'MIME_NAO_PERMITIDO',
          'Formato não permitido. Envie apenas PDF, PNG ou JPEG.'
        );
      }
      if (!produtoId || !rawBase64) {
        return sendApiError(
          res,
          400,
          'DESENHO_DADOS_INCOMPLETOS',
          'Informe o produto e selecione um arquivo válido.'
        );
      }

      const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '');
      const buf = Buffer.from(cleanBase64, 'base64');
      if (buf.length === 0 || buf.length > MAX_DESENHO_BYTES) {
        return sendApiError(
          res,
          400,
          'TAMANHO_EXCEDIDO',
          'Arquivo vazio ou excede o limite de 10 MB.'
        );
      }
      if (!validateMagicBytes(mimeType, buf)) {
        return sendApiError(
          res,
          400,
          'ARQUIVO_CORROMPIDO',
          'A assinatura binária do arquivo não corresponde ao tipo informado (PDF/PNG/JPEG).'
        );
      }

      const db = getDb();
      const prod = db
        .prepare('SELECT id, nome, numero_desenho FROM produtos WHERE id = ?')
        .get(produtoId) as { id: number; nome: string; numero_desenho: string | null } | undefined;
      if (!prod) {
        return sendApiError(res, 404, 'PRODUTO_NAO_ENCONTRADO', 'Produto não encontrado.');
      }
      if (opId) {
        const opRow = db.prepare('SELECT id FROM ordens_producao WHERE id = ?').get(opId);
        if (!opRow) {
          return sendApiError(res, 404, 'OP_NAO_ENCONTRADA', `OP ${opId} não encontrada.`);
        }
      }

      const nomeArquivo = sanitizeDisplayFilename(rawFilename, ext);
      const diskFileName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
      const diskPath = path.resolve(UPLOADS_DESENHOS_DIR, diskFileName);
      if (!diskPath.startsWith(UPLOADS_DESENHOS_DIR + path.sep)) {
        return sendApiError(res, 400, 'CAMINHO_INVALIDO', 'Caminho de arquivo inválido.');
      }

      fs.writeFileSync(diskPath, buf);
      try {
        const snapshot = withTransactionSync(db, () => {
          db.prepare(
            `INSERT INTO desenhos_anexos
             (produto_id, op_id, nome_arquivo, mime_type, tamanho_bytes, caminho_disco, enviado_por, criado_em)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            produtoId,
            opId,
            nomeArquivo,
            mimeType,
            buf.length,
            diskFileName,
            req.user!.name,
            utcNowIso()
          );
          appendAudit(
            db,
            req.user!.name,
            'Desenho Técnico Anexado',
            `Produto: ${prod.nome} (${prod.numero_desenho || `ID ${prod.id}`})${opId ? ` | OP: ${opId}` : ''} | Arquivo: ${nomeArquivo}`
          );
          return buildFullSnapshot(db);
        });

        return res.status(201).json({
          ok: true,
          data: snapshot,
          notifications: [
            {
              mensagem: `Desenho "${nomeArquivo}" anexado com sucesso a ${prod.nome}!`,
              tipo: 'success',
            },
          ],
        });
      } catch (err) {
        try {
          fs.unlinkSync(diskPath);
        } catch {
          // ignore cleanup failure
        }
        throw err;
      }
    }
  );

  router.get('/desenhos/:id/arquivo', requireAuth(), (req, res) => {
    const id = toNonNegInt(req.params.id, 0);
    const db = getDb();
    const row = db
      .prepare('SELECT id, nome_arquivo, mime_type, caminho_disco FROM desenhos_anexos WHERE id = ?')
      .get(id) as
      | { id: number; nome_arquivo: string; mime_type: string; caminho_disco: string }
      | undefined;

    if (!row) {
      return sendApiError(res, 404, 'DESENHO_NAO_ENCONTRADO', 'Desenho não encontrado.');
    }

    const resolved = path.resolve(UPLOADS_DESENHOS_DIR, path.basename(row.caminho_disco));
    if (!resolved.startsWith(UPLOADS_DESENHOS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return sendApiError(
        res,
        404,
        'ARQUIVO_DESENHO_AUSENTE',
        'Arquivo físico do desenho não encontrado no servidor.'
      );
    }

    const safeDisp = String(row.nome_arquivo || 'desenho').replace(/["\\\r\n]/g, '_');
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('Content-Disposition', `inline; filename="${safeDisp}"`);
    return res.sendFile(resolved);
  });

  router.delete(
    '/desenhos/:id',
    requireAuth(['admin', 'engenheiro']),
    (req: AuthenticatedRequest, res) => {
      const id = toNonNegInt(req.params.id, 0);
      const db = getDb();
      const row = db
        .prepare('SELECT id, nome_arquivo, caminho_disco FROM desenhos_anexos WHERE id = ?')
        .get(id) as { id: number; nome_arquivo: string; caminho_disco: string } | undefined;
      if (!row) {
        return sendApiError(res, 404, 'DESENHO_NAO_ENCONTRADO', 'Desenho não encontrado.');
      }

      const snapshot = withTransactionSync(db, () => {
        db.prepare('DELETE FROM desenhos_anexos WHERE id = ?').run(id);
        appendAudit(
          db,
          req.user!.name,
          'Desenho Técnico Excluído',
          `Arquivo: ${row.nome_arquivo} (#${id})`
        );
        return buildFullSnapshot(db);
      });

      const resolved = path.resolve(UPLOADS_DESENHOS_DIR, path.basename(row.caminho_disco));
      if (resolved.startsWith(UPLOADS_DESENHOS_DIR + path.sep) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // ignore unlink error
        }
      }

      return res.json({
        ok: true,
        data: snapshot,
        notifications: [{ mensagem: `Desenho "${row.nome_arquivo}" removido.`, tipo: 'warning' }],
      });
    }
  );

  // ==================== PARÂMETROS OPERACIONAIS ====================
  router.put(
    '/sistema/parametros',
    requireAuth(['admin']),
    (req: AuthenticatedRequest, res) => {
      const fimTurno = String(req.body?.fimTurno || '22:00').trim();
      const comentarioParadaMin = toNonNegInt(req.body?.comentarioParadaMin, 15);
      const oeeMetaPadrao =
        req.body?.oeeMetaPadrao !== undefined
          ? toNonNegInt(req.body?.oeeMetaPadrao, 85)
          : undefined;
      const retencaoBackupDias =
        req.body?.retencaoBackupDias !== undefined
          ? toNonNegInt(req.body?.retencaoBackupDias, 30)
          : undefined;

      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(fimTurno)) {
        return sendApiError(
          res,
          400,
          'HORARIO_INVALIDO',
          'Informe o horário de fim de turno no formato HH:MM (ex: 22:00).'
        );
      }
      if (comentarioParadaMin < 1 || comentarioParadaMin > 1440) {
        return sendApiError(
          res,
          400,
          'MINUTOS_INVALIDOS',
          'Informe o tempo mínimo de parada entre 1 e 1440 minutos.'
        );
      }
      if (oeeMetaPadrao !== undefined && (oeeMetaPadrao < 1 || oeeMetaPadrao > 100)) {
        return sendApiError(res, 400, 'OEE_META_INVALIDA', 'Meta de OEE deve estar entre 1 e 100%.');
      }
      if (
        retencaoBackupDias !== undefined &&
        (retencaoBackupDias < 1 || retencaoBackupDias > 365)
      ) {
        return sendApiError(
          res,
          400,
          'RETENCAO_INVALIDA',
          'Retenção de backups deve estar entre 1 e 365 dias.'
        );
      }

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        const now = utcNowIso();
        const stmt = db.prepare(
          'INSERT INTO parametros_sistema (chave, valor, atualizado_em) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em'
        );
        stmt.run('fim_turno', fimTurno, now);
        stmt.run('comentario_parada_min', String(comentarioParadaMin), now);
        if (oeeMetaPadrao !== undefined) {
          stmt.run('oee_meta_padrao', String(oeeMetaPadrao), now);
        }
        if (retencaoBackupDias !== undefined) {
          stmt.run('retencao_backup_dias', String(retencaoBackupDias), now);
        }
        appendAudit(
          db,
          req.user!.name,
          'Parâmetros Operacionais Atualizados',
          `Fim de Turno: ${fimTurno} | Parada >= ${comentarioParadaMin} min${oeeMetaPadrao !== undefined ? ` | Meta OEE: ${oeeMetaPadrao}%` : ''}${retencaoBackupDias !== undefined ? ` | Retenção Backup: ${retencaoBackupDias}d` : ''}`
        );
        return buildFullSnapshot(db);
      });

      publishAndonEvent('parametros_atualizados', { fimTurno, comentarioParadaMin });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          {
            mensagem: `Parâmetros atualizados: Fim de Turno ${fimTurno} | Parada >= ${comentarioParadaMin} min.`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  // ==================== FASE 6: HISTÓRICO GLOBAL, RELATÓRIOS & SAÚDE ====================
  router.get('/apontamentos/historico', requireAuth(), (req, res) => {
    const busca = String(req.query.busca || '').trim();
    const operador = String(req.query.operador || '').trim();
    const maquina = String(req.query.maquina || '').trim();
    const status = String(req.query.status || '').trim();
    const dataInicio = String(req.query.dataInicio || '').trim();
    const dataFim = String(req.query.dataFim || '').trim();
    const page = Math.max(1, toNonNegInt(req.query.page, 1));
    const pageSize = Math.max(1, Math.min(100, toNonNegInt(req.query.pageSize, 20)));

    const where: string[] = [];
    const params: Array<string | number> = [];

    if (busca) {
      const like = `%${busca.toLowerCase()}%`;
      where.push(
        '(LOWER(op_id) LIKE ? OR LOWER(operador_nome) LIKE ? OR LOWER(operador_matricula) LIKE ? OR LOWER(codigo_maquina) LIKE ? OR LOWER(descricao_etapa) LIKE ?)'
      );
      params.push(like, like, like, like, like);
    }
    if (operador) {
      where.push('operador_matricula = ?');
      params.push(operador);
    }
    if (maquina) {
      where.push('codigo_maquina = ?');
      params.push(maquina);
    }
    if (status) {
      if (status === 'Pendente' || status === 'Rejeitado' || status === 'Aprovado') {
        where.push('validacao_status = ?');
        params.push(status);
      } else {
        where.push('status = ?');
        params.push(status);
      }
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dataInicio)) {
      where.push('SUBSTR(data_hora_inicio, 1, 10) >= ?');
      params.push(dataInicio);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dataFim)) {
      where.push('SUBSTR(data_hora_inicio, 1, 10) <= ?');
      params.push(dataFim);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const db = getDb();
    const totalRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM apontamentos_mes ${whereSql}`)
      .get(...params) as { cnt: number };
    const total = Number(totalRow.cnt || 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const rows = db
      .prepare(
        `SELECT * FROM apontamentos_mes ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset) as Array<Record<string, unknown>>;

    return res.json({
      items: rows.map((r) => ({
        id: Number(r.id),
        numOp: String(r.op_id),
        numeroEtapa: Number(r.numero_etapa),
        descricaoEtapa: String(r.descricao_etapa),
        operadorMatricula: String(r.operador_matricula),
        operadorNome: String(r.operador_nome),
        codigoMaquina: String(r.codigo_maquina),
        qtdBoas: r.qtd_boas !== null && r.qtd_boas !== undefined ? Number(r.qtd_boas) : null,
        refugo: Number(r.refugo || 0),
        motivoRefugo: r.motivo_refugo ? String(r.motivo_refugo) : undefined,
        dataHoraInicio: String(r.data_hora_inicio),
        dataHoraFim: r.data_hora_fim ? String(r.data_hora_fim) : undefined,
        status: String(r.status) as 'Ativo' | 'Concluido',
        validacaoStatus: (r.validacao_status ? String(r.validacao_status) : 'Aprovado') as
          | 'Aprovado'
          | 'Pendente'
          | 'Rejeitado',
        fechadoAutomaticamente: Boolean(r.fechado_automaticamente),
        validadoPor: r.validado_por ? String(r.validado_por) : undefined,
        validadoEm: r.validado_em ? String(r.validado_em) : undefined,
        justificativaSupervisor: r.justificativa_supervisor
          ? String(r.justificativa_supervisor)
          : undefined,
      })),
      total,
      page: safePage,
      pageSize,
      totalPages,
    });
  });

  router.get(
    '/relatorios/oee-maquinas',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req, res) => {
      const snap = buildFullSnapshot(getDb());
      const items = calcularOeePorMaquina({
        centros: snap.centros,
        paradas: snap.paradas,
        apontamentos: snap.apontamentos,
        ordens: snap.ordens,
        metaOeePadrao: snap.parametrosSistema.oeeMetaPadrao ?? 85,
        filtroMaquina: String(req.query.maquina || '').trim() || undefined,
        dataInicio: String(req.query.dataInicio || '').trim() || undefined,
        dataFim: String(req.query.dataFim || '').trim() || undefined,
      });
      return res.json({ items });
    }
  );

  // ==================== FASE 7: LINHA DO TEMPO & CARGA DE MÁQUINAS (APS) ====================
  router.get(
    '/aps/carga-maquinas',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req, res) => {
      const rawDataBase = String(req.query.dataBase || '').trim();
      if (rawDataBase && !/^\d{4}-\d{2}-\d{2}$/.test(rawDataBase)) {
        return sendApiError(
          res,
          400,
          'DATA_INVALIDA',
          'Informe dataBase válida no formato YYYY-MM-DD.'
        );
      }

      const rawHorizonte = Number(req.query.horizonteDias ?? 14);
      const horizonteDias = Number.isFinite(rawHorizonte)
        ? Math.max(7, Math.min(60, Math.round(rawHorizonte)))
        : 14;
      const modo = req.query.modo === 'finita' ? 'finita' : 'infinita';
      const incluirFinsDeSemana = String(req.query.incluirFinsDeSemana || '') === 'true';
      const filtroMaquina = String(req.query.maquina || '').trim() || undefined;

      const snap = buildFullSnapshot(getDb());
      const resultado = calcularCargaMaquinasAPS({
        ordens: snap.ordens,
        centros: snap.centros,
        dataBaseIso: rawDataBase || undefined,
        horizonteDias,
        modo,
        incluirFinsDeSemana,
        filtroMaquina,
      });

      return res.json(resultado);
    }
  );

  router.patch(
    '/aps/ordens/:id/cronograma',
    requireAuth(['admin', 'producao']),
    (req: AuthenticatedRequest, res) => {
      const id = String(req.params.id || '').trim();
      const body = req.body || {};
      const dataInicio = body.dataInicio ? String(body.dataInicio).trim() : null;
      const previsaoEntrega =
        body.previsaoEntrega === '' || body.previsaoEntrega === null
          ? null
          : body.previsaoEntrega
          ? String(body.previsaoEntrega).trim()
          : undefined;
      const prioridade = body.prioridade ? String(body.prioridade).trim() : undefined;

      if (dataInicio && !/^\d{4}-\d{2}-\d{2}$/.test(dataInicio)) {
        return sendApiError(
          res,
          400,
          'DATA_INVALIDA',
          'Data de início deve estar no formato YYYY-MM-DD.'
        );
      }
      if (
        previsaoEntrega !== undefined &&
        previsaoEntrega !== null &&
        !/^\d{4}-\d{2}-\d{2}$/.test(previsaoEntrega)
      ) {
        return sendApiError(
          res,
          400,
          'DATA_INVALIDA',
          'Previsão de entrega deve estar no formato YYYY-MM-DD.'
        );
      }
      if (
        prioridade !== undefined &&
        !['baixa', 'media', 'alta', 'urgente'].includes(prioridade)
      ) {
        return sendApiError(
          res,
          400,
          'PRIORIDADE_INVALIDA',
          'Prioridade permitida: baixa, media, alta ou urgente.'
        );
      }

      const db = getDb();
      const alvo = db
        .prepare(
          'SELECT id, produto, data_inicio, previsao_entrega, prioridade FROM ordens_producao WHERE id = ?'
        )
        .get(id) as
        | {
            id: string;
            produto: string;
            data_inicio: string;
            previsao_entrega: string | null;
            prioridade: string;
          }
        | undefined;
      if (!alvo) {
        return sendApiError(res, 404, 'OP_NAO_ENCONTRADA', `OP ${id} não encontrada.`);
      }

      const nextDataInicio = dataInicio || alvo.data_inicio;
      const nextPrevisao =
        previsaoEntrega !== undefined ? previsaoEntrega : alvo.previsao_entrega;
      const nextPrioridade = prioridade || alvo.prioridade || 'media';

      const snapshot = withTransactionSync(db, () => {
        db.prepare(
          'UPDATE ordens_producao SET data_inicio = ?, previsao_entrega = ?, prioridade = ? WHERE id = ?'
        ).run(nextDataInicio, nextPrevisao, nextPrioridade, id);

        appendAudit(
          db,
          req.user!.name,
          'OP Reagendada (APS)',
          `${id} (${alvo.produto}) | Início: ${nextDataInicio} | Entrega: ${nextPrevisao || '-'} | Prioridade: ${nextPrioridade}`
        );
        return buildFullSnapshot(db);
      });

      publishAndonEvent('ordem_atualizada', { opId: id });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          {
            mensagem: `Cronograma da OP ${id} atualizado (${nextDataInicio} · ${nextPrioridade.toUpperCase()})!`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  router.get(
    '/relatorios/pareto-paradas',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req, res) => {
      const snap = buildFullSnapshot(getDb());
      const items = calcularParetoParadas({
        paradas: snap.paradas,
        filtroMaquina: String(req.query.maquina || '').trim() || undefined,
        dataInicio: String(req.query.dataInicio || '').trim() || undefined,
        dataFim: String(req.query.dataFim || '').trim() || undefined,
      });
      return res.json({ items });
    }
  );

  router.get(
    '/relatorios/aging-ops',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req, res) => {
      const snap = buildFullSnapshot(getDb());
      const apenasAbertas = String(req.query.apenasAbertas || '') === 'true';
      const items = calcularAgingOps({
        ordens: snap.ordens,
        apontamentos: snap.apontamentos,
        apenasAbertas,
      });
      return res.json({ items });
    }
  );

  router.get(
    '/relatorios/produtividade',
    requireAuth(['admin', 'engenheiro', 'producao']),
    (req, res) => {
      const snap = buildFullSnapshot(getDb());
      const items = calcularProdutividadeOperadores({
        operadores: snap.operadores,
        apontamentos: snap.apontamentos,
        filtroOperador: String(req.query.operador || '').trim() || undefined,
        filtroMaquina: String(req.query.maquina || '').trim() || undefined,
        dataInicio: String(req.query.dataInicio || '').trim() || undefined,
        dataFim: String(req.query.dataFim || '').trim() || undefined,
      });
      return res.json({ items });
    }
  );

  const buildSaudeInfo = (db: ReturnType<typeof getDb>) => {
    const dbSizeBytes = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
    const walPath = `${DB_PATH}-wal`;
    const walSizeBytes = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;

    const desenhosBytesRow = db
      .prepare('SELECT COALESCE(SUM(tamanho_bytes), 0) AS total FROM desenhos_anexos')
      .get() as { total: number };
    const backupsBytesRow = db
      .prepare('SELECT COALESCE(SUM(tamanho_bytes), 0) AS total FROM backups_historico')
      .get() as { total: number };

    const totalOrdens = Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM ordens_producao').get() as { cnt: number }).cnt
    );
    const totalApontamentos = Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM apontamentos_mes').get() as { cnt: number }).cnt
    );
    const totalParadas = Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM paradas_maquina').get() as { cnt: number }).cnt
    );
    const totalAuditoria = Number(
      (db.prepare('SELECT COUNT(*) AS cnt FROM logs_auditoria').get() as { cnt: number }).cnt
    );

    const paramRows = db
      .prepare('SELECT chave, valor FROM parametros_sistema')
      .all() as Array<{ chave: string; valor: string }>;
    const pMap = new Map(paramRows.map((p) => [p.chave, p.valor]));
    const retencaoBackupDias = Math.max(
      1,
      Math.min(365, Number(pMap.get('retencao_backup_dias') || 30))
    );
    const oeeMetaPadrao = Math.max(1, Math.min(100, Number(pMap.get('oee_meta_padrao') || 85)));

    const backupRows = db
      .prepare('SELECT * FROM backups_historico ORDER BY id DESC LIMIT 50')
      .all() as Array<Record<string, unknown>>;
    const backups = backupRows.map((b) => ({
      id: Number(b.id),
      arquivoNome: String(b.arquivo_nome),
      tamanhoBytes: Number(b.tamanho_bytes),
      tipo: String(b.tipo) as 'automatico' | 'manual',
      criadoPor: String(b.criado_por),
      criadoEm: String(b.criado_em),
    }));

    const ultimoBackupEm = backups[0]?.criadoEm || null;
    const horasDesdeUltimoBackup = ultimoBackupEm
      ? Math.round(((Date.now() - Date.parse(ultimoBackupEm)) / 3600000) * 10) / 10
      : null;
    const alertaSemBackup24h =
      ultimoBackupEm === null || (horasDesdeUltimoBackup !== null && horasDesdeUltimoBackup >= 24);

    return {
      dbSizeBytes,
      walSizeBytes,
      desenhosBytes: Number(desenhosBytesRow.total || 0),
      backupsTotalBytes: Number(backupsBytesRow.total || 0),
      totalOrdens,
      totalApontamentos,
      totalParadas,
      totalAuditoria,
      uptimeSeconds: Math.floor(process.uptime()),
      ultimoBackupEm,
      horasDesdeUltimoBackup,
      alertaSemBackup24h,
      retencaoBackupDias,
      oeeMetaPadrao,
      backups,
    };
  };

  router.get(
    '/sistema/saude',
    requireAuth(['admin', 'producao']),
    (_req, res) => {
      const db = getDb();
      return res.json(buildSaudeInfo(db));
    }
  );

  router.post(
    '/sistema/backup-automatico',
    requireAuth(['admin']),
    (req: AuthenticatedRequest, res) => {
      const tipo = req.body?.tipo === 'automatico' ? 'automatico' : 'manual';
      const db = getDb();
      const stamp = new Date()
        .toISOString()
        .replace(/[-:T]/g, '')
        .slice(0, 15);
      const fileName = `fabrica_pro_${stamp}_${crypto.randomUUID().slice(0, 6)}.db`;
      const targetPath = path.resolve(BACKUPS_DIR, fileName);

      if (!targetPath.startsWith(BACKUPS_DIR + path.sep)) {
        return sendApiError(res, 400, 'CAMINHO_INVALIDO', 'Caminho de backup inválido.');
      }

      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      fs.copyFileSync(DB_PATH, targetPath);
      const tamanhoBytes = fs.statSync(targetPath).size;

      const retRow = db
        .prepare("SELECT valor FROM parametros_sistema WHERE chave = 'retencao_backup_dias'")
        .get() as { valor?: string } | undefined;
      const retencaoDias = Math.max(1, Math.min(365, Number(retRow?.valor || 30)));
      const cutoffIso = new Date(Date.now() - retencaoDias * 86400000).toISOString();

      const oldBackups = db
        .prepare('SELECT id, arquivo_nome FROM backups_historico WHERE criado_em < ?')
        .all(cutoffIso) as Array<{ id: number; arquivo_nome: string }>;

      withTransactionSync(db, () => {
        db.prepare(
          'INSERT INTO backups_historico (arquivo_nome, tamanho_bytes, tipo, criado_por, criado_em) VALUES (?, ?, ?, ?, ?)'
        ).run(fileName, tamanhoBytes, tipo, req.user!.name, utcNowIso());

        if (oldBackups.length > 0) {
          db.prepare('DELETE FROM backups_historico WHERE criado_em < ?').run(cutoffIso);
        }

        appendAudit(
          db,
          req.user!.name,
          'Backup Físico SQLite Gerado',
          `Arquivo: ${fileName} (${Math.round(tamanhoBytes / 1024)} KB) | Retenção: ${retencaoDias}d`
        );
      });

      for (const old of oldBackups) {
        const oldPath = path.resolve(BACKUPS_DIR, path.basename(old.arquivo_nome));
        if (oldPath.startsWith(BACKUPS_DIR + path.sep) && fs.existsSync(oldPath)) {
          try {
            fs.unlinkSync(oldPath);
          } catch {
            // ignore unlink cleanup error
          }
        }
      }

      return res.status(201).json({
        ok: true,
        saude: buildSaudeInfo(db),
        notifications: [
          {
            mensagem: `Backup físico "${fileName}" gerado no servidor (${Math.round(tamanhoBytes / 1024)} KB)!`,
            tipo: 'success',
          },
        ],
      });
    }
  );

  router.get('/sistema/backups/:id/download', requireAuth(['admin']), (req, res) => {
    const id = toNonNegInt(req.params.id, 0);
    const db = getDb();
    const row = db
      .prepare('SELECT arquivo_nome FROM backups_historico WHERE id = ?')
      .get(id) as { arquivo_nome: string } | undefined;
    if (!row) {
      return sendApiError(res, 404, 'BACKUP_NAO_ENCONTRADO', 'Backup não encontrado.');
    }
    const safeName = path.basename(row.arquivo_nome);
    const resolved = path.resolve(BACKUPS_DIR, safeName);
    if (!resolved.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return sendApiError(res, 404, 'ARQUIVO_BACKUP_AUSENTE', 'Arquivo físico de backup ausente.');
    }

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    return res.sendFile(resolved);
  });

  router.post('/sistema/reset', requireAuth(['admin']), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const desenhosPaths = db
      .prepare('SELECT caminho_disco FROM desenhos_anexos')
      .all() as Array<{ caminho_disco: string }>;
    const snapshot = withTransactionSync(db, () => {
      const tables = [
        'desenhos_anexos',
        'logs_auditoria',
        'paradas_maquina',
        'apontamentos_mes',
        'op_reservas_material',
        'op_etapas',
        'ordens_producao',
        'ordens_servico',
        'inspecoes_qualidade',
        'bom_itens',
        'boms',
        'roteiro_operacoes',
        'roteiro_componentes',
        'roteiros',
        'materiais_estoque',
        'centros_trabalho',
        'produtos',
        'operadores_mes',
      ];
      for (const t of tables) {
        db.prepare(`DELETE FROM ${t}`).run();
      }
      seedInitialData(db);
      appendAudit(
        db,
        req.user!.name,
        'Reset de Dados',
        'Padrões de fábrica restabelecidos no SQLite'
      );
      return buildFullSnapshot(db);
    });

    for (const d of desenhosPaths) {
      const resolved = path.resolve(UPLOADS_DESENHOS_DIR, path.basename(d.caminho_disco));
      if (resolved.startsWith(UPLOADS_DESENHOS_DIR + path.sep) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // ignore
        }
      }
    }

    publishAndonEvent('sistema_reset', {});
    return res.json({
      ok: true,
      data: snapshot,
      notifications: [
        { mensagem: 'Dados restaurados para os valores padrão de fábrica!', tipo: 'warning' },
      ],
    });
  });

  return router;
};
