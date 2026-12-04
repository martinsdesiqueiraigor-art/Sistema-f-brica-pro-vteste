# 03. Regras de Negócio — Especificação Técnica (Código Atual)

Este documento consolida todas as regras de negócio implementadas no sistema (`src/App.tsx`, `src/components/DashboardView.tsx`, `src/components/TerminalOperadorView.tsx`, `src/components/PainelAndonView.tsx`, `src/components/modals/ModalNovaOrdem.tsx`, `src/components/modals/ModalOutros.tsx`). Toda refatoração ou migração para Flask/SQLite deve preservar integralmente estes comportamentos.

---

## 1. Conversão de BoM e Cálculos de Estoque (`mm → metros` e Insumos)

### 1.1 Precisão Numérica
- Todos os cálculos decimais utilizam arredondamento explícito para **3 casas decimais**:
  ```ts
  round3(n) = Math.round(n * 1000) / 1000
  ```

### 1.2 Materiais Lineares (`barra de aço`, `tubo`, `tarugo`)
- Um item de estoque é tratado como linear quando `unidade` for `'metros'` ou `'m'` (`isMaterialLinear`).
- Opcionalmente, `MaterialEstoque.comprimentoBarraPadrao` (ex.: `6` m ou `3` m) é usado como referência informativa na UI (`saldo / comprimentoBarraPadrao` barras).
- Na estrutura `ItemBoM` (`tipoConsumo = 'linear_metros'`):
  - `medidaMm`: comprimento unitário da peça em milímetros (`>= 1`).
  - `perdaCorteMm`: perda de corte / sobremetal de serra em milímetros (`>= 0`).
  - `qtdPecasPorProduto`: quantidade de peças dessa medida por 1 unidade do produto (`>= 1`).
  - **Fórmula unitária (em metros por unidade produzida)**:
    $$\text{quantidadePorUnidade (m)} = \text{round3}\left(\frac{\text{medidaMm} + \text{perdaCorteMm}}{1000} \times \text{qtdPecasPorProduto}\right)$$

### 1.3 Insumos e Componentes Unitários (`tipoConsumo = 'unitario'`)
- Unidades suportadas: `un`, `peças`, `jogos`, `litros`, `kg`.
- O usuário informa diretamente `quantidadePorUnidade` (mínimo `0.01`, passo `0.01`), arredondado com `round3`.

---

## 2. Consulta de Disponibilidade e Reserva na OP (`ModalNovaOrdem` & `handleSalvarOrdem`)

Ao criar ou editar uma OP de lote `Q`:
1. Localiza-se a `BoM` correspondente pelo `produtoId` ou nome do produto.
2. Para cada `ItemBoM`:
   - `quantidadeNecessaria = round3(item.quantidadePorUnidade * Q)`
   - Se estiver **editando** a mesma OP, desconta-se a reserva prévia da própria OP para evitar autocompetição:
     `reservadoPorOutras = max(0, round3(mat.reservado - reservaPreviaDestaOp))`
   - `saldoDisponivelReal = round3(max(0, mat.quantidade - reservadoPorOutras))`
   - `atendido = saldoDisponivelReal >= quantidadeNecessaria`
   - `quantidadeReservada = round3(min(quantidadeNecessaria, saldoDisponivelReal))`
   - `faltante = atendido ? 0 : round3(quantidadeNecessaria - saldoDisponivelReal)`
   - `detalheCalculo`: string formatada com memória de cálculo (ex.: `"Camisa: 1x 850mm (+5mm corte) = 0,855 m/un"`).
3. **Status de Estoque da OP**:
   - `'Liberado'` se não houver itens na BoM ou se **todos** os itens tiverem `atendido === true`.
   - `'Pendente de Matéria-Prima'` caso falte qualquer item.
4. **Persistência de Reserva**:
   - **Criação de OP**: soma `quantidadeReservada` em `MaterialEstoque.reservado`.
   - **Edição de OP**: aplica apenas o `delta = round3(resNova - resAntiga)` em `MaterialEstoque.reservado`.
   - **Exclusão de OP (`handleExcluirOrdem`)**: subtrai toda a `quantidadeReservada` remanescente em `ordem.reservasMaterial` de `MaterialEstoque.reservado`.
5. **Saída Manual de Estoque (`ModalMovimentacao`)**:
   - Uma saída manual (`tipo = 'saida'`) é bloqueada se `quantidade > round3(max(0, mat.quantidade - mat.reservado))`.

---

## 3. Baixa Automática de Estoque (Backflush) e Entrada de Acabados

