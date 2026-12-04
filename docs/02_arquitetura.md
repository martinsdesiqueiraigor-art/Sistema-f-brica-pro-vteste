# 02. Arquitetura do Sistema — Atual vs. Alvo On-Premise

## 1. Arquitetura Atual (Client-Side SPA)

### Stack em Uso (`package.json`)
- **Runtime / UI**: React `^19.0.1`, TypeScript `~5.8.2`, Vite `^6.2.3`.
- **Estilização & Animação**: Tailwind CSS v4 (`@tailwindcss/vite` `^4.1.14`), `motion` (`^12.23.24` via `motion/react`), `lucide-react` (`^0.546.0`).
- **Relatórios**: `jspdf` (`^4.2.1`) e `jspdf-autotable` (`^5.0.8`) no cliente (`src/utils/pdfExport.ts`).
- **Build**: `vite build` + `vite-plugin-singlefile` + `scripts/build-single-html.cjs` (gera bundle portátil).
- **Persistência**: `safeStorage` (`src/utils/storage.ts`) gravando todo o estado JSON na chave `fabrica_pro_dados_v61` do `localStorage`, com seed inicial em `src/data/initialData.ts`.

### Diagnóstico Estrutural Atual
- **Acoplamento em `src/App.tsx`**: mantém 12 estados de domínio em memória, handlers síncronos (`handleIniciarProducao`, `handleFecharApontamento`, `handleSalvarOrdem`, etc.), regras de validação e `useEffect` único serializando todo o JSON a cada mutação.
- **Ausência de backend**: sem controle de concorrência entre múltiplos terminais e sem autenticação real (`ConfigView` troca o estado `usuario` localmente).

---

## 2. Arquitetura Alvo On-Premise (LAN Fabril)

```text
+---------------------------------------------------------------+
|  Clientes na Rede Local (Desktop PCP, Tablets, Kiosk, TV)     |
|  React 19 + TypeScript + Vite + Tailwind v4 + Motion          |
|  [Views] -> [Hooks] -> [src/services/apiClient.ts (HTTP/SSE)] |
+------------------------------+--------------------------------+
                               | HTTP REST (JSON) + Bearer JWT
                               | SSE / Polling (Painel Andon TV)
+------------------------------v--------------------------------+
|  Servidor On-Premise (Mini-PC / Servidor Windows ou Linux)    |
|  Python 3.11+ · Flask · Blueprints REST · Marshmallow/Pydantic|
|  Camada de Serviços + Controle Transacional                   |
+------------------------------+--------------------------------+
                               | SQLite (WAL Mode + FK ON)
+------------------------------v--------------------------------+
|  Banco de Dados Local: fabrica_pro.db (+ backups automáticos) |
+---------------------------------------------------------------+
```

### Stack Alvo
- **Frontend**: mantido em React 19 + Vite + TypeScript + Tailwind CSS v4 + `motion/react`, refatorado para consumir API REST assíncrona via `src/services/`.
- **Backend**: **Python 3.11+ / Flask** servido em produção local via **Waitress** (Windows) ou **Gunicorn** (Linux), atuando também como servidor estático do `dist/` compilado pelo Vite (origem única, sem dor de cabeça com CORS).
- **Banco de Dados**: **SQLite 3** com:
  - `PRAGMA journal_mode = WAL;` (leituras simultâneas no Painel Andon/Dashboard sem bloquear escritas dos operadores).
  - `PRAGMA foreign_keys = ON;`
  - `PRAGMA busy_timeout = 5000;`
  - Transações explícitas `BEGIN IMMEDIATE` em operações críticas de estoque, reserva e início/fechamento de apontamento.

---

## 3. Autenticação, JWT e RBAC

### Perfis Previstos (alinhados a `UsuarioApp.role` em `src/types.ts`)
| Perfil (`role`) | Escopo de Acesso |
| :--- | :--- |
| `admin` | Acesso irrestrito: PCP, Engenharia, Estoque, Qualidade, Auditoria, Usuários e Backup. |
| `engenheiro` | Catálogo de Produtos, Roteiros de Fabricação, BoM, Centros de Trabalho e Qualidade (leitura em OPs/Estoque). |
| `producao` | Gestão de OPs, Kanban, Painel Andon e Terminal Operador (sem exclusão administrativa/configurações críticas). |
| `operador` | Modo Kiosk: Terminal Operador, Painel Andon (ações de parada/retomada) e Consulta/Ficha de OP. |

