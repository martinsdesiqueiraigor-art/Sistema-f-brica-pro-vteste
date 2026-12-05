-- Schema Relacional SQLite — Sistema Fábrica PRO (MES & PCP)
-- Executar com PRAGMA foreign_keys = ON e PRAGMA journal_mode = WAL

CREATE TABLE IF NOT EXISTS usuarios (
  username TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  matricula TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'engenheiro', 'producao', 'operador')),
  turno TEXT,
  password_hash TEXT NOT NULL,
  ativo INTEGER NOT NULL DEFAULT 1,
  trocar_senha_proximo_acesso INTEGER NOT NULL DEFAULT 0,
  tentativas_falhas INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operadores_mes (
  matricula TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  turno TEXT NOT NULL CHECK (turno IN ('Turno A', 'Turno B', 'Turno C')),
  pin_hash TEXT,
  ativo INTEGER NOT NULL DEFAULT 1,
  avatar TEXT
);

CREATE TABLE IF NOT EXISTS centros_trabalho (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  capacidade INTEGER NOT NULL,
  capacidade_horas_dia REAL NOT NULL DEFAULT 8.0,
  eficiencia REAL NOT NULL,
  operador_padrao TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ativo', 'manutencao', 'parado')),
  status_operacional TEXT NOT NULL CHECK (status_operacional IN ('Ativa', 'Parada', 'Manutenção'))
);

CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  codigo TEXT NOT NULL UNIQUE,
  numero_desenho TEXT,
  categoria TEXT,
  tipo_item TEXT NOT NULL DEFAULT 'acabado' CHECK (tipo_item IN ('materia_prima', 'insumo', 'semiacabado', 'acabado')),
  spec TEXT,
  ativo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS roteiros (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  produto_id INTEGER NOT NULL,
  produto_nome TEXT NOT NULL,
  numero_desenho TEXT
);

CREATE TABLE IF NOT EXISTS roteiro_componentes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  roteiro_id INTEGER NOT NULL REFERENCES roteiros(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  ordem INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS roteiro_operacoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  componente_id INTEGER NOT NULL REFERENCES roteiro_componentes(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  descricao TEXT,
  centro TEXT NOT NULL,
  codigo_maquina_padrao TEXT,
  tempo INTEGER NOT NULL DEFAULT 20,
  concluida INTEGER NOT NULL DEFAULT 0,
  ordem INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS materiais_estoque (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  categoria TEXT NOT NULL CHECK (categoria IN ('Matéria-prima', 'Produtos Acabados', 'Insumos', 'Componentes')),
  quantidade REAL NOT NULL DEFAULT 0,
  minimo REAL NOT NULL DEFAULT 0,
  localizacao TEXT NOT NULL,
  unidade TEXT NOT NULL DEFAULT 'un',
  reservado REAL NOT NULL DEFAULT 0,
  comprimento_barra_padrao REAL
);

CREATE TABLE IF NOT EXISTS boms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  produto_id INTEGER,
  componentes_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS bom_itens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bom_id INTEGER NOT NULL REFERENCES boms(id) ON DELETE CASCADE,
  material_id INTEGER REFERENCES materiais_estoque(id) ON DELETE SET NULL,
  material_nome TEXT NOT NULL,
  componente_produto_id INTEGER REFERENCES produtos(id) ON DELETE SET NULL,
  componente_produto_nome TEXT,
  tipo_consumo TEXT NOT NULL DEFAULT 'unitario' CHECK (tipo_consumo IN ('linear_metros', 'unitario')),
  nome_peca TEXT,
  medida_mm REAL,
  perda_corte_mm REAL DEFAULT 0,
  qtd_pecas_por_produto INTEGER DEFAULT 1,
  quantidade_por_unidade REAL NOT NULL,
  unidade TEXT NOT NULL DEFAULT 'un'
);

CREATE TABLE IF NOT EXISTS ordens_producao (
  id TEXT PRIMARY KEY,
  produto TEXT NOT NULL,
  produto_id INTEGER,
  numero_desenho TEXT,
  serie TEXT NOT NULL,
  quantidade INTEGER NOT NULL,
  data_inicio TEXT NOT NULL,
  previsao_entrega TEXT,
  status TEXT NOT NULL CHECK (status IN ('planejado', 'producao', 'teste', 'concluido', 'pendente')),
  progresso INTEGER NOT NULL DEFAULT 0,
  operador TEXT NOT NULL,
  prioridade TEXT DEFAULT 'media' CHECK (prioridade IN ('baixa', 'media', 'alta', 'urgente')),
  observacoes TEXT,
  etapa_atual TEXT,
  status_estoque TEXT DEFAULT 'Liberado' CHECK (status_estoque IN ('Liberado', 'Pendente de Matéria-Prima')),
  op_pai_id TEXT,
  tipo_op TEXT NOT NULL DEFAULT 'padrao' CHECK (tipo_op IN ('padrao', 'pai_montagem', 'filha_componente')),
  modo_liberacao_montagem TEXT NOT NULL DEFAULT 'jogo_completo' CHECK (modo_liberacao_montagem IN ('jogo_completo', 'estrito_100'))
);

CREATE TABLE IF NOT EXISTS op_etapas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL REFERENCES ordens_producao(id) ON DELETE CASCADE,
  numero_etapa INTEGER NOT NULL,
  descricao_etapa TEXT NOT NULL,
  codigo_maquina_padrao TEXT NOT NULL,
  tempo_ciclo_minutos INTEGER NOT NULL DEFAULT 20,
  saldo_residual INTEGER NOT NULL,
  status_execucao TEXT NOT NULL DEFAULT 'Pendente' CHECK (status_execucao IN ('Pendente', 'Em Execução', 'Concluída'))
);

