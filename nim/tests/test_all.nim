import std/[unittest, os, json, strutils, tables, random, nativesockets, net, uri]
import ../src/[client_log, campaign, item_parser, regex_engine, trade_client, price_estimate]
import ../src/[craft_engine, economy_stash, lootfilter, obs_server, tree_overlay, pob_bridge, svg_renderer, instill, live_search, follow_trade, character_import]
import ../src/[overlay_ui, ipc_handlers, trade_auth, config, webui_server, local_security, castles]

let
  RepoRoot = findRepoRoot()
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
    check lvPt.level == 14

    let lvEn = parseLogLine("""2026/12/14 01:40:36 160 [INFO Client 1] : SpeedRunner (Ranger) is now level 28""")
    check lvEn.kind == leLevel
    check lvEn.level == 28

    let dtPt = parseLogLine("""2026/12/14 01:40:36 160 [INFO Client 1] : MeuExilado morreu.""")
    check dtPt.kind == leDeath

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
    check x.totalDps > 127.0 and x.totalDps < 129.0

  test "parses Portuguese rare item":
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
    let it = parseItemText("Item Class: Boots\nRarity: Unique\nWanderlust\nWrapped Sandals\n--------\nItem Level: 12")
    let q = buildTradeQuery(it)
    check q["query"]["name"].getStr() == "Wanderlust"
    var gate = RateGate(rules: @[RateRule(maxHits: 2, periodSec: 10)])
    gate.recordHit(1000)
    gate.recordHit(2000)
    check gate.waitMs(3000) > 0

suite "Follow Item Trade Search":
  test "builds unique, rare, magic and normal queries with the right filters":
    let qUnique = buildFollowItemTradeQuery(%*{"name": "Headhunter", "base": "Heavy Belt", "rarity": "unique"})
    check qUnique["query"]["name"].getStr() == "Headhunter"
    check qUnique["query"]["type"].getStr() == "Heavy Belt"
    check qUnique["query"]["status"]["option"].getStr() == "securable"
    check qUnique["sort"]["price"].getStr() == "asc"

    let qRare = buildFollowItemTradeQuery(%*{"name": "Phoenix Dome", "base": "Goliath Greathelm", "rarity": "Rare"})
    check not qRare["query"].hasKey("name")
    check qRare["query"]["type"].getStr() == "Goliath Greathelm"
    check qRare["query"]["filters"]["type_filters"]["filters"]["rarity"]["option"].getStr() == "rare"

    let flask = "Seething Transcendent Life Flask of the Copious"
    let qMagic = buildFollowItemTradeQuery(%*{"name": flask, "base": flask, "rarity": "magic"})
    check qMagic["query"]["term"].getStr() == flask
    check not qMagic["query"].hasKey("type")

    let qNormal = buildFollowItemTradeQuery(%*{"name": "Topaz Ring", "base": "Topaz Ring", "rarity": "normal"})
    check qNormal["query"]["type"].getStr() == "Topaz Ring"
    check qNormal["query"]["filters"]["type_filters"]["filters"]["rarity"]["option"].getStr() == "normal"

  test "builds the official trade URL for the configured league and language":
    let item = %*{"name": "Headhunter", "base": "Heavy Belt", "rarity": "unique"}
    let urlPt = followItemTradeUrl(item, "Dawn of the Hunt", "pt")
    check urlPt.startsWith("https://pathofexile2.com/br/trade/search/poe2/Dawn%20of%20the%20Hunt?q=")
    check "Headhunter" in urlPt
    let urlEn = followItemTradeUrl(item, "Standard", "en")
    check urlEn.startsWith("https://pathofexile2.com/trade/search/poe2/Standard?q=")
    let urlDefault = followItemTradeUrl(item, "", "en")
    check "/trade/search/poe2/Standard?q=" in urlDefault

  test "serves /api/follow/item-trade through the IPC router":
    let prevCache = gLeaguesCacheJson
    let prevMs = gLeaguesCacheMs
    gLeaguesCacheJson = %*{"list": [{"id": "Dawn of the Hunt", "text": "Dawn of the Hunt"}], "suggested": "Dawn of the Hunt"}
    gLeaguesCacheMs = 4_000_000_000_000'i64
    defer:
      gLeaguesCacheJson = prevCache
      gLeaguesCacheMs = prevMs
    var st = OverlayState()
    st.cfg.lang = "pt"
    st.cfg.league = "Dawn of the Hunt"
    let item = %*{"name": "Headhunter", "base": "Heavy Belt", "rarity": "unique"}
    let res = handleIpcRequest("POST", "/api/follow/item-trade", $(%*{"item": item}), st, nil)
    check res.handled
    check res.status == "200 OK"
    let rj = parseJson(res.body)
    check rj["ok"].getBool()
    check rj["data"]["url"].getStr() == followItemTradeUrl(item, "Dawn of the Hunt", "en")
    check "https://pathofexile2.com/trade/search/poe2/" in rj["data"]["url"].getStr()
    check "/br/trade/" notin rj["data"]["url"].getStr()
    let emptyRes = handleIpcRequest("POST", "/api/follow/item-trade", $(%*{"item": {"name": " ", "base": ""}}), st, nil)
    check parseJson(emptyRes.body)["ok"].getBool() == false

