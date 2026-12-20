## Path of Building 2 local detection, Lua worker bridge (std/osproc),
## and native item upgrade comparator (Ctrl+Shift+C).

import std/[os, osproc, streams, json, strutils, algorithm]
import win32, item_parser, trade_client, trade_site

type
  PobStatus* = object
    installed*: bool
    pobDir*: string
    luaExe*: string
    buildsFound*: seq[string]

  ItemCompareVerdict* = object
    scoreDelta*: float
    verdict*: string     ## "Upgrade", "Sidegrade", "Downgrade"
    reasons*: seq[string]

  UpgradeCandidate* = object
    name*: string
    price*: string
    account*: string
    scoreDelta*: float
    whisper*: string

  UpgradeSearchResult* = object
    ok*: bool
    error*: string
    candidates*: seq[UpgradeCandidate]

proc findPob2Installation*(): PobStatus =
  var dirs: seq[string]
  for envK in ["APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"]:
    let v = getEnv(envK)
    if v.len > 0:
      dirs.add(v / "Path of Building Community (PoE2)")
      dirs.add(v / "Programs" / "Path of Building Community (PoE2)")
  for d in dirs:
    if dirExists(d):
      result.installed = true
      result.pobDir = d
      for cand in ["luajit.exe", "lua.exe", "Path of Building.exe"]:
        if fileExists(d / cand):
          result.luaExe = d / cand
          break
      break

  let docBuilds = getEnv("USERPROFILE") / "Documents" / "Path of Building (PoE2)" / "Builds"
  if dirExists(docBuilds):
    for kind, path in walkDir(docBuilds):
      if kind == pcFile and path.endsWith(".xml"):
        result.buildsFound.add(path)

proc callPobLuaWorker*(luaExe, bridgeScript, reqJson: string): string =
  ## Invokes PoB2 headless Lua worker cleanly via std/osproc (closes stdin immediately, streams stdout).
  if luaExe.len == 0 or not fileExists(luaExe) or not fileExists(bridgeScript):
    return ""
  try:
    var p = startProcess(luaExe, args = [bridgeScript], options = {poUsePath})
    defer: p.close()
    p.inputStream.writeLine(reqJson)
    p.inputStream.close()
    var outLines: seq[string]
    while not p.outputStream.atEnd():
      outLines.add(p.outputStream.readLine())
    discard p.waitForExit()
    return outLines.join("\n")
  except CatchableError:
    return ""

proc scoreModLine(line: string): float =
  let low = line.toLowerAscii()
  var val = 0.0
  # extract first number
  var i = 0
  while i < low.len and not low[i].isDigit: inc i
  var j = i
  while j < low.len and (low[j].isDigit or low[j] == '.'): inc j
  if j > i:
    try: val = parseFloat(low[i ..< j])
    except CatchableError: val = 1.0

  if "movement speed" in low or "velocidade de movimento" in low:
    return val * 3.0
  if "maximum life" in low or "vida máxima" in low:
    return val * 0.8
  if "to spirit" in low or "ao espírito" in low:
    return val * 2.2
  if "resistance" in low or "resistência" in low:
    if "all elemental" in low or "todas as resistências" in low:
      return val * 2.5
    return val * 0.9
  if "level of all" in low or "nível de todas" in low:
    return val * 28.0
  if "critical strike" in low or "crítico" in low:
    return val * 1.1
  if "attack speed" in low or "cast speed" in low or "velocidade de ataque" in low or "velocidade de conjuração" in low:
    return val * 1.8
  if "energy shield" in low or "escudo de energia" in low:
    return val * 0.35
  1.0

proc scoreItem*(it: ParsedItem): float =
  if not it.valid: return 0.0
  result += it.totalDps * 0.45
  result += float(it.sockets) * 8.0
  result += float(it.quality) * 0.3
  for m in it.implicits:
    result += scoreModLine(m) * 0.8
  for m in it.explicits:
    result += scoreModLine(m)

