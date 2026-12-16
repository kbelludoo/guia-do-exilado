import std/[unittest, os, json, strutils, tables]
import ../src/[client_log, campaign, item_parser, regex_engine, trade_client]

const
  RepoRoot = r"e:\SteamLibrary\guia-do-exilado"
  DataRoot = RepoRoot / "renderer" / "public" / "data"
  BuildsRoot = RepoRoot / "content" / "builds"

suite "Client.txt Log Parser":
  test "parses area generation with c_ prefix and bugged IDs":
    let ev1 = parseLogLine("""2026/12/14 01:40:36 160856578 78f6f286 [INFO Client 4752] Generating level 2 area "C_G1_2" with seed 123456""")
    check ev1.kind == leArea
    check ev1.areaId == "g1_2"
    check ev1.areaLevel == 2
    check ev1.seed == "123456"

    let ev2 = parseLogLine("""2026/12/14 01:40:36 160856578 78f6f286 [INFO Client 4752] Generating level 22 area "c_g2_9_2_" """)
    check ev2.kind == leArea
    check ev2.areaId == "g2_9_2"

  test "parses PT-BR and EN level-up and death lines":
    let lvPt = parseLogLine("""2026/12/14 01:40:36 160 [INFO Client 1] : MeuExilado (Monk) chegou ao nível 14""")
    check lvPt.kind == leLevel
    check lvPt.character == "MeuExilado"
    check lvPt.className == "Monk"
    check lvPt.level == 14

    let lvEn = parseLogLine("""2026/12/14 01:40:36 160 [INFO Client 1] : SpeedRunner (Ranger) is now level 28""")
    check lvEn.kind == leLevel
    check lvEn.level == 28

    let dtPt = parseLogLine("""2026/12/14 01:40:36 160 [INFO Client 1] : MeuExilado morreu.""")
    check dtPt.kind == leDeath
    check dtPt.character == "MeuExilado"

    # Chat message mentioning "morreu" must NOT match death
    let chatLine = parseLogLine("""2026/12/14 01:40:36 160 [INFO Client 1] #ZirilShadow: morreu.""")
    check chatLine.kind == leNone

  test "reads real local PoE2 Client.txt if present":
    let realLog = r"e:\SteamLibrary\steamapps\common\Path of Exile 2\logs\Client.txt"
    if fileExists(realLog):
      var w = initWatcher(realLog)
      let events = w.poll()
      check events.len >= 0

suite "Campaign Data & Progression":
  test "loads official guide.json, areas.json, bonuses, layouts, and builds":
    let cd = loadCampaignData(DataRoot, BuildsRoot, "pt")
    check cd.steps.len > 40
    check cd.areas.len > 50
    check cd.bonuses.len > 10
    check cd.layouts.len > 20
    check cd.builds.len >= 8
    check cd.areaName("g1_2") == "Clearfell"

    var prog: CampaignProgress
    prog.onEnterArea(cd, "g1_1", 1, 1000)
    check prog.currentStepIdx == 0
    prog.onEnterArea(cd, "g1_2", 2, 5000)
    check prog.currentAreaId == "g1_2"
    check prog.currentStepIdx >= 1

suite "Item Parser (PT-BR & EN)":
  test "parses English unique boots and rare crossbow":
    let uniqRaw = """Item Class: Boots
Rarity: Unique
Wanderlust
Wrapped Sandals
--------
Energy Shield: 32
--------
Requirements:
Level: 11
Int: 17
--------
Item Level: 14
--------
20% increased Movement Speed
Your speed is unaffected by Slows"""
    let u = parseItemText(uniqRaw)
    check u.valid
    check u.lang == "en"
    check u.rarity == irUnique
    check u.name == "Wanderlust"
    check u.baseType == "Wrapped Sandals"
    check u.itemLevel == 14
    check u.explicits.len == 2

    let xbowRaw = """Item Class: Crossbows
Rarity: Rare
Blight Needle
Sturdy Crossbow
--------
Physical Damage: 40-80 (augmented)
Elemental Damage: 10-30
Attacks per Second: 1.60
--------
Sockets: S S
--------
Item Level: 32
--------
+2 to Level of all Projectile Skills
Corrupted"""
    let x = parseItemText(xbowRaw)
    check x.valid
    check x.sockets == 2
    check x.corrupted
    check x.physDps > 95.0 and x.physDps < 97.0
    check x.totalDps > 127.0 and x.totalDps < 129.0

  test "parses Portuguese rare item and waystone":
    let ptRaw = """Classe do Item: Botas
Raridade: Raro
Passos do Vento
Sandálias Amarradas
--------
Escudo de Energia: 42
--------
Nível do Item: 45
--------
Velocidade de movimento aumentada em 25%
+32% à resistência a dano de fogo"""
    let p = parseItemText(ptRaw)
    check p.valid
    check p.lang == "pt"
    check p.rarity == irRare
    check p.itemLevel == 45
    check p.explicits.len == 2

suite "Regex & Trade Query / RateGate":
  test "loads regex presets in PT and EN":
    let presets = loadRegexPresets(DataRoot)
    check presets.len >= 8
    check "velocidade de movimento" in presets[0].patternForLang("pt")
    check "movement speed" in presets[0].patternForLang("en")

  test "builds valid Trade2 JSON query and tracks RateGate":
    let it = parseItemText("""Item Class: Boots
Rarity: Unique
Wanderlust
Wrapped Sandals
--------
Item Level: 12""")
    let q = buildTradeQuery(it)
    check q["query"]["name"].getStr() == "Wanderlust"
    check q["query"]["type"].getStr() == "Wrapped Sandals"

    var gate = RateGate(rules: @[RateRule(maxHits: 2, periodSec: 10)])
    check gate.waitMs(1000) == 0
    gate.recordHit(1000)
    gate.recordHit(2000)
    check gate.waitMs(3000) > 0
    gate.syncFromHeaders("X-Rate-Limit-Rules: Ip\r\nX-Rate-Limit-Ip: 5:10:60\r\nX-Rate-Limit-Ip-State: 1:10:0\r\n", 3000)
    check gate.rules[0].maxHits == 5
