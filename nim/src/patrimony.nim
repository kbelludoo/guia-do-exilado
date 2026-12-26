## Stash Tracker (Patrimony) nativo em Nim — porta 1:1 de
## main/src/patrimony/{patrimony,patrimony-store,patrimony-ipc}.cjs.
## Zero dependências externas, zero std/re/nre, escrita atômica de patrimony.json.

import std/[os, strutils, json, tables, times, math, algorithm]
import win32, trade_site, trade_client, pob_trader_pipeline

const
  PatrimonyVersion* = 1
  PatrimonyMaxRequests* = 70
  PatrimonyReserve* = 2
  PatrimonyWaitMs* = 15_000'i64
  PatrimonyPageSize* = 10
  PatrimonySearchIds* = 100
  PatrimonyMaxText* = 80
  PatrimonyMaxTab* = 40
  PatrimonyMaxQty* = 1_000_000
  PatrimonyMaxItems* = 3000
  PatrimonyMaxHistory* = 200
  PatrimonyMaxTabValues* = 15_000
  PatrimonyMaxTabs* = 300
  PatrimonyMaxFileBytes* = 4 * 1024 * 1024
  PatrimonyMaxPriceDiv* = 1_000_000.0
  PatrimonyMaxExPerDiv* = 100_000.0
  PatrimonyCooldownMs* = 30'i64 * 60'i64 * 1000'i64
  PatrimonyIconHost = "https://web.poecdn.com/"

  PatrimonyPricePages* = [
    "Currency", "Fragments", "Abyss", "UncutGems", "LineageSupportGems",
    "Essences", "SoulCores", "Idols", "Runes", "Ritual",
    "Expedition", "Delirium", "Breach", "Verisium",
    "UniqueWeapons", "UniqueArmours", "UniqueAccessories", "UniqueFlasks",
    "UniqueCharms", "UniqueJewels", "UniqueRelics", "UniqueTablets"
  ]

type
  PatrimonySearchDef = object
    id: string
    filtersJson: string
    split: bool

  PatrimonyListing* = object
    name*: string
    base*: string
    unique*: bool
    rarity*: string
    qty*: int
    icon*: string
    tab*: string

  PatrimonyPriceEntry* = object
    divVal*: float
    kind*: string

  PatrimonyPriceIndex* = object
    byName*: Table[string, PatrimonyPriceEntry]
    uniques*: Table[string, PatrimonyPriceEntry]
    uniqueByName*: Table[string, PatrimonyPriceEntry]
    exPerDiv*: float

  PatrimonyProgressProc* = proc(progress: JsonNode)

const
  PatrimonySearches = [
    PatrimonySearchDef(
      id: "currency",
      filtersJson: """{"type_filters":{"filters":{"category":{"option":"currency"}}}}""",
      split: true
    ),
    PatrimonySearchDef(
      id: "fragment",
      filtersJson: """{"type_filters":{"filters":{"category":{"option":"map.fragment"}}}}""",
      split: true
    ),
    PatrimonySearchDef(
      id: "unique",
      filtersJson: """{"type_filters":{"filters":{"rarity":{"option":"unique"}}}}""",
      split: true
    ),
    PatrimonySearchDef(
      id: "all",
      filtersJson: "{}",
      split: true
    ),
  ]

var
  gPatrimonyDataDirOverride*: string = ""
  gPatrimonySearchHook*: proc(league: string, query: JsonNode): tuple[ok: bool, status: int, id: string, total: int, resultIds: seq[string], error: string, retrySec: int] = nil
  gPatrimonyFetchHook*: proc(ids: seq[string], queryId: string): tuple[ok: bool, status: int, results: seq[JsonNode], error: string, retrySec: int] = nil
  gPatrimonyPriceHook*: proc(league, category: string): tuple[ok: bool, data: JsonNode, error: string] = nil

  gPatrimonyLoaded = false
  gPatrimonyLoadedDir = ""
  gPatrimonySaved: JsonNode = nil
  gPatrimonyReading* = false
  gPatrimonyCancelled* = false
  gPatrimonyProgress*: JsonNode = newJNull()

proc patNowMs*(): int64 =
  int64(epochTime() * 1000.0)

proc hasControlChar(s: string): bool =
  for ch in s:
    let o = ord(ch)
    if o < 0x20 or o == 0x7F:
      return true
  false

proc cleanPatText*(v: string, maxLen = PatrimonyMaxText): string =
  let s = v.strip()
  if s.len == 0 or s.len > maxLen or hasControlChar(s):
    return ""
  s

proc cleanPatTextNode(n: JsonNode, maxLen = PatrimonyMaxText): string =
  if n == nil or n.kind != JString: return ""
  cleanPatText(n.getStr(""), maxLen)

proc cleanPatAccount*(v: string): string =
  ## Equivalente a /^[^#\s][^#]{1,40}#\d{4}$/ sem std/re.
  let s = cleanPatText(v, 64)
  if s.len < 7: return ""
  let hashIdx = s.find('#')
  if hashIdx < 2 or hashIdx > 41: return ""
  if s[0] in {' ', '\t', '\r', '\n', '#'}: return ""
  if s.find('#', hashIdx + 1) >= 0: return ""
  let tag = s[hashIdx + 1 .. ^1]
  if tag.len != 4: return ""
  for ch in tag:
    if ch notin {'0'..'9'}: return ""
  s

