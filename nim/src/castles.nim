## Faction war of the Conquerors of Wraeclast league (tab /castelos).
## Nim port of main/src/castles/castles.cjs + castles-history.cjs (Electron):
## one public GGG file (no login), read on a slow timer, last good reading
## kept on error. Only reads web.poecdn.com; nothing about the player is sent.
##
## Differences from the Electron watcher, by design of the Nim shell:
## - Synchronous: the IPC handlers run on demand (state/refresh/set-league)
##   instead of a background timer; the same minimum intervals apply
##   (auto 5 min, manual 60 s, error retry 5-30 min, no-war 30 min).
## - History (events of the last 24 h + day-start counts) persists to a
##   JSON file when a path is given, same shape as castles-history.json.

import std/[os, json, strutils, tables, times, algorithm, sequtils]
import win32

const
  CastlesHost* = "web.poecdn.com"
  CastlesPath* = "/api/endgame-castles/"
  CastlesFactions* = ["Ezomyte", "Maraketh", "Karui"]
  CastlesDefaultLeague* = "Conquerors of Wraeclast"
  CastlesAutoMinMs* = 5 * 60 * 1000'i64
  CastlesManualMinMs* = 60 * 1000'i64
  CastlesNoWarMs* = 30 * 60 * 1000'i64
  CastlesRetryMs* = [5'i64, 10, 20, 30]  ## minutes, after errors
  CastlesTimeoutMs* = 10_000'i32
  CastlesMaxBytes* = 1024 * 1024
  MaxCastles = 2000
  MaxAdjacent = 32
  MaxFlags = 16
  MaxAccount = 64
  MaxLeaguesKept = 10
  MaxHistoryLeagues = 8
  MaxHistoryEvents = 200
  DayMs = 24 * 60 * 60 * 1000'i64

type
  Castle* = object
    index*: int
    x*: float
    y*: float
    captured*: string        ## ISO 8601 UTC, as sent by the API
    faction*: string
    account*: string
    strength*: float         ## 0..1
    commanders*: int
    adjacent*: seq[int]
    flags*: seq[string]      ## flag names with a truthy value, format still open
    underAttack*: bool
    bloodMoon*: bool

  CastleEvent* = object
    at*: int64               ## epoch ms
    kind*: string            ## captured | lost | attacked
    index*: int
    faction*: string
    previousFaction*: string ## "" when not applicable
    account*: string
    mine*: bool

  CastlesSnap = object
    status: string           ## idle | loading | ok | no-war | error
    castles: seq[Castle]
    updatedAt: string
    fetchedAt: int64
    checkedAt: int64
    failures: int
    error: string            ## code: timeout|network|http|shape|size|league

  CastlesHistoryEntry = object
    day: string
    dayStart: Table[string, int]  ## empty = no snapshot yet
    events: seq[CastleEvent]

  CastlesWatcher* = object
    league*: string
    snaps: Table[string, CastlesSnap]
    snapOrder: seq[string]
    history: Table[string, CastlesHistoryEntry]
    historyOrder: seq[string]
    historyPath: string

proc nowMs*(): int64 = int64(epochTime() * 1000.0)

# ---- validation helpers (mirror castles.cjs) ----

proc cleanLeague*(league: string): string =
  ## ^[\w .'()-]{1,80}$ plus no ".." (would climb out of the API folder).
  let name = league.strip()
  if name.len == 0 or name.len > 80 or ".." in name: return ""
  for ch in name:
    if ch notin {'A'..'Z', 'a'..'z', '0'..'9', '_', ' ', '.', '\'', '(', ')', '-'}:
      return ""
  name

proc cleanAccount*(account: string): string =
  let a = account.strip()
  if a.len > MaxAccount: return ""
  for ch in a:
    if ord(ch) < 0x20 or ord(ch) == 0x7f: return ""
  a

proc castlesUrlPath*(league: string): string =
  ## Path+query for httpRequest; "" when the league name is invalid.
  let name = cleanLeague(league)
  if name.len == 0: return ""
  const Hex = "0123456789ABCDEF"
  result = CastlesPath
  for ch in name:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '-', '_', '.', '~', '!', '\'', '(', ')', '*'}:
      result.add(ch)  # encodeURIComponent's unreserved set
    else:
      let b = uint8(ord(ch))
      result.add('%'); result.add(Hex[int(b shr 4)]); result.add(Hex[int(b and 0xF)])