Executada dentro de `handleFecharApontamento(idApontamento, qtdBoas, refugo, motivoRefugo)`:

1. **Base de consumo**: `totalProcessado = qtdBoas + refugo` (peças boas e refugos consomem matéria-prima/insumos igualmente).
2. **Regra de Ponto de Uso por Etapa**:
   - Se a OP tiver apenas **1 etapa** (`etapas.length <= 1`), todos os itens reservados da BoM são baixados ao fechar essa etapa.
   - Se a OP tiver **múltiplas etapas**:
     - **1ª Etapa (`etapaIndex === 0`)**: baixa apenas materiais da categoria `'Matéria-prima'`.
     - **Etapas intermediárias**: não realizam backflush.
     - **Última Etapa (`etapaIndex === etapas.length - 1`)**: baixa materiais cuja categoria seja diferente de `'Matéria-prima'` (`'Insumos'` e `'Componentes'`).
3. **Cálculo e Atualização Atômica**:
   - `qtdConsumir = round3((qtdBoas + refugo) * itemBom.quantidadePorUnidade)` (fator padrão `1` se não encontrado).
   - Decrementa `MaterialEstoque.quantidade` (físico) em `qtdConsumir` (mínimo `0`).
   - Decrementa `MaterialEstoque.reservado` (almoxarifado) e `ReservaMaterialOP.quantidadeReservada` (na OP) em `qtdConsumir` (mínimo `0`).
4. **Entrada Automática em Produtos Acabados**:
   - Ao fechar apontamento na **Última Etapa** com `qtdBoas > 0`, busca item de estoque com `categoria === 'Produtos Acabados'` cujo nome corresponda ao nome do produto da OP e soma `qtdBoas` ao seu saldo físico.

---

## 4. Regras de Chão de Fábrica (MES — Início e Fechamento)

### 4.1 Regras no Início de Produção (`handleIniciarProducao`)
1. **Bloqueio por Parada Ativa (Andon)**: máquina com `ParadaMaquina.status === 'Ativa'` bloqueia qualquer novo apontamento.
2. **Máquina Exclusiva**: máquina com `ApontamentoMES.status === 'Ativo'` não pode receber outro apontamento simultâneo.
3. **Operação Multi-Máquina**: **permitido** ao mesmo operador possuir múltiplas atividades `Ativo` simultaneamente em máquinas diferentes (gera aviso informativo).
4. **Etapa já Concluída**: etapa com `statusExecucao === 'Concluída'` ou `saldoResidual <= 0` é bloqueada.
5. **Fluxo Contínuo / Sobreposição de Etapas**:
   - A 1ª etapa (`etapaIndex === 0`) sempre pode iniciar.
   - Qualquer etapa posterior (`etapaIndex > 0`) pode iniciar se a etapa imediatamente anterior já foi **iniciada** (`etapaAnterior.statusExecucao !== 'Pendente'`, ou seja, `'Em Execução'` ou `'Concluída'`). Se estiver `'Pendente'`, o início é bloqueado.

### 4.2 Regras no Fechamento de Apontamento (`handleFecharApontamento`)
1. **Não-negatividade e mínimo**: `qtdBoas >= 0`, `refugo >= 0` e `(qtdBoas + refugo) > 0`.
2. **Motivo Obrigatório de Refugo**: se `refugo > 0`, `motivoRefugo` não pode ser vazio.
3. **Trava de Teto Produtivo (Regra Crítica)**:
   - **Na 1ª Etapa**: `maximoPermitido = max(0, op.quantidade - pecasJaApontadasNesta)` (soma de `qtdBoas + refugo` já concluídos na mesma etapa).
   - **Nas Etapas Seguintes (`etapaIndex > 0`)**:
     - Soma `pecasBoasAnterior` (`qtdBoas` concluídas na etapa `idx - 1` — refugos da etapa anterior **não** passam adiante).
     - Soma `pecasJaApontadasNesta` (`qtdBoas + refugo` já concluídos nesta etapa).
     - Se `etapaAnterior.statusExecucao === 'Concluída' || pecasBoasAnterior > 0`, o teto é `max(0, pecasBoasAnterior - pecasJaApontadasNesta)`.
     - Caso a etapa anterior esteja em fluxo contínuo (`'Em Execução'`) sem nenhum fechamento ainda (`pecasBoasAnterior === 0`), o limite temporário respeita `max(0, op.quantidade - pecasJaApontadasNesta)` no frontend/backend. *(Nota de evolução para Fase 2: em fluxo contínuo estrito no servidor, considerar exigir ao menos um apontamento parcial concluído na etapa anterior antes de fechar a etapa seguinte.)*
