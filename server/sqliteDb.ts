import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { round3 } from '../src/domain/formatters.ts';
import {
  AUDIT_INICIAL,
  BOMS_INICIAIS,
  CENTROS_INICIAIS,
  INSPECOES_INICIAIS,
  MATERIAIS_INICIAIS,
  OPERADORES_INICIAIS,
  ORDENS_INICIAIS,
  ORDENS_SERVICO_INICIAIS,
  PRODUTOS_INICIAIS,
  ROTEIROS_INICIAIS,
} from '../src/services/defaultSeed.ts';

// FABRICA_DATA_DIR permite apontar para outra pasta (usado pelos testes automáticos).
const DATA_DIR = path.resolve(process.env.FABRICA_DATA_DIR || path.resolve(process.cwd(), 'data'));
export const DB_PATH = path.resolve(DATA_DIR, 'fabrica_pro.db');
export const BACKUPS_DIR = path.resolve(DATA_DIR, 'backups');
export const UPLOADS_DESENHOS_ROOT = path.resolve(DATA_DIR, 'uploads', 'desenhos');
const SCHEMA_PATH = path.resolve(process.cwd(), 'backend', 'schema.sql');

if (!DB_PATH.startsWith(DATA_DIR + path.sep)) {
  throw new Error('Caminho de banco de dados inválido.');
}

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DESENHOS_ROOT, { recursive: true });

let _db: DatabaseSync | null = null;

export const utcNowIso = (): string => new Date().toISOString();
export const todayDateStr = (): string => new Date().toISOString().split('T')[0];