proc isoOk(v: string): bool =
  if v.len == 0 or v.len > 40: return false
  for fmt in ["yyyy-MM-dd'T'HH:mm:ss'Z'", "yyyy-MM-dd'T'HH:mm:ss'.'fff'Z'",
              "yyyy-MM-dd'T'HH:mm:sszzz", "yyyy-MM-dd'T'HH:mm:ss'.'fffzzz"]:
    try:
      discard parse(v, fmt, utc())
      return true
    except CatchableError:
      discard
  false

proc flagNames(flags: JsonNode): seq[string] =
  ## The flag format is still unknown: an object of flags or a list of names.
  var names: seq[string] = @[]
  if flags != nil:
    if flags.kind == JArray:
      for f in flags:
        if f.kind == JString: names.add(f.getStr())
    elif flags.kind == JObject:
      for k, v in flags:
        let truthy = case v.kind
          of JBool: v.getBool()
          of JInt: v.getInt() != 0
          of JFloat: v.getFloat() != 0.0
          of JString: v.getStr().len > 0
          of JNull: false
          else: true
        if truthy: names.add(k)
  for n in names:
    var clean = ""
    for ch in n:
      if ch in {'A'..'Z', 'a'..'z', '0'..'9', '_', ' ', '.', ':', '-'}:
        clean.add(ch)
    clean = clean.strip()
    if clean.len > 40: clean = clean[0 ..< 40].strip()
    if clean.len > 0 and clean notin result:
      result.add(clean)
      if result.len >= MaxFlags: break

proc toCastle(r: JsonNode, c: var Castle): bool =
  if r == nil or r.kind != JObject: return false
  let idx = r{"index"}
  if idx == nil or idx.kind != JInt: return false
  let index = idx.getInt()
  if index < 0 or index > 1_000_000: return false
  let xn = r{"block_x"}; let yn = r{"block_y"}
  if xn == nil or yn == nil or xn.kind notin {JInt, JFloat} or yn.kind notin {JInt, JFloat}:
    return false
  let x = xn.getFloat(); let y = yn.getFloat()
  if abs(x) > 1e6 or abs(y) > 1e6: return false
  let faction = r{"faction"}.getStr("")
  if faction notin CastlesFactions: return false
  let cmd = r{"commanders"}
  if cmd == nil or cmd.kind != JInt: return false
  let commanders = cmd.getInt()
  if commanders < 0 or commanders > 10_000_000: return false
  let sn = r{"relative_strength"}
  if sn == nil or sn.kind notin {JInt, JFloat}: return false
  let strength = sn.getFloat()
  if strength < 0.0 or strength > 1.0: return false
  let adjNode = r{"adjacent_castle_indices"}
  if adjNode == nil or adjNode.kind != JArray: return false
  let captured = r{"captured"}.getStr("")
  if not isoOk(captured): return false
  # A strange account name only blanks the owner: the castle still counts.
  let account = cleanAccount(r{"account"}.getStr(""))
  var adjacent: seq[int] = @[]
  for i in adjNode:
    if i.kind == JInt and i.getInt() >= 0 and i.getInt() notin adjacent:
      adjacent.add(i.getInt())
      if adjacent.len >= MaxAdjacent: break
  let flags = flagNames(r{"flags"})
  var underAttack, bloodMoon = false
  for f in flags:
    let low = f.toLowerAscii()
    if "attack" in low or "siege" in low: underAttack = true
    if "blood" in low: bloodMoon = true
  c = Castle(index: index, x: x, y: y, captured: captured, faction: faction,
             account: account, strength: strength, commanders: commanders,
             adjacent: adjacent, flags: flags,
             underAttack: underAttack, bloodMoon: bloodMoon)
  true

proc parseCastlesReply*(body: string): tuple[ok: bool, castles: seq[Castle], updatedAt: string] =
  ## Bad rows are dropped; a reply whose overall shape is wrong is refused
  ## whole (the caller keeps the last good data).
  var json: JsonNode
  try: json = parseJson(body)
  except CatchableError: return (false, @[], "")
  if json.kind != JObject: return (false, @[], "")
  let data = json{"data"}
  if data == nil or data.kind != JArray or data.len > MaxCastles:
    return (false, @[], "")
  let meta = json{"meta"}
  if meta != nil and meta.kind notin {JObject, JNull}:
    return (false, @[], "")
  var byIndex = initTable[int, Castle]()
  for row in data:
    var c: Castle
    if toCastle(row, c) and c.index notin byIndex:
      byIndex[c.index] = c
  if data.len > 0 and byIndex.len == 0:
    return (false, @[], "")
  var castles: seq[Castle] = @[]
  for _, c in byIndex:
    var cc = c
    # Neighbours are official indexes; one the reply does not have is left out.
    cc.adjacent = cc.adjacent.filterIt(it != cc.index and it in byIndex)
    castles.add(cc)
  castles.sort(proc(a, b: Castle): int = cmp(a.index, b.index))
  var updatedAt = ""
  if meta != nil and meta.kind == JObject:
    let lu = meta{"last_update"}.getStr("")
    if isoOk(lu): updatedAt = lu
  (true, castles, updatedAt)

