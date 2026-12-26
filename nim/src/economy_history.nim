## Hourly Currency Exchange summary reader (port of main/src/trade/economy-history.cjs).
## Clean-room Nim 2.4+ (--mm:orc), zero external dependencies, no std/re.

import std/[json, strutils, times]
import win32

const
  EconomyHistoryHost* = "raw.githubusercontent.com"
  EconomyHistoryPathPrefix* = "/zahduk/guia-do-exilado-status/economy/"
  EconomyHistoryMaxBytes* = 8 * 1024 * 1024
  EconomyHistoryKeepMs* = 10'i64 * 60 * 1000
  EconomyHistoryMaxCached* = 8
  EconomyHistoryMaxSlug* = 80
  ValidVerdicts = ["strong", "watch", "steady", "falling", "risky"]

type
  EconomyCacheEntry = object
    slug: string
    atMs: int64
    value: JsonNode

var
  gEconomyHistoryCache: seq[EconomyCacheEntry] = @[]
  gEconomyHistoryHttpOverride*: proc(host, path: string): HttpResponse = nil

proc nowEpochMs(): int64 =
  int64(epochTime() * 1000.0)

proc clearEconomyHistoryCache*() =
  gEconomyHistoryCache.setLen(0)

proc leagueSlug*(league: string): string =
  let low = league.toLowerAscii()
  var buf = newStringOfCap(low.len)
  var lastDash = true
  for ch in low:
    if ch in {'a'..'z', '0'..'9'}:
      buf.add(ch)
      lastDash = false
    elif not lastDash:
      buf.add('-')
      lastDash = true
  while buf.len > 0 and buf[^1] == '-':
    buf.setLen(buf.len - 1)
  buf

proc cachedEconomyHistory*(league: string): JsonNode =
  let slug = leagueSlug(league)
  if slug.len == 0: return newJNull()
  for e in gEconomyHistoryCache:
    if e.slug == slug and e.value != nil and e.value.kind == JObject:
      return e.value
  newJNull()

proc clipStr(n: JsonNode, maxLen = 200): string =
  if n != nil and n.kind == JString:
    let s = n.getStr("")
    if s.len <= maxLen: s else: s[0 ..< maxLen]
  else:
    ""

proc finiteNumOrNull(n: JsonNode): JsonNode =
  if n != nil and n.kind in {JInt, JFloat}:
    let v = n.getFloat(0.0)
    if v == v and v > -1e300 and v < 1e300:
      return n
  newJNull()

proc finiteFloatOr(n: JsonNode, fallback = 0.0): float =
  if n != nil and n.kind in {JInt, JFloat}:
    let v = n.getFloat(fallback)
    if v == v and v > -1e300 and v < 1e300:
      return v
  fallback

proc cleanNumArray(n: JsonNode, maxLen: int, nullToZero = false): JsonNode =
  result = newJArray()
  if n == nil or n.kind != JArray: return
  let lim = min(n.len, maxLen)
  for i in 0 ..< lim:
    let x = finiteNumOrNull(n[i])
    if x.kind == JNull and nullToZero:
      result.add(%0.0)
    else:
      result.add(x)

proc allowedImgUrl(raw: string): string =
  if raw.startsWith("https://web.poecdn.com/") or raw.startsWith("https://assets.poe.ninja/"):
    if raw.len <= 400: raw else: raw[0 ..< 400]
  else:
    ""

