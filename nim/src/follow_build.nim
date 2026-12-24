## Rich converter from PoE 2 / Maxroll `.build` JSON into Follow JSON format 1.
## Pure Nim; reads gem/item catalogs from renderer/public/data (or built dist data).

import std/[os, json, strutils, tables, times, algorithm, sets]

type
  GemEntry = object
    name: string
    id: string
    support: bool

  UniqueEntry = object
    name: string
    base: string

  FollowCatalog = object
    root: string
    loaded: bool
    gemsById: Table[string, GemEntry]
    gemsByTail: Table[string, GemEntry]
    uniquesByName: Table[string, UniqueEntry]

var gCat: FollowCatalog

proc cleanBuildText(s: string): string =
  var outStr = newStringOfCap(s.len)
  var i = 0
  while i < s.len:
    let ch = s[i]
    if ch == '<':
      let closePos = s.find('>', i + 1)
      if closePos > i:
        i = closePos + 1
        continue
    elif ch == '{' or ch == '}':
      inc i
      continue
    elif ch == '\r':
      inc i
      continue
    outStr.add(ch)
    inc i
  outStr.strip()

proc dataFile(repoRoot, name: string): string =
  if repoRoot.len > 0:
    let candidates = [
      repoRoot / "renderer" / "public" / "data" / name,
      repoRoot / "dist" / "guia-do-exilado" / "browser" / "data" / name,
      repoRoot / "nim" / "data" / name,
    ]
    for p in candidates:
      if fileExists(p): return p
  ""

proc humanizeGemId(id: string): string =
  var s = id
  let slash = s.rfind('/')
  if slash >= 0: s = s[slash + 1 .. ^1]
  for prefix in ["SkillGem", "SupportGem", "Gem"]:
    if s.startsWith(prefix):
      s = s[prefix.len .. ^1]
      break
  result = ""
  for i, ch in s:
    if i > 0 and ch in {'A'..'Z'} and s[i - 1] in {'a'..'z'}:
      result.add(' ')
    result.add(ch)
  result = result.strip()
  if result.len == 0: result = id

proc ensureCatalog(repoRoot: string): FollowCatalog =
  if gCat.loaded and gCat.root == repoRoot:
    return gCat
  gCat = FollowCatalog(root: repoRoot, loaded: true,
    gemsById: initTable[string, GemEntry](),
    gemsByTail: initTable[string, GemEntry](),
    uniquesByName: initTable[string, UniqueEntry]())
  let gemPath = dataFile(repoRoot, "gem-catalog.json")
  if gemPath.len > 0:
    try:
      let j = parseFile(gemPath)
      let gems = j{"gems"}
      if gems != nil and gems.kind == JObject:
        for name, g in gems:
          var entry = GemEntry(name: name, id: g{"id"}.getStr(""),
            support: g{"support"}.getBool(false))
          if entry.id.len > 0:
            gCat.gemsById[entry.id] = entry
            let tail = entry.id.split('/')[^1]
            if tail.len > 0: gCat.gemsByTail[tail] = entry
    except CatchableError:
      discard
  let itemPath = dataFile(repoRoot, "item-catalog.json")
  if itemPath.len > 0:
    try:
      let j = parseFile(itemPath)
      let uniques = j{"uniques"}
      if uniques != nil and uniques.kind == JObject:
        for id, u in uniques:
          let nm = u{"name"}.getStr("")
          if nm.len > 0:
            gCat.uniquesByName[nm.toLowerAscii()] = UniqueEntry(
              name: nm, base: u{"base"}.getStr(""))
    except CatchableError:
      discard
  result = gCat

proc lookupGem(cat: FollowCatalog, id: string): GemEntry =
  if id.len == 0: return
  if cat.gemsById.hasKey(id): return cat.gemsById[id]
  let tail = id.split('/')[^1]
  if cat.gemsByTail.hasKey(tail): return cat.gemsByTail[tail]
  GemEntry(name: humanizeGemId(id), id: id, support: "SupportGem" in id)

proc intervalOf(obj: JsonNode): tuple[minL, maxL: int] =
  result = (1, 100)
  if obj != nil and obj.kind == JObject and obj.hasKey("level_interval") and obj["level_interval"].kind == JArray:
    let arr = obj["level_interval"]
    if arr.len >= 1 and arr[0].kind in {JInt, JFloat}:
      result.minL = arr[0].getInt(1)
    if arr.len >= 2 and arr[1].kind in {JInt, JFloat}:
      result.maxL = arr[1].getInt(100)
  result.minL = clamp(result.minL, 1, 100)
  result.maxL = clamp(result.maxL, result.minL, 100)

