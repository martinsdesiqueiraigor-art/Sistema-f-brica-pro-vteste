# 01. Plano Mestre — Sistema Fábrica PRO (MES & PCP)

## 1. Visão Geral do Sistema Atual

O **Sistema Fábrica PRO** é uma aplicação web SPA (*Single Page Application*) que unifica **PCP (Planejamento e Controle da Produção)**, **Engenharia de Produto** e **MES (Manufacturing Execution System)** para indústrias mecânicas e hidráulicas (cilindros hidráulicos, eixos, blocos e conjuntos usinados).

### Estado Atual (Baseline `V1.0-estável`)
- **Frontend monolítico em memória + `localStorage`**: todo o estado operacional (`produtos`, `ordens`, `ordensServico`, `roteiros`, `boms`, `centros`, `inspecoes`, `materiais`, `auditLog`, `operadores`, `apontamentos`, `paradas`) e as regras críticas residem em `src/App.tsx`, persistidos sob a chave `fabrica_pro_dados_v61` via `src/utils/storage.ts`.
- **Módulos operacionais prontos no cliente**:
  - **Chão de Fábrica (MES)**: `TerminalOperadorView`, `PainelAndonView` (com Modo TV) e `ConsultaOPView` (rastreabilidade, CSV e ficha de fabricação imprimível).
  - **PCP & Planejamento**: `DashboardView` (OEE e resumo), `KanbanView`, `ProducaoView` e `OrdensServicoView`.
  - **Engenharia, Qualidade & Almoxarifado**: `RoteiroView`, `BomView` (conversão `mm → metros` para barras/tubos), `WorkcentersView`, `ProdutosView`, `QualidadeView`, `EstoqueView` (reserva e backflush) e `HistoricoView`.
  - **Administração Local**: `ConfigView` (troca simulada de perfil, backup/restauração JSON e exportação PDF via `jsPDF`).

### Limitação Crítica do Modelo Atual
Por operar exclusivamente no navegador (`localStorage`), o estado não é compartilhado entre computadores do PCP, almoxarifado, terminais de chão de fábrica e TVs do Painel Andon. A ausência de um servidor transacional impede controle de concorrência real (ex.: dois terminais apontando a mesma máquina ou reservando o mesmo metro de barra simultaneamente) e autenticação segura.

---

## 2. Objetivo da Transição para On-Premise (`Flask` + `SQLite`)

Migrar o Sistema Fábrica PRO para uma arquitetura **Cliente-Servidor On-Premise** executada na rede local (LAN) da fábrica, mantendo a agilidade de operação em desktop, tablet e Kiosk/TV sem dependência de internet externa:

1. **Fonte única de verdade (Single Source of Truth)**: substituir o `localStorage` por banco relacional **SQLite** em modo **WAL (`Write-Ahead Logging`)** servido por API REST em **Python / Flask**.
2. **Integridade transacional e concorrência**: garantir atomicidade ACID em reservas de material, backflush de estoque, trava de máquina exclusiva e baixa de saldo residual entre etapas.
3. **Segurança e Auditoria Real**: substituir a simulação de perfis de `ConfigView` por autenticação **JWT**, controle de acesso por papel (**RBAC**) e login rápido por matrícula/crachá no chão de fábrica.
4. **Visibilidade em tempo real na fábrica**: manter o **Painel Andon (Modo TV)** e o **Dashboard** sincronizados entre múltiplos terminais conectados à rede interna.
5. **Desacoplamento do Frontend**: extrair regras de negócio e chamadas de persistência de `src/App.tsx` para uma camada dedicada de serviços (`src/services/`) e hooks/estados assíncronos.

---

## 3. As 5 Fases de Desenvolvimento

| Fase | Nome | Escopo Técnico | Entregáveis Principais | Critério de Conclusão |
| :--- | :--- | :--- | :--- | :--- |
| **Fase 1** | **Refatoração Frontend & Camada de Serviços** | Desacoplar `src/App.tsx` sem alterar regras de negócio. Extrair funções puras de domínio (cálculo BoM, validação MES, OEE) e criar interfaces assíncronas em `src/services/`. Manter adaptador `localStorage` como fallback temporário. | `src/services/*`, `src/domain/*`, hooks de estado com `loading`/`error`, `App.tsx` enxuto. | 100% das telas operando via `services/` assíncronos com comportamento idêntico à `V1.0-estável`. |
| **Fase 2** | **Backend On-Premise (`Flask` + `SQLite` + `JWT`)** | Construir API REST em Flask com SQLite (`PRAGMA journal_mode=WAL`, chaves estrangeiras ativadas), migrações de schema, autenticação JWT + RBAC, login rápido por matrícula para operadores e sincronização do frontend com a API. | `/backend` (Flask app, models, blueprints REST, schema SQLite, seed inicial equivalente a `initialData.ts`), sincronização multi-terminal do Andon. | Múltiplos navegadores na mesma LAN compartilhando OPs, estoque, apontamentos e paradas sem conflito. |
| **Fase 3** | **Leitor de Código de Barras / QR Code (MES)** | Adicionar geração de etiquetas/QR Code na Ficha de OP (`ConsultaOPView`) e crachás/máquinas, e criar fluxo de leitura por câmera (`html5-qrcode`) ou leitor USB HID (emulação de teclado) no `TerminalOperadorView` e `PainelAndonView`. | Leitura direta para OP, etapa, máquina, operador, início, fechamento de apontamento e acionamento/retomada de parada. | Operador consegue iniciar/fechar produção e registrar parada bipando códigos sem digitação manual. |
| **Fase 4** | **Linha do Tempo & Carga de Máquinas (APS)** | Calcular ocupação planejada vs. capacidade diária (`CentroTrabalho.capacidade`) a partir dos roteiros (`tempoCicloMinutos × saldoResidual`) e disponibilizar linha do tempo visual / Gantt por máquina, detectando gargalos e conflitos de entrega. | Nova view `CargaMaquinasView` (timeline por centro de trabalho, fila de OPs por máquina, taxa de ocupação %). | PCP visualiza sobrecarga por máquina e datas previstas antes de liberar novas OPs. |
| **Fase 5** | **Apuração de Custo Real da OP** | Adicionar custo unitário/metro aos materiais (`MaterialEstoque`), custo hora/máquina aos centros (`CentroTrabalho`) e custo hora aos operadores/turnos. Consolidar custo previsto (BoM + Roteiro) vs. custo real (tempo cronometrado nos apontamentos + backflush + refugo + horas paradas). | Relatório de rentabilidade por OP em `ConsultaOPView` e indicadores de custo no `DashboardView` (com exportação PDF/CSV). | Cada OP concluída exibe custo real de MP, insumos, mão de obra/máquina, perda por refugo e desvio vs. orçado. |
