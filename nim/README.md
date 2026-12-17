# Guia do Exilado — Versão Nativa Completa em Nim (Fork)

> **Créditos e Origem:**  
> Esta é a edição nativa completa em **Nim 2.4+ (`--mm:orc`, Win32/GDI/WinHTTP, zero dependências externas)** construída como **fork oficial** do projeto [**Guia do Exilado**](https://github.com/zahduk/guia-do-exilado), criado originalmente por [**Zahduk**](https://github.com/zahduk) sob licença MIT (`LICENSE` e `NOTICE.md` preservados integralmente).  
> Todos os dados de campanha, mapas SVG, receitas de Instill, regex, pools de craft 1.0 e builds (`content/builds/`, `renderer/public/`) vêm diretamente do projeto original.

---

## Métricas medidas (Build `0.9.4-nim.3`)

| Métrica | Edição Nativa Nim (Completa) |
| :--- | :--- |
| **Tamanho do binário (`--opt:size --app:gui`)** | **~929 KB** (`951.102 bytes`) |
| **Memória Working Set (`--smoke-test` / `--demo` GUI + OBS)** | **9,96 MB** / **13,15 MB** |
| **Tempo de carga (Campanha + 61 categorias Craft + 868 Instill + `Client.txt`)** | **281,91 ms** |
| **Tempo médio de frame GDI double-buffered** | **3,10 ms** |
| **Dependências externas** | **0** (Win32, GDI, WinHTTP e `std/...`) |

---

## Todos os Módulos e Atalhos (`nim/src/`)

- **HUD de Campanha (`win32.nim`, `client_log.nim`, `campaign.nim`):** autodetecta `Client.txt`, acompanha zona atual, barra de progresso do Ato, passos (`82`), recompensas, bônus permanentes (`24`), cronômetro e mortes. Click-through quando travado (`Lck` / `Mov`).
- **Layouts SVG Nativos (`Alt+L` — `svg_renderer.nim`):** parseia e desenha em GDI os arquivos SVG reais de `renderer/public/layouts/<area>/*.svg` com troca de variantes (`< Var` / `Var >`) + pontos de interesse e bônus do Ato.
- **Menu Rápido de Regex (`F6` — `regex_engine.nim`):** presets PT-BR e EN; clique ou `1–9` cola no PoE 2 (`Ctrl+F` + `Ctrl+V` com restauração opcional do clipboard).
- **Price Check (`Ctrl+D` — `item_parser.nim`, `trade_client.nim`):** parser PT-BR/EN com cores oficiais de raridade + Trade API oficial (`br.pathofexile.com` / `www.pathofexile.com`), cookie opcional (`tradeCookie` / `POE_TRADE_COOKIE`), `RateGate` (`X-Rate-Limit-*`) e cache de 5 min.
- **Comparador, PoB2 Lua JSON-RPC & Trade Upgrader (`Ctrl+Shift+C` — `pob_bridge.nim`):** autodetecta PoB2 (`std/osproc`), gera payloads JSON-RPC compatíveis com `bridge.lua`, compara itens localmente e busca upgrades na Trade API oficial.
- **Árvore de Passivas (`Alt+T` — `tree_overlay.nim`):** importação de XML do Path of Building 2 (`<Spec nodes="..."/>`) e URLs (Maxroll/Mobalytics/pobb.in/poe.ninja), com renderização GDI de nós Pegar/Manter/Remover, pan por setas e zoom.
- **Simulador de Craft 1.0 (`Alt+C` — `craft_engine.nim`):** carrega todas as `61` categorias de `renderer/public/data/craft/*.json` (`Transmute`, `Aug`, `Regal`, `Alchemy` em Normal/Magic, `Exalt`, `Chaos`, `Annul`, `Scour`, Fratura, Profanado, Omens Sinistral/Dextral e importação do clipboard).
- **Economia `poe.ninja` & Grade de Baú (`F7` — `economy_stash.nim`):** cotação Divine/Exalted ao vivo e alternância para grade visual **12×12 / 24×24 (Quad)** no `F7`.
- **Instill / Emoções Destiladas (`Alt+I` — `instill.nim`):** carrega `13` emoções e `868` receitas de `anoints.json` com filtro via clipboard.
- **Live Search WebSocket (`Alt+S` — `live_search.nim`):** parseia URLs `br.pathofexile.com` e `www.pathofexile.com` e conecta via `WinHttpWebSocketCompleteUpgrade` (até 10 buscas simultâneas).
- **Filtro de Itens (`Alt+F` — `lootfilter.nim`):** descobre `.filter` em `Documents\My Games\Path of Exile 2\`, injeta destaques com backup `.bak` e recarrega via `/itemfilter`.
- **Servidor OBS (`obs_server.nim`):** servidor HTTP local em `http://127.0.0.1:43120/` (`/` e `/state.json`, desligável com `--no-obs`).
- **Minha Build (`Alt+B`):** consulta rápida das `11` builds em `content/builds/*/build.json`.
- **Macro `/hideout` (`F5`):** envia `/hideout` no chat (1 ação por tecla, apenas com PoE 2 em foco).

---

## Como compilar e testar (Windows, Nim 2.2+)

```powershell
# Rodar todos os testes unitários (17 testes)
nim r -d:release --mm:orc nim/tests/test_all.nim

# Compilar o executável GUI nativo completo
nim c -d:release --opt:size --mm:orc --app:gui -o:nim/guia-do-exilado-nim.exe nim/src/main.nim

# Smoke test completo
.\nim\guia-do-exilado-nim.exe --smoke-test

# Abrir janela em modo demonstração
.\nim\guia-do-exilado-nim.exe --demo
```
