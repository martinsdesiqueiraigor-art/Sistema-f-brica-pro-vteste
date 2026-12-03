# 🏭 Sistema Fábrica PRO — MES & PCP Integrado

Sistema web completo de **Planejamento e Controle da Produção (PCP)** integrado ao **Chão de Fábrica (MES — Manufacturing Execution System)**, desenvolvido para indústrias mecânicas e hidráulicas gerenciarem Ordens de Produção (OP), Ordens de Serviço (OS), roteiros de fabricação, estruturas de produto (BoM), almoxarifado com reserva/baixa automática e monitoramento de máquinas em tempo real.

---

## ✨ Principais Funcionalidades

### 1. Chão de Fábrica (MES)
- **Terminal do Operador (`TerminalOperadorView`)**:
  - Seleção rápida de operador por matrícula e turno.
  - Operação **multi-máquina** (permite conduzir múltiplas atividades simultâneas em máquinas distintas com cronômetros independentes).
  - **Fluxo contínuo entre etapas**: qualquer etapa pode ser iniciada assim que a etapa anterior tenha sido iniciada (`Em Execução` ou `Concluída`), sem precisar aguardar o término completo da etapa precedente.
  - **Trava de teto produtivo**: impede apontar quantidade (boas + refugo) superior ao volume aprovado na etapa anterior ou ao saldo da OP.
  - **Registro obrigatório de motivo de refugo** para rastreabilidade e qualidade.
  - **Transições visuais animadas** (`motion/react`) ao concluir etapas e atualizar barras de progresso.
- **Painel Andon — Status das Máquinas (`PainelAndonView`)**:
  - Cards em tempo real por posto de trabalho com 4 estados explícitos: **Produzindo**, **Disponível**, **Manutenção** e **Parada (Andon)**.
  - Exibe OP e etapa em execução, operador conectado, cronômetro ao vivo, produção diária e **Modo TV** em tela cheia para chão de fábrica.
  - Acionamento e retomada rápida de paradas de máquina (Setup, Falta de Matéria-Prima, Quebra, Manutenção, Qualidade).
- **Consulta & Ficha de OP (`ConsultaOPView`)**:
  - Rastreabilidade completa de apontamentos por OP, rendimento/yield, detalhamento das reservas BoM, exportação em **CSV** e **Ficha de Fabricação** formatada para impressão.

### 2. Engenharia, BoM & Almoxarifado Inteligente
- **Estruturas de Produto (`BomView`)**:
  - Cálculo automático em **metros** para materiais lineares (barras, tubos, tarugos) a partir da **medida de corte da peça em milímetros (`mm`) + perda de corte/serra (`mm`) × quantidade de peças por unidade**.
  - Especificação exata de consumo unitário para insumos e componentes (`litros`, `kg`, `jogos`, `un`).
- **Reserva na OP & Baixa Automática / Backflush (`EstoqueView` e `ModalNovaOrdem`)**:
  - Ao criar ou editar uma OP, o sistema consulta o saldo físico descontando reservas de outras OPs e exibe o **Disponível Real** e o status (**Liberado** ou **Pendente de Matéria-Prima**).
  - Na conclusão do apontamento, realiza a **baixa automática (backflush)** de matérias-primas na primeira etapa e de insumos/componentes na etapa final, além de dar entrada automática de peças boas em **Produtos Acabados**.
  - A exclusão de uma OP libera automaticamente suas reservas de volta ao saldo livre.
  - Exibição equivalente em barras comerciais para itens controlados em metros (ex.: barras de 6 m ou 3 m).

### 3. Gestão PCP, Qualidade & Auditoria
- **Dashboard Geral (`DashboardView`)**: Cálculo dinâmico de **OEE Global** (Disponibilidade × Performance × Qualidade), resumo de OPs, alertas de paradas Andon e estoque mínimo.
- **Quadro Kanban & Lista de OPs (`KanbanView`, `ProducaoView`)**: Movimentação visual entre colunas, reabertura automática de OP concluída caso o PCP aumente a quantidade do lote, e painel expansível de reservas BoM.
- **Ordens de Serviço (`OrdensServicoView`)**, **Roteiros de Fabricação (`RoteiroView`)**, **Catálogo de Produtos (`ProdutosView`)**, **Postos & Máquinas (`WorkcentersView`)**, **Controle de Qualidade (`QualidadeView`)** e **Histórico & Logs (`HistoricoView`)**.
- **Exportação & Persistência (`ConfigView`)**: Exportação de relatórios em **PDF**, backup e restauração completa em **JSON**, troca de perfil de acesso e persistência local no navegador (`localStorage`).

---

## 🛠️ Tecnologias Utilizadas