proc covers(iv: tuple[minL, maxL: int], lv: int): bool =
  iv.minL <= lv and lv <= iv.maxL

proc normalizeSlotKey(raw: string): string =
  result = ""
  for ch in raw.toLowerAscii():
    if ch in {'a'..'z', '0'..'9'}:
      result.add(ch)

proc mapSlot(raw: string, counters: var Table[string, int]): string =
  let k = normalizeSlotKey(raw)
  if k.len == 0: return ""
  case k
  of "weapon1", "weapon", "mainhand", "mainhand1": return "weapon"
  of "weapon2", "offhand", "offhand1", "offhand2", "shield": return "offhand"
  of "helm1", "helm", "helmet", "helmet1": return "helmet"
  of "bodyarmour1", "bodyarmour", "body", "chest", "chest1": return "body"
  of "gloves1", "gloves", "glove1": return "gloves"
  of "boots1", "boots", "boot1": return "boots"
  of "amulet1", "amulet": return "amulet"
  of "belt1", "belt": return "belt"
  of "ring1", "ring": return "ring1"
  of "ring2": return "ring2"
  of "ring3": return "ring3"
  else: discard
  if k.startsWith("flask"):
    let n = counters.mgetOrPut("flask", 0) + 1
    counters["flask"] = n
    return "flask" & $min(n, 9)
  if k.startsWith("charm") or k.startsWith("trinket"):
    let n = counters.mgetOrPut("charm", 0) + 1
    counters["charm"] = n
    return "charm" & $min(n, 9)
  ""

proc makeGem(cat: FollowCatalog, id: string, iv: tuple[minL, maxL: int], forceSupport: bool): JsonNode =
  let ge = lookupGem(cat, id)
  let lvl = clamp(iv.maxL, 1, 20)
  result = %*{
    "name": if ge.name.len > 0: ge.name else: humanizeGemId(id),
    "support": if forceSupport: true else: ge.support,
    "level": lvl,
    "gameId": id,
  }

proc parseItemLines(rawText: string): tuple[firstLine: string, mods: seq[string]] =
  let clean = cleanBuildText(rawText)
  let lines = clean.splitLines()
  result.firstLine = ""
  result.mods = @[]
  for rawLine in lines:
    let ln = rawLine.strip()
    if ln.len > 0:
      result.firstLine = ln
      break
  if result.firstLine.len == 0: return
  let low = clean.toLowerAscii()
  # `.build` inventory text after the item line is usually a Stat Priority shopping
  # guide, not rolled item modifiers. Do not show those as the item's mods.
  if "stat priority" in low: return
  var seenFirst = false
  for rawLine in lines:
    let ln = rawLine.strip()
    if ln.len == 0: continue
    if not seenFirst:
      seenFirst = true
      continue
    let l = ln.toLowerAscii()
    if l.startsWith("allocation step") or l.startsWith("next node:") or
       l.startsWith("- next node:") or l.startsWith("option:") or
       l.startsWith("rarity:") or l.startsWith("item level:") or
       l.startsWith("--------") or l.startsWith("stat priority") or
       l.startsWith("requirements:"):
      continue
    # Skip generic numbered priority lines ("1. ...").
    var dotIdx = 0
    while dotIdx < l.len and l[dotIdx] in {'0'..'9'}: inc dotIdx
    if dotIdx > 0 and dotIdx + 1 < l.len and l[dotIdx] == '.' and l[dotIdx + 1] == ' ':
      continue
    if result.mods.len < 40:
      result.mods.add(ln)

proc makeItem(cat: FollowCatalog, line: string, mods: seq[string]): JsonNode =
  if line.len == 0: return nil
  let low = line.toLowerAscii()
  var name = line
  var base = line
  var rarity = "normal"
  # Unique may be written as "Unique Name" or "Unique Name, Base".
  var uniquePart = line
  let comma = line.find(',')
  if comma > 0: uniquePart = line[0 ..< comma].strip()
  if cat.uniquesByName.hasKey(uniquePart.toLowerAscii()):
    let u = cat.uniquesByName[uniquePart.toLowerAscii()]
    name = u.name
    base = if u.base.len > 0: u.base else: line
    rarity = "unique"
  elif cat.uniquesByName.hasKey(low):
    let u = cat.uniquesByName[low]
    name = u.name
    base = if u.base.len > 0: u.base else: line
    rarity = "unique"
  result = %*{
    "name": name,
    "base": base,
    "rarity": rarity,
    "mods": mods,
    "implicitCount": 0,
  }

