# Casillas Fábrica — MES & PCP Integrado

Sistema web completo de **Planejamento e Controle da Produção (PCP)** integrado ao **Chão de Fábrica (MES — Manufacturing Execution System)**, projetado para operar em rede local (LAN On-Premise) em indústrias mecânicas e hidráulicas (cilindros hidráulicos, eixos, blocos e conjuntos usinados).

---

## 📌 Estado Atual do Projeto

| Marco | Status | Escopo Entregue |
| :--- | :--- | :--- |
| **Fase 1** | ✅ Concluída | Desacoplamento do domínio (`src/domain/`), serviços assíncronos (`src/services/`) e hooks (`src/hooks/`). |
| **Fase 2** | ✅ Concluída | Backend On-Premise **SQLite (WAL + FK ON)** (hoje servido por Node/Express em `server/`), autenticação **JWT + RBAC** e tempo real via **SSE**. |
| **Fase 3** | ✅ Concluída | **Leitor de Código de Barras / QR Code** (câmera + USB HID), etiquetas/crachás QR, Ficha de OP com QR por etapa e **Modo Kiosk**. |
| **Fase 4** | ✅ Concluída | **BOM Multinível + OPs Dependentes (OP Pai/Filhas)**, classificação de itens, capacidade em **horas/dia**, Kanban com contagem por operação, **Central de QR** no Admin e Ficha de OP responsiva. |
| **Fase 5** | ✅ Concluída | **Desenhos Técnicos (PDF/PNG/JPEG)** por Produto/OP com visualizador em tela cheia, **Banner vermelho fixo de Andon** no topo, comentário obrigatório em paradas `>= X min`, **Fechamento automático de fim de turno + Fila de Validação**, visão em tabela nos Roteiros e **Manual interativo** por perfil. |
| **Fase 6** | ✅ Concluída | **Relatórios Gerenciais (`RelatoriosView`)** (OEE por Máquina D×P×Q, Pareto 80/20 de Paradas, Aging de OPs, Produtividade por Operador) com exportação CSV/Excel/PDF, **Histórico Global de Apontamentos** paginado, **Saúde do Sistema & Backups físicos SQLite** com retenção e alerta > 24h, além de bloqueio/reset/troca de senhas. |
| **Fase 7** | ✅ Concluída | **Linha do Tempo & Carga de Máquinas — APS (`CargaMaquinasView`)** com Matriz de Carga Diária, Gantt agrupado (OP Pai/Filhas), detecção de gargalos (`>100%`), nivelamento em capacidade finita, reagendamento inline e exportação CSV/Excel/PDF. |
| **Visual Casillas** | ✅ Concluída | Identidade Casillas Fábrica (tema escuro, logo, menu com busca e abas), HTML offline corrigido e correções de OEE, `npm run start` e `JWT_SECRET` (PRs #2 e #3). |
| **Fase 8** | ⏸️ Adiada | Apuração de Custo Real da OP. Só começa quando houver decisão. |

**Próximas etapas:** dados de exemplo do cilindro com numeração hierárquica de OPs e desenhos, testes automáticos, CI e Docker. Detalhes em [`docs/01_plano_mestre.md`](docs/01_plano_mestre.md#5-próximas-etapas-ordem-combinada-em-06122026).

---

## ✨ Funcionalidades Disponíveis Hoje

### 1. Chão de Fábrica (MES), QR Code, Desenhos & Kiosk
- **Terminal do Operador (`TerminalOperadorView`)**:
  - Modo **Kiosk** em tela cheia para tablets/totens de chão de fábrica, com controle de acesso por matrícula/crachá.
  - Leitura de **QR Code / Código de Barras** por câmera (`html5-qrcode`) ou leitor USB HID (emulação de teclado) para selecionar operador, OP, etapa, máquina ou acionar paradas.
  - Visualizador inline de **Desenho Técnico (PDF/PNG/JPEG)** com zoom diretamente da tela do operador ou da Consulta de OP.
  - Operação **multi-máquina** com cronômetros independentes em tempo real (`tabular-nums`).
  - **Fluxo contínuo entre etapas** e **trava de teto produtivo** (garantida no cliente e no servidor SQLite).
  - Registro obrigatório de motivo de refugo e contadores rápidos por toque (`-5`, `-1`, `+1`, `+5`).
- **Painel Andon & Banner Global (`PainelAndonView`)**:
  - Sincronização instantânea via **SSE (Server-Sent Events)** entre múltiplos terminais e TVs da fábrica.
  - **Banner vermelho fixo no topo** quando houver qualquer máquina parada, exibindo tempo decorrido e acesso rápido ao Painel Andon.
  - 4 estados visuais explícitos (**Parada**, **Manutenção**, **Produzindo**, **Disponível**), **Modo TV**, retomada assistida com comentário técnico obrigatório para paradas longas (`>= X min`) e acionamento/retomada via leitor QR.
- **Governança de Turno & Fila de Validação (`FilaValidacaoView`)**:
  - Encerramento automático de apontamentos esquecidos em aberto no fim do turno para revisão do supervisor antes do backflush no estoque e entrada em acabados.
- **Consulta & Ficha de OP (`ConsultaOPView`)**:
  - Busca direta ou via QR Code (`Bipar OP`), visualização do Desenho Técnico, rastreabilidade multinível Pai/Filhas, cálculo de rendimento/yield, exportação **CSV** e **Ficha de Fabricação** imprimível com QR da OP e QR individual por etapa.

### 2. Engenharia, BoM Multinível & Almoxarifado Inteligente
- **Estruturas de Produto (`BomView`) & OPs Dependentes**: classificação de itens (**Matéria-Prima**, **Insumo**, **Semiacabado**, **Acabado**), conversão automática de **mm → metros** para barras/tubos e explosão multinível gerando OPs Filhas vinculadas automaticamente.
- **Roteiros (`RoteiroView`)**: visão em **Cards** ou **Tabela** sequencial filtrada por produto/desenho.
- **Reserva na OP & Baixa Automática / Backflush (`EstoqueView` e `ModalNovaOrdem`)**: reserva atômica no SQLite ao criar/editar OP, verificação de saldo disponível real (`físico - reservado`), baixa automática no apontamento aprovado e entrada automática em **Produtos Acabados** na conclusão da etapa final.

### 3. Gestão PCP, Relatórios, Saúde & Segurança
- **Dashboard Geral (`DashboardView`)** com cálculo de **OEE Global** (Disponibilidade × Performance × Qualidade) contra meta configurável, resumo de OPs, paradas e alertas de estoque mínimo.
- **Carga de Máquinas & Linha do Tempo APS (`CargaMaquinasView`)**: matriz diária de capacidade por máquina, detecção de gargalos (`>100%`), simulação de **Nivelamento Finito**, **Gantt agrupado OP Pai/Filhas**, reagendamento inline e exportação CSV/Excel/PDF.
- **Relatórios Gerenciais (`RelatoriosView`)**: **OEE por Máquina**, **Pareto 80/20 de Paradas** (gráfico SVG + tabela), **Aging de OPs** e **Produtividade por Operador**, com exportação **CSV**, **Excel (.xls)** e **PDF**.
- **Saúde do Sistema, Backups & Nuvem Google Drive (`SaudeSistemaView`, `HistoricoView`, `GoogleDriveModal`)**: monitoramento de `.db` + WAL, alerta > 24h sem backup, execução e download de backups físicos `.db` com retenção configurável, sincronização e armazenamento em nuvem no **Google Drive (Google Workspace)** e consulta paginada/filtrável de apontamentos MES + auditoria.
- **Quadro Kanban (`KanbanView`)**, **Ordens de Produção (`ProducaoView`)**, **Ordens de Serviço (`OrdensServicoView`)**, **Postos & Máquinas (`WorkcentersView` com `horas/dia` e simulador)**, **Produtos (`ProdutosView`)**, **Qualidade (`QualidadeView`)**, **Manual Operacional (`ManualView`)** e **Administração/Backup (`ConfigView`)**.
- Autenticação real com **JWT + RBAC**, bloqueio por tentativas inválidas, reset/troca obrigatória de senha e logs *append-only* no SQLite.

---

## 🛠️ Stack Tecnológica

- **Frontend**: React 19, TypeScript, Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), Motion (`motion/react`), Lucide React, `html5-qrcode`, `qrcode`, `jsPDF` + `jspdf-autotable`.
- **Servidor principal**: Node.js 22.13+ + Express (`server.ts`, porta `3000`) com API REST, SSE e SQLite nativo (`node:sqlite`) em `server/`. É o backend usado por `npm run dev` e `npm run start`.
- **Backend alternativo (opcional, em `backend/`)**: Python 3.11+, Flask, SQLite 3 (`WAL mode` + `foreign_keys = ON`), PyJWT / Werkzeug Security, Waitress (Windows) / Gunicorn (Linux).

---

## 📁 Estrutura do Projeto

```text
├── backend/                     # Versão antiga em Python/Flask (não usada pelos comandos npm)
│   ├── app.py                   # API REST Flask, rotas SSE (/api/v1/stream/andon) e auth
│   ├── auth.py                  # JWT + PBKDF2/scrypt + RBAC + login rápido por crachá
│   ├── db.py                    # Conexão SQLite WAL, seed inicial e transações BEGIN IMMEDIATE
│   ├── domain_rules.py          # Regras MES e backflush validadas no servidor
│   ├── schema.sql               # DDL relacional SQLite
│   ├── requirements.txt
│   └── README_ON_PREMISE.md
├── docs/
│   ├── 01_plano_mestre.md       # Plano Mestre: fases, estado e próximas etapas
│   ├── 02_arquitetura.md        # Arquitetura atual e evoluções planejadas
│   ├── 03_regras_negocio.md     # Regras PCP, Estoque, MES e numeração de OP/desenho
│   ├── 04_modelo_dados.md       # Entidades TypeScript e schema SQLite
│   ├── 05_guia_estilo.md        # Identidade Casillas, UI/UX industrial e código
│   ├── 06_como_testar.md        # Como testar: celular, testes automáticos, PC
│   └── 07_dados_exemplo.md      # Dados de exemplo: Cilindro CH-100x60
├── server.ts                    # Servidor Express + Vite dev middleware (porta 3000)
├── server/                      # API: routes.ts, auth.ts (JWT/RBAC), sqliteDb.ts (banco e seed)
├── package.json
└── src/
    ├── App.tsx                  # Orquestração de views, modais e sessão
    ├── types.ts                 # Contratos TypeScript de domínio
    ├── index.css                # Tailwind v4 + regras @media print
    ├── domain/                  # Regras puras: BoM, estoque, indicadores OEE, MES, scanner QR
    ├── services/                # Cliente HTTP/SSE (apiClient), authSession e serviços por domínio
    ├── hooks/                   # Store global (useFabricaStore) e leitor USB HID (useBarcodeHidScanner)
    ├── utils/                   # Exportação PDF e helpers de armazenamento
    └── components/              # Views principais, QrCodeImg e modais em components/modals/
```

---

## 🚀 Como Executar

### 1. Pré-requisitos
- **Node.js 22.13 ou mais novo** (o servidor usa o SQLite nativo do Node, `node:sqlite`). No Windows, use o instalador LTS de nodejs.org.
- Python **não** é necessário para rodar o sistema. Ele só é usado pelo backend alternativo em `backend/`.

### 2. Rodar o sistema
```bash
npm install

# opcional, mas recomendado: copie .env.example para .env e defina JWT_SECRET
# (sem ele, todos precisam entrar de novo sempre que o servidor reiniciar)

# desenvolvimento (recarrega ao editar)
npm run dev

# produção (rede local da fábrica)
npm run build
npm run start
```

Abra `http://localhost:3000`. No primeiro acesso você cria o usuário administrador. Outros computadores e tablets da rede acessam por `http://IP-do-servidor:3000`.

**Sem instalar nada:** `public/sistema_fabrica_pro.html` abre direto no navegador (inclusive no celular) em modo offline, com dados de exemplo salvos no próprio navegador. Endereço e outros jeitos de testar em [`docs/06_como_testar.md`](docs/06_como_testar.md).

### 3. Scripts Disponíveis (`package.json`)

| Comando | Descrição |
| :--- | :--- |
| `npm run dev` | Inicia o servidor Express + Vite (API, SSE e SQLite) na porta `3000` |
| `npm run start` | Inicia o servidor em modo produção, servindo a pasta `dist/` (rode `npm run build` antes) |
| `npm run lint` | Verifica tipagem TypeScript (`tsc --noEmit`) |
| `npm test` | Roda os testes automáticos (`tests/`): regras de domínio e API com banco temporário |
| `npm run build` | Gera o build de produção (`vite build && node scripts/build-single-html.cjs`) |
| `npm run preview` | Visualiza o build localmente |

Antes de cada PR rode `npm run lint`, `npm test` e `npm run build`. O GitHub roda os mesmos três a cada PR (`.github/workflows/ci.yml`).

> `backend/README_ON_PREMISE.md` descreve a implantação do backend antigo em Python (Waitress/Gunicorn). Para o sistema atual, use `npm run build` + `npm run start` no servidor da fábrica.
