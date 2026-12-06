# 04. Modelo de Dados — Estado Atual (`SQLite` + `src/types.ts`) & Evoluções

Este documento consolida o schema relacional já implementado em `backend/schema.sql`, `server/sqliteDb.ts` e `src/types.ts` (Fases 1–6) e mapeia as extensões previstas (Etapa 2 de numeração e Fase 8, adiada).

---

## 1. Diagrama de Relacionamentos

### 1.1 Modelo Atual Implementado (Fases 1–3)
```text
usuarios (JWT/RBAC)               operadores_mes (chão de fábrica)
                                         |
produtos 1---1 roteiros                  | 1..N
   |            └── 1..N roteiro_componentes -> 1..N roteiro_operacoes
   |
   +---0..1 boms
   |          └── 1..N bom_itens ---> materiais_estoque
   |
   +---0..N ordens_producao (OP)
   |          ├── 1..N op_etapas ---> (ref. centros_trabalho.codigo)
   |          ├── 0..N op_reservas_material -> materiais_estoque
   |          └── 0..N apontamentos_mes ----> operadores_mes & centros_trabalho
   |
   +---0..N ordens_servico (OS)
   +---0..N inspecoes_qualidade (vinculada à OP opcionalmente)

centros_trabalho 1---0..N paradas_maquina ---> operadores_mes
logs_auditoria (trilha append-only)
```

### 1.2 Extensão Multinível & Governança (Fases 4–6)
```text
produtos (tipo_item: materia_prima | insumo | semiacabado | acabado)
   └── 0..N desenhos_anexos (PDF / PNG / JPG por produto ou OP)

boms / bom_itens
   ├── material_id ---------> materiais_estoque (MP / insumos comprados)
   └── componente_produto_id -> produtos (semiacabados com roteiro próprio)

ordens_producao (OP Pai)
   └── 0..N ordens_producao (OPs Filhas via op_pai_id)

parametros_sistema (fim_turno, comentario_parada_min, oee_meta, retencao_backup_dias)
backups_historico (registro de snapshots .db automáticos e manuais)
```

---

## 2. Entidades Já Implementadas (`backend/schema.sql` & `src/types.ts`)

| Tabela SQLite | Interface TS | Campos Principais | Índices / Restrições |
| :--- | :--- | :--- | :--- |
| `usuarios` | `UsuarioApp` | `username` (PK), `name`, `matricula`, `role` (`admin\|engenheiro\|producao\|operador`), `turno`, `password_hash`, `ativo`, `created_at` | `CHECK` em `role` |
| `operadores_mes` | `OperadorMES` | `matricula` (PK), `nome`, `turno`, `pin_hash`, `ativo`, `avatar` | `CHECK` em `turno` |
| `centros_trabalho` | `CentroTrabalho` | `id`, `codigo` (UNIQUE), `nome`, `capacidade`, `eficiencia`, `operador_padrao`, `status`, `status_operacional` | Estados sincronizados com Andon |
| `produtos` | `Produto` | `id`, `nome`, `codigo` (UNIQUE), `numero_desenho`, `categoria`, `spec`, `ativo` | PK autoincrement |
| `roteiros`, `roteiro_componentes`, `roteiro_operacoes` | `RoteiroProduto`, `ComponenteRoteiro`, `OperacaoRoteiro` | Hierarquia Produto → Componentes → Operações (`centro`, `codigo_maquina_padrao`, `tempo`) | `ON DELETE CASCADE` |
| `materiais_estoque` | `MaterialEstoque` | `id`, `nome`, `categoria`, `quantidade`, `minimo`, `localizacao`, `unidade`, `reservado`, `comprimento_barra_padrao` | Precisão 3 casas decimais (`round3`) |
| `boms`, `bom_itens` | `BoM`, `ItemBoM` | `bom_id`, `material_id`, `tipo_consumo` (`linear_metros\|unitario`), `nome_peca`, `medida_mm`, `perda_corte_mm`, `qtd_pecas_por_produto`, `quantidade_por_unidade`, `unidade` | `ON DELETE CASCADE` |
| `ordens_producao` | `OrdemProducao` | `id` (`TEXT PK`), `produto`, `produto_id`, `numero_desenho`, `serie`, `quantidade`, `data_inicio`, `previsao_entrega`, `status`, `progresso`, `operador`, `prioridade`, `observacoes`, `etapa_atual`, `status_estoque` | `CHECK` em `status`, `prioridade` e `status_estoque` |
| `op_etapas` | `EtapaExecucaoOP` | `id`, `op_id`, `numero_etapa`, `descricao_etapa`, `codigo_maquina_padrao`, `tempo_ciclo_minutos`, `saldo_residual`, `status_execucao` | `idx_op_etapas_op(op_id, numero_etapa)` |
| `op_reservas_material` | `ReservaMaterialOP` | `id`, `op_id`, `material_id`, `material_nome`, `quantidade_necessaria`, `quantidade_reservada`, `unidade`, `atendido`, `faltante`, `detalhe_calculo` | `ON DELETE CASCADE` |
| `apontamentos_mes` | `ApontamentoMES` | `id`, `op_id`, `numero_etapa`, `descricao_etapa`, `operador_matricula`, `operador_nome`, `codigo_maquina`, `qtd_boas`, `refugo`, `motivo_refugo`, `data_hora_inicio`, `data_hora_fim`, `status` | `idx_apontamentos_op`, `idx_apontamentos_maq` |
| `paradas_maquina` | `ParadaMaquina` | `id`, `codigo_maquina`, `operador_matricula`, `operador_nome`, `motivo`, `status`, `data_hora_inicio`, `data_hora_fim`, `observacoes` | `idx_paradas_maq(codigo_maquina, status)` |
| `ordens_servico` | `OrdemServico` | `id` (`TEXT PK`), `cliente`, `produto`, `produto_id`, `quantidade`, `data`, `valor`, `status`, `observacoes` | — |
| `inspecoes_qualidade` | `InspecaoQualidade` | `id`, `produto`, `num_op`, `tipo`, `resultado`, `pressao_ensaio_bar`, `tempo_sustentacao_min`, `estanqueidade`, `observacoes`, `data`, `inspetor` | — |
| `logs_auditoria` | `LogAuditoria` | `id`, `usuario`, `acao`, `detalhes`, `data` | Append-only |

