## Full 3-step PoB2 Upgrader pipeline (trader_generate_query -> paginated GGG search ->
## trader_evaluate_results with poe.ninja currency rates) and live poe.ninja category cache.
## Mirrors main/src/trade/trade.cjs:490-762 and main/src/pob/pob-ipc.cjs:65-217.

import std/[json, strutils, tables, times, algorithm]
import win32, pob_lua_host, pob_bridge, item_parser, overlay_ui, inflate_pure, trade_site, trade_client

const
  NinjaCacheTtlMs = 30'i64 * 60'i64 * 1000'i64
  UpgradeMaxPages = 10
  UpgradeWeightSteps = 5
  UpgradeTooMany = 10000
  UpgradeMaxAttempts = 8

  NinjaExchangeTypes = [
    "Currency", "Fragments", "Abyss", "UncutGems", "LineageSupportGems",
    "Essences", "SoulCores", "Idols", "Runes", "Ritual", "Expedition",
    "Delirium", "Breach", "Verisium", "Forgemarks"
  ]
  NinjaUniqueTypes = [
    "UniqueWeapons", "UniqueArmours", "UniqueAccessories", "UniqueFlasks",
    "UniqueCharms", "UniqueJewels", "UniqueRelics", "UniqueTablets"
  ]

type
  NinjaCacheItem = object
    atMs: int64
    data: JsonNode

  PaginatedUpgradeResult* = object
    ok*: bool
    error*: string
    status*: int
    queryId*: string
    total*: int
    fetchedCount*: int
    items*: JsonNode
    finalQuery*: JsonNode
    usedAnonFallback*: bool
    sessionExpired*: bool
    authenticated*: bool

var
  gNinjaCache = initTable[string, NinjaCacheItem]()

proc nowEpochMs(): int64 =
  int64(epochTime() * 1000.0)

proc encUri(s: string): string =
  const Hex = "0123456789ABCDEF"
  for ch in s:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '-', '_', '.', '~'}:
      result.add(ch)
    elif ch == ' ':
      result.add("%20")
    else:
      let b = uint8(ord(ch))
      result.add('%'); result.add(Hex[int(b shr 4)]); result.add(Hex[int(b and 0xF)])

proc lastDays(data: JsonNode): JsonNode =
  result = newJArray()
  if data == nil or data.kind != JArray or data.len == 0: return
  var i = data.len
  while i > 0 and data[i - 1].kind in {JInt, JFloat}:
    dec i
  let tailLen = data.len - i
  if tailLen >= 2:
    for k in i ..< data.len:
      result.add(data[k])

