## poe.ninja Economy fetcher & Stash grid (12x12 / 24x24) overlay valuation (F7).

import std/[json, strutils, tables, times, algorithm]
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

  EconomyState* = object
    loaded*: bool
    lastFetchMs*: int64
    divineInExalted*: float
    entries*: seq[EconomyEntry]
    priceByName*: Table[string, float]
    error*: string
    stashQuad*: bool
    stashSlots*: seq[StashSlotPrice]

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
