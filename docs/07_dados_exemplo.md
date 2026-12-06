# 07. Dados de Exemplo — Cilindro Hidráulico CH-100x60 (Etapa 2)

Dados plausíveis, não reais, para os testes e as demonstrações do Casillas Fábrica.
Baseados numa lista de referência de 06/12/2026, simplificada para as operações essenciais.

## Regras de numeração (detalhes em `03_regras_negocio.md` §9)
- **Desenho:** família . tipo de componente . número do desenho (ex.: 001.002.001 = cilindro . haste . desenho 1).
- **OP:** a OP pai tem 4 dígitos (0001). As filhas usam a pai como prefixo (0001.001, 0001.002...).
- Peças compradas não têm desenho e usam o código de estoque.

Tipos da família 001 (cilindro): 000 conjunto, 001 camisa, 002 haste, 003 pistão, 004 tampa, 005 olhal.

## Estrutura (BOM)
| Desenho | Peça | Qtd | Origem | Matéria-prima (bruto) |
|---|---|---|---|---|
| 001.000.001 | Cilindro CH-100x60 (montado) | 1 | Montagem | — |
| 001.001.001 | Camisa Ø100 x 760 | 1 | Fabricada | Tubo ST52 Ø121 x Ø95 x 780 mm |
| 001.002.001 | Haste Ø60 x 830 | 1 | Fabricada | Barra C45 Ø65 x 850 mm |
| 001.003.001 | Pistão Ø100 | 1 | Fabricada | Barra C45 Ø110 x 85 mm |
| 001.004.001 | Tampa dianteira (guia) | 1 | Fabricada | Barra C45 Ø130 x 85 mm |
| 001.004.002 | Tampa traseira | 1 | Fabricada | Barra C45 Ø130 x 60 mm |
| 001.005.001 | Olhal da haste | 1 | Fabricada | Bloco aço 150 x 100 x 80 mm |
| 001.005.002 | Olhal da tampa | 1 | Fabricada | Bloco aço 130 x 100 x 70 mm |
| — | Kit de vedação Ø100/60 | 1 | Comprada | — |
| — | Kit de fixação (parafusos, porca) | 1 | Comprada | — |

## Roteiros (só as operações essenciais)
**Camisa:** 10 Serra de fita 5 min · 20 Torno CNC 30 min · 30 Centro de usinagem 15 min · 40 Brunidora 30 min · 50 Inspeção 10 min
**Haste:** 10 Serra de fita 5 min · 20 Torno CNC 40 min · 30 Tratamento térmico 120 min (lote) · 40 Retificadora 30 min · 50 Cromagem 90 min · 60 Inspeção 15 min
**Pistão:** 10 Serra de fita 5 min · 20 Torno CNC 50 min · 30 Inspeção 10 min
**Tampas:** 10 Serra de fita 5 min · 20 Torno CNC 60 min · 30 Centro de usinagem 20 min · 40 Inspeção 10 min
**Olhais:** 10 Serra de fita 5 min · 20 Torno CNC 25 min · 30 Centro de usinagem 30 min · 40 Inspeção 5 min
**Montagem:** 10 Montagem (limpeza + montagem) 60 min · 20 Teste hidrostático 20 min · 30 Pintura 30 min · 40 Inspeção final e embalagem 10 min

Retiradas por simplicidade: rebarbação, endireitamento, têmpera por indução, polimento separado, forjamento (tampa vem de barra), teste funcional separado (entra no teste hidrostático).

## Postos de trabalho (11)
Serra de fita · Torno CNC · Centro de usinagem CNC · Brunidora · Retificadora cilíndrica · Forno de tratamento térmico · Cromagem · Bancada de montagem · Bancada de teste hidrostático · Cabine de pintura · Inspeção (qualidade)

## Estoque inicial (matérias-primas e compradas)
Tubo ST52 Ø121xØ95 · Barra C45 Ø65 · Barra C45 Ø110 · Barra C45 Ø130 · Bloco de aço 150x100x80 · Bloco de aço 130x100x70 · Kit de vedação Ø100/60 · Kit de fixação
