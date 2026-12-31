# Guia do Exilado — Versão Nativa Completa em Nim (Fork)

> **Créditos e Origem:**  
> Esta é a edição nativa completa em **Nim 2.4+ (`--mm:orc`, Win32/GDI/WinHTTP/WebView2, zero dependências Nim externas)** construída como **fork** do projeto [**Guia do Exilado**](https://github.com/zahduk/guia-do-exilado), criado originalmente por [**Zahduk**](https://github.com/zahduk). Os dados de campanha, mapas SVG, receitas de Instill, regex, pools de craft 1.0 e builds (`content/builds/`, `renderer/public/`) vêm diretamente do projeto original.  
> **Nota de licença do upstream:** os commits do upstream anteriores a `a8b57e1` (até `305b480`) permanecem sob MIT conforme `NOTICE.md`; commits posteriores do upstream não foram mesclados neste repositório.

---

## Métricas medidas (Build `0.9.4-nim.7`, 26/12/2026)

| Métrica | Edição Nativa Nim (`-d:release --opt:size --mm:orc --app:gui`) |
| :--- | :--- |
| **Tamanho do binário principal (`guia-do-exilado-nim-new.exe`)** | **4.807.653 bytes** (`SHA-256: F7F24FD10F5E851E37E2519D406C4AD9D80ED7FE9A4A8563D6AAA6BECAA03E5D`) |
| **Tamanho do binário standalone vídeo (`-d:videoKit`)** | **4.579.270 bytes** (`SHA-256: 214202424C5114DB916A8FB63B2496E420E50C500EE3672108E273B79C57A7D2`) |
| **Memória Working Set (`--smoke-test`)** | **24,31 MB** |
| **Tempo de carga (`startup_load_ms`)** | **455,99 ms** |
| **Tempo de frame GDI (`gdi_frame_ms`)** | **3,10 ms** |
| **Leitor `Client.txt` (200 mil linhas, N=10, Nim vs Node `f1324bb`)** | Nim: wall **371,01 ms** (P99/máx 405,54), CPU **339,06 ms** (P99/máx 375,00), pico **16,93 MiB** (P99/máx 17,18) · Node: wall **352,42 ms** (P99/máx 365,82), CPU **353,12 ms** (P99/máx 437,50), pico **102,06 MiB** (P99/máx 102,30) |
| **Dependências Nim externas** | **0** (Win32, GDI, WinHTTP, WinRT OCR e `std/...`) |

> Nota: na execução desta validação, o executável `nim/guia-do-exilado-nim.exe` estava em uso (PID `5660`) e foi preservado; a build validada foi gerada em `nim/guia-do-exilado-nim-new.exe`. Feche a instância em execução antes de substituir o binário principal.

---

## Módulos e Atalhos (`nim/src/`)

- **HUD de Campanha (`win32.nim`, `client_log.nim`, `campaign.nim`):** autodetecta `Client.txt`, acompanha zona atual, barra de progresso do Ato, passos, recompensas, bônus permanentes, cronômetro e mortes. Inclui correção de `w.partial` em `client_log.nim` para manter apenas bytes da linha incompleta (inclusive UTF-8 dividido entre chunks terminando em `\n` ou `\r\n`).
- **Kit Tático PT-BR (`Alt+E` — `poe2_kit_ui.nim`, `poe2_tactical.nim`, `overlay_windows.nim`):**
  - 9 abas integradas em Português (zero `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`): **Pedras de Caminho**, **Vender e Banco**, **Comparar itens** (A vs B via `/api/poe2/ai/compare` + atalho para avaliar venda de B), **Filtro da Build**, **Provas**, **Espírito e Gemas**, **Chefes** (filtro por nome, `areaId`, resistências e mecânicas), **Artesanato 2.0 e Alva** e **Sessão e Lucro** (barra de resumo clicável no topo).
  - **Comportamento híbrido no `Alt+E` (com debounce `kitKeyHeld`):** quando o PoE 2 está em foco, abre o overlay flutuante `ovPoe2Kit` à esquerda (`x = OverlayEdge, y = 24`, largura adaptável `35%`, mín. `340 px`, altura `72%`) para não tirar o foco do jogo; fora do jogo, abre a aba embutida na janela principal.
  - **Economia em idle (`kitVisible()`):** pausa automaticamente o polling de eventos (`400 ms`) e o refresh de telemetria (`4 s`) quando o Kit está oculto.
- **Filtro Dinâmico por Build (`Alt+Shift+F` — `build_lootfilter.nim`):** gera `Documents\My Games\Path of Exile 2\GuiaDoExilado_Build.filter` a partir da build ativa, nível atual e economia da liga, com toast click-through ao atualizar.
- **Stash Tracker (`patrimony.nim`), Filtros de Autor (`author_filters.nim`), Weighted Sum (`trade_client.nim`) e Auto-Snapshot de Lucro por Mapa (`poe2_tactical.nim`).**
- **Reconhecimento Visual e OCR Nativo (`screen_scanner.nim`):** decodificador PNG puro em Nim, grade de inventário `12×5`, grade de Ritual `12×10`, detecção de regiões e WinRT `Windows.Media.Ocr.OcrEngine` PT-BR/EN em memória.
- **Layouts SVG Nativos (`Alt+L` — `svg_renderer.nim`), Menu Rápido de Regex (`F6` — `regex_engine.nim`), Price Check (`Ctrl+D` — `item_parser.nim`, `trade_client.nim`), PoB2 Lua JSON-RPC (`Ctrl+Shift+C` — `pob_bridge.nim`, `pob_lua_host.nim`), Árvore de Passivas (`Alt+T` — `tree_overlay.nim`), Craft 1.0 (`Alt+C` — `craft_engine.nim`), Economia `poe.ninja` (`F7` — `economy_stash.nim`), Instill (`Alt+I` — `instill.nim`), Live Search WebSocket (`Alt+S` — `live_search.nim`), Filtro de Itens (`Alt+F` — `lootfilter.nim`), Servidor OBS (`obs_server.nim`), Minha Build (`Alt+B`) e `/hideout` (`F5`).**

---

## Prévia e Validação em Vídeo (`nim/tools/`)

Para testar o Kit Tático sobre vídeos do YouTube ou capturas locais (sem precisar de `Client.txt`):

```powershell
# Compila video_scan.exe e fixture, e inicia o servidor local em http://127.0.0.1:18765/
powershell -NoProfile -ExecutionPolicy Bypass -File nim/tools/video_preview.ps1
```

- `nim/tools/video_scan.nim`: recebe PNG `1280×720` via `stdin` e reaproveita `screen_scanner.nim` (WinRT OCR + ícones `currency-*.png`) para detectar chefe (`boss`/`area`), missão (`quest`), inventário aberto (`inventory`) e moedas (`coins`/`cells`).
- `nim/tools/video_preview.cjs`: servidor local `127.0.0.1:18765` com player do YouTube, Kit Tático embutido à esquerda, captura de aba (`getDisplayMedia`/`CropTarget`), upload de vídeo/imagem e colar (`Ctrl+V`). Ao detectar um chefe, preenche `#bossFilter` com o `areaId` (ex.: `g1_15`).
- Build standalone opcional do overlay de vídeo (sem atalhos globais nem `Client.txt`):
  ```powershell
  nim c -d:release -d:videoKit --opt:size --mm:orc --app:gui -o:"$env:TEMP\guia-video.exe" nim/src/main.nim
  ```

---

## Como compilar e testar (Windows PowerShell 5.1+, Nim 2.4+)

```powershell
# Suítes Nim (--mm:orc)
nim c -r --mm:orc --path:nim/src nim/tests/test_all.nim
nim c -r --mm:orc --path:nim/src nim/tests/test_parity.nim
nim c -r --mm:orc --path:nim/src nim/tests/test_screen_scanner.nim
nim c -r --mm:orc --path:nim/src nim/tests/test_client_log.nim
nim c -r --mm:orc --path:nim/src nim/tests/test_video_scan.nim
nim c -r --mm:orc --threads:on --path:nim/src nim/tests/test_live_search.nim

# UI do Kit Tático + avaliador real P2NN v2 (DOM simulado)
nim c --mm:orc --path:nim/src --out:"$env:TEMP\kitAdvisor.exe" nim/tests/kit_advisor.nim
node nim/tests/test_kit_ui.cjs "$env:TEMP\kitAdvisor.exe"

# Benchmark de leitura de Client.txt (Nim vs Node, compatível com PS 5.1 e PS 7)
node nim/tools/bench_log.cjs --resources

# Compilar o executável GUI nativo completo
nim c -d:release --opt:size --mm:orc --app:gui -o:nim/guia-do-exilado-nim.exe nim/src/main.nim

# Smoke test completo
.\nim\guia-do-exilado-nim.exe --smoke-test
```