proc resolvePatrimonyAccount*(cfgNode: JsonNode, fallbackAccount = ""): string =
  ## Prioriza config.json -> price.accountName (ex.: kbelludoo#7249), depois gTradeAuthAccount.
  if cfgNode != nil and cfgNode.kind == JObject:
    let pn = cfgNode{"price"}
    if pn != nil and pn.kind == JObject:
      let acc = cleanPatAccount(pn{"accountName"}.getStr(""))
      if acc.len > 0: return acc
  cleanPatAccount(fallbackAccount)

proc cleanPatIcon*(v: string): string =
  let s = v.strip()
  if not s.startsWith(PatrimonyIconHost) or s.len > 600: return ""
  for ch in s:
    if ch in {' ', '\t', '\r', '\n', '"', '\'', '<', '>', '\\'}:
      return ""
  s

proc cleanPatKind(v: string): string =
  if v.len == 0: return ""
  if v == "unique": return v
  if v.len < 2 or v.len > 31: return ""
  if v[0] notin {'A'..'Z'}: return ""
  for i in 1 ..< v.len:
    if v[i] notin {'A'..'Z', 'a'..'z'}: return ""
  v

proc cleanPatLeague(v: string): string =
  let s = v.strip()
  if s.len == 0 or s.len > 80: return ""
  for ch in s:
    if ch notin {'A'..'Z', 'a'..'z', '0'..'9', '_', ' ', '.', '\'', '(', ')', '-'}:
      return ""
  s

proc isFiniteNonNeg(v: float, maxVal = 1e15): bool =
  v.classify notin {fcNan, fcInf, fcNegInf} and v >= 0.0 and v <= maxVal

proc uncutGemName*(it: JsonNode, name: string): string =
  let low = name.toLowerAscii()
  if low notin ["uncut skill gem", "uncut support gem", "uncut spirit gem"]:
    return name
  if it == nil or it.kind != JObject: return name
  let props = it{"properties"}
  if props == nil or props.kind != JArray: return name
  for p in props:
    if p.kind == JObject and p{"name"}.getStr("") == "Level":
      let vals = p{"values"}
      if vals != nil and vals.kind == JArray and vals.len > 0:
        let first = vals[0]
        if first.kind == JArray and first.len > 0:
          let raw = first[0].getStr("").strip()
          var numStr = ""
          for ch in raw:
            if ch in {'0'..'9'}: numStr.add(ch)
            elif numStr.len > 0: break
          if numStr.len > 0:
            let lv = try: parseInt(numStr) except CatchableError: 0
            if lv > 0 and lv <= 40:
              return name & " (Level " & $lv & ")"
      break
  name

proc readPatrimonyListing*(r: JsonNode): tuple[ok: bool, item: PatrimonyListing] =
  if r == nil or r.kind != JObject: return
  let it = r{"item"}
  if it == nil or it.kind != JObject: return
  let tab = cleanPatTextNode(r{"listing"}{"stash"}{"name"}, PatrimonyMaxTab)
  if tab.len == 0: return
  let rarity = cleanPatTextNode(it{"rarity"}, 16)
  let frameType = it{"frameType"}.getInt(-1)
  let isUniq = (rarity == "Unique" or frameType == 3)
  var base = cleanPatTextNode(it{"baseType"})
  if base.len == 0: base = cleanPatTextNode(it{"typeLine"})
  var rawName = cleanPatTextNode(it{"name"})
  if rawName.len == 0: rawName = cleanPatTextNode(it{"typeLine"})
  if rawName.len == 0: rawName = base
  let name = uncutGemName(it, rawName)
  if name.len == 0: return
  var qty = 1
  let stackNode = it{"stackSize"}
  if stackNode != nil and stackNode.kind == JInt:
    let sv = stackNode.getInt(0)
    if sv > 0: qty = min(sv, PatrimonyMaxQty)
  result = (true, PatrimonyListing(
    name: name,
    base: base,
    unique: isUniq,
    rarity: rarity,
    qty: qty,
    icon: cleanPatIcon(it{"icon"}.getStr("")),
    tab: tab
  ))

proc buildPatrimonyPriceIndex*(pages: JsonNode): PatrimonyPriceIndex =
  result.byName = initTable[string, PatrimonyPriceEntry]()
  result.uniques = initTable[string, PatrimonyPriceEntry]()
  result.uniqueByName = initTable[string, PatrimonyPriceEntry]()
  result.exPerDiv = 0.0
  if pages == nil or pages.kind != JObject: return
  for pageType, page in pages:
    if page == nil or page.kind != JObject: continue
    let lines = page{"lines"}
    if lines == nil or lines.kind != JObject: continue
    if result.exPerDiv <= 0.0:
      let exN = page{"rates"}{"exalted"}
      if exN != nil and exN.kind in {JInt, JFloat}:
        let exVal = exN.getFloat(0.0)
        if exVal > 0.0 and isFiniteNonNeg(exVal, PatrimonyMaxExPerDiv):
          result.exPerDiv = exVal
    let isUniq = pageType.startsWith("Unique")
    for _, line in lines:
      if line == nil or line.kind != JObject: continue
      let valN = line{"value"}
      if valN == nil or valN.kind notin {JInt, JFloat}: continue
      let divVal = valN.getFloat(0.0)
      if not (divVal > 0.0 and isFiniteNonNeg(divVal, PatrimonyMaxPriceDiv)): continue
      let name = cleanPatTextNode(line{"name"}).toLowerAscii()
      if name.len == 0: continue
      let entry = PatrimonyPriceEntry(divVal: divVal, kind: (if isUniq: "unique" else: pageType))
      if not isUniq:
        if not result.byName.hasKey(name):
          result.byName[name] = entry
        continue
      let base = cleanPatTextNode(line{"base"}).toLowerAscii()
      if base.len > 0:
        result.uniques[name & "|" & base] = entry
      if not result.uniqueByName.hasKey(name) or divVal < result.uniqueByName[name].divVal:
        result.uniqueByName[name] = entry

