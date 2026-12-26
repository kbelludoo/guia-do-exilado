## Parity integration tests covering EventBus, Zoom, all 16 OverlayKinds,
## LootFilter editor, Follow stage updates, Files export, and IPC endpoints.

import std/[unittest, json, os, strutils, net, base64, times, atomics]
import ../src/[win32, overlay_windows, lootfilter, ipc_handlers, overlay_ui, config, tree_overlay, obs_server, pob_lua_host, live_search, trade_auth, trade_client]
import ../src/[inflate_pure, lua_table, pob_build_xml, poe2_tactical, page_scraper, pob_evaluator, updater, client_log, screen_scan_ui, item_parser, webui_server]

suite "Proportional Zoom & Overlay Specs (16 secondary overlays)":
  test "overlayZoom matches main/src/windowing/zoom.cjs formula":
    check abs(overlayZoom(1080, 1.0) - 0.69696) < 0.0001
    check abs(overlayZoom(1440, 1.0) - ((1440.0 / 1080.0) * 0.69696)) < 0.0001
    check abs(overlayZoom(2160, 1.0) - ((2160.0 / 1080.0) * 0.69696)) < 0.0001
    check hudBaseSize("panel") == (440'i32, 360'i32)
    check hudBaseSize("bar") == (940'i32, 300'i32)

  test "all 19 OverlayKind hashes map cleanly (16 official + 2 PoE 2 Tactical + 1 ScreenScan)":
    var count = 0
    for k in OverlayKind:
      let sp = specFor(k)
      check sp.hash.len > 0
      check sp.defaultW > 0 and sp.defaultH > 0
      let pk = parseOverlayKind($k)
      check pk.ok and pk.kind == k
      inc count
    check count == 19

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