4. **Atualização de Saldo e Progresso da OP**:
   - `novoSaldo = max(0, etapa.saldoResidual - (qtdBoas + refugo))`
   - `etapa.statusExecucao`: `'Concluída'` se `novoSaldo === 0`, senão `'Em Execução'`.
   - `op.progresso`: `round((etapasConcluidas / totalEtapas) * 100)`.
   - `op.status`: passa para `'concluido'` automaticamente quando todas as etapas atingem `'Concluída'`.

---

## 5. Reabertura de OP por Alteração de Lote (`handleSalvarOrdem`)

Quando o PCP edita uma OP e altera `quantidade` (ex.: OP já `'concluido'` tem lote ampliado de `10` para `15`):
1. Para cada etapa, recalcula `pecasProcessadas` (soma de `qtdBoas + refugo` dos apontamentos `Concluido` daquela etapa) e define `novoSaldo = max(0, novaQuantidade - pecasProcessadas)`.
2. Atualiza `statusExecucao` da etapa: `'Concluída'` se `novoSaldo === 0`; `'Em Execução'` se há apontamento ativo ou `pecasProcessadas > 0`; senão `'Pendente'`.
3. Recalcula progresso pela etapa final: `min(100, max(0, round((pecasBoasEtapaFinal / novaQuantidade) * 100)))`.
4. Se existir qualquer etapa com `saldoResidual > 0` e a OP estava `'concluido'`, a OP é **reaberta** (`'producao'` se já houve entrega na etapa final, ou `'planejado'`), impedindo que uma OP com saldo pendente permaneça marcada como `100% concluída`.

---

## 6. Cálculo de OEE Global (`DashboardView`)

O OEE exibido no Dashboard segue a fórmula clássica:

$$\text{OEE (\%)} = \text{round}\left(\frac{\text{Disponibilidade} \times \text{Performance} \times \text{Qualidade}}{10000}\right)$$

Onde:
- **Disponibilidade (%)**: se `centros.length > 0`, `round(((centros.length - centrosParados) / centros.length) * 100)` (fallback `95`), onde `centrosParados` conta centros com `status === 'parado'` ou com parada `'Ativa'`.
- **Performance (%)**: média de `centro.eficiencia` entre todos os centros cadastrados (fallback `92`).
- **Qualidade (%)**: considerando apontamentos com `status === 'Concluido'` e `qtdBoas !== null`:
  - Se `totalPecasBoas + totalRefugo > 0`: `round((totalPecasBoas / (totalPecasBoas + totalRefugo)) * 100)`.
  - Caso não haja apontamentos concluídos ainda: fallback `98`.

---

## 7. Máquina de Estados do Painel Andon (`PainelAndonView`)

Cada posto (`CentroTrabalho`) assume exatamente **1 dos 4 estados visuais** abaixo, com precedência estrita na avaliação:

1. **`PARADA` (Prioridade 1 — Vermelho)**:
   - Condição: existe `ParadaMaquina` com `status === 'Ativa'` para `centro.codigo`, **ou** `centro.status === 'parado'`, **ou** `centro.statusOperacional === 'Parada'`.
   - Comportamento: exibe motivo, operador que acionou e cronômetro do tempo parado; bloqueia novos apontamentos; oferece ação **Retomar Máquina** (encerra a `ParadaMaquina` com `dataHoraFim` e retorna o centro para `'Ativa'`).
2. **`MANUTENÇÃO` (Prioridade 2 — Âmbar)**:
   - Condição: não está em `PARADA`, e `centro.status === 'manutencao'` ou `centro.statusOperacional === 'Manutenção'`.
   - Comportamento: indica parada preventiva/setup técnico e oferece ação **Liberar Máquina** (retorna para `'Ativa'`).
3. **`PRODUZINDO` (Prioridade 3 — Verde)**:
   - Condição: máquina ativa/disponível e existe `ApontamentoMES` com `status === 'Ativo'` para `centro.codigo`.
   - Comportamento: exibe `numOp`, `numeroEtapa`, produto, operador ativo e cronômetro ao vivo; permite **Ver Apontamento** ou acionar **Parar** (modal Andon).
4. **`DISPONÍVEL` (Prioridade 4 — Neutro)**:
   - Condição: máquina ativa, sem parada ativa, sem manutenção e sem apontamento ativo.
   - Comportamento: exibe operador padrão, produção acumulada do dia (`boasHoje`, `refugoHoje` e `%` sobre `capacidade`) e ações **Apontar OP**, **Manutenção** e **Parar**.
