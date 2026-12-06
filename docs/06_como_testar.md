# 06. Como Testar o Casillas Fábrica

Há três jeitos de testar, do mais simples ao mais completo.

## 1. Pelo celular, sem instalar nada (HTML offline)

Abra no navegador do celular:

```
https://raw.githack.com/martinsdesiqueiraigor-art/sistema-f-brica-pro-vteste/main/public/sistema_fabrica_pro.html
```

- Mostra todas as telas e o fluxo, com dados de exemplo guardados no próprio navegador.
- **Não** tem o servidor de verdade: login, banco SQLite, Andon ao vivo entre aparelhos e baixa de estoque no servidor não rodam aqui.
- Para testar uma branch antes do merge, troque `main` no endereço pelo nome da branch.
- Quando os dados de exemplo mudam, a versão nova troca a chave de armazenamento do navegador, então os dados antigos não aparecem mais. Para recomeçar à mão, limpe os dados do site no navegador.
- O arquivo é regravado por `npm run build`. Se uma mudança de tela não aparecer, o build não foi rodado antes do commit.

## 2. Testes automáticos

```bash
npm test
```

- Ficam em `tests/` e usam o executor de testes do próprio Node (`node:test`), sem dependência nova.
- **Regras** (`numeracao`, `scanner`, `regras`, `dadosExemplo`): numeração de OP e desenho, leitura de QR, explosão da BOM e reserva de estoque, etapas do roteiro, OEE, Pareto e consistência dos dados de exemplo.
- **API** (`api.test.ts`): sobe o servidor com um banco novo numa pasta temporária (`FABRICA_DATA_DIR`) e testa login e bloqueio após 5 tentativas, permissões por perfil, criação de OP pai e filhas com reserva de estoque, validação do desenho e o apontamento (fluxo de etapas, montagem bloqueada, máquina ocupada, refugo com motivo e trava de teto).
- Rodam sozinhos no GitHub a cada PR e a cada push na `main` (`.github/workflows/ci.yml`): checagem de tipos, testes e build. O resultado aparece no PR como um check verde ou vermelho.

## 3. Sistema completo num computador (Windows ou Linux)

Pré-requisito: **Node.js 22.13 ou mais novo** (instalador LTS de nodejs.org).

```bash
npm install
cp .env.example .env     # defina JWT_SECRET com um texto longo e aleatório
npm run dev              # abre em http://localhost:3000
```

- No primeiro acesso você cria o usuário administrador.
- Outros aparelhos da mesma rede (celular, tablet, TV) acessam por `http://IP-do-computador:3000`.
- Os dados ficam em `data/fabrica_pro.db`. Apagar essa pasta recomeça do zero, com os dados de exemplo (Cilindro CH-100x60, OP 0001 e filhas 0001.001 a 0001.007).

### Opcional: sistema completo no Android (Termux)

Não testado ainda. O Termux roda Node no celular:

```bash
pkg update && pkg install git nodejs
git clone https://github.com/martinsdesiqueiraigor-art/sistema-f-brica-pro-vteste
cd sistema-f-brica-pro-vteste
npm install
npm run dev
```

Depois abra `http://127.0.0.1:3000` no navegador do celular. Confira com `node -v` se a versão é 22.13 ou mais nova.

## Checklist rápido de teste manual

1. Entrar como administrador e abrir o Dashboard.
2. Criar uma OP do cilindro de exemplo e conferir se as 7 OPs filhas foram criadas com o número da pai (ex.: 0002.001 a 0002.007).
3. No Terminal do Operador, iniciar e fechar uma etapa (com refugo e motivo).
4. Abrir o Painel Andon, registrar uma parada e conferir o banner vermelho.
5. Conferir o estoque reservado e a baixa após a aprovação na Fila de Validação.
