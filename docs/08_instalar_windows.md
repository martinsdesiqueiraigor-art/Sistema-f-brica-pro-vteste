# 08 — Instalar no Windows

Instalação para o computador que vai ser o **servidor da fábrica**. Os outros computadores, tablets e celulares da rede só abrem o endereço no navegador; não instalam nada.

## O que precisa
- Windows 10 ou 11, com internet na hora de instalar.
- Uns 500 MB livres.
- Node.js 22.13 ou mais novo. Se não tiver, o instalador baixa sozinho pelo `winget` (já vem no Windows 10/11 atualizado). Se o `winget` não existir, ele abre o site do Node.js para instalar à mão.

## Passo a passo (dois cliques)
1. No GitHub, botão verde **Code → Download ZIP**. Extraia o ZIP numa pasta fixa, por exemplo `C:\CasillasFabrica`. Evite a pasta Downloads e caminhos com apóstrofo (`'`).
2. Abra a pasta `windows` e dê dois cliques em **`instalar.bat`**. Ele:
   - confere/instala o Node.js;
   - baixa as dependências (`npm install`);
   - cria o arquivo `.env` com uma chave de login nova (`JWT_SECRET`) e a porta 3000;
   - prepara as telas (`npm run build`);
   - cria o atalho **Casillas Fabrica** na área de trabalho;
   - pergunta se o sistema deve iniciar junto com o Windows.
3. Dois cliques no atalho **Casillas Fabrica**. Abre uma janela preta (o servidor; não feche) e o navegador em `http://localhost:3000`. No primeiro acesso, crie o usuário administrador.

Se o Windows mostrar "O Windows protegeu o computador", clique em **Mais informações → Executar assim mesmo**. Isso aparece porque os arquivos `.bat` não são assinados.

## Acesso pelos outros aparelhos da rede
1. Clique com o botão direito em `windows\liberar-rede.bat` → **Executar como administrador**.
2. Ele libera a porta no firewall (só em rede privada/domínio) e mostra os endereços, por exemplo `http://192.168.0.10:3000`.
3. Abra esse endereço nos tablets e computadores do chão de fábrica.

Dica: peça para fixar o IP desse computador no roteador, para o endereço não mudar.

## Dia a dia
- **Ligar:** atalho Casillas Fabrica (ou automático, se escolheu iniciar com o Windows).
- **Desligar:** fechar a janela preta.
- **Dados:** ficam na pasta `data\` (banco `.db`, backups e desenhos). Copie essa pasta para fazer backup manual.
- **Trocar a porta:** edite `PORT=` no arquivo `.env` e rode `liberar-rede.bat` de novo.

## Atualizar para uma versão nova
1. Feche a janela do servidor.
2. Baixe o ZIP novo e extraia **por cima** da pasta atual (a pasta `data\` e o `.env` são mantidos, pois não vêm no ZIP).
3. Rode `windows\instalar.bat` de novo.

## Arquivos
| Arquivo | O que faz |
| :--- | :--- |
| `windows/instalar.bat` | Instala ou atualiza: Node.js, dependências, `.env`, build e atalhos. |
| `windows/iniciar.bat` | Liga o servidor e abre o navegador. É o alvo do atalho. |
| `windows/liberar-rede.bat` | Libera a porta no firewall (pede administrador) e mostra o endereço na rede. |

> Os scripts foram escritos e revisados, mas ainda não rodaram num Windows de verdade. Na primeira instalação, anote qualquer mensagem de erro da janela preta.
