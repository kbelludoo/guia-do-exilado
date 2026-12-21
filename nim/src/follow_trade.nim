## Trade site search URL for an item suggested by a followed build ("Minha build" tab and Alt+B card).
## Builds a Trade2 query from the item's name, base, rarity, slot and mods, optionally capped by
## character level and mapped to official stat IDs from trade-data-en.json (nothing is read from the game).

import std/[json, strutils, tables, math, os, times]

var
  gStatIndexCachePath: string = ""
  gStatIndexCacheMtime: int64 = -1
  gStatIndexCache: Table[string, string] = initTable[string, string]()

proc strField(item: JsonNode, key: string): string =
  if item != nil and item.kind == JObject and item.hasKey(key) and item[key].kind == JString:
    item[key].getStr().strip()
  else:
    ""

proc encodeUrlComponent*(s: string): string =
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

proc slotToTradeCategory*(slot: string, mods: seq[string] = @[]): string =
  case slot.strip().toLowerAscii()
  of "helmet": "armour.helmet"
  of "body": "armour.chest"
  of "gloves": "armour.gloves"
  of "boots": "armour.boots"
  of "amulet": "accessory.amulet"
  of "ring1", "ring2", "ring3": "accessory.ring"
  of "belt": "accessory.belt"
  of "weapon": "weapon"
  of "flask1", "flask2": "flask"
  of "charm1", "charm2", "charm3": "flask.charm"
  of "offhand":
    var joined = ""
    for m in mods:
      joined.add(' ')
      joined.add(m.toLowerAscii())
    if "block" in joined: "armour.shield"
    elif "bow" in joined or "quiver" in joined: "armour.quiver"
    elif "energy shield" in joined or "spell" in joined: "armour.focus"
    elif "presence" in joined or "allies" in joined or "minion" in joined or "spirit" in joined: "weapon.sceptre"
    else: ""
  else: ""

proc normalizeModLine*(raw: string): tuple[tmpl: string, value: float, hasValue: bool] =
  var s = raw.strip()
  # Strip leading {tag} prefixes (e.g. {crafted}, {fractured})
  while s.startsWith("{"):
    let close = s.find('}')
    if close < 0: break
    s = s[close + 1 .. ^1].strip()
  # Replace numeric spans with '#' and capture the first numeric value
  var buf = newStringOfCap(s.len)
  var i = 0
  var val = 0.0
  var gotVal = false
  var lastWasSpace = false
  while i < s.len:
    let ch = s[i]
    if ch in {'0'..'9'}:
      let numStart = i
      while i < s.len and s[i] in {'0'..'9'}: inc i
      if i + 1 < s.len and s[i] == '.' and s[i + 1] in {'0'..'9'}:
        inc i
        while i < s.len and s[i] in {'0'..'9'}: inc i
      if not gotVal:
        try:
          val = parseFloat(s[numStart ..< i])
          gotVal = true
        except ValueError:
          discard
      buf.add('#')
      lastWasSpace = false
    elif ch in {' ', '\t', '\r', '\n'}:
      if not lastWasSpace and buf.len > 0:
        buf.add(' ')
        lastWasSpace = true
      inc i
    else:
      buf.add(ch)
      lastWasSpace = false
      inc i
  var norm = buf.strip()
  if norm.startsWith("+"):
    norm = norm[1 .. ^1].strip()
  (norm.toLowerAscii(), val, gotVal)

proc loadTradeStatIndex*(tradeDataPath: string): Table[string, string] =
  if tradeDataPath.len == 0 or not fileExists(tradeDataPath):
    return initTable[string, string]()
  var mtime = 0'i64
  try:
    mtime = toUnix(getLastModificationTime(tradeDataPath))
  except CatchableError:
    return initTable[string, string]()
  if tradeDataPath == gStatIndexCachePath and mtime == gStatIndexCacheMtime and gStatIndexCache.len > 0:
    return gStatIndexCache

  var idx = initTable[string, string]()
  try:
    let j = parseFile(tradeDataPath)
    let stats = j{"stats"}
    if stats != nil and stats.kind == JArray:
      # Priority order: explicit -> implicit -> pseudo (first group wins).
      for grpName in ["explicit", "implicit", "pseudo"]:
        for grp in stats:
          if grp{"id"}.getStr("") != grpName: continue
          let entries = grp{"entries"}
          if entries == nil or entries.kind != JArray: continue
          for e in entries:
            let id = e{"id"}.getStr("")
            let txt = e{"text"}.getStr("")
            if id.len == 0 or txt.len == 0: continue
            let (norm, _, _) = normalizeModLine(txt)
            if norm.len > 0 and norm notin idx:
              idx[norm] = id
  except CatchableError:
    return initTable[string, string]()

  gStatIndexCachePath = tradeDataPath
  gStatIndexCacheMtime = mtime
  gStatIndexCache = idx
  idx