---

## 3. Extensões de Schema Implementadas (Fases 4–6) e Planejadas (Fases 7–8)

### 3.1 Fase 4 — BOM Multinível, OPs Dependentes & Capacidade em Horas/Dia (✅ Implementada)
- **`produtos`**:
  - `tipo_item TEXT NOT NULL DEFAULT 'acabado'` (`'materia_prima' | 'insumo' | 'semiacabado' | 'acabado'`).
- **`bom_itens`**:
  - `componente_produto_id INTEGER REFERENCES produtos(id) ON DELETE SET NULL` (permite compor um Produto Acabado a partir de Semiacabados fabricados internamente).
- **`ordens_producao`**:
  - `op_pai_id TEXT REFERENCES ordens_producao(id) ON DELETE CASCADE` (null para OP independente/pai; preenchido nas OPs filhas);
  - `tipo_op TEXT NOT NULL DEFAULT 'padrao'` (`'padrao' | 'pai_montagem' | 'filha_componente'`);
  - `modo_liberacao_montagem TEXT NOT NULL DEFAULT 'jogo_completo'` (`'jogo_completo' | 'estrito_100'`).
- **`centros_trabalho`**:
  - `capacidade_horas_dia REAL NOT NULL DEFAULT 8.0` (substitui semanticamente a capacidade fixa em peças/dia para cálculo dinâmico e APS).

### 3.2 Fase 5 — Desenhos Técnicos & Governança de Turno / Validação (✅ Implementada)
- **`desenhos_anexos` (`DesenhoAnexo`)**:
  - `id`, `produto_id`, `op_id` (opcional), `nome_arquivo`, `mime_type` (`application/pdf | image/png | image/jpeg`), `caminho_relativo`, `tamanho_bytes`, `enviado_por`, `criado_em`.
- **`apontamentos_mes`**:
  - `validacao_status TEXT NOT NULL DEFAULT 'Aprovado'` (`'Aprovado' | 'Pendente' | 'Rejeitado'`);
  - `fechado_automaticamente INTEGER NOT NULL DEFAULT 0`;
  - `validado_por TEXT`, `validado_em TEXT`, `justificativa_supervisor TEXT`.
- **`paradas_maquina`**:
  - `comentario_retomada TEXT` (obrigatório quando duração $\ge$ parâmetro `comentario_parada_min`).
- **`parametros_sistema` (`ParametrosSistema`)**:
  - `chave TEXT PRIMARY KEY`, `valor TEXT NOT NULL`, `atualizado_por TEXT`, `atualizado_em TEXT` (chaves iniciais ativas: `fim_turno`, `comentario_parada_min`).

### 3.3 Fase 6 — Parâmetros, Segurança de Conta & Saúde / Backups (✅ Implementada)
- **`parametros_sistema` (`ParametrosSistema`)**:
  - `oee_meta_padrao` (padrão `85`) e `retencao_backup_dias` (padrão `30`) somadas a `fim_turno` e `comentario_parada_min`.
- **`usuarios`**:
  - `trocar_senha_proximo_acesso INTEGER NOT NULL DEFAULT 0`, `tentativas_falhas INTEGER NOT NULL DEFAULT 0`, `bloqueado_ate TEXT`.
- **`backups_historico` (`BackupHistoricoItem`)**:
  - `id`, `arquivo_nome`, `tamanho_bytes`, `tipo` (`'automatico' | 'manual'`), `criado_por`, `criado_em`.

### 3.4 Fases 7 & 8 — APS & Custos Reais
- **Custos (Fase 8, adiada)**:
  - `materiais_estoque.custo_unitario REAL NOT NULL DEFAULT 0`;
  - `centros_trabalho.custo_hora_maquina REAL NOT NULL DEFAULT 0`;
  - `operadores_mes.custo_hora_operador REAL NOT NULL DEFAULT 0`.

### 3.5 Etapa 2 — Numeração Hierárquica de OPs e Desenhos (✅ implementada)
- **`ordens_producao.id`**: formato `0001` (pai) e `0001.001` (filha), conforme [`03_regras_negocio.md` §9](03_regras_negocio.md). Regras em `src/domain/numeracao.ts`, usadas pelo servidor e pelo modo offline. `op_pai_id` continua existindo. A listagem vem ordenada com a pai mais nova primeiro, seguida das suas filhas.
- **`produtos.numero_desenho`**: formato `FFF.TTT.NNN`, validado no cadastro de produto (campo opcional "Nº do desenho"). Produto novo não recebe mais `DES-###` automático.
- **Seed**: `seedInitialData` (servidor) e o modo offline leem a mesma fonte, `src/services/defaultSeed.ts` (exemplo do [`07_dados_exemplo.md`](07_dados_exemplo.md)).
- **Revisão do desenho (✅)**: `produtos.revisao_desenho` (revisão atual, padrão `A`) e `ordens_producao.revisao_desenho` (revisão com que a OP foi liberada). Regras em `src/domain/numeracao.ts` (`revisaoDesatualizada`).
- **Ainda não feito**: cadastro de famílias/tipos de componente.
