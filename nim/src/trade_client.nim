## Trade API and poe.ninja WinHTTP client with GGG RateGate compliance.

import std/[json, strutils, times, tables]
import win32, item_parser, trade_site, price_estimate

type
  RateRule* = object
    maxHits*: int
    periodSec*: int
    hitsMs*: seq[int64]

  RateGate* = object
    rules*: seq[RateRule]
    blockedUntilMs*: int64

  PriceListing* = object
    amount*: float
    currency*: string
    account*: string
    whisper*: string

  PriceCheckResult* = object
    ok*: bool
    source*: string
    summary*: string
    error*: string
    totalHits*: int
    listings*: seq[PriceListing]
    estimate*: PriceEstimate ## robust median/cluster estimate (anti price-fixing)

const
  MaxWaitMs = 1500'i64
  CacheTtlMs = 5 * 60 * 1000'i64

var
  tradeGate* = RateGate(
    rules: @[
      RateRule(maxHits: 5, periodSec: 10),
      RateRule(maxHits: 15, periodSec: 60),
    ]
  )
  priceCache = initTable[string, tuple[atMs: int64, res: PriceCheckResult]]()

proc nowEpochMs(): int64 =
  int64(epochTime() * 1000.0)

proc prune*(r: var RateRule, nowMs: int64) =
  let win = int64(r.periodSec) * 1000'i64
  var kept: seq[int64]
  for t in r.hitsMs:
    if nowMs - t < win:
      kept.add(t)
  r.hitsMs = kept

