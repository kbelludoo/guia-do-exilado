## Complete IPC EventBus and backend handlers matching all 28 namespaces (209 methods/channels)
## of main/src/preload.cjs for Guia do Exilado Nim + WebView2.

import std/[os, strutils, json, times, tables, locks, math]
import win32, config, campaign, item_parser, trade_client, price_estimate, pob_bridge, pob_lua_host, trade_auth, follow_trade, trade_site
import lootfilter, live_search, tree_overlay, overlay_ui, overlay_windows
import lua_table, pob_build_xml, pob_trader_pipeline, poe2_tactical, page_scraper, pob_evaluator, updater, character_import, poe2_ai_advisor, mbvm_poe2_store, sell_valuator, screen_scanner, castles, client_log, craft_inspector
import economy_history, vouch_reminders, whiteboard, rewards_scan, services_client
import patrimony, author_filters, build_lootfilter

type
  BusEvent* = object
    id*: int64
    channel*: string
    payloadJson*: string

  AsyncPriceReq = object
    rawText: string
    league: string
    lang: string
    cookie: string
    rx: int
    ry: int
    divRate: float
    craftJson: string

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
  gSessionTelemetry*: SessionTelemetry
  gLastWaystoneJson*: string = "{}"
  gLastBossAlertJson*: string = """{"hasAlert":false}"""
  gBossAlertsEnabled*: bool = true
  gWaystoneProfile*: string = "all"
  gSpiritBudgetJson*: string = """{"questSpirit":100,"gearSpirit":0,"efficiencyPct":0,"items":[]}"""
  gLeaguesCacheMs*: int64 = 0
  gLeaguesCacheJson*: JsonNode = nil
  gLeaguesCacheBuf: array[8192, char]
  gLeaguesCacheLen: int = 0
  gLeaguesLock: Lock
  gWarmLeaguesThread: Thread[void]
  gWarmLeaguesStarted = false
  gOnOpenMainRequested*: proc() = nil
  gOnHudCommandRequested*: proc(cmdJson: string) = nil
  gOnObsAppEvent*: proc(layerName, payloadJson: string) = nil
  gOnCookieProbe*: proc() = nil
  gOnAppConfigChanged*: proc(cfgJson: string) = nil
  gPoe2Kb*: Poe2KnowledgeIndex
  gLastScreenScanJson*: string = """{"ok":true,"inventory":[],"ritual":[],"expedition":[],"tactical":[],"invTotalEx":0,"customItem":null}"""
  gScreenScanPinned*: bool = false
  gScanInvOffX*: int = 0
  gScanInvOffY*: int = 0
  gScanRitOffX*: int = 0
  gScanRitOffY*: int = 0
  gScanCalibLoaded*: bool = false
  gEnGuideTitlesCache*: Table[string, string]
  gEnGuideTitlesLoaded*: bool = false
  gQuestAliasesPtCache*: Table[string, string]
  gQuestAliasesPtLoaded*: bool = false
  gTradeWhispers*: seq[JsonNode] = @[]
  gTradeWhisperSeq*: int = 0
  gAsyncPriceLock: Lock
  gAsyncPriceLockInit = false
  gAsyncPriceBuf: array[32768, char]
  gAsyncPriceLen: int = 0
  gAsyncPriceReady: bool = false
  gAsyncPriceThreadSpawned: bool = false
  gAsyncPriceBusy*: bool = false
  gAsyncPriceThread: Thread[AsyncPriceReq]
  gStatsPtCache*: Table[string, string]
  gStatsEnCache*: Table[string, string]
  gStatsCacheLoaded*: bool = false
  gIconSigsCache*: seq[IconSig]
  gVouchRemindersState*: VouchReminderState
  gVouchRemindersLoaded*: bool = false
  gWhiteboardLastPngMs*: uint64 = 0
  gWhiteboardSaveDirOverride*: string = "" ## Test-only Nim hook (never accepted from HTTP JSON)
  gRewardsBusy*: bool = false
  gRewardsPainted*: bool = false
  gPobDamageSkillsCacheKey*: string = ""
  gPobDamageSkillsCacheJson*: string = ""
  gBuildFilterCfg*: BuildFilterConfig = defaultBuildFilterConfig()
  gBuildFilterCfgLoaded*: bool = false
  gOnBuildFilterUpdatedToast*: proc(msg: string) = nil
  gServicesListCache: Table[string, tuple[atMs: int64, data: JsonNode]]

proc appDataDir*(): string
proc pushEvent*(channel: string, payloadJson = "null")

proc readAppConfigNode*(): JsonNode

proc resolveCurrentCharLevel*(st: OverlayState): int =
  if st.progress.characterLevel > 0:
    return st.progress.characterLevel
  if gLastFollowStateJson.len > 1:
    try:
      let fs = parseJson(gLastFollowStateJson)
      let lv = fs{"level"}.getInt(0)
      if lv > 0: return lv
    except CatchableError:
      discard
  let cfgNode = readAppConfigNode()
  if cfgNode != nil and cfgNode.kind == JObject:
    let lv = cfgNode{"character"}{"level"}.getInt(0)
    if lv > 0: return lv
  1

proc ensureBuildFilterCfgLoaded*() =
  if not gBuildFilterCfgLoaded:
    gBuildFilterCfg = loadBuildFilterConfig(appDataDir())
    gBuildFilterCfgLoaded = true

proc buildFilterInputsForState*(st: OverlayState): tuple[prof: BuildFilterProfile, prices: Table[string, float]] =
  let lv = resolveCurrentCharLevel(st)
  let ad = appDataDir()
  let bld = readActiveFollowBuild(lv)
  let extras = readActiveFollowExtras(ad, lv)
  var prof = extractBuildFilterProfile(bld, st.treePlan, lv, extras)
  let lg = if st.cfg.league.strip().len > 0: st.cfg.league.strip() else: "Standard"
  let merged = mergeEconomyHistoryPrices(st.eco.priceByName, cachedEconomyHistory(lg))
  prof.livePricesCount = merged.prices.len
  (prof, merged.prices)

proc syncBuildFilterForState*(st: OverlayState, reason = "auto", forceEvenIfDisabled = false): JsonNode =
  ensureBuildFilterCfgLoaded()
  if not forceEvenIfDisabled and not gBuildFilterCfg.enabled:
    return %*{"ok": true, "skipped": true, "reason": "disabled"}
  let inp = buildFilterInputsForState(st)
  result = syncBuildLootFilter(appDataDir(), "", inp.prof, inp.prices, gBuildFilterCfg, reason)
  if result{"changed"}.getBool(false):
    pushEvent("lootfilter:build-updated", $result)
    if reason != "manual" and gOnBuildFilterUpdatedToast != nil:
      gOnBuildFilterUpdatedToast(result{"message"}.getStr("Filtro da build atualizado — aperte Alt+Shift+F para recarregar"))

proc ensureTradeStatsCaches*() =
  if gStatsCacheLoaded: return
  let cDir = appDataDir() / "cache"
  gStatsPtCache = fetchTradeStatsPt(cDir)
  gStatsEnCache = fetchTradeStatsEn(cDir)
  gStatsCacheLoaded = true

proc buildCustomItemJson*(item: ParsedItem): JsonNode =
  if not item.valid: return newJNull()
  ensureTradeStatsCaches()
  let mods = parseItemModsForCustomSearch(item, gStatsPtCache, gStatsEnCache)
  var modsArr = newJArray()
  for m in mods:
    modsArr.add(%*{
      "text": m.text,
      "statId": m.statId,
      "value": m.value,
      "hasNumber": m.hasNumber,
      "isImplicit": m.isImplicit,
      "enabled": m.enabled
    })
  %*{
    "name": item.name,
    "baseType": item.baseType,
    "itemClass": item.itemClass,
    "tradeCategory": trade2CategoryForItemClass(item.itemClass),
    "lang": item.lang,
    "mods": modsArr
  }

proc ensureEnGuideTitlesCache(repoRoot: string) =
  if gEnGuideTitlesLoaded: return
  gEnGuideTitlesCache = initTable[string, string]()
  for cand in [
    repoRoot / "renderer" / "public" / "data" / "en" / "guide.json",
    repoRoot / "dist" / "guia-do-exilado" / "browser" / "data" / "en" / "guide.json"
  ]:
    if fileExists(cand):
      try:
        let j = parseJson(readFile(cand))
        if j.kind == JObject:
          for k, v in j:
            let t = v{"title"}.getStr("").strip()
            if t.len > 0:
              gEnGuideTitlesCache[k] = t
          break
      except CatchableError:
        discard
  gEnGuideTitlesLoaded = true

proc ensureQuestAliasesPtCache(repoRoot: string) =
  if gQuestAliasesPtLoaded: return
  gQuestAliasesPtCache = initTable[string, string]()
  for cand in [
    repoRoot / "renderer" / "public" / "data" / "quests.json",
    repoRoot / "dist" / "guia-do-exilado" / "browser" / "data" / "quests.json"
  ]:
    if fileExists(cand):
      try:
        let j = parseJson(readFile(cand))
        let arr = j{"quests"}
        if arr != nil and arr.kind == JArray:
          for q in arr:
            let en = q{"name"}.getStr("").strip()
            let pt = q{"namePt"}.getStr("").strip().toLowerAscii()
            if en.len > 0 and pt.len >= 5:
              gQuestAliasesPtCache[pt] = en
          break
      except CatchableError:
        discard
  gQuestAliasesPtLoaded = true

proc ensureAsyncPriceLock() =
  if not gAsyncPriceLockInit:
    initLock(gAsyncPriceLock)
    gAsyncPriceLockInit = true

proc pushTradeWhisperListEvent() =
  var arr = newJArray()
  for w in gTradeWhispers:
    arr.add(w)
  pushEvent("trade:whispers", $arr)

proc onClientTradeEvent*(ev: LogEvent): bool =
  ## Processa whispers de trade (`@From`/`@To`) e entrada/saída de área do comprador.
  ## Retorna `true` se chegou um novo whisper de entrada para exibir o `#tradeDock`.
  case ev.kind
  of leWhisperIn:
    if ev.tradeItem.len == 0 and "buy" notin ev.whisperText.toLowerAscii() and "comprar" notin ev.whisperText.toLowerAscii():
      return false
    inc gTradeWhisperSeq
    let node = %*{
      "id": gTradeWhisperSeq,
      "buyer": ev.character,
      "item": (if ev.tradeItem.len > 0: ev.tradeItem else: ev.whisperText),
      "price": ev.tradePrice,
      "league": ev.tradeLeague,
      "stashTab": ev.stashTab,
      "stashLeft": ev.stashLeft,
      "stashTop": ev.stashTop,
      "inArea": false,
      "time": ev.timeStr,
      "raw": ev.whisperText
    }
    gTradeWhispers.insert(node, 0)
    if gTradeWhispers.len > 8:
      gTradeWhispers.setLen(8)
    pushTradeWhisperListEvent()
    return true
  of leAreaJoin:
    var changed = false
    let whoLow = ev.character.toLowerAscii()
    for i in 0 ..< gTradeWhispers.len:
      if gTradeWhispers[i]{"buyer"}.getStr("").toLowerAscii() == whoLow:
        gTradeWhispers[i]["inArea"] = %true
        changed = true
    if changed: pushTradeWhisperListEvent()
  of leAreaLeave:
    var changed = false
    let whoLow = ev.character.toLowerAscii()
    for i in 0 ..< gTradeWhispers.len:
      if gTradeWhispers[i]{"buyer"}.getStr("").toLowerAscii() == whoLow:
        gTradeWhispers[i]["inArea"] = %false
        changed = true
    if changed: pushTradeWhisperListEvent()
  else:
    discard
  false

proc sanitizeWhisperBuyer*(raw: string): string =
  ## Rejeita qualquer buyer vazio, longo demais ou com CR/LF, espaço, controle ou separadores de comando.
  let s = raw.strip()
  if s.len == 0 or s.len > 48:
    return ""
  for ch in s:
    if uint8(ch) < 33'u8 or uint8(ch) == 127'u8 or ch in {'/', '@', ';', '\\', '\'', '"'}:
      return ""
  s

proc isAsyncQuickPriceBusy*(): bool =
  ensureAsyncPriceLock()
  withLock gAsyncPriceLock:
    result = gAsyncPriceBusy

proc shutdownAsyncQuickPrice*() =
  ensureAsyncPriceLock()
  var needJoin = false
  withLock gAsyncPriceLock:
    if gAsyncPriceThreadSpawned:
      needJoin = true
      gAsyncPriceThreadSpawned = false
  if needJoin:
    joinThread(gAsyncPriceThread)
  withLock gAsyncPriceLock:
    gAsyncPriceBusy = false
    gAsyncPriceReady = false
    gAsyncPriceLen = 0

proc asyncQuickPriceWorker(req: AsyncPriceReq) {.thread.} =
  {.cast(gcsafe).}:
    let item = parseItemText(req.rawText)
    let pr = checkItemPrice(item, req.league, req.lang, req.cookie)
    var label = ""
    var rangeTxt = ""
    var warning = ""
    let summary = if pr.ok: pr.summary else: pr.error
    if pr.estimate.ok:
      label = formatExPrice(pr.estimate.medianEx, req.divRate)
      rangeTxt = fmtEx(pr.estimate.p25Ex) & "–" & fmtEx(pr.estimate.p75Ex) & " ex"
      if pr.estimate.suspectCluster:
        warning = $pr.estimate.suspectLow & " anúncio(s) suspeito(s) muito abaixo"
      elif pr.estimate.lowConfidence:
        warning = "Poucos anúncios, estimativa fraca"
    let rawLow = item.rawText.toLowerAscii()
    let isRit = ("tribute" in rawLow) or ("deferral cost" in rawLow) or ("omen of" in rawLow) or ("presságio" in rawLow)
    let estEx = if pr.estimate.ok: pr.estimate.medianEx else: 0.0
    let ritualAction = if isRit and estEx >= 10.0: "DEFER / COMPRAR" else: ""
    let ilvlMin = if needsIlvlMinFilter(item): item.itemLevel else: 0
    var craftNode = newJNull()
    try:
      if req.craftJson.len > 2: craftNode = parseJson(req.craftJson)
    except CatchableError:
      craftNode = newJNull()
    var payload = $(%*{
      "ok": pr.ok,
      "loading": false,
      "x": req.rx,
      "y": req.ry,
      "name": item.name,
      "baseType": item.baseType,
      "label": label,
      "summary": summary,
      "range": rangeTxt,
      "warning": warning,
      "fallbackOnline": pr.usedFallbackOnline,
      "ilvlMin": ilvlMin,
      "ritualAction": ritualAction,
      "quickStats": summarizeItemQuickStats(item).label,
      "craft": craftNode
    })
    if payload.len > gAsyncPriceBuf.len:
      payload = $(%*{"ok": pr.ok, "loading": false, "x": req.rx, "y": req.ry, "label": label, "summary": "ok"})
    withLock gAsyncPriceLock:
      let n = min(payload.len, gAsyncPriceBuf.len)
      if n > 0:
        copyMem(addr gAsyncPriceBuf[0], unsafeAddr payload[0], n)
      gAsyncPriceLen = n
      gAsyncPriceReady = true
      gAsyncPriceBusy = false

proc pollAsyncQuickPrice*() =
  ensureAsyncPriceLock()
  var msg = ""
  withLock gAsyncPriceLock:
    if gAsyncPriceReady and gAsyncPriceLen > 0:
      msg = newString(gAsyncPriceLen)
      copyMem(addr msg[0], addr gAsyncPriceBuf[0], gAsyncPriceLen)
      gAsyncPriceReady = false
      gAsyncPriceLen = 0
  if msg.len > 0:
    pushEvent("screen:quick-price", msg)

proc persistGuideStepId(stepId: string) =
  let fp = appDataDir() / "state.json"
  var root = newJObject()
  if fileExists(fp):
    try:
      let parsed = parseJson(readFile(fp))
      if parsed.kind == JObject:
        root = parsed
    except CatchableError:
      discard
  if not root.hasKey("guide") or root["guide"].kind != JObject:
    root["guide"] = newJObject()
  root["guide"]["stepId"] = %stepId
  try:
    createDir(appDataDir())
    writeFile(fp, $root)
  except CatchableError:
    discard

proc loadScanCalibration() =
  if gScanCalibLoaded: return
  gScanCalibLoaded = true
  let fp = appDataDir() / "scan_calib.json"
  if not fileExists(fp): return
  try:
    let j = parseJson(readFile(fp))
    gScanInvOffX = clamp(j{"invDx"}.getInt(0), -200, 200)
    gScanInvOffY = clamp(j{"invDy"}.getInt(0), -200, 200)
    gScanRitOffX = clamp(j{"ritDx"}.getInt(0), -200, 200)
    gScanRitOffY = clamp(j{"ritDy"}.getInt(0), -200, 200)
  except CatchableError:
    discard

proc saveScanCalibration() =
  try:
    createDir(appDataDir())
    writeFile(appDataDir() / "scan_calib.json", $(%*{
      "invDx": gScanInvOffX, "invDy": gScanInvOffY,
      "ritDx": gScanRitOffX, "ritDy": gScanRitOffY
    }))
  except CatchableError:
    discard

proc buildCalibJson(sw, sh: int): JsonNode =
  let gi = inventoryGridRect(sw, sh, gScanInvOffX, gScanInvOffY)
  let gr = ritualGridRect(sw, sh, gScanRitOffX, gScanRitOffY)
  %*{
    "invDx": gScanInvOffX, "invDy": gScanInvOffY,
    "ritDx": gScanRitOffX, "ritDy": gScanRitOffY,
    "invRect": {"x": gi.x, "y": gi.y, "cell": gi.cellSize, "cols": gi.cols, "rows": gi.rows},
    "ritRect": {"x": gr.x, "y": gr.y, "cell": gr.cellSize, "cols": gr.cols, "rows": gr.rows}
  }

