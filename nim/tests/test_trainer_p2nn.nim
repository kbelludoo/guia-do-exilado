## Teste automatizado do treinador P2NN v2 em Nim puro (nim/tools/train_poe2_nnue.exe).
## Executa treino reduzido em diretorio temporario e valida carregamento + inferencia
## no runtime real (nim/src/poe2_ai_advisor.nim).

import std/[unittest, os, osproc, json, strutils]
import ../src/poe2_ai_advisor

suite "Pure-Nim P2NN v2 Trainer Integration":
  test "trains P2NN v2 binary (281096 B) and loads/infers cleanly in poe2_ai_advisor":
    let repoRoot = currentSourcePath().parentDir().parentDir().parentDir()
    let trainerExe = repoRoot / "nim" / "tools" / "train_poe2_nnue.exe"
    check fileExists(trainerExe)

    let tmpOut = getTempDir() / "test_p2nn_trainer_nim"
    if dirExists(tmpOut): removeDir(tmpOut)
    createDir(tmpOut)
    defer:
      if dirExists(tmpOut): removeDir(tmpOut)

    let cmd = quoteShell(trainerExe) &
              " --repo-root " & quoteShell(repoRoot) &
              " --out " & quoteShell(tmpOut)
    let (output, exitCode) = execCmdEx(cmd)
    if exitCode != 0:
      echo output
    check exitCode == 0
    check "ENGINE=nim-pure-cpu" in output
    check "NNUE_BYTES=281096" in output

    let nnuePath = tmpOut / "poe2_nnue.poe2nn"
    let kbPath = tmpOut / "poe2_kb.json"
    let statsPath = tmpOut / "nnue_stats.json"
    check fileExists(nnuePath)
    check getFileSize(nnuePath) == 281_096
    check fileExists(kbPath)
    check fileExists(statsPath)

    let st = parseJson(readFile(statsPath))
    check st["p2nn_version"].getInt() == 2
    check st["engine"].getStr() == "nim-pure-cpu"
    check st["nnue_bytes"].getInt() == 281_096

    let nnue = loadAdvisorNnue(nnuePath)
    check nnue.loaded
    check nnue.version == 2'u32
    check nnue.bytes == 281_096

    var feat: array[AdvFeatDim, float32]
    feat[0] = 0.78'f32  # ilvl 78
    feat[1] = 0.60'f32  # life 90
    feat[10] = 0.55'f32 # total ele res 82
    feat[12] = 0.86'f32 # 30% movement speed
    feat[21] = 1.0'f32  # slot boots
    feat[31] = 0.75'f32 # char lvl 75

    let sc = evalItemScore(nnue, feat)
    check sc.score >= 0.0 and sc.score <= 100.0
    check sc.verdict.len > 0

    let pr = evalItemPrice(nnue, feat)
    check pr.estExalted >= 0.0
    check pr.label.len > 0

    let ir = evalIntentAndEmb(nnue, "qual o cap de resistencia elemental")
    check ir.intent == 3 # resistencias_defesa
    check ir.conf > 0.0
