import { Router } from 'express';
import type { Response } from 'express';
import { round3 } from '../src/domain/formatters.ts';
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
  buildFullSnapshot,
  getDb,
  seedInitialData,
  todayDateStr,
  utcNowIso,
  withTransactionSync,
} from './sqliteDb.ts';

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
      "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0) + COALESCE(refugo, 0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido' AND id != ?"
    )
    .get(opId, numeroEtapa, apontamentoId) as { total: number };
  const jaConcluido = Number(jaConcluidoRow.total || 0);

  if (idx <= 0) {
    return {
      maximo: Math.max(0, qtdOp - jaConcluido),
      origem: `Meta da OP (${qtdOp} peças)`,
      etapaAnteriorNumero: null,
    };
  }

  const ant = etapas[idx - 1];
  const boasAntRow = db
    .prepare(
      "SELECT COALESCE(SUM(COALESCE(qtd_boas, 0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido'"
    )
    .get(opId, ant.numero_etapa) as { total: number };
  const boasAnt = Number(boasAntRow.total || 0);

  const limite =
    ant.status_execucao === 'Concluída' || boasAnt > 0
      ? Math.max(0, boasAnt - jaConcluido)
      : Math.max(0, qtdOp - jaConcluido);

  return {
    maximo: limite,
    origem:
      boasAnt > 0
        ? `Peças Boas Aprovadas na Etapa ${ant.numero_etapa} (${boasAnt} peças)`
        : `Lote da OP em Fluxo Contínuo (${qtdOp} peças)`,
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
        }
      | undefined;

    if (!row || !verifyPassword(password, row.password_hash)) {
      return sendApiError(res, 401, 'INVALID_CREDENTIALS', 'Usuário ou senha inválidos.');
    }

    const user = {
      username: row.username,
      name: row.name,
      role: row.role,
      matricula: row.matricula,
      turno: row.turno,
    };
    return res.json({ accessToken: issueJwt(user), user });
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
        'SELECT username, name, matricula, role, turno, ativo, created_at FROM usuarios ORDER BY created_at'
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
              message: `⛔ Máquina ${codigoMaquina} está parada no momento por: ${parada.motivo}! Retome a máquina antes de apontar.`,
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
              message: `⛔ Máquina ${codigoMaquina} já está ocupada na OP ${ocupada.op_id} (Etapa ${ocupada.numero_etapa} - Operador: ${ocupada.operador_nome})!`,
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
            .prepare('SELECT id, status FROM ordens_producao WHERE id = ?')
            .get(numOp) as { id: string; status: string } | undefined;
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
              message: `⛔ A Etapa ${numeroEtapa} (${etapaAtual.descricao_etapa}) já está 100% concluída com saldo residual zero!`,
            };
          }

          if (idx > 0 && etapas[idx - 1].status_execucao === 'Pendente') {
            const ant = etapas[idx - 1];
            throw {
              status: 409,
              code: 'MES_FLUXO_BLOQUEADO',
              message: `⛔ Etapa ${numeroEtapa} Bloqueada: A Etapa anterior ${ant.numero_etapa} (${ant.descricao_etapa}) ainda está 'Pendente'. Inicie a etapa anterior antes de iniciar esta etapa!`,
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
          mensagem: `▶️ Operador ${opNome} iniciou Etapa ${numeroEtapa} da OP ${numOp} em ${codigoMaquina}`,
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
          '⛔ Quantidades de peças boas e refugos não podem ser negativas.'
        );
      }
      if (qtdBoas === 0 && refugo === 0) {
        return sendApiError(
          res,
          400,
          'MES_QTD_ZERO',
          '⚠️ Informe ao menos 1 peça boa aprovada ou 1 refugo.'
        );
      }
      if (refugo > 0 && !motivoRefugo) {
        return sendApiError(
          res,
          422,
          'MES_REFUGO_SEM_MOTIVO',
          '⚠️ Motivo do refugo é obrigatório para garantir o controle de qualidade e rastreabilidade.'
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
              message: `⛔ Apontamento Bloqueado: Quantidade informada (${totalAgora}) excede o saldo disponível (${maximo} peças) — ${origem}.`,
            };
          }

          const op = db
            .prepare('SELECT * FROM ordens_producao WHERE id = ?')
            .get(ap.op_id) as {
            id: string;
            produto: string;
            produto_id: number | null;
            progresso: number;
            status: string;
            etapa_atual: string | null;
          };
          const etapas = db
            .prepare('SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa')
            .all(ap.op_id) as Array<{
            id: number;
            numero_etapa: number;
            saldo_residual: number;
            status_execucao: string;
          }>;
          const etapaIdx = etapas.findIndex((e) => Number(e.numero_etapa) === Number(ap.numero_etapa));
          const isPrimeira = etapaIdx === 0;
          const isUltima = etapaIdx === etapas.length - 1;
          const etapaUnica = etapas.length <= 1;

          // Backflush Ponto de Uso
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

          const baixas: Array<{ materialId: number; nome: string; qtd: number; unidade: string }> = [];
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
              db.prepare(
                'UPDATE materiais_estoque SET quantidade = ?, reservado = ? WHERE id = ?'
              ).run(novaQtd, novoRes, mat.id);
              db.prepare(
                'UPDATE op_reservas_material SET quantidade_reservada = MAX(0, ROUND(quantidade_reservada - ?, 3)) WHERE op_id = ? AND material_id = ?'
              ).run(qtdConsumir, op.id, mat.id);
            }
          }

          // Entrada em Produtos Acabados ao fechar última etapa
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
            db.prepare(
              'UPDATE op_etapas SET saldo_residual = ?, status_execucao = ? WHERE id = ?'
            ).run(novoSaldo, novoStatusEt, etRow.id);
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

          db.prepare(
            "UPDATE apontamentos_mes SET qtd_boas = ?, refugo = ?, motivo_refugo = ?, data_hora_fim = ?, status = 'Concluido' WHERE id = ?"
          ).run(qtdBoas, refugo, motivoRefugo, utcNowIso(), apontamentoId);

          appendAudit(
            db,
            req.user!.name,
            'Apontamento Finalizado (MES)',
            `OP ${ap.op_id} | Etapa ${ap.numero_etapa} | Boas: ${qtdBoas} | Refugo: ${refugo}${motivoRefugo ? ` (Motivo: ${motivoRefugo})` : ''} | Operador: ${opNome}`
          );

          const notifications = [
            {
              mensagem: `✅ Apontamento concluído: ${qtdBoas} peças boas e ${refugo} refugo(s) apontados na OP ${ap.op_id}!`,
              tipo: 'success',
            },
          ];
          if (baixas.length > 0) {
            const resumo = baixas.map((b) => `${b.qtd} ${b.unidade} de ${b.nome}`).join(', ');
            notifications.push({
              mensagem: `📦 Baixa Automática de Estoque (Backflush): ${resumo} baixados do almoxarifado!`,
              tipo: 'success',
            });
            appendAudit(
              db,
              req.user!.name,
              'Baixa Automática (Backflush)',
              `OP ${ap.op_id} | Etapa ${ap.numero_etapa} | Insumos consumidos: ${resumo}`
            );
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
        notifications: [{ mensagem: `🚨 Parada acionada em ${codigoMaquina}: ${motivo}`, tipo: 'error' }],
      });
    }
  );

  router.post(
    '/paradas/:id/retomar',
    requireAuth(['admin', 'engenheiro', 'producao', 'operador']),
    (req: AuthenticatedRequest, res) => {
      const idParada = toNonNegInt(req.params.id, 0);
      const opNome = String(req.body?.operadorNome || req.user!.name).trim();
      const db = getDb();

      const parada = db
        .prepare('SELECT id, codigo_maquina FROM paradas_maquina WHERE id = ?')
        .get(idParada) as { id: number; codigo_maquina: string } | undefined;
      if (!parada) {
        return sendApiError(res, 404, 'PARADA_NAO_ENCONTRADA', 'Registro de parada não encontrado.');
      }

      const snapshot = withTransactionSync(db, () => {
        db.prepare(
          "UPDATE paradas_maquina SET status = 'Encerrada', data_hora_fim = ? WHERE id = ?"
        ).run(utcNowIso(), idParada);
        db.prepare(
          "UPDATE centros_trabalho SET status = 'ativo', status_operacional = 'Ativa' WHERE codigo = ?"
        ).run(parada.codigo_maquina);
        appendAudit(
          db,
          req.user!.name,
          'Parada Encerrada / Retomada',
          `Máquina: ${parada.codigo_maquina} restabelecida por ${opNome}`
        );
        return buildFullSnapshot(db);
      });

      publishAndonEvent('parada_retomada', { codigoMaquina: parada.codigo_maquina });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          {
            mensagem: `🔧 Produção retomada com sucesso na máquina ${parada.codigo_maquina}!`,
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

      if (!produto) {
        return sendApiError(res, 400, 'PRODUTO_OBRIGATORIO', 'Informe o produto da OP.');
      }

      const db = getDb();
      if (opId) {
        const ant = db
          .prepare('SELECT * FROM ordens_producao WHERE id = ?')
          .get(opId) as { id: string; status: string; progresso: number } | undefined;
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
          for (const et of etapas) {
            const procRow = db
              .prepare(
                "SELECT COALESCE(SUM(COALESCE(qtd_boas,0)+COALESCE(refugo,0)), 0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido'"
              )
              .get(opId, et.numero_etapa) as { total: number };
            const proc = Number(procRow.total || 0);
            const novoSaldo = Math.max(0, quantidade - proc);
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
                "SELECT COALESCE(SUM(COALESCE(qtd_boas,0)),0) AS total FROM apontamentos_mes WHERE op_id = ? AND numero_etapa = ? AND status = 'Concluido'"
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
             SET produto=?, produto_id=?, serie=?, quantidade=?, data_inicio=?, previsao_entrega=?, status=?, progresso=?, operador=?, prioridade=?, observacoes=?, status_estoque=?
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
                ? `🔄 Lote da OP ${opId} alterado para ${quantidade} un. Status reaberto para PRODUÇÃO e progresso recalculado para ${out.progressoFinal}%!`
                : `✏️ Ordem de Produção ${opId} atualizada com sucesso!`,
              tipo: out.houveReabertura ? 'warning' : 'success',
            },
          ],
        });
      }

      // Criar nova OP
      const created = withTransactionSync(db, () => {
        const idsRows = db
          .prepare('SELECT id FROM ordens_producao')
          .all() as Array<{ id: string }>;
        const maxNum = idsRows.reduce((acc, r) => {
          const n = parseInt(String(r.id).replace(/\D/g, ''), 10) || 0;
          return Math.max(acc, n);
        }, 0);
        const nextNum = maxNum + 1;
        const novoId = `OP-${String(nextNum).padStart(3, '0')}`;

        db.prepare(
          `INSERT INTO ordens_producao
           (id, produto, produto_id, numero_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, status_estoque)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          novoId,
          produto,
          produtoId,
          `DES-${String(nextNum).padStart(3, '0')}`,
          serie,
          quantidade,
          dataInicio,
          previsaoEntrega,
          status,
          status === 'concluido' ? 100 : 0,
          operador,
          prioridade,
          observacoes,
          statusEstoque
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
        for (const r of reservas) {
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

        appendAudit(
          db,
          req.user!.name,
          'Nova OP Criada & Matéria-Prima Reservada',
          `${novoId} - ${produto} (${quantidade} un) | Status Estoque: ${statusEstoque}`
        );

        return { novoId, snapshot: buildFullSnapshot(db) };
      });

      publishAndonEvent('ordem_criada', { opId: created.novoId });
      return res.status(201).json({
        ok: true,
        data: created.snapshot,
        notifications: [
          {
            mensagem: `✅ Nova OP ${created.novoId} criada! ${statusEstoque === 'Liberado' ? 'Insumos 100% reservados no estoque.' : '⚠️ Alerta: Pendente de matéria-prima no almoxarifado.'}`,
            tipo: statusEstoque === 'Liberado' ? 'success' : 'warning',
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
          { mensagem: `⏩ Ordem ${id} avançou para ${novoProg}% (${novoStatus})`, tipo: 'success' },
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
        notifications: [{ mensagem: `🎉 Ordem ${id} concluída com sucesso!`, tipo: 'success' }],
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
            mensagem: `📋 Ordem ${id} movida para ${novoStatus.toUpperCase()}`,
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
        const resRows = db
          .prepare('SELECT material_id, quantidade_reservada FROM op_reservas_material WHERE op_id = ?')
          .all(opId) as Array<{ material_id: number; quantidade_reservada: number }>;
        for (const r of resRows) {
          if (Number(r.quantidade_reservada) > 0) {
            db.prepare(
              'UPDATE materiais_estoque SET reservado = MAX(0, ROUND(reservado - ?, 3)) WHERE id = ?'
            ).run(Number(r.quantidade_reservada), r.material_id);
          }
        }
        db.prepare('DELETE FROM ordens_producao WHERE id = ?').run(opId);
        appendAudit(db, req.user!.name, 'OP Excluída', `${opId} - ${op.produto}`);
        return buildFullSnapshot(db);
      });

      publishAndonEvent('ordem_excluida', { opId });
      return res.json({
        ok: true,
        data: snapshot,
        notifications: [
          { mensagem: `🗑️ Ordem ${opId} excluída e reservas liberadas!`, tipo: 'warning' },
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
            { mensagem: `✏️ Ordem de Serviço ${osId} atualizada!`, tipo: 'success' },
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
          { mensagem: `✅ Nova OS ${created.novoId} gerada para ${cliente}!`, tipo: 'success' },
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
        notifications: [{ mensagem: `🗑️ OS ${id} excluída!`, tipo: 'warning' }],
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
      const spec = String(body.spec || '').trim();

      if (!nome || !codigo) {
        return sendApiError(res, 400, 'PRODUTO_INVALIDO', 'Nome e código são obrigatórios.');
      }

      const db = getDb();
      if (id) {
        const snapshot = withTransactionSync(db, () => {
          db.prepare(
            'UPDATE produtos SET nome = ?, codigo = ?, categoria = ?, spec = ? WHERE id = ?'
          ).run(nome, codigo, categoria, spec, id);
          appendAudit(db, req.user!.name, 'Produto Atualizado', `${nome} (${codigo})`);
          return buildFullSnapshot(db);
        });
        return res.json({
          ok: true,
          data: snapshot,
          notifications: [
            { mensagem: `✏️ Produto "${nome}" atualizado no catálogo!`, tipo: 'success' },
          ],
        });
      }

      const snapshot = withTransactionSync(db, () => {
        const info = db
          .prepare(
            'INSERT INTO produtos (nome, codigo, numero_desenho, categoria, spec, ativo) VALUES (?, ?, ?, ?, ?, 1)'
          )
          .run(nome, codigo, 'DES-000', categoria, spec);
        const newId = Number(info.lastInsertRowid);
        db.prepare('UPDATE produtos SET numero_desenho = ? WHERE id = ?').run(
          `DES-${String(newId).padStart(3, '0')}`,
          newId
        );
        appendAudit(db, req.user!.name, 'Novo Produto Cadastrado', `${nome} (${codigo})`);
        return buildFullSnapshot(db);
      });

      return res.status(201).json({
        ok: true,
        data: snapshot,
        notifications: [
          { mensagem: `✅ Produto "${nome}" cadastrado com sucesso!`, tipo: 'success' },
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
          { mensagem: `🗑️ Produto "${prod.nome}" excluído do catálogo!`, tipo: 'warning' },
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
        notifications: [{ mensagem: `✅ Roteiro criado para "${produtoNome}"!`, tipo: 'success' }],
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
        notifications: [{ mensagem: '🗑️ Roteiro do produto excluído!', tipo: 'warning' }],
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
          { mensagem: `✅ Componente "${nomeComponente}" adicionado ao roteiro!`, tipo: 'success' },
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
        notifications: [{ mensagem: '🗑️ Componente excluído do roteiro!', tipo: 'warning' }],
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
        notifications: [{ mensagem: `⚙️ Operação "${titulo}" salva no roteiro!`, tipo: 'success' }],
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
        notifications: [{ mensagem: '🗑️ Operação excluída do roteiro!', tipo: 'warning' }],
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
           (bom_id, material_id, material_nome, tipo_consumo, nome_peca, medida_mm, perda_corte_mm, qtd_pecas_por_produto, quantidade_por_unidade, unidade)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const it of itens) {
          insItem.run(
            bomId,
            it.materialId ? Number(it.materialId) : null,
            String(it.materialNome || ''),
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
              ? `✏️ Estrutura BoM de "${nome}" atualizada!`
              : `✅ BoM criada para "${nome}"!`,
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
        notifications: [{ mensagem: '🗑️ BoM excluída!', tipo: 'warning' }],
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
      const capacidade = Math.max(1, toNonNegInt(body.capacidade, 10));
      const eficiencia = Math.min(100, Math.max(1, toNonNegInt(body.eficiencia, 90)));
      const operador = String(body.operador || '').trim();

      if (!nome) {
        return sendApiError(res, 400, 'CENTRO_INVALIDO', 'Informe o nome do centro de trabalho.');
      }

      const db = getDb();
      if (id) {
        const snapshot = withTransactionSync(db, () => {
          db.prepare(
            'UPDATE centros_trabalho SET nome=?, capacidade=?, eficiencia=?, operador_padrao=? WHERE id=?'
          ).run(nome, capacidade, eficiencia, operador, id);
          appendAudit(db, req.user!.name, 'Centro Atualizado', nome);
          return buildFullSnapshot(db);
        });
        return res.json({
          ok: true,
          data: snapshot,
          notifications: [{ mensagem: `✏️ Centro "${nome}" atualizado!`, tipo: 'success' }],
        });
      }

      const created = withTransactionSync(db, () => {
        const cntRow = db
          .prepare('SELECT COUNT(*) AS cnt FROM centros_trabalho')
          .get() as { cnt: number };
        const codigo = `M-${String(Number(cntRow.cnt) + 1).padStart(2, '0')}`;
        db.prepare(
          "INSERT INTO centros_trabalho (codigo, nome, capacidade, eficiencia, operador_padrao, status, status_operacional) VALUES (?, ?, ?, ?, ?, 'ativo', 'Ativa')"
        ).run(codigo, nome, capacidade, eficiencia, operador);
        appendAudit(db, req.user!.name, 'Centro Criado', `${codigo} - ${nome}`);
        return { codigo, snapshot: buildFullSnapshot(db) };
      });

      publishAndonEvent('centro_criado', { codigo: created.codigo });
      return res.status(201).json({
        ok: true,
        data: created.snapshot,
        notifications: [
          {
            mensagem: `✅ Novo centro "${nome}" cadastrado com código ${created.codigo}!`,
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
        notifications: [{ mensagem: '🗑️ Centro excluído!', tipo: 'warning' }],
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
              ? '✏️ Laudo de inspeção atualizado!'
              : `✅ Nova inspeção registrada (${resultado})!`,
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
        notifications: [{ mensagem: '🗑️ Inspeção excluída!', tipo: 'warning' }],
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
              ? `✏️ Item "${nome}" atualizado no estoque!`
              : `✅ Material "${nome}" adicionado ao almoxarifado!`,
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
              mensagem: `📊 ${tipo === 'entrada' ? 'Entrada' : 'Saída'} de ${quantidade} ${result.unidade} de "${result.nome}" registrada!`,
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
        notifications: [{ mensagem: '🗑️ Material excluído!', tipo: 'warning' }],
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
      notifications: [{ mensagem: '🗑️ Histórico de auditoria limpo!', tipo: 'warning' }],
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
          '❌ Arquivo de backup inválido ou corrompido!'
        );
      }

      if (!parsed || typeof parsed !== 'object') {
        return sendApiError(
          res,
          400,
          'BACKUP_INVALIDO',
          '❌ Estrutura de backup inválida!'
        );
      }

      const db = getDb();
      const snapshot = withTransactionSync(db, () => {
        const tables = [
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
          'INSERT OR IGNORE INTO produtos (id, nome, codigo, numero_desenho, categoria, spec, ativo) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        for (const p of produtos as Array<Record<string, unknown>>) {
          insProd.run(
            Number(p.id),
            String(p.nome),
            String(p.codigo),
            p.numeroDesenho ? String(p.numeroDesenho) : null,
            p.categoria ? String(p.categoria) : null,
            p.spec ? String(p.spec) : null,
            p.ativo === false ? 0 : 1
          );
        }

        const centros = Array.isArray(parsed.centros) ? parsed.centros : [];
        const insCent = db.prepare(
          'INSERT OR IGNORE INTO centros_trabalho (id, codigo, nome, capacidade, eficiencia, operador_padrao, status, status_operacional) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        for (const c of centros as Array<Record<string, unknown>>) {
          insCent.run(
            Number(c.id),
            String(c.codigo),
            String(c.nome),
            Number(c.capacidade || 10),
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
          'INSERT INTO bom_itens (bom_id, material_id, material_nome, tipo_consumo, nome_peca, medida_mm, perda_corte_mm, qtd_pecas_por_produto, quantidade_por_unidade, unidade) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
          'INSERT OR IGNORE INTO ordens_producao (id, produto, produto_id, numero_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, etapa_atual, status_estoque) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
            String(op.statusEstoque || 'Liberado')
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
          'INSERT OR IGNORE INTO apontamentos_mes (id, op_id, numero_etapa, descricao_etapa, operador_matricula, operador_nome, codigo_maquina, qtd_boas, refugo, motivo_refugo, data_hora_inicio, data_hora_fim, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
            String(a.status || 'Concluido')
          );
        }

        const paradas = Array.isArray(parsed.paradas) ? parsed.paradas : [];
        const insPar = db.prepare(
          'INSERT OR IGNORE INTO paradas_maquina (id, codigo_maquina, operador_matricula, operador_nome, motivo, status, data_hora_inicio, data_hora_fim, observacoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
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
            p.observacoes ? String(p.observacoes) : null
          );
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
        notifications: [{ mensagem: '🎉 Backup importado para SQLite com sucesso!', tipo: 'success' }],
      });
    }
  );

  router.post('/sistema/reset', requireAuth(['admin']), (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const snapshot = withTransactionSync(db, () => {
      const tables = [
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

    publishAndonEvent('sistema_reset', {});
    return res.json({
      ok: true,
      data: snapshot,
      notifications: [
        { mensagem: '🔄 Dados restaurados para os valores padrão de fábrica!', tipo: 'warning' },
      ],
    });
  });

  return router;
};