suite "Craft 1.0 Simulator":
  test "loads Boots_dex pool and executes Transmute -> Regal -> Exalt -> Fracture -> Scour -> Alchemy":
    let cats = listCraftCategories(DataRoot, "pt")
    check cats.len >= 30
    let pool = loadCraftPool(DataRoot, "Boots_dex", "pt")
    check pool.mods.len > 50
    check pool.desecrated.len > 5
    var rng = initRand(42)
    var st = initCraftItem(pool, 82)
    check st.rarity == irNormal
    check st.applyTransmute(pool, rng)
    check st.rarity == irMagic
    check st.mods.len in [1, 2]
    check st.applyRegal(pool, rng)
    check st.rarity == irRare
    check st.applyExalt(pool, rng)
    check st.toggleFractureMod(0)
    check st.applyScour()
    check st.mods.len == 1
    check st.mods[0].fractured
    check st.applyAlchemy(pool, rng)
    check st.rarity == irRare
    check st.mods.len == 4
    check st.applyDesecrate(pool, rng)
    check st.mods[^1].desecrated
    check st.mods[^1].def.gen == 2 # Armour desecrated is suffix-only in 1.0

suite "Loot Filter, Economy, Tree, PoB Comparator & OBS Server":
  test "parses filter header and injects block safely with backup":
    let tmpDir = getTempDir() / "guia_nim_filter_test"
    createDir(tmpDir)
    defer: removeDir(tmpDir)
    let fp = tmpDir / "Test.filter"
    writeFile(fp, "#name: NeverSink\n# TYPE: 2-SEMI-STRICT\n# STYLE: DEFAULT\nShow\n    BaseType == \"Gold\"\n")
    let hdr = parseFilterHeader(readFile(fp))
    check hdr.name == "NeverSink"
    check hdr.strictness == "2-SEMI-STRICT"
    check injectCustomBlock(fp, buildCampaignHighlightRules())
    check fileExists(fp & ".bak")
    check "GUIA DO EXILADO BEGIN" in readFile(fp)

  test "evaluates item upgrade delta in PoB comparator":
    let eq = parseItemText("Item Class: Boots\nRarity: Rare\nOld Boots\nWrapped Sandals\n--------\nItem Level: 12\n--------\n10% increased Movement Speed")
    let cand = parseItemText("Item Class: Boots\nRarity: Rare\nFast Boots\nWrapped Sandals\n--------\nItem Level: 35\n--------\n25% increased Movement Speed\n+50 to maximum Life\n+30% to Fire Resistance")
    let v = compareItems(eq, cand)
    check v.scoreDelta > 50.0
    check "UPGRADE" in v.verdict

  test "projects passive tree nodes and economy lookup":
    let tp = defaultTreePlan()
    check tp.nodes.len >= 6
    let p = projectPoint(tp.cam, 100.0, -50.0, 250, 250)
    check p.x == 350 and p.y == 200
    var eco = EconomyState(divineInExalted: 120.0, priceByName: {"divine orb": 120.0}.toTable)
    check eco.lookupExalted("Divine Orb") == 120.0

  test "serves /state.json over local OBS HTTP server":
    var srv = startObsServer(0)
    check srv.running
    defer: srv.stopObsServer()
    let cd = loadCampaignData(DataRoot, BuildsRoot, "pt")
    var prog: CampaignProgress
    prog.onEnterArea(cd, "g1_2", 2, 1000)
    let stateJson = buildStateJson(prog, cd, "01:23")

    let cli = newSocket()
    cli.connect("127.0.0.1", Port(srv.port))
    cli.send("GET /state.json?key=" & srv.key & " HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port & "\r\n\r\n")
    for _ in 0 .. 4:
      srv.pollObsServer(stateJson)
      sleep(5)
    let resp = cli.recv(4096, timeout = 1500)
    cli.close()
    check "200 OK" in resp
    check "Clearfell" in resp
    check "Access-Control-Allow-Origin" notin resp

suite "1:1 Parity Modules (SVG, Instill, Live Search, PoB XML, Upgrader)":
  test "parses real PoE 2 layout SVG (g1_2/1.svg)":
    let svg = loadLayoutSvg(RepoRoot, "g1_2", "1")
    check svg.viewW == 600.0
    check svg.shapes.len >= 5

  test "loads official anoints.json and filters recipes":
    let cat = loadInstillCatalog(DataRoot, "pt")
    check cat.oils.len >= 10
    check cat.recipes.len > 100
    let filtered = cat.filterRecipes("gelo")
    check filtered.len >= 1

  test "parses Live Search links for pathofexile2.com and old pathofexile.com/trade2":
    let br = parseTradeLiveLink("https://br.pathofexile.com/trade2/search/poe2/Standard/abc12345/live")
    check br.valid
    check br.host == "pathofexile2.com"
    check br.league == "Standard"
    check br.searchId == "abc12345"

    let en = parseTradeLiveLink("https://www.pathofexile.com/trade2/search/poe2/Hardcore/xyz98765")
    check en.valid
    check en.host == "pathofexile2.com"

    let newPt = parseTradeLiveLink("https://pathofexile2.com/br/trade/search/poe2/Dawn%20of%20the%20Hunt/abc12345/live")
    check newPt.valid
    check newPt.host == "pathofexile2.com"
    check newPt.league == "Dawn of the Hunt"
    check newPt.searchId == "abc12345"

    let newEn = parseTradeLiveLink("https://pathofexile2.com/trade/search/poe2/Standard/abd1234")
    check newEn.valid
    check newEn.league == "Standard"
    check newEn.searchId == "abd1234"

  test "imports PoB2 XML tree and builds JSON-RPC & Upgrade query":
    let xml = """<PathOfBuilding2><Build className="Monk" ascendClassName="Invoker"/><Tree><Spec nodes="101,102,103,104,105,106"/></Tree></PathOfBuilding2>"""
    let tp = importPobXml(xml)
    check tp.nodes.len == 6
    check "Monk" in tp.title

    let rpc = buildRpcLoadBuild(1, "build.xml")
    check "load_build" in rpc

    let eq = parseItemText("Item Class: Boots\nRarity: Rare\nWind\nWrapped Sandals\n--------\nItem Level: 40\n--------\n20% increased Movement Speed")
    let uq = buildUpgradeQuery(eq)
    check uq["query"]["type"].getStr() == "Wrapped Sandals"
    check uq["query"]["filters"]["misc_filters"]["filters"]["ilvl"]["min"].getInt() == 30

  test "imports PoE2 .build JSON format (Maxroll/in-game) and validates real .build file":
    let sampleBuild = """{
      "name": "Test Crossbow",
      "author": "exile",
      "link": "https://maxroll.gg/poe2/planner/test",
      "ascendancy": "Huntress2",
      "passives": [
        {"id": "projectiles15", "level_interval": [1, 19], "additional_text": "<b>{<m>{Allocation Step #1}}\n<s>{Next node: Projectile Damage}"},
        {"id": "ranger_huntress_notable2", "level_interval": [20, 45], "additional_text": ""}
      ],
      "skills": [{"id": "Metadata/Items/Gems/SkillGemWhirlingSlash", "level_interval": [1, 10]}],
      "inventory_slots": [{"inventory_id": "Belt1", "level_interval": [1, 100], "additional_text": "Fine Belt\n1. Life"}]
    }"""
    let tp = importPoe2BuildJson(sampleBuild, 10)
    check tp.sourceKind == ".build"
    check tp.ascendancy == "Huntress2"
    check tp.nodes.len == 2
    check tp.nodes[0].name == "Projectile Damage"
    check tp.nodes[0].status == tkTake
    check tp.nodes[1].status == tkKeep
    check tp.skills.len == 1
    check tp.skills[0].name == "Whirling Slash"
    check tp.slots.len == 1
    check tp.slots[0].inventoryId == "Belt1"

    let realBuildPath = "d:\\Minion Army Spirit Walker Leveling and E - Campaign Crossbow.build"
    if fileExists(realBuildPath):
      let realTp = loadPoe2BuildFile(realBuildPath, 10)
      check realTp.ascendancy == "Huntress2"
      check realTp.nodes.len == 41
      check realTp.skills.len == 17
      check realTp.slots.len == 13

  test "loads stash-tabs.json with interpolated coordinates and parses Maxroll/Mobalytics/Live":
    var eco: EconomyState
    eco.loadStashTabs(DataRoot)
    check eco.stashTabs.len >= 3
    check eco.stashTabs[0].id == "currency1"
    check eco.stashTabs[0].slots.len >= 25
    # Verify null-X interpolation: 49 -> 139 -> 229 -> 319
    check abs(eco.stashTabs[0].slots[0].x - 49.0) < 0.5
    check abs(eco.stashTabs[0].slots[1].x - 139.0) < 1.0
    check abs(eco.stashTabs[0].slots[2].x - 229.0) < 1.0

    let maxrollSample = """{
      "name": "Spiral Crossbow",
      "profiles": [{
        "name": "Campaign",
        "ascendancy": "Huntress2",
        "passives": {"variants": [{"history": [101, 102, {"add": [103, 104], "remove": [102]}]}]}
      }]
    }"""
    let mp = parseMaxrollPlannerJson(maxrollSample)
    check mp.sourceKind == "Maxroll"
    check mp.ascendancy == "Huntress2"
    check mp.nodes.len == 3

    let mobIds = parseMobalyticsNodeSlugs("""{"selectedSlugs":["node-10","node-205","node-10","node-330"]}""")
    check mobIds == @[10, 205, 330]

    var le = LiveSearchEntry(info: parseTradeLiveLink("https://pathofexile2.com/br/trade/search/poe2/Standard/abc12345/live"))
    let newIds = le.parseLiveMessage("""{"new":["abcdef0123456789","fedcba9876543210"]}""")
    check newIds.len == 2
    check le.hitsReceived == 2

suite "Character Reading, Import Parity & Smart Follow Trade":
  test "LogWatcher backscans beyond 3 MB to recover level before area":
    let tmpLog = getTempDir() / "gde_backscan_test.txt"
    defer:
      try: removeFile(tmpLog) except CatchableError: discard
    var pad = newStringOfCap(3_400_000)
    pad.add("2026/12/20 10:00:00 100 1 [INFO Client 1] : HeroTest (Andarilha Espiritual) chegou ao nível 56\n")
    let noise = "2026/12/20 10:00:01 101 1 [DEBUG Client 1] filler log line padding 0123456789abcdef\n"
    while pad.len < 3_300_000:
      pad.add(noise)
    pad.add("2026/12/20 15:33:33 200 1 [DEBUG Client 1] Generating level 60 area \"G5_town\" with seed 1\n")
    writeFile(tmpLog, pad)

    var w = initWatcher(tmpLog)
    let evs = w.poll()
    check evs.len >= 2
    check evs[0].kind == leLevel
    check evs[0].character == "HeroTest"
    check evs[0].level == 56
    check evs[1].kind == leArea
    check evs[1].areaId == "g5_town"

  test "character_import accepts PoB2 code, allowlisted pastes, rejects others, writes atomically":
    let fixtureDir = getCurrentDir() / "scripts" / "fixtures" / "follow"
    let codePath = fixtureDir / "pob-zahduk.txt"
    let xmlPath = fixtureDir / "pob-zahduk.xml"
    if fileExists(codePath) and fileExists(xmlPath):
      let code = readFile(codePath).strip()
      let xml = readFile(xmlPath)
      let tmpDir = getTempDir() / "gde_char_import_test"
      defer:
        try: removeDir(tmpDir) except CatchableError: discard

      let fromCode = importCharacterToDisk(code, tmpDir)
      check fromCode["ok"].getBool()
      check fromCode["meta"]["level"].getInt() == 100
      check fromCode["meta"]["className"].getStr() == "Sorceress"
      check fromCode["meta"]["ascendancy"].getStr() == "Stormweaver"
      check fileExists(tmpDir / "character.xml")

      var lastHost = ""
      var lastPath = ""
      let mockOk: CharacterFetcher = proc(host, path: string): tuple[ok: bool, status: int, body: string] =
        lastHost = host
        lastPath = path
        (true, 200, code)

      let cases = [
        ("https://pobb.in/AbCdEf12", "pobb.in", "/AbCdEf12/raw"),
        ("https://poe.ninja/poe2/pob/abc123", "poe.ninja", "/poe2/pob/raw/abc123"),
        ("https://maxroll.gg/poe2/api/pob/xyz789", "maxroll.gg", "/poe2/api/pob/xyz789"),
        ("https://poe2db.tw/pob/q1w2e3", "poe2db.tw", "/pob/q1w2e3/raw"),
        ("https://pastebin.com/Zx9Yw8", "pastebin.com", "/raw/Zx9Yw8"),
        ("https://rentry.co/mybuild", "rentry.co", "/mybuild/raw"),
      ]
      for (inp, expHost, expPath) in cases:
        let res = importCharacterToDisk(inp, tmpDir, mockOk)
        check res["ok"].getBool()
        check lastHost == expHost
        check lastPath == expPath

      # Refused inputs
      for bad in [
        xml,
        "https://maxroll.gg/poe2/planner/abc123",
        "https://maxroll.gg/poe2/build-guides/stormweaver",
        "https://mobalytics.gg/poe-2/builds/some-build",
        "https://www.poe-vault.com/poe2/sorceress/stormweaver/guide",
        "https://poe.ninja/poe2/profile/Acc-1234/Standard/character/Name",
        "https://example.com/build",
        "olá mundo",
      ]:
        check importCharacterToDisk(bad, tmpDir, mockOk)["code"].getStr() == "not-pob"

      check importCharacterToDisk("   ", tmpDir, mockOk)["code"].getStr() == "empty"
      check importCharacterToDisk('A'.repeat(80), tmpDir, mockOk)["code"].getStr() == "invalid"

      let mockFail: CharacterFetcher = proc(host, path: string): tuple[ok: bool, status: int, body: string] =
        (false, 0, "")
      check importCharacterToDisk("https://pobb.in/AbCdEf12", tmpDir, mockFail)["code"].getStr() == "fetch"
      # Previous valid character.xml remains intact
      check readFile(tmpDir / "character.xml").startsWith("<?xml")

  test "follow_trade smart query maps Budget rare helmet to category + mods + maxLevel":
    # 1-arg compatibility preserved
    let legacyQ = buildFollowItemTradeQuery(%*{"name": "Headhunter", "base": "Heavy Belt", "rarity": "unique"})
    check legacyQ["query"]["name"].getStr() == "Headhunter"
    check legacyQ["sort"]["price"].getStr() == "asc"

    let item = %*{
      "slot": "helmet",
      "name": "Budget",
      "base": "",
      "rarity": "rare",
      "mods": [
        "50% increased Energy Shield",
        "+70 to maximum Life",
        "+2 to Level of all Minion Skills",
        "+15% to Chaos Resistance"
      ]
    }
    var statIdx = initTable[string, string]()
    statIdx["#% increased energy shield"] = "explicit.stat_4015621042"
    statIdx["# to maximum life"] = "explicit.stat_3299347043"
    statIdx["# to level of all minion skills"] = "explicit.stat_2162097452"
    statIdx["#% to chaos resistance"] = "explicit.stat_2923486259"

    let smartQ = buildFollowItemTradeQuery(item, statIdx, maxLevel = 56)
    check not smartQ["query"].hasKey("term")
    check smartQ["query"]["filters"]["type_filters"]["filters"]["category"]["option"].getStr() == "armour.helmet"
    check smartQ["query"]["filters"]["type_filters"]["filters"]["rarity"]["option"].getStr() == "rare"
    check smartQ["query"]["filters"]["req_filters"]["filters"]["lvl"]["max"].getInt() == 56
    check smartQ["query"]["stats"][0]["type"].getStr() == "count"
    check smartQ["query"]["stats"][0]["value"]["min"].getInt() == 3
    check smartQ["query"]["stats"][0]["filters"].len == 4
    check smartQ["sort"]["price"].getStr() == "asc"

    let offQ = buildFollowItemTradeQuery(%*{"slot": "offhand", "name": "Early", "base": "", "rarity": "rare", "mods": ["+20% to Block chance"]}, statIdx, 30)
    check offQ["query"]["filters"]["type_filters"]["filters"]["category"]["option"].getStr() == "armour.shield"

    let url = followItemTradeUrl(item, "Standard", "pt", maxLevel = 56)
    check url.startsWith("https://pathofexile2.com/br/trade/search/poe2/Standard?q=")
    let qEnc = url.split("?q=")[1]
    let qDecoded = decodeUrl(qEnc)
    let qNode = parseJson(qDecoded)
    check not qNode["query"].hasKey("term")
    check qNode["query"]["filters"]["type_filters"]["filters"]["category"]["option"].getStr() == "armour.helmet"
    check qNode["query"]["filters"]["req_filters"]["filters"]["lvl"]["max"].getInt() == 56

  test "maps offhand minion/presence/allies mods to weapon.sceptre":
    check slotToTradeCategory("offhand", @["Allies in your Presence deal 55% increased Damage"]) == "weapon.sceptre"
    check slotToTradeCategory("offhand", @["+2 to Level of all Minion Skills"]) == "weapon.sceptre"
    check slotToTradeCategory("offhand", @["+30 to Spirit"]) == "weapon.sceptre"

  test "/api/events?since=N only returns events with id > N":
    var st = OverlayState()
    let prevSeq = gEventSeq
    pushEvent("test:ev1", """{"a":1}""")
    let midSeq = gEventSeq
    pushEvent("test:ev2", """{"a":2}""")
    let res = handleIpcRequest("GET", "/api/events?since=" & $midSeq, "", st, nil)
    check res.handled
    let ej = parseJson(res.body)
    check ej["seq"].getBiggestInt() == gEventSeq
    check ej["events"].len == 1
    check ej["events"][0]["ch"].getStr() == "test:ev2"
    check ej["events"][0]["id"].getBiggestInt() > midSeq
    check prevSeq < midSeq

  test "/api/price/data and /api/price/stats-pt wrap local cache in {ok:true,data:...}":
    var st = OverlayState()
    let enFp = appDataDir() / "price-data" / "trade-data-en.json"
    if fileExists(enFp):
      let res = handleIpcRequest("GET", "/api/price/data", "", st, nil)
      check res.handled
      let ej = parseJson(res.body)
      check ej["ok"].getBool()
      check ej["data"].kind == JObject
      check ej["data"].hasKey("stats")
    let ptFp = appDataDir() / "price-data" / "trade-data-pt.json"
    if fileExists(ptFp):
      let res = handleIpcRequest("GET", "/api/price/stats-pt", "", st, nil)
      check res.handled
      let ej = parseJson(res.body)
      check ej["ok"].getBool()
      check ej["data"].kind == JObject
      check ej["data"].hasKey("stats")

  test "activeTradeCookie gates on gAuthLoggedIn and markTradeAuthExpired clears state":
    let prevLogged = gAuthLoggedIn
    let prevCookie = gAuthCookieHeader
    let prevAcc = gAuthAccount
    defer:
      gAuthLoggedIn = prevLogged
      gAuthCookieHeader = prevCookie
      gAuthAccount = prevAcc
    gAuthCookieHeader = "POESESSID=fake1234567890"
    gAuthLoggedIn = false
    check activeTradeCookie("") == ""
    check activeTradeCookie("POESESSID=fb") == "POESESSID=fb"
    gAuthLoggedIn = true
    check activeTradeCookie("") == "POESESSID=fake1234567890"
    markTradeAuthExpired()
    check not gAuthLoggedIn
    check gAuthCookieHeader == ""
    check gAuthAccount == ""
    check activeTradeCookie("") == ""

suite "Local Server Security (WebUI + OBS)":
  proc rawHttp(port: int, req: string, poll: proc()): string =
    let cli = newSocket()
    cli.connect("127.0.0.1", Port(port))
    cli.send(req)
    for _ in 0 .. 6:
      poll()
      sleep(5)
    try:
      result = cli.recv(8192, timeout = 1500)
    except CatchableError:
      result = ""
    cli.close()

  test "token, host and origin primitives":
    let t1 = newSessionToken()
    let t2 = newSessionToken()
    check t1.len == 48 and t1 != t2
    check constantTimeEq(t1, t1)
    check not constantTimeEq(t1, t2)
    check not constantTimeEq("", "")
    check hostAllowed("127.0.0.1:43120", 43120)
    check hostAllowed("localhost", 43120)
    check not hostAllowed("evil.example.com", 43120)
    check not hostAllowed("127.0.0.1:9999", 43120)
    check not hostAllowed("", 43120)
    check originAllowed("", 43120)
    check originAllowed("http://127.0.0.1:43120", 43120)
    check not originAllowed("https://evil.example.com", 43120)
    check queryParam("/?mirror=1&key=abc", "key") == "abc"
    check queryParam("/state.json", "key") == ""

  test "OBS rejects missing/wrong key and foreign Origin/Host, accepts key":
    var srv = startObsServer(0)
    check srv.running and srv.key.len == 48
    defer: srv.stopObsServer()
    let stateJson = buildStateJson(CampaignProgress(), CampaignData(), "00:01")
    let poll = proc() = srv.pollObsServer(stateJson)
    let noKey = rawHttp(srv.port,
      "GET /state.json HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port & "\r\n\r\n", poll)
    check "401" in noKey
    let wrongKey = rawHttp(srv.port,
      "GET /state.json?key=deadbeef HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port & "\r\n\r\n", poll)
    check "401" in wrongKey
    let badOrigin = rawHttp(srv.port,
      "GET /state.json?key=" & srv.key & " HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port &
      "\r\nOrigin: https://evil.example.com\r\n\r\n", poll)
    check "403" in badOrigin
    let badHost = rawHttp(srv.port,
      "GET /state.json?key=" & srv.key & " HTTP/1.1\r\nHost: evil.example.com\r\n\r\n", poll)
    check "403" in badHost
    let ok = rawHttp(srv.port,
      "GET /state.json?key=" & srv.key & " HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port &
      "\r\nOrigin: http://127.0.0.1:" & $srv.port & "\r\n\r\n", poll)
    check "200 OK" in ok
    check "Access-Control-Allow-Origin" notin ok

  test "WebUI /api requires token header; page requires ?t=":
    var srv = startWebUiServer(0)
    check srv.running and srv.sessionToken.len == 48
    defer: srv.stopWebUiServer()
    var st = OverlayState()
    let poll = proc() = srv.pollWebUiServer(st, nil)
    let noToken = rawHttp(srv.port,
      "GET /api/state HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port & "\r\n\r\n", poll)
    check "401" in noToken
    let badOrigin = rawHttp(srv.port,
      "POST /api/action HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port &
      "\r\nOrigin: https://evil.example.com\r\nX-Guia-Token: " & srv.sessionToken &
      "\r\nContent-Length: 2\r\n\r\n{}", poll)
    check "403" in badOrigin
    let badHost = rawHttp(srv.port,
      "GET /api/state HTTP/1.1\r\nHost: evil.example.com\r\nX-Guia-Token: " &
      srv.sessionToken & "\r\n\r\n", poll)
    check "403" in badHost
    let ok = rawHttp(srv.port,
      "GET /api/state HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port &
      "\r\nOrigin: http://127.0.0.1:" & $srv.port &
      "\r\nX-Guia-Token: " & srv.sessionToken & "\r\n\r\n", poll)
    check "200 OK" in ok
    check "Access-Control-Allow-Origin" notin ok
    let pageNoToken = rawHttp(srv.port,
      "GET / HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port & "\r\n\r\n", poll)
    check "401" in pageNoToken
    let pageOk = rawHttp(srv.port,
      "GET /?t=" & srv.sessionToken & " HTTP/1.1\r\nHost: 127.0.0.1:" & $srv.port & "\r\n\r\n", poll)
    check "200 OK" in pageOk
    check "__GUIA_TOKEN__" in pageOk

suite "Castles (faction war backend)":
  # Fixture derived from the real public reply shape (verified 21/12/2026):
  # {data: [{index, block_x, block_y, captured, faction, account,
  # relative_strength, commanders, adjacent_castle_indices, flags}], meta}.
  const Fixture = """{"data":[
    {"index":0,"block_x":1,"block_y":2,"captured":"2026-12-21T20:00:00Z","faction":"Ezomyte","account":"MeuExilado#1234","relative_strength":0.5,"commanders":120,"adjacent_castle_indices":[1,2,79,0],"flags":{}},
    {"index":1,"block_x":3,"block_y":2,"captured":"2026-12-21T19:00:00Z","faction":"Maraketh","account":"Rival#5678","relative_strength":0.25,"commanders":40,"adjacent_castle_indices":[0],"flags":{"UnderAttack":true,"BloodMoon":false}},
    {"index":2,"block_x":2,"block_y":4,"captured":"2026-12-21T18:00:00Z","faction":"Karui","account":"","relative_strength":1,"commanders":0,"adjacent_castle_indices":[0,1],"flags":[]},
    {"index":3,"block_x":0,"block_y":0,"captured":"not-a-date","faction":"Ezomyte","account":"Bad#0001","relative_strength":0.1,"commanders":1,"adjacent_castle_indices":[],"flags":{}},
    {"index":4,"block_x":0,"block_y":0,"captured":"2026-12-21T18:00:00Z","faction":"Unknown","account":"Bad#0002","relative_strength":0.1,"commanders":1,"adjacent_castle_indices":[],"flags":{}}
  ],"meta":{"last_update":"2026-12-21T21:32:37Z"}}"""

  test "parses the public reply, drops bad rows and unknown neighbours":
    let (ok, castles, updatedAt) = parseCastlesReply(Fixture)
    check ok
    check castles.len == 3
    check updatedAt == "2026-12-21T21:32:37Z"
    check castles[0].index == 0
    check castles[0].adjacent == @[1, 2]  # 79 absent from reply, self dropped
    check castles[0].flags.len == 0
    check not castles[0].underAttack
    check castles[1].flags == @["UnderAttack"]  # falsy BloodMoon left out
    check castles[1].underAttack
    check not castles[1].bloodMoon
    check castles[2].strength == 1.0

  test "counts factions and builds the card summary":
    let (ok, castles, _) = parseCastlesReply(Fixture)
    check ok
    let counts = countFactions(castles)
    check counts["Ezomyte"] == 1
    check counts["Maraketh"] == 1
    check counts["Karui"] == 1
    check isMine("meuexilado#1234", "MeuExilado#1234")
    check not isMine("Rival#5678", "MeuExilado#1234")

  test "diff emits captured/lost/attacked once per change":
    let (_, prev, _) = parseCastlesReply(Fixture)
    var next = prev
    next[0].faction = "Karui"
    next[0].account = "Outro#9999"
    next[1].underAttack = false
    next[2].underAttack = true
    let events = diffCastles(prev, next, "MeuExilado#1234", 1000)
    check events.len == 2
    check events[0].kind == "lost"
    check events[0].mine
    check events[0].previousFaction == "Ezomyte"
    check events[1].kind == "attacked"
    check events[1].index == 2
    check diffCastles(@[], next, "MeuExilado#1234", 1000).len == 0

  test "league validation and URL path match the Electron contract":
    check cleanLeague("Conquerors of Wraeclast") == "Conquerors of Wraeclast"
    check cleanLeague("HC SSF Conquerors of Wraeclast").len > 0
    check cleanLeague("../etc").len == 0
    check cleanLeague("a/b").len == 0
    check cleanLeague("").len == 0
    check castlesUrlPath("Conquerors of Wraeclast") ==
      "/api/endgame-castles/Conquerors%20of%20Wraeclast"

  test "watcher state JSON keeps the CastlesState shape offline":
    var w = initCastlesWatcher()
    w.setLeague("Conquerors of Wraeclast")
    let st = w.stateJson("MeuExilado#1234", "pt")
    check st["status"].getStr() == "idle"
    check st["league"].getStr() == "Conquerors of Wraeclast"
    check st["castles"].len == 0
    check st["events"].len == 0
    check st["dayStart"].kind == JNull
    check st["account"].getStr() == "MeuExilado#1234"
    check st["known"].getBool() == false
    let card = w.cardJson("MeuExilado#1234")
    check card["counts"]["Ezomyte"].getInt() == 0
    check card["mine"].len == 0



suite "Price Estimate anti price-fixing (mediana/cluster)":
  proc exList(vals: varargs[int]): seq[ListingPrice] =
    for v in vals: result.add(ListingPrice(amount: float(v), currency: "exalted"))

  test "clean listings: median and p25-p75, nothing discarded":
    let est = estimatePrice(exList(48, 50, 52, 55, 58, 60, 65, 70),
                            initTable[string, float]())
    check est.ok
    check abs(est.medianEx - 56.5) < 0.001
    check abs(est.p25Ex - 51.5) < 0.001
    check abs(est.p75Ex - 61.25) < 0.001
    check est.used == 8
    check est.discarded == 0
    check not est.suspectCluster
    check not est.lowConfidence

  test "planted price fixers do not move the estimate and raise the alert":
    # 4 bait listings at 5-6 ex in front of the same clean market above.
    # Old behaviour reported "minimo 5"; plain median of the slice = 51.
    let est = estimatePrice(
      exList(5, 5, 6, 6, 48, 50, 52, 55, 58, 60, 65, 70),
      initTable[string, float]())
    check est.ok
    check abs(est.minEx - 5.0) < 0.001
    check abs(est.medianEx - 56.5) < 0.001
    check est.suspectLow == 4
    check est.discarded == 4
    check est.used == 8
    check est.suspectCluster
    let summary = estimateSummary(est, 132)
    check "mediana 56.5 ex" in summary
    check "price fixing" in summary

  test "single genuine bargain is excluded quietly, no cluster alert":
    let est = estimatePrice(exList(20, 48, 50, 52, 55, 58, 60),
                            initTable[string, float]())
    check est.suspectLow == 1
    check not est.suspectCluster
    check abs(est.medianEx - 53.5) < 0.001
    check est.used == 6

  test "mixed currencies normalize to exalted; unknown currency dropped":
    let rates = {"divine orb": 100.0, "chaos orb": 2.0}.toTable
    let est = estimatePrice(@[
      ListingPrice(amount: 1.0, currency: "divine"),   # 100 ex
      ListingPrice(amount: 55.0, currency: "exalted"),
      ListingPrice(amount: 30.0, currency: "chaos"),   # 60 ex
      ListingPrice(amount: 50.0, currency: "exalted"),
      ListingPrice(amount: 0.5, currency: "divine"),   # 50 ex
      ListingPrice(amount: 58.0, currency: "exalted"),
      ListingPrice(amount: 52.0, currency: "exalted"),
      ListingPrice(amount: 65.0, currency: "exalted"),
      ListingPrice(amount: 10.0, currency: "wisdom"),  # sem taxa: fora
    ], rates)
    check est.ok
    check abs(est.medianEx - 56.5) < 0.001
    check abs(est.medianDivine - 0.565) < 0.001
    check est.used == 8
    check est.discarded == 1

  test "few listings: median with low confidence, nobody accused":
    let est = estimatePrice(exList(10, 12, 100), initTable[string, float]())
    check est.ok
    check est.lowConfidence
    check abs(est.medianEx - 12.0) < 0.001
    check est.used == 3
    check not est.suspectCluster
    check "estimativa fraca" in estimateSummary(est, 3)

  test "empty or priceless listings: not ok":
    check not estimatePrice(@[], initTable[string, float]()).ok
    check not estimatePrice(exList(0, 0), initTable[string, float]()).ok
