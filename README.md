# 🏭 Sistema Fábrica PRO — MES & PCP Integrado

Sistema web completo de **Planejamento e Controle da Produção (PCP)** integrado ao **Chão de Fábrica (MES — Manufacturing Execution System)**, projetado para operar em rede local (LAN On-Premise) em indústrias mecânicas e hidráulicas (cilindros hidráulicos, eixos, blocos e conjuntos usinados).

---

## 📌 Estado Atual do Projeto

| Marco | Status | Escopo Entregue |
| :--- | :--- | :--- |
| **Fase 1** | ✅ Concluída | Desacoplamento do domínio (`src/domain/`), serviços assíncronos (`src/services/`) e hooks (`src/hooks/`). |
| **Fase 2** | ✅ Concluída | Backend On-Premise **Python / Flask + SQLite (WAL + FK ON)**, autenticação **JWT + RBAC** e tempo real via **SSE**. |
| **Fase 3** | ✅ Concluída | **Leitor de Código de Barras / QR Code** (câmera + USB HID), etiquetas/crachás QR, Ficha de OP com QR por etapa e **Modo Kiosk**. |
| **Fase 4** | ✅ Concluída | **BOM Multinível + OPs Dependentes (OP Pai/Filhas)**, classificação de itens, capacidade em **horas/dia**, Kanban com contagem por operação, **Central de QR** no Admin e Ficha de OP responsiva. |
| **Fase 5** | ✅ Concluída | **Desenhos Técnicos (PDF/PNG/JPEG)** por Produto/OP com visualizador em tela cheia, **Banner vermelho fixo de Andon** no topo, comentário obrigatório em paradas `>= X min`, **Fechamento automático de fim de turno + Fila de Validação**, visão em tabela nos Roteiros e **Manual interativo** por perfil. |
| **Fase 6** | ✅ Concluída | **Relatórios Gerenciais (`RelatoriosView`)** (OEE por Máquina D×P×Q, Pareto 80/20 de Paradas, Aging de OPs, Produtividade por Operador) com exportação CSV/Excel/PDF, **Histórico Global de Apontamentos** paginado, **Saúde do Sistema & Backups físicos SQLite** com retenção e alerta > 24h, além de bloqueio/reset/troca de senhas. |
| **Fase 7** | ✅ Concluída | **Linha do Tempo & Carga de Máquinas — APS (`CargaMaquinasView`)** com Matriz de Carga Diária, Gantt agrupado (OP Pai/Filhas), detecção de gargalos (`>100%`), nivelamento em capacidade finita, reagendamento inline e exportação CSV/Excel/PDF. |
| **Fase 8** | 🗓️ Próxima | Apuração de Custo Real da OP com *roll-up* das OPs filhas — ver [`docs/01_plano_mestre.md`](docs/01_plano_mestre.md). |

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
- **Gateway / Dev Server**: Node.js + Express (`server.ts`, porta `3000`) com proxy para `/api/*` e SSE.
- **Backend On-Premise**: Python 3.11+, Flask, SQLite 3 (`WAL mode` + `foreign_keys = ON`), PyJWT / Werkzeug Security, Waitress (Windows) / Gunicorn (Linux).

---

## 📁 Estrutura do Projeto

```text
├── backend/
│   ├── app.py                   # API REST Flask, rotas SSE (/api/v1/stream/andon) e auth
│   ├── auth.py                  # JWT + PBKDF2/scrypt + RBAC + login rápido por crachá
│   ├── db.py                    # Conexão SQLite WAL, seed inicial e transações BEGIN IMMEDIATE
│   ├── domain_rules.py          # Regras MES e backflush validadas no servidor
│   ├── schema.sql               # DDL relacional SQLite
│   ├── requirements.txt
│   └── README_ON_PREMISE.md
├── docs/
│   ├── 01_plano_mestre.md       # Plano Mestre atualizado (Fases 1–8)
│   ├── 02_arquitetura.md        # Arquitetura atual e evoluções planejadas
│   ├── 03_regras_negocio.md     # Especificação de regras PCP, Estoque e MES
│   ├── 04_modelo_dados.md       # Entidades TypeScript e schema SQLite
│   └── 05_guia_estilo.md        # Padrões UI/UX industrial e código
├── server.ts                    # Servidor Express + Vite dev middleware (porta 3000)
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
- **Node.js** 18+ e **npm** (ou **bun**)
- **Python** 3.11+

### 2. Desenvolvimento (Frontend + Backend)
```bash
# Instalar dependências Node
npm install

# Configurar ambiente Python do backend On-Premise
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r backend/requirements.txt

# Iniciar o servidor completo na porta 3000
npm run dev
```

### 3. Scripts Disponíveis (`package.json`)

| Comando | Descrição |
| :--- | :--- |
| `npm run dev` | Inicia o servidor Express + Vite + proxy para o backend Flask na porta `3000` |
| `npm run start` | Inicia o servidor Node em produção (`server.ts`) |
| `npm run lint` | Verifica tipagem TypeScript (`tsc --noEmit`) |
| `npm run build` | Gera o build de produção (`vite build && node scripts/build-single-html.cjs`) |
| `npm run preview` | Visualiza o build localmente |

Para instruções dedicadas de implantação em rede local fabril (Waitress/Gunicorn), consulte [`backend/README_ON_PREMISE.md`](backend/README_ON_PREMISE.md).