proc countFactions*(castles: seq[Castle]): Table[string, int] =
  result = initTable[string, int]()
  for f in CastlesFactions: result[f] = 0
  for c in castles:
    if c.faction in result: result[c.faction] += 1

proc isMine*(castleAccount, account: string): bool =
  account.len > 0 and castleAccount.len > 0 and
    castleAccount.toLowerAscii() == account.toLowerAscii()

proc diffCastles*(prev, next: seq[Castle], account: string, at: int64): seq[CastleEvent] =
  if prev.len == 0: return @[]
  var before = initTable[int, Castle]()
  for c in prev: before[c.index] = c
  for c in next:
    if c.index notin before: continue
    let old = before[c.index]
    if old.faction != c.faction or old.account != c.account:
      let lost = isMine(old.account, account) and not isMine(c.account, account)
      result.add(CastleEvent(at: at, kind: if lost: "lost" else: "captured",
                             index: c.index, faction: c.faction,
                             previousFaction: old.faction, account: c.account,
                             mine: lost or isMine(c.account, account)))
    elif c.underAttack and not old.underAttack:
      result.add(CastleEvent(at: at, kind: "attacked", index: c.index,
                             faction: c.faction, account: c.account,
                             mine: isMine(c.account, account)))

# ---- history (events 24 h + day-start counts), castles-history.cjs shape ----

proc localDay(ms: int64): string =
  fromUnix(ms div 1000).local().format("yyyy-MM-dd")

proc eventToJson(e: CastleEvent): JsonNode =
  result = %*{"at": e.at, "kind": e.kind, "index": e.index,
              "faction": e.faction, "account": e.account, "mine": e.mine}
  if e.previousFaction.len > 0:
    result["previousFaction"] = %e.previousFaction

proc isCastleEvent(n: JsonNode): bool =
  n != nil and n.kind == JObject and
    n{"kind"}.getStr("") in ["captured", "lost", "attacked"] and
    n{"at"} != nil and n{"at"}.kind in {JInt, JFloat} and
    n{"index"} != nil and n{"index"}.kind == JInt and
    n{"faction"}.getStr("") in CastlesFactions and
    (n{"previousFaction"} == nil or n{"previousFaction"}.getStr("") in CastlesFactions) and
    n{"account"}.getStr("").len <= MaxAccount and
    n{"mine"} != nil and n{"mine"}.kind == JBool

proc saveHistory(w: CastlesWatcher) =
  if w.historyPath.len == 0: return
  var leagues = newJArray()
  for name in w.historyOrder:
    if name notin w.history: continue
    let e = w.history[name]
    var evs = newJArray()
    for ev in e.events: evs.add(eventToJson(ev))
    var dayStart: JsonNode = newJNull()
    if e.dayStart.len > 0:
      dayStart = newJObject()
      for f in CastlesFactions: dayStart[f] = %e.dayStart.getOrDefault(f, 0)
    leagues.add(%*[name, {"day": e.day, "dayStart": dayStart, "events": evs}])
  try:
    createDir(parentDir(w.historyPath))
    writeFile(w.historyPath, $(%*{"version": 1, "leagues": leagues}))
  except CatchableError:
    discard

proc loadHistory(w: var CastlesWatcher) =
  if w.historyPath.len == 0 or not fileExists(w.historyPath): return
  try:
    let raw = parseFile(w.historyPath)
    let list = raw{"leagues"}
    if list == nil or list.kind != JArray: return
    for item in list:
      if w.historyOrder.len >= MaxHistoryLeagues: break
      if item.kind != JArray or item.len != 2: continue
      let name = cleanLeague(item[0].getStr(""))
      let e = item[1]
      if name.len == 0 or e.kind != JObject: continue
      var entry = CastlesHistoryEntry(day: e{"day"}.getStr("")[0 ..< min(10, e{"day"}.getStr("").len)])
      let ds = e{"dayStart"}
      if ds != nil and ds.kind == JObject:
        var counts = initTable[string, int]()
        var okCounts = true
        for f in CastlesFactions:
          let v = ds{f}
          if v == nil or v.kind != JInt or v.getInt() < 0: okCounts = false; break
          counts[f] = v.getInt()
        if okCounts: entry.dayStart = counts
      let evs = e{"events"}
      if evs != nil and evs.kind == JArray:
        for n in evs:
          if entry.events.len >= MaxHistoryEvents: break
          if isCastleEvent(n):
            entry.events.add(CastleEvent(
              at: n{"at"}.getBiggestInt(), kind: n{"kind"}.getStr(""),
              index: n{"index"}.getInt(), faction: n{"faction"}.getStr(""),
              previousFaction: n{"previousFaction"}.getStr(""),
              account: n{"account"}.getStr(""), mine: n{"mine"}.getBool()))
      w.history[name] = entry
      w.historyOrder.add(name)
  except CatchableError:
    discard