proc priceForPatrimony*(idx: PatrimonyPriceIndex, it: PatrimonyListing): tuple[found: bool, entry: PatrimonyPriceEntry] =
  let name = it.name.toLowerAscii()
  let base = it.base.toLowerAscii()
  if it.unique:
    let k = name & "|" & base
    if idx.uniques.hasKey(k): return (true, idx.uniques[k])
    if idx.uniqueByName.hasKey(name): return (true, idx.uniqueByName[name])
    return
  if base.len > 0 and idx.byName.hasKey(base): return (true, idx.byName[base])
  if idx.byName.hasKey(name): return (true, idx.byName[name])

proc aggregatePatrimony*(listings: seq[PatrimonyListing], idx: PatrimonyPriceIndex): JsonNode =
  var order: seq[string] = @[]
  var rows = initTable[string, JsonNode]()
  for l in listings:
    let k = l.tab & "\x01" & (if l.unique: "u" else: "") & "\x01" & l.name & "\x01" & l.base
    if rows.hasKey(k):
      var row = rows[k]
      row["qty"] = %min(PatrimonyMaxQty, row["qty"].getInt(1) + l.qty)
      if row["icon"].getStr("").len == 0 and l.icon.len > 0:
        row["icon"] = %l.icon
      continue
    let p = priceForPatrimony(idx, l)
    let row = %*{
      "name": l.name,
      "base": l.base,
      "icon": l.icon,
      "qty": l.qty,
      "price": (if p.found: %p.entry.divVal else: newJNull()),
      "tab": l.tab,
      "kind": (if p.found: p.entry.kind elif l.unique: "unique" else: ""),
      "unique": l.unique
    }
    rows[k] = row
    order.add(k)
  result = newJArray()
  for k in order:
    result.add(rows[k])

proc summarizePatrimony*(items: JsonNode, offTabs: seq[string] = @[]): tuple[total: float, unpriced: int, byTab: JsonNode, byKind: JsonNode] =
  result.byTab = newJObject()
  result.byKind = newJObject()
  if items == nil or items.kind != JArray: return
  var skip = initTable[string, bool]()
  for t in offTabs:
    if t.len > 0: skip[t] = true
  for it in items:
    if it == nil or it.kind != JObject: continue
    let tab = it{"tab"}.getStr("")
    let qty = it{"qty"}.getInt(0)
    let pn = it{"price"}
    let hasPrice = (pn != nil and pn.kind in {JInt, JFloat})
    let price = if hasPrice: pn.getFloat(0.0) else: 0.0
    if not result.byTab.hasKey(tab):
      result.byTab[tab] = %*{"value": 0.0, "items": 0, "unpriced": 0}
    var tb = result.byTab[tab]
    tb["items"] = %(tb["items"].getInt(0) + 1)
    if not hasPrice:
      tb["unpriced"] = %(tb["unpriced"].getInt(0) + 1)
    else:
      tb["value"] = %(tb["value"].getFloat(0.0) + price * float(qty))
    if skip.hasKey(tab): continue
    if not hasPrice:
      inc result.unpriced
      continue
    let v = price * float(qty)
    result.total += v
    let kind = it{"kind"}.getStr("")
    result.byKind[kind] = %(result.byKind{kind}.getFloat(0.0) + v)

proc pricesUsable*(pages: JsonNode, asked: int): bool =
  if pages == nil or pages.kind != JObject: return false
  if not pages.hasKey("Currency") or pages["Currency"].kind != JObject: return false
  pages.len * 2 >= asked

proc buildPatrimonyQuery(s: PatrimonySearchDef, account, order: string): JsonNode =
  let filters = try: parseJson(s.filtersJson) except CatchableError: newJObject()
  filters["trade_filters"] = %*{"filters": {"account": {"input": account}}}
  %*{
    "query": {
      "status": {"option": "any"},
      "filters": filters
    },
    "sort": {"price": order}
  }

proc cleanTabsSeq*(arr: JsonNode): seq[string] =
  if arr == nil or arr.kind != JArray: return
  var seen = initTable[string, bool]()
  let lim = min(arr.len, PatrimonyMaxTabs * 2)
  for i in 0 ..< lim:
    let t = cleanPatTextNode(arr[i], PatrimonyMaxTab)
    if t.len > 0 and not seen.hasKey(t):
      seen[t] = true
      result.add(t)
      if result.len >= PatrimonyMaxTabs: break

proc tabValuesJson(items: JsonNode): JsonNode =
  var order: seq[string] = @[]
  var sums = initTable[string, float]()
  if items != nil and items.kind == JArray:
    for it in items:
      if it.kind != JObject: continue
      let pn = it{"price"}
      if pn == nil or pn.kind notin {JInt, JFloat}: continue
      let p = pn.getFloat(0.0)
      if p <= 0.0: continue
      let tab = it{"tab"}.getStr("")
      let qty = it{"qty"}.getInt(0)
      if tab.len == 0 or qty <= 0: continue
      if not sums.hasKey(tab): order.add(tab)
      sums[tab] = sums.getOrDefault(tab, 0.0) + p * float(qty)
  result = newJArray()
  for tab in order:
    result.add(%*[tab, round(sums[tab] * 10000.0) / 10000.0])

