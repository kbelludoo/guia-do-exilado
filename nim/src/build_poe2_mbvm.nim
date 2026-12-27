## Standalone builder: compiles PoE 2 1.0 knowledge + PT-BR dictionary into data/poe2_knowledge.mbvm8k2.
import std/[os, strutils, monotimes, times]
import mbvm_poe2_store

proc findRepoRoot(): string =
  ## Sobe a partir do cwd e do executavel ate achar as fontes versionadas.
  for start in [getCurrentDir(), getAppDir()]:
    var dir = start
    for _ in 0 .. 6:
      if fileExists(dir / "renderer" / "public" / "data" / "names-pt.json"):
        return dir
      let parent = parentDir(dir)
      if parent == dir: break
      dir = parent
  ""

proc main() =
  let repoRoot = findRepoRoot()
  if repoRoot.len == 0:
    echo "ERRO: fontes nao encontradas (renderer/public/data/names-pt.json). ",
         "Rode a partir da raiz do repo ou de uma subpasta dele."
    quit(1)
  let args = commandLineParams()
  # Scratch e opcional: sem ele o dado sai so das fontes do repo.
  let scratchReports = if args.len >= 1: args[0] else: ""
  let outPath = if args.len >= 2: args[1]
    else: repoRoot / "data" / "poe2_knowledge.mbvm8k2"

  let t0 = getMonoTime()
  let res = buildPoe2KnowledgeMbvm(repoRoot, scratchReports, outPath)
  let ms = float((getMonoTime() - t0).inNanoseconds) / 1_000_000.0
  if not res.ok:
    echo "ERRO: ", res.error
    quit(1)

  echo "MBVM-DB gerado com sucesso!"
  echo "  Arquivo: ", outPath
  echo "  Tamanho: ", res.bytes, " bytes"
  echo "  Simbolos: ", res.symbols
  echo "  Arestas CSR: ", res.edges
  echo "  Tempo: ", formatFloat(ms, ffDecimal, 2), " ms"

when isMainModule:
  main()
