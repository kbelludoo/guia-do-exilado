## Parity integration tests covering EventBus, Zoom, all 16 OverlayKinds,
## LootFilter editor, Follow stage updates, Files export, and IPC endpoints.

import std/[unittest, json, os, strutils, net, base64, times, atomics, tables]
import ../src/[win32, overlay_windows, lootfilter, ipc_handlers, overlay_ui, config, tree_overlay, obs_server, pob_lua_host, live_search, trade_auth, trade_client]
import ../src/[inflate_pure, lua_table, pob_build_xml, poe2_tactical, page_scraper, pob_evaluator, updater, client_log, screen_scan_ui, item_parser, webui_server]
import ../src/[economy_history, vouch_reminders, whiteboard, rewards_scan, screen_scanner, services_client]
import ../src/[patrimony, author_filters, build_lootfilter, poe2_ai_advisor, poe2_kit_ui]

suite "Proportional Zoom & Overlay Specs (16 secondary overlays)":
  test "overlayZoom matches main/src/windowing/zoom.cjs formula":
    check abs(overlayZoom(1080, 1.0) - 0.69696) < 0.0001
    check abs(overlayZoom(1440, 1.0) - ((1440.0 / 1080.0) * 0.69696)) < 0.0001
    check abs(overlayZoom(2160, 1.0) - ((2160.0 / 1080.0) * 0.69696)) < 0.0001
    check hudBaseSize("panel") == (440'i32, 360'i32)
    check hudBaseSize("bar") == (940'i32, 300'i32)

  test "all 21 OverlayKind hashes map cleanly (16 official + 2 PoE 2 Tactical + 1 ScreenScan + Whiteboard + Rewards)":
    var count = 0
    for k in OverlayKind:
      let sp = specFor(k)
      check sp.hash.len > 0
      check sp.defaultW > 0 and sp.defaultH > 0
      let pk = parseOverlayKind($k)
      check pk.ok and pk.kind == k
      inc count
    check count == 21
    check parseOverlayKind("lousa").ok and parseOverlayKind("lousa").kind == ovWhiteboard
    check parseOverlayKind("rscan").ok and parseOverlayKind("rscan").kind == ovRewards

suite "IPC EventBus":
  test "pushes and streams events monotonically":
    gEventLog.setLen(0)
    gEventSeq = 0
    pushEvent("test:a", """{"n":1}""")
    pushEvent("test:b", """{"n":2}""")
    let j0 = parseJson(eventsSinceJson(0))
    check j0["seq"].getInt() == 2
    check j0["events"].len == 2
    check j0["events"][0]["ch"].getStr() == "test:a"
    let j1 = parseJson(eventsSinceJson(1))
    check j1["events"].len == 1
    check j1["events"][0]["ch"].getStr() == "test:b"

suite "LootFilter Full Editor Parity":
  test "parses tagged blocks, applies edit/undo/resetLook/apply safely":
    let tmpDir = getTempDir() / "gde_lf_parity_test"
    createDir(tmpDir / "OnlineFilters")
    let sample = """
#name: TestFilter
#version: 1.0
# TYPE: 2-SEMI-STRICT
# STYLE: NORMAL

Show # $type->currency->high $tier->t1
    Class == "Stackable Currency"
    BaseType == "Divine Orb"
    SetFontSize 40
    SetTextColor 255 0 0 255
    PlayAlertSound 6 300
"""
    writeFile(tmpDir / "OnlineFilters" / "TestFilter.filter", sample)
    defer:
      try: removeDir(tmpDir) except CatchableError: discard

    discard lfSetGameDir(tmpDir)
    let st1 = lfSelect("TestFilter.filter")
    check st1["active"]["name"].getStr() == "TestFilter"

    let v0 = lfView()
    check v0["categories"].len == 1
    check v0["categories"][0]["id"].getStr() == "currency"
    check v0["categories"][0]["tiers"][0]["style"]["fontSize"].getInt() == 40

    let v1 = lfEdit(%*{"kind": "fontSize", "type": "currency->high", "tier": "t1", "value": 45})
    check v1["categories"][0]["tiers"][0]["style"]["fontSize"].getInt() == 45
    check v1["intents"].len == 1

    let ap = lfApply(false)
    check ap["written"].getBool() == true
    check fileExists(tmpDir / "GuiaDoExilado.filter")
    check "SetFontSize 45" in readFile(tmpDir / "GuiaDoExilado.filter")

    let v2 = lfUndo(0)
    check v2["intents"].len == 0
    check v2["categories"][0]["tiers"][0]["style"]["fontSize"].getInt() == 40

    discard lfEdit(%*{"kind": "visibility", "type": "currency->high", "tier": "t1", "value": "Hide"})
    let v3 = lfResetLook(%*{"type": "currency->high", "tier": "t1"})
    check v3["intents"].len == 0
    let sList = lfSounds()
    check sList["builtin"].len == 16

suite "IPC HTTP Dispatcher":
  test "handles files, channel, update, obs, pob, pob2, live, and price endpoints":
    var st = OverlayState(
      cfg: AppConfig(league: "Standard", lang: "en"),
      obsPort: 43120,
      treePlan: defaultTreePlan(),
    )
    let exp = handleIpcRequest("POST", "/api/files/save-export", """{"fileName":"parity_test.csv","content":"a,b\n1,2"}""", st, nil)
    check exp.handled and parseJson(exp.body)["ok"].getBool() == true
    let savedPath = parseJson(exp.body)["path"].getStr()
    check fileExists(savedPath)
    check readFile(savedPath).startsWith("\xEF\xBB\xBFa,b")
    try: removeFile(savedPath) except CatchableError: discard

    check parseJson(handleIpcRequest("GET", "/api/channel/get", "", st, nil).body).hasKey("active")
    check parseJson(handleIpcRequest("GET", "/api/update/get", "", st, nil).body).hasKey("version")
    check parseJson(handleIpcRequest("GET", "/api/obs/status", "", st, nil).body)["port"].getInt() == 43120
    check parseJson(handleIpcRequest("GET", "/api/pob/status", "", st, nil).body).hasKey("state")
    check parseJson(handleIpcRequest("GET", "/api/pob/list-presets", "", st, nil).body)["ok"].getBool()
    check parseJson(handleIpcRequest("GET", "/api/pob2/tree?version=0_5", "", st, nil).body)["ok"].getBool()
    check parseJson(handleIpcRequest("POST", "/api/pob-trader/detect-slot", """{"itemText":"Rarity: Rare\nBoots\nWrapped Sandals"}""", st, nil).body)["data"]["slotName"].getStr() == "Boots"
    check parseJson(handleIpcRequest("GET", "/api/live/state", "", st, nil).body).hasKey("searches")
    check parseJson(handleIpcRequest("GET", "/api/trade/auth-status", "", st, nil).body)["ok"].getBool()
    check parseJson(handleIpcRequest("GET", "/api/overlays/snapshot", "", st, nil).body)["ok"].getBool()
    check parseJson(handleIpcRequest("POST", "/api/price/ninja", "{}", st, nil).body)["ok"].getBool()
    check parseJson(handleIpcRequest("POST", "/api/price/whisper", """{"text":"bad"}""", st, nil).body)["ok"].getBool() == false