proc recordHistory(w: var CastlesWatcher, league: string,
                   events: seq[CastleEvent], castles: seq[Castle], at: int64) =
  if cleanLeague(league).len == 0: return
  let today = localDay(at)
  var cur = if league in w.history: w.history[league] else: CastlesHistoryEntry()
  let newDay = cur.day != today or cur.dayStart.len == 0
  var kept = cur.events.filterIt(it.at > at - DayMs)
  if not newDay and events.len == 0 and kept.len == cur.events.len: return
  var fresh = events
  fresh.sort(proc(a, b: CastleEvent): int = cmp(b.at, a.at))
  var merged = fresh & kept
  if merged.len > MaxHistoryEvents: merged.setLen(MaxHistoryEvents)
  let entry = CastlesHistoryEntry(
    day: today,
    dayStart: if newDay: countFactions(castles) else: cur.dayStart,
    events: merged)
  if league notin w.history:
    w.historyOrder.add(league)
    while w.historyOrder.len > MaxHistoryLeagues:
      let drop = w.historyOrder[0]
      w.historyOrder.delete(0)
      if drop != league: w.history.del(drop)
  w.history[league] = entry
  w.saveHistory()

# ---- watcher ----

proc initCastlesWatcher*(historyPath = ""): CastlesWatcher =
  result = CastlesWatcher(league: "", snaps: initTable[string, CastlesSnap](),
                          history: initTable[string, CastlesHistoryEntry](),
                          historyPath: historyPath)
  result.loadHistory()

proc snap(w: CastlesWatcher, league: string): CastlesSnap =
  if league in w.snaps: w.snaps[league]
  else: CastlesSnap(status: "idle")

proc setSnap(w: var CastlesWatcher, league: string, s: CastlesSnap) =
  if league notin w.snaps: w.snapOrder.add(league)
  w.snaps[league] = s
  while w.snapOrder.len > MaxLeaguesKept:
    let drop = w.snapOrder[0]
    if drop == w.league: break
    w.snapOrder.delete(0)
    w.snaps.del(drop)

proc intervalMs(s: CastlesSnap): int64 =
  case s.status
  of "no-war": CastlesNoWarMs
  of "error":
    let i = clamp(s.failures - 1, 0, CastlesRetryMs.len - 1)
    CastlesRetryMs[i] * 60 * 1000
  else: CastlesAutoMinMs

proc nextAtMs(w: CastlesWatcher): int64 =
  let s = w.snap(w.league)
  if w.league.len == 0 or s.checkedAt == 0: 0
  else: s.checkedAt + intervalMs(s)

proc fetchLeague(w: var CastlesWatcher, league, account: string): string =
  ## One check; returns ok | no-war | error. Error keeps the last castles.
  let at = nowMs()
  let prev = w.snap(league)
  let path = castlesUrlPath(league)
  if path.len == 0:
    w.setSnap(league, CastlesSnap(status: "error", castles: prev.castles,
              updatedAt: prev.updatedAt, fetchedAt: prev.fetchedAt,
              checkedAt: at, failures: prev.failures + 1, error: "league"))
    return "error"
  let resp = httpRequest("GET", CastlesHost, path,
                         "Accept: application/json\r\n", "", CastlesTimeoutMs)
  if resp.error.len == 0 and resp.statusCode == 404:
    w.setSnap(league, CastlesSnap(status: "no-war", castles: @[], updatedAt: "",
              fetchedAt: at, checkedAt: at, failures: 0, error: ""))
    return "no-war"
  var code = ""
  if resp.error.len > 0: code = "network"
  elif resp.statusCode != 200: code = "http"
  elif resp.body.len > CastlesMaxBytes: code = "size"
  if code.len > 0:
    w.setSnap(league, CastlesSnap(status: "error", castles: prev.castles,
              updatedAt: prev.updatedAt, fetchedAt: prev.fetchedAt,
              checkedAt: at, failures: prev.failures + 1, error: code))
    return "error"
  let (ok, castles, updatedAt) = parseCastlesReply(resp.body)
  if not ok:
    w.setSnap(league, CastlesSnap(status: "error", castles: prev.castles,
              updatedAt: prev.updatedAt, fetchedAt: prev.fetchedAt,
              checkedAt: at, failures: prev.failures + 1, error: "shape"))
    return "error"
  let events = diffCastles(prev.castles, castles, cleanAccount(account), at)
  w.setSnap(league, CastlesSnap(status: "ok", castles: castles,
            updatedAt: updatedAt, fetchedAt: at, checkedAt: at,
            failures: 0, error: ""))
  w.recordHistory(league, events, castles, at)
  "ok"