### Fluxo de Autenticação
1. **Login Padrão (`POST /api/auth/login`)**: usuário e senha (hash `argon2` ou `werkzeug.security` PBKDF2/scrypt) retornam `access_token` (JWT curta duração, ex.: 8h/turno) e `refresh_token` ou renovação controlada.
2. **Troca Rápida no Kiosk (`POST /api/auth/operador-badge`)**: no Terminal Operador compartilhado por turno, o operador pode se identificar via matrícula/PIN ou leitura de QR Code do crachá, registrando `operador_matricula` no apontamento sem perder a rastreabilidade da sessão Kiosk.
3. **Header Obrigatório**: `Authorization: Bearer <token>` em todas as rotas `/api/*` (exceto `/api/auth/login` e `/api/health`).

---

## 4. Contrato da API REST e Regras de Comunicação

### Convenções Gerais
- **Prefixo**: `/api/v1/...`
- **Formato**: `Content-Type: application/json; charset=utf-8`
- **Datas/Horas**: ISO-8601 UTC (`YYYY-MM-DDTHH:MM:SSZ`) no armazenamento; datas civis (`dataInicio`, `previsaoEntrega`) em `YYYY-MM-DD`.
- **Precisão numérica**: quantidades em metros/litros/kg arredondadas e validadas com 3 casas decimais (`round3`).
- **Envelope de Erro Padronizado**:
  ```json
  {
    "error": {
      "code": "MES_TETO_EXCEDIDO",
      "message": "Quantidade informada excede o saldo liberado pela etapa anterior.",
      "details": { "maximo_permitido": 8, "informado": 10 }
    }
  }
  ```
- **Códigos HTTP**:
  - `200 OK` / `201 Created` para sucesso.
  - `400 Bad Request` para campos inválidos ou formato incorreto.
  - `401 Unauthorized` / `403 Forbidden` para token ausente/expirado ou papel sem permissão.
  - `409 Conflict` para violações de regra fabril (máquina ocupada, máquina em parada ativa, etapa anterior pendente, teto excedido, saldo insuficiente).
  - `422 Unprocessable Entity` para inconsistência semântica (ex.: refugo > 0 sem motivo).

### Mapa Principal de Endpoints
| Domínio | Endpoints Principais | Observações Transacionais |
| :--- | :--- | :--- |
| **Auth** | `POST /api/v1/auth/login`, `POST /api/v1/auth/operador-badge`, `GET /api/v1/auth/me` | Emite JWT com `sub`, `role` e `matricula`. |
| **Catálogo & Eng.** | `CRUD /api/v1/produtos`, `CRUD /api/v1/roteiros`, `CRUD /api/v1/boms`, `CRUD /api/v1/centros` | Alteração de status de máquina emite evento para Andon. |
| **Estoque** | `GET /api/v1/materiais`, `POST /api/v1/materiais`, `PUT /api/v1/materiais/:id`, `POST /api/v1/materiais/:id/movimentar` | Movimentação de saída valida `disponivel_real = quantidade - reservado`. |
| **PCP (OP / OS)** | `GET/POST /api/v1/ordens`, `PUT/DELETE /api/v1/ordens/:id`, `POST /api/v1/ordens/:id/finalizar`, `CRUD /api/v1/ordens-servico` | Criação/edição/exclusão recalcula reservas no estoque em transação única (`BEGIN IMMEDIATE`). |
| **MES (Apont.)** | `GET /api/v1/apontamentos`, `POST /api/v1/apontamentos/iniciar`, `POST /api/v1/apontamentos/:id/fechar` | `iniciar` valida parada/ocupação/fluxo contínuo; `fechar` executa teto + backflush + entrada em acabados atomicamente. |
| **Andon / Paradas** | `GET /api/v1/paradas`, `POST /api/v1/paradas`, `POST /api/v1/paradas/:id/retomar` | Atualiza estado operacional do `CentroTrabalho` na mesma transação. |
| **Qualidade & Audit** | `CRUD /api/v1/inspecoes`, `GET /api/v1/auditoria`, `GET /api/v1/dashboard/resumo` | `auditoria` é *append-only* no servidor. |
| **Tempo Real** | `GET /api/v1/stream/andon` (**SSE — Server-Sent Events**) | Notifica `PainelAndonView` (Modo TV) e `TerminalOperadorView` em < 1s após início/fim de apontamento ou parada (com fallback para polling de 5s). |
| **Backup** | `GET /api/v1/sistema/backup`, `POST /api/v1/sistema/restore` | Exporta/restaura snapshot completo (restrito a `admin`). |