proc numericPassiveId(id: string): int =
  let s = id.strip()
  if s.len == 0: return 0
  var digitsOnly = true
  for ch in s:
    if ch notin {'0'..'9'}:
      digitsOnly = false
      break
  if digitsOnly:
    try:
      let v = parseInt(s)
      if v > 0: return v
    except CatchableError: discard
  -1

proc validFollowId(idStr: string): string =
  result = ""
  for ch in idStr.toLowerAscii():
    if ch in {'a'..'z', '0'..'9', '-'}:
      result.add(ch)
    elif ch == '_' or ch == ' ':
      result.add('-')
  if result.len == 0: result = "nim-imported"
  if result.len > 64: result = result[0 ..< 64]

proc sourceKindFor(link: string): string =
  let low = link.toLowerAscii()
  if "maxroll.gg" in low: "maxroll"
  elif "mobalytics.gg" in low: "mobalytics"
  elif "poe.ninja" in low: "ninja"
  elif "pobb.in" in low: "pob"
  else: "paste"

proc stripClassSuffix(raw: string): tuple[cls, ascendancy: string] =
  var cls = raw.strip()
  while cls.len > 0 and cls[^1] in {'0'..'9'}:
    cls.setLen(cls.len - 1)
  (cls, "")

proc convertBuildToFollowJson*(rawJson, repoRoot: string, idStr: string,
                               fallbackTitle = "", fallbackAuthor = "",
                               fallbackLink = ""): JsonNode =
  ## Converts a `.build` JSON payload to a Follow format-1 build that passes
  ## upstream follow-store validation and renders in the Follow tab.
  let cat = ensureCatalog(repoRoot)
  var root: JsonNode
  try:
    root = parseJson(rawJson)
  except CatchableError:
    return nil
  if root.kind != JObject: return nil

  let buildName = block:
    let n = root{"name"}.getStr("").strip()
    if n.len > 0: n else: (if fallbackTitle.len > 0: fallbackTitle else: "Build .build")
  let author = block:
    let a = root{"author"}.getStr("").strip()
    if a.len > 0: a else: fallbackAuthor
  let link = block:
    let l = root{"link"}.getStr("").strip()
    if l.len > 0: l else: fallbackLink
  let rawAsc = root{"ascendancy"}.getStr("").strip()
  let (className, ascendancy) = stripClassSuffix(rawAsc)
  let description = cleanBuildText(root{"description"}.getStr(""))
  let srcKind = sourceKindFor(link)

  type RawP = object
    id: string
    iv: tuple[minL, maxL: int]
  type RawSkill = object
    id: string
    iv: tuple[minL, maxL: int]
    supports: seq[RawSkill]
  type RawSlot = object
    invId: string
    iv: tuple[minL, maxL: int]
    text: string

  var passives: seq[RawP]
  let pNode = root{"passives"}
  if pNode != nil and pNode.kind == JArray:
    for p in pNode:
      if p.kind != JObject: continue
      let id = p{"id"}.getStr("").strip()
      if id.len == 0: continue
      passives.add(RawP(id: id, iv: intervalOf(p)))

  proc parseSkill(sk: JsonNode): RawSkill =
    result.id = sk{"id"}.getStr("").strip()
    result.iv = intervalOf(sk)
    result.supports = @[]
    let sup = sk{"support_skills"}
    if sup != nil and sup.kind == JArray:
      for s in sup:
        if s.kind != JObject: continue
        let sid = s{"id"}.getStr("").strip()
        if sid.len == 0: continue
        result.supports.add(RawSkill(id: sid, iv: intervalOf(s), supports: @[]))

  var skills: seq[RawSkill]
  let sNode = root{"skills"}
  if sNode != nil and sNode.kind == JArray:
    for sk in sNode:
      if sk.kind != JObject: continue
      let rs = parseSkill(sk)
      if rs.id.len > 0: skills.add(rs)

  var slots: seq[RawSlot]
  let slNode = root{"inventory_slots"}
  if slNode != nil and slNode.kind == JArray:
    for sl in slNode:
      if sl.kind != JObject: continue
      let inv = sl{"inventory_id"}.getStr("").strip()
      if inv.len == 0: continue
      slots.add(RawSlot(invId: inv, iv: intervalOf(sl),
        text: sl{"additional_text"}.getStr("")))

  # Union of all interval breakpoints -> cumulative level stages.
  var bounds = initHashSet[int]()
  bounds.incl(1)
  bounds.incl(101)
  proc addBounds(iv: tuple[minL, maxL: int]) =
    bounds.incl(clamp(iv.minL, 1, 100))
    if iv.maxL < 100:
      bounds.incl(clamp(iv.maxL + 1, 2, 100))
  for p in passives: addBounds(p.iv)
  for s in skills:
    addBounds(s.iv)
    for sup in s.supports: addBounds(sup.iv)
  for sl in slots: addBounds(sl.iv)
  var sortedBounds = newSeq[int]()
  for b in bounds: sortedBounds.add(b)
  sortedBounds.sort()
  var ranges: seq[tuple[a, b: int]]
  for i in 0 ..< sortedBounds.len - 1:
    let a = sortedBounds[i]
    let b = sortedBounds[i + 1] - 1
    if a <= 100 and a <= b:
      ranges.add((a, min(b, 100)))

  var slotCounters = initTable[string, int]()
  var stages = newJArray()
  var stageIdx = 0
  for r in ranges:
    let lv = r.a
    var groups = newJArray()
    var usedSkill: seq[bool] = newSeq[bool](skills.len)
    for si, sk in skills:
      if not covers(sk.iv, lv): continue
      if usedSkill[si]: continue
      usedSkill[si] = true
      var gems = newJArray()
      gems.add(makeGem(cat, sk.id, sk.iv, false))
      for sup in sk.supports:
        if gems.len >= 12: break
        if not covers(sup.iv, lv): continue
        gems.add(makeGem(cat, sup.id, sup.iv, true))
      if gems.len > 0:
        groups.add(%*{"label": "", "enabled": true, "gems": gems})
        if groups.len >= 40: break

    var items = newJArray()
    slotCounters.clear()
    for sl in slots:
      if items.len >= 40: break
      if not covers(sl.iv, lv): continue
      let slot = mapSlot(sl.invId, slotCounters)
      if slot.len == 0: continue
      let parsed = parseItemLines(sl.text)
      if parsed.firstLine.len == 0: continue
      let item = makeItem(cat, parsed.firstLine, parsed.mods)
      if item == nil: continue
      item["slot"] = %slot
      items.add(item)

    # Passive allocations are cumulative: once allocated they remain on the tree.
    var nodeSet = initHashSet[int]()
    for p in passives:
      if p.iv.minL > lv: continue
      let nid = numericPassiveId(p.id)
      if nid > 0 and nodeSet.len < 3000:
        nodeSet.incl(nid)
    var treeNode: JsonNode = newJNull()
    if nodeSet.len > 0:
      var nodes = newJArray()
      var sortedNodes = newSeq[int]()
      for n in nodeSet: sortedNodes.add(n)
      sortedNodes.sort()
      for n in sortedNodes: nodes.add(%n)
      treeNode = %*{"version": "", "nodes": nodes, "set1": [], "set2": []}

    var notes = ""
    if stageIdx == 0:
      var parts: seq[string]
      if description.len > 0: parts.add(description)
      if author.len > 0: parts.add("Autor: " & author)
      if link.len > 0: parts.add("Fonte: " & link)
      notes = parts.join("\n\n")
      if notes.len > 8000:
        notes = notes[0 ..< 7997] & "..."

    var title = buildName
    if r.a == r.b: title.add(" (Nível " & $r.a & ")")
    else: title.add(" (Nível " & $r.a & "-" & $r.b & ")")

    stages.add(%*{
      "id": "1." & $(stageIdx + 1),
      "title": title,
      "level": lv,
      "levelFrom": "source",
      "act": newJNull(),
      "userLevel": newJNull(),
      "skipped": false,
      "groups": groups,
      "tree": treeNode,
      "items": items,
      "notes": notes,
    })
    inc stageIdx

  if stages.len == 0:
    stages.add(%*{
      "id": "1.1",
      "title": buildName,
      "level": 1,
      "levelFrom": "source",
      "act": newJNull(),
      "userLevel": newJNull(),
      "skipped": false,
      "groups": newJArray(),
      "tree": newJNull(),
      "items": newJArray(),
      "notes": description,
    })

  let nowMs = getTime().toUnix() * 1000
  result = %*{
    "format": 1,
    "id": validFollowId(idStr),
    "name": buildName,
    "className": className,
    "ascendancy": ascendancy,
    "source": {"kind": srcKind, "url": link},
    "importedAt": nowMs,
    "notes": "",
    "stages": stages,
    "pob": newJNull(),
  }
