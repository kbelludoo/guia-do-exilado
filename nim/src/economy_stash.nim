## poe.ninja Economy fetcher & Stash grid (12x12 / 24x24) overlay valuation (F7).

import std/[os, json, strutils, tables, times, algorithm]
import win32

type
  EconomyEntry* = object
    name*: string
    category*: string
    exaltedValue*: float
    divineValue*: float
    count*: int

  StashSlotPrice* = object
    col*, row*: int
    name*: string
    exalted*: float

  StashTabSlot* = object
    x*, y*, w*, h*: float
    name*: string
    ninjaId*: string

  StashTabLayout* = object
    id*: string
    refH*: float
    slots*: seq[StashTabSlot]

  EconomyState* = object
    loaded*: bool
    lastFetchMs*: int64
    divineInExalted*: float
    entries*: seq[EconomyEntry]
    priceByName*: Table[string, float]
    error*: string
    stashQuad*: bool
    stashSlots*: seq[StashSlotPrice]
    stashTabs*: seq[StashTabLayout]
    selectedStashTab*: int

const
  EcoCacheTtlMs = 5 * 60 * 1000'i64

proc nowMs(): int64 =
  int64(epochTime() * 1000.0)

proc encodeComp(s: string): string =
  for ch in s:
    if ch == ' ': result.add("%20")
    else: result.add(ch)

proc fetchNinjaCurrency*(st: var EconomyState, league: string) =
  let t = nowMs()
  if st.loaded and t - st.lastFetchMs < EcoCacheTtlMs:
    return

  let path = "/poe2/api/economy/exchange/current/overview?league=" & encodeComp(league) & "&type=Currency"
  let resp = httpRequest("GET", "poe.ninja", path, "Accept: application/json\r\n", "", 9000)
  if resp.error.len > 0 or resp.statusCode != 200:
    st.error = if resp.error.len > 0: resp.error else: "poe.ninja HTTP " & $resp.statusCode
    if st.entries.len == 0:
      # Fallback offline baseline so UI/tests always have structure
      st.divineInExalted = 120.0
      st.priceByName = {"divine orb": 120.0, "exalted orb": 1.0, "orb of alchemy": 0.25, "chaos orb": 2.5, "vaal orb": 0.5}.toTable
    return

  try:
    let j = parseJson(resp.body)
    st.entries.setLen(0)
    st.priceByName = initTable[string, float]()

    # Parse poe.ninja PoE2 exchange overview (`items` + `lines`)
    var namesById = initTable[string, string]()
    if j.hasKey("items") and j["items"].kind == JArray:
      for it in j["items"]:
        let id = if it.hasKey("id"): it["id"].getStr("") else: ""
        let nm = if it.hasKey("name"): it["name"].getStr("") else: id
        if id.len > 0: namesById[id] = nm

    var divRate = 0.0
    if j.hasKey("lines") and j["lines"].kind == JArray:
      for ln in j["lines"]:
        let id = if ln.hasKey("id"): ln["id"].getStr("") else: ""
        let nm = namesById.getOrDefault(id, id)
        let exVal = if ln.hasKey("primaryValue"): ln["primaryValue"].getFloat(0.0) else: 0.0
        if nm.len > 0 and exVal > 0.0:
          if nm.toLowerAscii() == "divine orb":
            divRate = exVal
          st.priceByName[nm.toLowerAscii()] = exVal
          st.entries.add(EconomyEntry(name: nm, category: "Currency", exaltedValue: exVal))

    if divRate > 0.0:
      st.divineInExalted = divRate
      for i in 0 ..< st.entries.len:
        st.entries[i].divineValue = st.entries[i].exaltedValue / divRate
    elif st.divineInExalted <= 0.0:
      st.divineInExalted = 100.0

    st.entries.sort(proc(a, b: EconomyEntry): int = cmp(b.exaltedValue, a.exaltedValue))
    st.loaded = true
    st.lastFetchMs = t
    st.error = ""
  except CatchableError as e:
    st.error = "Erro JSON poe.ninja: " & e.msg

proc lookupExalted*(st: EconomyState, name: string): float =
  st.priceByName.getOrDefault(name.strip().toLowerAscii(), 0.0)

proc loadStashTabs*(st: var EconomyState, dataDir: string) =
  ## Loads official PoE 2 stash-tabs.json coordinates and resolves null X/Y sequences.
  let fp = dataDir / "stash-tabs.json"
  if not fileExists(fp): return
  try:
    let j = parseFile(fp)
    if j.kind != JObject or not j.hasKey("tabs") or j["tabs"].kind != JObject: return
    let refH = if j.hasKey("ref") and j["ref"].kind in {JInt, JFloat}: j["ref"].getFloat(1440.0) else: 1440.0
    st.stashTabs.setLen(0)
    for tabId, tabObj in j["tabs"]:
      if tabObj.kind != JObject or not tabObj.hasKey("slots") or tabObj["slots"].kind != JArray:
        continue
      let rawSlots = tabObj["slots"]
      var tab = StashTabLayout(id: tabId, refH: refH)
      var prevX = 0.0
      var prevY = 0.0
      var prevW = 72.0
      for i, s in rawSlots.elems:
        if s.kind != JObject: continue
        let w = if s.hasKey("w") and s["w"].kind in {JInt, JFloat}: s["w"].getFloat(72.0) else: 72.0
        let h = if s.hasKey("h") and s["h"].kind in {JInt, JFloat}: s["h"].getFloat(72.0) else: 72.0
        let nm = if s.hasKey("name") and s["name"].kind == JString: s["name"].getStr("") else: ""
        let nid = if s.hasKey("ninjaId") and s["ninjaId"].kind == JString: s["ninjaId"].getStr("") else: ""

        var yVal = prevY
        if s.hasKey("y") and s["y"].kind in {JInt, JFloat}:
          yVal = s["y"].getFloat(prevY)

        var xVal = prevX + prevW + 16.0
        if s.hasKey("x") and s["x"].kind in {JInt, JFloat}:
          xVal = s["x"].getFloat(xVal)
        else:
          # Interpolate evenly to next explicit X in same row if present
          var nextX = -1.0
          var gapCount = 1
          for k in (i + 1) ..< rawSlots.elems.len:
            let ns = rawSlots.elems[k]
            if ns.kind != JObject: continue
            if ns.hasKey("y") and ns["y"].kind in {JInt, JFloat}:
              break
            if ns.hasKey("x") and ns["x"].kind in {JInt, JFloat}:
              nextX = ns["x"].getFloat(-1.0)
              break
            inc gapCount
          if nextX > prevX:
            xVal = prevX + (nextX - prevX) / float(gapCount + 1)

        prevX = xVal
        prevY = yVal
        prevW = w
        if nm.len > 0:
          tab.slots.add(StashTabSlot(x: xVal, y: yVal, w: w, h: h, name: nm, ninjaId: nid))
      if tab.slots.len > 0:
        st.stashTabs.add(tab)
    # Put currency1 first if present
    st.stashTabs.sort(proc(a, b: StashTabLayout): int =
      if a.id == "currency1": -1
      elif b.id == "currency1": 1
      else: cmp(a.id, b.id)
    )
  except CatchableError:
    discard