proc fetchNinjaOverview*(league, category: string): tuple[ok: bool, data: JsonNode, error: string] =
  let lg = if league.strip().len > 0: league.strip() else: "Standard"
  let cat = if category.strip().len > 0: category.strip() else: "Currency"
  let key = lg.toLowerAscii() & "|" & cat.toLowerAscii()
  let nowMs = nowEpochMs()
  if key in gNinjaCache and (nowMs - gNinjaCache[key].atMs) < NinjaCacheTtlMs:
    return (true, gNinjaCache[key].data, "")

  let isUnique = cat in NinjaUniqueTypes
  let isExch = cat in NinjaExchangeTypes
  if not isUnique and not isExch:
    return (false, newJNull(), "Categoria poe.ninja desconhecida: " & cat)

  let path = if isUnique:
    "/poe2/api/economy/stash/current/item/overview?league=" & encUri(lg) & "&type=" & encUri(cat)
  else:
    "/poe2/api/economy/exchange/current/overview?league=" & encUri(lg) & "&type=" & encUri(cat)

  let resp = httpRequest("GET", "poe.ninja", path, "Accept: application/json\r\n", "", 10000)
  if resp.statusCode == 404 and isUnique:
    let emptyData = %*{"rates": newJObject(), "primary": "divine", "lines": newJObject(), "unpriced": newJObject(), "at": nowMs}
    gNinjaCache[key] = NinjaCacheItem(atMs: nowMs, data: emptyData)
    return (true, emptyData, "")
  if resp.error.len > 0 or resp.statusCode != 200:
    let msg = if resp.error.len > 0: resp.error else: "poe.ninja HTTP " & $resp.statusCode
    if key in gNinjaCache:
      return (true, gNinjaCache[key].data, "")
    return (false, newJNull(), msg)

  try:
    let j = parseJson(resp.body)
    let core = j{"core"}
    let primary = if core != nil and core.hasKey("primary"): core["primary"].getStr("divine") else: "divine"
    let rates = if core != nil and core.hasKey("rates"): core["rates"] else: newJObject()
    var lines = newJObject()
    var unpriced = newJObject()

    if isUnique:
      if j.hasKey("lines") and j["lines"].kind == JArray:
        for ln in j["lines"]:
          let did = ln{"detailsId"}.getStr("")
          if did.len == 0 or not ln.hasKey("primaryValue") or ln["primaryValue"].kind notin {JInt, JFloat}:
            continue
          let sparkObj = ln{"sparkLine"}
          lines[did] = %*{
            "name": ln{"name"}.getStr(did),
            "base": ln{"baseType"}.getStr(""),
            "value": ln["primaryValue"].getFloat(0.0),
            "change": if sparkObj != nil and sparkObj.hasKey("totalChange"): sparkObj["totalChange"] else: newJNull(),
            "volume": newJNull(),
            "listings": if ln.hasKey("listingCount"): ln["listingCount"] else: newJNull(),
            "detailsId": did,
            "image": ln{"icon"}.getStr(""),
            "spark": if sparkObj != nil: lastDays(sparkObj{"data"}) else: newJArray(),
          }
    else:
      var namesById = initTable[string, JsonNode]()
      if j.hasKey("items") and j["items"].kind == JArray:
        for it in j["items"]:
          let id = it{"id"}.getStr("")
          if id.len > 0:
            namesById[id] = it
      if j.hasKey("lines") and j["lines"].kind == JArray:
        for ln in j["lines"]:
          let id = ln{"id"}.getStr("")
          if id.len == 0 or not ln.hasKey("primaryValue") or ln["primaryValue"].kind notin {JInt, JFloat}:
            continue
          let it = namesById.getOrDefault(id, nil)
          let sparkObj = ln{"sparkline"}
          lines[id] = %*{
            "name": if it != nil: it{"name"}.getStr(id) else: id,
            "value": ln["primaryValue"].getFloat(0.0),
            "change": if sparkObj != nil and sparkObj.hasKey("totalChange"): sparkObj["totalChange"] else: newJNull(),
            "volume": if ln.hasKey("volumePrimaryValue"): ln["volumePrimaryValue"] else: newJNull(),
            "detailsId": if it != nil: it{"detailsId"}.getStr("") else: "",
            "image": if it != nil: it{"image"}.getStr("") else: "",
            "spark": if sparkObj != nil and sparkObj.hasKey("data") and sparkObj["data"].kind == JArray: sparkObj["data"] else: newJArray(),
          }
      if primary in namesById and not lines.hasKey(primary):
        let pit = namesById[primary]
        lines[primary] = %*{
          "name": pit{"name"}.getStr(primary),
          "value": 1.0,
          "change": newJNull(),
          "volume": newJNull(),
          "detailsId": pit{"detailsId"}.getStr(""),
          "image": pit{"image"}.getStr(""),
          "spark": newJArray(),
        }
      for id, it in namesById:
        if not lines.hasKey(id):
          unpriced[id] = %*{"name": it{"name"}.getStr(id), "image": it{"image"}.getStr("")}

    let outData = %*{
      "rates": rates,
      "primary": primary,
      "lines": lines,
      "unpriced": unpriced,
      "at": nowMs,
    }
    gNinjaCache[key] = NinjaCacheItem(atMs: nowMs, data: outData)
    (true, outData, "")
  except CatchableError as e:
    (false, newJNull(), "Erro JSON poe.ninja: " & e.msg)

proc fetchCurrencyRates*(league: string): JsonNode =
  result = %*{"divine": 1.0}
  let n = fetchNinjaOverview(league, "Currency")
  if n.ok and n.data != nil and n.data.hasKey("lines") and n.data["lines"].kind == JObject:
    for id, entry in n.data["lines"]:
      let v = entry{"value"}.getFloat(0.0)
      if v > 0.0:
        result[id] = %v