proc cleanEconomyHistory*(raw: JsonNode, league: string): JsonNode =
  if raw == nil or raw.kind != JObject: return newJNull()
  if raw{"v"}.getInt(0) != 1: return newJNull()
  let rawItems = raw{"items"}
  if rawItems == nil or rawItems.kind != JArray: return newJNull()

  var items = newJArray()
  for i in 0 ..< min(rawItems.len, 3000):
    let it = rawItems[i]
    let isObj = it != nil and it.kind == JObject
    let vRaw = if isObj: clipStr(it{"verdict"}, 20) else: ""
    let verdict = if vRaw in ValidVerdicts: vRaw else: "steady"
    let img = if isObj: allowedImgUrl(clipStr(it{"img"}, 400)) else: ""
    items.add(%*{
      "id": (if isObj: clipStr(it{"id"}) else: ""),
      "n": (if isObj: clipStr(it{"n"}, 120) else: ""),
      "c": (if isObj: clipStr(it{"c"}, 40) else: ""),
      "img": img,
      "p": (if isObj: finiteFloatOr(it{"p"}, 0.0) else: 0.0),
      "c24": (if isObj: finiteNumOrNull(it{"c24"}) else: newJNull()),
      "c7": (if isObj: finiteNumOrNull(it{"c7"}) else: newJNull()),
      "c30": (if isObj: finiteNumOrNull(it{"c30"}) else: newJNull()),
      "vh": (if isObj: finiteFloatOr(it{"vh"}, 0.0) else: 0.0),
      "vx": (if isObj: finiteFloatOr(it{"vx"}, 0.0) else: 0.0),
      "s": (if isObj: cleanNumArray(it{"s"}, 60, false) else: newJArray()),
      "sv": (if isObj: cleanNumArray(it{"sv"}, 60, true) else: newJArray()),
      "score": (if isObj: finiteFloatOr(it{"score"}, 0.0) else: 0.0),
      "verdict": verdict,
      "conf": (if isObj: finiteFloatOr(it{"conf"}, 1.0) else: 1.0),
      "up": (if isObj: finiteFloatOr(it{"up"}, 0.0) else: 0.0),
      "refs": (if isObj: finiteFloatOr(it{"refs"}, 0.0) else: 0.0),
    })

  var pairs = newJArray()
  let rawPairs = raw{"pairs"}
  if rawPairs != nil and rawPairs.kind == JArray:
    for i in 0 ..< min(rawPairs.len, 200):
      let p = rawPairs[i]
      let isObj = p != nil and p.kind == JObject
      pairs.add(%*{
        "item": (if isObj: clipStr(p{"item"}) else: ""),
        "cur": (if isObj: clipStr(p{"cur"}) else: ""),
        "buy": (if isObj: finiteFloatOr(p{"buy"}, 0.0) else: 0.0),
        "sell": (if isObj: finiteFloatOr(p{"sell"}, 0.0) else: 0.0),
        "m": (if isObj: finiteFloatOr(p{"m"}, 0.0) else: 0.0),
        "vh": (if isObj: finiteFloatOr(p{"vh"}, 0.0) else: 0.0),
        "vx": (if isObj: finiteFloatOr(p{"vx"}, 0.0) else: 0.0),
        "hits": (if isObj: finiteFloatOr(p{"hits"}, 0.0) else: 0.0),
        "seen": (if isObj: finiteFloatOr(p{"seen"}, 0.0) else: 0.0),
        "conf": (if isObj: finiteFloatOr(p{"conf"}, 1.0) else: 1.0),
      })

  var loops = newJArray()
  let rawLoops = raw{"loops"}
  if rawLoops != nil and rawLoops.kind == JArray:
    for i in 0 ..< min(rawLoops.len, 50):
      let l = rawLoops[i]
      let isObj = l != nil and l.kind == JObject
      var steps = newJArray()
      if isObj and l{"steps"} != nil and l{"steps"}.kind == JArray:
        for j in 0 ..< min(l["steps"].len, 6):
          steps.add(%clipStr(l["steps"][j]))
      loops.add(%*{
        "steps": steps,
        "amounts": (if isObj: cleanNumArray(l{"amounts"}, 6, true) else: newJArray()),
        "gain": (if isObj: finiteFloatOr(l{"gain"}, 0.0) else: 0.0),
        "conf": (if isObj: finiteFloatOr(l{"conf"}, 1.0) else: 1.0),
      })

  let outLeague = block:
    let lStr = clipStr(raw{"league"})
    if lStr.len > 0: lStr else: league
  %*{
    "v": 1,
    "league": outLeague,
    "hour": finiteFloatOr(raw{"hour"}, 0.0),
    "updated": clipStr(raw{"updated"}, 40),
    "div": finiteNumOrNull(raw{"div"}),
    "chaos": finiteNumOrNull(raw{"chaos"}),
    "items": items,
    "pairs": pairs,
    "loops": loops,
  }

proc rememberCache(slug: string, val: JsonNode, nowMs: int64) =
  for i in countdown(gEconomyHistoryCache.high, 0):
    if gEconomyHistoryCache[i].slug == slug:
      gEconomyHistoryCache.delete(i)
  gEconomyHistoryCache.add(EconomyCacheEntry(slug: slug, atMs: nowMs, value: val))
  while gEconomyHistoryCache.len > EconomyHistoryMaxCached:
    gEconomyHistoryCache.delete(0)

proc fetchEconomyHistory*(league: string, force = false): tuple[ok: bool, data: JsonNode, error: string] =
  let slug = leagueSlug(league)
  if slug.len == 0 or slug.len > EconomyHistoryMaxSlug:
    return (true, newJNull(), "")
  let nowMs = nowEpochMs()
  if not force:
    for entry in gEconomyHistoryCache:
      if entry.slug == slug and (nowMs - entry.atMs) < EconomyHistoryKeepMs:
        return (true, entry.value, "")
  let reqPath = EconomyHistoryPathPrefix & slug & ".json"
  let resp = if gEconomyHistoryHttpOverride != nil:
    gEconomyHistoryHttpOverride(EconomyHistoryHost, reqPath)
  else:
    httpRequest("GET", EconomyHistoryHost, reqPath, "Cache-Control: no-cache\r\n", "", 20000'i32)
  if resp.statusCode == 404:
    rememberCache(slug, newJNull(), nowMs)
    return (true, newJNull(), "")
  if resp.statusCode != 200:
    return (false, newJNull(), "HTTP " & $resp.statusCode)
  if resp.body.len > EconomyHistoryMaxBytes:
    return (false, newJNull(), "file too large")
  try:
    let parsed = parseJson(resp.body)
    let cleaned = cleanEconomyHistory(parsed, league)
    rememberCache(slug, cleaned, nowMs)
    return (true, cleaned, "")
  except CatchableError as e:
    return (false, newJNull(), e.msg)
