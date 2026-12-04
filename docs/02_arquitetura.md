# 02. Arquitetura do Sistema — Implementação Atual & Evoluções Planejadas

## 1. Arquitetura Atual (Fases 1, 2 e 3 Implementadas)

```text
+-----------------------------------------------------------------------+
|  Clientes na Rede Local (Desktop PCP, Tablets, Kiosk, Painel TV)      |
|  React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Motion + QR Code  |
|  [Views/Modals] -> [Hooks: useFabricaStore / useBarcodeHidScanner]    |
|                 -> [src/services/* (apiClient HTTP + EventSource SSE)] |
|                 -> [src/domain/* (regras puras compartilhadas)]       |
+-----------------------------------+-----------------------------------+
                                    | HTTP REST (JSON + Bearer JWT)
                                    | SSE (/api/v1/stream/andon)
+-----------------------------------v-----------------------------------+
|  Gateway Dev/Prod (`server.ts` - Node/Express porta 3000)             |
|  Proxy `/api/*` -> Backend Flask + serve Vite (dev) / `dist/` (prod)  |
+-----------------------------------+-----------------------------------+
                                    |
+-----------------------------------v-----------------------------------+
|  Servidor On-Premise (`backend/` - Python 3.11+ / Flask)              |
|  Blueprints REST · `auth.py` (JWT/RBAC) · `domain_rules.py` (MES/BoM) |
|  Waitress (Windows) / Gunicorn gthread (Linux)                        |
+-----------------------------------v-----------------------------------+
|  Banco SQLite (`data/fabrica_pro.db`)                                 |
|  PRAGMA journal_mode = WAL · PRAGMA foreign_keys = ON · BEGIN IMMED.  |
+-----------------------------------------------------------------------+
```

### Stack em Uso (`package.json` & `backend/requirements.txt`)
- **Frontend**: React `^19.0.1`, TypeScript `~5.8.2`, Vite `^6.2.3`, Tailwind CSS v4 (`@tailwindcss/vite`), `motion` (`^12.23.24`), `lucide-react`.
- **QR Code & Impressão**: `html5-qrcode` (leitura por câmera), `qrcode` (geração SVG/Canvas), leitura global USB HID via `useBarcodeHidScanner.ts`, e `jspdf` / `jspdf-autotable` para exportação PDF.
- **Gateway / Build**: `server.ts` (Express na porta `3000`) + `vite build && node scripts/build-single-html.cjs`.
- **Backend On-Premise**: Python / Flask (`backend/app.py`), SQLite 3 em modo **WAL** (`backend/db.py`), autenticação JWT + PBKDF2/scrypt (`backend/auth.py`) e regras transacionais MES (`backend/domain_rules.py`).

---

## 2. Autenticação, JWT e RBAC

| Perfil (`role`) | Escopo Atual | Evoluções Previstas (Fases 4–6) |
| :--- | :--- | :--- |
| `admin` | Acesso total: PCP, Engenharia, Estoque, Qualidade, Auditoria, Usuários e Backup. | **Central de Etiquetas & Crachás QR**, Reset/Bloqueio de senhas, Saúde do Sistema, Parâmetros operacionais e retenção de backups. |
| `engenheiro` | Catálogo de Produtos, Roteiros, BoM, Centros de Trabalho e Qualidade. | Upload/anexo de **Desenhos Técnicos (PDF/Imagem)** e estrutura **BOM Multinível**. |
| `producao` | Gestão de OPs, Kanban, Painel Andon, OS e Terminal Operador. | **Fila de Validação**, fechamento automático de fim de turno, Relatórios (OEE/Pareto/Aging) e APS (Fase 7). |
| `operador` | Modo Kiosk: Terminal Operador, Painel Andon e Consulta de OP. | Visualização de Desenho Técnico no terminal, banner fixo de Andon e comentário obrigatório em paradas longas. Apenas **leitura** de QR (sem gerar crachás). |

### Segurança de Sessão e Acesso
- **Header obrigatório**: `Authorization: Bearer <token>` em todas as rotas `/api/v1/*` (exceto `/api/v1/auth/login`, `/api/v1/auth/setup-admin`, `/api/v1/auth/operador-badge` quando habilitado e `/api/v1/health`).
- **Tempo real (`SSE`)**: `GET /api/v1/stream/andon` notifica `PainelAndonView` (Modo TV), `TerminalOperadorView` e banner global de paradas sem depender de polling agressivo.
- **Evoluções de segurança (Fase 6)**: bloqueio temporário por tentativas inválidas de login (ex.: 5 erros = 15 min) e flag `trocar_senha_proximo_acesso` ao redefinir senha pelo Admin.

---

## 3. Mapa de Endpoints Atuais e Planejados (`/api/v1/*`)

### Endpoints Já Implementados (Fases 2–3)
| Domínio | Endpoints Principais | Comportamento Transacional |
| :--- | :--- | :--- |
| **Auth** | `POST /auth/login`, `POST /auth/setup-admin`, `POST /auth/operador-badge`, `GET /auth/me` | JWT HS256 com `sub`, `role` e `matricula`. |
| **Catálogo & Eng.** | `CRUD /produtos`, `CRUD /roteiros`, `CRUD /boms`, `CRUD /centros` | Atualização de centro emite evento SSE para o Painel Andon. |
| **Estoque** | `GET/POST/PUT /materiais`, `POST /materiais/:id/movimentar` | Validação de `disponivel_real = quantidade - reservado`. |
| **PCP (OP / OS)** | `GET/POST/PUT/DELETE /ordens`, `POST /ordens/:id/finalizar`, `CRUD /ordens-servico` | Criação/edição/exclusão recalcula reservas BoM em transação `BEGIN IMMEDIATE`. |
| **MES & Andon** | `POST /apontamentos/iniciar`, `POST /apontamentos/:id/fechar`, `POST /paradas`, `POST /paradas/:id/retomar` | Valida parada/ocupação/fluxo contínuo/teto produtivo + backflush + entrada em acabados. |
| **Qualidade & Audit** | `CRUD /inspecoes`, `GET /auditoria`, `GET /sistema/backup`, `POST /sistema/restore`, `GET /stream/andon` | Auditoria *append-only* e snapshot JSON completo. |

### Extensões de Arquitetura Planejadas (Fases 4–8)
- **Fase 4 (BOM Multinível & Capacidade)**:
  - `POST /api/v1/ordens` passa a suportar **explosão multinível** gerando `OP Pai` + `OPs Filhas` vinculadas (`op_pai_id`) em transação única `BEGIN IMMEDIATE`.
  - `centros_trabalho` migra capacidade base para `capacidade_horas_dia` (mantendo compatibilidade na API).
- **Fase 5 (Desenhos Técnicos, Turno & Fila de Validação)**:
  - Upload e serviço autenticado de arquivos técnicos em disco local (`data/uploads/desenhos/`): `POST /api/v1/desenhos`, `GET /api/v1/desenhos/:id/arquivo`, `DELETE /api/v1/desenhos/:id`.
  - `POST /api/v1/apontamentos/fechamento-turno` e `GET/POST /api/v1/validacao/:id/aprovar|rejeitar` para governança do supervisor.
- **Fase 6 (Relatórios, Histórico Global, Saúde & Backups)**:
  - `GET /api/v1/apontamentos/historico` (paginado + filtros de OP/operador/máquina/período/status).
  - `GET /api/v1/relatorios/{oee-maquinas,pareto-paradas,aging-ops,produtividade}`.
  - `GET/PUT /api/v1/sistema/parametros`, `GET /api/v1/sistema/saude`, `POST /api/v1/sistema/backup-automatico` (cópia `.db` em `data/backups/` com política de retenção).
- **Fases 7–8 (APS & Custos)**:
  - `GET /api/v1/aps/carga-maquinas` e `GET /api/v1/custos/op/:id` (com *roll-up* das OPs filhas para a OP pai).