proc setLeague*(w: var CastlesWatcher, league: string) =
  w.league = cleanLeague(league)

proc ensureFresh*(w: var CastlesWatcher, account: string) =
  ## The tab asked for state: fetch when never checked or the auto
  ## interval passed (same cadence the Electron timer would use).
  if w.league.len == 0: return
  let s = w.snap(w.league)
  if s.checkedAt == 0 or nowMs() - s.checkedAt >= intervalMs(s):
    discard w.fetchLeague(w.league, account)

proc refresh*(w: var CastlesWatcher, account: string): bool =
  ## The "update now" button: never more than once a minute.
  if w.league.len == 0: return false
  let s = w.snap(w.league)
  if s.checkedAt > 0 and nowMs() - s.checkedAt < CastlesManualMinMs:
    return false
  discard w.fetchLeague(w.league, account)
  true

proc errorText*(code, lang: string): string =
  let pt = lang != "en"
  case code
  of "timeout", "network":
    if pt: "Sem conexão com o site da GGG. O app tenta de novo em alguns minutos."
    else: "No connection to the GGG site. The app tries again in a few minutes."
  of "shape", "size":
    if pt: "Os dados da guerra vieram num formato diferente. Mostrando a última leitura que deu certo."
    else: "The war data came in a different format. Showing the last reading that worked."
  of "league":
    if pt: "Nome de liga inválido." else: "Invalid league name."
  else:
    if pt: "O site da GGG não respondeu agora. O app tenta de novo em alguns minutos."
    else: "The GGG site did not answer right now. The app tries again in a few minutes."

proc castleToJson(c: Castle): JsonNode =
  %*{"index": c.index, "x": c.x, "y": c.y, "captured": c.captured,
     "faction": c.faction, "account": c.account, "strength": c.strength,
     "commanders": c.commanders, "adjacent": c.adjacent, "flags": c.flags,
     "underAttack": c.underAttack, "bloodMoon": c.bloodMoon}

proc stateJson*(w: CastlesWatcher, account, lang: string): JsonNode =
  ## Same shape as castles-ipc.cjs state() / ipc CastlesState.
  let s = w.snap(w.league)
  let at = nowMs()
  let entry = if w.league in w.history: w.history[w.league] else: CastlesHistoryEntry()
  var events = newJArray()
  for e in entry.events:
    if e.at > at - DayMs: events.add(eventToJson(e))
  var dayStart: JsonNode = newJNull()
  if entry.day == localDay(at) and entry.dayStart.len > 0:
    dayStart = newJObject()
    for f in CastlesFactions: dayStart[f] = %entry.dayStart.getOrDefault(f, 0)
  var leagues: seq[string] = @[]
  for name in w.snapOrder:
    if w.snap(name).status == "ok" and name notin leagues:
      leagues.add(name)
  if s.status == "ok" and w.league.len > 0 and w.league notin leagues:
    leagues.add(w.league)
  var castles = newJArray()
  for c in s.castles: castles.add(castleToJson(c))
  result = %*{"status": s.status, "league": w.league, "leagues": leagues,
              "updatedAt": s.updatedAt, "fetchedAt": s.fetchedAt,
              "nextAt": w.nextAtMs(), "castles": castles, "events": events,
              "dayStart": dayStart, "account": cleanAccount(account),
              "known": w.league in w.history}
  if s.status == "error":
    result["error"] = %errorText(s.error, lang)

proc cardJson*(w: CastlesWatcher, account: string): JsonNode =
  ## Same shape as castles-ipc.cjs cardState() / ipc CastlesCardState.
  let s = w.snap(w.league)
  let counts = countFactions(s.castles)
  var mine = newJArray()
  for c in s.castles:
    if isMine(c.account, account):
      mine.add(%*{"index": c.index, "faction": c.faction,
                  "underAttack": c.underAttack})
  %*{"status": s.status,
     "counts": {"Ezomyte": counts["Ezomyte"], "Maraketh": counts["Maraketh"],
                "Karui": counts["Karui"]},
     "account": cleanAccount(account), "mine": mine}