suite "Final 4 Limitations (DPAPI, OBS rrweb/SSE, PoB Lua Host, Live Token)":
  test "Win32 DPAPI encrypts and decrypts trade session round-trip":
    let secret = """{"cookie":"POESESSID=abc123def456; cf_clearance=xyz","account":"TestExile"}"""
    let enc = dpapiEncrypt(secret)
    check enc.len > secret.len
    check enc != secret
    let dec = dpapiDecrypt(enc)
    check dec == secret

  test "OBS server serves rrweb assets and broadcasts SSE app events":
    let repoRoot = parentDir(parentDir(parentDir(currentSourcePath())))
    var srv = startObsServer(0, repoRoot)
    srv.webOrigin = "http://127.0.0.1:54321/"
    check srv.running and srv.port > 0
    defer: srv.stopObsServer()

    # Check GET /?mirror=1&key=<session> serves ObsMirrorHtmlPage (rrweb replayer)
    let cMirror = newSocket()
    cMirror.connect("127.0.0.1", Port(srv.port))
    cMirror.send("GET /?mirror=1&key=" & srv.key & " HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
    for _ in 0 ..< 5:
      srv.pollObsServer("{}")
      sleep(10)
    var mirrorBuf = ""
    for _ in 0 ..< 12:
      try: mirrorBuf.add(cMirror.recvLine(timeout = 200) & "\n")
      except CatchableError: break
    cMirror.close()
    check "OBS Mirror" in mirrorBuf

    # Check /obs-api/rrweb.js
    let cJs = newSocket()
    cJs.connect("127.0.0.1", Port(srv.port))
    cJs.send("GET /obs-api/rrweb.js?key=" & srv.key & " HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
    for _ in 0 ..< 5:
      srv.pollObsServer("{}")
      sleep(10)
    let jsStatus = cJs.recvLine(timeout = 1500)
    let jsCt = cJs.recvLine(timeout = 1500)
    cJs.close()
    check jsStatus.startsWith("HTTP/1.1 200 OK")
    check "text/javascript" in jsCt

    # Check /obs-api/events SSE stream receives exact {"w":...,"e":...} + /app/ rewrite
    let cSse = newSocket()
    cSse.connect("127.0.0.1", Port(srv.port))
    cSse.send("GET /obs-api/events?key=" & srv.key & " HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
    for _ in 0 ..< 5:
      srv.pollObsServer("{}")
      sleep(10)
    var initBuf = ""
    for _ in 0 ..< 10:
      let ln = cSse.recvLine(timeout = 1500)
      initBuf.add(ln & "\n")
      if ln == "data: 11": break
    check "event: ver" in initBuf
    srv.broadcastObsAppEvent("main", """{"type":4,"data":{"href":"http://127.0.0.1:54321/assets/x.png"}}""")
    let blankLn = cSse.recvLine(timeout = 1500)
    let evLn = cSse.recvLine(timeout = 1500)
    let dataLn = cSse.recvLine(timeout = 1500)
    cSse.close()
    discard blankLn
    check "event: app" in evLn
    check """"w":"main"""" in dataLn
    check """/app/assets/x.png""" in dataLn

  test "PoB Lua Host handles missing dll gracefully and LiveHitItem holds hideoutToken in memory":
    var h: PobLuaHost
    check not bootPobLuaHost(h, getTempDir() / "nonexistent_pob2_dir", getTempDir())
    check "POB2_MISSING" in h.lastError
    let hit = LiveHitItem(id: "k1", name: "Item", hideoutToken: "secret-tok-123")
    check hit.hideoutToken == "secret-tok-123"
    check activeTradeCookie("POESESSID=fallback").len > 0

suite "Block A (Inflate Pure, Lua Table, PoB XML, Idle Shutdown, RPC Unwrap)":
  test "inflateZlib handles stored blocks and base64url errors cleanly":
    # Stored zlib block for "hello" (cmf=0x78, flg=0x9c, bfinal=1/btype=0, len=5, nlen=0xFFFA, "hello", adler32)
    let raw = "\x78\x01\x01\x05\x00\xFA\xFFhello\x06\x2C\x02\x15"
    check inflateZlib(raw) == "hello"
    let b64 = encode(raw).replace('+', '-').replace('/', '_').strip(leading = false, chars = {'='})
    check decodePobExportCode(b64) == "hello"
    expect ValueError:
      discard inflateZlib("bad")

  test "parseLuaTable parses nested tables, arrays, sparse keys, comments, and long strings":
    let src = """
-- header comment
return {
  name = "PoE2 Tree",
  --[[ multi
  line ]]
  bounds = { minX = -10, maxX = 20 },
  list = { "a", "b", "c" },
  sparse = { [100] = { id = 100, note = [=[hello "world"]=] } },
  flag = true,
  empty = nil,
}
"""
    let j = parseLuaTable(src)
    check j["name"].getStr() == "PoE2 Tree"
    check j["bounds"]["minX"].getInt() == -10
    check j["list"].kind == JArray and j["list"].len == 3
    check j["sparse"]["100"]["note"].getStr() == """hello "world""""
    check j["flag"].getBool() == true

  test "parseBuildDataXml extracts meta, skillSets, treeSpecs and WeaponSet1":
    let xml = """<?xml version="1.0"?><PathOfBuilding2><Build className="Witch" ascendClassName="Infernalist" level="85" targetVersion="0_5"/><Skills activeSkillSet="1"><SkillSet id="1" title="Main"><Skill label="Minions" enabled="true"><Gem nameSpec="Skeletal Arsonist" gemId="SkillGemSkeletalArsonist" level="19" quality="20" enabled="true"/></Skill></SkillSet></Skills><Tree activeSpec="1"><Spec title="Lev" classId="3" ascendClassId="2" nodes="10,20,30"><WeaponSet1 nodes="20"/></Spec></Tree></PathOfBuilding2>"""
    check isPobXml(xml)
    let bd = parseBuildDataXml(xml)
    check bd["meta"]["className"].getStr() == "Witch"
    check bd["meta"]["level"].getInt() == 85
    check bd["skillSets"].len == 1
    check bd["skillSets"][0]["groups"][0]["gems"][0]["name"].getStr() == "Skeletal Arsonist"
    check bd["treeSpecs"][0]["set1"][0].getInt() == 20

  test "unwrapLuaRpcResponse and checkPobIdleShutdown work deterministically":
    let okR = unwrapLuaRpcResponse("""{"id":3,"ok":true,"result":{"dps":1234}}""")
    check okR.ok
    check parseJson(okR.normalizedJson)["data"]["dps"].getInt() == 1234
    let erR = unwrapLuaRpcResponse("""{"id":4,"ok":false,"error":{"code":"NO_BUILD_LOADED","message":"No build"}}""")
    check not erR.ok
    check parseJson(erR.normalizedJson)["code"].getStr() == "NO_BUILD_LOADED"
    var h: PobLuaHost
    h.booted = true
    h.lastUsedMs = 1000'u64
    check not checkPobIdleShutdown(h, 1000'u64 + PobIdleShutdownMs - 1)
    check checkPobIdleShutdown(h, 1000'u64 + PobIdleShutdownMs)
    check not h.booted

suite "Block B (PoE 2 Tactical Kit)":
  test "analyzes brick and safe Waystones":
    let brickRaw = """Item Class: Waystones
Rarity: Rare
Painful Passage
Waystone (Tier 15)
--------
Waystone Tier: 15
Waystone Drop Chance: +120%
Item Quantity: +35%
Item Rarity: +45%
Monster Pack Size: +25%
--------
Monsters reflect 18% of Physical Damage
Players cannot regenerate Life, Mana or Energy Shield
"""
    let br = analyzeWaystoneText(brickRaw, "life")
    check br["isWaystone"].getBool() == true
    check br["tier"].getInt() == 15
    check br["verdict"].getStr() == "BRICK"

    let safeRaw = """Item Class: Waystones
Rarity: Magic
Juicy Map
Waystone Tier: 10
Monster Pack Size: +22%
Item Rarity: +30%
"""
    let sf = analyzeWaystoneText(safeRaw, "all")
    check sf["verdict"].getStr() == "SAFE"

  test "spirit budget, trials guide, boss alerts, craft2 & telemetry":
    let spOk = calcSpiritBudget(%*{"questSpirit": 100, "gearSpirit": 60, "efficiencyPct": 0, "items": [{"cost": 30, "count": 2}, {"cost": 39, "count": 2}]})
    check spOk["totalSpirit"].getInt() == 160
    check spOk["usedSpirit"].getInt() == 138
    check spOk["overBudget"].getBool() == false

    let spOver = calcSpiritBudget(%*{"questSpirit": 100, "gearSpirit": 0, "items": [{"cost": 60, "count": 2}]})
    check spOver["overBudget"].getBool() == true

    check getTrialsGuideJson()["sekhemas"]["honourResCap"].getInt() == 75
    check bossAlertForArea("g1_15")["hasAlert"].getBool() == true
    check bossAlertForArea("g2_12")["hasAlert"].getBool() == true
    check bossAlertForArea("g3_14")["hasAlert"].getBool() == true
    check bossAlertForArea("g3_17")["hasAlert"].getBool() == true
    check bossAlertForArea("g1_town")["hasAlert"].getBool() == false
    check getCraft2GuideJson()["omens"].len >= 6

    var tel = initTelemetry(1000'u64)
    tel.onArea("g1_2", "Clearfell", 2, false, 1000'u64)
    tel.onLevel(5)
    tel.onLevel(7)
    tel.onDeath()
    tel.onArea("g1_town", "Clearfell Encampment", 1, true, 11000'u64)
    let tj = tel.toJson(15000'u64)
    check tj["zonesEntered"].getInt() == 2
    check tj["mapsCompleted"].getInt() == 1
    check tj["levelsGained"].getInt() == 2
    check tj["deaths"].getInt() == 1

suite "Hidden WebView2 Page Scraper (URL guard & DOM extraction)":
  test "enforces allowed build domains and extracts JS-rendered node lists":
    check isAllowedBuildScrapeUrl("https://maxroll.gg/poe2/planner/abc")
    check isAllowedBuildScrapeUrl("https://mobalytics.gg/poe-2/builds/x")
    check isAllowedBuildScrapeUrl("https://poe.ninja/poe2/builds/abc")
    check isAllowedBuildScrapeUrl("https://www.poe-vault.com/poe2/guides/x")
    check not isAllowedBuildScrapeUrl("https://evil.example.com/build")
    check not isAllowedBuildScrapeUrl("http://mobalytics.gg/poe-2/builds/x")
    check isAllowedBuildScrapeUrl("http://127.0.0.1:12345/__scrape-test", allowLocalTest = true)
    check not isAllowedBuildScrapeUrl("http://127.0.0.1:12345/__scrape-test", allowLocalTest = false)

    let mob = extractBuildFromScrapedPage("https://mobalytics.gg/poe-2/builds/t",
      """<div class="node-101 node-202 node-303 node-404 node-505"></div>""", "", "")
    check mob.sourceKind == "Mobalytics"
    check mob.nodes.len == 5

    let ninja = extractBuildFromScrapedPage("https://poe.ninja/poe2/builds/t",
      "", """{"hashes":[11,22,33,44,55,66]}""", "")
    check ninja.sourceKind == "poe.ninja"
    check ninja.nodes.len == 6

    let vault = extractBuildFromScrapedPage("https://www.poe-vault.com/poe2/t",
      """<script>window.DATA={"nodes":[1001,1002,1003,1004,1005]};</script>""", "", "")
    check vault.sourceKind == "PoE-Vault"
    check vault.nodes.len == 5

var gTestAsyncPostCalls: Atomic[int]

suite "Final 4 Polish Items (PoB Evaluator, Live Timers, Updater)":
  test "evaluateMetricsPresentation computes verdicts and enforces CAP_LOST & NOT_VIABLE guardrails":
    let item = %*{"name": "Fast Boots", "base_name": "Wrapped Sandals", "rarity": "RARE", "type": "Boots"}
    let baseM = %*{"CombinedDPS": 1000.0, "TotalEHP": 5000.0, "Life": 2000.0, "FireResist": 75.0, "FireResistMax": 75.0, "MovementSpeedMod": 1.10, "SpiritUnreserved": 20.0}
    let upM = %*{"CombinedDPS": 1250.0, "TotalEHP": 6000.0, "Life": 2200.0, "FireResist": 75.0, "FireResistMax": 75.0, "MovementSpeedMod": 1.30, "SpiritUnreserved": 20.0}
    let upRes = evaluateMetricsPresentation(item, baseM, upM, newJObject(), "Boots", "Boots")
    check upRes["presentation"]["verdict"].getStr() == "MEANINGFUL_UPGRADE"
    check upRes["presentation"]["score"].getFloat() >= 60.0

    let downM = %*{"CombinedDPS": 750.0, "TotalEHP": 4000.0, "Life": 1800.0, "FireResist": 75.0, "FireResistMax": 75.0, "MovementSpeedMod": 1.0, "SpiritUnreserved": 20.0}
    let dnRes = evaluateMetricsPresentation(item, baseM, downM, newJObject(), "Boots", "Boots")
    check dnRes["presentation"]["verdict"].getStr() == "MEANINGFUL_DOWNGRADE"

    let capLostM = %*{"CombinedDPS": 1500.0, "TotalEHP": 7000.0, "Life": 2500.0, "FireResist": 60.0, "FireResistMax": 75.0, "MovementSpeedMod": 1.30, "SpiritUnreserved": 20.0}
    let clRes = evaluateMetricsPresentation(item, baseM, capLostM, newJObject(), "Boots", "Boots")
    check clRes["presentation"]["score"].getFloat() <= 52.9
    check clRes["presentation"]["warnings"].len >= 1

    let nvM = %*{"CombinedDPS": 1500.0, "TotalEHP": 7000.0, "Life": 2500.0, "FireResist": 75.0, "FireResistMax": 75.0, "SpiritUnreserved": -10.0}
    let nvRes = evaluateMetricsPresentation(item, baseM, nvM, newJObject(), "Boots", "Boots")
    check nvRes["presentation"]["verdict"].getStr() == "NOT_VIABLE"
    check nvRes["presentation"]["score"].getFloat() <= 25.0

  test "Live Search tickLiveTimers handles 2-min warning, 60-min pause, retry backoff, and renew":
    var entries = @[
      LiveSearchEntry(uid: 1, active: true, expiresAtMs: 1_000_000'i64 + LiveWarnMs, info: LiveLinkInfo(league: "Standard", searchId: "abc"))
    ]
    let tWarn = tickLiveTimers(entries, "", 1_000_000'i64, allowReconnect = false)
    check tWarn.changed and tWarn.warnFired
    check entries[0].warnSent
    check renewLiveEntry(entries[0], 0, "")
    check not entries[0].warnSent
    check entries[0].expiresAtMs > 1_000_000'i64 + LiveWarnMs

    entries[0].expiresAtMs = 2_000_000'i64
    let tExp = tickLiveTimers(entries, "", 2_000_001'i64, allowReconnect = false)
    check tExp.changed and not entries[0].active
    check entries[0].pausedReason == "time"

    entries[0].pausedReason = ""
    entries[0].nextRetryAtMs = 3_000_000'i64
    let tRet = tickLiveTimers(entries, "", 3_000_001'i64, allowReconnect = false)
    check tRet.changed and entries[0].retries == 1

  test "updater.isNewerVersion compares semver and -nim.N suffixes accurately":
    check isNewerVersion("0.9.4-nim.7", "v0.9.5")
    check isNewerVersion("0.9.4-nim.7", "v0.9.4-nim.8")
    check not isNewerVersion("0.9.4-nim.7", "v0.9.4-nim.7")
    check not isNewerVersion("0.9.4-nim.7", "v0.9.3")
    check not isNewerVersion("0.9.4-nim.7", "0.9.4-nim.6")

  test "IPC follow/state, character/import, and follow/item-trade endpoints":
    var st = OverlayState(
      cfg: AppConfig(league: "Standard", lang: "pt"),
      obsPort: 0,
      treePlan: defaultTreePlan(),
    )
    st.progress.characterLevel = 56
    gLastFollowStateJson = """{"build":{"name":"Test"},"current":1,"here":1,"level":56,"starts":[1,55]}"""
    let fsRes = handleIpcRequest("GET", "/api/follow/state", "", st, nil)
    check fsRes.handled and parseJson(fsRes.body)["level"].getInt() == 56

    let impEmpty = handleIpcRequest("POST", "/api/character/import", """{"input":""}""", st, nil)
    check impEmpty.handled and parseJson(impEmpty.body)["code"].getStr() == "empty"

    let impBad = handleIpcRequest("POST", "/api/character/import", """{"input":"https://example.com/nope"}""", st, nil)
    check impBad.handled and parseJson(impBad.body)["code"].getStr() == "not-pob"

    let tradeRes = handleIpcRequest("POST", "/api/follow/item-trade",
      """{"item":{"slot":"helmet","name":"Budget","base":"","rarity":"rare","mods":["+70 to maximum Life","+2 to Level of all Minion Skills"]},"league":"Standard"}""",
      st, nil)
    check tradeRes.handled
    let trBody = parseJson(tradeRes.body)
    check trBody["ok"].getBool()
    let trUrl = trBody["data"]["url"].getStr()
    check trUrl.startsWith("https://pathofexile2.com/trade/search/poe2/Standard?q=")
    check "/br/trade/" notin trUrl
    check "armour.helmet" in trUrl
    check "Budget" notin trUrl

  test "parseBuildDataXml parses AttributeOverride nodes":
    let xml = """<PathOfBuilding2><Build className="Huntress" level="56"/><Tree activeSpec="1"><Spec treeVersion="0_5" nodes="1,2,3"><AttributeOverride strNodes="1" dexNodes="2" intNodes="3"/></Spec></Tree></PathOfBuilding2>"""
    let bd = parseBuildDataXml(xml)
    check bd["treeSpecs"][0]["str"][0].getInt() == 1
    check bd["treeSpecs"][0]["dex"][0].getInt() == 2
    check bd["treeSpecs"][0]["int"][0].getInt() == 3

  test "IPC price/leagues returns list+suggested and search/fetch enforce tradeGate retry":
    gLeaguesCacheJson = %*{"list": [{"id": "Standard", "text": "Standard"}, {"id": "Test League", "text": "Test League"}], "suggested": "Test League"}
    gLeaguesCacheMs = 4_000_000_000_000'i64
    var st = OverlayState(
      cfg: AppConfig(league: "Standard", lang: "pt"),
      obsPort: 0,
      treePlan: defaultTreePlan(),
    )
    let lgRes = handleIpcRequest("GET", "/api/price/leagues", "", st, nil)
    check lgRes.handled
    let lgBody = parseJson(lgRes.body)
    check lgBody["ok"].getBool()
    check lgBody["data"]["suggested"].getStr() == "Test League"
    check lgBody["data"]["list"].kind == JArray
    check lgBody["data"]["list"].len == 2

    # Force rate-gate block and verify /api/price/fetch returns computed retry seconds
    let oldBlocked = tradeGate.blockedUntilMs
    tradeGate.blockedUntilMs = 4_000_000_000_000'i64
    defer:
      tradeGate.blockedUntilMs = oldBlocked
      gLeaguesCacheJson = nil
      gLeaguesCacheMs = 0
    let fRes = handleIpcRequest("POST", "/api/price/fetch", """{"ids":["abc"],"queryId":"q1"}""", st, nil)
    check fRes.handled
    let fBody = parseJson(fRes.body)
    check not fBody["ok"].getBool()
    check fBody["status"].getInt() == 429
    check fBody["retry"].getInt() >= 1

  test "IPC /api/screen/calibrate, /api/screen/pin, /api/poe2/tablet and /api/poe2/waystone contracts":
    var st = OverlayState(
      cfg: AppConfig(league: "Standard", lang: "pt"),
      obsPort: 0,
      treePlan: defaultTreePlan(),
    )
    # Calibrate with out-of-bounds offsets -> clamped to [-200, 200] & persisted
    let calRes = handleIpcRequest("POST", "/api/screen/calibrate",
      """{"invDx":12,"invDy":-8,"ritDx":250,"ritDy":-300}""", st, nil)
    check calRes.handled
    let calJ = parseJson(calRes.body)
    check calJ["ok"].getBool()
    check calJ["calib"]["invDx"].getInt() == 12
    check calJ["calib"]["invDy"].getInt() == -8
    check calJ["calib"]["ritDx"].getInt() == 200
    check calJ["calib"]["ritDy"].getInt() == -200
    check calJ["calib"]["ritRect"]["cols"].getInt() == 12
    check calJ["calib"]["ritRect"]["rows"].getInt() == 10
    check fileExists(appDataDir() / "scan_calib.json")

    # Invalid JSON must not crash
    let calBad = handleIpcRequest("POST", "/api/screen/calibrate", """{not-json""", st, nil)
    check calBad.handled and parseJson(calBad.body)["ok"].getBool()

    # Reset restores 0,0,0,0
    let calRst = handleIpcRequest("POST", "/api/screen/calibrate", """{"reset":true}""", st, nil)
    check calRst.handled
    let rstJ = parseJson(calRst.body)
    check rstJ["calib"]["invDx"].getInt() == 0 and rstJ["calib"]["ritDy"].getInt() == 0

    # Pin toggle
    let pOn = handleIpcRequest("POST", "/api/screen/pin", """{"pinned":true}""", st, nil)
    check pOn.handled and parseJson(pOn.body)["pinned"].getBool()
    let pOff = handleIpcRequest("POST", "/api/screen/pin", """{"pinned":false}""", st, nil)
    check pOff.handled and not parseJson(pOff.body)["pinned"].getBool()

    # Tablet endpoint & auto-route via /api/poe2/waystone
    let tabJson = $(%*{"text": "Item Class: Tablet\nRarity: Magic\nRitual Precursor Tablet\n--------\nUses Remaining: 10\n--------\n+20% Quantity of Items\n+15% Monster Pack Size\nAdditional Omen"})
    let tabRes = handleIpcRequest("POST", "/api/poe2/tablet", tabJson, st, nil)
    check tabRes.handled
    let tabBody = parseJson(tabRes.body)
    check tabBody["isTablet"].getBool()
    check tabBody["tabletType"].getStr() == "Ritual"
    check tabBody["verdict"].getStr() == "PREMIUM"

    let wsAutoTab = handleIpcRequest("POST", "/api/poe2/waystone", tabJson, st, nil)
    check wsAutoTab.handled and parseJson(wsAutoTab.body)["isTablet"].getBool()

    let wsPt = $(%*{"text": "Classe do Item: Pedras de Caminho\nRaridade: Raro\n--------\nNível da Pedra de Caminho: 14\n--------\nOs monstros refletem dano\nMod 2\nMod 3\n"})
    let wsRes = handleIpcRequest("POST", "/api/poe2/waystone", wsPt, st, nil)
    check wsRes.handled
    let wsBody = parseJson(wsRes.body)
    check wsBody["isWaystone"].getBool()
    check wsBody["verdict"].getStr() == "BRICK"
    check wsBody["tabletSlotsUnlocked"].getInt() == 2

    # Trade Whisper Companion IPC + Craft Inspector + Patrimony Div/h
    gTradeWhispers.setLen(0)
    let evW = LogEvent(
      kind: leWhisperIn, character: "TestBuyer",
      tradeItem: "Dusk Band", tradePrice: "2 divine", tradeLeague: "Standard",
      stashTab: "Sell", stashLeft: 4, stashTop: 2, whisperText: "Hi buy"
    )
    check onClientTradeEvent(evW)
    let wList = handleIpcRequest("GET", "/api/trade/whispers", "", st, nil)
    check wList.handled and parseJson(wList.body)["whispers"].len == 1
    let wId = parseJson(wList.body)["whispers"][0]["id"].getInt()
    # Test all 6 explicit 1-click actions + invalid action + empty buyer + CR/LF / injection blocking
    for actPair in [
      ("invite", "/invite TestBuyer"),
      ("trade", "/tradewith TestBuyer"),
      ("wait", "@TestBuyer 1 min, estou em mapa/boss!"),
      ("thanks", "@TestBuyer ty, bom jogo!"),
      ("kick", "/kick TestBuyer")
    ]:
      let wr = handleIpcRequest("POST", "/api/trade/whisper-action", $(%*{"id": wId, "action": actPair[0]}), st, nil)
      check wr.handled
      let wj = parseJson(wr.body)
      check wj["ok"].getBool()
      check wj["command"].getStr() == actPair[1]
      check '\r' notin wj["command"].getStr() and '\n' notin wj["command"].getStr()
    check gTradeWhispers.len == 0 # kick removed whisper

    check onClientTradeEvent(evW)
    let wId2 = parseJson(handleIpcRequest("GET", "/api/trade/whispers", "", st, nil).body)["whispers"][0]["id"].getInt()
    let wBadAct = handleIpcRequest("POST", "/api/trade/whisper-action", $(%*{"id": wId2, "action": "auto_spam"}), st, nil)
    check wBadAct.handled and not parseJson(wBadAct.body)["ok"].getBool()
    let wEmpty = handleIpcRequest("POST", "/api/trade/whisper-action", $(%*{"action": "invite", "buyer": ""}), st, nil)
    check wEmpty.handled and not parseJson(wEmpty.body)["ok"].getBool()
    for badBuyer in ["Buyer\n/kick all", "Bad\r\n@x", "/destroy", "A B", "Semi;colon", "At@sign"]:
      let wb = handleIpcRequest("POST", "/api/trade/whisper-action", $(%*{"action": "invite", "buyer": badBuyer}), st, nil)
      check wb.handled and not parseJson(wb.body)["ok"].getBool()
    let wDis = handleIpcRequest("POST", "/api/trade/whisper-action", $(%*{"id": wId2, "action": "dismiss"}), st, nil)
    check wDis.handled and parseJson(wDis.body)["ok"].getBool()
    check gTradeWhispers.len == 0

    let patSnap = handleIpcRequest("POST", "/api/patrimony/snapshot", """{"exalted":240}""", st, nil)
    check patSnap.handled and parseJson(patSnap.body)["ok"].getBool()
    let patSt = handleIpcRequest("GET", "/api/patrimony/state", "", st, nil)
    check patSt.handled and parseJson(patSt.body)["lastInvEx"].getFloat() >= 240.0

    var stRepo = st
    stRepo.repoRoot = currentSourcePath().parentDir().parentDir().parentDir()
    let ciRes = handleIpcRequest("POST", "/api/poe2/craft-inspect",
      $(%*{"text": "Item Class: Rings\nRarity: Rare\nCoil\nAmethyst Ring\n--------\nItem Level: 75\n--------\n+110 to maximum Life\n+7 to Strength\n"}),
      stRepo, nil)
    check ciRes.handled and parseJson(ciRes.body)["ok"].getBool()
    check parseJson(ciRes.body)["craft"]["whittlingNote"].getStr().len > 0

  test "ScreenScanHtmlPage has zero innerHTML, uses textContent/createTextNode and allowlists tone":
    check "innerHTML" notin ScreenScanHtmlPage
    check "outerHTML" notin ScreenScanHtmlPage
    check "document.write" notin ScreenScanHtmlPage
    check "['good', 'warn', 'danger'].includes(it.tone)" in ScreenScanHtmlPage
    check "createTextNode(w.buyer || '')" in ScreenScanHtmlPage
    check "bPs.textContent = ps" in ScreenScanHtmlPage
    check "spSlug.textContent = String(d.craft.slug || '')" in ScreenScanHtmlPage
    check "wsp.textContent = 'Whittling" in ScreenScanHtmlPage

  test "startQuickCtrlCPriceAsync is non-blocking, coalesces concurrent calls, delivers via poll and shuts down cleanly":
    gTestAsyncPostCalls.store(0)
    tradeGate = RateGate(rules: @[RateRule(maxHits: 20, periodSec: 10)])
    tradeHttpOverride = proc(meth, host, path, headers, body: string, timeoutMs: int32): HttpResponse {.gcsafe.} =
      if meth == "POST":
        discard gTestAsyncPostCalls.fetchAdd(1)
        sleep(60)
        return HttpResponse(statusCode: 200, body: """{"id":"async1","total":3,"result":["x1","x2","x3"]}""")
      return HttpResponse(statusCode: 200, body: """{"result":[
        {"listing":{"price":{"amount":20,"currency":"exalted"},"account":{"name":"s1"}}},
        {"listing":{"price":{"amount":22,"currency":"exalted"},"account":{"name":"s2"}}},
        {"listing":{"price":{"amount":24,"currency":"exalted"},"account":{"name":"s3"}}}
      ]}""")
    defer:
      shutdownAsyncQuickPrice()
      tradeHttpOverride = nil

    gEventLog.setLen(0)
    gEventSeq = 0
    var st = OverlayState(
      cfg: AppConfig(league: "Standard", lang: "en"),
      obsPort: 0,
      treePlan: defaultTreePlan(),
      repoRoot: currentSourcePath().parentDir().parentDir().parentDir()
    )
    let rawRing = "Item Class: Rings\nRarity: Rare\nAsync Coil\nAmethyst Ring\n--------\nItem Level: 75\n--------\n+110 to maximum Life\n+7 to Strength\n"
    let it = parseItemText(rawRing)
    check it.valid

    let t0 = epochTime()
    startQuickCtrlCPriceAsync(st, it, 200, 200)
    let dispatchMs = (epochTime() - t0) * 1000.0
    echo "    [METRIC] async_ctrlc_dispatch_ms=", formatFloat(dispatchMs, ffDecimal, 3)
    check dispatchMs < 50.0 # returns immediately despite 60ms HTTP mock delay
    check isAsyncQuickPriceBusy()
    # Immediate preview event must have loading=true and craft data
    check gEventLog.len >= 1
    let previewJ = parseJson(gEventLog[^1].payloadJson)
    check previewJ["loading"].getBool(false)
    check previewJ["craft"]["ok"].getBool(false)

    # Concurrent call while busy must NOT spawn a second HTTP request
    let beforeConcurrent = gTestAsyncPostCalls.load()
    startQuickCtrlCPriceAsync(st, it, 210, 210)
    sleep(180)
    var waited = 0
    while isAsyncQuickPriceBusy() and waited < 20:
      sleep(20)
      inc waited
    check not isAsyncQuickPriceBusy()
    check gTestAsyncPostCalls.load() == 1
    echo "    [METRIC] async_ctrlc_post_calls=", gTestAsyncPostCalls.load(), " before_concurrent=", beforeConcurrent

    pollAsyncQuickPrice()
    var sawFinal = false
    for ev in gEventLog:
      if ev.channel == "screen:quick-price":
        let pj = parseJson(ev.payloadJson)
        if not pj["loading"].getBool(true) and pj["ok"].getBool(false):
          sawFinal = true
          check pj["craft"]["ok"].getBool(false)
          check pj["label"].getStr("").len > 0
    check sawFinal
    shutdownAsyncQuickPrice()
    check not isAsyncQuickPriceBusy()

  test "trade_auth cookie builder, WebView2 probe parser, auth-status fields and login polling bridge":
    let ck = buildAuthCookieHeader(@[
      ("other", "123"),
      ("POESESSID", "sess_abc123456"),
      ("poesessid", "duplicate_ignored"),
      ("cf_clearance", "cf_tok_xyz"),
      ("__cf_bm", "bm_tok_999"),
      ("analytics", "drop_me")
    ])
    check ck.sess == "sess_abc123456"
    check ck.cf == "cf_tok_xyz"
    check "POESESSID=sess_abc123456" in ck.header
    check "cf_clearance=cf_tok_xyz" in ck.header
    check "__cf_bm=bm_tok_999" in ck.header
    check "duplicate_ignored" notin ck.header
    check "other=" notin ck.header
    check "analytics=" notin ck.header

    let pLogin = parseWebViewAuthProbe("""{"host":"pathofexile2.com","path":"/login","state":"","account":""}""")
    check pLogin.ok and pLogin.onSite and pLogin.onLogin and not pLogin.verified

    let pOkDouble = parseWebViewAuthProbe(""""{\"host\":\"pathofexile2.com\",\"path\":\"/trade/search/poe2/Standard\",\"state\":\"ok\",\"account\":\"\"}"""")
    check pOkDouble.ok and pOkDouble.onSite and not pOkDouble.onLogin and pOkDouble.verified

    let pMyAcc = parseWebViewAuthProbe("""{"host":"www.pathofexile2.com","path":"/my-account/overview","state":"pending","account":"kbellu-1234"}""")
    check pMyAcc.ok and pMyAcc.onSite and pMyAcc.onMyAccount and pMyAcc.account == "kbellu-1234"

    let pUnauth = parseWebViewAuthProbe("""{"host":"pathofexile2.com","path":"/trade","state":"unauth","account":""}""")
    check pUnauth.ok and pUnauth.onSite and not pUnauth.verified and pUnauth.state == "unauth"

    check not parseWebViewAuthProbe("null").ok
    check not parseWebViewAuthProbe("{bad-json").ok

    var st = OverlayState(
      cfg: AppConfig(league: "Standard", lang: "pt"),
      obsPort: 0,
      treePlan: defaultTreePlan()
    )
    gAuthOpen = true
    gAuthLastVerifyStatus = "waiting_login"
    defer:
      gAuthOpen = false
      gAuthLastVerifyStatus = ""
    let asRes = handleIpcRequest("GET", "/api/trade/auth-status", "", st, nil)
    check asRes.handled
    let asJ = parseJson(asRes.body)
    check asJ["ok"].getBool()
    check asJ["authWinOpen"].getBool()
    check asJ["verifyStatus"].getStr() == "waiting_login"
    check asJ["data"]["authWinOpen"].getBool()
    check asJ["data"]["verifyStatus"].getStr() == "waiting_login"

    check "/api/trade/auth-status" in NimBridgeJs
    check "authWinOpen === false" in NimBridgeJs
    check "st.data.loggedIn" in NimBridgeJs

    # Verify DPAPI reload policy across HTTP 200 / 401 / 302 / 403 / 503 / 0 (timeout) + Origin/Referer headers
    var mockCode = 200
    var sawOrigin = false
    var sawReferer = false
    var sawIgnorePath = false
    authHttpOverride = proc(meth, host, path, headers, body: string, timeoutMs: int32): HttpResponse =
      sawIgnorePath = (path == "/api/trade/ignore")
      sawOrigin = ("Origin: https://pathofexile2.com" in headers)
      sawReferer = ("Referer: https://pathofexile2.com/trade" in headers)
      HttpResponse(statusCode: mockCode, body: if mockCode == 200: "[]" else: "")
    defer:
      authHttpOverride = nil
      gAuthLoggedIn = false
      gAuthCookieHeader = ""
      gAuthAccount = ""
      gAuthLastVerifyStatus = ""

    let fakeCk = "POESESSID=fake_sess_123456; cf_clearance=fake_cf"
    mockCode = 200
    applyLoadedTradeAuth(fakeCk, "")
    check sawIgnorePath and sawOrigin and sawReferer
    check gAuthLoggedIn and gAuthCookieHeader == fakeCk and gAuthLastVerifyStatus == "verified_http"

    mockCode = 403
    applyLoadedTradeAuth(fakeCk, "")
    check gAuthLoggedIn and gAuthCookieHeader == fakeCk and gAuthLastVerifyStatus == "kept_http_403"

    mockCode = 503
    applyLoadedTradeAuth(fakeCk, "")
    check gAuthLoggedIn and gAuthCookieHeader == fakeCk and gAuthLastVerifyStatus == "kept_http_503"

    mockCode = 0
    applyLoadedTradeAuth(fakeCk, "")
    check gAuthLoggedIn and gAuthCookieHeader == fakeCk and gAuthLastVerifyStatus == "kept_http_0"

    mockCode = 401
    applyLoadedTradeAuth(fakeCk, "")
    check (not gAuthLoggedIn) and gAuthCookieHeader == "" and gAuthLastVerifyStatus == "expired_401"

    mockCode = 302
    applyLoadedTradeAuth(fakeCk, "")
    check (not gAuthLoggedIn) and gAuthCookieHeader == "" and gAuthLastVerifyStatus == "expired_302"

    applyLoadedTradeAuth("other=1", "")
    check (not gAuthLoggedIn) and gAuthLastVerifyStatus == "no_cookie"

  test "ecosystem IPC endpoints (whisper-locate, paste-item, telemetry history/export) and ctrlWheelStash config":
    var st = OverlayState(
      cfg: defaultConfig(),
      obsPort: 0,
      treePlan: defaultTreePlan(),
      repoRoot: currentSourcePath().parentDir().parentDir().parentDir()
    )
    check st.cfg.ctrlWheelStash

    let locRes = handleIpcRequest("POST", "/api/trade/whisper-locate",
      """{"left":5,"top":3,"quad":true,"tab":"Sell","item":"Dusk Band"}""", st, nil)
    check locRes.handled
    let locJ = parseJson(locRes.body)
    check locJ["ok"].getBool() and locJ["quad"].getBool()
    check locJ["left"].getInt() == 5 and locJ["top"].getInt() == 3

    let locBad = handleIpcRequest("POST", "/api/trade/whisper-locate", """{"left":0,"top":3}""", st, nil)
    check locBad.handled and not parseJson(locBad.body)["ok"].getBool()

    let locClr = handleIpcRequest("POST", "/api/trade/whisper-locate", """{"clear":true}""", st, nil)
    check locClr.handled and parseJson(locClr.body)["clear"].getBool()

    let pasteRes = handleIpcRequest("POST", "/api/screen/paste-item",
      $(%*{"text": "Item Class: Rings\nRarity: Rare\nPaste Coil\nAmethyst Ring\n--------\nItem Level: 75\n--------\n+105 to maximum Life\n+38% to Fire Resistance\n+7 to Strength\n"}),
      st, nil)
    check pasteRes.handled
    let pJ = parseJson(pasteRes.body)
    check pJ["ok"].getBool()
    check "EleRes 38%" in pJ["quickStats"].getStr()
    check pJ["craft"]["ok"].getBool()

    let hRes = handleIpcRequest("GET", "/api/poe2/telemetry/history", "", st, nil)
    check hRes.handled and parseJson(hRes.body)["ok"].getBool()

    let eRes = handleIpcRequest("POST", "/api/poe2/telemetry/export", "", st, nil)
    check eRes.handled
    let eJ = parseJson(eRes.body)
    check eJ["ok"].getBool() and fileExists(eJ["path"].getStr())

    # Zero innerHTML preserved after all UI additions
    check "innerHTML" notin ScreenScanHtmlPage
    check "outerHTML" notin ScreenScanHtmlPage
    check "document.write" notin ScreenScanHtmlPage
    check "renderStashLocate" in ScreenScanHtmlPage
    check "btnPasteItem" in ScreenScanHtmlPage
    check "qbStats" in ScreenScanHtmlPage

suite "v0.13.0 Full Parity (5 ported features)":
  test "economy_history: slug, clean whitelist, cache TTL/force, 404/500/size cap and IPC":
    check leagueSlug("Dawn of the Hunt!") == "dawn-of-the-hunt"
    check leagueSlug("  Standard  ") == "standard"

    let dirty = %*{
      "v": 1,
      "league": "Standard",
      "hour": 12,
      "updated": "2026-12-26T12:00:00Z",
      "div": 120,
      "chaos": 2.5,
      "items": [
        {"id": "div", "n": "Divine Orb", "c": "Currency", "img": "https://web.poecdn.com/div.png", "p": 120, "verdict": "strong", "s": [1, 2, newJNull()], "sv": [1, newJNull()]},
        {"id": "evil", "n": "Bad", "img": "https://evil.example.com/x.png", "p": 1, "verdict": "unknown_v"}
      ],
      "pairs": [{"item": "div", "cur": "ex", "buy": 119, "sell": 121}],
      "loops": [{"steps": ["a", "b"], "amounts": [1, newJNull()], "gain": 0.02}]
    }
    let cleaned = cleanEconomyHistory(dirty, "Standard")
    check cleaned["items"].len == 2
    check cleaned["items"][0]["img"].getStr() == "https://web.poecdn.com/div.png"
    check cleaned["items"][0]["verdict"].getStr() == "strong"
    check cleaned["items"][0]["s"][2].kind == JNull
    check cleaned["items"][0]["sv"][1].getFloat() == 0.0
    check cleaned["items"][1]["img"].getStr() == ""
    check cleaned["items"][1]["verdict"].getStr() == "steady"
    check cleanEconomyHistory(%*{"v": 2, "items": []}, "Standard").kind == JNull

    clearEconomyHistoryCache()
    var calls = 0
    var mockStatus = 200
    var mockBody = $dirty
    gEconomyHistoryHttpOverride = proc(host, path: string): HttpResponse =
      inc calls
      HttpResponse(statusCode: mockStatus, body: mockBody)
    defer:
      gEconomyHistoryHttpOverride = nil
      clearEconomyHistoryCache()

    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let r1 = handleIpcRequest("POST", "/api/price/history", """{"league":"Standard","force":false}""", st, nil)
    check r1.handled and parseJson(r1.body)["ok"].getBool() and calls == 1
    let r2 = handleIpcRequest("POST", "/api/price/history", """{"league":"Standard","force":false}""", st, nil)
    check parseJson(r2.body)["ok"].getBool() and calls == 1 # cache hit
    let r3 = handleIpcRequest("POST", "/api/price/history", """{"league":"Standard","force":true}""", st, nil)
    check parseJson(r3.body)["ok"].getBool() and calls == 2 # force bypass

    mockStatus = 404
    mockBody = ""
    let r404 = fetchEconomyHistory("No Data League", force = true)
    check r404.ok and r404.data.kind == JNull

    mockStatus = 500
    let r500 = fetchEconomyHistory("Err League", force = true)
    check not r500.ok and r500.error == "HTTP 500"

    mockStatus = 200
    mockBody = newString(EconomyHistoryMaxBytes + 1)
    let rBig = fetchEconomyHistory("Big League", force = true)
    check not rBig.ok and rBig.error == "file too large"

  test "vouch_reminders: lifecycle, skew, persistence, validation, rating and IPC array contract":
    let nowMs = int64(epochTime() * 1000.0)
    let tmpDir = getTempDir() / "gde_vouch_test_" & $nowMs
    createDir(tmpDir)
    defer:
      gServicesVouchHttpOverride = nil
      gVouchRemindersLoaded = false
      gVouchRemindersState = VouchReminderState()
      try: removeDir(tmpDir) except CatchableError: discard

    var stR = VouchReminderState(owner: "u1")
    let req1 = VouchReminderItem(id: 101, character: "SellerOne", title: "Uber Boss", createdAt: nowMs - 1000, askedAt: nowMs - 1000)
    let req2 = VouchReminderItem(id: 102, character: "SellerOne", title: "Carry 2", createdAt: nowMs - 500, askedAt: nowMs - 500)
    stR = addReminder(stR, req1, false, "boss", nowMs)
    stR = addReminder(stR, req2, false, "boss", nowMs)
    let arrPc = remindersForPc(stR, nowMs)
    check arrPc.kind == JArray and arrPc.len == 2

    # Skew parsing
    let sk = skewOfHttpDate("Sat, 26 Dec 2026 15:00:00 GMT", nowMs)
    check sk.ok
    stR = withReminderSkew(stR, true, 60_000'i64)
    check remindersForPc(stR, nowMs)[0]["askedAt"].getBiggestInt() == req2.askedAt - 60_000'i64

    # Persist & reload
    saveRemindersToDisk(tmpDir, stR)
    let reloaded = loadRemindersFromDisk(tmpDir, nowMs)
    check reloaded.owner == "u1" and reloaded.items.len == 2

    # Validation negatives
    check not validateVouchPayload(101, 6, "ok").ok
    check not validateVouchPayload(101, 0, "ok").ok
    check not validateVouchPayload(101, 5, "visit https://spam.example").ok
    check not validateVouchPayload(101, 5, "/invite bad").ok
    check validateVouchPayload(101, 5, "Great fast service!").ok

    # Rating success removes both requests for same seller
    var rateCalls = 0
    gServicesVouchHttpOverride = proc(bodyJson, bearerToken: string): HttpResponse =
      inc rateCalls
      HttpResponse(statusCode: 200, body: """{"ok":true}""")
    var rSt = stR
    let okRate = rateServiceReminder(rSt, tmpDir, 101, 5, "Fast carry!", nowMs, "pt-BR", "tok_12345678901234567890")
    check okRate.ok and okRate.changed and rateCalls == 1
    check remindersForPc(rSt, nowMs).len == 0

    # Final error code ("already") dismisses reminder
    var rSt2 = addReminder(VouchReminderState(owner: "u1"), VouchReminderItem(id: 202, character: "OtherGuy", title: "Craft", createdAt: nowMs - 100, askedAt: nowMs - 100), false, "craft", nowMs)
    gServicesVouchHttpOverride = proc(bodyJson, bearerToken: string): HttpResponse =
      HttpResponse(statusCode: 409, body: """{"code":"already"}""")
    let alrRate = rateServiceReminder(rSt2, tmpDir, 202, 4, "ok", nowMs, "pt-BR", "tok_12345678901234567890")
    check (not alrRate.ok) and alrRate.changed and alrRate.code == "already"
    check remindersForPc(rSt2, nowMs).len == 0

    # IPC contract: GET /api/services/reminders MUST return raw JSON array
    gVouchRemindersState = addReminder(VouchReminderState(owner: "u1"), VouchReminderItem(id: 303, character: "IpcGuy", title: "Map", createdAt: nowMs - 100, askedAt: nowMs - 100), false, "maps", nowMs)
    gVouchRemindersLoaded = true
    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let remRes = handleIpcRequest("GET", "/api/services/reminders", "", st, nil)
    check remRes.handled and parseJson(remRes.body).kind == JArray and parseJson(remRes.body).len == 1
    let disRes = handleIpcRequest("POST", "/api/services/reminder-dismiss", """{"id":303}""", st, nil)
    check disRes.handled and parseJson(handleIpcRequest("GET", "/api/services/reminders", "", st, nil).body).len == 0

    # IPC POST /api/services/reminder-rate (success + bad_input)
    gVouchRemindersState = addReminder(VouchReminderState(owner: "u1"), VouchReminderItem(id: 404, character: "RateGuy", title: "Boss", createdAt: nowMs - 100, askedAt: nowMs - 100), false, "boss", nowMs)
    gServicesVouchHttpOverride = proc(bodyJson, bearerToken: string): HttpResponse =
      HttpResponse(statusCode: 200, body: """{"ok":true}""")
    let rateBad = handleIpcRequest("POST", "/api/services/reminder-rate", """{"requestId":404,"stars":6,"text":"bad"}""", st, nil)
    check rateBad.handled and (not parseJson(rateBad.body)["ok"].getBool()) and parseJson(rateBad.body)["code"].getStr() == "bad_input"
    let rateOk = handleIpcRequest("POST", "/api/services/reminder-rate", """{"requestId":404,"stars":5,"text":"Great!"}""", st, nil)
    check rateOk.handled and parseJson(rateOk.body)["ok"].getBool() and parseJson(rateOk.body)["data"].getBool()
    check parseJson(handleIpcRequest("GET", "/api/services/reminders", "", st, nil).body).len == 0

  test "whiteboard: prefs clean, PNG decode/validation, collision-safe save, rate limit and IPC":
    let cleaned = cleanWhiteboardPrefs(%*{"color": "#EC6A5A", "width": 99, "medalAt": {"x": 1.8, "y": -0.3}, "collapsed": true, "extra": "drop"}, %*{"enabled": true})
    check cleaned["color"].getStr() == "#ec6a5a"
    check cleaned["width"].getInt() == WbWidthMax
    check cleaned["medalAt"]["x"].getFloat() == 1.0
    check cleaned["medalAt"]["y"].getFloat() == 0.0
    check cleaned["collapsed"].getBool()
    check not cleaned.hasKey("extra")
    let badCol = cleanWhiteboardPrefs(%*{"color": "#000000"}, cleaned)
    check badCol["color"].getStr() == "#ec6a5a"

    # Minimal valid PNG header with IHDR 1x1
    var pngBytes = "\x89PNG\r\n\x1a\n" & "\x00\x00\x00\x0DIHDR" & "\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1F\x15\xC4\x89"
    let validUrl = WbPngPrefix & encode(pngBytes)
    let decOk = decodeWhiteboardPng(validUrl)
    check decOk.ok and decOk.width == 1 and decOk.height == 1
    check not decodeWhiteboardPng("data:image/jpeg;base64,AAAA").ok
    check not decodeWhiteboardPng(WbPngPrefix & "not!base64").ok
    check not decodeWhiteboardPng(WbPngPrefix & encode("NOT_A_PNG_DATA_AT_ALL_0123456")).ok

    # Reject oversized PNG dimensions (> 8192) and > 25 MB base64 payload before decode
    var hugePng = "\x89PNG\r\n\x1a\n" & "\x00\x00\x00\x0DIHDR" & "\x00\x00\x20\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x00\x00\x00\x00"
    check not decodeWhiteboardPng(WbPngPrefix & encode(hugePng)).ok
    let hugeB64 = WbPngPrefix & repeat('A', ((WbMaxPngBytes * 4 + 2) div 3) + 16)
    check not decodeWhiteboardPng(hugeB64).ok
    check picturesDirPath().endsWith("Pictures")

    let tmpDir = getTempDir() / "gde_wb_test_" & $int64(epochTime() * 1000.0)
    createDir(tmpDir)
    defer:
      gWhiteboardSaveDirOverride = ""
      try: removeDir(tmpDir) except CatchableError: discard
    var lastMs = 0'u64
    let s1 = saveWhiteboardPng(validUrl, tmpDir, "pt", 5000'u64, lastMs)
    check s1.ok and s1.name.startsWith("lousa_") and s1.name.endsWith(".png") and ('\\' notin s1.name) and ('/' notin s1.name)
    let sRl = saveWhiteboardPng(validUrl, tmpDir, "pt", 5500'u64, lastMs)
    check not sRl.ok # rate limited within 2000ms
    let s2 = saveWhiteboardPng(validUrl, tmpDir, "pt", 8000'u64, lastMs, ignoreRateLimit = true)
    check s2.ok and fileExists(tmpDir / s1.name) and fileExists(tmpDir / s2.name)

    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let cfgFp = appDataDir() / "config.json"
    let hadCfg = fileExists(cfgFp)
    let origCfg = if hadCfg: readFile(cfgFp) else: ""
    defer:
      if hadCfg: writeFile(cfgFp, origCfg)
      elif fileExists(cfgFp):
        try: removeFile(cfgFp) except CatchableError: discard
    let mRes = handleIpcRequest("POST", "/api/whiteboard/mode", """{"play":true}""", st, nil)
    check mRes.handled and parseJson(mRes.body)["play"].getBool() and gWhiteboardPlayMode
    let rRes = handleIpcRequest("POST", "/api/whiteboard/rects", """{"rects":[{"x":10,"y":20,"w":100,"h":40}]}""", st, nil)
    check rRes.handled and parseJson(rRes.body)["ok"].getBool()
    let pfRes = handleIpcRequest("POST", "/api/whiteboard/prefs", """{"color":"#9cc0f0","width":8,"collapsed":true}""", st, nil)
    check pfRes.handled and parseJson(pfRes.body)["ok"].getBool() and parseJson(pfRes.body)["whiteboard"]["color"].getStr() == "#9cc0f0"
    let rpRes = handleIpcRequest("POST", "/api/whiteboard/reset-position", "{}", st, nil)
    check rpRes.handled and parseJson(rpRes.body)["ok"].getBool() and parseJson(rpRes.body)["whiteboard"]["medalAt"].kind == JNull
    let clRes = handleIpcRequest("POST", "/api/whiteboard/close", "{}", st, nil)
    check clRes.handled and parseJson(clRes.body)["ok"].getBool()

    # Security: dirOverride in HTTP body must be ignored; Nim hook controls test dir
    let evilDir = tmpDir / "should_not_exist"
    gWhiteboardSaveDirOverride = tmpDir
    let pRes = handleIpcRequest("POST", "/api/whiteboard/save-png", $(%*{"dataUrl": validUrl, "dirOverride": evilDir}), st, nil)
    check pRes.handled
    let pJ = parseJson(pRes.body)
    check pJ["ok"].getBool() and ('/' notin pJ["name"].getStr()) and ('\\' notin pJ["name"].getStr()) and (".." notin pJ["name"].getStr())
    check pJ.len == 2 and (not pJ.hasKey("path")) and (not pJ.hasKey("dir"))
    check not dirExists(evilDir)

  test "rewards_scan: sideBand, regions, classify ritual/well/remnant/none, well slot BGRA and IPC":
    check sideBandPx(1920, 1080, "auto") == 0
    check sideBandPx(3440, 1440, "auto") == 440
    check sideBandPx(3440, 1440, "off") == 0

    let pan = rewardsPanelRegion(1920, 1080, 0)
    check pan.x == 0 and pan.y == 108 and pan.w == 1296 and pan.h == 713
    let nam = rewardsNamesRegion(1920, 1080, 0)
    check nam.x == 140 and nam.y == 140 and nam.w > 300

    let ritLines = @[OcrLineBox(text: "FAVOURS", x: 560, y: 180, w: 130, h: 32)]
    let ritCls = classifyRewardsScreen(ritLines, 1080, 0)
    check ritCls.kind == "ritual" and ritCls.hasHeader
    let grid = rewardsRitualGrid(ritCls.hasHeader, ritCls.header, 1920, 1080, 0)
    check grid.cols == 12 and grid.rows == 10 and grid.cell > 50.0

    let wellLines = @[
      OcrLineBox(text: "Well of Souls", x: 540, y: 160, w: 180, h: 30),
      OcrLineBox(text: "+80 to maximum Life", x: 530, y: 400, w: 200, h: 24),
    ]
    let wellCls = classifyRewardsScreen(wellLines, 1080, 0)
    check wellCls.kind == "well" and wellCls.lines.len == 1
    let sr = rewardsWellSlotRect(wellCls.header, 1920, 1080)
    check sr.ok and sr.rect.w > 100 and sr.rect.h > 150
    var fakeFrame = newSeq[uint8](1920 * 1080 * 4)
    let slotJ = extractWellSlotJson(fakeFrame, 1920, 1080, wellCls.header)
    check slotJ["w"].getInt() == RsSlotDstW and slotJ["h"].getInt() == RsSlotDstH
    check decode(slotJ["bgraB64"].getStr()).len == RsSlotDstW * RsSlotDstH * 4
    # Truncated / out-of-bounds slot returns JNull safely
    check extractWellSlotJson(@[], 1920, 1080, wellCls.header).kind == JNull
    check extractWellSlotJson(fakeFrame, 1920, 1080, OcrLineBox(text: "Edge", x: 1910, y: 1070, w: 10, h: 10)).kind == JNull

    let remLines = @[
      OcrLineBox(text: "3x Exalted Orb", x: 180, y: 260, w: 180, h: 24),
      OcrLineBox(text: "2× Chaos Orb", x: 180, y: 300, w: 180, h: 24),
    ]
    check classifyRewardsScreen(remLines, 1080, 0).kind == "remnant"
    check classifyRewardsScreen(@[OcrLineBox(text: "Random HUD text", x: 100, y: 100, w: 100, h: 20)], 1080, 0).kind == "none"

    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let pnt = handleIpcRequest("POST", "/api/rewards-scan/painted", "{}", st, nil)
    check pnt.handled and gRewardsPainted
    let dry = handleIpcRequest("POST", "/api/rewards-scan/trigger", """{"dryRun":true}""", st, nil)
    check dry.handled and parseJson(dry.body)["kind"].getStr() == "none"
    let rcl = handleIpcRequest("POST", "/api/rewards-scan/close", "{}", st, nil)
    check rcl.handled and parseJson(rcl.body)["ok"].getBool()

    # ovRewards must never steal focus (non-focusable spec)
    check not specFor(ovRewards).focusable
    check not specFor(ovWhiteboard).focusable

  test "pob.damageSkills extraction, hotkey parser and NimBridgeJs v0.13.0 contracts":
    let measured = %*{
      "skills": [
        {"id": "low", "identity": {"skill_name": "Default Attack"}, "metrics": {"CombinedDPS": 0.5}},
        {"id": "s1", "identity": {"skill_name": "Lightning Arrow"}, "metrics": {"CombinedDPS": 42000.0}},
        {"id": "s2", "identity": {"skill_name": "Skeletal Arsonist", "is_minion": true}, "metrics": {"Minion.CombinedDPS": 85000.0, "CombinedDPS": 120.0}},
      ]
    }
    let outSk = extractDamageSkillsFromMeasured(measured)
    check outSk.len == 2
    check outSk[0]["id"].getStr() == "s2" and outSk[0]["dps"].getFloat() == 85000.0
    check outSk[1]["id"].getStr() == "s1" and outSk[1]["dps"].getFloat() == 42000.0

    let hk1 = parseHotkeyAccelerator("Ctrl+Shift+W")
    check hk1.valid and hk1.ctrl and hk1.shift and (not hk1.alt) and hk1.vk == int32(ord('W'))
    let hk2 = parseHotkeyAccelerator("Alt+F9")
    check hk2.valid and hk2.alt and (not hk2.ctrl) and hk2.vk == 0x78
    check not parseHotkeyAccelerator("").valid

    # IPC POST /api/pob/damage-skills returns cached JSON or clean POB2_MISSING
    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    gPobDamageSkillsCacheKey = ""
    gPobDamageSkillsCacheJson = ""
    let dsMiss = handleIpcRequest("POST", "/api/pob/damage-skills", """{"buildPath":""}""", st, nil)
    check dsMiss.handled and (not parseJson(dsMiss.body)["ok"].getBool()) and parseJson(dsMiss.body)["code"].getStr() == "POB2_MISSING"

    let tmpBuild = getTempDir() / "gde_ds_cache_test.xml"
    writeFile(tmpBuild, "<PathOfBuilding2/>")
    defer:
      gPobDamageSkillsCacheKey = ""
      gPobDamageSkillsCacheJson = ""
      try: removeFile(tmpBuild) except CatchableError: discard
    let mtime = getFileInfo(tmpBuild).lastWriteTime.toUnix()
    gPobDamageSkillsCacheKey = tmpBuild & "|" & $mtime & "|MAP|||"
    gPobDamageSkillsCacheJson = $(%*{"ok": true, "data": outSk})
    let dsHit = handleIpcRequest("POST", "/api/pob/damage-skills", $(%*{"buildPath": tmpBuild, "context": "MAP"}), st, nil)
    check dsHit.handled and parseJson(dsHit.body)["ok"].getBool() and parseJson(dsHit.body)["data"].len == 2

    check "bgraB64" in NimBridgeJs
    check "new Uint8Array(bin.length)" in NimBridgeJs
    check "atob(p.slot.bgraB64)" in NimBridgeJs
    check "/api/services/reminders" in NimBridgeJs
    check "/api/whiteboard/prefs" in NimBridgeJs
    check "/api/rewards-scan/painted" in NimBridgeJs
    check "Array.isArray(r) ? r : []" in NimBridgeJs
    check "/api/services/login-status" in NimBridgeJs

  test "services_client: FIPS SHA-256, OAuth PKCE flow, DPAPI token and IPC list/me/requests/vouch":
    check sha256Hex("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    let v1 = makeOAuthVerifier()
    let v2 = makeOAuthVerifier()
    check v1.len >= 40 and v1 != v2
    check oauthChallengeOf(v1) == sha256Base64Url(v1)
    check parseOAuthDoneState("https://guia-servicos.zahduk.workers.dev/oauth/done?state=AbCdEfGh1234") == "AbCdEfGh1234"
    check parseOAuthDoneState("http://guia-servicos.zahduk.workers.dev/oauth/done?state=AbCdEfGh1234") == ""
    check parseOAuthDoneState("https://evil.example/oauth/done?state=AbCdEfGh1234") == ""
    check parseOAuthDoneState("https://guia-servicos.zahduk.workers.dev/oauth/start?state=AbCdEfGh1234") == ""
    check parseOAuthDoneState("https://guia-servicos.zahduk.workers.dev/oauth/done?state=short") == ""

    let tmpDir = getTempDir() / "gde_svc_test_" & $int64(epochTime() * 1000.0)
    createDir(tmpDir)
    defer:
      gServicesHttpOverride = nil
      gServicesVouchHttpOverride = nil
      gVouchRemindersLoaded = false
      gVouchRemindersState = VouchReminderState()
      try: removeDir(tmpDir) except CatchableError: discard
    let fakeTok = "Tok_1234567890_ABCDEFGHIJ_klmn"
    check saveServicesToken(tmpDir, fakeTok)
    check loadServicesToken(tmpDir) == fakeTok
    clearServicesToken(tmpDir)
    check loadServicesToken(tmpDir) == ""

    let nowMs = int64(epochTime() * 1000.0)
    gServicesHttpOverride = proc(meth, path, body, bearer: string): HttpResponse =
      if meth == "GET" and path.startsWith("/v1/services"):
        return HttpResponse(statusCode: 200, body: """{"services":[{"id":55,"kind":"service","title":"Boss Carry","character":"CarrierEx"}],"at":1766760000000}""")
      if meth == "GET" and path == "/v1/me":
        return HttpResponse(statusCode: 200, body: """{"user":{"id":"999000111","name":"Tester"},"links":[],"services":[],"rep":null,"verifyUrl":null}""")
      if meth == "GET" and path == "/v1/requests":
        return HttpResponse(statusCode: 200, body: $(%*{"requests": [{"id": 777, "character": "CarrierEx", "title": "Boss Carry", "createdAt": nowMs - 1000, "vouched": false}]}))
      HttpResponse(statusCode: 404, body: """{"error":"not_found"}""")
    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let lRes = handleIpcRequest("POST", "/api/services/list", """{"league":"Standard","kind":"service","force":true}""", st, nil)
    check lRes.handled and parseJson(lRes.body)["ok"].getBool() and parseJson(lRes.body)["data"]["services"].len == 1
    let meRes = handleIpcRequest("GET", "/api/services/me", "", st, nil)
    check meRes.handled and parseJson(meRes.body)["ok"].getBool() and parseJson(meRes.body)["data"]["loggedIn"].getBool()
    let rqRes = handleIpcRequest("POST", "/api/services/requests", "{}", st, nil)
    check rqRes.handled and parseJson(rqRes.body)["ok"].getBool() and parseJson(rqRes.body)["data"].len == 1
    # Sync populated vouch reminder
    check parseJson(handleIpcRequest("GET", "/api/services/reminders", "", st, nil).body).len >= 1

  test "real Win32 HWND exstyles for ovRewards (click-through) and ovWhiteboard (toggle/mode)":
    proc isWinVisible(h: HWND): BOOL {.importc: "IsWindowVisible", stdcall, dynlib: "user32".}
    let prevPort = gOverlayPort
    gOverlayPort = 0 # avoid spawning WebView2 processes in unit test
    defer:
      destroyAllOverlays()
      gOverlayPort = prevPort
      gWhiteboardPlayMode = false

    showOverlay(ovRewards, closeOthers = false)
    let rHwnd = gOverlays[ovRewards].hwnd
    check rHwnd != nil
    let rEx = uint32(GetWindowLongW(rHwnd, GWL_EXSTYLE))
    check (rEx and WS_EX_TRANSPARENT) != 0'u32
    check (rEx and WS_EX_NOACTIVATE) != 0'u32
    check (rEx and WS_EX_LAYERED) != 0'u32
    check (rEx and WS_EX_TOPMOST) != 0'u32
    check isWinVisible(rHwnd) != 0
    hideOverlay(ovRewards)
    check isWinVisible(rHwnd) == 0

    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let t1 = handleIpcRequest("POST", "/api/whiteboard/toggle", "{}", st, nil)
    check t1.handled and parseJson(t1.body)["visible"].getBool()
    let wHwnd = gOverlays[ovWhiteboard].hwnd
    check wHwnd != nil and isWinVisible(wHwnd) != 0
    check (uint32(GetWindowLongW(wHwnd, GWL_EXSTYLE)) and WS_EX_TRANSPARENT) == 0'u32

    let pm = handleIpcRequest("POST", "/api/whiteboard/mode", """{"play":true}""", st, nil)
    check pm.handled and parseJson(pm.body)["play"].getBool()
    check (uint32(GetWindowLongW(wHwnd, GWL_EXSTYLE)) and WS_EX_TRANSPARENT) != 0'u32

    let t2 = handleIpcRequest("POST", "/api/whiteboard/toggle", "{}", st, nil)
    check t2.handled and (not parseJson(t2.body)["visible"].getBool())
    check isWinVisible(wHwnd) == 0

  test "real WinRT OCR PT-BR on 1920x1080 GDI frames (Ritual, Poco das Almas, Remnant)":
    proc ocrTextOutW(hdc: HDC, x, y: int32, lpString: WideCString, c: int32): int32 {.importc: "TextOutW", stdcall, dynlib: "gdi32".}
    proc ocrCreateDIBSection(hdc: HDC, pbmi: ptr BITMAPINFO, usage: UINT, ppvBits: ptr pointer, hSection: HANDLE, offset: DWORD): HBITMAP {.importc: "CreateDIBSection", stdcall, dynlib: "gdi32".}
    proc ocrGdiFlush(): BOOL {.importc: "GdiFlush", stdcall, dynlib: "gdi32".}
    proc makeFrame(lines: openArray[tuple[x, y: int32, text: string, size: int32]]): seq[uint8] =
      const W = 1920
      const H = 1080
      var bmi: BITMAPINFO
      bmi.bmiHeader.biSize = DWORD(sizeof(BITMAPINFOHEADER))
      bmi.bmiHeader.biWidth = W
      bmi.bmiHeader.biHeight = -H
      bmi.bmiHeader.biPlanes = 1
      bmi.bmiHeader.biBitCount = 32
      bmi.bmiHeader.biCompression = BI_RGB
      let scrDc = GetDC(nil)
      let memDc = CreateCompatibleDC(scrDc)
      var bits: pointer = nil
      let dib = ocrCreateDIBSection(memDc, addr bmi, DIB_RGB_COLORS, addr bits, nil, 0)
      doAssert dib != nil and bits != nil, "CreateDIBSection failed"
      let oldBmp = SelectObject(memDc, dib)
      var rc = RECT(left: 0, top: 0, right: W, bottom: H)
      let bgBrush = CreateSolidBrush(rgb(0'u8, 0'u8, 0'u8))
      discard FillRect(memDc, addr rc, bgBrush)
      discard SetBkMode(memDc, TRANSPARENT_BK)
      discard SetTextColor(memDc, rgb(255'u8, 255'u8, 255'u8))
      for item in lines:
        let font = CreateFontW(-item.size, 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 4, 0, newWideCString("Segoe UI"))
        let oldFont = SelectObject(memDc, font)
        let wt = newWideCString(item.text)
        var u16Len = 0'i32
        while uint16(wt[u16Len]) != 0'u16: inc u16Len
        discard ocrTextOutW(memDc, item.x, item.y, wt, u16Len)
        discard SelectObject(memDc, oldFont)
        discard DeleteObject(font)
      discard ocrGdiFlush()
      result = newSeq[uint8](W * H * 4)
      copyMem(addr result[0], bits, W * H * 4)
      discard DeleteObject(bgBrush)
      discard SelectObject(memDc, oldBmp)
      discard DeleteObject(dib)
      discard DeleteDC(memDc)
      discard ReleaseDC(nil, scrDc)

    let repoPub = currentSourcePath().parentDir().parentDir().parentDir() / "renderer" / "public"
    let fRit = makeFrame([(x: 540'i32, y: 180'i32, text: "FAVORES", size: 40'i32)])
    let rRit = analyzeRewardsCaptureBgra(fRit, 1920, 1080, "pt", repoPub)
    echo "    [OCR_PT] ritual kind=" & rRit["kind"].getStr() & " err=" & rRit["error"].getStr()
    check rRit["kind"].getStr() == "ritual"

    let fWell = makeFrame([
      (x: 500'i32, y: 180'i32, text: "Poço das Almas", size: 38'i32),
      (x: 470'i32, y: 420'i32, text: "+80 de Vida Máxima", size: 28'i32),
      (x: 470'i32, y: 470'i32, text: "+45% Resistência a Fogo", size: 28'i32),
    ])
    let rWell = analyzeRewardsCaptureBgra(fWell, 1920, 1080, "pt", repoPub)
    echo "    [OCR_PT] well kind=" & rWell["kind"].getStr() & " lines=" & $rWell["lines"].len & " hasSlot=" & $(rWell.hasKey("slot"))
    check rWell["kind"].getStr() == "well"
    check rWell.hasKey("slot") and rWell["slot"]["w"].getInt() == RsSlotDstW and rWell["slot"]["h"].getInt() == RsSlotDstH

    let fRem = makeFrame([
      (x: 180'i32, y: 190'i32, text: "Combinações", size: 36'i32),
      (x: 180'i32, y: 280'i32, text: "3x Orbe Exaltado", size: 28'i32),
      (x: 180'i32, y: 340'i32, text: "2x Orbe do Caos", size: 28'i32),
    ])
    let rRem = analyzeRewardsCaptureBgra(fRem, 1920, 1080, "pt", repoPub)
    echo "    [OCR_PT] remnant kind=" & rRem["kind"].getStr() & " lines=" & $rRem["lines"].len
    check rRem["kind"].getStr() == "remnant"
    check rRem["lines"].len >= 2

suite "Patrimony, Author Filters, Weighted Sum, Map Profit & Dynamic Build Filter":
  test "patrimony: account resolution, uncut gem, pricing, aggregation, cooldown and raw IPC state":
    let tmpDir = getTempDir() / "gde_pat_test_" & $int64(epochTime() * 1000.0)
    createDir(tmpDir)
    let cfgFp = appDataDir() / "config.json"
    let hadCfg = fileExists(cfgFp)
    let origCfg = if hadCfg: readFile(cfgFp) else: ""
    gPatrimonyDataDirOverride = tmpDir
    resetPatrimonyCache()
    defer:
      gPatrimonyDataDirOverride = ""
      gPatrimonySearchHook = nil
      gPatrimonyFetchHook = nil
      gPatrimonyPriceHook = nil
      resetPatrimonyCache()
      if hadCfg: writeFile(cfgFp, origCfg)
      elif fileExists(cfgFp):
        try: removeFile(cfgFp) except CatchableError: discard
      try: removeDir(tmpDir) except CatchableError: discard

    check cleanPatAccount("kbelludoo#7249") == "kbelludoo#7249"
    check cleanPatAccount("invalid-no-tag") == ""
    check cleanPatAccount("bad#12") == ""
    check resolvePatrimonyAccount(%*{"price": {"accountName": "kbelludoo#7249"}}, "Other#1111") == "kbelludoo#7249"
    check resolvePatrimonyAccount(%*{"price": {"accountName": ""}}, "Fallback#9999") == "Fallback#9999"

    let gemItem = %*{"name": "Uncut Skill Gem", "typeLine": "Uncut Skill Gem", "properties": [{"name": "Level", "values": [["20", 0]]}]}
    check uncutGemName(gemItem, "Uncut Skill Gem") == "Uncut Skill Gem (Level 20)"

    let pages = %*{
      "Currency": {
        "rates": {"exalted": 120.0},
        "lines": {
          "divine": {"name": "Divine Orb", "base": "", "value": 1.0},
          "exalted": {"name": "Exalted Orb", "base": "", "value": 0.008333}
        }
      },
      "UniqueArmours": {
        "rates": {"exalted": 120.0},
        "lines": {
          "kaom": {"name": "Kaom's Heart", "base": "Conqueror Plate", "value": 2.5}
        }
      }
    }
    let idx = buildPatrimonyPriceIndex(pages)
    check abs(idx.exPerDiv - 120.0) < 0.001

    let rawDiv = %*{"item": {"baseType": "Divine Orb", "typeLine": "Divine Orb", "stackSize": 3, "icon": "https://web.poecdn.com/div.png"}, "listing": {"stash": {"name": "Currency"}}}
    let rawUniq = %*{"item": {"name": "Kaom's Heart", "baseType": "Conqueror Plate", "rarity": "Unique", "frameType": 3}, "listing": {"stash": {"name": "Sell"}}}
    let l1 = readPatrimonyListing(rawDiv)
    let l2 = readPatrimonyListing(rawUniq)
    check l1.ok and l1.item.qty == 3 and l1.item.tab == "Currency"
    check l2.ok and l2.item.unique and l2.item.tab == "Sell"

    let agg = aggregatePatrimony(@[l1.item, l2.item], idx)
    check agg.len == 2
    let sAll = summarizePatrimony(agg)
    check abs(sAll.total - 5.5) < 0.01
    let sOff = summarizePatrimony(agg, @["Sell"])
    check abs(sOff.total - 3.0) < 0.01

    # Mock refresh + cooldown + set-tabs + IPC contract (NO "ok" key in state/set-tabs!)
    let nowMs = 1_790_000_000_000'i64
    gPatrimonyPriceHook = proc(league, category: string): tuple[ok: bool, data: JsonNode, error: string] =
      if category == "Currency":
        return (true, %*{"rates": {"exalted": 120.0}, "lines": {"div": {"name": "Divine Orb", "value": 1.0}}, "at": nowMs}, "")
      elif category == "UniqueArmours":
        return (true, %*{"rates": {"exalted": 120.0}, "lines": {"kaom": {"name": "Kaom's Heart", "base": "Conqueror Plate", "value": 2.5}}, "at": nowMs}, "")
      else:
        return (true, %*{"rates": {"exalted": 120.0}, "lines": newJObject(), "at": nowMs}, "")
    gPatrimonySearchHook = proc(league: string, query: JsonNode): tuple[ok: bool, status: int, id: string, total: int, resultIds: seq[string], error: string, retrySec: int] =
      if query["query"]["filters"].hasKey("type_filters"):
        let tf = query["query"]["filters"]["type_filters"]["filters"]
        if tf.hasKey("category") and tf["category"]["option"].getStr() == "currency":
          return (true, 200, "qid_cur", 1, @["id_div"], "", 0)
        return (true, 200, "qid_empty", 0, @[], "", 0)
      return (true, 200, "qid_all", 2, @["id_div", "id_uniq"], "", 0)
    gPatrimonyFetchHook = proc(ids: seq[string], queryId: string): tuple[ok: bool, status: int, results: seq[JsonNode], error: string, retrySec: int] =
      var outRes: seq[JsonNode] = @[]
      for id in ids:
        if id == "id_div": outRes.add(rawDiv)
        elif id == "id_uniq": outRes.add(rawUniq)
      (true, 200, outRes, "", 0)

    let refOk = refreshPatrimony(tmpDir, "kbelludoo#7249", "Standard", "", nowMs)
    check refOk["ok"].getBool()
    check refOk["data"]["account"].getStr() == "kbelludoo#7249"
    check not refOk["data"].hasKey("ok")
    check refOk["data"]["saved"]["items"].len == 2
    check refOk["data"]["saved"]["history"].len == 1

    # Cooldown 30 min blocks immediate second refresh
    let refCd = refreshPatrimony(tmpDir, "kbelludoo#7249", "Standard", "", nowMs + 60_000'i64)
    check (not refCd["ok"].getBool()) and refCd["code"].getStr() == "cooldown"

    # IPC state reads config.json price.accountName and returns raw state without "ok"
    createDir(appDataDir())
    writeFile(cfgFp, $(%*{"price": {"accountName": "kbelludoo#7249", "league": "Standard"}}))
    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let stRes = handleIpcRequest("GET", "/api/patrimony/state", "", st, nil)
    check stRes.handled
    let stJ = parseJson(stRes.body)
    check (not stJ.hasKey("ok"))
    check stJ["account"].getStr() == "kbelludoo#7249"
    check stJ["saved"]["items"].len == 2

    let tabRes = handleIpcRequest("POST", "/api/patrimony/set-tabs", """{"off":["Sell"]}""", st, nil)
    check tabRes.handled
    let tabJ = parseJson(tabRes.body)
    check (not tabJ.hasKey("ok"))
    check tabJ["saved"]["off"].len == 1 and tabJ["saved"]["off"][0].getStr() == "Sell"

    let cancelRes = handleIpcRequest("POST", "/api/patrimony/cancel", "{}", st, nil)
    check cancelRes.handled and parseJson(cancelRes.body)["ok"].getBool()
    check gPatrimonyCancelled

  test "author_filters: HTML parse, PoE2/private filter, Cloudflare/login, following match and allowlist IPC":
    let tmpDir = getTempDir() / "gde_authf_test_" & $int64(epochTime() * 1000.0)
    createDir(tmpDir)
    gAuthorDataDirOverride = tmpDir
    resetAuthorCache()
    defer:
      gAuthorDataDirOverride = ""
      gAuthorFetchHook = nil
      gAuthorWindowHook = nil
      resetAuthorCache()
      try: removeDir(tmpDir) except CatchableError: discard

    check decodeHtmlEntities("A &amp; B &#39;C&#39; &lt;2&gt;") == "A & B 'C' <2>"
    check parseAuthorDay("Dec 17, 2026 3:14 PM") == "2026-12-17"
    check authorTagsFor("Campanha Early PoE 2") == @["campaign", "early"]
    check authorTagsFor("Uber Endgame Maps") == @["uber", "endgame"]

    let sampleHtml = """
      <html><body><div class="item-filters-list-view">
        <div class="item-filter">
          <h3><a href="/item-filter/AbCd1234">Guia Endgame Maps &amp; Bosses</a></h3>
          <div class="item-filter-platform">PoE 2</div>
          <div class="followers"><span class="number">1,234</span></div>
          <div class="item-filter-custom-version">Version: 1.4</div>
          <div class="item-filter-last-update">Dec 17, 2026</div>
          <p class="item-filter-description">Filtro endgame completo</p>
        </div>
        <div class="item-filter">
          <h3><a href="/item-filter/EfGh5678">Guia Campanha</a></h3>
          <div class="item-filter-platform">Path of Exile 2</div>
          <div class="followers"><span class="number">900</span></div>
        </div>
        <div class="item-filter">
          <div class="corner-ribbon">Private</div>
          <h3><a href="/item-filter/Priv9999">Secret Filter</a></h3>
          <div class="item-filter-platform">PoE 2</div>
        </div>
        <div class="item-filter">
          <h3><a href="/item-filter/Poe1Only">Legacy Filter</a></h3>
          <div class="item-filter-platform">PoE 1</div>
        </div>
      </div></body></html>"""
    let parsed = parseAuthorProfileHtml(sampleHtml)
    check parsed.ok and parsed.filters.len == 2
    check parsed.filters[0]["id"].getStr() == "EfGh5678" # campaign sorts before endgame
    check parsed.filters[1]["name"].getStr() == "Guia Endgame Maps & Bosses"
    check parsed.filters[1]["followers"].getInt() == 1234
    check parsed.filters[1]["version"].getStr() == "1.4"
    check parsed.filters[1]["updatedAt"].getStr() == "2026-12-17"

    let cf = parseAuthorProfileHtml("<html><head><title>Just a moment...</title></head><body>_cf_chl_opt</body></html>")
    check (not cf.ok) and cf.error == "blocked"
    let lg = parseAuthorProfileHtml("<html><body><form action=\"/login\">You must log in</form></body></html>")
    check (not lg.ok) and lg.error == "login"

    let onlineList = @[LootFilterInfo(name: "Guia Campanha", path: "C:\\OnlineFilters\\camp.filter", isOnline: true)]
    let joined = withFollowingAuthorFilters(parsed.filters, onlineList)
    check joined[0]["file"].getStr() == "camp.filter"
    check joined[1]["file"].kind == JNull

    # IPC force fetch + open allowlist check
    var openedUrl = ""
    gAuthorFetchHook = proc(cookie: string): tuple[ok: bool, html, error: string] =
      (true, sampleHtml, "")
    gAuthorWindowHook = proc(action, urlOrId: string): tuple[ok: bool, error: string] =
      openedUrl = urlOrId
      (true, "")

    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let listRes = handleIpcRequest("POST", "/api/lootfilter/author-list", """{"mode":"force"}""", st, nil)
    check listRes.handled
    let listJ = parseJson(listRes.body)
    check listJ.hasKey("filters") and listJ["filters"].len == 2

    let badOpen = handleIpcRequest("POST", "/api/lootfilter/author-open", """{"id":"Evil9999"}""", st, nil)
    check badOpen.handled and parseJson(badOpen.body)["error"].getStr() == "invalid"
    check openedUrl == ""

    let okOpen = handleIpcRequest("POST", "/api/lootfilter/author-open", """{"id":"EfGh5678"}""", st, nil)
    check okOpen.handled and parseJson(okOpen.body).hasKey("filters")
    check openedUrl == "https://www.pathofexile.com/item-filter/EfGh5678"

  test "weighted sum trade2 query generation and UI checkbox (zero innerHTML)":
    let item = parseItemText("Item Class: Rings\nRarity: Rare\nDoom Loop\nAmethyst Ring\n--------\nItem Level: 78\n--------\n+80 to maximum Life\n+35% to Fire Resistance\n+1 to Level of all Minion Skills\n")
    let mods = @[
      MatchedMod(text: "+80 to maximum Life", statId: "explicit.stat_life", value: 80.0, hasNumber: true, enabled: false),
      MatchedMod(text: "+35% to Fire Resistance", statId: "explicit.stat_fire", value: 35.0, hasNumber: true, enabled: false),
      MatchedMod(text: "+1 to Level of all Minion Skills", statId: "explicit.stat_minion", value: 1.0, hasNumber: true, enabled: false),
    ]
    let wq = buildWeightedSumTradeQuery(item, mods, 80)
    let sg = wq["query"]["stats"][0]
    check sg["type"].getStr() == "weight"
    check sg["filters"].len == 3
    # expected total = 80*1.0 + 35*1.2 + 1*35.0 = 157.0 -> 80% = 125
    check sg["value"]["min"].getInt() == 125
    check wq["sort"]["statgroup.0"].getStr() == "desc"
    check "chkWeighted" in ScreenScanHtmlPage
    check "innerHTML" notin ScreenScanHtmlPage

    # Verify IPC POST /api/trade/custom-search sends type:"weight" via tradeHttpOverride (100% offline)
    var sawWeightedBody = ""
    tradeGate = RateGate()
    tradeHttpOverride = proc(meth, host, path, headers, body: string, timeoutMs: int32): HttpResponse =
      if meth == "POST":
        sawWeightedBody = body
        return HttpResponse(statusCode: 200, body: """{"id":"wsearch1","total":4,"result":["id1"]}""")
      return HttpResponse(statusCode: 200, body: """{"result":[{"listing":{"price":{"amount":5,"currency":"exalted"},"account":{"name":"S1"},"whisper":"@S1 hi"}}]}""")
    defer:
      tradeHttpOverride = nil
      tradeGate = RateGate()
    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan(), lastItem: item)
    let wRes = handleIpcRequest("POST", "/api/trade/custom-search", $(%*{
      "pct": 80,
      "weighted": true,
      "mods": [
        {"text": "+80 to maximum Life", "statId": "explicit.stat_life", "value": 80.0, "hasNumber": true, "enabled": true},
        {"text": "+35% to Fire Resistance", "statId": "explicit.stat_fire", "value": 35.0, "hasNumber": true, "enabled": true}
      ]
    }), st, nil)
    check wRes.handled
    let wJ = parseJson(wRes.body)
    check wJ["ok"].getBool() and wJ["weighted"].getBool()
    check "\"type\":\"weight\"" in sawWeightedBody

  test "map profit auto-snapshot: per-map lootEx, CSV export and IPC toggle":
    var tel = initTelemetry(1000'u64)
    check tel.autoSnapshotEnabled
    tel.onArea("Map01", "Crypt Map", 79, false, 1000'u64, 100.0)
    let s0 = tel.recordMapAutoSnapshot(10.0, 2000'u64) # baseline
    check s0.recorded and abs(s0.deltaEx - 0.0) < 0.001
    let sDeb = tel.recordMapAutoSnapshot(55.0, 4000'u64) # debounced (< 8s)
    check not sDeb.recorded
    let s1 = tel.recordMapAutoSnapshot(55.0, 12000'u64) # +45 Ex looted
    check s1.recorded and abs(s1.deltaEx - 45.0) < 0.001
    tel.onArea("Hideout", "Hideout", 1, true, 61000'u64, 100.0)
    check tel.mapsCompleted == 1
    check abs(tel.lastMapLootEx - 45.0) < 0.001
    check abs(tel.recentZones[0].lootEx - 45.0) < 0.001
    let csv = telemetryHistoryCsv(tel)
    check "area_id,name,level,duration_sec,deaths,is_town,loot_ex" in csv
    check "45.0" in csv

    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let tOff = handleIpcRequest("POST", "/api/poe2/telemetry/auto-snapshot", """{"enabled":false}""", st, nil)
    check tOff.handled and (not parseJson(tOff.body)["autoSnapshotEnabled"].getBool())
    let tOn = handleIpcRequest("POST", "/api/poe2/telemetry/auto-snapshot", """{"enabled":true}""", st, nil)
    check tOn.handled and parseJson(tOn.body)["autoSnapshotEnabled"].getBool()

  test "dynamic build loot filter: Minion/ES vs Bow/EV rules, idempotent hash, backup and IPC":
    let tmpFilter = getTempDir() / "gde_bflt_dir_" & $int64(epochTime() * 1000.0)
    let tmpData = getTempDir() / "gde_bflt_data_" & $int64(epochTime() * 1000.0)
    let tmpFollow = tmpData / "follow"
    createDir(tmpFilter)
    createDir(tmpData)
    createDir(tmpFollow)
    gBuildFilterDirOverride = tmpFilter
    gBuildFilterDataDirOverride = tmpData
    gBuildFilterFollowDirOverride = tmpFollow
    defer:
      gBuildFilterDirOverride = ""
      gBuildFilterDataDirOverride = ""
      gBuildFilterFollowDirOverride = ""
      try: removeDir(tmpFilter) except CatchableError: discard
      try: removeDir(tmpData) except CatchableError: discard

    # 1) Safety: reject Uniques, generic slots and "(Level N)" inside BaseType ==
    check isSafeEconomyBaseType("Omen of Whittling", "Omens")
    check isSafeEconomyBaseType("Soul Core of Tacati", "SoulCores")
    check isSafeEconomyBaseType("Divine Orb", "Currency")
    check not isSafeEconomyBaseType("Headhunter", "UniqueAccessories")
    check not isSafeEconomyBaseType("Uncut Skill Gem (Level 20)", "UncutGems")
    check not isSafeEconomyBaseType("Ring", "Currency")
    check not isValidUniqueBase("Ring")
    check isValidUniqueBase("Pearl Ring")

    # 2) Multi-stage follow extras: current (3.1) + next stages (4.1)
    writeFile(tmpData / "config.json", $(%*{"follow": {"activeId": "sw_test"}, "character": {"level": 85}}))
    writeFile(tmpFollow / "sw_test.json", $(%*{
      "name": "Minion Army Spirit Walker",
      "className": "Huntress",
      "stages": [
        {
          "id": "3.1", "level": 55, "title": "Early Mapping",
          "items": [
            {"slot": "weapon", "rarity": "unique", "name": "Tyranny's Grip", "base": "Ironhead Spear"},
            {"slot": "offhand", "rarity": "rare", "name": "Budget", "base": "", "mods": ["+100 to Spirit", "Minions deal 40% increased Damage"]}
          ],
          "gems": [{"label": "Main", "gems": [{"name": "Skeletal Arsonist", "support": false}]}]
        },
        {
          "id": "4.1", "level": 90, "title": "Mid CI",
          "items": [
            {"slot": "weapon", "rarity": "unique", "name": "Trenchtimbre", "base": "Spiked Club"},
            {"slot": "ring1", "rarity": "unique", "name": "Evergrasping Ring", "base": "Pearl Ring"},
            {"slot": "ring2", "rarity": "unique", "name": "Kalandra's Touch", "base": "Ring"},
            {"slot": "charm1", "rarity": "unique", "name": "Nascent Hope", "base": "Thawing Charm"}
          ],
          "gems": []
        }
      ]
    }))
    let extras = readActiveFollowExtras(tmpData, 85)
    check extras.found
    check "Ironhead Spear" in extras.nextUniqueBases
    check "Spiked Club" in extras.nextUniqueBases
    check "Pearl Ring" in extras.nextUniqueBases
    check "Thawing Charm" in extras.nextUniqueBases
    check "Ring" notin extras.nextUniqueBases # generic invalid BaseType dropped
    check extras.hasPendingSpiritGems

    let minionBuild = AdvisorBuildState(
      found: true,
      buildName: "Minion Army Spirit Walker",
      className: "Huntress",
      stageTitle: "3.1 Early Mapping",
      stageLevel: 55,
      items: @[
        AdvisorBuildItem(slot: "offhand", name: "Budget", base: "", rarity: "rare", mods: @["+100 to Spirit", "Minions deal 40% increased Damage"]),
      ]
    )
    let profMin = extractBuildFilterProfile(minionBuild, defaultTreePlan(), 85, extras)
    check profMin.preferEs
    check "Sceptres" in profMin.weaponClasses
    check "Spears" in profMin.weaponClasses
    check "Pearl Ring" in profMin.uniqueBases
    check "Thawing Charm" in profMin.uniqueBases
    check "Prismatic Ring" in profMin.jewelleryBases
    check "Solar Amulet" in profMin.jewelleryBases

    var basePrices = initTable[string, float]()
    basePrices["Omen of Whittling"] = 85.0
    basePrices["Soul Core of Tacati"] = 12.0
    basePrices["divine orb"] = 120.0 # lowercase duplicate must not repeat or hide
    basePrices["vaal orb"] = 0.3 # essential currency below floor must NOT be hidden
    basePrices["Headhunter"] = 9999.0 # must NOT enter BaseType ==
    basePrices["Uncut Skill Gem (Level 20)"] = 50.0 # must NOT enter BaseType ==
    let histNode = %*{"items": [
      {"n": "Iron Rune", "c": "Runes", "p": 0.2},
      {"n": "Storm Rune", "c": "Runes", "p": 3.5},
      {"n": "Evergrasping Ring", "c": "UniqueAccessories", "p": 500.0}
    ]}
    let merged = mergeEconomyHistoryPrices(basePrices, histNode)
    check merged.histCount == 2
    check merged.prices.hasKey("Iron Rune") and merged.prices.hasKey("Storm Rune")
    check not merged.prices.hasKey("Headhunter")
    check not merged.prices.hasKey("Evergrasping Ring")
    check not merged.prices.hasKey("Uncut Skill Gem (Level 20)")

    var cfg = defaultBuildFilterConfig()
    cfg.minExalted = 1.0
    cfg.strictMode = true
    let r1 = syncBuildLootFilter(tmpData, tmpFilter, profMin, merged.prices, cfg, "test")
    check r1["ok"].getBool() and r1["changed"].getBool()
    check r1["reloadHotkey"].getStr() == "Alt+Shift+F"
    let fltTxt = readFile(tmpFilter / BuildFilterFileName)
    check "Pearl Ring" in fltTxt
    check "Ironhead Spear" in fltTxt
    check "Sceptres" in fltTxt
    check "Omen of Whittling" in fltTxt
    check "Storm Rune" in fltTxt
    check "Headhunter" notin fltTxt
    check "Uncut Skill Gem (Level 20)" notin fltTxt
    check "BaseEnergyShield > 0" in fltTxt
    check "Hide # Armadura pura fora da build (ES/EV)" in fltTxt
    check "Hide # Currency / itens abaixo do piso (1.0 Ex)" in fltTxt
    check "\"Iron Rune\"" in fltTxt # below 1.0 Ex hidden in strictMode
    check "\"divine orb\"" notin fltTxt # lowercase dup eliminated
    check "\"vaal orb\"" notin fltTxt # essential currency never hidden
    check "UnidentifiedItemTier >= 2" in fltTxt
    check "Hide # Armas fora da build" in fltTxt
    check "Bows" in fltTxt

    # Second sync with same inputs must NOT rewrite
    let r2 = syncBuildLootFilter(tmpData, tmpFilter, profMin, merged.prices, cfg, "test")
    check r2["ok"].getBool() and (not r2["changed"].getBool())

    # Switching to Bow build updates filter and writes .bak
    let bowBuild = AdvisorBuildState(found: true, buildName: "Lightning Arrow Deadeye", className: "Ranger", stageTitle: "Endgame", stageLevel: 90)
    let profBow = extractBuildFilterProfile(bowBuild, defaultTreePlan(), 90)
    check "Bows" in profBow.weaponClasses
    check profBow.minWaystoneTier == 13
    let r3 = syncBuildLootFilter(tmpData, tmpFilter, profBow, merged.prices, cfg, "switch")
    check r3["ok"].getBool() and r3["changed"].getBool()
    check fileExists(tmpFilter / (BuildFilterFileName & ".bak"))

    var st = OverlayState(cfg: defaultConfig(), obsPort: 0, treePlan: defaultTreePlan())
    let bs = handleIpcRequest("GET", "/api/lootfilter/build-status", "", st, nil)
    check bs.handled and parseJson(bs.body)["ok"].getBool() and parseJson(bs.body)["reloadCommand"].getStr() == "/itemfilter GuiaDoExilado_Build"
    check parseJson(bs.body)["reloadHotkey"].getStr() == "Alt+Shift+F"
    let bSync = handleIpcRequest("POST", "/api/lootfilter/build-sync", """{"strictMode":true,"minExalted":2.5,"applyChat":false}""", st, nil)
    check bSync.handled and parseJson(bSync.body)["ok"].getBool()

    # Toast in ScreenScanHtmlPage (click-through, zero innerHTML)
    check "lootfilter:build-updated" in ScreenScanHtmlPage
    check "lootfilter:build-toast" in ScreenScanHtmlPage
    check "showToastMsg" in ScreenScanHtmlPage
    check "innerHTML" notin ScreenScanHtmlPage

  test "tactical kit embedded in shell, 100% PT-BR and zero innerHTML":
    for sink in ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write"]:
      check sink notin Poe2KitHtmlPage
      check sink notin BossAlertHtmlPage
    for lbl in [
      "Kit Tático do Exilado", "Pedras de Caminho", "Vender e Banco", "Comparar itens",
      "Filtro da Build", "Provas", "Espírito e Gemas", "Chefes", "Artesanato 2.0 e Alva",
      "Sessão e Lucro", "INVIÁVEL", "SEGURO", "ÁPICE", "embed",
      "/api/lootfilter/build-status", "/api/lootfilter/build-sync",
      "/api/lootfilter/build-reload", "/api/poe2/telemetry/export",
      "/api/poe2/ai/compare", "data-tab=\"compare\"", "id=\"itemA\"", "id=\"itemB\"",
      "id=\"compareNow\"", "id=\"priceCandidate\"", "id=\"sessionSummary\"",
      "function kitVisible()", "(b.areaId || '')"
    ]:
      check lbl in Poe2KitHtmlPage
    check "Alerta de Chefe" in BossAlertHtmlPage
    check "Resistência recomendada:" in BossAlertHtmlPage
    check "ÁPICE" in BossAlertHtmlPage

    let wsPt = analyzeWaystoneText("Item Class: Waystone\n--------\nWaystone Tier: 15\n--------\nMonsters reflect 10% of Physical Damage\n", "all")
    check wsPt["verdict"].getStr() == "BRICK"
    check wsPt["mods"][0]["label"].getStr() == "Reflexão de Dano"
    check getTrialsGuideJson()["sekhemas"]["relicPriority"][0].getStr().startsWith("Resistência à Honra")
    check bossAlertForArea("g1_12")["bossName"].getStr().startsWith("Rei nas Névoas")
    check bossAlertForArea("g2_13")["bossName"].getStr() == "Prova dos Sekhemas"
    check "Tamanho dos Grupos" in $analyzeTabletText("Item Class: Tablet\nRitual Precursor Tablet\n--------\nUses Remaining: 8\n10% increased Monster Pack Size\n")

    # Embedded in main shell sidebar (no floating #nim-kit-btn)
    check "nim-kit-btn" notin NimBridgeJs
    check "nim-kit-nav" in NimBridgeJs
    check "nim-kit-host" in NimBridgeJs
    check "/poe2-kit?t=" in NimBridgeJs
    check "&embed=1" in NimBridgeJs
    check "poe2:open-kit" in NimBridgeJs
    check "Kit Tático" in NimBridgeJs