proc entryWeight(entry: JsonNode): float =
  let pm = entry{"item"}{"pseudoMods"}
  if pm == nil or pm.kind != JArray or pm.len == 0: return 0.0
  let line = if pm[0].kind == JString: pm[0].getStr("") else: pm[0]{"description"}.getStr("")
  let idx = line.find("Sum:")
  if idx < 0: return 0.0
  var numStr = line[idx + 4 .. ^1].strip()
  var endPos = 0
  while endPos < numStr.len and numStr[endPos] in {'+', '-', '.', '0'..'9'}:
    inc endPos
  if endPos == 0: return 0.0
  try: parseFloat(numStr[0 ..< endPos])
  except ValueError: 0.0

proc isComplexityError(msg: string, status: int): bool =
  let low = msg.toLowerAscii()
  status == 400 and ("too complex" in low or "complexity" in low or "exceeds" in low or "too many" in low)

proc isUnknownSortKey(msg: string, status: int): bool =
  status == 400 and "unknown sort key" in msg.toLowerAscii()

proc isLoginError(msg: string, status: int): bool =
  let low = msg.toLowerAscii()
  status in [401, 403] or "logging in" in low or "log in" in low or "logged in" in low

proc pickCountSort(filters: JsonNode): JsonNode =
  if filters != nil and filters.kind == JArray and filters.len > 0:
    for f in filters:
      let id = f{"id"}.getStr("")
      if id.startsWith("explicit."):
        return %*{("stat." & id): "desc"}
    let topId = filters[0]{"id"}.getStr("")
    if topId.len > 0:
      return %*{("stat." & topId): "desc"}
  %*{"price": "asc"}

proc reduceStatFilters(body: JsonNode, minFilters = 6): JsonNode =
  var next = copy(body)
  let stats = next{"query"}{"stats"}
  if stats == nil or stats.kind != JArray or stats.len == 0: return nil
  var g0 = copy(stats[0])
  let gType = g0{"type"}.getStr("")
  if gType notin ["weight", "count"]: return nil
  let filters = g0{"filters"}
  if filters == nil or filters.kind != JArray: return nil
  let prevCount = filters.len
  if prevCount <= minFilters: return nil
  let nextCount = max(minFilters, prevCount div 2)
  var nf = newJArray()
  for i in 0 ..< nextCount: nf.add(filters[i])
  g0["filters"] = nf
  if gType == "weight":
    let curMin = g0{"value"}{"min"}.getFloat(0.0)
    if curMin > 0.0:
      g0["value"] = %*{"min": curMin * (float(nextCount) / float(prevCount))}
  elif gType == "count":
    let curMin = g0{"value"}{"min"}.getInt(0)
    if curMin > nextCount:
      g0["value"] = %*{"min": nextCount}
  var newStats = newJArray()
  newStats.add(g0)
  for i in 1 ..< stats.len:
    let grp = stats[i]
    if grp.kind == JObject and grp.hasKey("filters") and grp["filters"].kind == JArray and grp["filters"].len > 0:
      newStats.add(grp)
  next["query"]["stats"] = newStats
  if next.hasKey("sort") and next["sort"].kind == JObject:
    var hasMissing = false
    for k, _ in next["sort"]:
      if k.startsWith("stat."):
        let sid = k[5 .. ^1]
        var found = false
        for f in nf:
          if f{"id"}.getStr("") == sid: found = true; break
        if not found: hasMissing = true; break
    if hasMissing:
      next["sort"] = pickCountSort(nf)
  next

proc weightToCount(body: JsonNode, maxFilters = 12): JsonNode =
  var next = copy(body)
  let stats = next{"query"}{"stats"}
  if stats == nil or stats.kind != JArray or stats.len == 0: return nil
  let g0 = stats[0]
  if g0{"type"}.getStr("") != "weight": return nil
  let filters = g0{"filters"}
  if filters == nil or filters.kind != JArray: return nil
  var ranked: seq[tuple[id: string, aw: float]] = @[]
  for f in filters:
    let id = f{"id"}.getStr("")
    let w = abs(f{"value"}{"weight"}.getFloat(0.0))
    if id.len > 0 and w > 1e-4:
      ranked.add((id, w))
  ranked.sort(proc(a, b: tuple[id: string, aw: float]): int = cmp(b.aw, a.aw))
  var top = newJArray()
  var seen: seq[string] = @[]
  for r in ranked:
    if top.len >= maxFilters: break
    if r.id in seen: continue
    seen.add(r.id)
    top.add(%*{"id": r.id})
  if top.len == 0: return nil
  var newStats = newJArray()
  newStats.add(%*{"type": "count", "value": {"min": max(1, min(3, top.len))}, "filters": top})
  for i in 1 ..< stats.len:
    let grp = stats[i]
    if grp.kind == JObject and grp.hasKey("filters") and grp["filters"].kind == JArray and grp["filters"].len > 0:
      newStats.add(grp)
  next["query"]["stats"] = newStats
  next["sort"] = pickCountSort(top)
  next

