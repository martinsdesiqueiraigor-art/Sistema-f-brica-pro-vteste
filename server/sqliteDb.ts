import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { round3 } from '../src/domain/formatters.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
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
  const today = todayDateStr();
  const d5 = new Date(Date.now() + 86400000 * 5).toISOString().split('T')[0];
  const d4 = new Date(Date.now() + 86400000 * 4).toISOString().split('T')[0];

  const insOperadorMes = db.prepare(
    'INSERT OR IGNORE INTO operadores_mes (matricula, nome, turno, ativo) VALUES (?, ?, ?, 1)'
  );
  [
    ['1024', 'Carlos Silva', 'Turno A'],
    ['1025', 'Maria Santos', 'Turno A'],
    ['1026', 'João Pereira', 'Turno B'],
    ['1027', 'Alexandre Souza', 'Turno B'],
    ['1028', 'Mariana Costa', 'Turno C'],
  ].forEach(([m, n, t]) => insOperadorMes.run(m, n, t));

  const insProd = db.prepare(
    'INSERT INTO produtos (id, nome, codigo, numero_desenho, categoria, tipo_item, spec, ativo) VALUES (?, ?, ?, ?, ?, ?, ?, 1)'
  );
  insProd.run(
    1,
    'Cilindro Hidráulico CH-100',
    'CH-100',
    'DES-100',
    'Cilindros Hidráulicos',
    'acabado',
    'Conjunto Montado: Camisa Usinada + Haste Cromada + Êmbolo\nPressão Trabalho: 250 bar'
  );
  insProd.run(
    2,
    'Eixo Haste Especial Ø50mm',
    'EH-050',
    'DES-050',
    'Componentes',
    'acabado',
    'Material: Barra Cromada SAE 1045 Ø50mm\nComprimento de Corte: 1200mm\nTolerância Retífica: h7 (±0,01mm)'
  );
  insProd.run(
    3,
    'Bloco Hidráulico 4 Vias',
    'BH-400',
    'DES-400',
    'Hidráulica',
    'acabado',
    'Material: Tarugo Aço Nodular GGG40 150x150mm\nComprimento de Corte: 205mm\nPressão Máxima: 350 bar\nPórticos: 4x SAE 3/4" JIC'
  );
  insProd.run(
    4,
    'Camisa Usinada CH-100',
    'CM-100',
    'DES-100-CM',
    'Semiacabados',
    'semiacabado',
    'Subcomponente do CH-100 · Tubo Mecânico Seamless ST52 Ø120mm · Corte 850mm (+5mm) · Mandrilamento H8'
  );
  insProd.run(
    5,
    'Haste Cromada CH-100',
    'HC-100',
    'DES-100-HC',
    'Semiacabados',
    'semiacabado',
    'Subcomponente do CH-100 · Barra Cromada SAE 1045 Ø50mm · Corte 920mm (+5mm) · Retífica h7'
  );
  insProd.run(
    6,
    'Êmbolo / Pistão CH-100',
    'EM-100',
    'DES-100-EM',
    'Semiacabados',
    'semiacabado',
    'Subcomponente do CH-100 · Barra Redonda SAE 1045 Ø100mm · Corte 85mm (+5mm) · Canais CNC'
  );

  const insCentro = db.prepare(
    'INSERT INTO centros_trabalho (id, codigo, nome, capacidade, capacidade_horas_dia, eficiencia, operador_padrao, status, status_operacional) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  [
    [1, 'SR-01', 'Serra Fita (Corte)', 60, 8, 95, 'Carlos Silva', 'ativo', 'Ativa'],
    [2, 'CNC-01', 'Centro de Usinagem / Torno CNC', 45, 8, 94, 'Alexandre Souza', 'ativo', 'Ativa'],
    [3, 'RET-01', 'Retífica Cilíndrica', 30, 8, 92, 'João Pereira', 'ativo', 'Ativa'],
    [4, 'SOL-01', 'Solda MIG / Robotizada', 35, 8, 96, 'Mariana Costa', 'ativo', 'Ativa'],
    [5, 'MON-01', 'Bancada de Montagem', 25, 8, 93, 'Maria Santos', 'ativo', 'Ativa'],
    [6, 'TST-01', 'Banco de Testes Hidráulicos', 20, 8, 98, 'Mariana Costa', 'ativo', 'Ativa'],
  ].forEach(([id, cod, nome, cap, capH, ef, op, st, sto]) =>
    insCentro.run(id, cod, nome, cap, capH, ef, op, st, sto)
  );

  const insMat = db.prepare(
    'INSERT INTO materiais_estoque (id, nome, categoria, quantidade, minimo, localizacao, unidade, reservado, comprimento_barra_padrao) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insMat.run(1, 'Tubo Mecânico Seamless ST52 Ø120mm', 'Matéria-prima', 30, 12, 'Rua A - Rack 01', 'metros', 8.55, 6);
  insMat.run(2, 'Barra Cromada Aço SAE 1045 Ø50mm', 'Matéria-prima', 24, 10, 'Rua A - Rack 02', 'metros', 9.25, 6);
  insMat.run(3, 'Barra Redonda Aço SAE 1045 Ø100mm', 'Matéria-prima', 12, 4, 'Rua A - Rack 03', 'metros', 0.9, 6);
  insMat.run(4, 'Tarugo Aço Nodular GGG40 150x150mm', 'Matéria-prima', 9, 3, 'Rua B - Pátio Pesado', 'metros', 1.05, 3);
  insMat.run(5, 'Kit Vedação Poliuretano Ø100mm', 'Insumos', 35, 10, 'Almoxarifado B1', 'jogos', 15, null);
  insMat.run(6, 'Óleo Hidráulico ISO VG 68', 'Insumos', 180, 60, 'Depósito Químicos', 'litros', 25, null);
  insMat.run(7, 'Vareta / Arame Solda ER70S-6 1.2mm', 'Insumos', 40, 10, 'Almoxarifado Solda', 'kg', 3.5, null);
  insMat.run(8, 'Olhal Forjado com Rótula Ø50mm', 'Componentes', 28, 10, 'Almoxarifado B3', 'un', 10, null);
  insMat.run(9, 'Pórtico / Niple SAE 3/4" JIC', 'Componentes', 60, 20, 'Almoxarifado B4', 'un', 20, null);
  insMat.run(10, 'Cilindro Hidráulico CH-100 (Acabado)', 'Produtos Acabados', 4, 2, 'Expedição Setor C', 'peças', 0, null);

  const insBom = db.prepare(
    'INSERT INTO boms (id, nome, produto_id, componentes_json) VALUES (?, ?, ?, ?)'
  );
  insBom.run(
    1,
    'Cilindro Hidráulico CH-100',
    1,
    JSON.stringify([
      '[Semiacabado -> OP Filha] Camisa Usinada CH-100 (1 un/un)',
      '[Semiacabado -> OP Filha] Haste Cromada CH-100 (1 un/un)',
      '[Semiacabado -> OP Filha] Êmbolo / Pistão CH-100 (1 un/un)',
      'Kit Vedação Poliuretano Ø100mm',
      'Óleo Hidráulico ISO VG 68',
      'Vareta / Arame Solda ER70S-6 1.2mm',
      'Olhal Forjado com Rótula Ø50mm',
    ])
  );
  insBom.run(
    2,
    'Eixo Haste Especial Ø50mm',
    2,
    JSON.stringify([
      'Haste Especial (Barra Cromada Aço SAE 1045 Ø50mm - 1200mm)',
      'Vareta / Arame Solda ER70S-6 1.2mm',
    ])
  );
  insBom.run(
    3,
    'Bloco Hidráulico 4 Vias',
    3,
    JSON.stringify([
      'Corpo do Bloco (Tarugo Aço Nodular GGG40 150x150mm - 205mm)',
      'Kit Vedação Poliuretano Ø100mm',
      'Pórtico / Niple SAE 3/4" JIC',
    ])
  );
  insBom.run(
    4,
    'Camisa Usinada CH-100',
    4,
    JSON.stringify(['Camisa (Tubo Mecânico Seamless ST52 Ø120mm - 850mm)'])
  );
  insBom.run(
    5,
    'Haste Cromada CH-100',
    5,
    JSON.stringify(['Haste (Barra Cromada Aço SAE 1045 Ø50mm - 920mm)'])
  );
  insBom.run(
    6,
    'Êmbolo / Pistão CH-100',
    6,
    JSON.stringify(['Êmbolo (Barra Redonda Aço SAE 1045 Ø100mm - 85mm)'])
  );

  const insBomItem = db.prepare(
    'INSERT INTO bom_itens (bom_id, material_id, material_nome, componente_produto_id, componente_produto_nome, tipo_consumo, nome_peca, medida_mm, perda_corte_mm, qtd_pecas_por_produto, quantidade_por_unidade, unidade) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  // BoM 1 (CH-100 Multinível)
  insBomItem.run(1, null, 'Camisa Usinada CH-100', 4, 'Camisa Usinada CH-100', 'unitario', 'Camisa (Subconjunto Fabricado)', null, 0, 1, 1, 'un');
  insBomItem.run(1, null, 'Haste Cromada CH-100', 5, 'Haste Cromada CH-100', 'unitario', 'Haste (Subconjunto Fabricado)', null, 0, 1, 1, 'un');
  insBomItem.run(1, null, 'Êmbolo / Pistão CH-100', 6, 'Êmbolo / Pistão CH-100', 'unitario', 'Êmbolo (Subconjunto Fabricado)', null, 0, 1, 1, 'un');
  insBomItem.run(1, 5, 'Kit Vedação Poliuretano Ø100mm', null, null, 'unitario', null, null, 0, 1, 1, 'jogos');
  insBomItem.run(1, 6, 'Óleo Hidráulico ISO VG 68', null, null, 'unitario', null, null, 0, 1, 2.5, 'litros');
  insBomItem.run(1, 7, 'Vareta / Arame Solda ER70S-6 1.2mm', null, null, 'unitario', null, null, 0, 1, 0.35, 'kg');
  insBomItem.run(1, 8, 'Olhal Forjado com Rótula Ø50mm', null, null, 'unitario', null, null, 0, 1, 1, 'un');
  // BoM 2 & 3
  insBomItem.run(2, 2, 'Barra Cromada Aço SAE 1045 Ø50mm', null, null, 'linear_metros', 'Haste Especial', 1200, 5, 1, 1.205, 'metros');
  insBomItem.run(2, 7, 'Vareta / Arame Solda ER70S-6 1.2mm', null, null, 'unitario', null, null, 0, 1, 0.15, 'kg');
  insBomItem.run(3, 4, 'Tarugo Aço Nodular GGG40 150x150mm', null, null, 'linear_metros', 'Corpo do Bloco', 205, 5, 1, 0.21, 'metros');
  insBomItem.run(3, 5, 'Kit Vedação Poliuretano Ø100mm', null, null, 'unitario', null, null, 0, 1, 1, 'jogos');
  insBomItem.run(3, 9, 'Pórtico / Niple SAE 3/4" JIC', null, null, 'unitario', null, null, 0, 1, 4, 'un');
  // BoM 4, 5, 6 (Semiacabados)
  insBomItem.run(4, 1, 'Tubo Mecânico Seamless ST52 Ø120mm', null, null, 'linear_metros', 'Camisa', 850, 5, 1, 0.855, 'metros');
  insBomItem.run(5, 2, 'Barra Cromada Aço SAE 1045 Ø50mm', null, null, 'linear_metros', 'Haste', 920, 5, 1, 0.925, 'metros');
  insBomItem.run(6, 3, 'Barra Redonda Aço SAE 1045 Ø100mm', null, null, 'linear_metros', 'Êmbolo / Pistão', 85, 5, 1, 0.09, 'metros');

  const insRot = db.prepare('INSERT INTO roteiros (id, produto_id, produto_nome, numero_desenho) VALUES (?, ?, ?, ?)');
  insRot.run(1, 1, 'Cilindro Hidráulico CH-100', 'DES-100');
  insRot.run(2, 2, 'Eixo Haste Especial Ø50mm', 'DES-050');
  insRot.run(3, 3, 'Bloco Hidráulico 4 Vias', 'DES-400');
  insRot.run(4, 4, 'Camisa Usinada CH-100', 'DES-100-CM');
  insRot.run(5, 5, 'Haste Cromada CH-100', 'DES-100-HC');
  insRot.run(6, 6, 'Êmbolo / Pistão CH-100', 'DES-100-EM');

  const insComp = db.prepare('INSERT INTO roteiro_componentes (id, roteiro_id, nome, ordem) VALUES (?, ?, ?, ?)');
  insComp.run(1, 1, 'Soldagem de Conjunto', 1);
  insComp.run(2, 1, 'Montagem & Teste Final', 2);
  insComp.run(5, 2, 'Fabricação Eixo', 1);
  insComp.run(6, 3, 'Usinagem Bloco', 1);
  insComp.run(7, 4, 'Fabricação Camisa', 1);
  insComp.run(8, 5, 'Fabricação Haste', 1);
  insComp.run(9, 6, 'Fabricação Êmbolo', 1);

  const insOper = db.prepare(
    'INSERT INTO roteiro_operacoes (id, componente_id, titulo, descricao, centro, codigo_maquina_padrao, tempo, concluida, ordem) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)'
  );
  insOper.run(1, 1, 'Solda do Fundo na Camisa e Olhal na Haste', 'Solda MIG ER70S-6 1.2mm com inspeção visual', 'Solda MIG / Robotizada', 'SOL-01', 20, 1);
  insOper.run(2, 2, 'Montagem Hidráulica e Teste 250 bar', 'Montagem com vedações, óleo ISO VG 68 e teste de estanqueidade', 'Banco de Testes Hidráulicos', 'TST-01', 25, 1);
  insOper.run(5, 5, 'Corte Barra Cromada Ø50mm (1200mm)', 'Corte na serra fita com +5mm de sobremetal', 'Serra Fita (Corte)', 'SR-01', 10, 1);
  insOper.run(6, 5, 'Torneamento de Pontas e Roscas', 'Usinagem de rosca M30x1.5', 'Centro de Usinagem / Torno CNC', 'CNC-01', 22, 2);
  insOper.run(7, 5, 'Retífica Cilíndrica de Acabamento', 'Acabamento Ra 0.2µm', 'Retífica Cilíndrica', 'RET-01', 18, 3);
  insOper.run(8, 6, 'Corte Tarugo GGG40 (205mm)', 'Corte de bloco bruto com +5mm de faceamento', 'Serra Fita (Corte)', 'SR-01', 12, 1);
  insOper.run(9, 6, 'Furação Profunda e Pórticos SAE', 'Centro de usinagem CNC 4 vias', 'Centro de Usinagem / Torno CNC', 'CNC-01', 40, 2);
  insOper.run(10, 6, 'Montagem de Pórticos e Teste 350 bar', 'Instalação dos 4 niples SAE e teste de pressão', 'Banco de Testes Hidráulicos', 'TST-01', 20, 3);
  insOper.run(11, 7, 'Corte Tubo ST52 Ø120mm (850mm)', 'Corte na serra fita com +5mm de sobremetal', 'Serra Fita (Corte)', 'SR-01', 8, 1);
  insOper.run(12, 7, 'Torneamento e Mandrilamento Interno H8', 'Mandrilamento de precisão da camisa Ø100H8', 'Centro de Usinagem / Torno CNC', 'CNC-01', 22, 2);
  insOper.run(13, 8, 'Corte Barra Cromada Ø50mm (920mm)', 'Corte na serra fita com +5mm de sobremetal', 'Serra Fita (Corte)', 'SR-01', 6, 1);
  insOper.run(14, 8, 'Usinagem de Pontas e Rosca da Haste', 'Chanfro, encosto e rosca de fixação do êmbolo', 'Centro de Usinagem / Torno CNC', 'CNC-01', 15, 2);
  insOper.run(15, 8, 'Retífica Cilíndrica de Precisão h7', 'Acabamento superficial para vedação de haste', 'Retífica Cilíndrica', 'RET-01', 16, 3);
  insOper.run(16, 9, 'Corte Barra Ø100mm (85mm)', 'Corte na serra fita com +5mm de sobremetal', 'Serra Fita (Corte)', 'SR-01', 5, 1);
  insOper.run(17, 9, 'Torneamento CNC e Canais de Vedação', 'Furo central e alojamento dos anéis de poliuretano', 'Centro de Usinagem / Torno CNC', 'CNC-01', 14, 2);

  const insOp = db.prepare(
    'INSERT INTO ordens_producao (id, produto, produto_id, numero_desenho, serie, quantidade, data_inicio, previsao_entrega, status, progresso, operador, prioridade, observacoes, etapa_atual, status_estoque, op_pai_id, tipo_op, modo_liberacao_montagem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insOp.run('OP-001', 'Cilindro Hidráulico CH-100', 1, 'DES-100', 'CH-100', 10, today, d5, 'planejado', 0, 'Mariana Costa', 'alta', 'OP Pai de Montagem Final · Explosão automática para Camisa (OP-003), Haste (OP-004) e Êmbolo (OP-005).', 'Etapa 10 - Soldagem de Conjunto: Solda do Fundo na Camisa e Olhal na Haste', 'Liberado', null, 'pai_montagem', 'jogo_completo');
  insOp.run('OP-002', 'Bloco Hidráulico 4 Vias', 3, 'DES-400', 'BH-400', 5, today, d4, 'planejado', 0, 'Alexandre Souza', 'media', 'Lote padrão unitário para usinagem e teste hidráulico 350 bar.', 'Etapa 10 - Usinagem Bloco: Corte Tarugo GGG40 (205mm)', 'Liberado', null, 'padrao', 'jogo_completo');
  insOp.run('OP-003', 'Camisa Usinada CH-100', 4, 'DES-100-CM', 'CM-100', 10, today, d5, 'planejado', 0, 'Carlos Silva', 'alta', 'Componente semiacabado gerado automaticamente pela OP-001.', 'Etapa 10 - Fabricação Camisa: Corte Tubo ST52 Ø120mm (850mm)', 'Liberado', 'OP-001', 'filha_componente', 'jogo_completo');
  insOp.run('OP-004', 'Haste Cromada CH-100', 5, 'DES-100-HC', 'HC-100', 10, today, d5, 'planejado', 0, 'João Pereira', 'alta', 'Componente semiacabado gerado automaticamente pela OP-001.', 'Etapa 10 - Fabricação Haste: Corte Barra Cromada Ø50mm (920mm)', 'Liberado', 'OP-001', 'filha_componente', 'jogo_completo');
  insOp.run('OP-005', 'Êmbolo / Pistão CH-100', 6, 'DES-100-EM', 'EM-100', 10, today, d5, 'planejado', 0, 'Alexandre Souza', 'alta', 'Componente semiacabado gerado automaticamente pela OP-001.', 'Etapa 10 - Fabricação Êmbolo: Corte Barra Ø100mm (85mm)', 'Liberado', 'OP-001', 'filha_componente', 'jogo_completo');

  const insEt = db.prepare(
    'INSERT INTO op_etapas (op_id, numero_etapa, descricao_etapa, codigo_maquina_padrao, tempo_ciclo_minutos, saldo_residual, status_execucao) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  insEt.run('OP-001', 10, 'Soldagem de Conjunto: Solda do Fundo na Camisa e Olhal na Haste', 'SOL-01', 20, 10, 'Pendente');
  insEt.run('OP-001', 20, 'Montagem & Teste Final: Montagem Hidráulica e Teste 250 bar', 'TST-01', 25, 10, 'Pendente');
  insEt.run('OP-002', 10, 'Usinagem Bloco: Corte Tarugo GGG40 (205mm)', 'SR-01', 12, 5, 'Pendente');
  insEt.run('OP-002', 20, 'Usinagem Bloco: Furação Profunda e Pórticos SAE', 'CNC-01', 40, 5, 'Pendente');
  insEt.run('OP-002', 30, 'Usinagem Bloco: Montagem de Pórticos e Teste 350 bar', 'TST-01', 20, 5, 'Pendente');
  insEt.run('OP-003', 10, 'Fabricação Camisa: Corte Tubo ST52 Ø120mm (850mm)', 'SR-01', 8, 10, 'Pendente');
  insEt.run('OP-003', 20, 'Fabricação Camisa: Torneamento e Mandrilamento Interno H8', 'CNC-01', 22, 10, 'Pendente');
  insEt.run('OP-004', 10, 'Fabricação Haste: Corte Barra Cromada Ø50mm (920mm)', 'SR-01', 6, 10, 'Pendente');
  insEt.run('OP-004', 20, 'Fabricação Haste: Usinagem de Pontas e Rosca da Haste', 'CNC-01', 15, 10, 'Pendente');
  insEt.run('OP-004', 30, 'Fabricação Haste: Retífica Cilíndrica de Precisão h7', 'RET-01', 16, 10, 'Pendente');
  insEt.run('OP-005', 10, 'Fabricação Êmbolo: Corte Barra Ø100mm (85mm)', 'SR-01', 5, 10, 'Pendente');
  insEt.run('OP-005', 20, 'Fabricação Êmbolo: Torneamento CNC e Canais de Vedação', 'CNC-01', 14, 10, 'Pendente');

  const insRes = db.prepare(
    'INSERT INTO op_reservas_material (op_id, material_id, material_nome, quantidade_necessaria, quantidade_reservada, unidade, atendido, faltante, detalhe_calculo) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insRes.run('OP-001', 5, 'Kit Vedação Poliuretano Ø100mm', 10, 10, 'jogos', 1, 0, '1 jogos/un');
  insRes.run('OP-001', 6, 'Óleo Hidráulico ISO VG 68', 25, 25, 'litros', 1, 0, '2,5 litros/un');
  insRes.run('OP-001', 7, 'Vareta / Arame Solda ER70S-6 1.2mm', 3.5, 3.5, 'kg', 1, 0, '0,35 kg/un');
  insRes.run('OP-001', 8, 'Olhal Forjado com Rótula Ø50mm', 10, 10, 'un', 1, 0, '1 un/un');
  insRes.run('OP-002', 4, 'Tarugo Aço Nodular GGG40 150x150mm', 1.05, 1.05, 'metros', 1, 0, 'Corpo do Bloco: 1x 205mm (+5mm corte) = 0,21 m/un');
  insRes.run('OP-002', 5, 'Kit Vedação Poliuretano Ø100mm', 5, 5, 'jogos', 1, 0, '1 jogos/un');
  insRes.run('OP-002', 9, 'Pórtico / Niple SAE 3/4" JIC', 20, 20, 'un', 1, 0, '4 un/un');
  insRes.run('OP-003', 1, 'Tubo Mecânico Seamless ST52 Ø120mm', 8.55, 8.55, 'metros', 1, 0, 'Camisa: 1x 850mm (+5mm corte) = 0,855 m/un');
  insRes.run('OP-004', 2, 'Barra Cromada Aço SAE 1045 Ø50mm', 9.25, 9.25, 'metros', 1, 0, 'Haste: 1x 920mm (+5mm corte) = 0,925 m/un');
  insRes.run('OP-005', 3, 'Barra Redonda Aço SAE 1045 Ø100mm', 0.9, 0.9, 'metros', 1, 0, 'Êmbolo / Pistão: 1x 85mm (+5mm corte) = 0,09 m/un');

  const insOs = db.prepare(
    'INSERT INTO ordens_servico (id, cliente, produto, produto_id, quantidade, data, valor, status, observacoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  insOs.run('OS-001', 'Hidráulica Industrial Sul', 'Cilindro Hidráulico CH-100', 1, 10, today, 32500, 'planejado', 'Fornecimento vinculado à OP-001 (Montagem Final)');
  insOs.run('OS-002', 'Agro Máquinas Ltda', 'Bloco Hidráulico 4 Vias', 3, 5, today, 9800, 'planejado', 'Fornecimento vinculado à OP-002');

  db.prepare(
    'INSERT INTO inspecoes_qualidade (id, produto, num_op, tipo, resultado, observacoes, data, inspetor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    1,
    'OP-001 - Cilindro Hidráulico CH-100',
    'OP-001',
    'Dimensional',
    'pendente',
    'Aguardando conclusão das OPs filhas (Camisa, Haste e Êmbolo) e montagem final.',
    today,
    'Carlos Silva'
  );

  appendAudit(
    db,
    'Administrador PCP',
    'Base SQLite Inicializada',
    'Banco relacional SQLite (WAL) inicializado com BOM Multinível (Camisa, Haste, Êmbolo), OPs dependentes e roteiros independentes.'
  );
};

export const buildFullSnapshot = (db: DatabaseSync) => {
  const produtos = (db.prepare('SELECT * FROM produtos ORDER BY id').all() as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    nome: String(r.nome),
    codigo: String(r.codigo),
    numeroDesenho: r.numero_desenho ? String(r.numero_desenho) : undefined,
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
  const ordens = (db.prepare('SELECT * FROM ordens_producao ORDER BY rowid DESC').all() as Array<Record<string, unknown>>).map((op) => ({
    id: String(op.id),
    produto: String(op.produto),
    produtoId: op.produto_id !== null && op.produto_id !== undefined ? Number(op.produto_id) : undefined,
    numeroDesenho: op.numero_desenho ? String(op.numero_desenho) : undefined,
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
