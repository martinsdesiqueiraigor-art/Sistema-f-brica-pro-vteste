# 03. Regras de Negócio — Especificação Técnica

Este documento consolida as regras implementadas hoje no sistema (`src/domain/*` e `backend/domain_rules.py`) e especifica as evoluções aprovadas para as próximas fases.

---

## 1. Conversão de BoM e Cálculos de Estoque (`mm → metros` e Insumos)

### 1.1 Precisão Numérica
- Todos os cálculos decimais utilizam arredondamento explícito para **3 casas decimais**:
  - Frontend (`src/domain/formatters.ts`): `round3(n) = Math.round(n * 1000) / 1000`
  - Backend (`backend/db.py`): `round3(n)` equivalente antes da persistência no SQLite.

### 1.2 Materiais Lineares (`barra de aço`, `tubo`, `tarugo`)
- Um item de estoque é tratado como linear quando `unidade` for `'metros'` ou `'m'`.
- `MaterialEstoque.comprimentoBarraPadrao` (ex.: `6` m ou `3` m) exibe o equivalente informativo em barras comerciais.
- Na estrutura `ItemBoM` (`tipoConsumo = 'linear_metros'`):
  $$\text{quantidadePorUnidade (m)} = \text{round3}\left(\frac{\text{medidaMm} + \text{perdaCorteMm}}{1000} \times \text{qtdPecasPorProduto}\right)$$

### 1.3 Insumos e Componentes Unitários (`tipoConsumo = 'unitario'`)
- Unidades suportadas: `un`, `peças`, `jogos`, `litros`, `kg`.

---

## 2. Consulta de Disponibilidade e Reserva na OP (`src/domain/estoque.ts` & `backend/app.py`)

Ao criar ou editar uma OP de lote `Q`:
1. Localiza-se a `BoM` correspondente pelo `produtoId` ou nome do produto.
2. Para cada `ItemBoM`:
   - `quantidadeNecessaria = round3(item.quantidadePorUnidade * Q)`
   - Na **edição**, desconta-se a reserva prévia da própria OP para evitar autocompetição (`reservadoPorOutras = max(0, round3(mat.reservado - reservaPreviaDestaOp))`).
   - `saldoDisponivelReal = round3(max(0, mat.quantidade - reservadoPorOutras))`
   - `atendido = saldoDisponivelReal >= quantidadeNecessaria`
   - `quantidadeReservada = round3(min(quantidadeNecessaria, saldoDisponivelReal))`
   - `faltante = atendido ? 0 : round3(quantidadeNecessaria - saldoDisponivelReal)`
3. **Status de Estoque da OP**: `'Liberado'` se todos os itens estiverem atendidos (ou se não houver itens), senão `'Pendente de Matéria-Prima'`.
4. **Exclusão de OP**: libera integralmente suas reservas de volta ao saldo disponível do almoxarifado.
5. **Saída Manual de Estoque**: bloqueada se `quantidade > round3(max(0, mat.quantidade - mat.reservado))`.

---

## 3. Baixa Automática de Estoque (Backflush) e Entrada de Acabados

Executada atomicamente dentro de `fecharApontamento` (SQLite `BEGIN IMMEDIATE`):
1. **Base de consumo**: `totalProcessado = qtdBoas + refugo`.
2. **Ponto de Uso por Etapa**:
   - Se a OP tiver **1 etapa**: baixa todos os itens reservados da BoM.
   - Se a OP tiver **múltiplas etapas**:
     - **1ª Etapa (`etapaIndex === 0`)**: baixa materiais com `categoria === 'Matéria-prima'`.
     - **Etapas intermediárias**: não realizam backflush.
     - **Última Etapa (`etapaIndex === etapas.length - 1`)**: baixa materiais com `categoria !== 'Matéria-prima'` (`'Insumos'` e `'Componentes'`).
3. **Entrada Automática em Produtos Acabados**:
   - Ao fechar apontamento na **Última Etapa** com `qtdBoas > 0`, soma `qtdBoas` ao item correspondente em `'Produtos Acabados'`.

---

## 4. Regras de Chão de Fábrica (MES — `src/domain/mes.ts` & `backend/domain_rules.py`)

### 4.1 Início de Produção
1. **Bloqueio por Parada Ativa (Andon)**: máquina com parada `'Ativa'` não inicia produção.
2. **Máquina Exclusiva**: máquina com apontamento `'Ativo'` bloqueia segundo apontamento simultâneo.
3. **Operação Multi-Máquina**: permitido ao mesmo operador conduzir múltiplas máquinas simultaneamente (gera aviso informativo).
4. **Etapa Concluída**: etapa com `statusExecucao === 'Concluída'` ou `saldoResidual <= 0` é bloqueada.
5. **Fluxo Contínuo / Sobreposição**: 1ª etapa sempre pode iniciar; etapas seguintes exigem apenas que a etapa imediatamente anterior não esteja mais `'Pendente'`.