proc withMin(body: JsonNode, minVal: float): JsonNode =
  result = copy(body)
  if result{"query"}{"stats"} != nil and result["query"]["stats"].len > 0:
    var v = if result["query"]["stats"][0].hasKey("value") and result["query"]["stats"][0]["value"].kind == JObject:
              copy(result["query"]["stats"][0]["value"])
            else: newJObject()
    v["min"] = %minVal
    result["query"]["stats"][0]["value"] = v

proc tradePostSearch(league: string, body: JsonNode, tradeCookie: string): tuple[ok: bool, status: int, data: JsonNode, err: string] =
  if not tradeGateAcquire():
    return (false, 429, newJNull(), "Rate limit do trade ativo — aguarde e tente de novo.")
  var hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
  if tradeCookie.len > 0:
    hdrs &= "Cookie: " & tradeCookie & "\r\n"
  let resp = httpRequest("POST", TradeSiteHost, TradeApiPrefix & "/search/poe2/" & encUri(league), hdrs, $body, 12000)
  tradeGateSync(resp.headersRaw)
  if resp.statusCode == 200:
    try:
      return (true, 200, parseJson(resp.body), "")
    except CatchableError as e:
      return (false, 200, newJNull(), e.msg)
  var errMsg = "Trade HTTP " & $resp.statusCode
  try:
    let ej = parseJson(resp.body)
    if ej.hasKey("error") and ej["error"].kind == JObject:
      errMsg = ej["error"]{"message"}.getStr(errMsg)
  except CatchableError: discard
  (false, resp.statusCode, newJNull(), errMsg)

proc tradeFetchIds(ids: seq[string], queryId, tradeCookie: string): JsonNode =
  result = newJArray()
  if ids.len == 0: return
  if not tradeGateAcquire():
    return  # empty batch: same failure mode as a failed fetch
  var hdrs = "Accept: application/json\r\n" & TradeEnHeaders
  if tradeCookie.len > 0:
    hdrs &= "Cookie: " & tradeCookie & "\r\n"
  let path = TradeApiPrefix & "/fetch/" & ids.join(",") & "?query=" & encUri(queryId) & "&realm=poe2"
  let resp = httpRequest("GET", TradeSiteHost, path, hdrs, "", 12000)
  tradeGateSync(resp.headersRaw)
  if resp.statusCode == 200:
    try:
      let j = parseJson(resp.body)
      if j.hasKey("result") and j["result"].kind == JArray:
        return j["result"]
    except CatchableError: discard

proc upgradeSearchLoop(league: string, body: JsonNode, anon, isWeapon: bool, cookie: string):
    tuple[ok: bool, status: int, res, body: JsonNode, err: string] =
  var cur = copy(body)
  var converted = false
  for _ in 0 ..< UpgradeMaxAttempts:
    let r = tradePostSearch(league, cur, if anon: "" else: cookie)
    if r.ok:
      return (true, 200, r.data, cur, "")
    if r.status != 400:
      return (false, r.status, newJNull(), cur, r.err)
    if anon and isWeapon and cur.hasKey("sort") and cur["sort"].hasKey("total.dps"):
      cur = copy(cur)
      cur["sort"] = %*{"dps": "desc"}
      continue
    if isUnknownSortKey(r.err, r.status) and cur.hasKey("sort") and cur["sort"].kind == JObject:
      var hasStat = false
      for k, _ in cur["sort"]:
        if k.startsWith("stat."): hasStat = true; break
      if hasStat:
        cur = copy(cur)
        cur["sort"] = %*{"price": "asc"}
        continue
    if isComplexityError(r.err, r.status):
      if anon and not converted and cur{"query"}{"stats"} != nil and cur["query"]["stats"].len > 0 and
         cur["query"]["stats"][0]{"type"}.getStr("") == "weight":
        let next = weightToCount(cur, 12)
        if next != nil:
          converted = true
          cur = next
          continue
      let reduced = reduceStatFilters(cur, 6)
      if reduced != nil:
        cur = reduced
        continue
    return (false, r.status, newJNull(), cur, r.err)
  (false, 400, newJNull(), cur, "A busca ficou complexa demais para o site de trade.")