proc trimPatrimonyHistory*(history: JsonNode): JsonNode =
  if history == nil or history.kind != JArray: return newJArray()
  let startIdx = max(0, history.len - PatrimonyMaxHistory)
  var kept: seq[JsonNode] = @[]
  for i in startIdx ..< history.len:
    kept.add(history[i])
  var left = PatrimonyMaxTabValues
  var fromIdx = 0
  for i in countdown(kept.len - 1, 0):
    let tabs = kept[i]{"tabs"}
    let n = if tabs != nil and tabs.kind == JArray: tabs.len else: 0
    left -= n
    if left < 0:
      fromIdx = i + 1
      break
  result = newJArray()
  for i in fromIdx ..< kept.len:
    result.add(kept[i])

proc cleanPartialNode(v: JsonNode): JsonNode =
  if v == nil or v.kind != JObject: return newJNull()
  let code = v{"code"}.getStr("")
  if code notin ["wait", "login", "blocked", "error"]: return newJNull()
  let rn = v{"retry"}
  var retry = 0
  if rn != nil and rn.kind == JInt:
    let rv = rn.getInt(0)
    if rv > 0 and rv < 86_400: retry = rv
  %*{"code": code, "retry": retry}

proc cleanItemNode(v: JsonNode): JsonNode =
  if v == nil or v.kind != JObject: return nil
  let name = cleanPatTextNode(v{"name"})
  let tab = cleanPatTextNode(v{"tab"}, PatrimonyMaxTab)
  let qn = v{"qty"}
  let qty = if qn != nil and qn.kind == JInt and qn.getInt(0) > 0: min(qn.getInt(0), PatrimonyMaxQty) else: 0
  if name.len == 0 or tab.len == 0 or qty == 0: return nil
  let kind = cleanPatKind(v{"kind"}.getStr(""))
  var priceNode: JsonNode = newJNull()
  let pn = v{"price"}
  if pn != nil and pn.kind in {JInt, JFloat}:
    let pv = pn.getFloat(-1.0)
    if isFiniteNonNeg(pv, PatrimonyMaxPriceDiv):
      priceNode = %pv
  %*{
    "name": name,
    "base": cleanPatTextNode(v{"base"}),
    "icon": cleanPatIcon(v{"icon"}.getStr("")),
    "qty": qty,
    "price": priceNode,
    "tab": tab,
    "kind": kind,
    "unique": v{"unique"}.getBool(false)
  }