### 4.2 Fechamento de Apontamento e Trava de Teto Produtivo
1. `qtdBoas >= 0`, `refugo >= 0` e `(qtdBoas + refugo) > 0`.
2. Se `refugo > 0`, `motivoRefugo` é obrigatório.
3. **Trava de Teto Produtivo**:
   - **1ª Etapa**: `maximoPermitido = max(0, op.quantidade - jaConcluidoNesta)`.
   - **Etapas Seguintes**: respeitam `boasAnterior` (peças boas da etapa anterior — refugos anteriores não passam adiante) quando já houver apontamento concluído ou fechamento da etapa anterior, ou `op.quantidade` durante fluxo contínuo inicial.
4. **Atualização de Progresso e Status**:
   - `novoSaldo = max(0, etapa.saldoResidual - (qtdBoas + refugo))`
   - `op.status` passa para `'concluido'` automaticamente quando todas as etapas atingem `'Concluída'`.

---

## 5. Reabertura de OP por Alteração de Lote

Quando o PCP amplia `quantidade` de uma OP (inclusive se já estava `'concluido'`), todas as etapas recalculam `saldoResidual = max(0, novaQuantidade - pecasProcessadas)`. Se houver saldo pendente, a OP é reaberta automaticamente (`'producao'` ou `'planejado'`).

---

## 6. Cálculo de OEE (`src/domain/indicadores.ts`)

$$\text{OEE (\%)} = \text{round}\left(\frac{\text{Disponibilidade} \times \text{Performance} \times \text{Qualidade}}{10000}\right)$$

---

## 7. Máquina de Estados do Painel Andon

Precedência estrita por posto (`CentroTrabalho`):
1. **`PARADA` (Vermelho)** → existe `ParadaMaquina` `'Ativa'` ou status `'parado'`/`'Parada'`.
2. **`MANUTENÇÃO` (Âmbar)** → status `'manutencao'`/`'Manutenção'`.
3. **`PRODUZINDO` (Verde)** → existe `ApontamentoMES` `'Ativo'`.
4. **`DISPONÍVEL` (Neutro)** → posto livre e operacional.

---

## 8. Evoluções de Regras de Negócio Aprovadas (Fases 4 a 8)

### 8.1 BOM Multinível & OPs Dependentes (Fase 4)
1. **Separação de Natureza do Item (`Produto.tipoItem`)**:
   - `'materia_prima'`: barras, tubos, tarugos comprados (sem roteiro próprio);
   - `'insumo'`: vedações, óleo, eletrodos, componentes comprados;
   - `'semiacabado'`: peça fabricada internamente com **BoM e Roteiro próprios** (ex.: *Haste*, *Camisa*, *Êmbolo*);
   - `'acabado'`: conjunto final montado/testado (ex.: *Cilindro Hidráulico CH-100*), cuja BoM referencia os semiacabados e insumos de montagem e cujo Roteiro contém apenas operações de **Montagem Final / Teste**.
2. **Explosão Automática de OPs (OP Pai → OPs Filhas)**:
   - Ao criar a **OP Pai** do conjunto acabado (lote $Q$), para cada componente `'semiacabado'` da BoM com fator $k$ por unidade, o sistema cria uma **OP Filha** independente com quantidade $Q \times k$, `opPaiId` preenchido, QR Code próprio, roteiro próprio e reserva de matéria-prima própria.
   - **Paralelismo real**: as OPs filhas (*Haste*, *Camisa*, *Êmbolo*) executam em paralelo em máquinas diferentes sem bloqueio cruzado nem contaminação de refugo.
3. **Regra de Liberação da OP Pai (Montagem Final)**:
   - **Modo Jogo Completo (padrão recomendado)**: a Montagem Final (OP Pai) libera o apontamento até o limite do menor múltiplo disponível entre os semiacabados concluídos das OPs filhas (`min(boasFilha_i / qtdPorUnidade_i)`), permitindo fluxo contínuo sem montar mais conjuntos do que peças prontas.
   - **Modo Estrito (opcional por OP/configuração)**: exige 100% de conclusão de todas as OPs filhas antes de liberar a primeira etapa da OP Pai.
4. **Backflush por OP Filha e Estoque de Semiacabado**:
   - Cada OP Filha consome suas matérias-primas em seu próprio roteiro e credita peças boas no saldo intermediário do semiacabado; a OP Pai consome os semiacabados + insumos de montagem e credita o Produto Acabado final.

### 8.2 Capacidade de Máquina em Horas/Dia e Simulação por Peça (Fase 4)
- `CentroTrabalho` adota `capacidadeHorasDia` (ex.: `8,0 h/dia`) no lugar de `peças/dia` fixo.
- Capacidade estimada de peças/dia para uma operação de ciclo $T_{\text{ciclo}}$ (min):
  $$\text{Peças/dia} = \left\lfloor \frac{\text{capacidadeHorasDia} \times 60 \times \left(\frac{\text{eficiencia}}{100}\right)}{T_{\text{ciclo}}} \right\rfloor$$

