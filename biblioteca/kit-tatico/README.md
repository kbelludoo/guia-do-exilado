# Kit Tático do Guia do Exilado

## Ferramenta

Corretor Cego do uno-com-escada-main, ciclo manual. Windows, Windows PowerShell 5.1, Nim 2.4.2 e Node 26.15.0. Não alterar os perfis do usuário nem encerrar a instância em uso.

## Pedido refinado

**Visão** — Integrar o Kit Tático, correções de `client_log`, overlay à esquerda e tooling de vídeo/benchmark com validação completa e documentação atualizada.
**Prioridades** — P0 preservar a instância em uso, zero `innerHTML`, zero edições em `renderer/` e aceitar somente evidência reproduzível. P1 concluir build, testes automatizados sem falhas e comparação controlada.
**Restrições** — 100% Nim 2.4+ (`--mm:orc`), zero dependências Nim externas, sem `std/re`/`std/nre`, zero Python e conformidade GGG ToS.
**Alvo** — Windows local, medir tempo, CPU, memória e tamanho de binário. Medir FPS somente com o mesmo cenário no PoE 2.
**Escopo e cena** — Kit integrado (9 abas PT-BR), overlay flutuante à esquerda (`Alt+E`), pausa em idle (`kitVisible()`), comparador A vs B, leitura de `Client.txt`, filtro por `areaId`, `video_scan.nim` e `video_preview.cjs`.
**Interfaces e controles** — `Alt+E`, aba `Comparar itens`, `Avaliar venda de B`, resumo de sessão clicável, `#bossFilter` por `areaId` e prévia local em `http://127.0.0.1:18765/`.
**Verificação** — Suítes Nim (`test_all`, `test_parity`, `test_screen_scanner`, `test_client_log`, `test_video_scan`), `test_kit_ui.cjs` com `kitAdvisor.exe` real, smoke test, CLI `video_scan.exe`, benchmark alternado `Client.txt` e crítico cego.
**Pronto quando** — Nenhum defeito crítico/grave, fluxos reais validados, documentação atualizada e commit/push limpo no `origin main`.
**Entregas** — Código integrado, testes, documentação (`nim/README.md` e este arquivo) e relatório com medições reais.
**Ambiente** — Fork local (`kbelludoo/guia-do-exilado`), baseline do leitor original em `f1324bb43b022a981abc9c79b5762391aeef6746`.
**Fixo → variável** — Fixar prioridades, corpus, critérios e método. Variar versão, máquina e amostras.

## Resultado integrado em 26/12/2026

A partir da raiz, em Windows PowerShell 5.1+ (também compatível com PowerShell 7):

~~~powershell
nim c -r --mm:orc --path:nim/src nim/tests/test_all.nim
nim c -r --mm:orc --path:nim/src nim/tests/test_parity.nim
nim c -r --mm:orc --path:nim/src nim/tests/test_screen_scanner.nim
nim c -r --mm:orc --path:nim/src nim/tests/test_client_log.nim
nim c -r --mm:orc --path:nim/src nim/tests/test_video_scan.nim
nim c --mm:orc --path:nim/src --out:"$env:TEMP\kitAdvisor.exe" nim/tests/kit_advisor.nim
node nim/tests/test_kit_ui.cjs "$env:TEMP\kitAdvisor.exe"
node nim/tools/bench_log.cjs --resources
nim c -d:release --opt:size --mm:orc --app:gui -o:nim/guia-do-exilado-nim-new.exe nim/src/main.nim
~~~

### Medições (execução limpa, sem contenção de compilação)

Média e P99 pelo posto mais próximo. Com `N = 10`, P99 coincide com o máximo.

| Série | N | Média | P99 e máximo | Desvio padrão amostral |
|---|---:|---:|---:|---:|
| Leitor original (`f1324bb`), wall ms | 10 | 352,42 | 365,82 | 13,86 |
| Leitor Nim (`client_log.nim`), wall ms | 10 | 371,01 | 405,54 | 17,70 |
| CPU do leitor original, ms | 10 | 353,12 | 437,50 | 44,92 |
| CPU do leitor Nim, ms | 10 | 339,06 | 375,00 | 16,55 |
| Pico observado original, MiB | 10 | 102,06 | 102,30 | 0,12 |
| Pico observado Nim, MiB | 10 | 16,93 | 17,18 | 0,09 |