proc compareItems*(equipped, candidate: ParsedItem): ItemCompareVerdict =
  let sEq = scoreItem(equipped)
  let sCand = scoreItem(candidate)
  result.scoreDelta = sCand - sEq

  if candidate.totalDps > 0.0 or equipped.totalDps > 0.0:
    let dDps = candidate.totalDps - equipped.totalDps
    let sign = if dDps >= 0: "+" else: ""
    result.reasons.add("DPS Total: " & sign & formatFloat(dDps, ffDecimal, 1))

  if candidate.sockets != equipped.sockets:
    let ds = candidate.sockets - equipped.sockets
    result.reasons.add("Sockets: " & (if ds >= 0: "+" else: "") & $ds)

  if candidate.explicits.len != equipped.explicits.len:
    result.reasons.add("Mods explícitos: " & $equipped.explicits.len & " -> " & $candidate.explicits.len)

  if result.scoreDelta > 5.0:
    result.verdict = "UPGRADE (+" & formatFloat(result.scoreDelta, ffDecimal, 1) & " pts)"
  elif result.scoreDelta < -5.0:
    result.verdict = "PIORA (" & formatFloat(result.scoreDelta, ffDecimal, 1) & " pts)"
  else:
    result.verdict = "EQUIVALENTE (" & formatFloat(result.scoreDelta, ffDecimal, 1) & " pts)"

proc buildRpcLoadBuild*(reqId: int, xmlPath: string): string =
  $(%*{"id": reqId, "method": "load_build", "params": {"path": xmlPath}})

proc buildRpcEvaluateItem*(reqId: int, rawItemText: string): string =
  $(%*{"id": reqId, "method": "evaluate_item", "params": {"itemText": rawItemText}})

proc buildRpcDetectSlot*(reqId: int, rawItemText: string): string =
  $(%*{"id": reqId, "method": "trader_detect_slot", "params": {"itemText": rawItemText}})

proc evaluateItemWithPob*(pobStatus: PobStatus, repoRoot, rawItemText: string): tuple[ok: bool, verdict: ItemCompareVerdict] =
  ## Runs headless PoB2 Lua worker via bridge.lua when luajit.exe/lua.exe and a build XML exist.
  if not pobStatus.installed or pobStatus.luaExe.len == 0 or pobStatus.buildsFound.len == 0:
    return (false, ItemCompareVerdict())
  let exeLow = extractFilename(pobStatus.luaExe).toLowerAscii()
  if "lua" notin exeLow:
    return (false, ItemCompareVerdict())
  let bridgePath = repoRoot / "main" / "src" / "pob" / "lua" / "bridge.lua"
  if not fileExists(bridgePath):
    return (false, ItemCompareVerdict())

  let prevProg = getEnv("POE2VALUE_POB_PROGRAM")
  let prevDef = getEnv("POE2VALUE_SIMPLEGRAPHIC_DEF")
  putEnv("POE2VALUE_POB_PROGRAM", pobStatus.pobDir)
  putEnv("POE2VALUE_SIMPLEGRAPHIC_DEF", repoRoot / "main" / "src" / "pob" / "lua" / "pob_simplegraphic.def.lua")
  defer:
    putEnv("POE2VALUE_POB_PROGRAM", prevProg)
    putEnv("POE2VALUE_SIMPLEGRAPHIC_DEF", prevDef)

  let batchReq = buildRpcLoadBuild(1, pobStatus.buildsFound[0]) & "\n" & buildRpcEvaluateItem(2, rawItemText)
  let rawOut = callPobLuaWorker(pobStatus.luaExe, bridgePath, batchReq)
  if rawOut.len == 0:
    return (false, ItemCompareVerdict())
  for ln in rawOut.splitLines():
    let t = ln.strip()
    if not t.startsWith("{"): continue
    try:
      let j = parseJson(t)
      if j.hasKey("id") and j["id"].getInt(0) == 2 and j.hasKey("result") and j["result"].kind == JObject:
        let res = j["result"]
        let dpsD = if res.hasKey("dpsDelta"): res["dpsDelta"].getFloat(0.0) else: 0.0
        let ehpD = if res.hasKey("ehpDelta"): res["ehpDelta"].getFloat(0.0) else: 0.0
        var v = ItemCompareVerdict(
          scoreDelta: dpsD,
          verdict: "PoB2: DPS " & (if dpsD >= 0: "+" else: "") & formatFloat(dpsD, ffDecimal, 1) & "%",
          reasons: @["EHP Delta: " & formatFloat(ehpD, ffDecimal, 1) & "% (cálculo Lua PoB2)"],
        )
        return (true, v)
    except CatchableError:
      discard
  (false, ItemCompareVerdict())

proc buildUpgradeQuery*(equipped: ParsedItem): JsonNode =
  var queryObj = %*{
    "status": {"option": "securable"},
    "stats": [{"type": "and", "filters": []}],
  }
  if equipped.baseType.len > 0:
    queryObj["type"] = %equipped.baseType
  if equipped.itemLevel > 10:
    queryObj["filters"] = %*{
      "misc_filters": {
        "filters": {
          "ilvl": {"min": max(1, equipped.itemLevel - 10)}
        }
      }
    }
  %*{
    "query": queryObj,
    "sort": {"price": "asc"},
  }

