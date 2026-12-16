# Guia do Exilado — Versão Nativa em Nim (Fork)

> **Créditos e Origem:**  
> Esta é uma implementação nativa experimental em **Nim 2.4+ (`--mm:orc`, Win32/GDI/WinHTTP, zero dependências externas)** construída como **fork oficial** do projeto [**Guia do Exilado**](https://github.com/zahduk/guia-do-exilado), criado originalmente por [**Zahduk**](https://github.com/zahduk) sob licença MIT (`LICENSE` e `NOTICE.md` preservados integralmente).  
> Todos os dados de campanha (`guide.json`, `areas.json`, `campaign-bonuses.json`, `zone-layouts.json`), biblioteca de regex e catálogo de builds (`content/builds/`) vêm diretamente do projeto original.

---

## Por que uma versão em Nim?

A versão oficial em **Electron + Angular** tem uma interface completa (~15 telas, simulador de craft, integração Lua com PoB2, etc.). Esta edição em **Nim** (`nim/`) foca no núcleo essencial de **leveling e overlay leve** usando Win32 + GDI double-buffered e WinHTTP nativos do Windows (sem Chromium, sem Node.js e sem dependências externas):

| Métrica (medida no build local) | Versão Nativa Nim (`0.9.4-nim.1`) |
| :--- | :--- |
| **Tamanho do binário (`--opt:size --app:gui`)** | **~623 KB** (`637.666 bytes`) |
| **Memória Working Set (`--smoke-test` / `--demo` GUI)** | **8,66 MB** (headless) / **11,28 MB** (janela GUI ativa) |
| **Tempo de inicialização + carga de dados + backscan `Client.txt`** | **32,14 ms** |
| **Tempo médio de frame GDI double-buffered** | **4,70 ms** |
| **Dependências externas** | **0** (apenas Win32/GDI/WinHTTP do sistema) |

---

## Funcionalidades implementadas

- **HUD de Campanha (`Client.txt` tail em tempo real):** autodetecta `Client.txt` (Steam / GGG / Epic), acompanha zona atual, nível da área, passo do guia (`82` passos), recompensas, próximo passo, cronômetro e mortes, além de alertar bônus permanentes da área.
- **Layouts e Bônus do Ato (`Alt+L`):** mostra variantes conhecidas e dicas de direção (`61` áreas mapeadas em `zone-layouts.json`) + lista de bônus permanentes do Ato atual.
- **Menu Rápido de Regex (`F6`):** presets em PT-BR e EN (botas MS, resistências, armas físicas/elementais, spells, Spirit, sockets, waystones); clique ou aperte `1–9` para colar no jogo (`Ctrl+F` + `Ctrl+V` com restauração opcional do clipboard).
- **Price Check (`Ctrl+D`):** parser de item copiado (`Ctrl+C`) em PT-BR e EN + consulta via WinHTTP na Trade API oficial (`br.pathofexile.com` / `www.pathofexile.com`) com `RateGate` (`X-Rate-Limit-*`) e cache de 5 min.
- **Minha Build (`Alt+B`):** lê diretamente os arquivos `content/builds/*/build.json` (`11` builds oficiais) para consulta rápida durante a campanha.
- **Macro de Esconderijo (`F5`):** envia `/hideout` no chat (1 ação por tecla, apenas com PoE 2 em foco).
- **Segurança (diretrizes GGG):** zero leitura/escrita de memória, zero injeção de DLL, zero OCR e 1 ação por tecla apenas quando o executável do Path of Exile 2 está em foco.

### O que continua exclusivo da versão oficial Electron
Para manter o binário mínimo e sem dependências: simulador completo de Craft, calculadora Lua headless do Path of Building 2 (`Upgrader` / `Comparador`), desenho interativo sobre a árvore de passivas (`Alt+T`), overlay de preços no baú (`F7`), servidor OBS e editor de filtro de itens. Use a versão oficial de `zahduk/guia-do-exilado` se precisar desses módulos.

---

## Como compilar e testar (Windows, Nim 2.2+)

Na raiz do repositório:

```powershell
# Rodar suíte de testes unitários (unittest)
nim r -d:release --mm:orc nim/tests/test_all.nim

# Compilar o executável GUI nativo
nim c -d:release --opt:size --mm:orc --app:gui -o:nim/guia-do-exilado-nim.exe nim/src/main.nim

# Rodar verificação de inicialização e benchmarks locais
.\nim\guia-do-exilado-nim.exe --smoke-test

# Abrir janela em modo demonstração (destravado para testar abas)
.\nim\guia-do-exilado-nim.exe --demo
```

### Flags de linha de comando
- `--demo`: abre o overlay destravado (`Mov`) com área de exemplo se não houver sessão ativa.
- `--smoke-test`: valida carga de `content/`, `renderer/public/data/`, `Client.txt`, parser, trade query e mede frame GDI + RAM em `nim/smoke_report.txt`.
- `--client-log "<caminho>"`: força o caminho de um `Client.txt` específico.
- `--lang pt|en`: define o idioma (`pt` padrão).
- `--version`: imprime a versão e sai.
