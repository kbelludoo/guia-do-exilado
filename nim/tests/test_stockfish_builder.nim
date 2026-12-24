## Teste automatizado do Stockfish PoE 2 Build Optimizer (nim/tools/stockfish_builder.exe).
## Executa --offline --iters 5 em pasta temporaria e valida os 5 campeoes gerados:
## XML valido, codigo .pob.txt round-trip (decodePobExportCode), arvore conectada,
## gggEgress == 0 e best_budget <= 50 Ex.

import std/[unittest, os, osproc, json]
import ../src/pob_build_xml

suite "Stockfish PoE 2 Build Optimizer":
  test "generates 5 valid PoB2 champions with round-trip export codes and connected trees":
    let repoRoot = currentSourcePath().parentDir().parentDir().parentDir()
    let exePath = repoRoot / "nim" / "tools" / "stockfish_builder.exe"
    check fileExists(exePath)

    let tmpOut = getTempDir() / "test_stockfish_builds_nim"
    if dirExists(tmpOut): removeDir(tmpOut)
    createDir(tmpOut)
    defer:
      if dirExists(tmpOut): removeDir(tmpOut)

    let cmd = quoteShell(exePath) &
              " --repo-root " & quoteShell(repoRoot) &
              " --out " & quoteShell(tmpOut) &
              " --offline --budget-ex 50 --iters 5"
    let (output, rc) = execCmdEx(cmd)
    if rc != 0:
      echo output
    check rc == 0

    let repPath = tmpOut / "champions_report.json"
    check fileExists(repPath)
    let rep = parseJson(readFile(repPath))
    check rep["gggEgress"].getInt(-1) == 0
    check rep["catalogCounts"]["nodes"].getInt(0) > 1000
    check rep["catalogCounts"]["activeSkills"].getInt(0) > 100
    check rep["catalogCounts"]["uniques"].getInt(0) > 100

    let champs = rep["champions"]
    check champs.len == 5
    for ch in champs:
      check ch["valid"].getBool(false)
      check ch["treeConnected"].getBool(false)
      check ch["effectiveDps"].getFloat(0.0) > 0.0
      check ch["totalEhp"].getFloat(0.0) > 0.0
      check ch["fireRes"].getFloat(0.0) >= 75.0
      check ch["coldRes"].getFloat(0.0) >= 75.0
      check ch["lightRes"].getFloat(0.0) >= 75.0
      check ch["exportCodeLen"].getInt(0) > 100
      if ch["key"].getStr("") == "best_budget":
        check ch["totalCostEx"].getFloat(999.0) <= 50.0

      let xml = readFile(ch["xmlPath"].getStr(""))
      let code = readFile(ch["codePath"].getStr(""))
      check isPobXml(xml)
      let decoded = decodePobExportCode(code)
      check isPobXml(decoded)
      let meta = parseBuildMetaFromXml(xml)
      check meta{"className"}.getStr("").len > 0
