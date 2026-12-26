import std/[json, os, unittest]
import ../src/screen_scanner
import ../tools/video_scan

proc mkLine(text: string, x, y: int, w = 160, h = 24): OcrLineBox =
  OcrLineBox(text: text, x: x, y: y, w: w, h: h)

suite "video_scan classify":
  let repoRoot = currentSourcePath().parentDir().parentDir().parentDir()
  let questsPath = repoRoot / "renderer" / "public" / "data" / "quests.json"
  let quests = parseFile(questsPath)["quests"]

  test "detects bosses in top-center region (EN and PT-BR)":
    let r1 = classify(@[mkLine("Count Geonor", 560, 40)], 1280, 720, quests)
    check r1["area"].getStr() == "g1_15"
    check r1["boss"].getStr() == "Count Geonor"

    let r2 = classify(@[mkLine("Rei nas Névoas", 560, 40)], 1280, 720, quests)
    check r2["area"].getStr() == "g1_12"

    let r3 = classify(@[mkLine("Jamanra, the Abomination", 540, 50, 200, 24)], 1280, 720, quests)
    check r3["area"].getStr() == "g2_12"

  test "detects open inventory in top-right corner (EN and PT-BR)":
    let rEn = classify(@[mkLine("Inventory", 960, 50, 120, 24)], 1280, 720, quests)
    check rEn["inventory"].getBool()

    let rPt = classify(@[mkLine("Inventário", 960, 50, 120, 24)], 1280, 720, quests)
    check rPt["inventory"].getBool()

  test "detects real quest from quests.json in right-hand region":
    let rQ = classify(@[mkLine("Reaching Clearfell", 960, 220, 200, 24)], 1280, 720, quests)
    check rQ["quest"].getStr() == "Reaching Clearfell"

  test "detects currency coins without duplicates":
    let lines = @[
      mkLine("Exalted Orb", 400, 300),
      mkLine("Exalted Orb", 420, 340),
      mkLine("Divine Orb", 420, 380),
      mkLine("Orbe do Caos", 420, 420),
    ]
    let rC = classify(lines, 1280, 720, quests)
    check rC["coins"].len == 3
    check rC["coins"][0].getStr() == "Exalted Orb"
    check rC["coins"][1].getStr() == "Divine Orb"
    check rC["coins"][2].getStr() == "Orbe do Caos"

  test "ignores noise outside expected HUD regions":
    let lines = @[
      mkLine("Count Geonor", 40, 620),
      mkLine("Inventory", 100, 500),
      mkLine("Reaching Clearfell", 100, 220),
    ]
    let rN = classify(lines, 1280, 720, quests)
    check rN["boss"].getStr() == ""
    check rN["area"].getStr() == ""
    check rN["quest"].getStr() == ""
    check not rN["inventory"].getBool()