proc fetchBatches(ids: seq[string], queryId: string, maxFetch: int, anon: bool, cookie: string,
                  onProgress: proc(p: JsonNode)): JsonNode =
  result = newJArray()
  let limit = min(ids.len, maxFetch)
  let pages = max(1, (limit + 9) div 10)
  var i = 0
  while i < limit:
    if onProgress != nil:
      onProgress(%*{"stage": "fetching", "page": (i div 10) + 1, "pages": pages, "fetched": result.len, "total": limit})
    let endIdx = min(limit, i + 10)
    let batch = tradeFetchIds(ids[i ..< endIdx], queryId, if anon: "" else: cookie)
    for item in batch:
      result.add(item)
    i += 10

proc searchUpgradesPaginated*(league: string, postBody, anonPostBody: JsonNode,
                              isWeapon: bool, fetchPages: int, adjustWeight: bool,
                              tradeCookie: string, onProgress: proc(p: JsonNode)): PaginatedUpgradeResult =
  if (postBody == nil or postBody.kind == JNull) and (anonPostBody == nil or anonPostBody.kind == JNull):
    return PaginatedUpgradeResult(ok: false, status: 400, error: "A busca veio vazia.")
  let maxFetch = max(1, min(UpgradeMaxPages, if fetchPages > 0: fetchPages else: UpgradeMaxPages)) * 10
  let useAuth = tradeCookie.len > 0 and postBody != nil and postBody.kind == JObject
  let startBody = if useAuth: postBody else: (if anonPostBody != nil and anonPostBody.kind == JObject: anonPostBody else: postBody)

  var first = upgradeSearchLoop(league, startBody, not useAuth, isWeapon, tradeCookie)
  var usedAnon = (not useAuth) and anonPostBody != nil and postBody != nil and ($postBody != $anonPostBody)
  var sessionExp = false
  var authed = useAuth
  if not first.ok and useAuth and anonPostBody != nil and anonPostBody.kind == JObject and
     (isLoginError(first.err, first.status) or isComplexityError(first.err, first.status)):
    sessionExp = isLoginError(first.err, first.status)
    authed = false
    usedAnon = true
    first = upgradeSearchLoop(league, anonPostBody, true, isWeapon, tradeCookie)
  if not first.ok:
    return PaginatedUpgradeResult(ok: false, status: first.status, error: first.err, usedAnonFallback: usedAnon, sessionExpired: sessionExp)

  var res = first.res
  var body = first.body
  let anon = not authed
  var broadId = ""
  var broadIds: seq[string] = @[]
  var broadItems = newJArray()

  let type0 = if body{"query"}{"stats"} != nil and body["query"]["stats"].len > 0:
                body["query"]["stats"][0]{"type"}.getStr("")
              else: ""
  if adjustWeight and type0 == "weight":
    for _ in 1 ..< UpgradeWeightSteps:
      let total = res{"total"}.getInt(0)
      let curMin = body{"query"}{"stats"}[0]{"value"}{"min"}.getFloat(0.0)
      if total >= maxFetch and total < UpgradeTooMany: break
      if total < maxFetch:
        if curMin <= 0.5: break
        let next = upgradeSearchLoop(league, withMin(body, curMin / 2.0), anon, isWeapon, tradeCookie)
        if not next.ok: break
        res = next.res; body = next.body
        if res{"total"}.getInt(0) >= maxFetch: break
      else:
        let rIds = res{"result"}
        if rIds == nil or rIds.kind != JArray or rIds.len == 0: break
        var topIds: seq[string] = @[]
        broadIds.setLen(0)
        for el in rIds:
          let s = el.getStr("")
          if s.len > 0:
            broadIds.add(s)
            if topIds.len < 10: topIds.add(s)
        broadId = res{"id"}.getStr("")
        broadItems = tradeFetchIds(topIds, broadId, if anon: "" else: tradeCookie)
        if broadItems.len == 0: break
        let highest = entryWeight(broadItems[0])
        if highest <= curMin: break
        let next = upgradeSearchLoop(league, withMin(body, (highest + curMin) / 2.0), anon, isWeapon, tradeCookie)
        if not next.ok: break
        res = next.res; body = next.body
  elif adjustWeight and type0 == "count":
    let target = min(20, maxFetch)
    for _ in 0 ..< 3:
      let curMin = body{"query"}{"stats"}[0]{"value"}{"min"}.getFloat(1.0)
      if res{"total"}.getInt(0) >= target or curMin <= 1.0: break
      let next = upgradeSearchLoop(league, withMin(body, curMin - 1.0), anon, isWeapon, tradeCookie)
      if not next.ok: break
      res = next.res; body = next.body

  var ids: seq[string] = @[]
  if res.hasKey("result") and res["result"].kind == JArray:
    for el in res["result"]:
      let s = el.getStr("")
      if s.len > 0: ids.add(s)
  let qid = res{"id"}.getStr("")
  var items = if ids.len > 0: fetchBatches(ids, qid, maxFetch, anon, tradeCookie, onProgress) else: newJArray()

  if broadId.len > 0 and items.len < maxFetch:
    var seen: seq[string] = @[]
    for it in items: seen.add(it{"id"}.getStr(""))
    for it in broadItems:
      if items.len >= maxFetch: break
      let id = it{"id"}.getStr("")
      if id.len > 0 and id notin seen:
        seen.add(id); items.add(it)
    let need = maxFetch - items.len
    if need > 0:
      var rest: seq[string] = @[]
      for id in broadIds:
        if id notin seen:
          rest.add(id)
          if rest.len >= need: break
      if rest.len > 0:
        for it in fetchBatches(rest, broadId, need, anon, tradeCookie, onProgress):
          items.add(it)

  PaginatedUpgradeResult(
    ok: true,
    status: 200,
    queryId: qid,
    total: res{"total"}.getInt(items.len),
    fetchedCount: items.len,
    items: items,
    finalQuery: body,
    usedAnonFallback: usedAnon,
    sessionExpired: sessionExp,
    authenticated: authed,
  )

