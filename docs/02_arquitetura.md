# 02. Arquitetura do Sistema — Implementação Atual & Evoluções Planejadas

> Revisado em 06/12/2026: o servidor usado é o Node/Express. Versões anteriores deste documento descreviam um proxy para o Flask, o que não é mais verdade.

## 1. Arquitetura Atual (Fases 1 a 7 Implementadas)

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
|  Servidor On-Premise (`server.ts` - Node 22.13+ / Express porta 3000) |
|  `/api/v1/*` -> `server/routes.ts` (REST, regras MES/BoM, SSE)        |
|  `server/auth.ts` (JWT + scrypt + RBAC) · `server/sqliteDb.ts` (seed) |
|  Dev: Vite middleware · Prod (`--producao`): serve a pasta `dist/`    |
+-----------------------------------+-----------------------------------+
                                    |
+-----------------------------------v-----------------------------------+
|  Banco SQLite nativo do Node (`node:sqlite`, `data/fabrica_pro.db`)   |
|  PRAGMA journal_mode = WAL · PRAGMA foreign_keys = ON · transações    |
+-----------------------------------------------------------------------+
```

### Stack em Uso (`package.json`)
- **Frontend**: React `^19.0.1`, TypeScript `~5.8.2`, Vite `^6.2.3`, Tailwind CSS v4 (`@tailwindcss/vite`), `motion` (`^12.23.24`), `lucide-react`.
- **QR Code & Impressão**: `html5-qrcode` (leitura por câmera), `qrcode` (geração SVG/Canvas), leitura global USB HID via `useBarcodeHidScanner.ts`, e `jspdf` / `jspdf-autotable` para exportação PDF.
- **Servidor e API**: `server.ts` (Express na porta `3000`) + `server/` (rotas, autenticação e banco `node:sqlite`). Rodado com `tsx` (`npm run dev` / `npm run start`).
- **Build**: `vite build && node scripts/build-single-html.cjs`. O segundo passo regrava `public/sistema_fabrica_pro.html` (versão offline que abre sem servidor, com dados de exemplo no navegador).
- **Schema do banco**: `server/schema.sql` (tabelas base) + migrações em `ensureSchemaMigrations` (`server/sqliteDb.ts`). O backend antigo em Python (`backend/`) foi removido em dezembro/2026.

---

## 2. Autenticação, JWT e RBAC

| Perfil (`role`) | Escopo Atual | Evoluções Previstas (Fases 4–6) |
| :--- | :--- | :--- |
| `admin` | Acesso total: PCP, Engenharia, Estoque, Qualidade, Auditoria, Usuários e Backup. | **Central de Etiquetas & Crachás QR**, Reset/Bloqueio de senhas, Saúde do Sistema, Parâmetros operacionais e retenção de backups. |
| `engenheiro` | Catálogo de Produtos, Roteiros, BoM, Centros de Trabalho e Qualidade. | Upload/anexo de **Desenhos Técnicos (PDF/Imagem)** e estrutura **BOM Multinível**. |
| `producao` | Gestão de OPs, Kanban, Painel Andon, OS e Terminal Operador. | **Fila de Validação**, fechamento automático de fim de turno, Relatórios (OEE/Pareto/Aging) e APS (Fase 7). |
| `operador` | Modo Kiosk: Terminal Operador, Painel Andon e Consulta de OP. | Visualização de Desenho Técnico no terminal, banner fixo de Andon e comentário obrigatório em paradas longas. Apenas **leitura** de QR (sem gerar crachás). |

### Segurança de Sessão e Acesso
- **Header obrigatório**: `Authorization: Bearer <token>` em todas as rotas `/api/v1/*` (exceto `/api/v1/auth/login`, `/api/v1/auth/bootstrap-admin`, `/api/v1/auth/status`, `/api/v1/auth/operador-badge` quando autenticado e `/api/v1/health`).
- **Tempo real (`SSE`)**: `GET /api/v1/stream/andon` notifica `PainelAndonView` (Modo TV), `TerminalOperadorView` e banner global de paradas sem depender de polling agressivo.
- **Segurança de conta (Fase 6 — ✅ Implementada)**: bloqueio temporário de 15 min após 5 tentativas inválidas (`429 ACCOUNT_LOCKED`), desbloqueio administrativo (`POST /usuarios/:username/desbloquear`), reset com `trocar_senha_proximo_acesso` (`POST /usuarios/:username/reset-senha`) e troca pelo usuário (`POST /auth/trocar-senha`).

---

## 3. Mapa de Endpoints Atuais e Planejados (`/api/v1/*`)

### Endpoints Já Implementados (Fases 2–7)
| Domínio | Endpoints Principais | Comportamento Transacional |
| :--- | :--- | :--- |
| **Auth & Usuários** | `POST /auth/login`, `POST /auth/bootstrap-admin`, `POST /auth/trocar-senha`, `POST /auth/operador-badge`, `GET /auth/me`, `CRUD /usuarios`, `POST /usuarios/:u/reset-senha`, `POST /usuarios/:u/desbloquear` | JWT HS256 com `sub`, `role` e `matricula`; bloqueio por 5 falhas (`15 min`) e troca obrigatória após reset admin. |
| **Catálogo & Eng.** | `CRUD /produtos`, `CRUD /roteiros`, `CRUD /boms`, `CRUD /centros` | Explosão BOM multinível (`componente_produto_id`), capacidade em `capacidade_horas_dia` e SSE Andon. |
| **Desenhos Técnicos** | `POST /desenhos`, `GET /desenhos/:id/arquivo`, `DELETE /desenhos/:id` | Upload e download autenticado (`X-Content-Type-Options: nosniff`) em `data/uploads/desenhos/` restrito a PDF/PNG/JPEG (máx. 10 MB). |
| **Estoque** | `GET/POST/PUT /materiais`, `POST /materiais/:id/movimentar` | Validação de `disponivel_real = quantidade - reservado`. |
| **PCP (OP / OS)** | `GET/POST/PUT/DELETE /ordens`, `POST /ordens/:id/finalizar`, `CRUD /ordens-servico` | Criação com explosão multinível (`OP Pai` + `OPs Filhas`) e reservas BoM em transação `BEGIN IMMEDIATE`. |
| **APS & Cronograma (Fase 7)** | `GET /aps/carga-maquinas`, `PATCH /aps/ordens/:id/cronograma` | Cruzamento de saldo residual × ciclo das etapas vs `capacidadeHorasDia`, modo bruto (`>100%`) e nivelamento finito com dependência OP Pai/Filha. |
| **MES, Andon & Turno** | `POST /apontamentos/iniciar`, `POST /apontamentos/:id/fechar`, `POST /apontamentos/fechamento-turno`, `POST /validacao/:id/aprovar\|rejeitar`, `POST /paradas`, `POST /paradas/:id/retomar` | Valida parada/ocupação/fluxo contínuo/teto produtivo, comentário obrigatório em paradas `>= X min`, fechamento automático de turno, fila de validação, backflush e acabados. |
| **Relatórios & Histórico (Fase 6)** | `GET /apontamentos/historico`, `GET /relatorios/{oee-maquinas,pareto-paradas,aging-ops,produtividade}` | Histórico global paginado/filtrável e indicadores D×P×Q, Pareto 80/20, Aging de OPs e produtividade por operador. |
| **Qualidade, Saúde & Sistema** | `CRUD /inspecoes`, `GET /auditoria`, `PUT /sistema/parametros`, `GET /sistema/saude`, `POST /sistema/backup-automatico`, `GET /sistema/backups/:id/download`, `POST /sistema/restore`, `GET /stream/andon` | Auditoria *append-only*, parâmetros (`fimTurno`, `comentarioParadaMin`, `oeeMetaPadrao`, `retencaoBackupDias`), backups físicos `.db` via WAL checkpoint com política de retenção e SSE. |
| **Google Drive Cloud Storage** | Client-Side (`GoogleDriveModal`, `googleDriveService`) | Autenticação via Google Workspace OAuth / Firebase Auth, upload/download de backups físicos `.db` e desenhos técnicos diretamente para pasta dedicada `Sistema Fabrica PRO` no Google Drive. |

### Extensões de Arquitetura Planejadas
- **Testes e CI (próximas etapas)**: testes de domínio e de API rodando no GitHub Actions a cada PR.
- **Docker (depois)**: imagem única com Node 22 e volume para `data/` (banco, backups e desenhos).
- **Fase 8 (Apuração de Custo Real da OP, adiada)**:
  - `GET /api/v1/custos/op/:id` (com *roll-up* das OPs filhas para a OP pai).

