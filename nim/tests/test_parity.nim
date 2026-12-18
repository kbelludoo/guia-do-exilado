## Parity integration tests covering EventBus, Zoom, all 16 OverlayKinds,
## LootFilter editor, Follow stage updates, Files export, and IPC endpoints.

import std/[unittest, json, os, strutils, net]
import ../src/[win32, overlay_windows, lootfilter, ipc_handlers, overlay_ui, config, tree_overlay, obs_server, pob_lua_host, live_search, trade_auth]

suite "Proportional Zoom & Overlay Specs (16 secondary overlays)":
  test "overlayZoom matches main/src/windowing/zoom.cjs formula":
    check abs(overlayZoom(1080, 1.0) - 0.69696) < 0.0001
    check abs(overlayZoom(1440, 1.0) - ((1440.0 / 1080.0) * 0.69696)) < 0.0001
    check abs(overlayZoom(2160, 1.0) - ((2160.0 / 1080.0) * 0.69696)) < 0.0001
    check hudBaseSize("panel") == (440'i32, 360'i32)
    check hudBaseSize("bar") == (940'i32, 300'i32)

  test "all 16 OverlayKind hashes map cleanly":
    var count = 0
    for k in OverlayKind:
      let sp = specFor(k)
      check sp.hash.len > 0
      check sp.defaultW > 0 and sp.defaultH > 0
      let pk = parseOverlayKind($k)
      check pk.ok and pk.kind == k
      inc count
    check count == 16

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

    # Check GET /?key=test serves ObsMirrorHtmlPage (rrweb replayer)
    let cMirror = newSocket()
    cMirror.connect("127.0.0.1", Port(srv.port))
    cMirror.send("GET /?key=test HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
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
    cJs.send("GET /obs-api/rrweb.js HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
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
    cSse.send("GET /obs-api/events HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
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
