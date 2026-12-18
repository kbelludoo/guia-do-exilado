## Complete IPC EventBus and backend handlers matching all 28 namespaces (209 methods/channels)
## of main/src/preload.cjs for Guia do Exilado Nim + WebView2.

import std/[os, strutils, json, times, tables]
import win32, config, campaign, item_parser, trade_client, pob_bridge, pob_lua_host, trade_auth
import lootfilter, live_search, tree_overlay, overlay_ui, overlay_windows

type
  BusEvent* = object
    id*: int64
    channel*: string
    payloadJson*: string

var
  gEventSeq*: int64 = 0
  gEventLog*: seq[BusEvent]
  gKeyCapture*: bool = false
  gLastWhisperMs*: uint64 = 0
  gLastFollowStateJson*: string = "{}"
  gLastWidgetsStateJson*: string = "{}"
  gLastMacroItemsJson*: string = "[]"
  gFollowStoppedFlag*: bool = false
  gTradeAuthLoggedIn*: bool = false
  gTradeAuthAccount*: string = ""
  gLiveDismissed*: seq[string]
  gPobPresetsCache*: seq[string]
  gOnOpenMainRequested*: proc() = nil
  gOnHudCommandRequested*: proc(cmdJson: string) = nil
  gOnObsAppEvent*: proc(layerName, payloadJson: string) = nil
  gOnCookieProbe*: proc() = nil
  gOnAppConfigChanged*: proc(cfgJson: string) = nil

const
  MaxBusEvents = 256
  WhisperCooldownMs = 3000'u64

proc pushEvent*(channel: string, payloadJson = "null") =
  inc gEventSeq
  gEventLog.add(BusEvent(id: gEventSeq, channel: channel, payloadJson: payloadJson))
  if gEventLog.len > MaxBusEvents:
    gEventLog = gEventLog[(gEventLog.len - MaxBusEvents) .. ^1]

proc eventsSinceJson*(sinceId: int64): string =
  var arr = newJArray()
  for ev in gEventLog:
    if ev.id > sinceId:
      var pNode: JsonNode
      try: pNode = parseJson(ev.payloadJson)
      except CatchableError: pNode = newJNull()
      arr.add(%*{"id": ev.id, "ch": ev.channel, "data": pNode})
  $(%*{"seq": gEventSeq, "events": arr})

proc appDataDir*(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0: ad / "guia-do-exilado"
  else: getAppDir()

proc exportsDir*(): string =
  let up = getEnv("USERPROFILE")
  if up.len > 0: up / "Documents" / "Guia do Exilado"
  else: getAppDir() / "exports"

proc sanitizeExportName(raw: string): string =
  var s = raw.strip()
  if s.len == 0: s = "campanhas-poe2.csv"
  var outS = ""
  for ch in s:
    if ch in {'\\', '/', ':', '*', '?', '"', '<', '>', '|'}: outS.add('_')
    else: outS.add(ch)
  while outS.startsWith("."): outS = outS[1 .. ^1]
  let low = outS.toLowerAscii()
  if not (low.endsWith(".csv") or low.endsWith(".json")):
    outS = "campanhas-poe2.csv"
  outS

proc sendWhisperSafe*(text: string): string =
  let line = text.splitLines()[0].strip()
  if not line.startsWith("@") or ' ' notin line or line.len > 256:
    return "busy"
  let nowMs = GetTickCount64()
  if nowMs - gLastWhisperMs < WhisperCooldownMs:
    return "busy"
  gLastWhisperMs = nowMs
  if not isPoe2Focused():
    gLastWhisperMs = 0
    return "failed"
  if sendChatLine(line): "sent"
  else:
    gLastWhisperMs = 0
    "failed"

proc urlEnc(s: string): string =
  const Hex = "0123456789ABCDEF"
  for ch in s:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '-', '_', '.', '~'}:
      result.add(ch)
    elif ch == ' ':
      result.add("%20")
    else:
      let b = uint8(ord(ch))
      result.add('%'); result.add(Hex[int(b shr 4)]); result.add(Hex[int(b and 0xF)])

proc tradeHost(lang: string): string =
  discard lang
  "www.pathofexile.com"

proc loadLiveStateJson*(st: OverlayState): string =
  var sArr = newJArray()
  var fArr = newJArray()
  for e in st.liveEntries:
    sArr.add(%*{
      "id": $e.uid,
      "name": if e.info.searchId.len > 0: e.info.searchId else: e.info.league,
      "league": e.info.league,
      "searchId": e.info.searchId,
      "status": if e.active: "active" else: (if e.status.len > 0: e.status else: "paused"),
      "hits": e.hitsReceived,
      "expiresAt": 0,
      "maxPrice": newJNull(),
    })
    for h in e.recentHits:
      if h.id in gLiveDismissed: continue
      fArr.add(%*{
        "key": h.id,
        "searchId": $e.uid,
        "searchName": e.info.searchId,
        "name": h.name,
        "typeLine": h.name,
        "rarity": "Rare",
        "icon": "",
        "ilvl": 0,
        "price": if h.price.len > 0: %*{"amount": 1, "currency": h.price, "text": h.price, "image": ""} else: newJNull(),
        "online": true,
        "canTravel": false,
        "canWhisper": h.whisper.len > 0,
      })
  $(%*{"searches": sArr, "found": fArr, "max": 10, "runMs": 7200000, "warnMs": 300000})

proc findActiveFollowFile*(): string =
  let fDir = appDataDir() / "follow"
  let cfgFp = appDataDir() / "config.json"
  if fileExists(cfgFp):
    try:
      let cj = parseFile(cfgFp)
      let aid = cj{"follow"}{"activeId"}.getStr("")
      if aid.len > 0 and fileExists(fDir / (aid & ".json")):
        return fDir / (aid & ".json")
    except CatchableError: discard
  if dirExists(fDir):
    var bestFile = ""
    var bestTime = 0'i64
    for kind, path in walkDir(fDir):
      if kind == pcFile and path.endsWith(".json"):
        try:
          let mt = toUnix(getLastModificationTime(path))
          if mt >= bestTime:
            bestTime = mt
            bestFile = path
        except CatchableError:
          if bestFile.len == 0: bestFile = path
    return bestFile
  ""