### 8.3 Governança de Turno, Paradas Longas e Fila de Validação (Fase 5)
1. **Comentário Obrigatório em Paradas Longas**: quando uma parada ativa atingir duração $\ge \text{parametro.comentarioParadaMin}$ (padrão `15` min), exigir preenchimento de observação técnica ao retomar a máquina.
2. **Fechamento Automático de Fim de Turno**: rotina manual pelo supervisor ou programada para o horário `fimTurno` (ex.: `22:00`) encerra apontamentos esquecidos abertos e os encaminha para a **Fila de Validação** (`status_validacao = 'Pendente'`).
3. **Refugo acima do Saldo / Validação do Supervisor**: apontamentos fechados automaticamente no fim de turno ou casos excepcionais de refugo ficam na fila para o supervisor **Aprovar** (aplicando ajuste de saldo/estoque) ou **Rejeitar/Corrigir**.

### 8.4 Segurança de Conta, Saúde e Backups Automáticos (Fase 6)
- Bloqueio temporário por 15 min após 5 tentativas consecutivas inválidas de login.
- Redefinição de senha pelo Admin gera senha temporária com troca obrigatória no próximo acesso.
- Backup automático diário do arquivo `.db` (no login ou quando último backup > 24h), mantendo retenção configurável (padrão `30` dias) e alerta visual no Painel de Saúde se atrasado.

### 8.5 Linha do Tempo & Carga de Máquinas — APS (Fase 7)
1. **Carga por Etapa Aberta**: para cada etapa não concluída das OPs abertas, calcula as horas restantes com base no saldo residual (`horasNecessarias = saldoResidual * tempoCicloMinutos / 60`).
2. **Disponibilidade Efetiva Diária**: `horasDisponiveisDia = capacidadeHorasDia * (eficiencia / 100)` nos dias úteis do horizonte (ou incluindo fins de semana quando habilitado).
3. **Precedência Multinível & Sequencial**: etapas dentro da mesma OP respeitam sequência estrita (`10 -> 20 -> 30...`), e OPs Pai de montagem respeitam a disponibilidade das OPs Filhas (`jogo_completo` ou `estrito_100`).
4. **Modos de Programação**:
   - **Carga Bruta (`infinita`)**: expõe gargalos reais onde múltiplas OPs acumuladas superam 100% da capacidade diária da máquina.
   - **Nivelamento Finito (`finita`)**: empurra operações sequencialmente para dias com saldo livre na máquina, recalculando a data fim prevista e o eventual atraso contra `previsaoEntrega`.


---

## 9. Numeração de OPs e Desenhos (aprovada em 06/12/2026, implementação na Etapa 2)

### 9.1 Número da OP (hierárquico)
- A **OP pai** recebe um número sequencial de **4 dígitos**: `0001`, `0002`...
- Cada **OP filha** usa o número da pai como prefixo, mais 3 dígitos: `0001.001`, `0001.002`...
- Se uma filha gerar outra filha (semiacabado dentro de semiacabado), acrescenta-se mais um nível: `0001.001.001`.
- Assim, quem lê a ficha impressa ou o QR sabe na hora a qual pedido a peça pertence, sem consultar o sistema.
- Substitui o formato atual `OP-###` (sequência solta, ligada à pai só pelo campo interno `opPaiId`). Os dados antigos são de exemplo e podem ser apagados na migração.

### 9.2 Número do desenho (por peça, não por OP)
- Formato: **família . tipo de componente . número do desenho**, cada parte com 3 dígitos.
  - Exemplo: `001.002.001` = família 001 (cilindro) · tipo 002 (haste) · desenho 1.
  - Uma segunda haste, com outra medida, seria `001.002.002`.
- O desenho pertence à **peça** e não muda de um pedido para outro. A OP aponta para o desenho da sua peça.
  - Exemplo: o cilindro `001.000.001` produzido na OP `0007`; a haste dele, `001.002.001`, na OP filha `0007.002`.
- **Revisão** (Rev. A, B... até duas letras) fica num campo separado, para o número não mudar quando o desenho é revisado. Produto novo começa na Rev. A.
- A OP guarda a revisão com que foi liberada. Se o produto passar para uma revisão nova, as OPs já abertas continuam na revisão antiga e o **Terminal do Operador mostra um aviso** ("Revisão antiga do desenho... confirme com o PCP"). OPs criadas depois já saem na revisão nova.
- Peças **compradas** (vedações, parafusos, porcas) não têm desenho: usam o código de estoque.

### 9.3 Tabela de tipos da família 001 (cilindro hidráulico)
| Tipo | Componente |
| :--- | :--- |
| `000` | Conjunto montado |
| `001` | Camisa |
| `002` | Haste |
| `003` | Pistão |
| `004` | Tampa (dianteira = desenho 001, traseira = desenho 002) |
| `005` | Olhal (da haste = desenho 001, da tampa = desenho 002) |

Novas famílias (ex.: `002` eixos, `003` blocos) e novos tipos são cadastrados pela Engenharia conforme a necessidade.
