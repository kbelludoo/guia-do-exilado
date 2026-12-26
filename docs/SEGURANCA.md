# Segurança

O Guia do Exilado funciona como um programa aberto ao lado do jogo. Ele segue as regras da GGG para ferramentas
de terceiros: cada tecla ou clique seu faz no máximo uma ação no jogo, e nada acontece sozinho.

## O que o app nunca faz

- Ler ou alterar a memória do jogo.
- Injetar DLL ou código no jogo.
- Fazer mais de uma ação por tecla, ou qualquer ação sem você apertar uma tecla ou clicar.
- Pedir sua senha ou o seu POESESSID.

## O que o app lê

- **O log do jogo** (`Client.txt`): para a campanha avançar sozinha, mostrar o mapa da área e o nível do personagem.
- **A área de transferência**: só quando você copia um item no jogo, com a omnikey, o Ctrl+D, o Ctrl+Shift+C ou o seu
  próprio Ctrl+C. O que outros programas copiam não é lido. Com "Devolver a área de transferência" ligado (Configurações → Preço),
  o app guarda o que já estava copiado antes do Ctrl+C e põe de volta logo depois, sem olhar nem enviar nada.
- **Qual janela está na frente**: para os atalhos só funcionarem com o PoE2 em foco.
- **A posição e os cliques do mouse**: só com a árvore de passivas aberta (Alt+T), para o desenho acompanhar quando você
  arrasta a árvore do jogo, e com o F7 segurado, para os preços seguirem a aba do baú que você clicou.
- **Seu filtro de itens**: o filtro que o jogo baixou, para a aba Filtro.

## O que o app envia ao jogo

Sempre por uma tecla ou um clique seu, só com o PoE2 em foco:

- **Copiar o item** (Ctrl+C): omnikey, Ctrl+D e Ctrl+Shift+C.
- **Colar uma busca** (Ctrl+F e Ctrl+V): menu rápido de regex (F6), grupos de gemas e Instill.
- **Uma mensagem no chat**: macros (F3), esconderijo (F5), sussurro ao vendedor e `/itemfilter` do filtro.
- **ESC**: um toque rápido no ESC chega ao jogo normalmente; segurado, abre o Guia sem pausar o jogo.

## Internet

- O preço vem do site de trade oficial e do poe.ninja. O app respeita o limite de buscas do site e para de buscar
  quando o site pede para esperar.
- O login no site de trade é opcional e feito na página oficial. O app não vê sua senha e não faz nada na sua
  conta: só busca itens.

## Atualizações

O app baixa só da página de Releases deste repositório e confere o arquivo antes de instalar. O Windows pode mostrar o aviso do
SmartScreen porque o executável ainda não é assinado.

## Aviso

Nenhuma ferramenta de terceiros é aprovada oficialmente pela GGG, e ela pode mudar as regras a qualquer momento.
This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

---

# Security (English)

Guia do Exilado works like a program open next to the game. It follows GGG's rules for third-party tools:
each key press or click of yours does at most one action in the game, and nothing happens on its own.

## What the app never does

- Read or change the game's memory.
- Inject DLLs or code into the game.
- Do more than one action per key press, or any action without you pressing a key or clicking.
- Ask for your password or your POESESSID.

## What the app reads

- **The game log** (`Client.txt`): so the campaign advances by itself and the area layout and character level show up.
- **The clipboard**: only when you copy an item in the game, with the omnikey, Ctrl+D, Ctrl+Shift+C or your own
  Ctrl+C. What other programs copy is not read. With "Give the clipboard back" on (Settings → Price), the app keeps
  what was already copied before the Ctrl+C and puts it back right after, without looking at it or sending it anywhere.
- **Which window is in front**: so the hotkeys only work with PoE2 focused.
- **The mouse position and clicks**: only with the passive tree open (Alt+T), so the drawing follows when you drag the
  game's tree, and while F7 is held, so the prices follow the stash tab you clicked.
- **Your item filter**: the filter the game downloaded, for the Filter tab.

## What the app sends to the game

Always from a key press or click of yours, only with PoE2 focused:

- **Copy the item** (Ctrl+C): omnikey, Ctrl+D and Ctrl+Shift+C.
- **Paste a search** (Ctrl+F and Ctrl+V): quick regex menu (F6), gem groups and Instill.
- **One chat message**: macros (F3), hideout (F5), whisper to the seller and the filter's `/itemfilter`.
- **ESC**: a quick ESC tap reaches the game as usual; held, it opens the Guide without pausing the game.

## Internet

- Prices come from the official trade site and poe.ninja. The app respects the site's search limits and stops
  searching when the site asks it to wait.
- Signing in to the trade site is optional and done on the official page. The app never sees your password and does
  nothing on your account: it only searches for items.

## Updates

The app only downloads from this repository's Releases page and checks the file before installing. Windows may show the
SmartScreen warning because the executable is not signed yet.

## Notice

No third-party tool is officially approved by GGG, and the rules can change at any time.
This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