- **Smoke test (`nim/guia-do-exilado-nim-new.exe --smoke-test`, exit `0`):** `GUIA_NIM_SMOKE_TEST=OK`, `version=0.9.4-nim.7`, `startup_load_ms=455.99`, `gdi_frame_ms=3.10`, `working_set_mb=24.31`.
- **Binário principal (`guia-do-exilado-nim-new.exe`):** `4.807.653` bytes, `SHA-256: F7F24FD10F5E851E37E2519D406C4AD9D80ED7FE9A4A8563D6AAA6BECAA03E5D`.
- **Binário standalone vídeo (`-d:videoKit`, compilado em `$env:TEMP\guia-video-check.exe`):** `4.579.270` bytes, `SHA-256: 214202424C5114DB916A8FB63B2496E420E50C500EE3672108E273B79C57A7D2`.
- **Correções de integração aplicadas nesta rodada:**
  - `nim/src/poe2_kit_ui.nim`: `renderBosses()` agora inclui `(b.areaId || '')` no filtro, corrigindo a integração com `video_preview.cjs` (`q.value = d.area`, ex.: `g1_15`).
  - `nim/tools/bench_log.cjs` e `nim/tools/log_resources.ps1`: compatibilidade com Windows PowerShell 5.1 (fallback `powershell.exe` e `$info.Arguments` em vez de `ArgumentList.Add`).
  - `nim/tools/video_preview.ps1`: flags explícitas `--mm:orc` e `--path:"$root\nim\src"`.
  - `.gitignore`: adicionado `nim/video_webview2_data/`; artefatos soltos (`nim/guia-video.exe` e `nim/video_webview2_data/`) removidos do disco.
- **Custo monetário:** não aplicável (execução 100% local).
- **Limites conhecidos:**
  - `nim/guia-do-exilado-nim.exe` estava em uso (PID `5660`) durante a build e foi preservado; a release validada ficou em `nim/guia-do-exilado-nim-new.exe`.
  - Sem PoE 2 ativo nesta sessão (sem medição de FPS in-game e sem teste visual E2E da janela nativa `-d:videoKit` sobre o YouTube).
  - `bench_log.cjs` valida contagens agregadas de 4 categorias em 200 mil linhas sintéticas, sem comparação campo a campo; primeira execução concorrente com compilação release apresentou picos de wall time no Nim (1526 ms / 1143 ms) e foi substituída pela coleta limpa acima.
- **Descartados:** `pwsh` obrigatório em `bench_log.cjs`, `$info.ArgumentList.Add` em `log_resources.ps1`, artefato solto `nim/guia-video.exe` e diretório `nim/video_webview2_data/`.

## Ensaio com YouTube

Execute `powershell -NoProfile -ExecutionPolicy Bypass -File nim/tools/video_preview.ps1` na raiz do projeto para iniciar a prévia em `http://127.0.0.1:18765/`. Use `Ctrl+C` para encerrar. O servidor fornece a página com player do YouTube, o Kit Tático à esquerda e o endpoint `/scan` ligado ao `video_scan.exe` (que reaproveita `screen_scanner.nim` com WinRT OCR e detecção de moedas via ícones `currency-*.png`).

No jogo real, a detecção de chefes/zonas/nível/mortes vem instantaneamente do `Client.txt` (`client_log.nim`), sem depender de OCR na barra de vida do chefe. O OCR de chefe em `video_scan.nim` é voltado especificamente para análise de vídeos do YouTube e capturas sem `Client.txt`.

O filtro por `areaId` (ex.: `g1_15`) está coberto por `nim/tests/test_kit_ui.cjs` e a classificação de regiões/chefes/inventário/missões/moedas está coberta por `nim/tests/test_video_scan.nim`. O CLI `video_scan.exe` também trata entrada inválida retornando JSON `{"lines":[],"coins":[],"error":"PNG inválido","bytes":12}` com código de saída `0`.

Para compilar a janela independente do Windows (sem atalhos globais ou monitoramento de `Client.txt`), use:

~~~powershell
nim c -d:release -d:videoKit --opt:size --mm:orc --app:gui -o:"$env:TEMP\guia-video.exe" nim/src/main.nim
~~~
