## Trade API and poe.ninja WinHTTP client with GGG RateGate compliance.

import std/[json, strutils, times, tables, math, os]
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
    usedFallbackOnline*: bool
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
  tradeHttpOverride*: proc(meth, host, path, headers, body: string, timeoutMs: int32): HttpResponse = nil

proc tradeHttpCall(meth, host, path, headers, body: string, timeoutMs: int32): HttpResponse =
  if tradeHttpOverride != nil:
    return tradeHttpOverride(meth, host, path, headers, body, timeoutMs)
  httpRequest(meth, host, path, headers, body, timeoutMs)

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

proc needsIlvlMinFilter*(item: ParsedItem): bool =
  ## Bases brancas (Normal) e Wombgifts dependem do itemLevel para precificação correta no Trade2.
  if item.itemLevel <= 0: return false
  let nm = item.name.toLowerAscii()
  let bs = item.baseType.toLowerAscii()
  let cl = item.itemClass.toLowerAscii()
  if "wombgift" in nm or "wombgift" in bs or "wombgift" in cl:
    return true
  if item.rarity != irNormal or item.waystoneTier > 0:
    return false
  for skip in ["currency", "moeda", "gem", "gema", "quest", "map", "waystone",
               "omen", "rune", "runa", "soul core", "splinter", "fragment",
               "tablet", "expedition", "expedição", "divination", "carta"]:
    if skip in cl:
      return false
  true

