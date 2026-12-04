# 04. Modelo de Dados — Entidades Atuais e Mapeamento Relacional (SQLite)

Este documento mapeia integralmente as interfaces de `src/types.ts` (estado atual do projeto) e define a estrutura relacional recomendada para a migração ao SQLite na Fase 2.

---

## 1. Diagrama de Relacionamentos (Visão Lógica)

```text
UsuarioApp (acesso sistema)       OperadorMES (apontamento chão)
                                         |
Produto 1---1 RoteiroProduto             | 1..N
   |            └── 1..N ComponenteRoteiro -> 1..N OperacaoRoteiro
   |
   +---0..1 BoM
   |          └── 1..N ItemBoM ---> MaterialEstoque
   |
   +---0..N OrdemProducao (OP)
   |          ├── 1..N EtapaExecucaoOP ---> (ref. CentroTrabalho.codigo)
   |          ├── 0..N ReservaMaterialOP -> MaterialEstoque
   |          └── 0..N ApontamentoMES ----> OperadorMES & CentroTrabalho
   |
   +---0..N OrdemServico (OS)
   +---0..N InspecaoQualidade (opcionalmente vinculada à OP)

CentroTrabalho 1---0..N ParadaMaquina ---> OperadorMES
LogAuditoria (trilha append-only de eventos do sistema)
```

---

## 2. Catálogo Completo de Entidades (`src/types.ts`)

### 2.1 `UsuarioApp` (`usuarios`)
Controle de sessão e permissões administrativas/operacionais.
| Campo TS | Tipo TS | Coluna SQLite Sugerida | Observações |
| :--- | :--- | :--- | :--- |
| `username` | `string` | `username TEXT PRIMARY KEY` (ou `id INTEGER PK` + `UNIQUE`) | Login único |
| `name` | `string` | `name TEXT NOT NULL` | Nome de exibição |
| `matricula` | `string?` | `matricula TEXT` | Vínculo opcional com `OperadorMES` |
| `role` | `'admin' \| 'engenheiro' \| 'producao' \| 'operador'` | `role TEXT NOT NULL CHECK(...)` | Papel RBAC |
| `turno` | `string?` | `turno TEXT` | Turno de trabalho |
| *(alvo)* | — | `password_hash TEXT NOT NULL`, `ativo INTEGER DEFAULT 1` | Necessário para JWT no Flask |

### 2.2 `OperadorMES` (`operadores_mes`)
Operadores do chão de fábrica que realizam apontamentos e paradas.
| Campo TS | Tipo TS | Coluna SQLite Sugerida | Observações |
| :--- | :--- | :--- | :--- |
| `matricula` | `string` | `matricula TEXT PRIMARY KEY` | Ex.: `'1024'` |
| `nome` | `string` | `nome TEXT NOT NULL` | Nome completo |
| `turno` | `'Turno A' \| 'Turno B' \| 'Turno C'` | `turno TEXT NOT NULL` | Turno padrão |
| `senha` | `string?` | `pin_hash TEXT` | PIN/crachá no modo Kiosk |
| `ativo` | `boolean` | `ativo INTEGER NOT NULL DEFAULT 1` | Status operacional |
| `avatar` | `string?` | `avatar TEXT` | Opcional |

### 2.3 `CentroTrabalho` (`centros_trabalho`)
Máquinas e postos operacionais da fábrica.
| Campo TS | Tipo TS | Coluna SQLite Sugerida | Observações |
| :--- | :--- | :--- | :--- |
| `id` | `number` | `id INTEGER PRIMARY KEY AUTOINCREMENT` | Identificador numérico |
| `codigo` | `string` | `codigo TEXT NOT NULL UNIQUE` | Ex.: `SR-01`, `CNC-01`, `TST-01` |
| `nome` | `string` | `nome TEXT NOT NULL` | Descrição do posto |
| `capacidade` | `number` | `capacidade INTEGER NOT NULL` | Peças/dia |
| `eficiencia` | `number` | `eficiencia REAL NOT NULL` | Eficiência nominal (%) usada no OEE |
| `operador` | `string` | `operador_padrao TEXT NOT NULL` | Operador padrão do posto |
| `status` | `'ativo' \| 'manutencao' \| 'parado'` | `status TEXT NOT NULL` | Campo legado sincronizado |
| `statusOperacional` | `'Ativa' \| 'Parada' \| 'Manutenção'?` | `status_operacional TEXT NOT NULL` | Usado pelo MES e Painel Andon |