proc encodeComp(s: string): string =
  for ch in s:
    if ch == ' ': result.add("%20")
    else: result.add(ch)

proc searchUpgrades*(equipped: ParsedItem, league, lang: string, tradeCookie = ""): UpgradeSearchResult =
  if not equipped.valid:
    result.error = "Copie um item base primeiro para buscar upgrades."
    return
  if tradeGate.waitMs() > 1500:
    result.error = "Rate limit do trade ativo — tente em alguns segundos."
    return

  let host = TradeSiteHost
  let payload = $buildUpgradeQuery(equipped)
  let path = TradeApiPrefix & "/search/poe2/" & encodeComp(league)
  var hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
  if tradeCookie.len > 0: hdrs &= "Cookie: " & tradeCookie & "\r\n"

  tradeGate.recordHit()
  let resp = httpRequest("POST", host, path, hdrs, payload, 10000)
  tradeGate.syncFromHeaders(resp.headersRaw)
  if resp.error.len > 0 or resp.statusCode != 200:
    result.error = if resp.error.len > 0: resp.error else: "Trade Upgrader HTTP " & $resp.statusCode
    return

  try:
    let j = parseJson(resp.body)
    let searchId = if j.hasKey("id"): j["id"].getStr("") else: ""
    var ids: seq[string]
    if j.hasKey("result") and j["result"].kind == JArray:
      for el in j["result"]:
        ids.add(el.getStr(""))
        if ids.len >= 6: break
    if ids.len == 0:
      result.ok = true
      return

    tradeGate.recordHit()
    var fHdrs = "Accept: application/json\r\n" & TradeEnHeaders
    if tradeCookie.len > 0: fHdrs &= "Cookie: " & tradeCookie & "\r\n"
    let fResp = httpRequest("GET", host, TradeApiPrefix & "/fetch/" & ids.join(",") & "?query=" & searchId & "&realm=poe2", fHdrs, "", 10000)
    tradeGate.syncFromHeaders(fResp.headersRaw)
    if fResp.statusCode != 200:
      result.error = "Fetch Upgrader HTTP " & $fResp.statusCode
      return

    let eqScore = scoreItem(equipped)
    let fj = parseJson(fResp.body)
    if fj.hasKey("result") and fj["result"].kind == JArray:
      for row in fj["result"]:
        let itemNode = row{"item"}
        let listing = row{"listing"}
        let price = listing{"price"}
        let amt = if price != nil and price.hasKey("amount"): price["amount"].getFloat(0.0) else: 0.0
        let cur = if price != nil and price.hasKey("currency"): price["currency"].getStr("") else: ""
        let acc = if listing{"account"} != nil and listing{"account"}.hasKey("name"): listing["account"]["name"].getStr("") else: ""
        let wh = if listing != nil and listing.hasKey("whisper"): listing["whisper"].getStr("") else: ""
        let nm = if itemNode != nil and itemNode.hasKey("name") and itemNode["name"].getStr("").len > 0:
                   itemNode["name"].getStr("")
                 elif itemNode != nil and itemNode.hasKey("typeLine"):
                   itemNode["typeLine"].getStr("")
                 else: equipped.baseType
        var cand = ParsedItem(valid: true, rarity: irRare, name: nm, baseType: equipped.baseType)
        if itemNode != nil and itemNode.hasKey("explicitMods") and itemNode["explicitMods"].kind == JArray:
          for m in itemNode["explicitMods"]: cand.explicits.add(m.getStr(""))
        if itemNode != nil and itemNode.hasKey("implicitMods") and itemNode["implicitMods"].kind == JArray:
          for m in itemNode["implicitMods"]: cand.implicits.add(m.getStr(""))
        let delta = scoreItem(cand) - eqScore
        result.candidates.add(UpgradeCandidate(
          name: nm,
          price: formatFloat(amt, ffDecimal, 1) & " " & cur,
          account: acc,
          scoreDelta: delta,
          whisper: wh,
        ))
    result.candidates.sort(proc(a, b: UpgradeCandidate): int = cmp(b.scoreDelta, a.scoreDelta))
    result.ok = true
  except CatchableError as e:
    result.error = "Erro Upgrader: " & e.msg