proc buildTradeQuery*(item: ParsedItem, enName = "", enBaseType = "", statusOption = "securable"): JsonNode =
  let qName = if enName.len > 0: enName else: item.name
  let qBase = if enBaseType.len > 0: enBaseType else: item.baseType
  var queryObj = %*{
    "status": {"option": statusOption},
    "stats": [{"type": "and", "filters": []}],
  }
  if item.rarity == irUnique and qName.len > 0:
    queryObj["name"] = %qName
    if qBase.len > 0 and qBase != qName:
      queryObj["type"] = %qBase
  elif qBase.len > 0 and item.rarity in [irNormal, irMagic, irRare, irCurrency]:
    queryObj["type"] = %qBase
  elif qName.len > 0:
    queryObj["term"] = %qName

  if item.waystoneTier > 0:
    if not queryObj.hasKey("filters"):
      queryObj["filters"] = newJObject()
    queryObj["filters"]["map_filters"] = %*{
      "filters": {
        "map_tier": {"min": item.waystoneTier}
      }
    }
  if needsIlvlMinFilter(item):
    if not queryObj.hasKey("filters"):
      queryObj["filters"] = newJObject()
    queryObj["filters"]["misc_filters"] = %*{
      "filters": {
        "ilvl": {"min": item.itemLevel}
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
                     enName = "", enBaseType = "",
                     rates: Table[string, float] = initTable[string, float]()): PriceCheckResult =
  ## `rates` = EconomyState.priceByName (exalted values from poe.ninja);
  ## empty falls back to the offline baseline in price_estimate.
  if not item.valid:
    result.error = "Nenhum item válido encontrado na área de transferência."
    return

  let qName = if enName.len > 0: enName else: item.name
  let qBase = if enBaseType.len > 0: enBaseType else: item.baseType
  let cacheKey = $item.rarity & "|" & qName & "|" & qBase & "|" & $item.waystoneTier & "|" & $item.itemLevel & "|" & league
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
  let path = TradeApiPrefix & "/search/poe2/" & encodeUrlComponent(league)
  var hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
  if tradeCookie.len > 0:
    hdrs &= "Cookie: " & tradeCookie & "\r\n"

  let payload = $buildTradeQuery(item, qName, qBase, "securable")
  tradeGate.recordHit(nowMs)
  var resp = tradeHttpCall("POST", host, path, hdrs, payload, 10000'i32)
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
    var j = parseJson(resp.body)
    var searchId = if j.hasKey("id"): j["id"].getStr("") else: ""
    var total = if j.hasKey("total"): j["total"].getInt(0) else: 0
    var ids: seq[string]
    if j.hasKey("result") and j["result"].kind == JArray:
      for el in j["result"]:
        ids.add(el.getStr(""))
        if ids.len >= 30: break

    # Fallback automático: sem anúncios Instant Buyout (securable) -> consulta venda presencial (online).
    if ids.len == 0 and tradeGate.waitMs() <= MaxWaitMs:
      let fbPayload = $buildTradeQuery(item, qName, qBase, "online")
      tradeGate.recordHit()
      let fbResp = tradeHttpCall("POST", host, path, hdrs, fbPayload, 10000'i32)
      tradeGate.syncFromHeaders(fbResp.headersRaw)
      if fbResp.error.len == 0 and fbResp.statusCode == 200:
        let fbJ = parseJson(fbResp.body)
        let fbTotal = if fbJ.hasKey("total"): fbJ["total"].getInt(0) else: 0
        var fbIds: seq[string]
        if fbJ.hasKey("result") and fbJ["result"].kind == JArray:
          for el in fbJ["result"]:
            fbIds.add(el.getStr(""))
            if fbIds.len >= 30: break
        if fbIds.len > 0:
          j = fbJ
          searchId = if fbJ.hasKey("id"): fbJ["id"].getStr("") else: ""
          total = fbTotal
          ids = fbIds
          result.usedFallbackOnline = true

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
      result.summary = $total & " anúncios (fetch aguardando rate-limit)" &
        (if result.usedFallbackOnline: " (venda presencial)" else: "")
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
      let fResp = tradeHttpCall("GET", host, fetchPath, fHdrs, "", 10000'i32)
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
      result.summary = estimateSummary(result.estimate, total) &
        (if result.usedFallbackOnline: " (venda presencial)" else: "")
      priceCache[cacheKey] = (nowMs, result)
    elif fetchFailed != 0:
      result.error = "Fetch HTTP " & $fetchFailed
    else:
      result.ok = true
      result.summary = $total & " anúncios encontrados" &
        (if result.usedFallbackOnline: " (venda presencial)" else: "")
      priceCache[cacheKey] = (nowMs, result)
  except CatchableError as e:
    result.error = "Falha ao ler JSON do trade: " & e.msg

type
  TradeStatEntry* = object
    id*: string
    text*: string
    norm*: string
    cat*: string

  MatchedMod* = object
    text*: string
    statId*: string
    value*: float
    hasNumber*: bool
    isImplicit*: bool
    enabled*: bool

const
  StatsCacheTtlSec = 24 * 60 * 60'i64

proc normalizeModKey*(s: string): string =
  ## Normaliza texto de mod (PT-BR ou EN) removendo acentos, substituindo números por `#`.
  var stripped = newStringOfCap(s.len)
  var i = 0
  while i < s.len:
    let b = uint8(s[i])
    if b == 0xC3'u8 and i + 1 < s.len:
      let b2 = uint8(s[i + 1])
      case b2
      of 0xA0..0xA5, 0x80..0x85: stripped.add('a')
      of 0xA7, 0x87: stripped.add('c')
      of 0xA8..0xAB, 0x88..0x8B: stripped.add('e')
      of 0xAC..0xAF, 0x8C..0x8F: stripped.add('i')
      of 0xB1, 0x91: stripped.add('n')
      of 0xB2..0xB6, 0x92..0x96: stripped.add('o')
      of 0xB9..0xBC, 0x99..0x9C: stripped.add('u')
      else: stripped.add(s[i]); stripped.add(s[i + 1])
      i += 2
      continue
    stripped.add(s[i])
    inc i

  var cleaned = stripped.toLowerAscii()
    .replace("(implicit)", "")
    .replace("(implícito)", "")
    .replace("(implicito)", "")
    .replace("(augmented)", "")
    .replace("(aumentado)", "")
    .replace("(rune)", "")
    .replace("(enchant)", "")
    .replace("(crafted)", "")
    .replace("–", "-")
    .strip()

  result = newStringOfCap(cleaned.len)
  i = 0
  var lastSpace = true
  while i < cleaned.len:
    let c = cleaned[i]
    if c.isDigit or (c == '-' and i + 1 < cleaned.len and cleaned[i + 1].isDigit):
      if c == '-': inc i
      while i < cleaned.len and (cleaned[i].isDigit or cleaned[i] == '.'):
        inc i
      if i < cleaned.len and cleaned[i] == '-' and i + 1 < cleaned.len and cleaned[i + 1].isDigit:
        inc i
        while i < cleaned.len and (cleaned[i].isDigit or cleaned[i] == '.'):
          inc i
      result.add('#')
      lastSpace = false
      continue
    elif c == '(' or c == ')' or c == '+' or c == ',':
      inc i
      continue
    elif c in {' ', '\t', '\r', '\n'}:
      if not lastSpace:
        result.add(' ')
        lastSpace = true
      inc i
      continue
    else:
      result.add(c)
      lastSpace = false
      inc i
  result = result.strip()

proc extractFirstModNumber*(s: string): tuple[found: bool, val: float] =
  var clean = s.replace("–", "-").replace("(implicit)", "").replace("(implícito)", "")
  var i = 0
  while i < clean.len:
    if clean[i].isDigit:
      var j = i
      while j < clean.len and (clean[j].isDigit or clean[j] == '.'):
        inc j
      try:
        let v1 = parseFloat(clean[i ..< j])
        if j < clean.len and clean[j] == '-' and j + 1 < clean.len and clean[j + 1].isDigit:
          var k = j + 1
          while k < clean.len and (clean[k].isDigit or clean[k] == '.'):
            inc k
          let v2 = parseFloat(clean[j + 1 ..< k])
          return (true, (v1 + v2) * 0.5)
        return (true, v1)
      except CatchableError:
        discard
      i = j
    else:
      inc i
  (false, 0.0)

proc trade2CategoryForItemClass*(itemClass: string): string =
  ## Mapeia `Item Class` / `Classe do Item` (EN e PT-BR) para a categoria oficial do Trade2.
  let k = normalizeModKey(itemClass)
  case k
  of "daggers", "dagger", "adagas", "adaga": "weapon.dagger"
  of "claws", "claw", "garras", "garra": "weapon.claw"
  of "one hand swords", "one hand sword", "espadas de uma mao": "weapon.onesword"
  of "one hand axes", "one hand axe", "machados de uma mao": "weapon.oneaxe"
  of "one hand maces", "one hand mace", "macas de uma mao": "weapon.onemace"
  of "spears", "spear", "lancas", "lanca": "weapon.spear"
  of "flails", "flail", "manguais", "mangual": "weapon.flail"
  of "two hand swords", "two hand sword", "espadas de duas maos": "weapon.twosword"
  of "two hand axes", "two hand axe", "machados de duas maos": "weapon.twoaxe"
  of "two hand maces", "two hand mace", "macas de duas maos": "weapon.twomace"
  of "quarterstaves", "quarterstaff", "cajados de combate", "bastoes de guerra": "weapon.warstaff"
  of "talismans", "talisman", "talismas", "talisma": "weapon.talisman"
  of "bows", "bow", "arcos", "arco": "weapon.bow"
  of "crossbows", "crossbow", "bestas", "besta": "weapon.crossbow"
  of "wands", "wand", "varinhas", "varinha": "weapon.wand"
  of "sceptres", "sceptre", "cetros", "cetro": "weapon.sceptre"
  of "staves", "staff", "cajados", "cajado": "weapon.staff"
  of "traps", "trap", "trap tool", "armadilhas", "armadilha": "weapon.trap"
  of "fishing rods", "varas de pesca": "weapon.rod"
  of "helmets", "helmet", "elmos", "elmo", "capacetes", "capacete": "armour.helmet"
  of "body armours", "body armour", "armaduras", "armadura", "peitorais", "peitoral": "armour.chest"
  of "gloves", "luvas": "armour.gloves"
  of "boots", "socketless boots", "botas": "armour.boots"
  of "quivers", "quiver", "aljavas", "aljava": "armour.quiver"
  of "shields", "shield", "escudos", "escudo": "armour.shield"
  of "bucklers", "buckler", "broqueis", "broquel": "armour.buckler"
  of "foci", "focus", "focos", "foco": "armour.focus"
  of "amulets", "amulet", "amuletos", "amuleto": "accessory.amulet"
  of "rings", "ring", "aneis", "anel": "accessory.ring"
  of "belts", "belt", "cintos", "cinto": "accessory.belt"
  of "jewels", "jewel", "joias", "joia": "jewel"
  of "life flasks", "mana flasks", "flasks", "flask", "frascos", "frasco": "flask"
  of "charms", "charm", "patuas", "patua", "amuletos de cinto": "charm"
  of "tablets", "tablet", "tabuas", "tabua": "tablet"
  of "waystones", "pedras-guia", "pedra-guia": "map.waystone"
  else: ""

proc parseStatsJsonIntoTable(rawJson: string): Table[string, string] =
  result = initTable[string, string]()
  try:
    let j = parseJson(rawJson)
    let groups = j{"result"}
    if groups == nil or groups.kind != JArray: return
    for grp in groups:
      let entries = grp{"entries"}
      if entries == nil or entries.kind != JArray: continue
      for e in entries:
        let id = e{"id"}.getStr("")
        let txt = e{"text"}.getStr("")
        if id.len == 0 or txt.len == 0: continue
        let key = normalizeModKey(txt)
        if key.len > 0 and not result.hasKey(key):
          result[key] = id
  except CatchableError:
    discard

proc fetchTradeStatsHost(host, path, cacheFile: string, forceRefresh = false): Table[string, string] =
  result = initTable[string, string]()
  let nowSec = int64(epochTime())
  if not forceRefresh and fileExists(cacheFile):
    try:
      let info = getFileInfo(cacheFile)
      if (nowSec - info.lastWriteTime.toUnix()) < StatsCacheTtlSec:
        let j = parseJson(readFile(cacheFile))
        if j.kind == JObject:
          for k, v in j:
            result[k] = v.getStr("")
          if result.len > 0:
            return
    except CatchableError:
      discard

  let resp = tradeHttpCall("GET", host, path, "Accept: application/json\r\n", "", 10000)
  if resp.error.len == 0 and resp.statusCode == 200 and resp.body.len > 10:
    result = parseStatsJsonIntoTable(resp.body)
    if result.len > 0:
      try:
        createDir(cacheFile.parentDir())
        var obj = newJObject()
        for k, v in result:
          obj[k] = %v
        writeFile(cacheFile, $obj)
      except CatchableError:
        discard

proc fetchTradeStatsPt*(cacheDir: string, forceRefresh = false): Table[string, string] =
  ## Carrega tabela oficial de stats em português (`br.pathofexile.com/api/trade2/data/stats`, cache 24h).
  fetchTradeStatsHost("br.pathofexile.com", "/api/trade2/data/stats", cacheDir / "trade_stats_pt.json", forceRefresh)

proc fetchTradeStatsEn*(cacheDir: string, forceRefresh = false): Table[string, string] =
  ## Carrega tabela oficial de stats em inglês (`pathofexile2.com/api/trade/data/stats`, cache 24h).
  fetchTradeStatsHost(TradeSiteHost, TradeApiPrefix & "/data/stats", cacheDir / "trade_stats_en.json", forceRefresh)

proc parseItemModsForCustomSearch*(item: ParsedItem, statsPt, statsEn: Table[string, string]): seq[MatchedMod] =
  ## Extrai mods implícitos e explícitos do item e resolve o `statId` oficial em PT-BR ou EN.
  proc resolveLine(line: string, isImp: bool): MatchedMod =
    let clean = line.strip()
    let norm = normalizeModKey(clean)
    var sid = ""
    if item.lang == "pt":
      sid = statsPt.getOrDefault(norm, "")
      if sid.len == 0: sid = statsEn.getOrDefault(norm, "")
    else:
      sid = statsEn.getOrDefault(norm, "")
      if sid.len == 0: sid = statsPt.getOrDefault(norm, "")
    # Tenta preferência por prefixo implicit/explicit quando houver match
    if sid.len == 0 and isImp:
      sid = statsPt.getOrDefault(norm, statsEn.getOrDefault(norm, ""))
    let (hasN, v) = extractFirstModNumber(clean)
    MatchedMod(
      text: clean,
      statId: sid,
      value: v,
      hasNumber: hasN,
      isImplicit: isImp,
      enabled: sid.len > 0
    )

  for ln in item.implicits:
    if ln.strip().len > 0:
      result.add(resolveLine(ln, true))
  for ln in item.explicits:
    if ln.strip().len > 0:
      result.add(resolveLine(ln, false))
  # Pseudo / Weapon DPS synthetic filters (Exiled-Exchange-2 / Sidekick style, opt-in)
  let qs = summarizeItemQuickStats(item)
  if qs.totalDps >= 20.0 and item.rarity in [irMagic, irRare]:
    result.add(MatchedMod(
      text: "Total Weapon DPS: " & $int(round(qs.totalDps)),
      statId: "__equip_dps",
      value: round(qs.totalDps),
      hasNumber: true,
      isImplicit: false,
      enabled: false
    ))
  if qs.totalEleRes >= 30:
    result.add(MatchedMod(
      text: "Pseudo Total Elemental Resistance: +" & $qs.totalEleRes & "%",
      statId: "pseudo.pseudo_total_elemental_resistance",
      value: float(qs.totalEleRes),
      hasNumber: true,
      isImplicit: false,
      enabled: false
    ))

proc buildCustomTradeQuery*(item: ParsedItem, mods: seq[MatchedMod], pct: int, enName = "", enBaseType = "", statusOption = "securable"): JsonNode =
  ## Monta query oficial do Trade2 usando apenas mods selecionados com slider `pct` (ex.: 80%).
  let qName = if enName.len > 0: enName else: item.name
  let qBase = if enBaseType.len > 0: enBaseType else: item.baseType
  let clampedPct = clamp(pct, 0, 100)
  var statFilters = newJArray()
  var equipFilters = newJObject()
  for m in mods:
    if not m.enabled or m.statId.len == 0: continue
    if m.statId in ["__equip_dps", "__equip_pdps", "__equip_edps"]:
      if m.hasNumber and m.value > 0.0 and clampedPct > 0:
        let minVal = int(floor(m.value * float(clampedPct) / 100.0))
        if minVal > 0:
          let key = case m.statId
            of "__equip_pdps": "pdps"
            of "__equip_edps": "edps"
            else: "dps"
          equipFilters[key] = %*{"min": minVal}
      continue
    var f = %*{"id": m.statId}
    if m.hasNumber and m.value > 0.0 and clampedPct > 0:
      let minVal = floor(m.value * float(clampedPct) / 100.0)
      if minVal > 0.0:
        f["value"] = %*{"min": int(minVal)}
    statFilters.add(f)

  var queryObj = %*{
    "status": {"option": statusOption},
    "stats": [{"type": "and", "filters": statFilters}]
  }
  if item.rarity == irUnique and qName.len > 0:
    queryObj["name"] = %qName
    if qBase.len > 0 and qBase != qName:
      queryObj["type"] = %qBase
  elif item.rarity in [irNormal, irMagic, irRare]:
    let catOpt = trade2CategoryForItemClass(item.itemClass)
    if catOpt.len > 0:
      queryObj["filters"] = %*{
        "type_filters": {
          "filters": {
            "category": {"option": catOpt}
          }
        }
      }
    elif qBase.len > 0:
      queryObj["type"] = %qBase
  elif qBase.len > 0:
    queryObj["type"] = %qBase

  if equipFilters.len > 0:
    if not queryObj.hasKey("filters"):
      queryObj["filters"] = newJObject()
    queryObj["filters"]["equipment_filters"] = %*{"filters": equipFilters}
  if item.waystoneTier > 0:
    if not queryObj.hasKey("filters"):
      queryObj["filters"] = newJObject()
    queryObj["filters"]["map_filters"] = %*{"filters": {"map_tier": {"min": item.waystoneTier}}}
  if needsIlvlMinFilter(item):
    if not queryObj.hasKey("filters"):
      queryObj["filters"] = newJObject()
    queryObj["filters"]["misc_filters"] = %*{"filters": {"ilvl": {"min": item.itemLevel}}}

  %*{"query": queryObj, "sort": {"price": "asc"}}

proc modAutoWeight*(m: MatchedMod, itemClass = ""): float =
  ## Pesos automáticos estilo Exiled-Exchange-2 / Sidekick para busca Weighted Sum no Trade2.
  let t = (m.text & " " & m.statId).toLowerAscii()
  if ("level of all minion" in t) or ("level of all spell" in t) or ("level of all melee" in t) or
     ("level of all projectile" in t) or ("level of all skill" in t) or ("level of all " in t):
    return 35.0
  if "spirit" in t: return 2.0
  if "movement speed" in t: return 2.5
  if "chaos resistance" in t: return 2.0
  if "elemental resistance" in t or "fire resistance" in t or "cold resistance" in t or "lightning resistance" in t:
    return 1.2
  if "maximum life" in t: return 1.0
  if "maximum energy shield" in t: return 0.8
  if "attack speed" in t or "cast speed" in t: return 3.0
  if "critical" in t: return 2.0
  if "minions deal" in t or "minion damage" in t: return 1.5
  if "to strength" in t or "to dexterity" in t or "to intelligence" in t or "all attributes" in t:
    return 0.8
  let _ = itemClass
  1.0

proc buildWeightedSumTradeQuery*(item: ParsedItem, mods: seq[MatchedMod], pct: int, enName = "", enBaseType = "", statusOption = "securable"): JsonNode =
  ## Monta query oficial do Trade2 usando `stats: [{type: "weight", value: {min}, filters: [{id, value: {weight}}]}]`.
  let qName = if enName.len > 0: enName else: item.name
  let qBase = if enBaseType.len > 0: enBaseType else: item.baseType
  let clampedPct = clamp(pct, 0, 100)
  var anyEnabled = false
  for m in mods:
    if m.enabled and m.statId.len > 0 and not m.statId.startsWith("__equip_"):
      anyEnabled = true
      break
  var weightFilters = newJArray()
  var equipFilters = newJObject()
  var totalWeighted = 0.0
  for m in mods:
    if m.statId.len == 0: continue
    if m.statId in ["__equip_dps", "__equip_pdps", "__equip_edps"]:
      if m.enabled and m.hasNumber and m.value > 0.0 and clampedPct > 0:
        let minVal = int(floor(m.value * float(clampedPct) / 100.0))
        if minVal > 0:
          let key = case m.statId
            of "__equip_pdps": "pdps"
            of "__equip_edps": "edps"
            else: "dps"
          equipFilters[key] = %*{"min": minVal}
      continue
    let take = if anyEnabled: m.enabled else: (m.hasNumber and m.value > 0.0)
    if not take: continue
    let w = modAutoWeight(m, item.itemClass)
    weightFilters.add(%*{"id": m.statId, "value": {"weight": w}})
    if m.hasNumber and m.value > 0.0:
      totalWeighted += m.value * w

  var statsArr = newJArray()
  if weightFilters.len > 0:
    var wGroup = %*{"type": "weight", "filters": weightFilters}
    if totalWeighted > 0.0 and clampedPct > 0:
      let minScore = int(floor(totalWeighted * float(clampedPct) / 100.0))
      if minScore > 0:
        wGroup["value"] = %*{"min": minScore}
    statsArr.add(wGroup)
  else:
    statsArr.add(%*{"type": "and", "filters": newJArray()})

  var queryObj = %*{
    "status": {"option": statusOption},
    "stats": statsArr
  }
  if item.rarity == irUnique and qName.len > 0:
    queryObj["name"] = %qName
    if qBase.len > 0 and qBase != qName:
      queryObj["type"] = %qBase
  elif item.rarity in [irNormal, irMagic, irRare]:
    let catOpt = trade2CategoryForItemClass(item.itemClass)
    if catOpt.len > 0:
      queryObj["filters"] = %*{
        "type_filters": {
          "filters": {
            "category": {"option": catOpt}
          }
        }
      }
    elif qBase.len > 0:
      queryObj["type"] = %qBase
  elif qBase.len > 0:
    queryObj["type"] = %qBase

  if equipFilters.len > 0:
    if not queryObj.hasKey("filters"):
      queryObj["filters"] = newJObject()
    queryObj["filters"]["equipment_filters"] = %*{"filters": equipFilters}
  if item.waystoneTier > 0:
    if not queryObj.hasKey("filters"):
      queryObj["filters"] = newJObject()
    queryObj["filters"]["map_filters"] = %*{"filters": {"map_tier": {"min": item.waystoneTier}}}
  if needsIlvlMinFilter(item):
    if not queryObj.hasKey("filters"):
      queryObj["filters"] = newJObject()
    queryObj["filters"]["misc_filters"] = %*{"filters": {"ilvl": {"min": item.itemLevel}}}

  %*{"query": queryObj, "sort": {"statgroup.0": "desc"}}

proc searchCustomTrade*(
  item: ParsedItem,
  mods: seq[MatchedMod],
  pct: int,
  league, tradeCookie: string,
  enName = "",
  enBaseType = "",
  rates: Table[string, float] = initTable[string, float](),
  weighted = false
): tuple[ok: bool, searchUrl, summary, error: string, total: int, usedFallbackOnline: bool, estimate: PriceEstimate, listings: seq[PriceListing]] =
  if not item.valid:
    result.error = "Item inválido."
    return
  let w = tradeGate.waitMs()
  if w > MaxWaitMs:
    result.error = "Limite do trade ativo — aguarde " & $((w + 999) div 1000) & "s."
    return

  let payload = if weighted:
                  $buildWeightedSumTradeQuery(item, mods, pct, enName, enBaseType, "securable")
                else:
                  $buildCustomTradeQuery(item, mods, pct, enName, enBaseType, "securable")
  let path = TradeApiPrefix & "/search/poe2/" & encodeUrlComponent(league)
  var hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
  if tradeCookie.len > 0:
    hdrs &= "Cookie: " & tradeCookie & "\r\n"

  tradeGate.recordHit()
  let resp = tradeHttpCall("POST", TradeSiteHost, path, hdrs, payload, 10000'i32)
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
    var j = parseJson(resp.body)
    var searchId = j{"id"}.getStr("")
    result.total = j{"total"}.getInt(0)
    var ids: seq[string]
    if j.hasKey("result") and j["result"].kind == JArray:
      for el in j["result"]:
        ids.add(el.getStr(""))
        if ids.len >= 10: break

    # Fallback automático: sem anúncios securable -> consulta online (venda presencial).
    if ids.len == 0 and tradeGate.waitMs() <= MaxWaitMs:
      let fbPayload = if weighted:
                        $buildWeightedSumTradeQuery(item, mods, pct, enName, enBaseType, "online")
                      else:
                        $buildCustomTradeQuery(item, mods, pct, enName, enBaseType, "online")
      tradeGate.recordHit()
      let fbResp = tradeHttpCall("POST", TradeSiteHost, path, hdrs, fbPayload, 10000'i32)
      tradeGate.syncFromHeaders(fbResp.headersRaw)
      if fbResp.error.len == 0 and fbResp.statusCode == 200:
        let fbJ = parseJson(fbResp.body)
        var fbIds: seq[string]
        if fbJ.hasKey("result") and fbJ["result"].kind == JArray:
          for el in fbJ["result"]:
            fbIds.add(el.getStr(""))
            if fbIds.len >= 10: break
        if fbIds.len > 0:
          j = fbJ
          searchId = fbJ{"id"}.getStr("")
          result.total = fbJ{"total"}.getInt(0)
          ids = fbIds
          result.usedFallbackOnline = true

    result.searchUrl = if searchId.len > 0:
      TradeSiteOrigin & "/trade/search/poe2/" & encodeUrlComponent(league) & "/" & searchId
    else:
      TradeSiteOrigin & "/trade/search/poe2/" & encodeUrlComponent(league)
    if ids.len == 0:
      result.ok = true
      result.summary = "0 anúncios encontrados"
      return
    let w2 = tradeGate.waitMs()
    if w2 > MaxWaitMs:
      result.ok = true
      result.summary = $result.total & " anúncios (fetch aguardando rate-limit)" &
        (if weighted: " [Weighted]" else: "") &
        (if result.usedFallbackOnline: " (venda presencial)" else: "")
      return
    tradeGate.recordHit()
    let fetchPath = TradeApiPrefix & "/fetch/" & ids.join(",") & "?query=" & searchId & "&realm=poe2"
    var fHdrs = "Accept: application/json\r\n" & TradeEnHeaders
    if tradeCookie.len > 0:
      fHdrs &= "Cookie: " & tradeCookie & "\r\n"
    let fResp = tradeHttpCall("GET", TradeSiteHost, fetchPath, fHdrs, "", 10000'i32)
    tradeGate.syncFromHeaders(fResp.headersRaw)
    if fResp.statusCode == 200:
      let fj = parseJson(fResp.body)
      if fj.hasKey("result") and fj["result"].kind == JArray:
        for row in fj["result"]:
          let listing = row{"listing"}
          let price = listing{"price"}
          let amt = price{"amount"}.getFloat(0.0)
          let cur = price{"currency"}.getStr("")
          let acc = listing{"account"}{"name"}.getStr("")
          let wh = listing{"whisper"}.getStr("")
          if cur.len > 0:
            result.listings.add(PriceListing(amount: amt, currency: cur, account: acc, whisper: wh))
    result.ok = true
    if result.listings.len > 0:
      var raw: seq[ListingPrice]
      for ls in result.listings:
        raw.add(ListingPrice(amount: ls.amount, currency: ls.currency))
      result.estimate = estimatePrice(raw, rates)
      result.summary = estimateSummary(result.estimate, result.total) &
        (if result.usedFallbackOnline: " (venda presencial)" else: "")
    else:
      result.summary = $result.total & " anúncios encontrados" &
        (if result.usedFallbackOnline: " (venda presencial)" else: "")
  except CatchableError as e:
    result.error = "Erro JSON na busca detalhada: " & e.msg