- **React 19** + **TypeScript**
- **Vite 6**
- **Tailwind CSS v4** (`@tailwindcss/vite`)
- **Motion (`motion/react`)** para animações de transição e feedback visual
- **Lucide React** para ícones
- **jsPDF** + **jsPDF-AutoTable** para geração de relatórios em PDF

---

## 📁 Estrutura do Projeto

```text
├── index.html
├── metadata.json
├── package.json
├── tsconfig.json
├── vite.config.ts
└── src/
    ├── App.tsx                       # Estado global, regras MES/PCP e orquestração de views/modais
    ├── index.css                     # Estilos globais e configuração Tailwind CSS v4
    ├── types.ts                      # Tipagens TypeScript (OP, OS, BoM, Estoque, MES, Andon)
    ├── data/
    │   └── initialData.ts            # Base inicial de testes (cilindros, eixos, blocos, barras em metros)
    ├── utils/
    │   ├── pdfExport.ts              # Exportação de relatórios em PDF
    │   └── storage.ts                # Abstração segura para localStorage
    └── components/
        ├── DashboardView.tsx         # Indicadores OEE e visão geral PCP/MES
        ├── TerminalOperadorView.tsx  # Terminal de apontamento MES com regras e animações
        ├── PainelAndonView.tsx       # Painel ao vivo de status das máquinas e Modo TV
        ├── ConsultaOPView.tsx        # Rastreabilidade, CSV e impressão de ficha de OP
        ├── KanbanView.tsx            # Quadro Kanban de ordens de produção
        ├── ProducaoView.tsx          # Gestão de OPs e visualização de reservas BoM
        ├── OrdensServicoView.tsx     # Gestão de Ordens de Serviço (OS)
        ├── RoteiroView.tsx           # Roteiros de fabricação e operações por centro
        ├── BomView.tsx               # Estruturas de produto (BoM) em mm/metros e insumos
        ├── WorkcentersView.tsx       # Postos de trabalho e máquinas
        ├── ProdutosView.tsx          # Catálogo de produtos e especificações técnicas
        ├── QualidadeView.tsx         # Laudos e inspeções de qualidade
        ├── EstoqueView.tsx           # Almoxarifado com saldo físico, reservado e disponível
        ├── HistoricoView.tsx         # Logs de auditoria do sistema
        ├── ConfigView.tsx            # Perfis de usuário, backup JSON e reset de base
        ├── Sidebar.tsx               # Menu lateral responsivo
        ├── Topbar.tsx                # Barra superior com busca, tema e alertas de parada
        └── modals/
            ├── ModalNovaOrdem.tsx    # Criação/edição de OP com cálculo de reserva BoM
            ├── ModalNovoProduto.tsx  # Cadastro de produtos
            ├── ModalNovaOS.tsx       # Cadastro de ordens de serviço
            ├── ModalRoteiro.tsx      # Cadastro de roteiros, componentes e operações
            └── ModalOutros.tsx       # Modais de BoM (medidas mm/m), centros, inspeção e estoque
```

---

## 🚀 Como Executar Localmente

### Pré-requisitos
- **Node.js** 18+ (ou superior)
- Gerenciador de pacotes **npm** (ou **bun**)

### Instalação e Execução

1. **Clone o repositório e acesse a pasta do projeto:**
   ```bash
   git clone <url-do-repositorio>
   cd <pasta-do-projeto>
   ```

2. **Instale as dependências:**
   ```bash
   npm install
   ```

3. **Inicie o servidor de desenvolvimento (porta 3000):**
   ```bash
   npm run dev
   ```
   Acesse no navegador: `http://localhost:3000`

### Scripts Disponíveis

| Comando | Descrição |
| :--- | :--- |
| `npm run dev` | Inicia o servidor Vite em modo desenvolvimento na porta `3000` |
| `npm run lint` | Executa a verificação estática de tipos TypeScript (`tsc --noEmit`) |
| `npm run build` | Compila o projeto para produção na pasta `dist/` |
| `npm run preview` | Visualiza localmente o build gerado |
| `npm run clean` | Remove os artefatos de build (`dist` e `server.js`) |

---

## 🧪 Fluxo Rápido de Testes

1. **Estoque & BoM:** Acesse **Estoque de Materiais** e **Estruturas (BoM)** para conferir barras/tubos controlados em `metros` a partir das medidas de corte em `mm` e os insumos unitários.
2. **Reserva em OP:** Crie uma nova OP em **Ordens de Produção (OP)** e observe o cálculo automático da demanda e reserva de material no almoxarifado.
3. **Apontamento MES & Backflush:** No **Terminal Operador**, inicie a **Etapa 10** da `OP-001` na máquina `SR-01` e feche o apontamento para conferir a animação de conclusão e a baixa automática em metros no estoque.
4. **Painel Andon:** Acesse **Painel Andon (Máquinas)** para acompanhar o status ao vivo de cada máquina, alternar para o **Modo TV** ou acionar/retomar paradas.