proc updateActiveFollowStage*(stageId: string, setSkip: bool, skipped: bool, setLevel: bool, levelNode: JsonNode): string =
  let fp = findActiveFollowFile()
  if fp.len == 0 or not fileExists(fp):
    return """{"ok":true,"data":null}"""
  try:
    var j = parseFile(fp)
    if j.hasKey("stages") and j["stages"].kind == JArray:
      for i in 0 ..< j["stages"].len:
        if j["stages"][i]{"id"}.getStr("") == stageId:
          if setSkip: j["stages"][i]["skipped"] = %skipped
          if setLevel: j["stages"][i]["userLevel"] = levelNode
          break
      writeFile(fp, $j)
      let outS = """{"ok":true,"data":""" & $j & "}"
      pushEvent("follow:changed", $j)
      return outS
  except CatchableError:
    discard
  """{"ok":false,"error":"invalid"}"""

proc detectItemSlot(text: string): string =
  let low = text.toLowerAscii()
  if "boots" in low or "botas" in low: "Boots"
  elif "gloves" in low or "luvas" in low: "Gloves"
  elif "helmet" in low or "elmo" in low or "helm" in low: "Helmet"
  elif "body armour" in low or "peitoral" in low or "armadura" in low: "Body Armour"
  elif "belt" in low or "cinto" in low: "Belt"
  elif "ring" in low or "anel" in low: "Ring 1"
  elif "amulet" in low or "amuleto" in low: "Amulet"
  elif "shield" in low or "escudo" in low or "focus" in low or "foco" in low or "quiver" in low or "aljava" in low: "Weapon 2"
  else: "Weapon 1"