proc waitMs*(g: var RateGate, nowMs = nowEpochMs()): int64 =
  result = max(0'i64, g.blockedUntilMs - nowMs)
  for i in 0 ..< g.rules.len:
    g.rules[i].prune(nowMs)
    let r = g.rules[i]
    if r.maxHits > 0 and r.hitsMs.len >= r.maxHits:
      let oldestRelevant = r.hitsMs[r.hitsMs.len - r.maxHits]
      let unlockAt = oldestRelevant + int64(r.periodSec) * 1000'i64
      result = max(result, unlockAt - nowMs)

proc recordHit*(g: var RateGate, nowMs = nowEpochMs()) =
  for i in 0 ..< g.rules.len:
    g.rules[i].hitsMs.add(nowMs)

proc parseRateRules*(rulesHeader, stateHeader: string): seq[RateRule] =
  ## Parses e.g. "5:10:60,15:60:300" and "1:10:0,2:60:0".
  let ruleParts = rulesHeader.split(',')
  let stateParts = stateHeader.split(',')
  for i, rp in ruleParts:
    let cols = rp.strip().split(':')
    if cols.len < 2: continue
    try:
      let maxH = parseInt(cols[0])
      let perS = parseInt(cols[1])
      var rr = RateRule(maxHits: maxH, periodSec: perS)
      if i < stateParts.len:
        let sc = stateParts[i].strip().split(':')
        if sc.len >= 3 and parseInt(sc[2]) > 0:
          discard # penalty tracked via blockedUntil
      result.add(rr)
    except CatchableError:
      discard

proc syncFromHeaders*(g: var RateGate, rawHeaders: string, nowMs = nowEpochMs()) =
  var headerMap = initTable[string, string]()
  for line in rawHeaders.splitLines():
    let colon = line.find(':')
    if colon > 0:
      headerMap[line[0 ..< colon].strip().toLowerAscii()] = line[colon + 1 .. ^1].strip()

  if "retry-after" in headerMap:
    try:
      let sec = parseInt(headerMap["retry-after"])
      g.blockedUntilMs = max(g.blockedUntilMs, nowMs + int64(sec) * 1000'i64)
    except CatchableError:
      discard

  let rulesList = headerMap.getOrDefault("x-rate-limit-rules", "")
  if rulesList.len == 0: return
  for rn in rulesList.split(','):
    let name = rn.strip().toLowerAscii()
    let rHdr = headerMap.getOrDefault("x-rate-limit-" & name, "")
    let sHdr = headerMap.getOrDefault("x-rate-limit-" & name & "-state", "")
    if rHdr.len > 0:
      let parsed = parseRateRules(rHdr, sHdr)
      if parsed.len > 0:
        # Preserve hit history lengths when rule count matches
        for i in 0 ..< min(parsed.len, g.rules.len):
          g.rules[i].maxHits = parsed[i].maxHits
          g.rules[i].periodSec = parsed[i].periodSec
        if parsed.len > g.rules.len:
          for i in g.rules.len ..< parsed.len:
            g.rules.add(parsed[i])

proc tradeGateAcquire*(maxWaitMs: int64 = 70_000): bool =
  ## Single funnel for trade HTTP: waits (bounded) until the gate
  ## allows a hit, then records it. Returns false when the wait would
  ## exceed maxWaitMs (caller should surface a rate-limit error
  ## instead of firing the request anyway).
  let deadline = nowEpochMs() + maxWaitMs
  while true:
    let w = tradeGate.waitMs()
    if w <= 0:
      tradeGate.recordHit()
      return true
    if nowEpochMs() + w > deadline:
      return false
    Sleep(DWORD(min(w, 250'i64)))

proc tradeGateSync*(rawHeaders: string) =
  tradeGate.syncFromHeaders(rawHeaders)

proc buildTradeQuery*(item: ParsedItem): JsonNode =
  var queryObj = %*{
    "status": {"option": "securable"},
    "stats": [{"type": "and", "filters": []}],
  }
  if item.rarity == irUnique and item.name.len > 0:
    queryObj["name"] = %item.name
    if item.baseType.len > 0 and item.baseType != item.name:
      queryObj["type"] = %item.baseType
  elif item.baseType.len > 0 and item.rarity in [irNormal, irMagic, irRare, irCurrency]:
    queryObj["type"] = %item.baseType
  elif item.name.len > 0:
    queryObj["term"] = %item.name

  if item.waystoneTier > 0:
    queryObj["filters"] = %*{
      "map_filters": {
        "filters": {
          "map_tier": {"min": item.waystoneTier}
        }
      }
    }
  %*{
    "query": queryObj,
    "sort": {"price": "asc"},
  }

proc encodeUrlComponent(s: string): string =
  const Hex = "0123456789ABCDEF"
  for ch in s:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '-', '_', '.', '~'}:
      result.add(ch)
    elif ch == ' ':
      result.add("%20")
    else:
      let b = uint8(ord(ch))
      result.add('%')
      result.add(Hex[int(b shr 4)])
      result.add(Hex[int(b and 0xF)])

proc checkItemPrice*(item: ParsedItem, league: string, lang: string, tradeCookie = "",
                     rates: Table[string, float] = initTable[string, float]()): PriceCheckResult =
  ## `rates` = EconomyState.priceByName (exalted values from poe.ninja);
  ## empty falls back to the offline baseline in price_estimate.
  if not item.valid:
    result.error = "Nenhum item válido encontrado na área de transferência."
    return

  let cacheKey = $item.rarity & "|" & item.name & "|" & item.baseType & "|" & $item.waystoneTier & "|" & league
  let nowMs = nowEpochMs()
  if cacheKey in priceCache:
    let cached = priceCache[cacheKey]
    if nowMs - cached.atMs < CacheTtlMs:
      return cached.res

  let w = tradeGate.waitMs(nowMs)
  if w > MaxWaitMs:
    result.error = "Limite do trade ativo — aguarde " & $((w + 999) div 1000) & "s."
    return

  let host = TradeSiteHost
  let payload = $buildTradeQuery(item)
  let path = TradeApiPrefix & "/search/poe2/" & encodeUrlComponent(league)
  var hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
  if tradeCookie.len > 0:
    hdrs &= "Cookie: " & tradeCookie & "\r\n"

  tradeGate.recordHit(nowMs)
  let resp = httpRequest("POST", host, path, hdrs, payload, 10000)
  tradeGate.syncFromHeaders(resp.headersRaw)

  if resp.error.len > 0:
    result.error = resp.error
    return
  if resp.statusCode == 429:
    result.error = "Rate limit (429) no trade oficial."
    return
  if resp.statusCode != 200:
    result.error = "Trade API HTTP " & $resp.statusCode
    return

  try:
    let j = parseJson(resp.body)
    let searchId = if j.hasKey("id"): j["id"].getStr("") else: ""
    let total = if j.hasKey("total"): j["total"].getInt(0) else: 0
    var ids: seq[string]
    if j.hasKey("result") and j["result"].kind == JArray:
      for el in j["result"]:
        ids.add(el.getStr(""))
        if ids.len >= 30: break

    result.source = host
    result.totalHits = total
    if ids.len == 0:
      result.ok = true
      result.summary = "0 anúncios encontrados para " & item.name
      priceCache[cacheKey] = (nowMs, result)
      return

    let w2 = tradeGate.waitMs()
    if w2 > MaxWaitMs:
      result.ok = true
      result.summary = $total & " anúncios (fetch aguardando rate-limit)"
      return

    var fetchFailed = 0
    var batchStart = 0
    while batchStart < ids.len:
      let batch = ids[batchStart ..< min(batchStart + 10, ids.len)]
      batchStart += batch.len
      let wb = tradeGate.waitMs()
      if wb > MaxWaitMs:
        break # keep what we have; estimate works on a partial sample
      tradeGate.recordHit()
      let fetchPath = TradeApiPrefix & "/fetch/" & batch.join(",") & "?query=" & searchId & "&realm=poe2"
      var fHdrs = "Accept: application/json\r\n" & TradeEnHeaders
      if tradeCookie.len > 0:
        fHdrs &= "Cookie: " & tradeCookie & "\r\n"
      let fResp = httpRequest("GET", host, fetchPath, fHdrs, "", 10000)
      tradeGate.syncFromHeaders(fResp.headersRaw)
      if fResp.statusCode != 200:
        fetchFailed = fResp.statusCode
        break
      let fj = parseJson(fResp.body)
      if fj.hasKey("result") and fj["result"].kind == JArray:
        for row in fj["result"]:
          let listing = row{"listing"}
          let price = listing{"price"}
          let amt = if price != nil and price.hasKey("amount"): price["amount"].getFloat(0.0) else: 0.0
          let cur = if price != nil and price.hasKey("currency"): price["currency"].getStr("") else: ""
          let accNode = listing{"account"}
          let acc = if accNode != nil and accNode.hasKey("name"): accNode["name"].getStr("") else: ""
          let wh = if listing != nil and listing.hasKey("whisper"): listing["whisper"].getStr("") else: ""
          if cur.len > 0:
            result.listings.add(PriceListing(amount: amt, currency: cur, account: acc, whisper: wh))
    if result.listings.len > 0:
      result.ok = true
      var raw: seq[ListingPrice]
      for ls in result.listings:
        raw.add(ListingPrice(amount: ls.amount, currency: ls.currency))
      result.estimate = estimatePrice(raw, rates)
      result.summary = estimateSummary(result.estimate, total)
      priceCache[cacheKey] = (nowMs, result)
    elif fetchFailed != 0:
      result.error = "Fetch HTTP " & $fetchFailed
    else:
      result.ok = true
      result.summary = $total & " anúncios encontrados"
      priceCache[cacheKey] = (nowMs, result)
  except CatchableError as e:
    result.error = "Falha ao ler JSON do trade: " & e.msg
