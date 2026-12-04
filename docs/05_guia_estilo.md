# 05. Guia de Estilo — UI/UX Industrial & Padrões de Código

## 1. Diretrizes de UI/UX (Tailwind CSS v4 + Chão de Fábrica)

### 1.1 Sistema de Cores e Temas (Claro / Escuro)
- **Superfícies neutras (60-30-10)**:
  - Modo claro: canvas `bg-slate-100`, cards `bg-white`, bordas `border-slate-200`, texto principal `text-slate-800`.
  - Modo escuro: canvas `bg-slate-950`, cards `bg-slate-900`, bordas `border-slate-800`, texto principal `text-slate-100`.
  - Acento primário da marca: `amber-600` / `amber-500` (botões primários em dark mode e destaques de OP).
- **Cores semânticas sempre pareadas com ícone + texto** (nunca depender apenas de cor):
  - **Produzindo / Sucesso / Liberado**: `emerald-600` (`CheckCircle2`, `"PRODUZINDO"`, `"100% Reservado"`).
  - **Manutenção / Atenção / Pendente**: `amber-600` (`Wrench`, `AlertTriangle`, `"MANUTENÇÃO"`).
  - **Parada Andon / Erro / Ruptura**: `red-600` (`AlertTriangle`, `ShieldAlert`, `"PARADA"`).
- **Débito técnico mapeado em `src/index.css`**: atualmente possui apenas `@import "tailwindcss";`. Ao evoluir a alternância de classe `.dark` no `<html>`, adicionar explicitamente `@custom-variant dark (&:where(.dark, .dark *));` abaixo de `@import "tailwindcss";` para garantir compatibilidade total das variantes `dark:*` no Tailwind v4.

### 1.2 Tipografia e Numerais Tabulares
- Toda quantidade, medida em metros (`0,855 m`), tempo de ciclo, cronômetro (`HH:MM:SS`), percentual de progresso e OEE **deve** utilizar `font-mono tabular-nums` para evitar trepidação visual durante atualizações ao vivo (1s) e alinhar decimais em tabelas.
- Formatação padrão brasileira (`pt-BR`) com até 3 casas decimais (`toLocaleString('pt-BR', { maximumFractionDigits: 3 })`).

### 1.3 Ergonomia de Chão de Fábrica, Kiosk e Modo TV
- **Alvos de toque confortáveis**: botões principais no `TerminalOperadorView` e `PainelAndonView` com área mínima confortável (`py-2 px-3` / `py-2.5 px-4`, altura $\ge 40\text{px}$ para uso em tablet/touchscreen com luvas ou dedos).
- **Modo TV (`PainelAndonView`)**: `fixed inset-0 z-50 bg-slate-950` ocultando navegação lateral/superior para leitura à distância em monitores industriais, exibindo relógio em tempo real, contadores de status e cards de máquinas em grade responsiva (`grid-cols-1 md:grid-cols-2 xl:grid-cols-3`).
- **Modo Kiosk (Fase 2/3)**: previsto para perfis `operador`, ocultando menus administrativos (já parcialmente estruturado em `Sidebar.tsx` via flag `isOperador`) e priorizando troca rápida por matrícula/QR Code + atalhos diretos para iniciar/fechar apontamento e acionar parada.
- **Feedback animado (`motion/react`)**:
  - Usar `AnimatePresence` + `motion.div` / `motion.tr` apenas em propriedades compositoras (`opacity`, `transform/scale/y/x`) para fechamento de modais, transição de conclusão de etapas na fila de OPs e entrada/saída de cards ativos.
  - Evitar animações de layout pesadas em loops contínuos.

---

## 2. Padrões de Código para Próximas Refatorações

### 2.1 Separação de Responsabilidades (Saindo do Monólito em `App.tsx`)
Organizar o diretório `src/` em 4 camadas claras antes/durante a integração com Flask:

```text
src/
├── domain/        # Funções puras (sem React): cálculos de BoM (mm->m), OEE, validação de teto MES, reabertura de lote
├── services/      # Cliente HTTP/API e adaptadores (ordensService, estoqueService, apontamentosService, andonService)
├── hooks/         # Hooks customizados (useOrdens, useEstoque, useAndonStream) com estados loading, error e refresh
├── components/    # Views e Modais puramente apresentacionais e de interação
└── types.ts       # Contratos compartilhados de domínio e DTOs da API
```

### 2.2 Regras de Assincronismo e Tratamento de Estado
1. **Nunca executar efeitos colaterais dentro de updaters `setState`**: toda lógica de cálculo prévio (ex.: `materiaisBaixados` no backflush) ou chamadas `await api.post(...)` deve ocorrer antes ou fora do `setState`.
2. **Operações assíncronas explícitas**:
   - Toda ação que persiste dados deve retornar `Promise<T>` com estado de carregamento (`isSubmitting`) para bloquear duplo clique no botão de confirmar apontamento/OP.
   - Em caso de erro de rede ou conflito `409 Conflict` do servidor (ex.: outra estação ocupou a máquina segundos antes), exibir notificação clara com o motivo e sincronizar o estado local com o servidor.
3. **Substituição progressiva de `window.alert` / `window.confirm`**:
   - Atualmente `TerminalOperadorView`, `ConsultaOPView` e `App.tsx` ainda utilizam `alert()` e `confirm()` nativos em alguns pontos. Nas próximas refatorações, substituir gradualmente por banners de erro inline e modais de confirmação acessíveis (especialmente crítico em ambientes iframe/Kiosk).
4. **Remoção gradual de dados estáticos de UI**:
   - O gráfico "Ritmo de Conclusão Diária" em `DashboardView.tsx` possui série fixa ilustrativa (`[8, 12, 10, 15, 14, 6, concluidas || 9]`); deve ser substituído por agregação real dos `apontamentos` concluídos por dia na API.
5. **Tipagem estrita**:
   - Evitar `any` nos handlers (`prioridade: PrioridadeOrdem`, `categoria: MaterialEstoque['categoria']`, `tipo: InspecaoQualidade['tipo']`) mantendo `tsc --noEmit` (`npm run lint`) e `npm run build` sempre verdes a cada entrega.
