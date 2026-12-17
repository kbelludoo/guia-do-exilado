# Guia do Exilado — Versão Nativa Completa em Nim (Fork)

> **Créditos e Origem:**  
> Esta é a edição nativa completa em **Nim 2.4+ (`--mm:orc`, Win32/GDI/WinHTTP, zero dependências externas)** construída como **fork oficial** do projeto [**Guia do Exilado**](https://github.com/zahduk/guia-do-exilado), criado originalmente por [**Zahduk**](https://github.com/zahduk) sob licença MIT (`LICENSE` e `NOTICE.md` preservados integralmente).  
> Todos os dados de campanha, layouts, regex, pools de craft 1.0 e catálogo de builds (`content/builds/`, `renderer/public/data/`) vêm diretamente do projeto original.

---

## Métricas medidas (Build completo `0.9.4-nim.2`)

| Métrica | Edição Nativa Nim (Completa) |
| :--- | :--- |
| **Tamanho do binário (`--opt:size --app:gui`)** | **~816 KB** (`835.176 bytes`) |
| **Memória Working Set (`--smoke-test` / `--demo` GUI + OBS)** | **9,80 MB** / **12,98 MB** |
| **Tempo de carga (Campanha + 61 categorias Craft + `Client.txt`)** | **281,48 ms** |
| **Tempo médio de frame GDI double-buffered** | **3,10 ms** |
| **Dependências externas** | **0** (Win32, GDI, WinHTTP e `std/...`) |

---

## Módulos e Atalhos (100% nativos em `nim/src/`)

- **HUD de Campanha (`win32.nim`, `client_log.nim`, `campaign.nim`):** autodetecta `Client.txt`, acompanha zona atual, nível, passo (`82` passos), recompensas, bônus permanentes (`24`), cronômetro e mortes. Click-through quando travado (`Lck` / `Mov`).
- **Menu Rápido de Regex (`F6` — `regex_engine.nim`):** presets PT-BR e EN; clique ou `1–9` cola no PoE 2 (`Ctrl+F` + `Ctrl+V` com restauração do clipboard).
- **Layouts e Bônus do Ato (`Alt+L`):** variantes e dicas de direção (`61` áreas em `zone-layouts.json`) + bônus permanentes do Ato.
- **Price Check (`Ctrl+D` — `item_parser.nim`, `trade_client.nim`):** parser PT-BR/EN + Trade API oficial (`br.pathofexile.com` / `www.pathofexile.com`) com `RateGate` (`X-Rate-Limit-*`) e cache de 5 min.
- **Comparador & PoB2 Bridge (`Ctrl+Shift+C` — `pob_bridge.nim`):** autodetecta Path of Building 2 (`std/osproc` wrapper Lua) e calcula score/delta nativo de DPS, sockets, qualidade e mods.
- **Simulador de Craft 1.0 (`Alt+C` — `craft_engine.nim`):** carrega todas as `61` categorias em `renderer/public/data/craft/*.json` com pesos reais, Transmute, Augment, Regal, Alchemy (funciona em Normal e Magic), Exalt, Chaos, Annul, Scour, Fratura, Profanado (regra 1.0 de sufixo em armaduras), Omens Sinistral/Dextral e importação direta do clipboard.
- **Economia `poe.ninja` & Baú (`F7` — `economy_stash.nim`):** consulta `poe.ninja` via WinHTTP com cache e cotação Divine/Exalted.
- **Overlay da Árvore de Passivas (`Alt+T` — `tree_overlay.nim`):** renderização GDI de nós (Pegar/Manter/Remover) com pan por setas e zoom.
- **Filtro de Itens (`Alt+F` — `lootfilter.nim`):** descobre `.filter` em `Documents\My Games\Path of Exile 2\`, injeta destaques de campanha com backup `.bak` e recarrega com `/itemfilter`.
- **Servidor OBS (`obs_server.nim`):** servidor HTTP local em `http://127.0.0.1:43120/` (`/` e `/state.json`) para OBS Browser Source (desligável com `--no-obs`).
- **Minha Build (`Alt+B`):** exibe as `11` builds oficiais de `content/builds/*/build.json`.
- **Macro de Esconderijo (`F5`):** envia `/hideout` no chat quando o PoE 2 está em foco.

---

## Como compilar e testar (Windows, Nim 2.2+)

```powershell
# Rodar toda a suíte de testes unitários (13 testes)
nim r -d:release --mm:orc nim/tests/test_all.nim

# Compilar o executável GUI nativo completo
nim c -d:release --opt:size --mm:orc --app:gui -o:nim/guia-do-exilado-nim.exe nim/src/main.nim

# Smoke test completo (gera nim/smoke_report.txt)
.\nim\guia-do-exilado-nim.exe --smoke-test

# Abrir janela em modo demonstração
.\nim\guia-do-exilado-nim.exe --demo
```