proc handleIpcRequest*(meth, urlPath, reqBody: string, st: var OverlayState,
                       treeToFollow: proc(tp: TreePlan, idStr: string): JsonNode): tuple[handled: bool, status: string, body: string] =
  let okTrue = """{"ok":true}"""

  # ---- EventBus ----
  if meth == "GET" and urlPath.startsWith("/api/events"):
    var sinceId = 0'i64
    let qPos = urlPath.find("since=")
    if qPos >= 0:
      try: sinceId = parseBiggestInt(urlPath[qPos + 6 .. ^1].split('&')[0])
      except CatchableError: discard
    return (true, "200 OK", eventsSinceJson(sinceId))

  # ---- Files / Exports ----
  if meth == "POST" and urlPath == "/api/files/save-export":
    try:
      let j = parseJson(reqBody)
      let dir = exportsDir()
      createDir(dir)
      let safe = sanitizeExportName(j{"fileName"}.getStr("campanhas-poe2.csv"))
      let content = j{"content"}.getStr("")
      let bom = if safe.toLowerAscii().endsWith(".csv"): "\xEF\xBB\xBF" else: ""
      let full = dir / safe
      writeFile(full, bom & content)
      return (true, "200 OK", $(%*{"ok": true, "path": full}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/files/open-exports":
    let dir = exportsDir()
    try: createDir(dir) except CatchableError: discard
    discard ShellExecuteW(nil, newWideCString("open"), newWideCString(dir), nil, nil, SW_SHOW)
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/files/open-item-log":
    let dir = appDataDir()
    discard ShellExecuteW(nil, newWideCString("open"), newWideCString(dir), nil, nil, SW_SHOW)
    return (true, "200 OK", okTrue)

  # ---- Channel / Update / OBS / Log / Env / Anoints ----
  if meth == "GET" and urlPath == "/api/channel/get":
    return (true, "200 OK", """{"active":false,"creator":null,"creators":[]}""")
  if meth == "POST" and urlPath == "/api/channel/refresh":
    let res = """{"active":false,"creator":null,"creators":[]}"""
    pushEvent("channel:status", res)
    return (true, "200 OK", res)
  if meth == "GET" and urlPath == "/api/update/get":
    return (true, "200 OK", """{"available":false,"version":"0.9.4-nim.6","state":"up-to-date"}""")
  if meth == "POST" and urlPath == "/api/update/check":
    let res = """{"available":false,"version":"0.9.4-nim.6","state":"up-to-date"}"""
    pushEvent("update:status", res)
    return (true, "200 OK", res)
  if meth == "POST" and urlPath == "/api/update/install":
    return (true, "200 OK", """{"ok":false,"error":"up-to-date"}""")
  if meth == "GET" and urlPath == "/api/obs/status":
    return (true, "200 OK", $(%*{"running": (st.obsPort > 0), "port": st.obsPort}))
  if meth == "POST" and urlPath == "/api/obs/app-event":
    try:
      let j = parseJson(reqBody)
      let lname = j{"name"}.getStr("main")
      let evJson = if j.hasKey("event"): $j["event"] else: reqBody
      if gOnObsAppEvent != nil: gOnObsAppEvent(lname, evJson)
    except CatchableError:
      if gOnObsAppEvent != nil: gOnObsAppEvent("main", reqBody)
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/env/key-capture":
    try:
      let j = parseJson(reqBody)
      gKeyCapture = j{"on"}.getBool(false)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/log/pick":
    let picked = openFileDialog(gOvMainHwndRef, "Selecionar Client.txt do PoE 2",
      [("Client.txt (*.txt)", "*.txt"), ("Todos (*.*)", "*.*")])
    if picked.len > 0:
      st.cfg.clientLogPath = picked
      saveConfig(st.cfg, st.repoRoot)
      pushEvent("log:event", $(%*{"type": "status", "ok": true, "file": picked}))
      return (true, "200 OK", $(%*{"ok": true, "file": picked}))
    return (true, "200 OK", """{"ok":false,"file":null}""")
  if meth == "POST" and urlPath == "/api/anoints/search":
    try:
      let j = parseJson(reqBody)
      let txt = j{"text"}.getStr("")
      if txt.len > 0: discard setClipboardUtf8(txt)
      if txt.len > 0 and isPoe2Focused(): discard sendCtrlFAndPaste(txt)
    except CatchableError: discard
    return (true, "200 OK", """{"ok":true}""")

  # ---- Overlay Window Controls (16 secondary overlays) ----
  if meth == "POST" and urlPath == "/api/overlay/size":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok:
        let w = int32(j{"w"}.getInt(specFor(pk.kind).defaultW))
        let h = int32(j{"h"}.getInt(specFor(pk.kind).defaultH))
        requestOverlaySize(pk.kind, w, h)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/show":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok: showOverlay(pk.kind)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/toggle":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok: toggleOverlay(pk.kind)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/close":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok: hideOverlay(pk.kind)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/pin":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok: pinOverlay(pk.kind, j{"pinned"}.getBool(false))
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/reset-pos":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok: resetOverlayPos(pk.kind)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/drag-start":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok:
        let hwnd = ensureOverlay(pk.kind)
        startWindowDragEx(hwnd, isOverlay = true, kind = pk.kind)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/drag-end":
    finishWindowDragEx()
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/focus":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok and gOverlays[pk.kind].hwnd != nil:
        discard SetForegroundWindow(gOverlays[pk.kind].hwnd)
        discard SetFocus(gOverlays[pk.kind].hwnd)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/blur":
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/overlay/rects":
    try:
      let j = parseJson(reqBody)
      let pk = parseOverlayKind(j{"kind"}.getStr(""))
      if pk.ok and j.hasKey("rects") and j["rects"].kind == JArray:
        var rs: seq[OvHitRect]
        for r in j["rects"]:
          rs.add(OvHitRect(x: r{"x"}.getFloat(0.0), y: r{"y"}.getFloat(0.0),
                           w: r{"w"}.getFloat(0.0), h: r{"h"}.getFloat(0.0)))
        setOverlayRects(pk.kind, rs)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "GET" and urlPath == "/api/overlays/snapshot":
    return (true, "200 OK", $(%*{"ok": true, "overlays": overlaysSnapshotJson(), "zoom": overlayZoom(GetSystemMetrics(1), 1.0)}))

  # ---- Macros / Regex / Item / Compare / Gems / Tree / Stash / Runes / Widgets ----
  if meth == "POST" and urlPath == "/api/macros/run":
    hideOverlay(ovMacros)
    try:
      let j = parseJson(reqBody)
      let cmd = j{"command"}.getStr("")
      if cmd.len > 0 and isPoe2Focused(): discard sendChatLine(cmd)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/regex/pick":
    hideOverlay(ovRegex)
    try:
      let j = parseJson(reqBody)
      let pat = j{"variant"}.getStr("")
      if pat.len > 0:
        discard setClipboardUtf8(pat)
        if isPoe2Focused(): discard sendCtrlFAndPaste(pat)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/item/interactive":
    try:
      let j = parseJson(reqBody)
      if gOverlays[ovItem].hwnd != nil:
        setClickThrough(gOverlays[ovItem].hwnd, not j{"on"}.getBool(true))
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/item/craft":
    hideOverlay(ovItem)
    try:
      let j = parseJson(reqBody)
      let txt = j{"text"}.getStr("")
      if txt.len > 0: discard setClipboardUtf8(txt)
      discard ShellExecuteW(nil, newWideCString("open"), newWideCString("https://www.craftofexile.com/"), nil, nil, SW_SHOW)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/item/simulator":
    hideOverlay(ovItem)
    try:
      let j = parseJson(reqBody)
      let txt = j{"text"}.getStr("")
      pushEvent("item:simulator", $(%*{"raw": txt, "at": int64(epochTime() * 1000.0)}))
      if gOnOpenMainRequested != nil: gOnOpenMainRequested()
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/compare/open-from-item":
    hideOverlay(ovItem)
    try:
      let j = parseJson(reqBody)
      let txt = j{"text"}.getStr("")
      let parsed = parseItemText(txt)
      let v = compareItems(st.equippedItem, parsed)
      showOverlay(ovCompare)
      pushEvent("compare:state", $(%*{"raw": txt, "verdict": v.verdict, "delta": v.scoreDelta, "reasons": v.reasons}))
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/compare/translated":
    try:
      let j = parseJson(reqBody)
      pushEvent("compare:translated", $j)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/gems/pick":
    hideOverlay(ovGems)
    try:
      let j = parseJson(reqBody)
      let s = j{"search"}.getStr("")
      if s.len > 0:
        discard setClipboardUtf8(s)
        if isPoe2Focused(): discard sendCtrlFAndPaste(s)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/tree/save-view":
    try:
      let j = parseJson(reqBody)
      st.treePlan.cam.panX = j{"x"}.getFloat(st.treePlan.cam.panX)
      st.treePlan.cam.panY = j{"y"}.getFloat(st.treePlan.cam.panY)
      st.treePlan.cam.zoom = j{"scale"}.getFloat(st.treePlan.cam.zoom)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/stash/set-tab":
    try:
      let j = parseJson(reqBody)
      pushEvent("stash:tab", $j)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/widgets/state":
    gLastWidgetsStateJson = reqBody
    pushEvent("widgets:state", if reqBody.len > 1: reqBody else: "null")
    try:
      let j = parseJson(reqBody)
      if j.kind == JObject:
        let hasAlarm = (j.hasKey("alarm") and j["alarm"].kind != JNull and
                        (j["alarm"].kind != JBool or j["alarm"].getBool(false))) or
                       (j.hasKey("alarms") and j["alarms"].kind == JArray and j["alarms"].len > 0)
        if hasAlarm: showOverlay(ovWidgetAlarm, closeOthers = false)
        elif gOverlays[ovWidgetAlarm].visible: hideOverlay(ovWidgetAlarm)
        let hasNote = (j.hasKey("note") and j["note"].kind != JNull and
                       ((j["note"].kind == JString and j["note"].getStr("").len > 0) or j["note"].kind == JObject)) or
                      (j.hasKey("notes") and j["notes"].kind == JArray and j["notes"].len > 0)
        if hasNote: showOverlay(ovWidgetNote, closeOthers = false)
        elif gOverlays[ovWidgetNote].visible: hideOverlay(ovWidgetNote)
    except CatchableError:
      discard
    return (true, "200 OK", okTrue)
  if meth == "GET" and urlPath == "/api/widgets/state":
    return (true, "200 OK", if gLastWidgetsStateJson.len > 1: gLastWidgetsStateJson else: "null")
  if meth == "POST" and urlPath == "/api/widgets/command":
    pushEvent("widgets:command", if reqBody.len > 1: reqBody else: "null")
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/price/tip":
    try:
      let j = parseJson(reqBody)
      let itemNode = j{"item"}
      if itemNode == nil or itemNode.kind == JNull:
        hideOverlay(ovPriceTip)
      else:
        showOverlay(ovPriceTip, closeOthers = false)
        pushEvent("price:tip", $itemNode)
    except CatchableError: discard
    return (true, "200 OK", okTrue)

  # ---- Follow Build extras ----
  if meth == "POST" and urlPath == "/api/follow/refresh":
    let fp = findActiveFollowFile()
    if fp.len > 0 and fileExists(fp):
      try:
        let raw = readFile(fp)
        let curJson = parseJson(raw)
        let srcUrl = curJson{"source"}{"url"}.getStr("")
        if srcUrl.startsWith("https://"):
          let fresh = importBuildUrl(srcUrl)
          if fresh.nodes.len > 0 and treeToFollow != nil:
            let fj = treeToFollow(fresh, curJson{"id"}.getStr("nim-refreshed"))
            writeFile(fp, $fj)
            pushEvent("follow:changed", $fj)
            let changed = ($fj != raw)
            return (true, "200 OK", """{"ok":true,"data":{"build":""" & $fj & ""","changed":""" & $changed & "}}")
        return (true, "200 OK", """{"ok":true,"data":{"build":""" & raw & ""","changed":false}}""")
      except CatchableError: discard
    return (true, "200 OK", """{"ok":false,"error":"not-found"}""")
  if meth == "POST" and urlPath == "/api/follow/stage-skip":
    try:
      let j = parseJson(reqBody)
      return (true, "200 OK", updateActiveFollowStage(j{"stageId"}.getStr(""), true, j{"skipped"}.getBool(false), false, newJNull()))
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"error":"invalid"}""")
  if meth == "POST" and urlPath == "/api/follow/stage-level":
    try:
      let j = parseJson(reqBody)
      let lvNode = if j.hasKey("level"): j["level"] else: newJNull()
      return (true, "200 OK", updateActiveFollowStage(j{"stageId"}.getStr(""), false, false, true, lvNode))
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"error":"invalid"}""")
  if meth == "POST" and urlPath == "/api/follow/from-profile":
    if st.treePlan.nodes.len > 0 and treeToFollow != nil:
      let fj = treeToFollow(st.treePlan, "nim-profile")
      let fDir = appDataDir() / "follow"
      try:
        createDir(fDir)
        writeFile(fDir / "nim-profile.json", $fj)
      except CatchableError: discard
      pushEvent("follow:changed", $fj)
      return (true, "200 OK", """{"ok":true,"data":""" & $fj & "}")
    return (true, "200 OK", """{"ok":false,"error":"not-found"}""")
  if meth == "POST" and urlPath == "/api/follow/publish":
    gLastFollowStateJson = reqBody
    pushEvent("follow:state", if reqBody.len > 1: reqBody else: "null")
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/follow/notify":
    if reqBody.len > 2:
      showOverlay(ovNotice, closeOthers = false)
      pushEvent("follow:notice", reqBody)
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/follow/viewed":
    pushEvent("follow:viewed", if reqBody.len > 1: reqBody else: "null")
    return (true, "200 OK", okTrue)

  # ---- Trade / Price complete API ----
  if meth == "GET" and urlPath == "/api/price/leagues":
    let resp = httpRequest("GET", tradeHost(st.cfg.lang), "/api/trade2/data/leagues", "Accept: application/json\r\n", "", 8000)
    if resp.statusCode == 200:
      try:
        let j = parseJson(resp.body)
        if j.hasKey("result") and j["result"].kind == JArray:
          var names = newJArray()
          for el in j["result"]:
            let nm = el{"id"}.getStr(el{"text"}.getStr(""))
            if nm.len > 0: names.add(%nm)
          return (true, "200 OK", $(%*{"ok": true, "data": names}))
      except CatchableError: discard
    return (true, "200 OK", """{"ok":true,"data":["Standard","Hardcore","Dawn of the Hunt"]}""")
  if meth == "POST" and urlPath == "/api/price/search":
    try:
      let j = parseJson(reqBody)
      let league = j{"league"}.getStr(st.cfg.league)
      let q = $j{"query"}
      if tradeGate.waitMs() > 1500:
        return (true, "200 OK", """{"ok":false,"error":"Rate limit ativo","retry":2,"status":429}""")
      var hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n"
      let ck = activeTradeCookie(st.cfg.tradeCookie)
      if ck.len > 0: hdrs &= "Cookie: " & ck & "\r\n"
      tradeGate.recordHit()
      let resp = httpRequest("POST", tradeHost(st.cfg.lang), "/api/trade2/search/poe2/" & urlEnc(league), hdrs, q, 10000)
      tradeGate.syncFromHeaders(resp.headersRaw)
      if resp.statusCode == 200:
        return (true, "200 OK", """{"ok":true,"data":""" & resp.body & "}")
      return (true, "200 OK", $(%*{"ok": false, "error": "Trade HTTP " & $resp.statusCode, "status": resp.statusCode}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg, "status": 0}))
  if meth == "POST" and urlPath == "/api/price/fetch":
    try:
      let j = parseJson(reqBody)
      var ids: seq[string]
      if j.hasKey("ids") and j["ids"].kind == JArray:
        for el in j["ids"]: ids.add(el.getStr(""))
      let qid = j{"queryId"}.getStr("")
      var hdrs = "Accept: application/json\r\n"
      let ck = activeTradeCookie(st.cfg.tradeCookie)
      if ck.len > 0: hdrs &= "Cookie: " & ck & "\r\n"
      tradeGate.recordHit()
      let resp = httpRequest("GET", tradeHost(st.cfg.lang), "/api/trade2/fetch/" & ids.join(",") & "?query=" & urlEnc(qid), hdrs, "", 10000)
      tradeGate.syncFromHeaders(resp.headersRaw)
      if resp.statusCode == 200:
        return (true, "200 OK", """{"ok":true,"data":""" & resp.body & "}")
      return (true, "200 OK", $(%*{"ok": false, "error": "Fetch HTTP " & $resp.statusCode, "status": resp.statusCode}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg, "status": 0}))
  if meth == "POST" and urlPath == "/api/price/exchange":
    try:
      let j = parseJson(reqBody)
      let league = j{"league"}.getStr(st.cfg.league)
      let q = $j{"query"}
      var hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n"
      let ck = activeTradeCookie(st.cfg.tradeCookie)
      if ck.len > 0: hdrs &= "Cookie: " & ck & "\r\n"
      tradeGate.recordHit()
      let resp = httpRequest("POST", tradeHost(st.cfg.lang), "/api/trade2/exchange/poe2/" & urlEnc(league), hdrs, q, 10000)
      tradeGate.syncFromHeaders(resp.headersRaw)
      if resp.statusCode == 200:
        return (true, "200 OK", """{"ok":true,"data":""" & resp.body & "}")
      return (true, "200 OK", $(%*{"ok": false, "error": "Exchange HTTP " & $resp.statusCode, "status": resp.statusCode}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg, "status": 0}))
  if meth == "POST" and urlPath == "/api/price/travel":
    try:
      let j = parseJson(reqBody)
      let token = j{"token"}.getStr("")
      let ck = activeTradeCookie(st.cfg.tradeCookie)
      if ck.len == 0:
        return (true, "200 OK", """{"ok":false,"error":"Login necessário para teleportar ao hideout.","status":401}""")
      let hdrs = "Content-Type: application/json\r\nCookie: " & ck & "\r\n"
      let resp = httpRequest("POST", "www.pathofexile.com", "/api/trade2/whisper", hdrs, $(%*{"token": token}), 10000)
      if resp.statusCode == 200:
        return (true, "200 OK", """{"ok":true,"data":true}""")
      return (true, "200 OK", $(%*{"ok": false, "error": "Travel HTTP " & $resp.statusCode, "status": resp.statusCode}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg, "status": 0}))
  if meth == "POST" and urlPath == "/api/price/ninja":
    let fp = appDataDir() / "price-data" / "ninja-currency.json"
    if fileExists(fp):
      try: return (true, "200 OK", """{"ok":true,"data":""" & readFile(fp) & "}")
      except CatchableError: discard
    var lines = newJObject()
    for k, v in st.eco.priceByName:
      lines[k] = %*{"value": v, "detailsId": k}
    return (true, "200 OK", $(%*{"ok": true, "data": {"lines": lines, "divineInExalted": st.eco.divineInExalted}}))
  if meth == "POST" and urlPath == "/api/price/whisper":
    try:
      let j = parseJson(reqBody)
      let r = sendWhisperSafe(j{"text"}.getStr(""))
      return (true, "200 OK", $(%*{"ok": (r == "sent"), "result": r}))
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"result":"failed"}""")
  if meth == "POST" and urlPath == "/api/price/open-check":
    openTradeCheck()
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/price/log-unmatched":
    return (true, "200 OK", okTrue)
  if meth == "GET" and urlPath == "/api/trade/auth-status":
    let auth = gAuthLoggedIn or st.cfg.tradeCookie.len > 0
    return (true, "200 OK", $(%*{"ok": true, "data": {"loggedIn": auth, "authenticated": auth, "account": gAuthAccount, "dpapi": fileExists(authDpapiPath())}}))
  if meth == "POST" and urlPath == "/api/trade/auth-login":
    openTradeLogin()
    return (true, "200 OK", $(%*{"ok": true, "opening": true, "data": {"loggedIn": gAuthLoggedIn, "account": gAuthAccount}}))
  if meth == "POST" and urlPath == "/api/trade/auth-logout":
    logoutTradeAuth()
    gTradeAuthLoggedIn = false
    gTradeAuthAccount = ""
    st.cfg.tradeCookie = ""
    saveConfig(st.cfg, st.repoRoot)
    return (true, "200 OK", """{"ok":true,"data":{"loggedIn":false,"account":""}}""")
  if meth == "GET" and urlPath == "/api/trade/cookie-probe":
    if gOnCookieProbe != nil: gOnCookieProbe()
    return (true, "200 OK", $(%*{"ok": true, "lastHr": gAuthLastHr, "cookieCount": gAuthLastCookieCount, "authWinOpen": gAuthOpen}))

  # ---- PoB / PoB2 / PoB Trader ----
  if meth == "GET" and urlPath == "/api/pob/status":
    return (true, "200 OK", $(%*{"state": (if gPobLuaHost.booted: "ready" else: "idle"), "running": gPobLuaHost.booted, "luaDll": gPobLuaHost.luaDllPath, "pid": newJNull(), "pobPath": st.pobStatus.pobDir, "buildPath": (if st.pobStatus.buildsFound.len > 0: st.pobStatus.buildsFound[0] else: ""), "lastError": gPobLuaHost.lastError}))
  if meth == "POST" and urlPath == "/api/pob/discover":
    st.pobStatus = findPob2Installation()
    return (true, "200 OK", $(%*{"ok": st.pobStatus.installed, "data": {"found": st.pobStatus.installed, "pobPath": st.pobStatus.pobDir, "builds": st.pobStatus.buildsFound}}))
  if meth == "POST" and urlPath == "/api/pob/validate":
    try:
      let j = parseJson(reqBody)
      let p = j{"pobPath"}.getStr("")
      let valid = p.len > 0 and dirExists(p)
      return (true, "200 OK", $(%*{"ok": valid, "valid": valid, "programPath": p}))
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"valid":false}""")
  if meth == "POST" and urlPath == "/api/pob/pick-folder":
    let d = openFolderDialog(gOvMainHwndRef, "Selecione a pasta do Path of Building (PoE2)")
    if d.len > 0:
      st.pobStatus.pobDir = d
      st.pobStatus.installed = true
      return (true, "200 OK", $(%*{"ok": true, "path": d}))
    return (true, "200 OK", """{"ok":false,"path":null}""")
  if meth == "POST" and urlPath == "/api/pob/pick-xml":
    let f = openFileDialog(gOvMainHwndRef, "Selecione a build (.xml / .build) do PoB2",
      [("PoB2/Build (*.xml;*.build)", "*.xml;*.build"), ("Todos (*.*)", "*.*")])
    if f.len > 0:
      if f.toLowerAscii().endsWith(".build"):
        st.treePlan = loadPoe2BuildFile(f, max(1, st.progress.characterLevel))
      else:
        try: st.treePlan = importPobXml(readFile(f))
        except CatchableError: discard
      return (true, "200 OK", $(%*{"ok": true, "path": f}))
    return (true, "200 OK", """{"ok":false,"path":null}""")
  if meth == "POST" and urlPath == "/api/pob/import-code":
    try:
      let j = parseJson(reqBody)
      let inp = j{"input"}.getStr("").strip()
      if inp.startsWith("https://"): st.treePlan = importBuildUrl(inp)
      elif "<Spec " in inp: st.treePlan = importPobXml(inp)
      elif inp.startsWith("{"): st.treePlan = importPoe2BuildJson(inp, max(1, st.progress.characterLevel))
      return (true, "200 OK", $(%*{"ok": (st.treePlan.nodes.len > 0), "data": {"title": st.treePlan.title, "nodes": st.treePlan.nodes.len}}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/pob/load-build":
    try:
      let j = parseJson(reqBody)
      let p = j{"buildPath"}.getStr("")
      if p.len > 0 and fileExists(p):
        if st.pobStatus.installed and bootPobLuaHost(gPobLuaHost, st.pobStatus.pobDir, st.repoRoot):
          let lr = gPobLuaHost.dispatchLuaRpc("load_build", $(%*{"path": p}))
          if lr.ok:
            return (true, "200 OK", lr.rawJson)
        st.treePlan = if p.toLowerAscii().endsWith(".build"): loadPoe2BuildFile(p, max(1, st.progress.characterLevel))
                      else: importPobXml(readFile(p))
        return (true, "200 OK", $(%*{"ok": true, "data": {"title": st.treePlan.title}}))
    except CatchableError: discard
    return (true, "200 OK", """{"ok":false,"error":"not-found"}""")
  if meth == "GET" and urlPath == "/api/pob/list-presets":
    if gPobLuaHost.booted:
      let lr = gPobLuaHost.dispatchLuaRpc("list_presets", "{}")
      if lr.ok: return (true, "200 OK", lr.rawJson)
    return (true, "200 OK", $(%*{"ok": true, "presets": gPobPresetsCache}))
  if meth == "POST" and urlPath == "/api/pob/set-preset":
    if gPobLuaHost.booted:
      let lr = gPobLuaHost.dispatchLuaRpc("set_preset", reqBody)
      if lr.ok: return (true, "200 OK", lr.rawJson)
    return (true, "200 OK", """{"ok":true}""")
  if meth == "POST" and urlPath == "/api/pob/evaluate":
    try:
      let j = parseJson(reqBody)
      let raw = j{"itemText"}.getStr("")
      if st.pobStatus.installed and bootPobLuaHost(gPobLuaHost, st.pobStatus.pobDir, st.repoRoot):
        let lr = gPobLuaHost.dispatchLuaRpc("evaluate_item", $(%*{"itemText": raw}))
        if lr.ok and lr.rawJson.len > 2: return (true, "200 OK", lr.rawJson)
      let pobEv = evaluateItemWithPob(st.pobStatus, st.repoRoot, raw)
      if pobEv.ok:
        return (true, "200 OK", $(%*{"ok": true, "data": {"verdict": pobEv.verdict.verdict, "delta": pobEv.verdict.scoreDelta, "reasons": pobEv.verdict.reasons}}))
      let cand = parseItemText(raw)
      let cmp = compareItems(st.equippedItem, cand)
      return (true, "200 OK", $(%*{"ok": true, "data": {"verdict": cmp.verdict, "delta": cmp.scoreDelta, "reasons": cmp.reasons}}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/pob/delete-xml":
    try:
      let j = parseJson(reqBody)
      let fp = j{"filePath"}.getStr("")
      if fp.len > 0 and fileExists(fp) and ("guia-do-exilado" in fp.toLowerAscii()):
        removeFile(fp)
        return (true, "200 OK", """{"ok":true}""")
    except CatchableError: discard
    return (true, "200 OK", """{"ok":false}""")
  if meth == "GET" and urlPath.startsWith("/api/pob/build-data"):
    var nodes = newJArray()
    for n in st.treePlan.nodes: nodes.add(%n.id)
    var skills = newJArray()
    for sk in st.treePlan.skills: skills.add(%*{"name": sk.name, "minLevel": sk.minLevel})
    return (true, "200 OK", $(%*{"ok": true, "data": {"name": st.treePlan.title, "ascendancy": st.treePlan.ascendancy, "nodes": nodes, "skills": skills}}))
  if meth == "GET" and urlPath.startsWith("/api/pob2/tree"):
    let pDir = st.pobStatus.pobDir
    if pDir.len > 0 and dirExists(pDir / "TreeData"):
      for kind, sub in walkDir(pDir / "TreeData"):
        if kind == pcDir and fileExists(sub / "tree.json"):
          try: return (true, "200 OK", """{"ok":true,"data":""" & readFile(sub / "tree.json") & "}")
          except CatchableError: discard
    var nodes = newJArray()
    for n in st.treePlan.nodes: nodes.add(%*{"id": n.id, "x": n.x, "y": n.y, "name": n.name})
    return (true, "200 OK", $(%*{"ok": true, "data": {"nodes": nodes, "title": st.treePlan.title}}))
  if meth == "POST" and urlPath == "/api/pob-trader/meta":
    if gPobLuaHost.booted:
      let lr = gPobLuaHost.dispatchLuaRpc("trader_get_meta", reqBody)
      if lr.ok: return (true, "200 OK", lr.rawJson)
    return (true, "200 OK", $(%*{"ok": true, "data": {"slots": ["Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Gloves", "Boots", "Belt", "Amulet", "Ring 1", "Ring 2"], "installed": st.pobStatus.installed, "luaBooted": gPobLuaHost.booted}}))
  if meth == "POST" and urlPath == "/api/pob-trader/detect-slot":
    if gPobLuaHost.booted:
      let lr = gPobLuaHost.dispatchLuaRpc("trader_detect_slot", reqBody)
      if lr.ok: return (true, "200 OK", lr.rawJson)
    try:
      let j = parseJson(reqBody)
      return (true, "200 OK", $(%*{"ok": true, "data": {"slotName": detectItemSlot(j{"itemText"}.getStr(""))}}))
    except CatchableError:
      return (true, "200 OK", """{"ok":true,"data":{"slotName":"Weapon 1"}}""")
  if meth == "POST" and urlPath == "/api/pob-trader/slot-mods":
    if gPobLuaHost.booted:
      let lr = gPobLuaHost.dispatchLuaRpc("trader_list_slot_mods", reqBody)
      if lr.ok: return (true, "200 OK", lr.rawJson)
    return (true, "200 OK", """{"ok":true,"data":{"mods":[]}}""")
  if meth == "POST" and urlPath == "/api/pob-trader/search-upgrades":
    try:
      let j = parseJson(reqBody)
      let baseIt = if j.hasKey("itemText") and j["itemText"].getStr("").len > 0: parseItemText(j["itemText"].getStr("")) else: st.equippedItem
      let res = searchUpgrades(baseIt, j{"league"}.getStr(st.cfg.league), "en", activeTradeCookie(st.cfg.tradeCookie))
      var items = newJArray()
      for c in res.candidates:
        items.add(%*{"name": c.name, "price": c.price, "account": c.account, "scoreDelta": c.scoreDelta, "whisper": c.whisper})
      return (true, "200 OK", $(%*{"ok": res.ok, "error": res.error, "data": {"items": items, "total": res.candidates.len}}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/pob-trader/evaluate-url":
    try:
      let j = parseJson(reqBody)
      let url = j{"url"}.getStr("")
      let info = parseTradeLiveLink(url)
      if not info.valid:
        return (true, "200 OK", """{"ok":false,"error":"Link de busca inválido.","code":"INVALID_URL"}""")
      return (true, "200 OK", $(%*{"ok": true, "data": {"league": info.league, "searchId": info.searchId, "items": []}}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))

  # ---- Live Search complete API ----
  if meth == "GET" and urlPath == "/api/live/state":
    return (true, "200 OK", loadLiveStateJson(st))
  if meth == "POST" and urlPath == "/api/live/add-link":
    try:
      let j = parseJson(reqBody)
      let info = parseTradeLiveLink(j{"url"}.getStr(""))
      if not info.valid:
        return (true, "200 OK", """{"ok":false,"error":"invalid-url"}""")
      if st.liveEntries.len >= 10:
        return (true, "200 OK", """{"ok":false,"error":"limit"}""")
      var entry = LiveSearchEntry(info: info)
      if connectLiveSocket(entry, activeTradeCookie(st.cfg.tradeCookie)):
        st.liveEntries.add(entry)
        let idx = st.liveEntries.high
        startLiveReader(st.liveEntries[idx], idx)
      else:
        st.liveEntries.add(entry)
      let ls = loadLiveStateJson(st)
      pushEvent("live:state", ls)
      return (true, "200 OK", """{"ok":true,"data":""" & ls & "}")
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/live/add-query":
    let ck = activeTradeCookie(st.cfg.tradeCookie)
    if ck.len == 0:
      let ls = loadLiveStateJson(st)
      return (true, "200 OK", """{"ok":false,"error":"login-required","data":""" & ls & "}")
    try:
      let j = parseJson(reqBody)
      let league = j{"league"}.getStr(st.cfg.league)
      let qJson = if j.hasKey("query"): $j["query"] else: "{}"
      if st.liveEntries.len >= 10:
        return (true, "200 OK", """{"ok":false,"error":"limit"}""")
      let hdrs = "Content-Type: application/json\r\nAccept: application/json\r\nCookie: " & ck & "\r\n"
      let resp = httpRequest("POST", "www.pathofexile.com", "/api/trade2/search/poe2/" & urlEnc(league), hdrs, qJson, 10000)
      if resp.statusCode == 200:
        let rj = parseJson(resp.body)
        let sid = rj{"id"}.getStr("")
        if sid.len >= 4:
          var entry = LiveSearchEntry(info: LiveLinkInfo(valid: true, host: "www.pathofexile.com", league: league, searchId: sid, queryJson: qJson))
          if connectLiveSocket(entry, ck):
            st.liveEntries.add(entry)
            let idx = st.liveEntries.high
            startLiveReader(st.liveEntries[idx], idx)
          else:
            st.liveEntries.add(entry)
          let ls = loadLiveStateJson(st)
          pushEvent("live:state", ls)
          return (true, "200 OK", """{"ok":true,"data":""" & ls & "}")
      return (true, "200 OK", $(%*{"ok": false, "error": "Trade HTTP " & $resp.statusCode, "status": resp.statusCode}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/live/renew":
    try:
      let j = parseJson(reqBody)
      let sid = j{"id"}.getStr("")
      for i in 0 ..< st.liveEntries.len:
        if $st.liveEntries[i].uid == sid:
          discard connectLiveSocket(st.liveEntries[i], activeTradeCookie(st.cfg.tradeCookie))
          break
      let ls = loadLiveStateJson(st)
      pushEvent("live:state", ls)
      return (true, "200 OK", """{"ok":true,"data":""" & ls & "}")
    except CatchableError:
      return (true, "200 OK", """{"ok":false}""")
  if meth == "POST" and urlPath == "/api/live/remove":
    try:
      let j = parseJson(reqBody)
      let sid = j{"id"}.getStr("")
      var idx = -1
      for i in 0 ..< st.liveEntries.len:
        if $st.liveEntries[i].uid == sid: idx = i; break
      if idx >= 0:
        closeLiveSocket(st.liveEntries[idx])
        st.liveEntries.delete(idx)
      let ls = loadLiveStateJson(st)
      pushEvent("live:state", ls)
      return (true, "200 OK", """{"ok":true,"data":""" & ls & "}")
    except CatchableError:
      return (true, "200 OK", """{"ok":false}""")
  if meth == "POST" and urlPath == "/api/live/clear-found":
    for i in 0 ..< st.liveEntries.len:
      st.liveEntries[i].recentHits.setLen(0)
    gLiveDismissed.setLen(0)
    let ls = loadLiveStateJson(st)
    pushEvent("live:state", ls)
    return (true, "200 OK", """{"ok":true,"data":""" & ls & "}")
  if meth == "POST" and urlPath == "/api/live/travel":
    let ck = activeTradeCookie(st.cfg.tradeCookie)
    if ck.len == 0:
      return (true, "200 OK", """{"ok":false,"error":"login-required"}""")
    try:
      let j = parseJson(reqBody)
      let key = j{"key"}.getStr("")
      var hTok = ""
      for e in st.liveEntries:
        for h in e.recentHits:
          if h.id == key and h.hideoutToken.len > 0:
            hTok = h.hideoutToken
            break
      if hTok.len == 0:
        return (true, "200 OK", """{"ok":false,"error":"no-token"}""")
      let hdrs = "Content-Type: application/json\r\nCookie: " & ck & "\r\n"
      let resp = httpRequest("POST", "www.pathofexile.com", "/api/trade2/whisper", hdrs, $(%*{"token": hTok}), 10000)
      if resp.statusCode == 200:
        return (true, "200 OK", """{"ok":true,"data":true}""")
      return (true, "200 OK", $(%*{"ok": false, "error": "Travel HTTP " & $resp.statusCode, "status": resp.statusCode}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/live/whisper":
    try:
      let j = parseJson(reqBody)
      let key = j{"key"}.getStr("")
      for e in st.liveEntries:
        for h in e.recentHits:
          if h.id == key and h.whisper.len > 0:
            let r = sendWhisperSafe(h.whisper)
            return (true, "200 OK", $(%*{"ok": (r == "sent"), "result": r}))
    except CatchableError: discard
    return (true, "200 OK", """{"ok":false,"result":"not-found"}""")
  if meth == "POST" and urlPath == "/api/live/dismiss":
    try:
      let j = parseJson(reqBody)
      let key = j{"key"}.getStr("")
      if key.len > 0 and key notin gLiveDismissed: gLiveDismissed.add(key)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/live/open-tab":
    if gOnOpenMainRequested != nil: gOnOpenMainRequested()
    return (true, "200 OK", okTrue)

  # ---- LootFilter complete API ----
  if meth == "GET" and urlPath == "/api/lootfilter/status":
    return (true, "200 OK", $lfStatus())
  if meth == "POST" and urlPath == "/api/lootfilter/pick-folder":
    let d = openFolderDialog(gOvMainHwndRef, "Selecione a pasta My Games/Path of Exile 2")
    if d.len > 0: return (true, "200 OK", $lfSetGameDir(d))
    return (true, "200 OK", $lfStatus())
  if meth == "POST" and urlPath == "/api/lootfilter/select":
    try:
      let j = parseJson(reqBody)
      return (true, "200 OK", $lfSelect(j{"file"}.getStr("")))
    except CatchableError:
      return (true, "200 OK", """{"error":"invalid"}""")
  if meth == "GET" and urlPath == "/api/lootfilter/view":
    return (true, "200 OK", $lfView())
  if meth == "POST" and urlPath == "/api/lootfilter/edit":
    try: return (true, "200 OK", $lfEdit(parseJson(reqBody)))
    except CatchableError: return (true, "200 OK", """{"error":"invalid"}""")
  if meth == "POST" and urlPath == "/api/lootfilter/undo":
    try:
      let j = parseJson(reqBody)
      return (true, "200 OK", $lfUndo(j{"index"}.getInt(-1)))
    except CatchableError:
      return (true, "200 OK", """{"error":"invalid"}""")
  if meth == "POST" and urlPath == "/api/lootfilter/reset-look":
    try: return (true, "200 OK", $lfResetLook(parseJson(reqBody)))
    except CatchableError: return (true, "200 OK", """{"error":"invalid"}""")
  if meth == "POST" and urlPath == "/api/lootfilter/reset":
    try: return (true, "200 OK", $lfReset(parseJson(reqBody)))
    except CatchableError: return (true, "200 OK", """{"error":"invalid"}""")
  if meth == "POST" and urlPath == "/api/lootfilter/apply":
    return (true, "200 OK", $lfApply(true))
  if meth == "POST" and urlPath == "/api/lootfilter/fetch-update":
    return (true, "200 OK", $lfFetchUpdate(true))
  if meth == "GET" and urlPath == "/api/lootfilter/sounds":
    return (true, "200 OK", $lfSounds())
  if meth == "POST" and urlPath == "/api/lootfilter/sound":
    try: return (true, "200 OK", $lfPlaySound(parseJson(reqBody)))
    except CatchableError: return (true, "200 OK", okTrue)

  (false, "", "")