### 2.4 `Produto` (`produtos`)
Catálogo técnico de produtos fabricados.
| Campo TS | Tipo TS | Coluna SQLite Sugerida | Observações |
| :--- | :--- | :--- | :--- |
| `id` | `number` | `id INTEGER PRIMARY KEY AUTOINCREMENT` | PK |
| `nome` | `string` | `nome TEXT NOT NULL` | Nome do produto |
| `codigo` | `string` | `codigo TEXT NOT NULL UNIQUE` | Ex.: `CH-100`, `EH-050`, `BH-400` |
| `numeroDesenho` | `string?` | `numero_desenho TEXT` | Ex.: `DES-100` |
| `categoria` | `string?` | `categoria TEXT` | Família/linha |
| `spec` | `string?` | `spec TEXT` | Especificações técnicas |
| `ativo` | `boolean?` | `ativo INTEGER DEFAULT 1` | Ativo no catálogo |

### 2.5 `RoteiroProduto`, `ComponenteRoteiro`, `OperacaoRoteiro`
Estrutura hierárquica de processos (`roteiros` → `roteiro_componentes` → `roteiro_operacoes`).
- **`RoteiroProduto`**: `id`, `produtoId` (`FK produtos.id`), `produtoNome`, `numeroDesenho?`, `componentes[]`.
- **`ComponenteRoteiro`**: `id`, `roteiro_id` (`FK`), `nome`, `ordem` (implícita na array), `operacoes[]`.
- **`OperacaoRoteiro`**: `id`, `componente_id` (`FK`), `titulo`, `descricao?`, `centro`, `codigoMaquinaPadrao?`, `tempo` (minutos), `concluida?`.

> **Nota de migração**: ao gerar uma OP, as operações do roteiro são desdobradas em linhas de `EtapaExecucaoOP` numeradas sequencialmente de 10 em 10 (`10, 20, 30...`).

### 2.6 `BoM` e `ItemBoM` (`boms` e `bom_itens`)
Lista técnica de materiais e medidas de corte por produto.
- **`BoM`**: `id` (PK), `nome`, `produtoId?` (`FK produtos.id`), `componentes: string[]` (resumo textual legado/fallback), `itens?: ItemBoM[]`.
- **`ItemBoM`** (`bom_itens`):
  | Campo TS | Tipo TS | Coluna SQLite Sugerida | Observações |
  | :--- | :--- | :--- | :--- |
  | `materialId` | `number?` | `material_id INTEGER REFERENCES materiais_estoque(id)` | Vínculo ao estoque |
  | `materialNome` | `string` | `material_nome TEXT NOT NULL` | Snapshot descritivo |
  | `tipoConsumo` | `'linear_metros' \| 'unitario'?` | `tipo_consumo TEXT NOT NULL DEFAULT 'unitario'` | Define cálculo em metros vs. unitário |
  | `nomePeca` | `string?` | `nome_peca TEXT` | Ex.: `Camisa`, `Haste`, `Êmbolo` |
  | `medidaMm` | `number?` | `medida_mm REAL` | Comprimento de corte em mm |
  | `perdaCorteMm` | `number?` | `perda_corte_mm REAL DEFAULT 0` | Perda de serra/sobremetal em mm |
  | `qtdPecasPorProduto` | `number?` | `qtd_pecas_por_produto INTEGER DEFAULT 1` | Peças dessa medida por unidade |
  | `quantidadePorUnidade` | `number` | `quantidade_por_unidade REAL NOT NULL` | Calculado em `m/un` ou qtd direta |
  | `unidade` | `string?` | `unidade TEXT NOT NULL` | Ex.: `metros`, `litros`, `kg`, `jogos`, `un` |

### 2.7 `MaterialEstoque` (`materiais_estoque`)
Saldo físico, reservas comprometidas e estoque de segurança.
| Campo TS | Tipo TS | Coluna SQLite Sugerida | Observações |
| :--- | :--- | :--- | :--- |
| `id` | `number` | `id INTEGER PRIMARY KEY AUTOINCREMENT` | PK |
| `nome` | `string` | `nome TEXT NOT NULL` | Nome do material/insumo/acabado |
| `categoria` | `'Matéria-prima' \| 'Produtos Acabados' \| 'Insumos' \| 'Componentes'` | `categoria TEXT NOT NULL` | Governa o ponto de backflush |
| `quantidade` | `number` | `quantidade REAL NOT NULL DEFAULT 0` | Saldo físico (precisão 3 casas) |
| `minimo` | `number` | `minimo REAL NOT NULL DEFAULT 0` | Estoque mínimo |
| `localizacao` | `string` | `localizacao TEXT` | Endereçamento físico |
| `unidade` | `string?` | `unidade TEXT NOT NULL DEFAULT 'un'` | `metros`, `jogos`, `litros`, `kg`, `un`, `peças` |
| `reservado` | `number?` | `reservado REAL NOT NULL DEFAULT 0` | Saldo reservado por OPs ativas |
| `comprimentoBarraPadrao` | `number?` | `comprimento_barra_padrao REAL` | Ex.: `6` m ou `3` m (informativo) |