proc copyOpt(dst, src: JsonNode, dstKey, srcKey: string) =
  if src.hasKey(srcKey) and src[srcKey].kind != JNull:
    dst[dstKey] = src[srcKey]

proc buildEvalResponse(o: JsonNode, league: string, genPost, genAnon: JsonNode,
                       isWeapon, adjustWeight: bool, slotName, fullTradeUrl: string,
                       minWeight, currentStatDiff: float, fullFilterCount, anonFilterCount: int,
                       modWeights: JsonNode, tradeCookie: string,
                       emitProgress: proc(p: JsonNode)): string =
  if emitProgress != nil:
    emitProgress(%*{"stage": "searching"})
  let found = searchUpgradesPaginated(
    league, genPost, genAnon, isWeapon,
    o{"fetchPages"}.getInt(UpgradeMaxPages), adjustWeight, tradeCookie, emitProgress
  )
  if not found.ok:
    return $(%*{"ok": false, "error": found.error, "code": "TRADER_ERROR", "status": found.status})
  let rates = fetchCurrencyRates(league)
  if emitProgress != nil:
    emitProgress(%*{"stage": "evaluating", "count": found.items.len})
  var evParams = %*{
    "slot_name": slotName,
    "listings": found.items,
    "last_query": found.finalQuery,
    "league": league,
    "is_anonymous": found.usedAnonFallback,
    "currency_rates": rates,
    "augment_behaviour": o{"augmentBehaviour"}.getStr("Keep"),
    "anoint_behaviour": o{"anointBehaviour"}.getStr("Keep"),
  }
  copyOpt(evParams, o, "build_path", "buildPath")
  copyOpt(evParams, o, "pob_path", "pobPath")
  copyOpt(evParams, o, "context", "context")
  copyOpt(evParams, o, "item_set", "itemSet")
  copyOpt(evParams, o, "tree_set", "treeSet")
  copyOpt(evParams, o, "loadout", "loadout")
  copyOpt(evParams, o, "node_id", "nodeId")
  copyOpt(evParams, o, "stat_weights", "statWeights")
  copyOpt(evParams, o, "baseline_item_raw", "baselineItemRaw")

  let evRaw = gPobLuaHost.dispatchTraderRpc("evaluate_results", $evParams)
  if not evRaw.ok:
    return $(%*{"ok": false, "error": evRaw.error, "code": "TRADER_ERROR"})
  let ev = unwrapLuaRpcResponse(evRaw.rawJson)
  if not ev.ok:
    return ev.normalizedJson
  let ed = ev.data
  $(%*{
    "ok": true,
    "data": {
      "queryId": found.queryId,
      "total": found.total,
      "fetchedCount": found.fetchedCount,
      "league": league,
      "fullTradeUrl": fullTradeUrl,
      "usedAnonymousFallback": found.usedAnonFallback,
      "sessionExpired": found.sessionExpired,
      "authenticated": found.authenticated,
      "isWeapon": isWeapon,
      "minWeight": minWeight,
      "currentStatDiff": currentStatDiff,
      "fullFilterCount": fullFilterCount,
      "anonFilterCount": anonFilterCount,
      "modWeights": if modWeights != nil: modWeights else: newJArray(),
      "equippedLabel": ed{"equipped_label"}.getStr(""),
      "evaluatedCount": ed{"evaluated_count"}.getInt(0),
      "filteredOutCount": ed{"filtered_out_count"}.getInt(0),
      "items": if ed.hasKey("items"): ed["items"] else: newJArray(),
      "currencyRates": rates,
    }
  })

