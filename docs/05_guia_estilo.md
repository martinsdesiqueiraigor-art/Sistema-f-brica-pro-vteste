# 05. Guia de Estilo — UI/UX Industrial & Padrões de Código

## 1. Diretrizes de UI/UX (Tailwind CSS v4 + Chão de Fábrica)

### 1.1 Sistema de Cores — Identidade Casillas Fábrica (Claro / Escuro)
- **As telas usam as classes padrão do Tailwind** (`slate`, `amber`, `blue`, `emerald`). Em `src/index.css` essas paletas são redefinidas com as cores da marca Casillas. Para trocar uma cor da marca, altere só esse arquivo.
  - `slate` → neutros Casillas: fundo `#0d1117` (`slate-950`), cartão `#161b22` (`slate-900`), borda `#30363d` (`slate-700`).
  - `amber` → laranja Casillas `#f0883e` (`amber-500`), acento primário.
  - `blue` → azul Casillas `#2f81f7` / `#58a6ff`.
  - `emerald` → verde Casillas `#3fb950`.
- **Tema escuro é o padrão.** O modo claro continua disponível.
- **Logo**: `src/components/brand/CasillasLogo.tsx`. Não usar emoji como ícone: usar `lucide-react`.
- **Navegação**: menu com busca, atalhos fixados e grupos por setor que expandem. Dentro das telas, preferir **abas segmentadas** para evitar rolagem (ex.: Dashboard: Visão geral / Máquinas / Ordens; Terminal: Produção / Desenho / Fila).
- **Cores semânticas sempre pareadas com ícone + texto**:
  - **Produzindo / Sucesso / Liberado**: `emerald-600` (`CheckCircle2`, `"PRODUZINDO"`, `"100% Reservado"`).
  - **Manutenção / Atenção / Pendente**: `amber-600` (`Wrench`, `AlertTriangle`, `"MANUTENÇÃO"`).
  - **Parada Andon / Erro / Ruptura**: `red-600` (`AlertTriangle`, `ShieldAlert`, `"PARADA"`).
- **CSS Global (`src/index.css`)**: utiliza `@import "tailwindcss";` e regras `@media print { .no-print { display: none !important; } }` para impressão limpa de Fichas de Fabricação e Etiquetas QR.

### 1.2 Tipografia e Numerais Tabulares
- Toda quantidade, medida em metros (`0,855 m`), tempo de ciclo, cronômetro (`HH:MM:SS`), OEE e capacidade **deve** usar `font-mono tabular-nums` para evitar trepidação durante atualizações a cada 1 segundo.
- Formatação padrão brasileira (`pt-BR`) com até 3 casas decimais (`round3`).

### 1.3 Ergonomia de Chão de Fábrica, Kiosk, QR e Modo TV
- **Alvos de toque confortáveis**: botões principais no `TerminalOperadorView` e `PainelAndonView` com altura confortável ($\ge 40\text{px}$) e steppers `-5 / -1 / +1 / +5` para operação em tablet/luvas.
- **Modo TV (`PainelAndonView`)**: `fixed inset-0 z-50 bg-slate-950` ocultando navegação lateral/superior para leitura à distância.
- **Modo Kiosk (`TerminalOperadorView`)**: oculta menus administrativos para perfil `operador`, priorizando leitura QR (`BarcodeScannerModal` + `useBarcodeHidScanner`) e cronômetros grandes.
- **Feedback animado (`motion/react`)**: usar apenas propriedades compositoras (`opacity`, `transform`).

---

## 2. Correções e Evoluções de UI/UX Aprovadas (Fases 4–6)

1. **Centralização de QR Codes no Administrador (Fase 4)**:
   - Remover geração de crachás/etiquetas do `TerminalOperadorView` (operador apenas **bipa/lê**).
   - Criar **Central de Etiquetas & Crachás QR** na área administrativa/PCP (`admin` / `producao`).
2. **Kanban em Peças por Operação sem `+15%` legado (Fase 4)**:
   - Remover o botão legado `+15%` e a barra genérica de `%` solto.
   - Exibir no cartão cada operação da OP com **peças boas / meta** (e saldo/refugo), previsão de entrega, alerta de atraso, status de reserva de estoque e avanço das OPs filhas.
3. **Ficha de Fabricação da OP responsiva e imprimível (Fase 4)**:
   - Corrigir o corte horizontal da coluna `Data / Hora` na tabela de etapas da `ConsultaOPView` em telas estreitas (`overflow-x-auto` na pré-visualização e larguras ajustadas no layout de impressão).
4. **Capacidade Dinâmica em Postos de Trabalho (Fase 4)**:
   - Exibir `capacidadeHorasDia` (`h/dia`) como dado mestre e calcular `peças/dia` dinamicamente ao selecionar uma peça/operação ou pela OP em execução.
5. **Banner Fixo de Andon & Visualizador de Desenho (Fase 5)**:
   - Banner vermelho persistente no topo quando houver parada ativa (`PARADA ANDON`), sem bloquear a navegação.
   - Visualizador de PDF/Imagem do Desenho Técnico integrado diretamente no `TerminalOperadorView` com opção de ampliar.
6. **Dashboard com Série Real (Fase 6)**:
   - Substituir a série estática ilustrativa de ritmo diário em `DashboardView.tsx` por agregação real dos apontamentos concluídos na API e adicionar relatórios de **OEE por Máquina**, **Pareto de Paradas**, **Aging de OPs** e **Produtividade por Operador**.

---

## 3. Padrões de Código (`src/`)

```text
src/
├── domain/        # Funções puras testáveis sem React (estoque, mes, indicadores, scanner, formatters)
├── services/      # Cliente HTTP/SSE e adaptadores de domínio (apiClient, authSession, *Service)
├── hooks/         # Store global (useFabricaStore) e leitor HID (useBarcodeHidScanner)
├── components/    # Views apresentacionais, QrCodeImg e modais em components/modals/
└── types.ts       # Contratos TypeScript alinhados ao schema SQLite
```

### Regras de Implementação
- **Sem `window.alert` / `window.confirm`**: usar banners inline e `ConfirmDialog` acessível (compatível com iframe/Kiosk).
- **Sem efeitos colaterais dentro de `setState`**: toda persistência deve passar pelos serviços assíncronos antes de atualizar estado local/store.
- **Verificação contínua**: manter `npm run lint` (`tsc --noEmit`) e `npm run build` verdes em toda entrega.