proc cleanSavedPatrimony*(raw: JsonNode): JsonNode =
  if raw == nil or raw.kind != JObject: return nil
  if raw{"v"}.getInt(0) != PatrimonyVersion: return nil
  var items = newJArray()
  let rawItems = raw{"items"}
  if rawItems != nil and rawItems.kind == JArray:
    for i in 0 ..< min(rawItems.len, PatrimonyMaxItems):
      let ci = cleanItemNode(rawItems[i])
      if ci != nil: items.add(ci)
  var histSeq: seq[tuple[at: int64, node: JsonNode]] = @[]
  let rawHist = raw{"history"}
  if rawHist != nil and rawHist.kind == JArray:
    for p in rawHist:
      if p.kind != JObject: continue
      let atN = p{"at"}
      let divN = p{"div"}
      if atN == nil or atN.kind notin {JInt, JFloat}: continue
      if divN == nil or divN.kind notin {JInt, JFloat}: continue
      let atVal = int64(atN.getFloat(0.0))
      let divVal = divN.getFloat(-1.0)
      if atVal < 1 or not isFiniteNonNeg(divVal): continue
      var pt = %*{"at": atVal, "div": divVal}
      let tabsN = p{"tabs"}
      if tabsN != nil and tabsN.kind == JArray:
        var ct = newJArray()
        for i in 0 ..< min(tabsN.len, PatrimonyMaxTabs):
          let pair = tabsN[i]
          if pair.kind == JArray and pair.len >= 2:
            let tn = cleanPatTextNode(pair[0], PatrimonyMaxTab)
            if tn.len > 0 and pair[1].kind in {JInt, JFloat} and isFiniteNonNeg(pair[1].getFloat(-1.0)):
              ct.add(%*[tn, pair[1].getFloat(0.0)])
        pt["tabs"] = ct
      histSeq.add((at: atVal, node: pt))
  histSeq.sort(proc(a, b: tuple[at: int64, node: JsonNode]): int = cmp(a.at, b.at))
  var histArr = newJArray()
  for h in histSeq: histArr.add(h.node)
  let trimmedHist = trimPatrimonyHistory(histArr)
  let savedAt = max(0'i64, int64(raw{"at"}.getFloat(0.0)))
  if trimmedHist.len > 0:
    var last = trimmedHist[trimmedHist.len - 1]
    if not last.hasKey("tabs") and int64(last{"at"}.getFloat(0.0)) == savedAt:
      last["tabs"] = tabValuesJson(items)
  let offSeq = cleanTabsSeq(raw{"off"})
  var offArr = newJArray()
  for t in offSeq: offArr.add(%t)
  let exN = raw{"exPerDiv"}
  let exPerDiv = if exN != nil and exN.kind in {JInt, JFloat} and isFiniteNonNeg(exN.getFloat(-1.0), PatrimonyMaxExPerDiv):
                   exN.getFloat(0.0)
                 else: 0.0
  let unread = max(0, raw{"unread"}.getInt(0))
  %*{
    "v": PatrimonyVersion,
    "league": cleanPatLeague(raw{"league"}.getStr("")),
    "account": cleanPatAccount(raw{"account"}.getStr("")),
    "at": savedAt,
    "pricesAt": max(0'i64, int64(raw{"pricesAt"}.getFloat(0.0))),
    "exPerDiv": exPerDiv,
    "unread": unread,
    "capped": raw{"capped"}.getBool(false),
    "partial": cleanPartialNode(raw{"partial"}),
    "items": items,
    "off": offArr,
    "history": trimmedHist,
    "lockAt": max(0'i64, int64(raw{"lockAt"}.getFloat(0.0))),
    "noTabs": cleanPatAccount(raw{"noTabs"}.getStr(""))
  }

proc blankSavedPatrimony(): JsonNode =
  %*{
    "v": PatrimonyVersion, "league": "", "account": "", "at": 0, "pricesAt": 0,
    "exPerDiv": 0.0, "unread": 0, "capped": false, "partial": newJNull(),
    "items": newJArray(), "off": newJArray(), "history": newJArray(),
    "lockAt": 0, "noTabs": ""
  }

proc patrimonyReadyAt*(lockAt: int64, nowMs: int64): int64 =
  if lockAt <= 0: return 0'i64
  let target = min(lockAt, nowMs) + PatrimonyCooldownMs
  if target > nowMs: target else: 0'i64

proc nextSavedPatrimony*(prev: JsonNode, league, account: string, atMs, pricesAtMs: int64,
                         exPerDiv: float, unread: int, capped: bool, partial: JsonNode,
                         items: JsonNode): JsonNode =
  var clipped = newJArray()
  if items != nil and items.kind == JArray:
    for i in 0 ..< min(items.len, PatrimonyMaxItems):
      clipped.add(items[i])
  let cleanPartial = cleanPartialNode(partial)
  let hasPartial = (cleanPartial.kind == JObject)
  if not hasPartial and clipped.len == 0:
    var res = if prev != nil and prev.kind == JObject: prev.copy() else: blankSavedPatrimony()
    res["lockAt"] = %atMs
    res["noTabs"] = %account
    return res
  let complete = (not hasPartial) and (not capped)
  let same = (prev != nil and prev.kind == JObject and
              prev{"league"}.getStr("") == league and
              prev{"account"}.getStr("") == account)
  let offArr = if same and prev.hasKey("off") and prev["off"].kind == JArray: prev["off"].copy() else: newJArray()
  var offSeq: seq[string] = @[]
  for x in offArr: offSeq.add(x.getStr(""))
  let histBase = if same and prev.hasKey("history") and prev["history"].kind == JArray: prev["history"].copy() else: newJArray()
  let summ = summarizePatrimony(clipped, offSeq)
  let pt = %*{
    "at": atMs,
    "div": round(summ.total * 100.0) / 100.0,
    "tabs": tabValuesJson(clipped)
  }
  if complete:
    histBase.add(pt)
  let nextHist = if complete: trimPatrimonyHistory(histBase) else: histBase
  let countsCd = (not hasPartial) or clipped.len > 0
  let prevLock = if prev != nil and prev.kind == JObject: int64(prev{"lockAt"}.getFloat(0.0)) else: 0'i64
  %*{
    "v": PatrimonyVersion,
    "league": league,
    "account": account,
    "at": atMs,
    "pricesAt": pricesAtMs,
    "exPerDiv": exPerDiv,
    "unread": max(0, unread),
    "capped": capped,
    "partial": cleanPartial,
    "items": clipped,
    "off": offArr,
    "history": nextHist,
    "lockAt": (if countsCd: atMs else: prevLock),
    "noTabs": ""
  }

proc withPatrimonyTabs*(saved: JsonNode, offRaw: JsonNode): JsonNode =
  result = if saved != nil and saved.kind == JObject: saved.copy() else: blankSavedPatrimony()
  var tabsPresent = initTable[string, bool]()
  let items = result{"items"}
  if items != nil and items.kind == JArray:
    for it in items:
      let t = it{"tab"}.getStr("")
      if t.len > 0: tabsPresent[t] = true
  var nextOff = newJArray()
  var seen = initTable[string, bool]()
  for t in cleanTabsSeq(offRaw):
    if tabsPresent.hasKey(t) and not seen.hasKey(t):
      seen[t] = true
      nextOff.add(%t)
  let prevOff = result{"off"}
  if prevOff != nil and prevOff.kind == JArray:
    for x in prevOff:
      let t = cleanPatTextNode(x, PatrimonyMaxTab)
      if t.len > 0 and not tabsPresent.hasKey(t) and not seen.hasKey(t):
        seen[t] = true
        nextOff.add(%t)
  result["v"] = %PatrimonyVersion
  result["off"] = nextOff

proc ensurePatrimonyLoaded*(dataDir: string) =
  let base = if gPatrimonyDataDirOverride.len > 0: gPatrimonyDataDirOverride else: dataDir
  if gPatrimonyLoaded and gPatrimonyLoadedDir == base: return
  gPatrimonyLoaded = true
  gPatrimonyLoadedDir = base
  gPatrimonySaved = nil
  let fp = base / "patrimony.json"
  if not fileExists(fp): return
  try:
    if getFileSize(fp) > PatrimonyMaxFileBytes: return
    gPatrimonySaved = cleanSavedPatrimony(parseFile(fp))
  except CatchableError:
    gPatrimonySaved = nil

proc savePatrimonyToDisk*(dataDir: string, saved: JsonNode): bool =
  let base = if gPatrimonyDataDirOverride.len > 0: gPatrimonyDataDirOverride else: dataDir
  try:
    createDir(base)
    let fp = base / "patrimony.json"
    let tmp = fp & ".tmp"
    writeFile(tmp, $saved)
    if fileExists(fp): removeFile(fp)
    moveFile(tmp, fp)
    true
  except CatchableError:
    false

proc resetPatrimonyCache*() =
  gPatrimonyLoaded = false
  gPatrimonyLoadedDir = ""
  gPatrimonySaved = nil
  gPatrimonyReading = false
  gPatrimonyCancelled = false
  gPatrimonyProgress = newJNull()

proc currentPatrimonyForAccount(account: string): JsonNode =
  if gPatrimonySaved != nil and gPatrimonySaved.kind == JObject:
    let sa = gPatrimonySaved{"account"}.getStr("")
    if sa.len > 0 and sa == account:
      return gPatrimonySaved
  newJNull()

proc getPatrimonyState*(dataDir, account, league: string, nowMs = patNowMs()): JsonNode =
  ## Retorna exatamente o shape esperado por bridge.patrimony.state() — SEM chave "ok".
  ensurePatrimonyLoaded(dataDir)
  let acc = cleanPatAccount(account)
  let mine = currentPatrimonyForAccount(acc)
  let savedLeague = if mine.kind == JObject: mine{"league"}.getStr("") else: ""
  let effLeague = if league.strip().len > 0: league.strip() else: savedLeague
  let noTabs = (gPatrimonySaved != nil and gPatrimonySaved.kind == JObject and
                gPatrimonySaved{"noTabs"}.getStr("").len > 0 and
                gPatrimonySaved{"noTabs"}.getStr("") == acc)
  let lockAt = if gPatrimonySaved != nil and gPatrimonySaved.kind == JObject:
                 int64(gPatrimonySaved{"lockAt"}.getFloat(0.0))
               else: 0'i64
  %*{
    "account": acc,
    "league": effLeague,
    "reading": gPatrimonyReading,
    "progress": (if gPatrimonyProgress != nil: gPatrimonyProgress else: newJNull()),
    "saved": mine,
    "noTabs": noTabs,
    "readyAt": patrimonyReadyAt(lockAt, nowMs)
  }

proc cancelPatrimony*() =
  gPatrimonyCancelled = true

proc setPatrimonyTabs*(dataDir, account, league: string, offRaw: JsonNode, nowMs = patNowMs()): JsonNode =
  ensurePatrimonyLoaded(dataDir)
  let acc = cleanPatAccount(account)
  if currentPatrimonyForAccount(acc).kind == JObject:
    gPatrimonySaved = withPatrimonyTabs(gPatrimonySaved, offRaw)
    discard savePatrimonyToDisk(dataDir, gPatrimonySaved)
  getPatrimonyState(dataDir, acc, league, nowMs)

proc errorPayload(code, msg: string, data: JsonNode, retry = 0): JsonNode =
  result = %*{
    "ok": false,
    "code": code,
    "error": msg,
    "data": data
  }
  if code in ["wait", "cooldown"]:
    result["retry"] = %retry

proc encPatUri(s: string): string =
  const Hex = "0123456789ABCDEF"
  for ch in s:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '-', '_', '.', '~'}:
      result.add(ch)
    elif ch == ' ':
      result.add("%20")
    else:
      let b = uint8(ord(ch))
      result.add('%'); result.add(Hex[int(b shr 4)]); result.add(Hex[int(b and 0xF)])

proc runTradeSearch(league: string, query: JsonNode, cookie: string): tuple[ok: bool, status: int, id: string, total: int, resultIds: seq[string], error: string, retrySec: int] =
  if gPatrimonySearchHook != nil:
    return gPatrimonySearchHook(league, query)
  let waitMs = tradeGate.waitMs()
  if waitMs > PatrimonyWaitMs:
    return (false, 429, "", 0, @[], "Rate limit ativo.", max(1, int((waitMs + 999) div 1000)))
  if waitMs > 0: sleep(int(waitMs))
  let path = TradeApiPrefix & "/search/poe2/" & encPatUri(league)
  var hdrs = "Content-Type: application/json\r\nAccept: application/json\r\n" & TradeEnHeaders
  if cookie.len > 0:
    hdrs &= "Cookie: " & cookie & "\r\n"
  tradeGate.recordHit()
  let resp = httpRequest("POST", TradeSiteHost, path, hdrs, $query, 12000'i32)
  tradeGate.syncFromHeaders(resp.headersRaw)
  if resp.statusCode == 429:
    return (false, 429, "", 0, @[], "O site pediu para esperar.", max(1, int((tradeGate.waitMs() + 999) div 1000)))
  if resp.statusCode == 401:
    return (false, 401, "", 0, @[], "Seu login do trade venceu.", 0)
  if resp.statusCode == 403:
    return (false, 403, "", 0, @[], "Acesso bloqueado (Cloudflare/403).", 0)
  if resp.error.len > 0 or resp.statusCode != 200:
    return (false, resp.statusCode, "", 0, @[], (if resp.error.len > 0: resp.error else: "Trade HTTP " & $resp.statusCode), 0)
  try:
    let j = parseJson(resp.body)
    var ids: seq[string] = @[]
    if j.hasKey("result") and j["result"].kind == JArray:
      for el in j["result"]:
        if el.kind == JString and el.getStr("").len > 0:
          ids.add(el.getStr(""))
    return (true, 200, j{"id"}.getStr(""), j{"total"}.getInt(0), ids, "", 0)
  except CatchableError as e:
    return (false, resp.statusCode, "", 0, @[], e.msg, 0)

proc runTradeFetch(ids: seq[string], queryId, cookie: string): tuple[ok: bool, status: int, results: seq[JsonNode], error: string, retrySec: int] =
  if gPatrimonyFetchHook != nil:
    return gPatrimonyFetchHook(ids, queryId)
  let waitMs = tradeGate.waitMs()
  if waitMs > PatrimonyWaitMs:
    return (false, 429, @[], "Rate limit ativo.", max(1, int((waitMs + 999) div 1000)))
  if waitMs > 0: sleep(int(waitMs))
  let path = TradeApiPrefix & "/fetch/" & ids.join(",") & "?query=" & encPatUri(queryId) & "&realm=poe2"
  var hdrs = "Accept: application/json\r\n" & TradeEnHeaders
  if cookie.len > 0:
    hdrs &= "Cookie: " & cookie & "\r\n"
  tradeGate.recordHit()
  let resp = httpRequest("GET", TradeSiteHost, path, hdrs, "", 12000'i32)
  tradeGate.syncFromHeaders(resp.headersRaw)
  if resp.statusCode == 429:
    return (false, 429, @[], "O site pediu para esperar.", max(1, int((tradeGate.waitMs() + 999) div 1000)))
  if resp.statusCode == 401:
    return (false, 401, @[], "Seu login do trade venceu.", 0)
  if resp.statusCode == 403:
    return (false, 403, @[], "Acesso bloqueado (Cloudflare/403).", 0)
  if resp.error.len > 0 or resp.statusCode != 200:
    return (false, resp.statusCode, @[], (if resp.error.len > 0: resp.error else: "Fetch HTTP " & $resp.statusCode), 0)
  try:
    let j = parseJson(resp.body)
    var outRes: seq[JsonNode] = @[]
    if j.hasKey("result") and j["result"].kind == JArray:
      for el in j["result"]:
        outRes.add(el)
    return (true, 200, outRes, "", 0)
  except CatchableError as e:
    return (false, resp.statusCode, @[], e.msg, 0)

proc refreshPatrimony*(dataDir, account, league, cookie: string, nowMs = patNowMs(),
                       onProgress: PatrimonyProgressProc = nil,
                       budget = PatrimonyMaxRequests): JsonNode =
  ensurePatrimonyLoaded(dataDir)
  let acc = cleanPatAccount(account)
  let effLeague = if league.strip().len > 0: league.strip() else: "Standard"
  if gPatrimonyReading:
    return errorPayload("busy", "Já está lendo suas abas.", getPatrimonyState(dataDir, acc, effLeague, nowMs))
  let prevLock = if gPatrimonySaved != nil and gPatrimonySaved.kind == JObject:
                   int64(gPatrimonySaved{"lockAt"}.getFloat(0.0))
                 else: 0'i64
  let waitMs = patrimonyReadyAt(prevLock, nowMs) - nowMs
  if waitMs > 0:
    let retrySec = int((waitMs + 999) div 1000)
    let mins = int((retrySec + 59) div 60)
    return errorPayload("cooldown", "Dá para atualizar de novo em " & $mins & " min.",
                        getPatrimonyState(dataDir, acc, effLeague, nowMs), retrySec)
  if acc.len == 0:
    return errorPayload("account", "Escreva o nome da sua conta (Nome#1234).",
                        getPatrimonyState(dataDir, acc, effLeague, nowMs))

  gPatrimonyReading = true
  gPatrimonyCancelled = false
  proc emit(p: JsonNode) =
    gPatrimonyProgress = p
    if onProgress != nil: onProgress(p)
  try:
    emit(%*{"stage": "prices", "cat": "", "step": 0, "steps": 0, "items": 0, "itemsTotal": 0, "etaS": 0})
    var pages = newJObject()
    var oldestAt = 0'i64
    for cat in PatrimonyPricePages:
      if gPatrimonyCancelled:
        return errorPayload("cancelled", "Leitura cancelada.", getPatrimonyState(dataDir, acc, effLeague, nowMs))
      let res = if gPatrimonyPriceHook != nil: gPatrimonyPriceHook(effLeague, cat)
                else: fetchNinjaOverview(effLeague, cat)
      if res.ok and res.data != nil and res.data.kind == JObject:
        pages[cat] = res.data
        let pa = int64(res.data{"at"}.getFloat(0.0))
        if pa > 0 and (oldestAt == 0 or pa < oldestAt): oldestAt = pa
    if gPatrimonyCancelled:
      return errorPayload("cancelled", "Leitura cancelada.", getPatrimonyState(dataDir, acc, effLeague, nowMs))
    if not pricesUsable(pages, PatrimonyPricePages.len):
      return errorPayload("prices", "Preços indisponíveis agora; tente de novo.",
                          getPatrimonyState(dataDir, acc, effLeague, nowMs))

    var used = 0
    var capped = false
    proc take(): bool =
      if used >= budget:
        capped = true
        return false
      inc used
      true

    var idMap = initTable[string, string]()
    var idOrder: seq[string] = @[]
    var totals = initTable[string, int]()
    var listings: seq[PatrimonyListing] = @[]
    var partialNode: JsonNode = newJNull()
    var fatalCode = ""
    var fatalMsg = ""
    var fatalRetry = 0

    proc stopErr(status, retrySec: int, msg: string) =
      if retrySec > 0 or status == 429:
        fatalCode = "wait"; fatalRetry = max(1, retrySec); fatalMsg = "O site pediu para esperar " & $fatalRetry & " s."
        partialNode = %*{"code": "wait", "retry": fatalRetry}
      elif status == 401:
        fatalCode = "login"; fatalMsg = "Seu login do trade venceu. Entre de novo em Configurações → Preço."
        partialNode = %*{"code": "login", "retry": 0}
      elif status == 403:
        fatalCode = "blocked"; fatalMsg = msg
        partialNode = %*{"code": "blocked", "retry": 0}
      else:
        fatalCode = "error"; fatalMsg = msg
        partialNode = %*{"code": "error", "retry": 0}

    block readLoop:
      for i, s in PatrimonySearches:
        if gPatrimonyCancelled:
          return errorPayload("cancelled", "Leitura cancelada.", getPatrimonyState(dataDir, acc, effLeague, nowMs))
        if not take(): break readLoop
        emit(%*{"stage": "search", "cat": s.id, "step": i + 1, "steps": PatrimonySearches.len, "items": 0, "itemsTotal": 0, "etaS": 0})
        let first = runTradeSearch(effLeague, buildPatrimonyQuery(s, acc, "desc"), cookie)
        if not first.ok:
          stopErr(first.status, first.retrySec, first.error)
          break readLoop
        totals[s.id] = first.total
        for id in first.resultIds:
          if not idMap.hasKey(id):
            idMap[id] = first.id
            idOrder.add(id)
        if not s.split or first.total <= first.resultIds.len or first.resultIds.len < PatrimonySearchIds:
          continue
        if gPatrimonyCancelled:
          return errorPayload("cancelled", "Leitura cancelada.", getPatrimonyState(dataDir, acc, effLeague, nowMs))
        if not take(): break readLoop
        let second = runTradeSearch(effLeague, buildPatrimonyQuery(s, acc, "asc"), cookie)
        if not second.ok:
          stopErr(second.status, second.retrySec, second.error)
          break readLoop
        for id in second.resultIds:
          if not idMap.hasKey(id):
            idMap[id] = second.id
            idOrder.add(id)

      # Agrupa batches de até 10 ids por queryId.
      var qOrder: seq[string] = @[]
      var byQuery = initTable[string, seq[string]]()
      for id in idOrder:
        let q = idMap[id]
        if not byQuery.hasKey(q):
          qOrder.add(q)
          byQuery[q] = @[]
        byQuery[q].add(id)
      var batches: seq[tuple[queryId: string, ids: seq[string]]] = @[]
      for q in qOrder:
        let ids = byQuery[q]
        var p = 0
        while p < ids.len:
          let last = min(p + PatrimonyPageSize, ids.len)
          batches.add((queryId: q, ids: ids[p ..< last]))
          p = last

      let t0 = patNowMs()
      for done, b in batches:
        if gPatrimonyCancelled:
          return errorPayload("cancelled", "Leitura cancelada.", getPatrimonyState(dataDir, acc, effLeague, nowMs))
        if not take(): break readLoop
        let left = batches.len - done
        let etaS = if done > 0: int(ceil((float(patNowMs() - t0) / float(done)) * float(left) / 1000.0)) else: 0
        emit(%*{"stage": "fetch", "cat": "", "step": done + 1, "steps": batches.len, "items": listings.len, "itemsTotal": idOrder.len, "etaS": etaS})
        let fr = runTradeFetch(b.ids, b.queryId, cookie)
        if not fr.ok:
          stopErr(fr.status, fr.retrySec, fr.error)
          break readLoop
        for raw in fr.results:
          let parsed = readPatrimonyListing(raw)
          if parsed.ok: listings.add(parsed.item)

    if fatalCode.len > 0 and listings.len == 0:
      return errorPayload(fatalCode, fatalMsg, getPatrimonyState(dataDir, acc, effLeague, nowMs), fatalRetry)

    var found = idOrder.len
    if totals.hasKey("all"):
      found = max(totals["all"], idOrder.len)
    else:
      var sumTot = 0
      for _, v in totals: sumTot += v
      found = max(idOrder.len, sumTot)
    let unread = max(0, found - listings.len)
    let idx = buildPatrimonyPriceIndex(pages)
    let aggItems = aggregatePatrimony(listings, idx)
    gPatrimonySaved = nextSavedPatrimony(
      gPatrimonySaved, effLeague, acc, nowMs,
      (if oldestAt > 0: oldestAt else: nowMs),
      idx.exPerDiv, unread, capped, partialNode, aggItems
    )
    discard savePatrimonyToDisk(dataDir, gPatrimonySaved)
    return %*{"ok": true, "data": getPatrimonyState(dataDir, acc, effLeague, nowMs)}
  finally:
    gPatrimonyReading = false
    gPatrimonyProgress = newJNull()
    if onProgress != nil:
      onProgress(%*{"stage": "done", "cat": "", "step": 0, "steps": 0, "items": 0, "itemsTotal": 0, "etaS": 0})
