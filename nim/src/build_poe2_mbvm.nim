## Standalone builder: compiles PoE 2 1.0 knowledge + PT-BR dictionary into data/poe2_knowledge.mbvm8k2.
import std/[os, strutils, monotimes, times]
import mbvm_poe2_store

proc main() =
  let repoRoot = getCurrentDir()
  let args = commandLineParams()
  let scratchReports = if args.len >= 1: args[0]
    else: r"C:\Users\k\.gemini\antigravity\brain\67cd13b9-ec10-484d-b40f-66368e6ada1b\scratch\reports"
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