proc runScreenScanNow*(st: var OverlayState, runOcr = true): string =
  loadScanCalibration()
  let rect = getForegroundClientRect()
  let sx = if rect.ok and rect.w >= 640 and rect.h >= 480: rect.x else: 0'i32
  let sy = if rect.ok and rect.w >= 640 and rect.h >= 480: rect.y else: 0'i32
  let sw = if rect.ok and rect.w >= 640 and rect.h >= 480: rect.w else: max(800'i32, GetSystemMetrics(0))
  let sh = if rect.ok and rect.w >= 640 and rect.h >= 480: rect.h else: max(600'i32, GetSystemMetrics(1))
  let bgra = captureScreenRectBgra(sx, sy, sw, sh)
  let cDir = appDataDir() / "cache"
  if gIconSigsCache.len == 0:
    gIconSigsCache = ensureIconSignatures(cDir, st.eco.priceByName)
  let divRate = if st.eco.divineInExalted > 0.0: st.eco.divineInExalted else: 120.0
  var invArr = newJArray()
  var ritArr = newJArray()
  var invTotalEx = 0.0
  if bgra.len > 0 and gIconSigsCache.len > 0:
    let inv = scanInventoryBgra(bgra, int(sw), int(sh), gIconSigsCache, st.eco.priceByName, divRate, offX = gScanInvOffX, offY = gScanInvOffY)
    for it in inv:
      invTotalEx += it.exalted
      invArr.add(%*{
        "col": it.col, "row": it.row, "x": it.x, "y": it.y, "w": it.w, "h": it.h,
        "name": it.name, "exalted": it.exalted, "divine": it.divine,
        "label": it.label, "dist": it.dist, "best": it.best
      })
    let rit = scanRitualBgra(bgra, int(sw), int(sh), gIconSigsCache, st.eco.priceByName, divRate, offX = gScanRitOffX, offY = gScanRitOffY)
    for it in rit:
      ritArr.add(%*{
        "col": it.col, "row": it.row, "x": it.x, "y": it.y, "w": it.w, "h": it.h,
        "name": it.name, "exalted": it.exalted, "divine": it.divine,
        "label": it.label, "dist": it.dist, "best": it.best
      })
  if invTotalEx > 0.0:
    gSessionTelemetry.recordLootSnapshot(invTotalEx)
  var expArr = newJArray()
  var tacArr = newJArray()
  if runOcr and bgra.len > 0:
    let combo = scanExpeditionAndTacticalOcr(bgra, int(sw), int(sh), 0, 0, st.eco.priceByName, divRate)
    for it in combo.expedition:
      expArr.add(%*{
        "x": it.x, "y": it.y, "w": it.w, "h": it.h,
        "rawText": it.rawText, "matchedName": it.matchedName,
        "qty": it.qty, "unitEx": it.unitEx, "totalEx": it.totalEx,
        "label": it.label, "best": it.best
      })
    for tb in combo.tactical:
      tacArr.add(%*{
        "x": tb.x, "y": tb.y, "w": tb.w, "h": tb.h,
        "rawText": tb.rawText, "label": tb.label,
        "tone": tb.tone, "category": tb.category
      })
  let payload = %*{
    "ok": true,
    "winW": int(sw),
    "winH": int(sh),
    "sigsCount": gIconSigsCache.len,
    "invTotalEx": round(invTotalEx * 100.0) / 100.0,
    "calib": buildCalibJson(int(sw), int(sh)),
    "inventory": invArr,
    "ritual": ritArr,
    "expedition": expArr,
    "tactical": tacArr,
    "customItem": buildCustomItemJson(st.lastItem)
  }
  gLastScreenScanJson = $payload
  pushEvent("screen:scan", gLastScreenScanJson)
  gLastScreenScanJson

proc runQuestScanNow*(st: var OverlayState): string =
  let rect = getForegroundClientRect()
  let sx = if rect.ok and rect.w >= 640 and rect.h >= 480: rect.x else: 0'i32
  let sy = if rect.ok and rect.w >= 640 and rect.h >= 480: rect.y else: 0'i32
  let sw = if rect.ok and rect.w >= 640 and rect.h >= 480: rect.w else: max(800'i32, GetSystemMetrics(0))
  let sh = if rect.ok and rect.w >= 640 and rect.h >= 480: rect.h else: max(600'i32, GetSystemMetrics(1))
  let bgra = captureScreenRectBgra(sx, sy, sw, sh)
  ensureEnGuideTitlesCache(st.repoRoot)
  ensureQuestAliasesPtCache(st.repoRoot)
  let qRes = scanQuestTrackerOcr(bgra, int(sw), int(sh), st.campData.steps, gEnGuideTitlesCache, st.progress.currentStepIdx, st.campData.areas, gQuestAliasesPtCache)
  if qRes.ok and qRes.matchedStepIdx >= st.progress.currentStepIdx and qRes.matchedStepIdx >= 0:
    st.progress.currentStepIdx = qRes.matchedStepIdx
    persistGuideStepId(qRes.matchedStepId)
    pushEvent("state:changed", $(%*{"guide": {"stepId": qRes.matchedStepId, "stepIdx": qRes.matchedStepIdx}}))
    st.setStatus("Quest detectada: " & qRes.matchedTitle)
  let payload = $(%*{
    "ok": qRes.ok,
    "matchedStepIdx": qRes.matchedStepIdx,
    "matchedStepId": qRes.matchedStepId,
    "matchedTitle": qRes.matchedTitle,
    "completedStepIds": qRes.completedStepIds,
    "matchedLines": qRes.matchedLines,
    "advanced": qRes.advanced
  })
  pushEvent("quest:scan", payload)
  payload

proc runQuickCtrlCPrice*(st: var OverlayState, item: ParsedItem, curX, curY: int32): string =
  if not item.valid:
    return """{"ok":false}"""
  st.lastItem = item
  let rect = getForegroundClientRect()
  let ox = if rect.ok: rect.x else: 0'i32
  let oy = if rect.ok: rect.y else: 0'i32
  let rx = max(8, int(curX - ox))
  let ry = max(8, int(curY - oy))
  let divRate = if st.eco.divineInExalted > 0.0: st.eco.divineInExalted else: 120.0
  let ilvlMin = if needsIlvlMinFilter(item): item.itemLevel else: 0

  var label = ""
  var summary = ""
  var rangeTxt = ""
  var warning = ""
  var fallbackOnline = false
  var ok = false
  var estEx = 0.0

  # Lookup instantâneo local (0 ms) para moedas, runas, ômens e únicos já cacheados do poe.ninja
  if item.rarity in [irCurrency, irUnique] and not needsIlvlMinFilter(item) and st.eco.priceByName.len > 0:
    let nmLow = item.name.toLowerAscii().strip()
    let bsLow = item.baseType.toLowerAscii().strip()
    let ex = if st.eco.priceByName.hasKey(nmLow): st.eco.priceByName[nmLow]
             elif bsLow.len > 0 and st.eco.priceByName.hasKey(bsLow): st.eco.priceByName[bsLow]
             else: 0.0
    if ex > 0.0:
      ok = true
      estEx = ex
      label = formatExPrice(ex, divRate)
      summary = "poe.ninja · " & label

  if not ok:
    let lg = if st.cfg.league.len > 0: st.cfg.league else: "Standard"
    let pr = checkItemPrice(item, lg, st.cfg.lang, st.cfg.tradeCookie, "", "", st.eco.priceByName)
    st.lastPrice = pr
    ok = pr.ok
    fallbackOnline = pr.usedFallbackOnline
    summary = if pr.ok: pr.summary else: pr.error
    if pr.estimate.ok:
      estEx = pr.estimate.medianEx
      label = formatExPrice(pr.estimate.medianEx, divRate)
      rangeTxt = fmtEx(pr.estimate.p25Ex) & "–" & fmtEx(pr.estimate.p75Ex) & " ex"
      if pr.estimate.suspectCluster:
        warning = $pr.estimate.suspectLow & " anúncio(s) suspeito(s) muito abaixo"
      elif pr.estimate.lowConfidence:
        warning = "Poucos anúncios, estimativa fraca"

  let rawLow = item.rawText.toLowerAscii()
  let isRitualItem = ("tribute" in rawLow) or ("deferral cost" in rawLow) or ("omen of" in rawLow) or ("presságio" in rawLow)
  let ritualAction = if isRitualItem and estEx >= 10.0: "DEFER / COMPRAR" else: ""
  let craftNode = craftInspectToJson(inspectItemCraft(item, st.repoRoot))

  let payload = $(%*{
    "ok": ok,
    "x": rx,
    "y": ry,
    "name": item.name,
    "baseType": item.baseType,
    "label": label,
    "summary": summary,
    "range": rangeTxt,
    "warning": warning,
    "fallbackOnline": fallbackOnline,
    "ilvlMin": ilvlMin,
    "ritualAction": ritualAction,
    "quickStats": summarizeItemQuickStats(item).label,
    "craft": craftNode,
    "customItem": buildCustomItemJson(item)
  })
  pushEvent("screen:quick-price", payload)
  payload

proc startQuickCtrlCPriceAsync*(st: var OverlayState, item: ParsedItem, curX, curY: int32) =
  ## Versão não-bloqueante do `Ctrl+C`: mostra imediatamente Tiers/P-S/Omen of Whittling
  ## (ou preço poe.ninja 0 ms) e dispara a consulta Trade2 em thread de fundo (0 ms de trava na UI).
  if not item.valid: return
  st.lastItem = item
  let rect = getForegroundClientRect()
  let ox = if rect.ok: rect.x else: 0'i32
  let oy = if rect.ok: rect.y else: 0'i32
  let rx = max(8, int(curX - ox))
  let ry = max(8, int(curY - oy))
  let divRate = if st.eco.divineInExalted > 0.0: st.eco.divineInExalted else: 120.0
  let ilvlMin = if needsIlvlMinFilter(item): item.itemLevel else: 0
  let craftNode = craftInspectToJson(inspectItemCraft(item, st.repoRoot))
  let quickStatsLbl = summarizeItemQuickStats(item).label
  let rawLow = item.rawText.toLowerAscii()
  let isRit = ("tribute" in rawLow) or ("deferral cost" in rawLow) or ("omen of" in rawLow) or ("presságio" in rawLow)

  # Fast-path 0 ms local cache (poe.ninja)
  if item.rarity in [irCurrency, irUnique] and not needsIlvlMinFilter(item) and st.eco.priceByName.len > 0:
    let nmLow = item.name.toLowerAscii().strip()
    let bsLow = item.baseType.toLowerAscii().strip()
    let ex = if st.eco.priceByName.hasKey(nmLow): st.eco.priceByName[nmLow]
             elif bsLow.len > 0 and st.eco.priceByName.hasKey(bsLow): st.eco.priceByName[bsLow]
             else: 0.0
    if ex > 0.0:
      let lbl = formatExPrice(ex, divRate)
      pushEvent("screen:quick-price", $(%*{
        "ok": true, "loading": false, "x": rx, "y": ry,
        "name": item.name, "baseType": item.baseType,
        "label": lbl, "summary": "poe.ninja · " & lbl,
        "range": "", "warning": "", "fallbackOnline": false,
        "ilvlMin": ilvlMin,
        "ritualAction": (if isRit and ex >= 10.0: "DEFER / COMPRAR" else: ""),
        "quickStats": quickStatsLbl,
        "craft": craftNode,
        "customItem": (if gStatsCacheLoaded: buildCustomItemJson(item) else: newJNull())
      }))
      return

  # Emit immediate preview with Craft tiers + Whittling target before network call
  pushEvent("screen:quick-price", $(%*{
    "ok": true, "loading": true, "x": rx, "y": ry,
    "name": item.name, "baseType": item.baseType,
    "label": "...", "summary": "Consultando Trade2...",
    "range": "", "warning": "", "fallbackOnline": false,
    "ilvlMin": ilvlMin, "ritualAction": "",
    "quickStats": quickStatsLbl,
    "craft": craftNode,
    "customItem": (if gStatsCacheLoaded: buildCustomItemJson(item) else: newJNull())
  }))

  ensureAsyncPriceLock()
  var canSpawn = false
  var needJoin = false
  withLock gAsyncPriceLock:
    if not gAsyncPriceBusy:
      if gAsyncPriceThreadSpawned:
        needJoin = true
        gAsyncPriceThreadSpawned = false
      gAsyncPriceBusy = true
      canSpawn = true
  if needJoin:
    joinThread(gAsyncPriceThread)
  if canSpawn:
    let req = AsyncPriceReq(
      rawText: item.rawText,
      league: (if st.cfg.league.len > 0: st.cfg.league else: "Standard"),
      lang: st.cfg.lang,
      cookie: st.cfg.tradeCookie,
      rx: rx, ry: ry, divRate: divRate,
      craftJson: $craftNode
    )
    createThread(gAsyncPriceThread, asyncQuickPriceWorker, req)
    withLock gAsyncPriceLock:
      gAsyncPriceThreadSpawned = true

proc ensurePoe2Kb*(repoRoot: string) =
  if not gPoe2Kb.loaded:
    gPoe2Kb = loadPoe2Knowledge(repoRoot)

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

proc setFollowActiveId*(activeId: string): bool =
  ## Persists follow.activeId in config.json atomically, preserving other config fields.
  let dir = appDataDir()
  let cfgFp = dir / "config.json"
  try:
    createDir(dir)
    var root = newJObject()
    if fileExists(cfgFp):
      try:
        let parsed = parseFile(cfgFp)
        if parsed.kind == JObject: root = parsed
      except CatchableError:
        discard
    if not root.hasKey("follow") or root["follow"].kind != JObject:
      root["follow"] = %*{"enabled": true, "notify": true, "pos": newJNull(), "pinned": false}
    root["follow"]["activeId"] = %activeId
    let tmp = cfgFp & ".tmp"
    writeFile(tmp, $root)
    try:
      moveFile(tmp, cfgFp)
    except CatchableError:
      writeFile(cfgFp, $root)
      try: removeFile(tmp)
      except CatchableError: discard
    result = true
  except CatchableError:
    result = false

proc saveFollowBuildFile*(idStr: string, payload: JsonNode): bool =
  let fDir = appDataDir() / "follow"
  try:
    createDir(fDir)
    let fp = fDir / (idStr & ".json")
    let tmp = fp & ".tmp"
    writeFile(tmp, $payload)
    try:
      moveFile(tmp, fp)
    except CatchableError:
      writeFile(fp, $payload)
      try: removeFile(tmp)
      except CatchableError: discard
    result = true
  except CatchableError:
    result = false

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
  TradeSiteHost

proc loadLiveStateJson*(st: OverlayState): string =
  var sArr = newJArray()
  var fArr = newJArray()
  for e in st.liveEntries:
    sArr.add(%*{
      "id": $e.uid,
      "name": if e.info.league.len > 0: e.info.league else: e.info.searchId,
      "league": e.info.league,
      "searchId": e.info.searchId,
      "url": TradeSiteOrigin & "/trade/search/poe2/" & urlEnc(e.info.league) & "/" & e.info.searchId,
      "status": liveStatus(e),
      "reason": e.pausedReason,
      "expiresAt": e.expiresAtMs,
      "found": e.hitsReceived,
      "maxPrice": newJNull(),
    })
    for h in e.recentHits:
      if h.id in gLiveDismissed: continue
      fArr.add(%*{
        "key": h.id,
        "searchId": $e.uid,
        "searchName": if h.searchName.len > 0: h.searchName else: e.info.searchId,
        "at": h.foundAtMs,
        "name": h.name,
        "typeLine": if h.typeLine.len > 0: h.typeLine else: h.name,
        "rarity": h.rarity,
        "icon": h.icon,
        "ilvl": h.ilvl,
        "price": if h.priceCurrency.len > 0: %*{"amount": h.priceAmount, "currency": h.priceCurrency, "text": h.priceCurrency, "image": ""} else: newJNull(),
        "online": h.online,
        "tokenExp": h.tokenExpMs,
        "canTravel": h.hideoutToken.len > 0,
        "canWhisper": h.whisper.len > 0,
      })
  $(%*{"searches": sArr, "found": fArr, "max": 10, "maxSaved": 30, "runMs": LiveRunMs, "warnMs": LiveWarnMs})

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

proc queryParam(rawUrl, key: string): string =
  let qIdx = rawUrl.find('?')
  if qIdx < 0: return ""
  for part in rawUrl[qIdx + 1 .. ^1].split('&'):
    let eq = part.find('=')
    if eq > 0 and part[0 ..< eq] == key:
      var s = part[eq + 1 .. ^1]
      var decoded = newStringOfCap(s.len)
      var i = 0
      while i < s.len:
        if s[i] == '%' and i + 2 < s.len:
          try: decoded.add(chr(parseHexInt(s[i + 1 .. i + 2]))); i += 3; continue
          except CatchableError: discard
        elif s[i] == '+': decoded.add(' ')
        else: decoded.add(s[i])
        inc i
      return decoded
  ""

proc poe2KitSettingsPath(): string =
  appDataDir() / "poe2-kit.json"

proc loadPoe2KitSettings*() =
  let fp = poe2KitSettingsPath()
  if not fileExists(fp): return
  try:
    let j = parseFile(fp)
    if j.kind == JObject:
      if j.hasKey("bossAlertsEnabled"): gBossAlertsEnabled = j["bossAlertsEnabled"].getBool(true)
      if j.hasKey("waystoneProfile"): gWaystoneProfile = j["waystoneProfile"].getStr("all")
      if j.hasKey("spiritBudget") and j["spiritBudget"].kind == JObject:
        gSpiritBudgetJson = $j["spiritBudget"]
  except CatchableError: discard

proc savePoe2KitSettings*() =
  let fp = poe2KitSettingsPath()
  try:
    createDir(parentDir(fp))
    let sp = try: parseJson(gSpiritBudgetJson) except CatchableError: newJObject()
    writeFile(fp, $(%*{"bossAlertsEnabled": gBossAlertsEnabled, "waystoneProfile": gWaystoneProfile, "spiritBudget": sp}))
  except CatchableError: discard

initLock(gLeaguesLock)

proc fetchPoE2LeaguesNetwork(): JsonNode {.gcsafe.} =
  var listArr = newJArray()
  var listIds: seq[string] = @[]
  var tradeOk = false
  let tResp = httpRequest("GET", TradeLegacyHost, TradeLeaguesPath, "Accept: application/json\r\n" & TradeEnHeaders, "", 4500)
  if tResp.statusCode == 200:
    try:
      let tj = parseJson(tResp.body)
      if tj.kind == JObject and tj.hasKey("result") and tj["result"].kind == JArray:
        for el in tj["result"]:
          let id = el{"id"}.getStr("").strip()
          let txt = el{"text"}.getStr(id).strip()
          if id.len > 0 and id notin listIds:
            listIds.add(id)
            listArr.add(%*{"id": id, "text": (if txt.len > 0: txt else: id)})
        tradeOk = listArr.len > 0
    except CatchableError:
      discard

  var econLeagues: JsonNode = nil
  let nResp = httpRequest("GET", "poe.ninja", "/poe2/api/data/index-state", "Accept: application/json\r\n", "", 4500)
  if nResp.statusCode == 200:
    try:
      let nj = parseJson(nResp.body)
      if nj.kind == JObject and nj.hasKey("economyLeagues") and nj["economyLeagues"].kind == JArray:
        econLeagues = nj["economyLeagues"]
    except CatchableError:
      discard

  if not tradeOk and econLeagues != nil:
    for el in econLeagues:
      let nm = el{"name"}.getStr("").strip()
      if nm.len > 0 and nm notin listIds:
        listIds.add(nm)
        listArr.add(%*{"id": nm, "text": nm})

  var suggested = ""
  if econLeagues != nil:
    for el in econLeagues:
      let indexed = el{"indexed"}.getBool(false)
      let hc = el{"hardcore"}.getBool(false)
      let nm = el{"name"}.getStr("").strip()
      if indexed and not hc and nm.len > 0 and nm != "Standard" and nm in listIds:
        suggested = nm
        break

  if suggested.len == 0:
    for id in listIds:
      let low = id.toLowerAscii()
      if not (low.startsWith("hc ") or low.startsWith("hardcore") or low.startsWith("standard") or low.startsWith("ssf")):
        suggested = id
        break

  if suggested.len == 0 and listIds.len > 0:
    suggested = listIds[0]

  if listArr.len == 0:
    listArr.add(%*{"id": "Standard", "text": "Standard"})
    listArr.add(%*{"id": "Hardcore", "text": "Hardcore"})
    suggested = "Standard"
  %*{"list": listArr, "suggested": suggested}

proc storeLeaguesCacheRaw(raw: string, atMs: int64) {.gcsafe.} =
  if raw.len == 0 or raw.len > gLeaguesCacheBuf.len: return
  {.cast(gcsafe).}:
    acquire(gLeaguesLock)
    for i in 0 ..< raw.len:
      gLeaguesCacheBuf[i] = raw[i]
    gLeaguesCacheLen = raw.len
    gLeaguesCacheMs = atMs
    release(gLeaguesLock)

proc loadLeaguesCacheRaw(): tuple[raw: string, atMs: int64] {.gcsafe.} =
  {.cast(gcsafe).}:
    acquire(gLeaguesLock)
    let n = gLeaguesCacheLen
    let atMs = gLeaguesCacheMs
    if n > 0 and n <= gLeaguesCacheBuf.len:
      result.raw = newString(n)
      for i in 0 ..< n:
        result.raw[i] = gLeaguesCacheBuf[i]
    result.atMs = atMs
    release(gLeaguesLock)

proc warmLeaguesWorker() {.thread, gcsafe.} =
  let res = fetchPoE2LeaguesNetwork()
  storeLeaguesCacheRaw($res, int64(epochTime() * 1000.0))

proc startWarmLeaguesAsync*() =
  if gWarmLeaguesStarted: return
  gWarmLeaguesStarted = true
  createThread(gWarmLeaguesThread, warmLeaguesWorker)

proc cachedSuggestedLeague*(): string =
  if gLeaguesCacheJson != nil and gLeaguesCacheJson.kind == JObject:
    let s = gLeaguesCacheJson{"suggested"}.getStr("").strip()
    if s.len > 0: return s
  let (raw, _) = loadLeaguesCacheRaw()
  if raw.len > 2:
    try:
      let j = parseJson(raw)
      return j{"suggested"}.getStr("").strip()
    except CatchableError:
      discard
  ""

proc fetchPoE2Leagues*(force = false): JsonNode =
  let nowMs = int64(epochTime() * 1000.0)
  if not force and gLeaguesCacheJson != nil and (nowMs - gLeaguesCacheMs) < 30'i64 * 60'i64 * 1000'i64:
    return gLeaguesCacheJson
  if not force:
    let (raw, atMs) = loadLeaguesCacheRaw()
    if raw.len > 2 and (nowMs - atMs) < 30'i64 * 60'i64 * 1000'i64:
      try:
        return parseJson(raw)
      except CatchableError:
        discard
  let res = fetchPoE2LeaguesNetwork()
  let listNode = res{"list"}
  if listNode != nil and listNode.kind == JArray and listNode.len > 0 and
     not (listNode.len == 2 and res{"suggested"}.getStr("") == "Standard" and listNode[0]{"id"}.getStr("") == "Standard"):
    gLeaguesCacheJson = res
    storeLeaguesCacheRaw($res, nowMs)
  res

proc resolveEffectiveLeague*(explicitLeague: string, cfgNode: JsonNode, st: OverlayState): string =
  # Zero blocking network I/O on the GUI thread: uses explicit -> config -> warmed cache -> st.cfg -> Standard.
  let ex = explicitLeague.strip()
  if ex.len > 0: return ex
  if cfgNode != nil and cfgNode.kind == JObject:
    let pObj = cfgNode{"price"}
    if pObj != nil and pObj.kind == JObject:
      let lg = pObj{"league"}.getStr("").strip()
      if lg.len > 0: return lg
  let cachedSug = cachedSuggestedLeague()
  if cachedSug.len > 0: return cachedSug
  let stLg = st.cfg.league.strip()
  if stLg.len > 0: return stLg
  "Standard"

proc readAppConfigNode(): JsonNode =
  let cfgFp = appDataDir() / "config.json"
  if fileExists(cfgFp):
    try: return parseFile(cfgFp)
    except CatchableError: discard
  nil


# ---- Castles (faction war) backend: port of main/src/castles/* ----
var
  gCastlesWatcher: CastlesWatcher
  gCastlesReady = false

proc castlesWatcher(): var CastlesWatcher =
  if not gCastlesReady:
    gCastlesWatcher = initCastlesWatcher(appDataDir() / "castles-history.json")
    gCastlesReady = true
  gCastlesWatcher

proc castlesAccount(cfgNode: JsonNode): string =
  # config.castles.account -> config.price.accountName -> trade login profile.
  if cfgNode != nil and cfgNode.kind == JObject:
    let cObj = cfgNode{"castles"}
    if cObj != nil and cObj.kind == JObject:
      let a = cleanAccount(cObj{"account"}.getStr(""))
      if a.len > 0: return a
    let pObj = cfgNode{"price"}
    if pObj != nil and pObj.kind == JObject:
      let a = cleanAccount(pObj{"accountName"}.getStr(""))
      if a.len > 0: return a
  # The trade profile link writes Name-1234; the castle file uses Name#1234.
  let prof = gTradeAuthAccount.strip()
  let dash = prof.rfind('-')
  if dash > 0 and prof.len - dash == 5 and prof[dash + 1 .. ^1].allCharsInSet({'0'..'9'}):
    return cleanAccount(prof[0 ..< dash] & "#" & prof[dash + 1 .. ^1])
  ""

proc castlesLeague(cfgNode: JsonNode): string =
  # config.castles.league -> config.price.league -> the war league default.
  if cfgNode != nil and cfgNode.kind == JObject:
    let cObj = cfgNode{"castles"}
    if cObj != nil and cObj.kind == JObject:
      let lg = cleanLeague(cObj{"league"}.getStr(""))
      if lg.len > 0: return lg
    let pObj = cfgNode{"price"}
    if pObj != nil and pObj.kind == JObject:
      let lg = cleanLeague(pObj{"league"}.getStr(""))
      if lg.len > 0: return lg
  CastlesDefaultLeague

proc saveCastlesLeague(league: string) =
  # Same file the Electron main process writes (config.json in appData).
  let fp = appDataDir() / "config.json"
  var node = readAppConfigNode()
  if node == nil or node.kind != JObject: node = newJObject()
  var cObj = node{"castles"}
  if cObj == nil or cObj.kind != JObject: cObj = newJObject()
  cObj["league"] = %league
  node["castles"] = cObj
  try:
    createDir(parentDir(fp))
    writeFile(fp, $node)
  except CatchableError:
    discard

proc castlesStateBody(st: OverlayState, fetchMode: string): string =
  ## fetchMode: "auto" (state), "manual" (refresh), "none" (just report).
  let cfgNode = readAppConfigNode()
  let account = castlesAccount(cfgNode)
  var w = castlesWatcher()
  if w.league.len == 0:
    w.setLeague(castlesLeague(cfgNode))
  case fetchMode
  of "auto": w.ensureFresh(account)
  of "manual": discard w.refresh(account)
  else: discard
  gCastlesWatcher = w
  let body = $w.stateJson(account, st.cfg.lang)
  pushEvent("castles:state", body)
  pushEvent("castles:card", $w.cardJson(account))
  body

proc loadTradeSiteDataEnvelope*(pt: bool): string =
  let name = if pt: "trade-data-pt.json" else: "trade-data-en.json"
  let fp = appDataDir() / "price-data" / name
  if fileExists(fp):
    try:
      let raw = readFile(fp)
      let stripped = raw.strip()
      if stripped.len > 20 and stripped.startsWith("{") and "\"stats\"" in stripped:
        return """{"ok":true,"data":""" & raw & "}"
    except CatchableError:
      discard
  let langHdr = if pt: TradePtHeaders else: TradeEnHeaders
  var statsRes, itemsRes, staticRes: JsonNode
  try:
    for part in ["stats", "items", "static"]:
      let resp = httpRequest("GET", TradeSiteHost, TradeApiPrefix & "/data/" & part,
                             "Accept: application/json\r\n" & langHdr, "", 12000)
      if resp.statusCode != 200 or not resp.body.strip().startsWith("{"):
        if resp.statusCode == 403:
          return """{"ok":false,"error":"O site de trade pediu uma verificação. Abra a verificação, passe por ela e tente de novo.","status":403,"code":"blocked"}"""
        return $(%*{"ok": false, "error": "Falha ao baixar dados do trade (" & part & ": HTTP " & $resp.statusCode & ").", "status": resp.statusCode})
      let pj = parseJson(resp.body)
      if pj.kind != JObject or not pj.hasKey("result"):
        return $(%*{"ok": false, "error": "Resposta inválida ao baixar dados do trade (" & part & ").", "status": resp.statusCode})
      if part == "stats": statsRes = pj["result"]
      elif part == "items": itemsRes = pj["result"]
      else: staticRes = pj["result"]
    let assembled = %*{"stats": statsRes, "items": itemsRes, "static": staticRes, "at": int64(epochTime() * 1000.0)}
    let jsonStr = $assembled
    try:
      createDir(parentDir(fp))
      writeFile(fp, jsonStr)
    except CatchableError:
      discard
    return """{"ok":true,"data":""" & jsonStr & "}"
  except CatchableError as e:
    return $(%*{"ok": false, "error": "Erro ao carregar dados do trade: " & e.msg, "status": 0})

proc tradeHttpWithAnonFallback(httpMethod, pathAndQuery, body, baseHdrs, fallbackCookie: string,
                               timeoutMs = 12000'i32): tuple[resp: HttpResponse, usedCookie: bool] =
  let ck = activeTradeCookie(fallbackCookie)
  var hdrs = baseHdrs & "X-Requested-With: XMLHttpRequest\r\n"
  let usedCk = ck.len > 0
  if usedCk:
    hdrs &= "Cookie: " & ck & "\r\n"
  tradeGate.recordHit()
  let r1 = httpRequest(httpMethod, TradeSiteHost, pathAndQuery, hdrs, body, timeoutMs)
  tradeGate.syncFromHeaders(r1.headersRaw)
  let r1IsJson = r1.body.strip().startsWith("{")
  if usedCk and (r1.statusCode == 401 or (r1.statusCode == 403 and r1IsJson)):
    markTradeAuthExpired()
    let anonWait = tradeGate.waitMs()
    if anonWait <= 1500:
      tradeGate.recordHit()
      let r2 = httpRequest(httpMethod, TradeSiteHost, pathAndQuery, baseHdrs & "X-Requested-With: XMLHttpRequest\r\n", body, timeoutMs)
      tradeGate.syncFromHeaders(r2.headersRaw)
      return (r2, false)
  (r1, usedCk)

proc formatTradeErrorJson(resp: HttpResponse, usedCookie: bool, prefix: string): string =
  if resp.statusCode == 429:
    let rw = max(1, int((tradeGate.waitMs() + 999) div 1000))
    return $(%*{"ok": false, "error": "Limite de pesquisas atingido. Aguarde " & $rw & " s.", "retry": rw, "status": 429})
  var apiMsg = ""
  var apiCode = ""
  var isJson = false
  let trimmed = resp.body.strip()
  if trimmed.startsWith("{"):
    try:
      let ej = parseJson(trimmed)
      isJson = true
      let errObj = ej{"error"}
      if errObj != nil and errObj.kind == JObject:
        apiMsg = errObj{"message"}.getStr("")
        let codeNode = errObj{"code"}
        if codeNode != nil:
          apiCode = if codeNode.kind == JString: codeNode.getStr("") else: $codeNode
    except CatchableError:
      discard
  if resp.statusCode == 403 and not isJson and not usedCookie:
    return """{"ok":false,"error":"O site de trade pediu uma verificação. Abra a verificação, passe por ela e tente de novo.","status":403,"code":"blocked"}"""
  if resp.statusCode == 0:
    let msg = if resp.error.len > 0: resp.error else: "Sem conexão com o site de trade."
    return $(%*{"ok": false, "error": msg, "status": 0})
  let msg = if apiMsg.len > 0: apiMsg else: prefix & " HTTP " & $resp.statusCode
  if apiCode.len > 0:
    $(%*{"ok": false, "error": msg, "status": resp.statusCode, "code": apiCode})
  else:
    $(%*{"ok": false, "error": msg, "status": resp.statusCode})

proc emitTraderProgress(p: JsonNode) =
  pushEvent("pob-trader:progress", $p)

proc handleIpcRequest*(meth, rawUrl, reqBody: string, st: var OverlayState,
                       treeToFollow: proc(tp: TreePlan, idStr, repoRoot: string): JsonNode): tuple[handled: bool, status: string, body: string] =
  let urlPath = rawUrl.split('?')[0]
  let okTrue = """{"ok":true}"""

  # ---- EventBus ----
  if meth == "GET" and urlPath.startsWith("/api/events"):
    var sinceId = 0'i64
    let sinceStr = queryParam(rawUrl, "since")
    if sinceStr.len > 0:
      try: sinceId = parseBiggestInt(sinceStr)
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
  if meth == "POST" and (urlPath == "/api/files/open-item-log" or urlPath == "/api/files/open-debug-log" or urlPath == "/api/sessions/reveal"):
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
    return (true, "200 OK", $checkGithubUpdate(false))
  if meth == "POST" and urlPath == "/api/update/check":
    let res = $checkGithubUpdate(true)
    pushEvent("update:status", res)
    return (true, "200 OK", res)
  if meth == "POST" and urlPath == "/api/update/install":
    let ok = openLatestReleasePage()
    return (true, "200 OK", $(%*{"ok": ok, "url": RepoReleasesUrl}))
  if meth == "GET" and urlPath == "/api/obs/status":
    return (true, "200 OK", $(%*{"running": (st.obsPort > 0), "port": st.obsPort,
        "key": st.obsKey,
        "url": (if st.obsPort > 0: "http://127.0.0.1:" & $st.obsPort & "/?key=" & st.obsKey else: ""),
        "mirrorUrl": (if st.obsPort > 0: "http://127.0.0.1:" & $st.obsPort & "/?mirror=1&key=" & st.obsKey else: "")}))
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
          var fresh = importBuildUrl(srcUrl)
          if fresh.nodes.len <= 8 and isAllowedBuildScrapeUrl(srcUrl):
            let sc = scrapePageHiddenWebView2(srcUrl)
            if sc.ok:
              let sPlan = extractBuildFromScrapedPage(srcUrl, sc.html, sc.nextData, sc.text)
              if sPlan.nodes.len > fresh.nodes.len:
                fresh = sPlan
          if fresh.nodes.len > 0 and treeToFollow != nil:
            let fj = treeToFollow(fresh, curJson{"id"}.getStr("nim-refreshed"), st.repoRoot)
            discard saveFollowBuildFile(fj{"id"}.getStr("nim-refreshed"), fj)
            discard setFollowActiveId(fj{"id"}.getStr("nim-refreshed"))
            gFollowStoppedFlag = false
            pushEvent("follow:changed", $fj)
            discard syncBuildFilterForState(st, "follow-refresh")
            let changed = ($fj != raw)
            return (true, "200 OK", """{"ok":true,"data":{"build":""" & $fj & ""","changed":""" & $changed & "}}")
        return (true, "200 OK", """{"ok":true,"data":{"build":""" & raw & ""","changed":false}}""")
      except CatchableError: discard
    return (true, "200 OK", """{"ok":false,"error":"not-found"}""")
  if meth == "POST" and urlPath == "/api/follow/stage-skip":
    try:
      let j = parseJson(reqBody)
      let res = updateActiveFollowStage(j{"stageId"}.getStr(""), true, j{"skipped"}.getBool(false), false, newJNull())
      discard syncBuildFilterForState(st, "follow-stage-skip")
      return (true, "200 OK", res)
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"error":"invalid"}""")
  if meth == "POST" and urlPath == "/api/follow/stage-level":
    try:
      let j = parseJson(reqBody)
      let lvNode = if j.hasKey("level"): j["level"] else: newJNull()
      let res = updateActiveFollowStage(j{"stageId"}.getStr(""), false, false, true, lvNode)
      discard syncBuildFilterForState(st, "follow-stage-level")
      return (true, "200 OK", res)
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"error":"invalid"}""")
  if meth == "POST" and urlPath == "/api/follow/from-profile":
    if st.treePlan.nodes.len > 0 and treeToFollow != nil:
      let fj = treeToFollow(st.treePlan, "nim-profile", st.repoRoot)
      if saveFollowBuildFile("nim-profile", fj) and setFollowActiveId("nim-profile"):
        gFollowStoppedFlag = false
        pushEvent("follow:changed", $fj)
        discard syncBuildFilterForState(st, "follow-profile")
        return (true, "200 OK", """{"ok":true,"data":""" & $fj & "}")
    return (true, "200 OK", """{"ok":false,"error":"not-found"}""")
  if meth == "GET" and urlPath == "/api/follow/state":
    return (true, "200 OK", if gLastFollowStateJson.len > 1: gLastFollowStateJson else: "null")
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
  if meth == "POST" and urlPath == "/api/follow/item-trade":
    try:
      let j = parseJson(reqBody)
      let item = j{"item"}
      if item == nil or item.kind != JObject:
        return (true, "200 OK", """{"ok":false,"code":"empty","error":"item"}""")
      let nm = item{"name"}.getStr("").strip()
      let bs = item{"base"}.getStr("").strip()
      let sl = item{"slot"}.getStr("").strip()
      if nm.len == 0 and bs.len == 0 and sl.len == 0:
        return (true, "200 OK", """{"ok":false,"code":"empty","error":"item"}""")

      var cfgNode: JsonNode = nil
      let cfgFp = appDataDir() / "config.json"
      if fileExists(cfgFp):
        try: cfgNode = parseFile(cfgFp)
        except CatchableError: cfgNode = nil

      let lg = resolveEffectiveLeague(j{"league"}.getStr(""), cfgNode, st)

      var lang = ""
      if cfgNode != nil:
        let gn = cfgNode{"ui"}{"gameNames"}.getStr("").strip().toLowerAscii()
        if gn == "pt" or gn == "en":
          lang = gn
      if lang.len == 0:
        lang = st.cfg.lang

      var followState: JsonNode = nil
      if gLastFollowStateJson.len > 1:
        try: followState = parseJson(gLastFollowStateJson)
        except CatchableError: followState = nil

      var charLevel = st.progress.characterLevel
      if charLevel <= 0 and followState != nil and followState.kind == JObject:
        let lvN = followState{"level"}
        if lvN != nil and lvN.kind == JInt:
          charLevel = lvN.getInt(0)
      if charLevel <= 0 and cfgNode != nil and cfgNode.kind == JObject:
        let chObj = cfgNode{"character"}
        if chObj != nil and chObj.kind == JObject:
          let lvN = chObj{"level"}
          if lvN != nil and lvN.kind == JInt:
            charLevel = lvN.getInt(0)

      var maxLevel = charLevel
      if charLevel > 0 and followState != nil and followState.kind == JObject:
        let curNode = followState{"current"}
        let hereNode = followState{"here"}
        let startsNode = followState{"starts"}
        if curNode != nil and curNode.kind == JInt and hereNode != nil and hereNode.kind == JInt:
          let curIdx = curNode.getInt(-1)
          let hereIdx = hereNode.getInt(-1)
          if curIdx >= 0 and hereIdx >= 0 and curIdx != hereIdx and startsNode != nil and startsNode.kind == JArray and curIdx < startsNode.len:
            let stVal = startsNode[curIdx]
            if stVal.kind == JInt and stVal.getInt(0) > charLevel:
              maxLevel = 0

      let tradeDataFp = appDataDir() / "price-data" / "trade-data-en.json"
      # Always emit neutral EN trade URL (no /br/) so opening links never switches the browser's site language to pt-BR.
      let url = followItemTradeUrl(item, lg, "en", maxLevel, tradeDataFp)
      return (true, "200 OK", $(%*{"ok": true, "data": {"url": url}}))
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"code":"invalid","error":"item"}""")

  # ---- Trade / Price complete API ----
  if meth == "GET" and urlPath == "/api/price/data":
    return (true, "200 OK", loadTradeSiteDataEnvelope(pt = false))
  if meth == "GET" and urlPath == "/api/price/stats-pt":
    return (true, "200 OK", loadTradeSiteDataEnvelope(pt = true))
  if meth == "GET" and urlPath == "/api/price/leagues":
    let force = queryParam(rawUrl, "force") == "1" or queryParam(rawUrl, "force") == "true"
    return (true, "200 OK", $(%*{"ok": true, "data": fetchPoE2Leagues(force)}))
  if meth == "POST" and urlPath == "/api/price/search":
    try:
      let j = parseJson(reqBody)
      let cfgNode = readAppConfigNode()
      let league = resolveEffectiveLeague(j{"league"}.getStr(""), cfgNode, st)
      let q = $j{"query"}
      let waitMs = tradeGate.waitMs()
      if waitMs > 1500:
        let retrySec = max(1, int((waitMs + 999) div 1000))
        return (true, "200 OK", $(%*{"ok": false, "error": "Limite de pesquisas atingido. Aguarde " & $retrySec & " s.", "retry": retrySec, "status": 429}))
      let hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
      let (resp, usedCookie) = tradeHttpWithAnonFallback("POST", TradeApiPrefix & "/search/poe2/" & urlEnc(league), q, hdrs, st.cfg.tradeCookie, 12000)
      if resp.statusCode == 200 and resp.body.strip().startsWith("{"):
        return (true, "200 OK", """{"ok":true,"data":""" & resp.body & "}")
      return (true, "200 OK", formatTradeErrorJson(resp, usedCookie, "Trade"))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg, "status": 0}))
  if meth == "POST" and urlPath == "/api/price/fetch":
    try:
      let j = parseJson(reqBody)
      var ids: seq[string]
      if j.hasKey("ids") and j["ids"].kind == JArray:
        for el in j["ids"]: ids.add(el.getStr(""))
      let qid = j{"queryId"}.getStr("")
      let waitMs = tradeGate.waitMs()
      if waitMs > 1500:
        let retrySec = max(1, int((waitMs + 999) div 1000))
        return (true, "200 OK", $(%*{"ok": false, "error": "Limite de pesquisas atingido. Aguarde " & $retrySec & " s.", "retry": retrySec, "status": 429}))
      let hdrs = "Accept: application/json\r\n" & TradeEnHeaders
      let (resp, usedCookie) = tradeHttpWithAnonFallback("GET", TradeApiPrefix & "/fetch/" & ids.join(",") & "?query=" & urlEnc(qid) & "&realm=poe2", "", hdrs, st.cfg.tradeCookie, 12000)
      if resp.statusCode == 200:
        try:
          let rj = parseJson(resp.body)
          if rj.kind == JObject and rj.hasKey("result") and rj["result"].kind == JArray:
            return (true, "200 OK", """{"ok":true,"data":""" & $rj["result"] & "}")
        except CatchableError:
          discard
        return (true, "200 OK", """{"ok":true,"data":""" & resp.body & "}")
      return (true, "200 OK", formatTradeErrorJson(resp, usedCookie, "Fetch"))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg, "status": 0}))
  if meth == "POST" and urlPath == "/api/price/exchange":
    try:
      let j = parseJson(reqBody)
      let cfgNode = readAppConfigNode()
      let league = resolveEffectiveLeague(j{"league"}.getStr(""), cfgNode, st)
      let q = $j{"query"}
      let waitMs = tradeGate.waitMs()
      if waitMs > 1500:
        let retrySec = max(1, int((waitMs + 999) div 1000))
        return (true, "200 OK", $(%*{"ok": false, "error": "Limite de pesquisas atingido. Aguarde " & $retrySec & " s.", "retry": retrySec, "status": 429}))
      let hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
      let (resp, usedCookie) = tradeHttpWithAnonFallback("POST", TradeApiPrefix & "/exchange/poe2/" & urlEnc(league), q, hdrs, st.cfg.tradeCookie, 12000)
      if resp.statusCode == 200 and resp.body.strip().startsWith("{"):
        return (true, "200 OK", """{"ok":true,"data":""" & resp.body & "}")
      return (true, "200 OK", formatTradeErrorJson(resp, usedCookie, "Exchange"))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg, "status": 0}))
  if meth == "POST" and urlPath == "/api/price/travel":
    try:
      let j = parseJson(reqBody)
      let token = j{"token"}.getStr("")
      let ck = activeTradeCookie(st.cfg.tradeCookie)
      if ck.len == 0:
        return (true, "200 OK", """{"ok":false,"error":"Login necessário para teleportar ao hideout.","status":401}""")
      let hdrs = "Content-Type: application/json\r\n" & TradeEnHeaders & "Cookie: " & ck & "\r\n"
      let resp = httpRequest("POST", TradeSiteHost, TradeApiPrefix & "/whisper", hdrs, $(%*{"token": token}), 10000)
      if resp.statusCode == 200:
        return (true, "200 OK", """{"ok":true,"data":true}""")
      return (true, "200 OK", $(%*{"ok": false, "error": "Travel HTTP " & $resp.statusCode, "status": resp.statusCode}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg, "status": 0}))
  if meth == "POST" and urlPath == "/api/price/forget-failures":
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/price/history":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      let cfgNode = readAppConfigNode()
      let lg = resolveEffectiveLeague(j{"league"}.getStr(""), cfgNode, st)
      let force = j{"force"}.getBool(false)
      let res = fetchEconomyHistory(lg, force)
      if res.ok:
        return (true, "200 OK", $(%*{"ok": true, "data": res.data}))
      return (true, "200 OK", $(%*{"ok": false, "error": res.error}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/price/ninja":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      let cfgNode = readAppConfigNode()
      let lg = resolveEffectiveLeague(j{"league"}.getStr(""), cfgNode, st)
      let cat = j{"type"}.getStr(j{"category"}.getStr("Currency"))
      let res = fetchNinjaOverview(lg, cat)
      if res.ok:
        return (true, "200 OK", """{"ok":true,"data":""" & $res.data & "}")
    except CatchableError: discard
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
  if meth == "POST" and urlPath == "/api/price/sell-value":
    ensurePoe2Kb(st.repoRoot)
    ensureAdvisorInit(gAdvisor, st.repoRoot)
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      var raw = j{"itemText"}.getStr(j{"text"}.getStr("")).strip()
      if raw.len == 0: raw = getClipboardUtf8()
      let cfgNodeSv = readAppConfigNode()
      let lg = resolveEffectiveLeague(j{"league"}.getStr(""), cfgNodeSv, st)
      let liveTrade = j{"liveTrade"}.getBool(false)
      let skipNet = j{"skipNetwork"}.getBool(false)
      let charLv = max(1, st.progress.characterLevel)
      let sv = evaluateSellValue(raw, lg, charLv, gPoe2Kb, gAdvisor, st.eco, activeTradeCookie(st.cfg.tradeCookie), liveTrade, skipNet)
      return (true, "200 OK", $sv)
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "GET" and urlPath == "/api/poe2/knowledge/stats":
    ensurePoe2Kb(st.repoRoot)
    return (true, "200 OK", $(%*{
      "ok": true,
      "loaded": gPoe2Kb.loaded,
      "from_mbvm": gPoe2Kb.fromMbvm,
      "db_path": gPoe2Kb.dbPath,
      "file_bytes": gPoe2Kb.fileBytes,
      "symbol_count": gPoe2Kb.symbolCount,
      "edge_count": gPoe2Kb.edgeCount,
      "pt_to_en_count": gPoe2Kb.ptToEn.len,
      "entries_count": gPoe2Kb.entriesByEn.len
    }))
  if meth == "GET" and urlPath == "/api/poe2/knowledge/slice":
    ensurePoe2Kb(st.repoRoot)
    let q = queryParam(rawUrl, "q")
    let depthStr = queryParam(rawUrl, "depth")
    let depth = if depthStr.len > 0: (try: parseInt(depthStr) except ValueError: 2) else: 2
    return (true, "200 OK", $gPoe2Kb.sliceKnowledge(q, depth))
  if meth == "GET" and urlPath == "/api/trade/auth-status":
    let auth = gAuthLoggedIn or st.cfg.tradeCookie.len > 0
    gTradeAuthLoggedIn = auth
    if gAuthAccount.len > 0: gTradeAuthAccount = gAuthAccount
    return (true, "200 OK", $(%*{
      "ok": true,
      "authWinOpen": gAuthOpen,
      "verifyStatus": gAuthLastVerifyStatus,
      "data": {
        "loggedIn": auth,
        "authenticated": auth,
        "account": gAuthAccount,
        "dpapi": fileExists(authDpapiPath()),
        "authWinOpen": gAuthOpen,
        "verifyStatus": gAuthLastVerifyStatus
      }
    }))
  if meth == "POST" and urlPath == "/api/trade/auth-login":
    openTradeLogin()
    return (true, "200 OK", $(%*{
      "ok": true,
      "opening": true,
      "authWinOpen": gAuthOpen,
      "data": {
        "loggedIn": gAuthLoggedIn,
        "authenticated": gAuthLoggedIn,
        "account": gAuthAccount,
        "authWinOpen": gAuthOpen,
        "verifyStatus": gAuthLastVerifyStatus
      }
    }))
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
  if meth == "GET" and urlPath == "/api/trade/stats-pt":
    ensureTradeStatsCaches()
    return (true, "200 OK", $(%*{"ok": true, "ptCount": gStatsPtCache.len, "enCount": gStatsEnCache.len}))
  if meth == "GET" and urlPath == "/api/screen/state":
    return (true, "200 OK", gLastScreenScanJson)
  if meth == "POST" and urlPath == "/api/screen/scan":
    var runOcr = true
    try:
      if reqBody.len > 2:
        let j = parseJson(reqBody)
        runOcr = j{"ocr"}.getBool(true)
    except CatchableError:
      discard
    return (true, "200 OK", runScreenScanNow(st, runOcr))
  if meth == "POST" and urlPath == "/api/screen/quests":
    return (true, "200 OK", runQuestScanNow(st))
  if meth == "POST" and urlPath == "/api/screen/pin":
    try:
      if reqBody.len > 2:
        let j = parseJson(reqBody)
        gScreenScanPinned = j{"pinned"}.getBool(false)
    except CatchableError:
      discard
    return (true, "200 OK", $(%*{"ok": true, "pinned": gScreenScanPinned}))
  if meth == "POST" and urlPath == "/api/screen/calibrate":
    loadScanCalibration()
    try:
      if reqBody.len > 2:
        let j = parseJson(reqBody)
        if j{"reset"}.getBool(false):
          gScanInvOffX = 0; gScanInvOffY = 0; gScanRitOffX = 0; gScanRitOffY = 0
        else:
          gScanInvOffX = clamp(j{"invDx"}.getInt(gScanInvOffX), -200, 200)
          gScanInvOffY = clamp(j{"invDy"}.getInt(gScanInvOffY), -200, 200)
          gScanRitOffX = clamp(j{"ritDx"}.getInt(gScanRitOffX), -200, 200)
          gScanRitOffY = clamp(j{"ritDy"}.getInt(gScanRitOffY), -200, 200)
        saveScanCalibration()
    except CatchableError:
      discard
    let rect = getForegroundClientRect()
    let sw = if rect.ok and rect.w >= 640: int(rect.w) else: max(800, int(GetSystemMetrics(0)))
    let sh = if rect.ok and rect.h >= 480: int(rect.h) else: max(600, int(GetSystemMetrics(1)))
    let cal = buildCalibJson(sw, sh)
    pushEvent("screen:calib", $cal)
    return (true, "200 OK", $(%*{"ok": true, "calib": cal}))
  if meth == "POST" and urlPath == "/api/screen/paste-item":
    try:
      var raw = ""
      if reqBody.strip().len > 0:
        let j = parseJson(reqBody)
        raw = j{"text"}.getStr("")
      if raw.strip().len == 0:
        raw = getClipboardUtf8()
      if raw.strip().len == 0:
        return (true, "200 OK", """{"ok":false,"error":"Área de transferência vazia."}""")
      let parsed = parseItemText(raw)
      if not parsed.valid:
        return (true, "200 OK", """{"ok":false,"error":"Texto não parece ser um item do PoE 2."}""")
      st.lastItem = parsed
      let qs = summarizeItemQuickStats(parsed)
      let craftNode = craftInspectToJson(inspectItemCraft(parsed, st.repoRoot))
      let ci = buildCustomItemJson(parsed)
      let payload = %*{
        "ok": true,
        "name": parsed.name,
        "baseType": parsed.baseType,
        "quickStats": qs.label,
        "label": if qs.label.len > 0: parsed.name else: "Item colado",
        "summary": "Colado localmente (Craft + Stats)",
        "craft": craftNode,
        "customItem": ci
      }
      pushEvent("screen:quick-price", $payload)
      return (true, "200 OK", $payload)
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/trade/custom-search":
    var pct = 80
    var weighted = false
    var mods: seq[MatchedMod] = @[]
    try:
      let j = parseJson(reqBody)
      pct = clamp(j{"pct"}.getInt(80), 0, 100)
      weighted = j{"weighted"}.getBool(false)
      let arr = j{"mods"}
      if arr != nil and arr.kind == JArray:
        for el in arr:
          mods.add(MatchedMod(
            text: el{"text"}.getStr(""),
            statId: el{"statId"}.getStr(""),
            value: el{"value"}.getFloat(0.0),
            hasNumber: el{"hasNumber"}.getBool(false),
            isImplicit: el{"isImplicit"}.getBool(false),
            enabled: el{"enabled"}.getBool(false)
          ))
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"error":"JSON inválido"}""")
    let lg = if st.cfg.league.len > 0: st.cfg.league else: "Standard"
    let sr = searchCustomTrade(st.lastItem, mods, pct, lg, st.cfg.tradeCookie, "", "", st.eco.priceByName, weighted = weighted)
    var listArr = newJArray()
    for ls in sr.listings:
      listArr.add(%*{"amount": ls.amount, "currency": ls.currency, "account": ls.account, "whisper": ls.whisper})
    return (true, "200 OK", $(%*{
      "ok": sr.ok,
      "weighted": weighted,
      "total": sr.total,
      "summary": sr.summary,
      "searchUrl": sr.searchUrl,
      "usedFallbackOnline": sr.usedFallbackOnline,
      "estimate": estimateToJson(sr.estimate),
      "error": sr.error,
      "listings": listArr
    }))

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
      let pid = j{"profileId"}.getStr("")
      if inp.startsWith("{"):
        st.treePlan = importPoe2BuildJson(inp, max(1, st.progress.characterLevel))
        return (true, "200 OK", $(%*{"ok": (st.treePlan.nodes.len > 0), "data": {"title": st.treePlan.title, "nodes": st.treePlan.nodes.len}}))
      if inp.startsWith("https://") and not ("pobb.in" in inp.toLowerAscii()):
        var tp = importBuildUrl(inp)
        if tp.nodes.len <= 8 and isAllowedBuildScrapeUrl(inp):
          let sc = scrapePageHiddenWebView2(inp)
          if sc.ok:
            let sPlan = extractBuildFromScrapedPage(inp, sc.html, sc.nextData, sc.text)
            if sPlan.nodes.len > tp.nodes.len:
              tp = sPlan
        st.treePlan = tp
        return (true, "200 OK", $(%*{"ok": (st.treePlan.nodes.len > 0), "data": {"title": st.treePlan.title, "nodes": st.treePlan.nodes.len, "source": st.treePlan.sourceKind}}))
      let res = importPobCodeToDisk(inp, pid, appDataDir() / "pob-builds")
      if res{"ok"}.getBool(false):
        let xmlP = res{"data"}{"xml_path"}.getStr("")
        if xmlP.len > 0 and fileExists(xmlP):
          try: st.treePlan = importPobXml(readFile(xmlP))
          except CatchableError: discard
      return (true, "200 OK", $res)
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/pob/load-build":
    try:
      let j = parseJson(reqBody)
      let p = j{"buildPath"}.getStr(j{"build_path"}.getStr(""))
      if p.len > 0 and fileExists(p):
        if st.pobStatus.installed and bootPobLuaHost(gPobLuaHost, st.pobStatus.pobDir, st.repoRoot):
          let ctx = j{"context"}.getStr("MAP").toUpperAscii()
          let lp = %*{"path": p, "context": (if ctx == "BOSS": "BOSS" else: "MAP")}
          let lr = gPobLuaHost.dispatchLuaRpc("load_build", $lp)
          if lr.ok:
            if j.hasKey("loadout") and j["loadout"].getStr("").len > 0:
              discard gPobLuaHost.dispatchLuaRpc("set_active_loadout", $(%*{"name": j["loadout"].getStr("")}))
            if j.hasKey("itemSet") and j["itemSet"].getStr("").len > 0:
              discard gPobLuaHost.dispatchLuaRpc("set_active_item_set", $(%*{"item_set_id": j["itemSet"].getStr("")}))
            if j.hasKey("treeSet") and j["treeSet"].getStr("").len > 0:
              discard gPobLuaHost.dispatchLuaRpc("set_active_tree_set", $(%*{"tree_set_id": j["treeSet"].getStr("")}))
            if j.hasKey("skill") and j["skill"].getStr("").len > 0:
              discard gPobLuaHost.dispatchLuaRpc("set_main_skill", $(%*{"id": j["skill"].getStr("")}))
            return (true, "200 OK", unwrapLuaRpcResponse(lr.rawJson).normalizedJson)
        st.treePlan = if p.toLowerAscii().endsWith(".build"): loadPoe2BuildFile(p, max(1, st.progress.characterLevel))
                      else: importPobXml(readFile(p))
        return (true, "200 OK", $(%*{"ok": true, "data": {"title": st.treePlan.title}}))
    except CatchableError: discard
    return (true, "200 OK", """{"ok":false,"error":"not-found"}""")
  if meth == "GET" and urlPath == "/api/pob/list-presets":
    if gPobLuaHost.booted:
      let r1 = gPobLuaHost.dispatchLuaRpc("list_item_sets", "{}")
      let r2 = gPobLuaHost.dispatchLuaRpc("list_tree_sets", "{}")
      let r3 = gPobLuaHost.dispatchLuaRpc("list_loadouts", "{}")
      let u1 = if r1.ok: unwrapLuaRpcResponse(r1.rawJson) else: (ok: false, data: newJArray(), errMsg: "", errCode: "", normalizedJson: "")
      let u2 = if r2.ok: unwrapLuaRpcResponse(r2.rawJson) else: (ok: false, data: newJArray(), errMsg: "", errCode: "", normalizedJson: "")
      let u3 = if r3.ok: unwrapLuaRpcResponse(r3.rawJson) else: (ok: false, data: newJArray(), errMsg: "", errCode: "", normalizedJson: "")
      if u1.ok or u2.ok or u3.ok:
        return (true, "200 OK", $(%*{"ok": true, "data": {"item_sets": u1.data, "tree_sets": u2.data, "loadouts": u3.data}}))
    return (true, "200 OK", $(%*{"ok": true, "data": {"presets": gPobPresetsCache}}))
  if meth == "POST" and urlPath == "/api/pob/set-preset":
    if gPobLuaHost.booted:
      let j = try: parseJson(reqBody) except CatchableError: newJObject()
      if j.hasKey("context"):
        discard gPobLuaHost.dispatchLuaRpc("set_context", $(%*{"context": j["context"].getStr("MAP").toUpperAscii()}))
      if j.hasKey("loadout") and j["loadout"].getStr("").len > 0:
        discard gPobLuaHost.dispatchLuaRpc("set_active_loadout", $(%*{"name": j["loadout"].getStr("")}))
      if j.hasKey("itemSet") and j["itemSet"].getStr("").len > 0:
        discard gPobLuaHost.dispatchLuaRpc("set_active_item_set", $(%*{"item_set_id": j["itemSet"].getStr("")}))
      if j.hasKey("treeSet") and j["treeSet"].getStr("").len > 0:
        discard gPobLuaHost.dispatchLuaRpc("set_active_tree_set", $(%*{"tree_set_id": j["treeSet"].getStr("")}))
      if j.hasKey("skill") and j["skill"].getStr("").len > 0:
        discard gPobLuaHost.dispatchLuaRpc("set_main_skill", $(%*{"id": j["skill"].getStr("")}))
      let lr = gPobLuaHost.dispatchLuaRpc("get_build_info", "{}")
      if lr.ok: return (true, "200 OK", unwrapLuaRpcResponse(lr.rawJson).normalizedJson)
    return (true, "200 OK", """{"ok":true,"data":{}}""")
  if meth == "POST" and urlPath == "/api/pob/damage-skills":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      let buildPath = j{"buildPath"}.getStr(j{"build_path"}.getStr("")).strip()
      let ctx = if j{"context"}.getStr("MAP").toUpperAscii() == "BOSS": "BOSS" else: "MAP"
      let itemSet = j{"itemSet"}.getStr(j{"item_set"}.getStr(""))
      let treeSet = j{"treeSet"}.getStr(j{"tree_set"}.getStr(""))
      let loadout = j{"loadout"}.getStr("")
      var mtime = 0'i64
      if buildPath.len > 0 and fileExists(buildPath):
        try: mtime = getFileInfo(buildPath).lastWriteTime.toUnix()
        except CatchableError: discard
      let cacheKey = buildPath & "|" & $mtime & "|" & ctx & "|" & itemSet & "|" & treeSet & "|" & loadout
      if gPobDamageSkillsCacheKey == cacheKey and gPobDamageSkillsCacheJson.len > 0 and buildPath.len > 0:
        return (true, "200 OK", gPobDamageSkillsCacheJson)
      let pobDir = block:
        let optP = j{"pobPath"}.getStr("").strip()
        if optP.len > 0 and dirExists(optP): optP else: st.pobStatus.pobDir
      if (st.pobStatus.installed or pobDir.len > 0) and bootPobLuaHost(gPobLuaHost, pobDir, st.repoRoot):
        if buildPath.len > 0 and fileExists(buildPath):
          let lp = %*{"path": buildPath, "context": ctx}
          discard gPobLuaHost.dispatchLuaRpc("load_build", $lp)
          if loadout.len > 0:
            discard gPobLuaHost.dispatchLuaRpc("set_active_loadout", $(%*{"name": loadout}))
          if itemSet.len > 0:
            discard gPobLuaHost.dispatchLuaRpc("set_active_item_set", $(%*{"item_set_id": itemSet}))
          if treeSet.len > 0:
            discard gPobLuaHost.dispatchLuaRpc("set_active_tree_set", $(%*{"tree_set_id": treeSet}))
        let mr = gPobLuaHost.dispatchLuaRpc("measure_skills", "{}")
        if not mr.ok:
          return (true, "200 OK", $(%*{"ok": false, "code": "LUA_ERROR", "error": mr.error}))
        let unw = unwrapLuaRpcResponse(mr.rawJson)
        if not unw.ok:
          return (true, "200 OK", unw.normalizedJson)
        let skillsArr = extractDamageSkillsFromMeasured(unw.data)
        let resp = $(%*{"ok": true, "data": skillsArr})
        if buildPath.len > 0:
          gPobDamageSkillsCacheKey = cacheKey
          gPobDamageSkillsCacheJson = resp
        return (true, "200 OK", resp)
      return (true, "200 OK", """{"ok":false,"code":"POB2_MISSING","error":"Path of Building 2 não encontrado."}""")
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/pob/evaluate":
    try:
      let j = parseJson(reqBody)
      let raw = j{"itemRaw"}.getStr(j{"itemText"}.getStr(""))
      if st.pobStatus.installed and bootPobLuaHost(gPobLuaHost, st.pobStatus.pobDir, st.repoRoot):
        let ctx = j{"context"}.getStr("MAP")
        let bp = j{"buildPath"}.getStr("")
        let evRes = evaluateItemWithLua(gPobLuaHost, raw, ctx, bp)
        if evRes.ok or evRes.errCode != "NO_BUILD_LOADED":
          return (true, "200 OK", evRes.body)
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
    let pid = queryParam(rawUrl, "profileId")
    if pid.len > 0:
      let cfgFp = appDataDir() / "config.json"
      if fileExists(cfgFp):
        try:
          let cj = parseFile(cfgFp)
          let profs = cj{"pob"}{"profiles"}
          if profs != nil and profs.kind == JArray:
            for p in profs:
              if p{"id"}.getStr("") == pid:
                let xp = p{"xmlPath"}.getStr("")
                if xp.len > 0 and fileExists(xp):
                  let xml = readFile(xp)
                  if isPobXml(xml):
                    var bd = parseBuildDataXml(xml)
                    bd["profileId"] = %pid
                    bd["name"] = %p{"name"}.getStr("")
                    return (true, "200 OK", $(%*{"ok": true, "data": bd}))
        except CatchableError: discard
      let managedXp = appDataDir() / "pob-builds" / (pid & ".xml")
      if fileExists(managedXp):
        try:
          let xml = readFile(managedXp)
          if isPobXml(xml):
            var bd = parseBuildDataXml(xml)
            bd["profileId"] = %pid
            return (true, "200 OK", $(%*{"ok": true, "data": bd}))
        except CatchableError: discard
    var nodes = newJArray()
    for n in st.treePlan.nodes: nodes.add(%n.id)
    var skills = newJArray()
    for sk in st.treePlan.skills: skills.add(%*{"name": sk.name, "minLevel": sk.minLevel})
    return (true, "200 OK", $(%*{"ok": true, "data": {"name": st.treePlan.title, "ascendancy": st.treePlan.ascendancy, "nodes": nodes, "skills": skills}}))
  if meth == "GET" and urlPath == "/api/pob2/tree":
    let ver = queryParam(rawUrl, "version")
    let tr = loadTrimmedPob2Tree(st.pobStatus.pobDir, ver)
    if tr{"ok"}.getBool(false):
      return (true, "200 OK", $tr)
    var nodes = newJArray()
    for n in st.treePlan.nodes: nodes.add(%*{"id": n.id, "x": n.x, "y": n.y, "name": n.name})
    return (true, "200 OK", $(%*{"ok": true, "data": {"nodes": nodes, "title": st.treePlan.title}}))
  if meth == "GET" and urlPath == "/api/pob2/anoints":
    let an = loadPob2Anoints(st.pobStatus.pobDir)
    return (true, "200 OK", $an)
  if meth == "POST" and urlPath == "/api/pob-trader/meta":
    if gPobLuaHost.booted:
      let j = try: parseJson(reqBody) except CatchableError: newJObject()
      var mp = newJObject()
      if j.hasKey("buildPath"): mp["build_path"] = j["buildPath"]
      if j.hasKey("pobPath"): mp["pob_path"] = j["pobPath"]
      if j.hasKey("context"): mp["context"] = j["context"]
      if j.hasKey("itemSet"): mp["item_set"] = j["itemSet"]
      if j.hasKey("treeSet"): mp["tree_set"] = j["treeSet"]
      if j.hasKey("loadout"): mp["loadout"] = j["loadout"]
      let lr = gPobLuaHost.dispatchTraderRpc("get_meta", $mp)
      if lr.ok: return (true, "200 OK", unwrapLuaRpcResponse(lr.rawJson).normalizedJson)
    return (true, "200 OK", $(%*{"ok": true, "data": {"slots": ["Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Gloves", "Boots", "Belt", "Amulet", "Ring 1", "Ring 2"], "installed": st.pobStatus.installed, "luaBooted": gPobLuaHost.booted}}))
  if meth == "POST" and urlPath == "/api/pob-trader/detect-slot":
    if gPobLuaHost.booted:
      let j = try: parseJson(reqBody) except CatchableError: newJObject()
      let raw = j{"itemRaw"}.getStr(j{"itemText"}.getStr(""))
      let lr = gPobLuaHost.dispatchTraderRpc("detect_slot_for_item", $(%*{"item_raw": raw}))
      if lr.ok: return (true, "200 OK", unwrapLuaRpcResponse(lr.rawJson).normalizedJson)
    try:
      let j = parseJson(reqBody)
      return (true, "200 OK", $(%*{"ok": true, "data": {"slotName": detectItemSlot(j{"itemText"}.getStr(j{"itemRaw"}.getStr("")))}}))
    except CatchableError:
      return (true, "200 OK", """{"ok":true,"data":{"slotName":"Weapon 1"}}""")
  if meth == "POST" and urlPath == "/api/pob-trader/slot-mods":
    if gPobLuaHost.booted:
      let j = try: parseJson(reqBody) except CatchableError: newJObject()
      var mp = %*{"slot_name": j{"slotName"}.getStr("Weapon 1"), "jewel_type": j{"jewelType"}.getStr("Base")}
      if j.hasKey("buildPath"): mp["build_path"] = j["buildPath"]
      if j.hasKey("pobPath"): mp["pob_path"] = j["pobPath"]
      if j.hasKey("nodeId"): mp["node_id"] = j["nodeId"]
      if j.hasKey("baselineItemRaw"): mp["baseline_item_raw"] = j["baselineItemRaw"]
      let lr = gPobLuaHost.dispatchTraderRpc("list_slot_mods", $mp)
      if lr.ok: return (true, "200 OK", unwrapLuaRpcResponse(lr.rawJson).normalizedJson)
    return (true, "200 OK", """{"ok":true,"data":{"mods":[]}}""")
  if meth == "POST" and urlPath == "/api/pob-trader/search-upgrades":
    try:
      return (true, "200 OK", runPobTraderSearch(reqBody, st.cfg.league, activeTradeCookie(st.cfg.tradeCookie), st, emitTraderProgress))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/pob-trader/evaluate-url":
    try:
      return (true, "200 OK", runPobTraderEvaluateUrl(reqBody, st.cfg.league, activeTradeCookie(st.cfg.tradeCookie), st, emitTraderProgress))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))

  # ---- Live Search complete API ----
  if meth == "GET" and urlPath == "/api/live/state":
    return (true, "200 OK", loadLiveStateJson(st))
  if meth == "POST" and urlPath == "/api/live/add-link":
    try:
      let j = parseJson(reqBody)
      var info = parseTradeLiveLink(j{"url"}.getStr(""))
      if not info.valid:
        return (true, "200 OK", """{"ok":false,"error":"invalid-url"}""")
      if st.liveEntries.len >= 10:
        return (true, "200 OK", """{"ok":false,"error":"limit"}""")
      let ck = activeTradeCookie(st.cfg.tradeCookie)
      if info.searchId.len == 0 and info.queryJson.len > 0:
        if ck.len == 0:
          return (true, "200 OK", $(%*{"ok": true, "unpacked": true, "needsLogin": true, "error": "login-required", "league": info.league, "query": info.queryJson}))
        let reg = httpRequest("POST", TradeSiteHost, TradeApiPrefix & "/search/poe2/" & urlEnc(info.league), "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders & "Cookie: " & ck & "\r\n", info.queryJson, 10000)
        if reg.statusCode == 200:
          try:
            let rj = parseJson(reg.body)
            info.searchId = rj{"id"}.getStr("")
          except CatchableError: discard
        else:
          return (true, "200 OK", $(%*{"ok": false, "unpacked": true, "error": "Trade HTTP " & $reg.statusCode, "status": reg.statusCode}))
      var entry = LiveSearchEntry(info: info)
      if connectLiveSocket(entry, ck):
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
      let hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders & "Cookie: " & ck & "\r\n"
      let resp = httpRequest("POST", TradeSiteHost, TradeApiPrefix & "/search/poe2/" & urlEnc(league), hdrs, qJson, 10000)
      if resp.statusCode == 200:
        let rj = parseJson(resp.body)
        let sid = rj{"id"}.getStr("")
        if sid.len >= 4:
          var entry = LiveSearchEntry(info: LiveLinkInfo(valid: true, host: TradeSiteHost, league: league, searchId: sid, queryJson: qJson))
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
          discard renewLiveEntry(st.liveEntries[i], i, activeTradeCookie(st.cfg.tradeCookie))
          break
      let ls = loadLiveStateJson(st)
      pushEvent("live:state", ls)
      return (true, "200 OK", """{"ok":true,"data":""" & ls & "}")
    except CatchableError:
      return (true, "200 OK", """{"ok":false}""")
  if meth == "POST" and urlPath == "/api/live/stop":
    try:
      let j = parseJson(reqBody)
      let sid = j{"id"}.getStr("")
      for i in 0 ..< st.liveEntries.len:
        if $st.liveEntries[i].uid == sid:
          closeLiveSocket(st.liveEntries[i])
          st.liveEntries[i].active = false
          st.liveEntries[i].pausedReason = "manual"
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
      let hdrs = "Content-Type: application/json\r\n" & TradeEnHeaders & "Cookie: " & ck & "\r\n"
      let resp = httpRequest("POST", TradeSiteHost, TradeApiPrefix & "/whisper", hdrs, $(%*{"token": hTok}), 10000)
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
  if meth == "POST" and urlPath == "/api/live/start":
    try:
      let j = parseJson(reqBody)
      let sid = j{"id"}.getStr("")
      let ck = activeTradeCookie(st.cfg.tradeCookie)
      if ck.len == 0:
        return (true, "200 OK", """{"ok":false,"error":"login-required"}""")
      var exists = false
      for i in 0 ..< st.liveEntries.len:
        if $st.liveEntries[i].uid == sid:
          exists = true
          discard renewLiveEntry(st.liveEntries[i], i, ck)
          break
      if not exists:
        return (true, "200 OK", """{"ok":false,"error":"missing"}""")
      let ls = loadLiveStateJson(st)
      pushEvent("live:state", ls)
      return (true, "200 OK", """{"ok":true,"data":""" & ls & "}")
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/live/start-all":
    try:
      let ck = activeTradeCookie(st.cfg.tradeCookie)
      if ck.len == 0:
        return (true, "200 OK", """{"ok":false,"error":"login-required"}""")
      var activeCount = 0
      for e in st.liveEntries:
        if e.active: inc activeCount
      for i in 0 ..< st.liveEntries.len:
        if activeCount >= 10: break
        if not st.liveEntries[i].active:
          if renewLiveEntry(st.liveEntries[i], i, ck): inc activeCount
      let ls = loadLiveStateJson(st)
      pushEvent("live:state", ls)
      return (true, "200 OK", """{"ok":true,"data":""" & ls & "}")
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))

  # ---- Character import parity (PoB2 code or allowlisted paste link) ----
  if meth == "POST" and urlPath == "/api/character/open-file":
    let picked = openFileDialog(gOvMainHwndRef, "Selecionar arquivo de build PoB2",
      [("Build (*.xml;*.build;*.txt)", "*.xml;*.build;*.txt"), ("Todos (*.*)", "*.*")])
    if picked.len > 0 and fileExists(picked):
      try:
        return (true, "200 OK", $importCharacterToDisk(readFile(picked), appDataDir() / "pob-builds"))
      except CatchableError:
        return (true, "200 OK", """{"ok":false,"code":"read"}""")
    return (true, "200 OK", """{"ok":false,"code":"cancelled"}""")
  if meth == "POST" and urlPath == "/api/character/stage":
    return (true, "200 OK", """{"ok":false,"code":"unsupported"}""")
  if meth == "POST" and urlPath == "/api/whiteboard/toggle":
    if gOverlays[ovWhiteboard].visible:
      hideOverlay(ovWhiteboard)
      pushEvent("whiteboard:mode", """{"play":true}""")
      return (true, "200 OK", """{"ok":true,"visible":false}""")
    else:
      gWhiteboardAway = false
      setWhiteboardPlayMode(false)
      showOverlay(ovWhiteboard, closeOthers = false)
      pushEvent("whiteboard:show", """{"play":false}""")
      pushEvent("whiteboard:mode", """{"play":false}""")
      return (true, "200 OK", """{"ok":true,"visible":true}""")
  if meth == "POST" and urlPath == "/api/whiteboard/mode":
    let j = try: parseJson(reqBody) except CatchableError: newJObject()
    let play = j{"play"}.getBool(false)
    setWhiteboardPlayMode(play)
    pushEvent("whiteboard:mode", $(%*{"play": play}))
    return (true, "200 OK", $(%*{"ok": true, "play": play}))
  if meth == "POST" and urlPath == "/api/whiteboard/rects":
    try:
      let j = parseJson(reqBody)
      var rs: seq[OvHitRect] = @[]
      if j.hasKey("rects") and j["rects"].kind == JArray:
        for i in 0 ..< min(j["rects"].len, 10):
          let r = j["rects"][i]
          rs.add(OvHitRect(x: r{"x"}.getFloat(0.0), y: r{"y"}.getFloat(0.0),
                           w: max(0.0, r{"w"}.getFloat(0.0)), h: max(0.0, r{"h"}.getFloat(0.0))))
      setOverlayRects(ovWhiteboard, rs)
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/whiteboard/prefs":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      let fp = appDataDir() / "config.json"
      var node = readAppConfigNode()
      if node == nil or node.kind != JObject: node = newJObject()
      let nextWb = cleanWhiteboardPrefs(j, node{"whiteboard"})
      node["whiteboard"] = nextWb
      createDir(appDataDir())
      writeFile(fp, $node)
      let outJ = $node
      pushEvent("config:changed", outJ)
      if gOnAppConfigChanged != nil: gOnAppConfigChanged(outJ)
      return (true, "200 OK", $(%*{"ok": true, "whiteboard": nextWb}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/whiteboard/reset-position":
    try:
      let fp = appDataDir() / "config.json"
      var node = readAppConfigNode()
      if node == nil or node.kind != JObject: node = newJObject()
      let nextWb = cleanWhiteboardPrefs(%*{"medalAt": newJNull(), "collapsed": false}, node{"whiteboard"})
      node["whiteboard"] = nextWb
      createDir(appDataDir())
      writeFile(fp, $node)
      let outJ = $node
      pushEvent("config:changed", outJ)
      if gOnAppConfigChanged != nil: gOnAppConfigChanged(outJ)
      return (true, "200 OK", $(%*{"ok": true, "whiteboard": nextWb}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/whiteboard/save-png":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      let dataUrl = j{"dataUrl"}.getStr("")
      # Security: HTTP caller never chooses the destination directory (Pictures only).
      let targetDir = if gWhiteboardSaveDirOverride.len > 0: gWhiteboardSaveDirOverride else: picturesDirPath()
      let ignoreRl = gWhiteboardSaveDirOverride.len > 0
      let res = saveWhiteboardPng(dataUrl, targetDir, st.cfg.lang, GetTickCount64(), gWhiteboardLastPngMs, ignoreRl)
      if res.ok and ('/' notin res.name) and ('\\' notin res.name) and (".." notin res.name):
        return (true, "200 OK", $(%*{"ok": true, "name": res.name}))
      return (true, "200 OK", """{"ok":false}""")
    except CatchableError:
      return (true, "200 OK", """{"ok":false}""")
  if meth == "POST" and urlPath == "/api/whiteboard/close":
    hideOverlay(ovWhiteboard)
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/rewards-scan/painted":
    gRewardsPainted = true
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/rewards-scan/close":
    if not gRewardsBusy:
      hideOverlay(ovRewards)
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/rewards-scan/trigger":
    if gRewardsBusy:
      let busyJ = buildRewardsScanPayload("progress", step = "read", busy = true)
      pushEvent("rscan:show", $busyJ)
      return (true, "200 OK", $busyJ)
    gRewardsBusy = true
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      if j{"dryRun"}.getBool(false):
        let res = buildRewardsScanPayload("none", imgW = 1920, imgH = 1080)
        return (true, "200 OK", $res)
      let rect = getForegroundClientRect()
      if not rect.ok or rect.w < 100 or rect.h < 100:
        let errJ = buildRewardsScanPayload("error", error = "capture")
        showOverlay(ovRewards, closeOthers = false)
        pushEvent("rscan:show", $errJ)
        return (true, "200 OK", $errJ)
      let progJ = buildRewardsScanPayload("progress", step = "read")
      showOverlay(ovRewards, closeOthers = false)
      pushEvent("rscan:show", $progJ)
      let bgra = captureScreenRectBgra(rect.x, rect.y, rect.w, rect.h)
      let cfgNode = readAppConfigNode()
      let uwMode = if cfgNode != nil and cfgNode.kind == JObject: cfgNode{"ui"}{"ultrawide"}.getStr("auto") else: "auto"
      let res = analyzeRewardsCaptureBgra(bgra, int(rect.w), int(rect.h), st.cfg.lang, st.repoRoot / "renderer" / "public", uwMode,
        proc(stepName: string) =
          let sj = buildRewardsScanPayload("progress", step = stepName)
          pushEvent("rscan:show", $sj)
      )
      pushEvent("rscan:show", $res)
      return (true, "200 OK", $res)
    except CatchableError as e:
      let errJ = buildRewardsScanPayload("error", error = e.msg)
      pushEvent("rscan:show", $errJ)
      return (true, "200 OK", $errJ)
    finally:
      gRewardsBusy = false
  if meth == "POST" and urlPath == "/api/character/import":
    try:
      let j = parseJson(reqBody)
      let inp = j{"input"}.getStr("")
      return (true, "200 OK", $importCharacterToDisk(inp, appDataDir() / "pob-builds"))
    except CatchableError:
      return (true, "200 OK", """{"ok":false,"code":"empty"}""")
  if meth == "GET" and urlPath == "/api/castles/state":
    return (true, "200 OK", castlesStateBody(st, "auto"))
  if meth == "POST" and urlPath == "/api/castles/refresh":
    return (true, "200 OK", castlesStateBody(st, "manual"))
  if meth == "POST" and urlPath == "/api/castles/set-league":
    try:
      let j = parseJson(reqBody)
      let name = j{"league"}.getStr("").strip()
      if name.len > 0 and cleanLeague(name).len == 0:
        let pt = st.cfg.lang != "en"
        return (true, "200 OK", $(%*{"status": "error", "league": name,
          "leagues": newJArray(), "updatedAt": "", "fetchedAt": 0, "nextAt": 0,
          "castles": newJArray(), "events": newJArray(), "dayStart": newJNull(),
          "account": "", "known": false,
          "error": if pt: "Nome de liga inválido." else: "Invalid league name."}))
      saveCastlesLeague(name)
      var w = castlesWatcher()
      w.setLeague(if name.len > 0: name else: castlesLeague(readAppConfigNode()))
      gCastlesWatcher = w
      return (true, "200 OK", castlesStateBody(st, "auto"))
    except CatchableError:
      return (true, "200 OK", castlesStateBody(st, "none"))
  if meth == "POST" and urlPath == "/api/services/list":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      let lg = j{"league"}.getStr(st.cfg.league).strip()
      let kind = if j{"kind"}.getStr("service") == "sell": "sell" else: "service"
      let force = j{"force"}.getBool(false)
      let key = kind & "|" & lg
      let nowMs = int64(epochTime() * 1000.0)
      if not force and gServicesListCache.hasKey(key) and (nowMs - gServicesListCache[key].atMs) < ServicesListTtlMs:
        return (true, "200 OK", $(%*{"ok": true, "data": gServicesListCache[key].data}))
      let r = servicesApiCall("GET", "/v1/services?league=" & urlEnc(lg) & "&kind=" & kind, baseDir = appDataDir(), lang = st.cfg.lang)
      if r.ok:
        var outData = r.data.copy()
        if not outData.hasKey("at"): outData["at"] = %nowMs
        gServicesListCache[key] = (atMs: nowMs, data: outData)
        return (true, "200 OK", $(%*{"ok": true, "data": outData}))
      return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": e.msg}))
  if meth == "GET" and urlPath == "/api/services/me":
    let nowMs = int64(epochTime() * 1000.0)
    if not gVouchRemindersLoaded:
      gVouchRemindersState = loadRemindersFromDisk(appDataDir(), nowMs)
      gVouchRemindersLoaded = true
    let tok = loadServicesToken(appDataDir())
    if tok.len == 0 and gServicesHttpOverride == nil:
      let nextR = signOutReminders(gVouchRemindersState)
      if nextR.owner != gVouchRemindersState.owner:
        gVouchRemindersState = nextR
        saveRemindersToDisk(appDataDir(), gVouchRemindersState)
        pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
      return (true, "200 OK", """{"ok":true,"data":{"loggedIn":false,"user":null,"links":[],"services":[],"rep":null,"verifyUrl":null}}""")
    let r = servicesApiCall("GET", "/v1/me", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if r.ok:
      if r.dateHdr.len > 0:
        let sk = skewOfHttpDate(r.dateHdr, nowMs)
        if sk.ok: gVouchRemindersState = withReminderSkew(gVouchRemindersState, true, sk.skew)
      let uid = r.data{"user"}{"id"}.getStr("")
      if uid.len > 0:
        let nextR = signInReminders(gVouchRemindersState, uid)
        if nextR.owner != gVouchRemindersState.owner:
          gVouchRemindersState = nextR
          saveRemindersToDisk(appDataDir(), gVouchRemindersState)
          pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
      var dataObj = r.data.copy()
      dataObj["loggedIn"] = %true
      return (true, "200 OK", $(%*{"ok": true, "data": dataObj}))
    if r.code == "login":
      gVouchRemindersState = signOutReminders(gVouchRemindersState)
      saveRemindersToDisk(appDataDir(), gVouchRemindersState)
      return (true, "200 OK", """{"ok":true,"data":{"loggedIn":false,"user":null,"links":[],"services":[],"rep":null,"verifyUrl":null}}""")
    return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
  if meth == "POST" and urlPath == "/api/services/login":
    openServicesLogin(appDataDir())
    return (true, "200 OK", $(%*{"ok": true, "loginWinOpen": gSvcLoginOpen, "loggedIn": (loadServicesToken(appDataDir()).len > 0)}))
  if meth == "GET" and urlPath == "/api/services/login-status":
    return (true, "200 OK", $(%*{"ok": true, "data": {"loggedIn": (loadServicesToken(appDataDir()).len > 0), "loginWinOpen": gSvcLoginOpen, "lastError": gSvcLastError}}))
  if meth == "POST" and urlPath == "/api/services/logout":
    let j = try: (if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()) except CatchableError: newJObject()
    let lr = logoutServices(appDataDir(), j{"anyway"}.getBool(false), st.cfg.lang)
    if not lr.ok:
      return (true, "200 OK", $(%*{"ok": false, "code": lr.code, "error": lr.error}))
    gServicesListCache.clear()
    let nowMs = int64(epochTime() * 1000.0)
    if gVouchRemindersLoaded:
      gVouchRemindersState = signOutReminders(gVouchRemindersState)
      saveRemindersToDisk(appDataDir(), gVouchRemindersState)
      pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
    return (true, "200 OK", """{"ok":true,"data":{"loggedIn":false,"user":null,"links":[],"services":[],"rep":null,"verifyUrl":null}}""")
  if meth == "POST" and urlPath == "/api/services/add-link":
    let r = servicesApiCall("POST", "/v1/links", reqBody, auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if not r.ok: return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
    gServicesListCache.clear()
    let me = servicesApiCall("GET", "/v1/me", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if me.ok:
      var d = me.data.copy(); d["loggedIn"] = %true
      return (true, "200 OK", $(%*{"ok": true, "data": d}))
    return (true, "200 OK", $(%*{"ok": false, "code": me.code, "error": me.error}))
  if meth == "POST" and urlPath == "/api/services/remove-link":
    let j = try: parseJson(reqBody) except CatchableError: newJObject()
    let lid = cleanServiceId(j{"id"})
    if lid <= 0: return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": servicesErrorText("bad_input", st.cfg.lang)}))
    let r = servicesApiCall("DELETE", "/v1/links/" & $lid, auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if not r.ok: return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
    gServicesListCache.clear()
    let me = servicesApiCall("GET", "/v1/me", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if me.ok:
      var d = me.data.copy(); d["loggedIn"] = %true
      return (true, "200 OK", $(%*{"ok": true, "data": d}))
    return (true, "200 OK", $(%*{"ok": false, "code": me.code, "error": me.error}))
  if meth == "POST" and urlPath == "/api/services/create":
    let r = servicesApiCall("POST", "/v1/services", reqBody, auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if not r.ok: return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
    gServicesListCache.clear()
    let me = servicesApiCall("GET", "/v1/me", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if me.ok:
      var d = me.data.copy(); d["loggedIn"] = %true
      return (true, "200 OK", $(%*{"ok": true, "data": d}))
    return (true, "200 OK", $(%*{"ok": false, "code": me.code, "error": me.error}))
  if meth == "POST" and urlPath == "/api/services/remove":
    let j = try: parseJson(reqBody) except CatchableError: newJObject()
    let sid = cleanServiceId(j{"id"})
    if sid <= 0: return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": servicesErrorText("bad_input", st.cfg.lang)}))
    let r = servicesApiCall("DELETE", "/v1/services/" & $sid, auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if not r.ok: return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
    gServicesListCache.clear()
    let me = servicesApiCall("GET", "/v1/me", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if me.ok:
      var d = me.data.copy(); d["loggedIn"] = %true
      return (true, "200 OK", $(%*{"ok": true, "data": d}))
    return (true, "200 OK", $(%*{"ok": false, "code": me.code, "error": me.error}))
  if meth == "POST" and urlPath == "/api/services/renew":
    let j = try: parseJson(reqBody) except CatchableError: newJObject()
    let sid = cleanServiceId(j{"id"})
    if sid <= 0: return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": servicesErrorText("bad_input", st.cfg.lang)}))
    let r = servicesApiCall("POST", "/v1/services/" & $sid & "/renew", "{}", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if not r.ok: return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
    gServicesListCache.clear()
    let me = servicesApiCall("GET", "/v1/me", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if me.ok:
      var d = me.data.copy(); d["loggedIn"] = %true
      return (true, "200 OK", $(%*{"ok": true, "data": d}))
    return (true, "200 OK", $(%*{"ok": false, "code": me.code, "error": me.error}))
  if meth == "POST" and urlPath == "/api/services/requests":
    let nowMs = int64(epochTime() * 1000.0)
    if not gVouchRemindersLoaded:
      gVouchRemindersState = loadRemindersFromDisk(appDataDir(), nowMs)
      gVouchRemindersLoaded = true
    let r = servicesApiCall("GET", "/v1/requests", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
    if not r.ok: return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
    if r.dateHdr.len > 0:
      let sk = skewOfHttpDate(r.dateHdr, nowMs)
      if sk.ok: gVouchRemindersState = withReminderSkew(gVouchRemindersState, true, sk.skew)
    var reqArr = newJArray()
    var syncList: seq[tuple[item: VouchReminderItem, vouched: bool]] = @[]
    if r.data{"requests"} != nil and r.data["requests"].kind == JArray:
      for el in r.data["requests"]:
        if el.kind != JObject: continue
        let rid = cleanServiceId(el{"id"})
        if rid <= 0: continue
        let ch = el{"character"}.getStr("")
        let title = el{"title"}.getStr("")
        let cAt = int64(el{"createdAt"}.getBiggestInt(nowMs))
        let vouched = el{"vouched"}.getBool(false)
        syncList.add((VouchReminderItem(id: rid, character: ch, title: title, createdAt: cAt, askedAt: cAt), vouched))
        var cp = el.copy()
        cp["createdAt"] = %(cAt - gVouchRemindersState.skew)
        reqArr.add(cp)
    if syncList.len > 0:
      gVouchRemindersState = syncReminders(gVouchRemindersState, syncList, nowMs + gVouchRemindersState.skew)
      saveRemindersToDisk(appDataDir(), gVouchRemindersState)
      pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
    return (true, "200 OK", $(%*{"ok": true, "data": reqArr}))
  if meth == "POST" and urlPath == "/api/services/vouch":
    let nowMs = int64(epochTime() * 1000.0)
    if not gVouchRemindersLoaded:
      gVouchRemindersState = loadRemindersFromDisk(appDataDir(), nowMs)
      gVouchRemindersLoaded = true
    try:
      let j = parseJson(reqBody)
      let rid = cleanServiceId(j{"requestId"})
      let stars = j{"stars"}.getInt(0)
      let txt = j{"text"}.getStr("")
      let r = rateServiceReminder(gVouchRemindersState, appDataDir(), rid, stars, txt, nowMs, st.cfg.lang)
      if r.changed:
        pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
      if not r.ok:
        return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
      let lr = servicesApiCall("GET", "/v1/requests", auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
      if lr.ok and lr.data{"requests"} != nil and lr.data["requests"].kind == JArray:
        return (true, "200 OK", $(%*{"ok": true, "data": lr.data["requests"]}))
      return (true, "200 OK", """{"ok":true,"data":[]}""")
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": e.msg}))
  if meth == "POST" and urlPath == "/api/services/request":
    let nowMs = int64(epochTime() * 1000.0)
    try:
      let j = parseJson(reqBody)
      let sid = cleanServiceId(j{"serviceId"})
      let mode = j{"mode"}.getStr("whisper")
      if sid <= 0:
        return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": servicesErrorText("bad_input", st.cfg.lang)}))
      var foundSvc: JsonNode = nil
      for _, entry in gServicesListCache:
        let sArr = entry.data{"services"}
        if sArr != nil and sArr.kind == JArray:
          for s in sArr:
            if cleanServiceId(s{"id"}) == sid:
              foundSvc = s
              break
        if foundSvc != nil: break
      if foundSvc == nil:
        return (true, "200 OK", $(%*{"ok": false, "code": "not_found", "error": servicesErrorText("not_found", st.cfg.lang)}))
      let ch = sanitizeWhisperBuyer(foundSvc{"character"}.getStr(""))
      let title = foundSvc{"title"}.getStr("").replace('\r', ' ').replace('\n', ' ')
      if ch.len == 0:
        return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": servicesErrorText("bad_input", st.cfg.lang)}))
      let whisper = if st.cfg.lang.startsWith("en"):
        "@" & ch & " Hi, I want to hire your \"" & title & "\" service (Guia do Exilado)."
      else:
        "@" & ch & " Olá, quero contratar seu serviço \"" & title & "\" (Guia do Exilado)."
      var sentOk = false
      var copiedOk = false
      if mode == "copy":
        copiedOk = setClipboardUtf8(whisper)
      else:
        if not isPoe2Focused():
          return (true, "200 OK", $(%*{"ok": false, "code": "focus", "error": servicesErrorText("focus", st.cfg.lang)}))
        sentOk = sendChatLine(whisper)
      var recordedOk = false
      var bodyJ = %*{"serviceId": sid}
      if j.hasKey("qty") and j["qty"].kind in {JInt, JFloat}:
        bodyJ["qty"] = j["qty"]
      let rr = servicesApiCall("POST", "/v1/requests", $bodyJ, auth = true, baseDir = appDataDir(), lang = st.cfg.lang)
      if rr.ok and rr.data{"request"} != nil and rr.data["request"].kind == JObject:
        recordedOk = true
        let reqObj = rr.data["request"]
        if not gVouchRemindersLoaded:
          gVouchRemindersState = loadRemindersFromDisk(appDataDir(), nowMs)
          gVouchRemindersLoaded = true
        let rid = cleanServiceId(reqObj{"id"})
        if rid > 0:
          gVouchRemindersState = askReminder(
            gVouchRemindersState,
            VouchReminderItem(id: rid, character: ch, title: title, createdAt: nowMs, askedAt: nowMs),
            reqObj{"vouched"}.getBool(false),
            foundSvc{"type"}.getStr(""),
            nowMs + gVouchRemindersState.skew
          )
          saveRemindersToDisk(appDataDir(), gVouchRemindersState)
          pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
      return (true, "200 OK", $(%*{"ok": true, "data": {"sent": sentOk, "copied": copiedOk, "recorded": recordedOk}}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": e.msg}))
  if meth == "GET" and urlPath == "/api/services/reminders":
    let nowMs = int64(epochTime() * 1000.0)
    if not gVouchRemindersLoaded:
      gVouchRemindersState = loadRemindersFromDisk(appDataDir(), nowMs)
      gVouchRemindersLoaded = true
    return (true, "200 OK", $remindersForPc(gVouchRemindersState, nowMs))
  if meth == "POST" and urlPath == "/api/services/reminder-dismiss":
    let nowMs = int64(epochTime() * 1000.0)
    if not gVouchRemindersLoaded:
      gVouchRemindersState = loadRemindersFromDisk(appDataDir(), nowMs)
      gVouchRemindersLoaded = true
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      let rid = cleanServiceId(j{"id"})
      if rid > 0'i64:
        gVouchRemindersState = dismissReminder(gVouchRemindersState, rid)
        saveRemindersToDisk(appDataDir(), gVouchRemindersState)
        pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
    except CatchableError: discard
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/services/reminder-rate":
    let nowMs = int64(epochTime() * 1000.0)
    if not gVouchRemindersLoaded:
      gVouchRemindersState = loadRemindersFromDisk(appDataDir(), nowMs)
      gVouchRemindersLoaded = true
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      let rid = cleanServiceId(j{"requestId"})
      let stars = j{"stars"}.getInt(0)
      let txt = j{"text"}.getStr("")
      let r = rateServiceReminder(gVouchRemindersState, appDataDir(), rid, stars, txt, nowMs, st.cfg.lang)
      if r.changed:
        pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
      if r.ok:
        return (true, "200 OK", """{"ok":true,"data":true}""")
      return (true, "200 OK", $(%*{"ok": false, "code": r.code, "error": r.error}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "code": "bad_input", "error": e.msg}))
  if urlPath.startsWith("/api/services/"):
    return (true, "200 OK", """{"ok":false,"code":"offline","error":"Servicos offline no modo Nim."}""")
  if meth == "GET" and urlPath == "/api/trade/whispers":
    var arr = newJArray()
    for w in gTradeWhispers: arr.add(w)
    return (true, "200 OK", $(%*{"ok": true, "whispers": arr}))
  if meth == "POST" and urlPath == "/api/trade/whisper-action":
    try:
      let j = parseJson(reqBody)
      let wid = j{"id"}.getInt(0)
      let act = j{"action"}.getStr("").toLowerAscii()
      var buyer = j{"buyer"}.getStr("")
      var foundIdx = -1
      for i, w in gTradeWhispers:
        if wid > 0 and w{"id"}.getInt(0) == wid:
          foundIdx = i
          if buyer.len == 0: buyer = w{"buyer"}.getStr("")
          break
      if act == "dismiss":
        if foundIdx >= 0: gTradeWhispers.delete(foundIdx)
        pushTradeWhisperListEvent()
        pushEvent("trade:locate", """{"clear":true}""")
        return (true, "200 OK", $(%*{"ok": true, "action": "dismiss"}))
      if buyer.len == 0:
        return (true, "200 OK", """{"ok":false,"error":"buyer vazio"}""")
      let cleanBuyer = sanitizeWhisperBuyer(buyer)
      if cleanBuyer.len == 0:
        return (true, "200 OK", """{"ok":false,"error":"buyer inválido"}""")
      let cmd = case act
        of "invite": "/invite " & cleanBuyer
        of "trade": "/tradewith " & cleanBuyer
        of "wait": "@" & cleanBuyer & " 1 min, estou em mapa/boss!"
        of "thanks": "@" & cleanBuyer & " ty, bom jogo!"
        of "kick": "/kick " & cleanBuyer
        else: ""
      if cmd.len == 0 or '\r' in cmd or '\n' in cmd:
        return (true, "200 OK", """{"ok":false,"error":"ação inválida"}""")
      if isPoe2Focused():
        discard sendChatLine(cmd)
      else:
        discard setClipboardUtf8(cmd)
      if act == "kick" and foundIdx >= 0:
        gTradeWhispers.delete(foundIdx)
        pushTradeWhisperListEvent()
        pushEvent("trade:locate", """{"clear":true}""")
      return (true, "200 OK", $(%*{"ok": true, "action": act, "command": cmd}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/trade/whisper-locate":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      if j{"clear"}.getBool(false):
        pushEvent("trade:locate", """{"clear":true}""")
        return (true, "200 OK", """{"ok":true,"clear":true}""")
      let leftC = j{"left"}.getInt(0)
      let topC = j{"top"}.getInt(0)
      let quad = j{"quad"}.getBool(false)
      let tabName = j{"tab"}.getStr("")
      let itemName = j{"item"}.getStr("")
      let rect = getForegroundClientRect()
      let sw = if rect.ok and rect.w >= 640: int(rect.w) else: max(800, int(GetSystemMetrics(0)))
      let sh = if rect.ok and rect.h >= 480: int(rect.h) else: max(600, int(GetSystemMetrics(1)))
      let cell = stashCellScreenRect(sw, sh, leftC, topC, quad)
      if not cell.ok:
        return (true, "200 OK", """{"ok":false,"error":"coordenadas de baú inválidas"}""")
      let payload = $(%*{
        "ok": true, "clear": false,
        "x": cell.x, "y": cell.y, "w": cell.w, "h": cell.h,
        "left": clamp(leftC, 1, (if quad: 24 else: 12)),
        "top": clamp(topC, 1, (if quad: 24 else: 12)),
        "quad": quad, "tab": tabName, "item": itemName
      })
      showOverlay(ovScreenScan, closeOthers = false)
      pushEvent("trade:locate", payload)
      return (true, "200 OK", payload)
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "GET" and urlPath == "/api/patrimony/state":
    let cfgNode = readAppConfigNode()
    let acc = resolvePatrimonyAccount(cfgNode, gTradeAuthAccount)
    let lg = resolveEffectiveLeague("", cfgNode, st)
    let divRate = if st.eco.divineInExalted > 0.0: st.eco.divineInExalted else: 120.0
    let tel = gSessionTelemetry.toJson(GetTickCount64(), divRate)
    var resNode = getPatrimonyState(appDataDir(), acc, lg)
    resNode["telemetry"] = tel
    resNode["totalLootEx"] = tel["totalLootEx"]
    resNode["lastInvEx"] = tel["lastInvEx"]
    resNode["exPerMap"] = tel["exPerMap"]
    resNode["exPerHour"] = tel["exPerHour"]
    resNode["divPerHour"] = tel["divPerHour"]
    return (true, "200 OK", $resNode)
  if meth == "POST" and urlPath == "/api/patrimony/snapshot":
    try:
      let j = parseJson(reqBody)
      let val = j{"exalted"}.getFloat(0.0)
      gSessionTelemetry.recordLootSnapshot(val)
    except CatchableError:
      discard
    let divRate = if st.eco.divineInExalted > 0.0: st.eco.divineInExalted else: 120.0
    return (true, "200 OK", $(%*{"ok": true, "telemetry": gSessionTelemetry.toJson(GetTickCount64(), divRate)}))
  if meth == "POST" and urlPath == "/api/patrimony/refresh":
    let cfgNode = readAppConfigNode()
    let acc = resolvePatrimonyAccount(cfgNode, gTradeAuthAccount)
    let lg = resolveEffectiveLeague("", cfgNode, st)
    let ck = activeTradeCookie(st.cfg.tradeCookie)
    let res = refreshPatrimony(appDataDir(), acc, lg, ck, patNowMs(), proc(p: JsonNode) =
      pushEvent("patrimony:progress", $p)
    )
    return (true, "200 OK", $res)
  if meth == "POST" and urlPath == "/api/patrimony/set-tabs":
    let cfgNode = readAppConfigNode()
    let acc = resolvePatrimonyAccount(cfgNode, gTradeAuthAccount)
    let lg = resolveEffectiveLeague("", cfgNode, st)
    var offArr = newJArray()
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      if j.kind == JObject and j.hasKey("off") and j["off"].kind == JArray:
        offArr = j["off"]
    except CatchableError:
      discard
    return (true, "200 OK", $setPatrimonyTabs(appDataDir(), acc, lg, offArr))
  if meth == "POST" and urlPath == "/api/patrimony/cancel":
    cancelPatrimony()
    return (true, "200 OK", okTrue)
  if meth == "POST" and urlPath == "/api/lootfilter/author-list":
    var mode = "cache"
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      mode = j{"mode"}.getStr("cache")
    except CatchableError:
      return (true, "200 OK", """{"error":"invalid"}""")
    let ck = activeTradeCookie(st.cfg.tradeCookie)
    let loggedIn = gTradeAuthLoggedIn or ("POESESSID=" in ck)
    return (true, "200 OK", $authorListAction(appDataDir(), mode, ck, loggedIn))
  if meth == "POST" and urlPath == "/api/lootfilter/author-check":
    let ck = activeTradeCookie(st.cfg.tradeCookie)
    let loggedIn = gTradeAuthLoggedIn or ("POESESSID=" in ck)
    return (true, "200 OK", $authorCheckAction(appDataDir(), ck, loggedIn))
  if meth == "POST" and urlPath == "/api/lootfilter/author-open":
    var id = ""
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      id = j{"id"}.getStr("")
    except CatchableError:
      return (true, "200 OK", """{"error":"invalid"}""")
    let ck = activeTradeCookie(st.cfg.tradeCookie)
    let loggedIn = gTradeAuthLoggedIn or ("POESESSID=" in ck)
    return (true, "200 OK", $authorOpenAction(appDataDir(), id, loggedIn))
  if meth == "GET" and urlPath == "/api/lootfilter/build-status":
    ensureBuildFilterCfgLoaded()
    let inp = buildFilterInputsForState(st)
    return (true, "200 OK", $buildFilterStatusJson(appDataDir(), inp.prof, gBuildFilterCfg))
  if meth == "POST" and urlPath == "/api/lootfilter/build-sync":
    ensureBuildFilterCfgLoaded()
    var applyChat = false
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      if j.hasKey("enabled"): gBuildFilterCfg.enabled = j["enabled"].getBool(true)
      if j.hasKey("strictMode"): gBuildFilterCfg.strictMode = j["strictMode"].getBool(true)
      if j.hasKey("minExalted"): gBuildFilterCfg.minExalted = max(0.0, j["minExalted"].getFloat(1.0))
      applyChat = j{"applyChat"}.getBool(false)
      discard saveBuildFilterConfig(appDataDir(), gBuildFilterCfg)
    except CatchableError:
      discard
    let res = syncBuildFilterForState(st, "manual", forceEvenIfDisabled = true)
    if applyChat and res{"ok"}.getBool(false):
      if isPoe2Focused():
        res["sent"] = %sendChatLine(BuildFilterReloadCmd)
      else:
        discard setClipboardUtf8(BuildFilterReloadCmd)
        res["sent"] = %false
        res["copied"] = %true
    return (true, "200 OK", $res)
  if meth == "POST" and urlPath == "/api/lootfilter/build-reload":
    let sent = if isPoe2Focused(): sendChatLine(BuildFilterReloadCmd) else: false
    if not sent:
      discard setClipboardUtf8(BuildFilterReloadCmd)
    return (true, "200 OK", $(%*{"ok": true, "sent": sent, "copied": (not sent), "command": BuildFilterReloadCmd}))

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

  # ---- PoE 2 Tactical Kit API ----
  if meth == "GET" and urlPath == "/api/poe2/state":
    let nowMs = GetTickCount64()
    let ninja = fetchNinjaOverview(st.cfg.league, "Currency")
    let alva = if ninja.ok: computeAlvaSpread(ninja.data) else: newJArray()
    let wsNode = try: parseJson(gLastWaystoneJson) except CatchableError: newJObject()
    let baNode = try: parseJson(gLastBossAlertJson) except CatchableError: %*{"hasAlert": false}
    let spCfg = try: parseJson(gSpiritBudgetJson) except CatchableError: newJObject()
    let spCalc = calcSpiritBudget(spCfg)
    let curBoss = if st.progress.currentAreaId.len > 0: bossAlertForArea(st.progress.currentAreaId) else: baNode
    return (true, "200 OK", $(%*{
      "ok": true,
      "league": st.cfg.league,
      "bossAlertsEnabled": gBossAlertsEnabled,
      "waystoneProfile": gWaystoneProfile,
      "lastWaystone": wsNode,
      "currentBossAlert": curBoss,
      "bossCatalog": allBossAlertsJson(),
      "trials": getTrialsGuideJson(),
      "spiritCatalog": getSpiritCatalogJson(),
      "spiritBudget": spCfg,
      "spiritCalc": spCalc,
      "craft2": getCraft2GuideJson(),
      "alvaSpread": alva,
      "telemetry": gSessionTelemetry.toJson(nowMs),
    }))
  if meth == "POST" and urlPath == "/api/poe2/waystone":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      var txt = j{"text"}.getStr("")
      if txt.strip().len == 0:
        txt = getClipboardUtf8()
      let prof = j{"profile"}.getStr(gWaystoneProfile)
      gWaystoneProfile = prof
      let res = if isTabletText(txt): analyzeTabletText(txt) else: analyzeWaystoneText(txt, prof)
      gLastWaystoneJson = $res
      pushEvent("poe2:waystone", gLastWaystoneJson)
      return (true, "200 OK", gLastWaystoneJson)
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/poe2/tablet":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      var txt = j{"text"}.getStr("")
      if txt.strip().len == 0:
        txt = getClipboardUtf8()
      let res = analyzeTabletText(txt)
      gLastWaystoneJson = $res
      pushEvent("poe2:waystone", gLastWaystoneJson)
      return (true, "200 OK", gLastWaystoneJson)
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/poe2/craft-inspect":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      var txt = j{"text"}.getStr("")
      if txt.strip().len == 0:
        txt = getClipboardUtf8()
      let parsed = parseItemText(txt)
      let res = craftInspectToJson(inspectItemCraft(parsed, st.repoRoot))
      return (true, "200 OK", $(%*{"ok": res.kind != JNull, "craft": res}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/poe2/spirit":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      gSpiritBudgetJson = $j
      savePoe2KitSettings()
      let res = calcSpiritBudget(j)
      return (true, "200 OK", $res)
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/poe2/telemetry/reset":
    gSessionTelemetry = initTelemetry(GetTickCount64())
    return (true, "200 OK", $(%*{"ok": true, "telemetry": gSessionTelemetry.toJson(GetTickCount64())}))
  if meth == "POST" and urlPath == "/api/poe2/telemetry/auto-snapshot":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      if j.kind == JObject and j.hasKey("enabled"):
        gSessionTelemetry.autoSnapshotEnabled = j["enabled"].getBool(true)
    except CatchableError:
      discard
    let divRate = if st.eco.divineInExalted > 0.0: st.eco.divineInExalted else: 120.0
    return (true, "200 OK", $(%*{"ok": true, "autoSnapshotEnabled": gSessionTelemetry.autoSnapshotEnabled,
      "telemetry": gSessionTelemetry.toJson(GetTickCount64(), divRate)}))
  if meth == "GET" and urlPath == "/api/poe2/telemetry/history":
    let divRate = if st.eco.divineInExalted > 0.0: st.eco.divineInExalted else: 120.0
    return (true, "200 OK", $(%*{"ok": true, "telemetry": gSessionTelemetry.toJson(GetTickCount64(), divRate)}))
  if meth == "POST" and urlPath == "/api/poe2/telemetry/export":
    try:
      let dir = exportsDir()
      createDir(dir)
      let fp = dir / "poe2-runs.csv"
      let csv = telemetryHistoryCsv(gSessionTelemetry)
      writeFile(fp, "\xEF\xBB\xBF" & csv)
      return (true, "200 OK", $(%*{"ok": true, "path": fp, "rows": gSessionTelemetry.recentZones.len}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
  if meth == "POST" and urlPath == "/api/poe2/settings":
    try:
      let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
      if j.hasKey("bossAlertsEnabled"): gBossAlertsEnabled = j["bossAlertsEnabled"].getBool(true)
      if j.hasKey("waystoneProfile"): gWaystoneProfile = j["waystoneProfile"].getStr("all")
      savePoe2KitSettings()
      return (true, "200 OK", $(%*{"ok": true, "bossAlertsEnabled": gBossAlertsEnabled, "waystoneProfile": gWaystoneProfile}))
    except CatchableError as e:
      return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))

  # ---- PoE 2 Stockfish AI Advisor API (100% CPU, 0% GPU, 0 MB VRAM, anti-flag GGG) ----
  if urlPath.startsWith("/api/poe2/ai/"):
    ensureAdvisorInit(gAdvisor, st.repoRoot)
    var priceMap = initTable[string, float]()
    for k, v in st.eco.priceByName:
      priceMap[k] = v
    var divRate = if st.eco.divineInExalted > 0.0: st.eco.divineInExalted else: 100.0
    var chaosRate = priceMap.getOrDefault("chaos orb", 2.5)
    if chaosRate <= 0.0: chaosRate = 2.5
    let cfgNodeAi = readAppConfigNode()
    let leagueAi = resolveEffectiveLeague("", cfgNodeAi, st)
    let charLvAi = max(1, st.progress.characterLevel)

    if meth == "GET" and urlPath == "/api/poe2/ai/state":
      let budget = loadAiBudget()
      let radar = gAdvisor.computeSafeBuyRadar(leagueAi, charLvAi, budget, priceMap, divRate, chaosRate)
      return (true, "200 OK", $(%*{
        "ok": true,
        "gpu_used": false,
        "vram_mb": 0.0,
        "nnue_loaded": gAdvisor.nnue.loaded,
        "nnue_version": int(gAdvisor.nnue.version),
        "nnue_bytes": gAdvisor.nnue.bytes,
        "kb_entries": gAdvisor.kb.len,
        "augments": gAdvisor.augments.len,
        "league": leagueAi,
        "char_level": charLvAi,
        "budget": %*{
          "exalted": budget.exalted,
          "chaos": budget.chaos,
          "divine": budget.divine,
          "autoTradeRadar": budget.autoTradeRadar,
          "tradeIntervalMin": budget.tradeIntervalMin,
          "total_exalted": budgetTotalExalted(budget, divRate, chaosRate)
        },
        "rates": %*{"divine_in_ex": divRate, "chaos_in_ex": chaosRate},
        "radar": radar
      }))
    if meth == "POST" and urlPath == "/api/poe2/ai/budget":
      try:
        let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
        var b = loadAiBudget()
        if j.hasKey("exalted"): b.exalted = max(0.0, j["exalted"].getFloat(b.exalted))
        if j.hasKey("chaos"): b.chaos = max(0.0, j["chaos"].getFloat(b.chaos))
        if j.hasKey("divine"): b.divine = max(0.0, j["divine"].getFloat(b.divine))
        if j.hasKey("autoTradeRadar"): b.autoTradeRadar = j["autoTradeRadar"].getBool(false)
        if j.hasKey("tradeIntervalMin"): b.tradeIntervalMin = max(MinAutoTradeIntervalMin, j["tradeIntervalMin"].getInt(15))
        discard saveAiBudget(b)
        let radar = gAdvisor.computeSafeBuyRadar(leagueAi, charLvAi, b, priceMap, divRate, chaosRate)
        return (true, "200 OK", $(%*{
          "ok": true,
          "budget": %*{
            "exalted": b.exalted,
            "chaos": b.chaos,
            "divine": b.divine,
            "autoTradeRadar": b.autoTradeRadar,
            "tradeIntervalMin": b.tradeIntervalMin,
            "total_exalted": budgetTotalExalted(b, divRate, chaosRate)
          },
          "radar": radar
        }))
      except CatchableError as e:
        return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
    if meth == "POST" and urlPath == "/api/poe2/ai/eval-item":
      try:
        ensurePoe2Kb(st.repoRoot)
        let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
        var raw = j{"itemText"}.getStr("").strip()
        if raw.len == 0: raw = getClipboardUtf8()
        let parsedAi = parseItemText(raw)
        let enNmAi = if parsedAi.valid: gPoe2Kb.translatePtToEn(parsedAi.name) else: ""
        var evNode = gAdvisor.evalItemAdvisor(raw, leagueAi, charLvAi, priceMap, enNmAi)
        let svNode = evaluateSellValue(raw, leagueAi, charLvAi, gPoe2Kb, gAdvisor, st.eco, activeTradeCookie(st.cfg.tradeCookie), false, j{"skipNetwork"}.getBool(false))
        if evNode != nil and evNode.kind == JObject:
          evNode["sell_value"] = svNode
        return (true, "200 OK", $evNode)
      except CatchableError as e:
        return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
    if meth == "POST" and urlPath == "/api/poe2/ai/compare":
      try:
        let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
        let a = j{"itemA"}.getStr("").strip()
        let b = j{"itemB"}.getStr("").strip()
        return (true, "200 OK", $gAdvisor.compareItemsAdvisor(a, b, charLvAi))
      except CatchableError as e:
        return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
    if meth == "POST" and urlPath == "/api/poe2/ai/ask":
      try:
        let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
        let q = j{"question"}.getStr("").strip()
        if q.len == 0:
          return (true, "200 OK", $(%*{"ok": false, "error": "question vazia"}))
        let it = j{"itemText"}.getStr("")
        let eq = j{"equippedText"}.getStr("")
        return (true, "200 OK", $gAdvisor.answerAdvisorQuestion(q, it, eq, leagueAi, st.cfg.character, "", charLvAi, priceMap))
      except CatchableError as e:
        return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
    if meth == "POST" and urlPath == "/api/poe2/ai/radar-trade":
      try:
        let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
        var b = loadAiBudget()
        let totalEx = budgetTotalExalted(b, divRate, chaosRate)
        if totalEx < 1.0:
          return (true, "200 OK", $(%*{"ok": false, "code": "no_budget", "error": "Informe ao menos 1 Exalted no banco para buscar upgrades."}))
        let nowT = int64(epochTime() * 1000.0)
        let cd = checkTradeRadarCooldown(max(gLastTradeRadarScanMs, b.lastTradeScanMs), nowT)
        if not cd.allowed:
          return (true, "200 OK", $(%*{"ok": false, "code": "cooldown", "retryAfterSec": cd.retryAfterSec, "error": "Aguarde " & $cd.retryAfterSec & " s antes da proxima varredura segura."}))
        let bld = readActiveFollowBuild(charLvAi)
        let isMin = isMinionBuildAdv(bld)
        let slot = j{"slot"}.getStr(if isMin: "weapon" else: "boots")
        let qNode = buildBudgetTradeQueryForSlot(slot, isMin, charLvAi, totalEx)
        let localUrl = buildLocalTradeUrl(leagueAi, slot, isMin, charLvAi, totalEx)
        gLastTradeRadarScanMs = nowT
        b.lastTradeScanMs = nowT
        discard saveAiBudget(b)
        if j{"dryRun"}.getBool(false):
          return (true, "200 OK", $(%*{"ok": true, "dryRun": true, "slot": slot, "budget_ex": totalEx, "trade_url": localUrl, "query": qNode, "cooldown_sec": int(TradeRadarCooldownMs div 1000)}))
        let waitMs = tradeGate.waitMs()
        if waitMs > 1500:
          let rw = max(1, int((waitMs + 999) div 1000))
          return (true, "200 OK", $(%*{"ok": false, "code": "rate_limit", "retryAfterSec": rw, "error": "Limite do Trade atingido. Aguarde " & $rw & " s.", "trade_url": localUrl}))
        let hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
        let (sr, usedCk) = tradeHttpWithAnonFallback("POST", TradeApiPrefix & "/search/poe2/" & urlEnc(leagueAi), $qNode, hdrs, st.cfg.tradeCookie, 12000)
        if sr.statusCode != 200 or not sr.body.strip().startsWith("{"):
          return (true, "200 OK", formatTradeErrorJson(sr, usedCk, "Radar Trade"))
        let sj = parseJson(sr.body)
        let qid = sj{"id"}.getStr("")
        var ids: seq[string] = @[]
        if sj.hasKey("result") and sj["result"].kind == JArray:
          for el in sj["result"]:
            if ids.len >= 5: break
            ids.add(el.getStr(""))
        if ids.len == 0 or qid.len == 0:
          return (true, "200 OK", $(%*{"ok": true, "slot": slot, "offers": [], "trade_url": localUrl, "cooldown_sec": int(TradeRadarCooldownMs div 1000)}))
        let (fr, _) = tradeHttpWithAnonFallback("GET", TradeApiPrefix & "/fetch/" & ids.join(",") & "?query=" & urlEnc(qid) & "&realm=poe2", "", "Accept: application/json\r\n" & TradeEnHeaders, st.cfg.tradeCookie, 12000)
        var offers = newJArray()
        if fr.statusCode == 200 and fr.body.strip().startsWith("{"):
          let fj = parseJson(fr.body)
          if fj.hasKey("result") and fj["result"].kind == JArray:
            for resEl in fj["result"]:
              let itNode = resEl{"item"}
              let prNode = resEl{"listing"}{"price"}
              var lines: seq[string] = @["Item Class: " & slot, "Rarity: Rare", itNode{"name"}.getStr(""), itNode{"baseType"}.getStr(""), "--------"]
              for m in itNode{"explicitMods"}.getElems(): lines.add(m.getStr(""))
              let ev = gAdvisor.evalItemAdvisor(lines.join("\n"), leagueAi, charLvAi, priceMap)
              offers.add(%*{
                "name": itNode{"name"}.getStr(""),
                "base": itNode{"baseType"}.getStr(""),
                "price": $prNode{"amount"}.getFloat(0.0) & " " & prNode{"currency"}.getStr(""),
                "nnue_score": ev{"nnue_score"}.getFloat(0.0),
                "veredito": ev{"veredito"}.getStr("")
              })
        return (true, "200 OK", $(%*{"ok": true, "slot": slot, "budget_ex": totalEx, "offers": offers, "trade_url": localUrl, "cooldown_sec": int(TradeRadarCooldownMs div 1000)}))
      except CatchableError as e:
        return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
    if meth == "POST" and urlPath == "/api/poe2/ai/lootfilter-value":
      try:
        let j = if reqBody.strip().len > 0: parseJson(reqBody) else: newJObject()
        let bld = readActiveFollowBuild(charLvAi)
        let rules = buildValueLootFilterRules(priceMap, divRate, isMinionBuildAdv(bld))
        if j{"dryRun"}.getBool(false):
          return (true, "200 OK", $(%*{"ok": true, "dryRun": true, "rules": rules, "rule_bytes": rules.len}))
        let filters = discoverFilters()
        var target = j{"filterPath"}.getStr("")
        if target.len == 0:
          for fi in filters:
            if not fi.isOnline: target = fi.path; break
        if target.len == 0 or not fileExists(target):
          return (true, "200 OK", $(%*{"ok": false, "error": "Nenhum arquivo .filter local encontrado.", "rules": rules}))
        let ok = injectCustomBlock(target, rules)
        return (true, "200 OK", $(%*{"ok": ok, "path": target, "rule_bytes": rules.len}))
      except CatchableError as e:
        return (true, "200 OK", $(%*{"ok": false, "error": e.msg}))
    return (true, "404 Not Found", $(%*{"ok": false, "error": "rota ai nao encontrada"}))

  (false, "", "")
