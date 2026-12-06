# 01. Plano Mestre — Casillas Fábrica (MES & PCP)

> Antigo nome: Sistema Fábrica PRO. Atualizado em 06/12/2026.

## 1. Visão Geral e Estado Atual

O **Casillas Fábrica** (antes Sistema Fábrica PRO) é uma plataforma web On-Premise que unifica **PCP (Planejamento e Controle da Produção)**, **Engenharia de Produto** e **MES (Manufacturing Execution System)** para indústrias mecânicas e hidráulicas (cilindros hidráulicos, eixos, blocos e conjuntos usinados).

### Baseline Atual (Fases 1 a 7 Concluídas)
- **Arquitetura Cliente-Servidor LAN On-Premise**:
  - **Frontend**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4, com regras puras isoladas em `src/domain/`, serviços HTTP/SSE em `src/services/` e gerenciamento de estado em `src/hooks/useFabricaStore.ts`.
  - **Backend**: API REST em **Node/Express (`server.ts` + `server/`)** com banco relacional **SQLite** em modo **WAL (`PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`)**, autenticação **JWT + RBAC** e atualizações em tempo real via **SSE (`/api/v1/stream/andon`)**.
- **Módulos Operacionais Entregues**:
  - **Chão de Fábrica (MES)**: `TerminalOperadorView` (Modo Kiosk, multi-máquina, fluxo contínuo, trava de teto, leitura QR por câmera `html5-qrcode` e leitor USB HID, visualização de Desenho Técnico, retomada assistida com comentário obrigatório), `PainelAndonView` (Modo TV ao vivo via SSE + leitura QR), **Banner vermelho fixo de alerta Andon no topo**, `FilaValidacaoView` (fechamento de turno e aprovação/rejeição do supervisor), `ConsultaOPView` (rastreabilidade, desenho técnico, CSV e Ficha de Fabricação imprimível com QR por etapa) e `ManualView` (guia interativo por perfil).
  - **PCP, APS, Engenharia, Relatórios & Saúde**: `DashboardView` (OEE global com meta configurável), `CargaMaquinasView` (**APS: Matriz de Carga Diária, Linha do Tempo/Gantt OP Pai + Filhas, detecção de gargalos > 100%, nivelamento finito e reagendamento**), `RelatoriosView` (**OEE por Máquina D×P×Q**, **Pareto de Paradas 80/20**, **Aging de OPs**, **Produtividade por Operador** com exportação CSV/Excel/PDF), `KanbanView`, `ProducaoView` (explosão BOM multinível com OPs Pai/Filhas), `OrdensServicoView`, `RoteiroView`, `BomView`, `WorkcentersView`, `ProdutosView`, `QualidadeView`, `EstoqueView`, `HistoricoView` (histórico global paginado de apontamentos + auditoria), `SaudeSistemaView` (monitoramento SQLite/WAL, alerta > 24h e backups físicos `.db`) e `ConfigView` (Central QR Admin, reset/desbloqueio de senhas e Parâmetros Operacionais).

---

## 2. Diagnóstico de Evolução e Correções Estruturais Mapeadas (resolvido na Fase 4)

> Histórico: os 5 ajustes abaixo foram identificados antes da Fase 4 e já foram implementados. Ficam aqui como registro do porquê de cada regra.

Durante a validação operacional do baseline atual (Fases 1–3) e análise comparativa com padrões industriais (SAP PP, Siemens Opcenter, TOTVS Protheus, Odoo, Nomus), foram identificados **5 ajustes estruturais prioritários** e **6 evoluções funcionais** que precisam ser incorporados **antes** de avançar para o APS e Custo Real:

1. **Erro estrutural de OP Única Achatada → BOM Multinível com OPs Dependentes**:
   - *Problema atual*: ao gerar uma OP de um produto composto (ex.: Cilindro Hidráulico), `gerarEtapasDaOp` e `registrar_etapas_roteiro_para_op` achatam todos os componentes (Haste, Camisa, Êmbolo, Montagem) em uma fila linear única (`10, 20, 30...`). Como a trava sequencial exige o início da etapa anterior, peças independentes (ex.: Camisa esperando a Haste) ficam bloqueadas em paralelo, refugo de uma peça contamina o teto da outra e toda a matéria-prima é baixada de uma só vez na Etapa 10.
   - *Correção*: separar **Matéria-Prima/Insumo**, **Item Fabricado (Semiacabado)** e **Produto Acabado**, permitindo BoM e Roteiro independentes por item e explosão automática de **OPs Dependentes (OP Pai de Montagem → OPs Filhas por componente fabricado)**, com QR individual por OP filha e liberação inteligente da montagem.