proc runPobTraderSearch*(reqBody, defaultLeague, tradeCookie: string,
                         st: var OverlayState, emitProgress: proc(p: JsonNode)): string =
  let o = try: parseJson(reqBody) except CatchableError: newJObject()
  let league = o{"league"}.getStr(defaultLeague)
  if st.pobStatus.installed and bootPobLuaHost(gPobLuaHost, st.pobStatus.pobDir, st.repoRoot):
    if emitProgress != nil:
      emitProgress(%*{"stage": "weights"})
    var gp = %*{
      "slot_name": o{"slotName"}.getStr("Weapon 1"),
      "jewel_type": o{"jewelType"}.getStr("Base"),
      "league": league,
      "trade_type": o{"tradeType"}.getStr("securable"),
      "include_corrupted": o{"includeCorrupted"}.getBool(true),
      "include_mirrored": o{"includeMirrored"}.getBool(false),
      "include_runes": o{"includeRunes"}.getBool(false),
      "required_mods": if o.hasKey("requiredMods"): o["requiredMods"] else: newJArray(),
      "blocked_mods": if o.hasKey("blockedMods"): o["blockedMods"] else: newJArray(),
    }
    copyOpt(gp, o, "build_path", "buildPath")
    copyOpt(gp, o, "pob_path", "pobPath")
    copyOpt(gp, o, "context", "context")
    copyOpt(gp, o, "item_set", "itemSet")
    copyOpt(gp, o, "tree_set", "treeSet")
    copyOpt(gp, o, "loadout", "loadout")
    copyOpt(gp, o, "node_id", "nodeId")
    copyOpt(gp, o, "stat_weights", "statWeights")
    copyOpt(gp, o, "max_price", "maxPrice")
    copyOpt(gp, o, "max_price_type", "maxPriceType")
    copyOpt(gp, o, "max_level", "maxLevel")
    copyOpt(gp, o, "sockets", "sockets")
    copyOpt(gp, o, "min_weight", "minWeight")
    copyOpt(gp, o, "baseline_item_raw", "baselineItemRaw")

    let genRaw = gPobLuaHost.dispatchTraderRpc("generate_query", $gp)
    if genRaw.ok:
      let gen = unwrapLuaRpcResponse(genRaw.rawJson)
      if gen.ok:
        let g = gen.data
        return buildEvalResponse(
          o, league, g{"post_body"}, g{"anonymous_post_body"},
          g{"is_weapon"}.getBool(false), o{"adjustWeight"}.getBool(true),
          g{"slot_name"}.getStr(o{"slotName"}.getStr("Weapon 1")),
          g{"full_trade_url"}.getStr(""),
          g{"min_weight"}.getFloat(0.0), g{"current_stat_diff"}.getFloat(0.0),
          g{"full_filter_count"}.getInt(0), g{"anon_filter_count"}.getInt(0),
          g{"mod_weights"}, tradeCookie, emitProgress
        )
      elif gen.errCode != "NO_BUILD_LOADED":
        return gen.normalizedJson

  # Fallback to native heuristic comparator when PoB2 isn't loaded
  let baseIt = if o.hasKey("itemText") and o["itemText"].getStr("").len > 0:
                 parseItemText(o["itemText"].getStr(""))
               else: st.equippedItem
  let res = searchUpgrades(baseIt, league, "en", tradeCookie)
  var items = newJArray()
  for c in res.candidates:
    items.add(%*{"name": c.name, "price": c.price, "account": c.account, "scoreDelta": c.scoreDelta, "whisper": c.whisper})
  $(%*{"ok": res.ok, "error": res.error, "data": {"items": items, "total": res.candidates.len, "fallback": true}})