### 2.8 `OrdemProducao`, `EtapaExecucaoOP`, `ReservaMaterialOP`
- **`OrdemProducao`** (`ordens_producao`):
  `id` (`TEXT PK`, ex.: `'OP-001'`), `produto`, `produtoId?` (`FK`), `numeroDesenho?`, `serie`, `quantidade` (`INTEGER`), `dataInicio`, `previsaoEntrega?`, `status` (`'planejado' | 'producao' | 'teste' | 'concluido' | 'pendente'`), `progresso` (`0..100`), `operador`, `prioridade?` (`'baixa' | 'media' | 'alta' | 'urgente'`), `observacoes?`, `etapaAtual?`, `statusEstoque?` (`'Liberado' | 'Pendente de Matéria-Prima'`).
- **`EtapaExecucaoOP`** (`op_etapas`):
  `id` (PK), `op_id` (`FK`), `numeroEtapa` (`10, 20...`), `descricaoEtapa`, `codigoMaquinaPadrao`, `tempoCicloMinutos`, `saldoResidual`, `statusExecucao` (`'Pendente' | 'Em Execução' | 'Concluída'`).
- **`ReservaMaterialOP`** (`op_reservas_material`):
  `id` (PK), `op_id` (`FK`), `materialId` (`FK`), `materialNome`, `quantidadeNecessaria`, `quantidadeReservada`, `unidade?`, `atendido` (`boolean`), `faltante`, `detalheCalculo?`.

### 2.9 `ApontamentoMES` (`apontamentos_mes`)
Registro de execução de máquina/operador com cronometragem real.
| Campo TS | Tipo TS | Coluna SQLite Sugerida | Observações |
| :--- | :--- | :--- | :--- |
| `id` | `number` | `id INTEGER PRIMARY KEY AUTOINCREMENT` | PK |
| `numOp` | `string` | `op_id TEXT NOT NULL REFERENCES ordens_producao(id)` | OP apontada |
| `numeroEtapa` | `number` | `numero_etapa INTEGER NOT NULL` | Etapa do roteiro |
| `descricaoEtapa` | `string` | `descricao_etapa TEXT NOT NULL` | Snapshot da descrição |
| `operadorMatricula` | `string` | `operador_matricula TEXT NOT NULL REFERENCES operadores_mes(matricula)` | Rastreabilidade operador |
| `operadorNome` | `string` | `operador_nome TEXT NOT NULL` | Snapshot do nome |
| `codigoMaquina` | `string` | `codigo_maquina TEXT NOT NULL REFERENCES centros_trabalho(codigo)` | Máquina utilizada |
| `qtdBoas` | `number \| null` | `qtd_boas INTEGER` | `NULL` enquanto `status = 'Ativo'` |
| `refugo` | `number` | `refugo INTEGER NOT NULL DEFAULT 0` | Peças refugadas |
| `motivoRefugo` | `string?` | `motivo_refugo TEXT` | Obrigatório se `refugo > 0` |
| `dataHoraInicio` | `string` | `data_hora_inicio TEXT NOT NULL` | ISO-8601 |
| `dataHoraFim` | `string?` | `data_hora_fim TEXT` | ISO-8601 |
| `status` | `'Ativo' \| 'Concluido'` | `status TEXT NOT NULL` | Estado do apontamento |

### 2.10 `ParadaMaquina` (`paradas_maquina`)
Registros Andon de interrupção de máquina:
`id` (PK), `codigoMaquina` (`FK`), `operadorMatricula` (`FK`), `operadorNome`, `motivo` (enum dos 6 motivos padrão), `status` (`'Ativa' | 'Encerrada'`), `dataHoraInicio`, `dataHoraFim?`, `observacoes?`.

### 2.11 `OrdemServico`, `InspecaoQualidade`, `LogAuditoria`
- **`OrdemServico`** (`ordens_servico`): `id` (`'OS-001'`), `cliente`, `produto`, `produtoId?`, `quantidade`, `data`, `valor`, `status`, `observacoes?`.
- **`InspecaoQualidade`** (`inspecoes_qualidade`): `id`, `produto`, `numOp?`, `tipo` (`'Hidráulico' | 'Dimensional' | 'Visual' | 'Funcional'`), `resultado` (`'aprovado' | 'reprovado' | 'pendente'`), `pressaoEnsaioBar?`, `tempoSustentacaoMin?`, `estanqueidade?`, `observacoes?`, `data?`, `inspetor?`.
- **`LogAuditoria`** (`logs_auditoria`): `id`, `usuario`, `acao`, `detalhes`, `data` (ISO-8601).