proc buildFollowItemTradeQuery*(item: JsonNode): JsonNode =
  ## Uniques search by name (+ base); rares, magics and normals by base type + rarity.
  ## A magic item whose base was filled with its full magic name has no base type to search, so it falls back to the term.
  let name = strField(item, "name")
  let base = strField(item, "base")
  let rarity = strField(item, "rarity").toLowerAscii()
  var q = %*{
    "status": {"option": "securable"},
    "stats": [{"type": "and", "filters": []}],
  }
  case rarity
  of "unique":
    if name.len > 0:
      q["name"] = %name
      if base.len > 0 and base != name:
        q["type"] = %base
    elif base.len > 0:
      q["type"] = %base
  of "rare", "magic", "normal":
    if base.len > 0 and (base != name or rarity != "magic"):
      q["type"] = %base
      q["filters"] = %*{"type_filters": {"filters": {"rarity": {"option": rarity}}}}
    elif name.len > 0:
      q["term"] = %name
    elif base.len > 0:
      q["type"] = %base
  else:
    if name.len > 0:
      q["term"] = %name
    elif base.len > 0:
      q["type"] = %base
  %*{"query": q, "sort": {"price": "asc"}}

proc buildFollowItemTradeQuery*(item: JsonNode, statIndex: Table[string, string], maxLevel = 0): JsonNode =
  ## Smart Trade2 query for followed build items: maps slot -> category when rare/magic/normal
  ## has no base (e.g. Maxroll "Budget"/"Early"), matches mods to official stat IDs, and optionally
  ## caps required level to the character's current level.
  let name = strField(item, "name")
  let base = strField(item, "base")
  let rarity = strField(item, "rarity").toLowerAscii()
  let slot = strField(item, "slot")
  var modList: seq[string] = @[]
  if item != nil and item.kind == JObject and item.hasKey("mods") and item["mods"].kind == JArray:
    for m in item["mods"]:
      if m.kind == JString:
        let s = m.getStr("").strip()
        if s.len > 0: modList.add(s)

  if rarity notin ["rare", "magic", "normal"]:
    return buildFollowItemTradeQuery(item)

  var q = %*{
    "status": {"option": "securable"},
    "stats": [{"type": "and", "filters": []}],
  }
  var filters = newJObject()
  var typeFilters = newJObject()

  if base.len > 0 and (base != name or rarity != "magic"):
    q["type"] = %base
    typeFilters["rarity"] = %*{"option": rarity}
  else:
    let cat = slotToTradeCategory(slot, modList)
    if cat.len > 0:
      typeFilters["category"] = %*{"option": cat}
      typeFilters["rarity"] = %*{"option": rarity}
    elif name.len > 0:
      q["term"] = %name
    elif base.len > 0:
      q["type"] = %base

  if typeFilters.len > 0:
    filters["type_filters"] = %*{"filters": typeFilters}

  if maxLevel > 0 and maxLevel < 80:
    filters["req_filters"] = %*{"filters": {"lvl": {"max": maxLevel}}}

  if filters.len > 0:
    q["filters"] = filters

  # Match up to 6 unique stat IDs, keeping the highest minVal per ID.
  if statIndex.len > 0 and modList.len > 0:
    var order: seq[string] = @[]
    var hasMinTbl = initTable[string, bool]()
    var minValTbl = initTable[string, int]()
    for rawMod in modList:
      let (tmpl, val, hasVal) = normalizeModLine(rawMod)
      if tmpl.len == 0 or tmpl notin statIndex: continue
      let statId = statIndex[tmpl]
      let wantMin = hasVal and val > 0.0
      let minVal = if wantMin:
                     if "to level of" in tmpl:
                       if val >= 3.0: int(val) - 1 else: int(val)
                     else:
                       max(1, int(floor(val * 0.70)))
                   else: 0
      if statId notin hasMinTbl:
        if order.len >= 6: continue
        order.add(statId)
        hasMinTbl[statId] = wantMin
        minValTbl[statId] = minVal
      elif wantMin and (not hasMinTbl[statId] or minVal > minValTbl[statId]):
        hasMinTbl[statId] = true
        minValTbl[statId] = minVal

    if order.len > 0:
      var statFilters = newJArray()
      for statId in order:
        if hasMinTbl[statId]:
          statFilters.add(%*{"id": statId, "value": {"min": minValTbl[statId]}})
        else:
          statFilters.add(%*{"id": statId})
      if order.len <= 2:
        q["stats"] = %*[{"type": "and", "filters": statFilters}]
      else:
        let need = min(3, order.len - 1)
        q["stats"] = %*[{"type": "count", "value": {"min": need}, "filters": statFilters}]

  %*{"query": q, "sort": {"price": "asc"}}

proc followItemTradeUrl*(item: JsonNode, league, lang: string, maxLevel = 0, tradeDataPath = ""): string =
  ## Official Trade site link for the item, in the league and language region (/br for pt).
  ## GGG moved the PoE2 trade site to pathofexile2.com on 18/12/2026.
  let lg = if league.strip().len > 0: league.strip() else: "Standard"
  let idx = if tradeDataPath.len > 0: loadTradeStatIndex(tradeDataPath) else: initTable[string, string]()
  let q = if idx.len > 0 or maxLevel > 0 or strField(item, "slot").len > 0:
            buildFollowItemTradeQuery(item, idx, maxLevel)
          else:
            buildFollowItemTradeQuery(item)
  let region = if lang.toLowerAscii().startsWith("pt"): "/br" else: ""
  "https://pathofexile2.com" & region & "/trade/search/poe2/" & encodeUrlComponent(lg) & "?q=" & encodeUrlComponent($q)