CREATE TABLE IF NOT EXISTS op_reservas_material (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL REFERENCES ordens_producao(id) ON DELETE CASCADE,
  material_id INTEGER NOT NULL,
  material_nome TEXT NOT NULL,
  quantidade_necessaria REAL NOT NULL,
  quantidade_reservada REAL NOT NULL,
  unidade TEXT NOT NULL DEFAULT 'un',
  atendido INTEGER NOT NULL DEFAULT 1,
  faltante REAL NOT NULL DEFAULT 0,
  detalhe_calculo TEXT
);

CREATE TABLE IF NOT EXISTS apontamentos_mes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL REFERENCES ordens_producao(id) ON DELETE CASCADE,
  numero_etapa INTEGER NOT NULL,
  descricao_etapa TEXT NOT NULL,
  operador_matricula TEXT NOT NULL,
  operador_nome TEXT NOT NULL,
  codigo_maquina TEXT NOT NULL,
  qtd_boas INTEGER,
  refugo INTEGER NOT NULL DEFAULT 0,
  motivo_refugo TEXT,
  data_hora_inicio TEXT NOT NULL,
  data_hora_fim TEXT,
  status TEXT NOT NULL CHECK (status IN ('Ativo', 'Concluido')),
  validacao_status TEXT NOT NULL DEFAULT 'Aprovado' CHECK (validacao_status IN ('Aprovado', 'Pendente', 'Rejeitado')),
  fechado_automaticamente INTEGER NOT NULL DEFAULT 0,
  validado_por TEXT,
  validado_em TEXT,
  justificativa_supervisor TEXT
);

CREATE TABLE IF NOT EXISTS paradas_maquina (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo_maquina TEXT NOT NULL,
  operador_matricula TEXT NOT NULL,
  operador_nome TEXT NOT NULL,
  motivo TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Ativa', 'Encerrada')),
  data_hora_inicio TEXT NOT NULL,
  data_hora_fim TEXT,
  observacoes TEXT,
  comentario_retomada TEXT
);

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

CREATE TABLE IF NOT EXISTS ordens_servico (
  id TEXT PRIMARY KEY,
  cliente TEXT NOT NULL,
  produto TEXT NOT NULL,
  produto_id INTEGER,
  quantidade INTEGER NOT NULL,
  data TEXT NOT NULL,
  valor REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planejado', 'producao', 'teste', 'concluido', 'pendente')),
  observacoes TEXT
);

CREATE TABLE IF NOT EXISTS inspecoes_qualidade (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  produto TEXT NOT NULL,
  num_op TEXT,
  tipo TEXT NOT NULL CHECK (tipo IN ('Hidráulico', 'Dimensional', 'Visual', 'Funcional')),
  resultado TEXT NOT NULL CHECK (resultado IN ('aprovado', 'reprovado', 'pendente')),
  pressao_ensaio_bar REAL,
  tempo_sustentacao_min REAL,
  estanqueidade TEXT,
  observacoes TEXT,
  data TEXT,
  inspetor TEXT
);

CREATE TABLE IF NOT EXISTS logs_auditoria (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario TEXT NOT NULL,
  acao TEXT NOT NULL,
  detalhes TEXT NOT NULL,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS backups_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  arquivo_nome TEXT NOT NULL,
  tamanho_bytes INTEGER NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('automatico', 'manual')),
  criado_por TEXT NOT NULL,
  criado_em TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_apontamentos_op ON apontamentos_mes(op_id, numero_etapa, status);
CREATE INDEX IF NOT EXISTS idx_apontamentos_maq ON apontamentos_mes(codigo_maquina, status);
CREATE INDEX IF NOT EXISTS idx_paradas_maq ON paradas_maquina(codigo_maquina, status);
CREATE INDEX IF NOT EXISTS idx_op_etapas_op ON op_etapas(op_id, numero_etapa);
CREATE INDEX IF NOT EXISTS idx_desenhos_prod ON desenhos_anexos(produto_id, op_id);