2. **Capacidade de Postos de Trabalho em `peças/dia` → `horas/dia` com cálculo por peça**:
   - *Problema atual*: máquinas exibem capacidade fixa em `peças/dia` (ex.: `45 peças/dia`), o que não representa a realidade da usinagem com tempos de ciclo variáveis.
   - *Correção*: cadastrar capacidade base em **`horas/dia`** (`capacidadeHorasDia`, considerando turnos) e calcular dinamicamente `peças/dia` com base no tempo de ciclo da operação/OP ativa ou de uma peça selecionada em simulador no card da máquina.
3. **Kanban simplificado com `+15%` legado e `%` solto**:
   - *Problema atual*: cartões exibem botão legado `+15%` e percentual global sem visibilidade real por operação.
   - *Correção*: exibir contagem real em **peças produzidas / meta / saldo / refugo por operação**, prazo/atraso, status de estoque e progresso das OPs filhas, removendo o `+15%`.
4. **Geração de QR Codes exposta no Terminal do Operador**:
   - *Correção*: restringir a geração/impressão em lote de **Crachás QR**, **Etiquetas de Máquinas/Andon** e **Etiquetas de OP** à área exclusiva do **Administrador/PCP**, deixando o terminal do chão de fábrica apenas para leitura (`Bipar`).
5. **Layout da Ficha de Fabricação da OP em telas estreitas/mobile**:
   - *Correção*: corrigir o vazamento horizontal da coluna direita (*Data / Hora*) na tabela *Roteiro de Operações* da `ConsultaOPView`.

---

## 3. Roadmap Oficial de Desenvolvimento (8 Fases)

| Fase | Nome | Status | Escopo Técnico e Entregáveis Principais | Critério de Conclusão |
| :--- | :--- | :--- | :--- | :--- |
| **Fase 1** | **Refatoração Frontend & Camada de Serviços** | ✅ Concluída | Extração de `src/domain/*`, `src/services/*`, `src/hooks/*` e desacoplamento de `src/App.tsx`. | 100% das telas operando via serviços assíncronos e domínio puro testado. |
| **Fase 2** | **Backend On-Premise (`Flask + SQLite + JWT`)** | ✅ Concluída | API REST (primeiro em Flask, hoje em Node/Express em `server/`), SQLite WAL + FK, `BEGIN IMMEDIATE`, JWT + RBAC, SSE em tempo real e migração completa do cliente. | Múltiplos navegadores na LAN compartilhando estado fabril sem conflito. |
| **Fase 3** | **Leitor QR Code / Código de Barras & Kiosk** | ✅ Concluída | Câmera (`html5-qrcode`) + leitor USB HID, QR em OPs/etapas/máquinas/crachás e Modo Kiosk no terminal. | Operador inicia/fecha produção e aciona paradas bipando códigos QR. |
| **Fase 4** | **Correções Estruturais & BOM Multinível** | ✅ Concluída | Classificação de itens (`Matéria-Prima`, `Semiacabado`, `Acabado`), **BOM Multinível + OPs Dependentes (Pai/Filhas)** com liberação configurável (Estrita ou por Jogo Completo), capacidade em **`horas/dia`** com cálculo dinâmico por peça, **Kanban em peças por operação**, **Central de QR no Admin** e correção responsiva da Ficha da OP. | OPs filhas rodam em paralelo sem bloqueio cruzado; montagem respeita saldo de peças filhas; máquinas calculam capacidade real em horas/dia. |
| **Fase 5** | **Chão de Fábrica Completo, Desenhos & Governança de Turno** | ✅ Concluída | Anexo e visualizador de **Desenho Técnico (PDF/Imagem)** por Produto/OP no Terminal do Operador, Produtos e Consulta OP; **Banner vermelho fixo de Andon** no topo; comentário obrigatório em paradas `>= X min`; **Fechamento automático de fim de turno** + **Fila de Validação do Supervisor**; visão em tabela nos Roteiros e **Manual interativo** por perfil. | Operador consulta desenho técnico na tela da máquina; fim de turno fecha apontamentos esquecidos para validação do supervisor. |
| **Fase 6** | **Relatórios Gerenciais, Histórico Global & Saúde do Sistema** | ✅ Concluída | **Relatórios** (**OEE por Máquina D×P×Q**, **Pareto de Paradas**, **Aging de OPs**, **Produtividade por Operador**) com exportação CSV/Excel/PDF; **Histórico Global de Apontamentos** paginado/filtrável; **Painel de Saúde do Sistema** (tamanho `.db`, backups físicos automáticos e retenção, alerta > 24h) e bloqueio/reset/troca de senhas no Admin. | Supervisão acompanha Pareto 80/20, OEE real por máquina e saúde/backups físicos do servidor. |
| **Fase 7** | **Linha do Tempo & Carga de Máquinas (APS)** | ✅ Concluída | Cruzamento entre horas programadas das OPs (incluindo OPs filhas e dependências de montagem) e `capacidadeHorasDia` das máquinas, com **Matriz de Carga Diária**, **Linha do Tempo/Gantt** (`CargaMaquinasView`), simulação de **Carga Bruta (Gargalos > 100%)** vs **Nivelamento Finito**, reagendamento inline e exportação CSV/Excel/PDF. | PCP visualiza sobrecarga por máquina, datas previstas em capacidade finita e reagenda OPs antes da liberação. |
| **Fase 8** | **Apuração de Custo Real da OP** | ⏸️ Adiada (decisão do Igor) | Custo unitário/metro nos materiais, custo hora/máquina e custo hora/operador. Consolidação previsto vs. real por OP Filha com *roll-up* automático de custo para a OP Pai de Produto Acabado e relatórios em `ConsultaOPView` / `DashboardView`. | Cada OP concluída exibe custo real de MP, insumos, máquina/mão de obra, perda por refugo e desvio vs. orçado. |