export const ensureSchemaMigrations = (db: DatabaseSync): void => {
  const hasColumn = (table: string, column: string): boolean => {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return rows.some((r) => r.name === column);
  };

  if (!hasColumn('produtos', 'tipo_item')) {
    db.exec("ALTER TABLE produtos ADD COLUMN tipo_item TEXT NOT NULL DEFAULT 'acabado';");
  }
  if (!hasColumn('produtos', 'revisao_desenho')) {
    db.exec("ALTER TABLE produtos ADD COLUMN revisao_desenho TEXT NOT NULL DEFAULT 'A';");
  }
  if (!hasColumn('ordens_producao', 'revisao_desenho')) {
    db.exec('ALTER TABLE ordens_producao ADD COLUMN revisao_desenho TEXT;');
  }
  if (!hasColumn('centros_trabalho', 'capacidade_horas_dia')) {
    db.exec('ALTER TABLE centros_trabalho ADD COLUMN capacidade_horas_dia REAL NOT NULL DEFAULT 8.0;');
  }
  if (!hasColumn('bom_itens', 'componente_produto_id')) {
    db.exec('ALTER TABLE bom_itens ADD COLUMN componente_produto_id INTEGER;');
  }
  if (!hasColumn('bom_itens', 'componente_produto_nome')) {
    db.exec('ALTER TABLE bom_itens ADD COLUMN componente_produto_nome TEXT;');
  }
  if (!hasColumn('ordens_producao', 'op_pai_id')) {
    db.exec('ALTER TABLE ordens_producao ADD COLUMN op_pai_id TEXT;');
  }
  if (!hasColumn('ordens_producao', 'tipo_op')) {
    db.exec("ALTER TABLE ordens_producao ADD COLUMN tipo_op TEXT NOT NULL DEFAULT 'padrao';");
  }
  if (!hasColumn('ordens_producao', 'modo_liberacao_montagem')) {
    db.exec("ALTER TABLE ordens_producao ADD COLUMN modo_liberacao_montagem TEXT NOT NULL DEFAULT 'jogo_completo';");
  }
  if (!hasColumn('apontamentos_mes', 'validacao_status')) {
    db.exec("ALTER TABLE apontamentos_mes ADD COLUMN validacao_status TEXT NOT NULL DEFAULT 'Aprovado';");
  }
  if (!hasColumn('apontamentos_mes', 'fechado_automaticamente')) {
    db.exec('ALTER TABLE apontamentos_mes ADD COLUMN fechado_automaticamente INTEGER NOT NULL DEFAULT 0;');
  }
  if (!hasColumn('apontamentos_mes', 'validado_por')) {
    db.exec('ALTER TABLE apontamentos_mes ADD COLUMN validado_por TEXT;');
  }
  if (!hasColumn('apontamentos_mes', 'validado_em')) {
    db.exec('ALTER TABLE apontamentos_mes ADD COLUMN validado_em TEXT;');
  }
  if (!hasColumn('apontamentos_mes', 'justificativa_supervisor')) {
    db.exec('ALTER TABLE apontamentos_mes ADD COLUMN justificativa_supervisor TEXT;');
  }
  if (!hasColumn('paradas_maquina', 'comentario_retomada')) {
    db.exec('ALTER TABLE paradas_maquina ADD COLUMN comentario_retomada TEXT;');
  }
  if (!hasColumn('usuarios', 'trocar_senha_proximo_acesso')) {
    db.exec('ALTER TABLE usuarios ADD COLUMN trocar_senha_proximo_acesso INTEGER NOT NULL DEFAULT 0;');
  }
  if (!hasColumn('usuarios', 'tentativas_falhas')) {
    db.exec('ALTER TABLE usuarios ADD COLUMN tentativas_falhas INTEGER NOT NULL DEFAULT 0;');
  }
  if (!hasColumn('usuarios', 'bloqueado_ate')) {
    db.exec('ALTER TABLE usuarios ADD COLUMN bloqueado_ate TEXT;');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS desenhos_anexos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
      op_id TEXT,
      nome_arquivo TEXT NOT NULL,
      mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/png', 'image/jpeg')),
      tamanho_bytes INTEGER NOT NULL,
      caminho_disco TEXT NOT NULL,
      enviado_por TEXT NOT NULL,
      criado_em TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS parametros_sistema (
      chave TEXT PRIMARY KEY,
      valor TEXT NOT NULL,
      atualizado_em TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS backups_historico (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      arquivo_nome TEXT NOT NULL,
      tamanho_bytes INTEGER NOT NULL,
      tipo TEXT NOT NULL CHECK (tipo IN ('automatico', 'manual')),
      criado_por TEXT NOT NULL,
      criado_em TEXT NOT NULL
    );
  `);
  db.exec('CREATE INDEX IF NOT EXISTS idx_ordens_pai ON ordens_producao(op_pai_id);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_apontamentos_validacao ON apontamentos_mes(validacao_status, status);');
  db.exec('CREATE INDEX IF NOT EXISTS idx_desenhos_prod ON desenhos_anexos(produto_id, op_id);');

  const now = utcNowIso();
  const insParam = db.prepare(
    'INSERT OR IGNORE INTO parametros_sistema (chave, valor, atualizado_em) VALUES (?, ?, ?)'
  );
  insParam.run('fim_turno', '22:00', now);
  insParam.run('comentario_parada_min', '15', now);
  insParam.run('oee_meta_padrao', '85', now);
  insParam.run('retencao_backup_dias', '30', now);
};

export const getDb = (): DatabaseSync => {
  if (_db) return _db;
  const db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  db.exec(schemaSql);
  ensureSchemaMigrations(db);
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM produtos').get() as { cnt: number };
  if (countRow.cnt === 0) {
    withTransactionSync(db, () => seedInitialData(db));
  }
  _db = db;
  return db;
};

export const withTransactionSync = <T>(db: DatabaseSync, fn: () => T): T => {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const res = fn();
    db.exec('COMMIT;');
    return res;
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
};

export const appendAudit = (
  db: DatabaseSync,
  usuario: string,
  acao: string,
  detalhes: string
): void => {
  db.prepare(
    'INSERT INTO logs_auditoria (usuario, acao, detalhes, data) VALUES (?, ?, ?, ?)'
  ).run(usuario, acao, detalhes, utcNowIso());
};

export const seedInitialData = (db: DatabaseSync): void => {
  // Dados de exemplo do Cilindro CH-100x60 (fonte única: src/services/defaultSeed.ts).
  const insOperadorMes = db.prepare(
    'INSERT OR IGNORE INTO operadores_mes (matricula, nome, turno, ativo) VALUES (?, ?, ?, 1)'
  );
  for (const o of OPERADORES_INICIAIS) insOperadorMes.run(o.matricula, o.nome, o.turno);

  const insProd = db.prepare(
    'INSERT INTO produtos (id, nome, codigo, numero_desenho, revisao_desenho, categoria, tipo_item, spec, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)'
  );
  for (const p of PRODUTOS_INICIAIS) {
    insProd.run(p.id, p.nome, p.codigo, p.numeroDesenho ?? null, p.revisaoDesenho ?? 'A', p.categoria ?? null, p.tipoItem ?? 'acabado', p.spec ?? null);
  }

  const insCentro = db.prepare(
    'INSERT INTO centros_trabalho (id, codigo, nome, capacidade, capacidade_horas_dia, eficiencia, operador_padrao, status, status_operacional) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const c of CENTROS_INICIAIS) {
    insCentro.run(c.id, c.codigo, c.nome, c.capacidade, c.capacidadeHorasDia ?? 8, c.eficiencia, c.operador, c.status, c.statusOperacional ?? 'Ativa');
  }

  const insMat = db.prepare(
    'INSERT INTO materiais_estoque (id, nome, categoria, quantidade, minimo, localizacao, unidade, reservado, comprimento_barra_padrao) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const m of MATERIAIS_INICIAIS) {
    insMat.run(m.id, m.nome, m.categoria, m.quantidade, m.minimo, m.localizacao, m.unidade ?? 'un', m.reservado ?? 0, m.comprimentoBarraPadrao ?? null);
  }

  const insBom = db.prepare('INSERT INTO boms (id, nome, produto_id, componentes_json) VALUES (?, ?, ?, ?)');
  const insBomItem = db.prepare(
    'INSERT INTO bom_itens (bom_id, material_id, material_nome, componente_produto_id, componente_produto_nome, tipo_consumo, nome_peca, medida_mm, perda_corte_mm, qtd_pecas_por_produto, quantidade_por_unidade, unidade) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const b of BOMS_INICIAIS) {
    insBom.run(b.id, b.nome, b.produtoId ?? null, JSON.stringify(b.componentes));
    for (const it of b.itens || []) {
      insBomItem.run(
        b.id,
        it.materialId ?? null,
        it.materialNome,
        it.componenteProdutoId ?? null,
        it.componenteProdutoNome ?? null,
        it.tipoConsumo ?? 'unitario',
        it.nomePeca ?? null,
        it.medidaMm ?? null,
        it.perdaCorteMm ?? 0,
        it.qtdPecasPorProduto ?? 1,
        it.quantidadePorUnidade,
        it.unidade ?? 'un'
      );
    }
  }

  const insRot = db.prepare('INSERT INTO roteiros (id, produto_id, produto_nome, numero_desenho) VALUES (?, ?, ?, ?)');
  const insComp = db.prepare('INSERT INTO roteiro_componentes (id, roteiro_id, nome, ordem) VALUES (?, ?, ?, ?)');
  const insOper = db.prepare(
    'INSERT INTO roteiro_operacoes (id, componente_id, titulo, descricao, centro, codigo_maquina_padrao, tempo, concluida, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
  );
  for (const r of ROTEIROS_INICIAIS) {
    insRot.run(r.id, r.produtoId, r.produtoNome, r.numeroDesenho ?? null);
    r.componentes.forEach((c, ci) => {
      insComp.run(c.id, r.id, c.nome, ci + 1);
      c.operacoes.forEach((o, oi) => {
        insOper.run(o.id, c.id, o.titulo, o.descricao ?? null, o.centro, o.codigoMaquinaPadrao ?? null, o.tempo, oi + 1);
      });
    });
  }

  const insOp = db.prepare(
    'INSERT INTO ordens_producao (id, produto, produto_id, numero_desenho, revisao_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, etapa_atual, status_estoque, op_pai_id, tipo_op, modo_liberacao_montagem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insEt = db.prepare(
    'INSERT INTO op_etapas (op_id, numero_etapa, descricao_etapa, codigo_maquina_padrao, tempo_ciclo_minutos, saldo_residual, status_execucao) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const insRes = db.prepare(
    'INSERT INTO op_reservas_material (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const op of ORDENS_INICIAIS) {
    insOp.run(
      op.id,
      op.produto,
      op.produtoId ?? null,
      op.numeroDesenho ?? null,
      op.revisaoDesenho ?? null,
      op.serie,
      op.quantidade,
      op.dataInicio,
      op.previsaoEntrega ?? null,
      op.status,
      op.progresso,
      op.operador,
      op.prioridade ?? 'media',
      op.observacoes ?? null,
      op.etapaAtual ?? null,
      op.statusEstoque ?? 'Liberado',
      op.opPaiId ?? null,
      op.tipoOp ?? 'padrao',
      op.modoLiberacaoMontagem ?? 'jogo_completo'
    );
    for (const et of op.etapas || []) {
      insEt.run(op.id, et.numeroEtapa, et.descricaoEtapa, et.codigoMaquinaPadrao, et.tempoCicloMinutos, et.saldoResidual, et.statusExecucao);
    }
    for (const r of op.reservasMaterial || []) {
      insRes.run(op.id, r.materialId, r.materialNome, r.quantidadeNecessaria, r.quantidadeReservada, r.unidade ?? 'un', r.atendido ? 1 : 0, r.faltante, r.detalheCalculo ?? null);
    }
  }

  const insOs = db.prepare(
    'INSERT INTO ordens_servico (id, cliente, produto, produto_id, quantidade, data, valor, status, observacoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const os of ORDENS_SERVICO_INICIAIS) {
    insOs.run(os.id, os.cliente, os.produto, os.produtoId ?? null, os.quantidade, os.data, os.valor, os.status, os.observacoes ?? null);
  }

  const insInsp = db.prepare(
    'INSERT INTO inspecoes_qualidade (id, produto, num_op, tipo, resultado, observacoes, data, inspetor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  for (const i of INSPECOES_INICIAIS) {
    insInsp.run(i.id, i.produto, i.numOp ?? null, i.tipo, i.resultado, i.observacoes ?? null, i.data ?? todayDateStr(), i.inspetor ?? null);
  }

  appendAudit(db, 'Sistema', 'Base SQLite Inicializada', AUDIT_INICIAL[0].detalhes);
};

export const buildFullSnapshot = (db: DatabaseSync) => {
  const produtos = (db.prepare('SELECT * FROM produtos ORDER BY id').all() as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    nome: String(r.nome),
    codigo: String(r.codigo),
    numeroDesenho: r.numero_desenho ? String(r.numero_desenho) : undefined,
    revisaoDesenho: r.revisao_desenho ? String(r.revisao_desenho) : undefined,
    categoria: r.categoria ? String(r.categoria) : undefined,
    tipoItem: (r.tipo_item ? String(r.tipo_item) : 'acabado') as 'materia_prima' | 'insumo' | 'semiacabado' | 'acabado',
    spec: r.spec ? String(r.spec) : undefined,
    ativo: Boolean(r.ativo),
  }));

  const centros = (db.prepare('SELECT * FROM centros_trabalho ORDER BY id').all() as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    codigo: String(r.codigo),
    nome: String(r.nome),
    capacidade: Number(r.capacidade),
    capacidadeHorasDia:
      r.capacidade_horas_dia !== null && r.capacidade_horas_dia !== undefined
        ? Number(r.capacidade_horas_dia)
        : 8,
    eficiencia: Number(r.eficiencia),
    operador: String(r.operador_padrao),
    status: String(r.status) as 'ativo' | 'manutencao' | 'parado',
    statusOperacional: String(r.status_operacional) as 'Ativa' | 'Parada' | 'Manutenção',
  }));

  const materiais = (db.prepare('SELECT * FROM materiais_estoque ORDER BY id').all() as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    nome: String(r.nome),
    categoria: String(r.categoria) as 'Matéria-prima' | 'Produtos Acabados' | 'Insumos' | 'Componentes',
    quantidade: round3(Number(r.quantidade)),
    minimo: round3(Number(r.minimo)),
    localizacao: String(r.localizacao),
    unidade: String(r.unidade || 'un'),
    reservado: round3(Number(r.reservado || 0)),
    comprimentoBarraPadrao:
      r.comprimento_barra_padrao !== null && r.comprimento_barra_padrao !== undefined
        ? Number(r.comprimento_barra_padrao)
        : undefined,
  }));

  const stmtBomItens = db.prepare('SELECT * FROM bom_itens WHERE bom_id = ? ORDER BY id');
  const boms = (db.prepare('SELECT * FROM boms ORDER BY id').all() as Array<Record<string, unknown>>).map((br) => ({
    id: Number(br.id),
    nome: String(br.nome),
    produtoId: br.produto_id !== null && br.produto_id !== undefined ? Number(br.produto_id) : undefined,
    componentes: JSON.parse(String(br.componentes_json || '[]')) as string[],
    itens: (stmtBomItens.all(Number(br.id)) as Array<Record<string, unknown>>).map((ir) => ({
      materialId: ir.material_id !== null && ir.material_id !== undefined ? Number(ir.material_id) : undefined,
      materialNome: String(ir.material_nome),
      componenteProdutoId:
        ir.componente_produto_id !== null && ir.componente_produto_id !== undefined
          ? Number(ir.componente_produto_id)
          : undefined,
      componenteProdutoNome: ir.componente_produto_nome
        ? String(ir.componente_produto_nome)
        : undefined,
      tipoConsumo: String(ir.tipo_consumo) as 'linear_metros' | 'unitario',
      nomePeca: ir.nome_peca ? String(ir.nome_peca) : undefined,
      medidaMm: ir.medida_mm !== null && ir.medida_mm !== undefined ? Number(ir.medida_mm) : undefined,
      perdaCorteMm: ir.perda_corte_mm !== null && ir.perda_corte_mm !== undefined ? Number(ir.perda_corte_mm) : undefined,
      qtdPecasPorProduto: ir.qtd_pecas_por_produto !== null && ir.qtd_pecas_por_produto !== undefined ? Number(ir.qtd_pecas_por_produto) : undefined,
      quantidadePorUnidade: round3(Number(ir.quantidade_por_unidade)),
      unidade: String(ir.unidade || 'un'),
    })),
  }));

  const stmtComps = db.prepare('SELECT * FROM roteiro_componentes WHERE roteiro_id = ? ORDER BY ordem, id');
  const stmtOps = db.prepare('SELECT * FROM roteiro_operacoes WHERE componente_id = ? ORDER BY ordem, id');
  const roteiros = (db.prepare('SELECT * FROM roteiros ORDER BY id').all() as Array<Record<string, unknown>>).map((rr) => ({
    id: Number(rr.id),
    produtoId: Number(rr.produto_id),
    produtoNome: String(rr.produto_nome),
    numeroDesenho: rr.numero_desenho ? String(rr.numero_desenho) : undefined,
    componentes: (stmtComps.all(Number(rr.id)) as Array<Record<string, unknown>>).map((cr) => ({
      id: Number(cr.id),
      nome: String(cr.nome),
      operacoes: (stmtOps.all(Number(cr.id)) as Array<Record<string, unknown>>).map((opr) => ({
        id: Number(opr.id),
        titulo: String(opr.titulo),
        descricao: opr.descricao ? String(opr.descricao) : undefined,
        centro: String(opr.centro),
        codigoMaquinaPadrao: opr.codigo_maquina_padrao ? String(opr.codigo_maquina_padrao) : undefined,
        tempo: Number(opr.tempo),
        concluida: Boolean(opr.concluida),
      })),
    })),
  }));

  const stmtEtapasOp = db.prepare('SELECT * FROM op_etapas WHERE op_id = ? ORDER BY numero_etapa');
  const stmtResOp = db.prepare('SELECT * FROM op_reservas_material WHERE op_id = ? ORDER BY id');
  const ordens = (db.prepare(
    // OP pai mais nova primeiro, cada pai seguida das suas filhas (0002, 0002.001, ..., 0001, 0001.001, ...)
    "SELECT * FROM ordens_producao ORDER BY CAST(substr(id, 1, CASE WHEN instr(id, '.') > 0 THEN instr(id, '.') - 1 ELSE length(id) END) AS INTEGER) DESC, id ASC, rowid DESC"
  ).all() as Array<Record<string, unknown>>).map((op) => ({
    id: String(op.id),
    produto: String(op.produto),
    produtoId: op.produto_id !== null && op.produto_id !== undefined ? Number(op.produto_id) : undefined,
    numeroDesenho: op.numero_desenho ? String(op.numero_desenho) : undefined,
    revisaoDesenho: op.revisao_desenho ? String(op.revisao_desenho) : undefined,
    serie: String(op.serie),
    quantidade: Number(op.quantidade),
    dataInicio: String(op.data_inicio),
    previsaoEntrega: op.previsao_entrega ? String(op.previsao_entrega) : undefined,
    status: String(op.status) as 'planejado' | 'producao' | 'teste' | 'concluido' | 'pendente',
    progresso: Number(op.progresso),
    operador: String(op.operador),
    prioridade: (op.prioridade ? String(op.prioridade) : 'media') as 'baixa' | 'media' | 'alta' | 'urgente',
    observacoes: op.observacoes ? String(op.observacoes) : undefined,
    etapaAtual: op.etapa_atual ? String(op.etapa_atual) : undefined,
    statusEstoque: (op.status_estoque ? String(op.status_estoque) : 'Liberado') as 'Liberado' | 'Pendente de Matéria-Prima',
    opPaiId: op.op_pai_id ? String(op.op_pai_id) : null,
    tipoOp: (op.tipo_op ? String(op.tipo_op) : 'padrao') as 'padrao' | 'pai_montagem' | 'filha_componente',
    modoLiberacaoMontagem: (op.modo_liberacao_montagem
      ? String(op.modo_liberacao_montagem)
      : 'jogo_completo') as 'jogo_completo' | 'estrito_100',
    etapas: (stmtEtapasOp.all(String(op.id)) as Array<Record<string, unknown>>).map((er) => ({
      id: Number(er.id),
      numeroEtapa: Number(er.numero_etapa),
      descricaoEtapa: String(er.descricao_etapa),
      codigoMaquinaPadrao: String(er.codigo_maquina_padrao),
      tempoCicloMinutos: Number(er.tempo_ciclo_minutos),
      saldoResidual: Number(er.saldo_residual),
      statusExecucao: String(er.status_execucao) as 'Pendente' | 'Em Execução' | 'Concluída',
    })),
    reservasMaterial: (stmtResOp.all(String(op.id)) as Array<Record<string, unknown>>).map((res) => ({
      materialId: Number(res.material_id),
      materialNome: String(res.material_nome),
      quantidadeNecessaria: round3(Number(res.quantidade_necessaria)),
      quantidadeReservada: round3(Number(res.quantidade_reservada)),
      unidade: String(res.unidade || 'un'),
      atendido: Boolean(res.atendido),
      faltante: round3(Number(res.faltante)),
      detalheCalculo: res.detalhe_calculo ? String(res.detalhe_calculo) : undefined,
    })),
  }));

  const ordensServico = (db.prepare('SELECT * FROM ordens_servico ORDER BY rowid DESC').all() as Array<Record<string, unknown>>).map((r) => ({
    id: String(r.id),
    cliente: String(r.cliente),
    produto: String(r.produto),
    produtoId: r.produto_id !== null && r.produto_id !== undefined ? Number(r.produto_id) : undefined,
    quantidade: Number(r.quantidade),
    data: String(r.data),
    valor: Number(r.valor),
    status: String(r.status) as 'planejado' | 'producao' | 'teste' | 'concluido' | 'pendente',
    observacoes: r.observacoes ? String(r.observacoes) : undefined,
  }));

  const inspecoes = (db.prepare('SELECT * FROM inspecoes_qualidade ORDER BY id DESC').all() as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    produto: String(r.produto),
    numOp: r.num_op ? String(r.num_op) : undefined,
    tipo: String(r.tipo) as 'Hidráulico' | 'Dimensional' | 'Visual' | 'Funcional',
    resultado: String(r.resultado) as 'aprovado' | 'reprovado' | 'pendente',
    pressaoEnsaioBar: r.pressao_ensaio_bar !== null && r.pressao_ensaio_bar !== undefined ? Number(r.pressao_ensaio_bar) : undefined,
    tempoSustentacaoMin: r.tempo_sustentacao_min !== null && r.tempo_sustentacao_min !== undefined ? Number(r.tempo_sustentacao_min) : undefined,
    estanqueidade: r.estanqueidade ? (String(r.estanqueidade) as 'Sem vazamento' | 'Gotejamento' | 'Falha de vedação') : undefined,
    observacoes: r.observacoes ? String(r.observacoes) : undefined,
    data: r.data ? String(r.data) : undefined,
    inspetor: r.inspetor ? String(r.inspetor) : undefined,
  }));

  const operadores = (db.prepare('SELECT * FROM operadores_mes ORDER BY matricula').all() as Array<Record<string, unknown>>).map((r) => ({
    matricula: String(r.matricula),
    nome: String(r.nome),
    turno: String(r.turno) as 'Turno A' | 'Turno B' | 'Turno C',
    ativo: Boolean(r.ativo),
    avatar: r.avatar ? String(r.avatar) : undefined,
  }));

  const apontamentos = (db.prepare('SELECT * FROM apontamentos_mes ORDER BY id DESC').all() as Array<Record<string, unknown>>).map((r) => ({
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
    validacaoStatus: (r.validacao_status ? String(r.validacao_status) : 'Aprovado') as 'Aprovado' | 'Pendente' | 'Rejeitado',
    fechadoAutomaticamente: Boolean(r.fechado_automaticamente),
    validadoPor: r.validado_por ? String(r.validado_por) : undefined,
    validadoEm: r.validado_em ? String(r.validado_em) : undefined,
    justificativaSupervisor: r.justificativa_supervisor ? String(r.justificativa_supervisor) : undefined,
  }));

  const paradas = (db.prepare('SELECT * FROM paradas_maquina ORDER BY id DESC').all() as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    codigoMaquina: String(r.codigo_maquina),
    operadorMatricula: String(r.operador_matricula),
    operadorNome: String(r.operador_nome),
    motivo: String(r.motivo) as
      | 'Falta de Matéria-Prima'
      | 'Quebra de Ferramenta / Componente'
      | 'Setup / Troca de Dispositivo'
      | 'Manutenção Preventiva'
      | 'Aguardando Inspeção de Qualidade'
      | 'Outro',
    status: String(r.status) as 'Ativa' | 'Encerrada',
    dataHoraInicio: String(r.data_hora_inicio),
    dataHoraFim: r.data_hora_fim ? String(r.data_hora_fim) : undefined,
    observacoes: r.observacoes ? String(r.observacoes) : undefined,
    comentarioRetomada: r.comentario_retomada ? String(r.comentario_retomada) : undefined,
  }));

  const desenhos = (db.prepare('SELECT * FROM desenhos_anexos ORDER BY id DESC').all() as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    produtoId: Number(r.produto_id),
    opId: r.op_id ? String(r.op_id) : null,
    nomeArquivo: String(r.nome_arquivo),
    mimeType: String(r.mime_type) as 'application/pdf' | 'image/png' | 'image/jpeg',
    tamanhoBytes: Number(r.tamanho_bytes),
    enviadoPor: String(r.enviado_por),
    criadoEm: String(r.criado_em),
  }));

  const paramRows = db.prepare('SELECT chave, valor FROM parametros_sistema').all() as Array<{ chave: string; valor: string }>;
  const paramMap = new Map(paramRows.map((p) => [p.chave, p.valor]));
  const parametrosSistema = {
    fimTurno: paramMap.get('fim_turno') || '22:00',
    comentarioParadaMin: Math.max(1, Number(paramMap.get('comentario_parada_min') || 15)),
    oeeMetaPadrao: Math.max(1, Math.min(100, Number(paramMap.get('oee_meta_padrao') || 85))),
    retencaoBackupDias: Math.max(1, Math.min(365, Number(paramMap.get('retencao_backup_dias') || 30))),
  };

  const auditLog = (db.prepare('SELECT * FROM logs_auditoria ORDER BY id DESC LIMIT 200').all() as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    usuario: String(r.usuario),
    acao: String(r.acao),
    detalhes: String(r.detalhes),
    data: String(r.data),
  }));

  return {
    produtos,
    ordens,
    ordensServico,
    roteiros,
    boms,
    centros,
    inspecoes,
    materiais,
    auditLog,
    operadores,
    apontamentos,
    paradas,
    desenhos,
    parametrosSistema,
  };
};