proc unpackPackedTradeQuery(url: string): tuple[ok: bool, league: string, body: JsonNode] =
  let u = url.strip()
  var marker = "/trade2/search/poe2/"
  if u.find(marker) < 0: marker = "/trade/search/poe2/"
  let idx = u.find(marker)
  if idx < 0: return
  var sub = u[idx + marker.len .. ^1]
  let h = sub.find('#')
  if h >= 0: sub = sub[0 ..< h]
  let q = sub.find('?')
  var qParam = ""
  if q >= 0:
    qParam = sub[q + 1 .. ^1]
    sub = sub[0 ..< q]
  let parts = sub.strip(chars = {'/'}).split('/')
  if parts.len == 0: return
  let league = parts[0].replace("%20", " ")
  if parts.len >= 2 and parts[1].startsWith("H4sI"):
    try:
      let raw = inflateGzip(base64UrlDecode(parts[1]), 50_000)
      let j = parseJson(raw)
      if j.kind == JObject:
        let body = if j.hasKey("query") and j["query"].kind == JObject: j
                   else: %*{"query": j, "sort": {"price": "asc"}}
        return (true, league, body)
    except CatchableError: discard
  elif qParam.startsWith("q="):
    try:
      let j = parseJson(qParam[2 .. ^1])
      if j.kind == JObject:
        let body = if j.hasKey("query") and j["query"].kind == JObject: j
                   else: %*{"query": j, "sort": {"price": "asc"}}
        return (true, league, body)
    except CatchableError: discard

proc runPobTraderEvaluateUrl*(reqBody, defaultLeague, tradeCookie: string,
                              st: var OverlayState, emitProgress: proc(p: JsonNode)): string =
  let o = try: parseJson(reqBody) except CatchableError: newJObject()
  let url = o{"url"}.getStr("").strip()
  let low = url.toLowerAscii()
  var rest = if low.startsWith("https://pathofexile2.com/"): low[26 .. ^1] else: ""
  if rest.len > 3 and rest[2] == '/': rest = rest[3 .. ^1] # /br/trade/...
  if not (rest.startsWith("trade/search/") or
          low.startsWith("https://www.pathofexile.com/trade2/search/") or
          low.startsWith("https://br.pathofexile.com/trade2/search/") or
          low.startsWith("https://pathofexile.com/trade2/search/")):
    return """{"ok":false,"error":"Link de busca inválido.","code":"INVALID_URL"}"""

  if st.pobStatus.installed and bootPobLuaHost(gPobLuaHost, st.pobStatus.pobDir, st.repoRoot):
    var pp = %*{"url": url}
    copyOpt(pp, o, "build_path", "buildPath")
    copyOpt(pp, o, "pob_path", "pobPath")
    let parsedRaw = gPobLuaHost.dispatchTraderRpc("parse_url", $pp)
    if parsedRaw.ok:
      let parsed = unwrapLuaRpcResponse(parsedRaw.rawJson)
      if parsed.ok:
        let p = parsed.data
        let lg = p{"league"}.getStr(defaultLeague).replace("%20", " ")
        let postBody = p{"post_body"}
        return buildEvalResponse(
          o, lg, postBody, postBody, false, false,
          o{"slotName"}.getStr("Weapon 1"), url, 0.0, 0.0, 0, 0,
          newJArray(), tradeCookie, emitProgress
        )

  # Pure-Nim fallback for H4sI... / ?q= links
  let unp = unpackPackedTradeQuery(url)
  if unp.ok:
    let found = searchUpgradesPaginated(unp.league, unp.body, unp.body, false, 2, false, tradeCookie, emitProgress)
    return $(%*{"ok": found.ok, "error": found.error, "data": {"league": unp.league, "searchId": found.queryId, "items": found.items, "total": found.total}})
  $(%*{"ok": false, "error": "PoB2 não carregado ou URL sem query embutida.", "code": "NO_BUILD_LOADED"})