---

## 4. Trabalho Feito Após a Fase 7 (dezembro/2026)

- **Identidade visual Casillas Fábrica** (PR #2): tema escuro com as cores da marca, logo Casillas, menu com busca, atalhos fixados e grupos que expandem, abas dentro do Dashboard e do Terminal.
- **HTML offline corrigido** (PR #2): `public/sistema_fabrica_pro.html` volta a abrir no celular.
- **Correções** (PR #3): OEE sem produção mostra "—" em vez de valores fixos; `npm run start` funciona (`tsx server.ts --producao`); `JWT_SECRET` documentado no `.env.example`; emojis removidos das telas; README corrigido.

---

## 5. Próximas Etapas (ordem combinada em 06/12/2026)

| # | Etapa | Status | O que entrega |
| :--- | :--- | :--- | :--- |
| 1 | **Documentação atualizada** | ✅ Concluída (PR #4) | Plano, arquitetura e regras alinhados ao código; guia de teste; regras de numeração. |
| 2 | **Dados de exemplo do cilindro + nova numeração** | ✅ Concluída | Apagar os dados inventados atuais e criar o exemplo *Cilindro CH-100x60* ([`07_dados_exemplo.md`](07_dados_exemplo.md)). OP e desenho no formato hierárquico ([`03_regras_negocio.md` §9](03_regras_negocio.md)). |
| 3 | **Testes automáticos** | ✅ Concluída | Testes das regras de domínio (`src/domain/`) e da API (login, permissões, OP pai/filhas, estoque, apontamento). |
| 4 | **CI no GitHub** | ✅ Concluída | Workflow que roda `npm run lint`, os testes e o build a cada PR. Substituiu o workflow Jekyll, que não testava o sistema. |
| 5 | **Instalador Windows** | ✅ Concluída | `windows\instalar.bat` instala em dois cliques e cria o atalho ([`08_instalar_windows.md`](08_instalar_windows.md)). Substitui o Docker como forma de instalar na fábrica. |
| 6 | **Docker** | 🗓️ Opcional | Só se o servidor da fábrica for Linux. |
| — | **Fase 8 (custo real)** | ⏸️ Adiada | Só começa quando o Igor decidir. Tamanho estimado: médio para grande. |

Decisões registradas:
- O projeto **MES-APS-unificado** (Python/Flask) foi comparado em 06/12/2026. Decisão: seguir com o Casillas Fábrica. Ideias trazidas de lá: testes automáticos desde o início e instalação por Docker.
- Codespaces não será usado (cota gratuita esgotada). O teste pelo celular é feito pelo HTML offline e os testes automáticos rodam na nuvem a cada mudança. Ver [`06_como_testar.md`](06_como_testar.md).
