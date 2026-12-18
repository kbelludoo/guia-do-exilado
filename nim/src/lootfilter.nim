## PoE 2 Item Filter discovery, header parsing, backup-safe injection, and /itemfilter reload.

import std/[os, strutils, algorithm, json, tables, times]
import win32

type
  FilterHeader* = object
    name*: string
    realm*: string
    version*: string
    strictness*: string
    style*: string

  LootFilterInfo* = object
    name*: string
    path*: string
    isOnline*: bool
    hasCustomBlock*: bool
    header*: FilterHeader

const
  BlockBegin = "# === GUIA DO EXILADO BEGIN ==="
  BlockEnd   = "# === GUIA DO EXILADO END ==="

proc gameFilterDirs*(): seq[string] =
  var roots: seq[string]
  for envKey in ["USERPROFILE", "OneDrive", "OneDriveConsumer", "OneDriveCommercial"]:
    let v = getEnv(envKey)
    if v.len > 0:
      roots.add(v / "Documents")
      roots.add(v / "Documentos")
  var seen: seq[string]
  for r in roots:
    let candidate = r / "My Games" / "Path of Exile 2"
    let low = candidate.toLowerAscii()
    if low notin seen and dirExists(candidate):
      seen.add(low)
      result.add(candidate)

proc parseFilterHeader*(text: string): FilterHeader =
  var count = 0
  for raw in text.splitLines():
    inc count
    if count > 30: break
    let line = raw.strip()
    if line.startsWith("#name:") and result.name.len == 0:
      result.name = line[6 .. ^1].strip()
    elif line.startsWith("#realm:") and result.realm.len == 0:
      result.realm = line[7 .. ^1].strip()
    elif line.startsWith("#version:") and result.version.len == 0:
      result.version = line[9 .. ^1].strip()
    elif line.startsWith("# TYPE:") and result.strictness.len == 0:
      let val = line[7 .. ^1].strip().toUpperAscii()
      if val.len >= 2 and val[0].isDigit and val[1] == '-':
        result.strictness = val
    elif line.startsWith("# STYLE:") and result.style.len == 0:
      result.style = line[8 .. ^1].strip().toUpperAscii()

proc discoverFilters*(): seq[LootFilterInfo] =
  for dir in gameFilterDirs():
    for kind, path in walkDir(dir):
      if kind == pcFile and path.toLowerAscii().endsWith(".filter"):
        var hdr: FilterHeader
        var hasBlk = false
        try:
          let txt = readFile(path)
          hdr = parseFilterHeader(txt)
          hasBlk = BlockBegin in txt
        except CatchableError:
          discard
        result.add(LootFilterInfo(
          name: changeFileExt(extractFilename(path), ""),
          path: path,
          isOnline: false,
          hasCustomBlock: hasBlk,
          header: hdr,
        ))
    let onlineDir = dir / "OnlineFilters"
    if dirExists(onlineDir):
      for kind, path in walkDir(onlineDir):
        if kind == pcFile:
          var hdr: FilterHeader
          try:
            hdr = parseFilterHeader(readFile(path))
          except CatchableError:
            discard
          let nm = if hdr.name.len > 0: hdr.name else: extractFilename(path)
          result.add(LootFilterInfo(
            name: nm,
            path: path,
            isOnline: true,
            hasCustomBlock: false,
            header: hdr,
          ))
  result.sort(proc(a, b: LootFilterInfo): int = cmp(a.name.toLowerAscii(), b.name.toLowerAscii()))

proc injectCustomBlock*(filterPath, customRules: string): bool =
  ## Safely replaces or prepends the Guia do Exilado block, keeping a `.bak` copy.
  if not fileExists(filterPath): return false
  try:
    let original = readFile(filterPath)
    writeFile(filterPath & ".bak", original)
    let bStart = original.find(BlockBegin)
    let bEnd = original.find(BlockEnd)
    var cleaned = original
    if bStart >= 0 and bEnd > bStart:
      cleaned = (original[0 ..< bStart] & original[bEnd + BlockEnd.len .. ^1]).strip(leading = true, trailing = false)
    let blockTxt = BlockBegin & "\n" & customRules.strip() & "\n" & BlockEnd & "\n\n"
    writeFile(filterPath, blockTxt & cleaned)
    true
  except CatchableError:
    false

proc buildCampaignHighlightRules*(highlightBootsMs = true, highlightCurrency = true): string =
  var lines: seq[string]
  if highlightBootsMs:
    lines.add("""Show
    Class == "Boots"
    Rarity <= Rare
    SetBorderColor 104 206 142
    SetFontSize 36""")
  if highlightCurrency:
    lines.add("""Show
    Class == "Stackable Currency"
    BaseType == "Exalted Orb" "Divine Orb" "Orb of Alchemy" "Regal Orb"
    SetBorderColor 228 192 118
    SetFontSize 40""")
  lines.join("\n\n")

# ---- Full LootFilter Editor parity (main/src/lootfilter/*) ----

const
  LfLocalName* = "GuiaDoExilado"
  LfMaxIntents* = 200

type
  LfAction = object
    key: string
    values: seq[string]

  LfCondition = object
    key: string
    op: string
    values: seq[string]

  LfBlock = object
    visibility: string # "Show" | "Hide" | "Minimal"
    enabled: bool
    hasContinue: bool
    tagType: string
    tagTier: string
    conditions: seq[LfCondition]
    actions: seq[LfAction]
    rawLines: seq[string]
    fragile: bool

proc lfStorePath*(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0: ad / "guia-do-exilado" / "lootfilter.json"
  else: getAppDir() / "lootfilter.json"

proc loadLfStore(): JsonNode =
  let fp = lfStorePath()
  if fileExists(fp):
    try:
      let j = parseFile(fp)
      if j.kind == JObject: return j
    except CatchableError:
      discard
  %*{
    "gameDir": "",
    "active": newJNull(),
    "intents": newJObject(),
    "applied": newJObject(),
  }

proc saveLfStore(j: JsonNode) =
  let fp = lfStorePath()
  try:
    createDir(parentDir(fp))
    writeFile(fp, $j)
  except CatchableError:
    discard

proc lfGameDir*(): string =
  let st = loadLfStore()
  let saved = if st.hasKey("gameDir") and st["gameDir"].kind == JString: st["gameDir"].getStr("") else: ""
  if saved.len > 0 and dirExists(saved): return saved
  let dirs = gameFilterDirs()
  if dirs.len > 0: return dirs[0]
  ""

proc splitQuotedTokens(s: string): seq[string] =
  var i = 0
  while i < s.len:
    while i < s.len and s[i] in {' ', '\t'}: inc i
    if i >= s.len or s[i] == '#': break
    if s[i] == '"':
      inc i
      let start = i
      while i < s.len and s[i] != '"': inc i
      result.add(s[start ..< i])
      if i < s.len: inc i
    else:
      let start = i
      while i < s.len and s[i] notin {' ', '\t', '#'}: inc i
      result.add(s[start ..< i])

proc parseFilterBlocks(text: string): seq[LfBlock] =
  const ActionKeys = [
    "SetTextColor", "SetBorderColor", "SetBackgroundColor", "SetFontSize",
    "PlayAlertSound", "PlayAlertSoundPositional", "CustomAlertSound",
    "CustomAlertSoundOptional", "DisableDropSound", "EnableDropSound",
    "DisableDropSoundIfAlertSound", "EnableDropSoundIfAlertSound",
    "PlayEffect", "MinimapIcon", "Continue"
  ]
  const CondKeys = [
    "BaseType", "Class", "Rarity", "ItemLevel", "AreaLevel", "DropLevel",
    "Quality", "Sockets", "LinkedSockets", "SocketGroup", "WaystoneTier",
    "StackSize", "Height", "Width", "HasExplicitMod", "HasImplicitMod",
    "Corrupted", "Identified", "Mirrored", "SynthesisedItem", "FracturedItem",
    "AnyEnchantment", "ElderItem", "ShaperItem", "TransfiguredGem", "GemLevel"
  ]
  var cur: LfBlock
  var inBlock = false
  proc flushBlock(res: var seq[LfBlock], blk: var LfBlock, active: var bool) =
    if active:
      res.add(blk)
      blk = LfBlock()
      active = false

  for rawLine in text.splitLines():
    let trimmed = rawLine.strip()
    if trimmed.len == 0:
      flushBlock(result, cur, inBlock)
      continue
    var line = trimmed
    var commented = false
    if line.startsWith("#"):
      commented = true
      line = line[1 .. ^1].strip()
    let toks = splitQuotedTokens(line)
    if toks.len == 0: continue
    let head = toks[0]
    if head in ["Show", "Hide", "Minimal"]:
      flushBlock(result, cur, inBlock)
      inBlock = true
      cur.visibility = head
      cur.enabled = not commented
      cur.rawLines.add(rawLine)
      let hashPos = rawLine.find('#', if commented: 1 else: 0)
      if hashPos >= 0:
        let cm = rawLine[hashPos .. ^1]
        let tp = cm.find("$type->")
        if tp >= 0:
          let rest = cm[tp + 7 .. ^1]
          let sp = rest.find(' ')
          cur.tagType = (if sp >= 0: rest[0 ..< sp] else: rest).strip()
        let trp = cm.find("$tier->")
        if trp >= 0:
          let rest = cm[trp + 7 .. ^1]
          let sp = rest.find(' ')
          cur.tagTier = (if sp >= 0: rest[0 ..< sp] else: rest).strip()
    elif inBlock:
      cur.rawLines.add(rawLine)
      if head == "Continue":
        cur.hasContinue = true
      elif head in ActionKeys:
        cur.actions.add(LfAction(key: head, values: if toks.len > 1: toks[1 .. ^1] else: @[]))
      elif head in CondKeys:
        var op = "="
        var valStart = 1
        if toks.len > 1 and toks[1] in ["==", "=", "!=", "<=", ">=", "<", ">"]:
          op = toks[1]
          valStart = 2
        cur.conditions.add(LfCondition(key: head, op: op, values: if valStart < toks.len: toks[valStart .. ^1] else: @[]))
  flushBlock(result, cur, inBlock)

proc parseIntSeq(vals: seq[string]): seq[int] =
  for v in vals:
    try: result.add(parseInt(v))
    except CatchableError: discard

proc styleToJson(blk: LfBlock): JsonNode =
  result = newJObject()
  for a in blk.actions:
    case a.key
    of "SetTextColor":
      result["text"] = %parseIntSeq(a.values)
    of "SetBorderColor":
      result["border"] = %parseIntSeq(a.values)
    of "SetBackgroundColor":
      result["background"] = %parseIntSeq(a.values)
    of "SetFontSize":
      if a.values.len > 0:
        try: result["fontSize"] = %parseInt(a.values[0])
        except CatchableError: discard
    of "PlayAlertSound", "PlayAlertSoundPositional":
      if a.values.len > 0:
        try:
          let sid = parseInt(a.values[0])
          var vol: JsonNode = newJNull()
          if a.values.len > 1:
            try: vol = %parseInt(a.values[1])
            except CatchableError: discard
          result["sound"] = %*{"id": sid, "volume": vol}
        except CatchableError: discard
    of "CustomAlertSound", "CustomAlertSoundOptional":
      if a.values.len > 0:
        var vol: JsonNode = newJNull()
        if a.values.len > 1:
          try: vol = %parseInt(a.values[1])
          except CatchableError: discard
        var obj = %*{"file": a.values[0], "volume": vol}
        if a.key == "CustomAlertSoundOptional": obj["optional"] = %true
        result["customSound"] = obj
    of "PlayEffect":
      if a.values.len > 0 and a.values[0] != "None":
        result["effect"] = %*{"color": a.values[0], "temp": (a.values.len > 1 and a.values[1] == "Temp")}
    of "MinimapIcon":
      if a.values.len >= 3 and a.values[0] != "-1":
        try:
          result["minimap"] = %*{"size": parseInt(a.values[0]), "color": a.values[1], "shape": a.values[2]}
        except CatchableError: discard
    else: discard

proc applySingleIntent(blocks: var seq[LfBlock], intent: JsonNode): bool =
  if intent.kind != JObject: return false
  let kind = intent{"kind"}.getStr("")
  let tType = intent{"type"}.getStr(intent{"target"}{"type"}.getStr(""))
  let tTier = intent{"tier"}.getStr(intent{"target"}{"tier"}.getStr(""))
  if tType.len == 0: return false
  var matched = false
  for i in 0 ..< blocks.len:
    if blocks[i].tagType != tType: continue
    if tTier.len > 0 and blocks[i].tagTier != tTier: continue
    matched = true
    case kind
    of "visibility":
      let vis = intent{"value"}.getStr(intent{"visibility"}.getStr("Show"))
      if vis in ["Show", "Hide", "Minimal"]:
        blocks[i].visibility = vis
    of "enabled":
      blocks[i].enabled = intent{"value"}.getBool(true)
    of "text", "SetTextColor", "border", "SetBorderColor", "background", "SetBackgroundColor":
      let aKey = case kind
                 of "text", "SetTextColor": "SetTextColor"
                 of "border", "SetBorderColor": "SetBorderColor"
                 else: "SetBackgroundColor"
      let arr = if intent.hasKey("value"): intent["value"] else: intent{"color"}
      if arr != nil and arr.kind == JArray and arr.len >= 3:
        var vals: seq[string]
        for el in arr: vals.add($el.getInt(255))
        var found = false
        for j in 0 ..< blocks[i].actions.len:
          if blocks[i].actions[j].key == aKey:
            blocks[i].actions[j].values = vals
            found = true
            break
        if not found: blocks[i].actions.add(LfAction(key: aKey, values: vals))
    of "fontSize", "SetFontSize":
      let fs = clamp(intent{"value"}.getInt(32), 18, 45)
      var found = false
      for j in 0 ..< blocks[i].actions.len:
        if blocks[i].actions[j].key == "SetFontSize":
          blocks[i].actions[j].values = @[$fs]
          found = true
          break
      if not found: blocks[i].actions.add(LfAction(key: "SetFontSize", values: @[$fs]))
    of "sound", "PlayAlertSound":
      let sid = intent{"id"}.getInt(intent{"value"}{"id"}.getInt(1))
      let vol = intent{"volume"}.getInt(intent{"value"}{"volume"}.getInt(150))
      var found = false
      for j in 0 ..< blocks[i].actions.len:
        if blocks[i].actions[j].key == "PlayAlertSound":
          blocks[i].actions[j].values = @[$sid, $vol]
          found = true
          break
      if not found: blocks[i].actions.add(LfAction(key: "PlayAlertSound", values: @[$sid, $vol]))
    else: discard
  matched

proc serializeBlocks(blocks: seq[LfBlock]): string =
  var outParts: seq[string]
  for blk in blocks:
    var lines: seq[string]
    let pfx = if blk.enabled: "" else: "# "
    var head = pfx & blk.visibility
    if blk.tagType.len > 0:
      head &= " # $type->" & blk.tagType
      if blk.tagTier.len > 0:
        head &= " $tier->" & blk.tagTier
    lines.add(head)
    for c in blk.conditions:
      var vs: seq[string]
      for v in c.values:
        vs.add(if ' ' in v: "\"" & v & "\"" else: v)
      lines.add(pfx & "    " & c.key & (if c.op.len > 0 and c.op != "=": " " & c.op else: "") & (if vs.len > 0: " " & vs.join(" ") else: ""))
    for a in blk.actions:
      var vs: seq[string]
      for v in a.values:
        vs.add(if ' ' in v: "\"" & v & "\"" else: v)
      lines.add(pfx & "    " & a.key & (if vs.len > 0: " " & vs.join(" ") else: ""))
    if blk.hasContinue:
      lines.add(pfx & "    Continue")
    outParts.add(lines.join("\n"))
  outParts.join("\n\n") & "\n"

proc lfOnlineList(dir: string): seq[tuple[file, name, version, strictness, style, path: string, mtimeMs: int64]] =
  if dir.len == 0: return
  let onlineDir = dir / "OnlineFilters"
  if dirExists(onlineDir):
    for kind, p in walkDir(onlineDir):
      if kind == pcFile:
        var hdr: FilterHeader
        var mt = 0'i64
        try:
          hdr = parseFilterHeader(readFile(p))
          mt = toUnix(getLastModificationTime(p)) * 1000
        except CatchableError: discard
        let fn = extractFilename(p)
        result.add((fn, if hdr.name.len > 0: hdr.name else: fn, hdr.version, hdr.strictness, hdr.style, p, mt))
  for kind, p in walkDir(dir):
    if kind == pcFile and p.toLowerAscii().endsWith(".filter"):
      let fn = extractFilename(p)
      if fn.toLowerAscii() == (LfLocalName & ".filter").toLowerAscii(): continue
      var hdr: FilterHeader
      var mt = 0'i64
      try:
        hdr = parseFilterHeader(readFile(p))
        mt = toUnix(getLastModificationTime(p)) * 1000
      except CatchableError: discard
      result.add((fn, if hdr.name.len > 0: hdr.name else: changeFileExt(fn, ""), hdr.version, hdr.strictness, hdr.style, p, mt))

proc lfStatus*(): JsonNode =
  let st = loadLfStore()
  let dir = lfGameDir()
  let online = lfOnlineList(dir)
  var onlineArr = newJArray()
  for f in online:
    onlineArr.add(%*{"file": f.file, "name": f.name, "version": f.version, "updatedAt": f.mtimeMs})
  let actNode = st{"active"}
  var activeFile = ""
  var activeName = ""
  if actNode != nil and actNode.kind == JObject:
    activeFile = actNode{"file"}.getStr("")
    activeName = actNode{"name"}.getStr("")
  var foundActive = false
  var foundMtime = 0'i64
  for f in online:
    if (activeFile.len > 0 and f.file == activeFile) or (activeName.len > 0 and f.name == activeName):
      activeFile = f.file
      activeName = f.name
      foundMtime = f.mtimeMs
      foundActive = true
      break
  let intentsLen = if activeName.len > 0 and st{"intents"} != nil and st{"intents"}.hasKey(activeName) and st{"intents"}[activeName].kind == JArray:
                     st["intents"][activeName].len
                   else: 0
  var appliedAt: JsonNode = newJNull()
  var updateAvail = false
  if activeName.len > 0 and st{"applied"} != nil and st{"applied"}.hasKey(activeName) and st["applied"][activeName].kind == JObject:
    let ap = st["applied"][activeName]
    appliedAt = ap{"at"}
    updateAvail = foundActive and (ap{"mtime"}.getBiggestInt(0) != foundMtime)
  %*{
    "gameDir": dir,
    "online": onlineArr,
    "active": if foundActive: %*{"file": activeFile, "name": activeName} else: newJNull(),
    "activeMissing": (activeName.len > 0 and not foundActive),
    "changes": intentsLen,
    "appliedAt": appliedAt,
    "updateAvailable": updateAvail,
    "pending": (foundActive and intentsLen > 0),
    "localName": LfLocalName,
  }

proc lfSetGameDir*(dir: string): JsonNode =
  if dir.len > 0 and dirExists(dir):
    var st = loadLfStore()
    st["gameDir"] = %dir
    saveLfStore(st)
  lfStatus()

proc lfSelect*(file: string): JsonNode =
  let dir = lfGameDir()
  for f in lfOnlineList(dir):
    if f.file == file or f.name == file:
      var st = loadLfStore()
      st["active"] = %*{"file": f.file, "name": f.name}
      saveLfStore(st)
      return lfStatus()
  %*{"error": "filter-missing"}

proc lfView*(): JsonNode =
  let st = loadLfStore()
  let dir = lfGameDir()
  if dir.len == 0: return %*{"error": "no-game-folder"}
  let actNode = st{"active"}
  if actNode == nil or actNode.kind != JObject: return %*{"error": "no-filter"}
  let af = actNode{"file"}.getStr("")
  let an = actNode{"name"}.getStr("")
  var targetPath = ""
  var metaName = an
  var metaVer = ""
  var metaStrict = ""
  var metaStyle = ""
  for f in lfOnlineList(dir):
    if f.file == af or f.name == an:
      targetPath = f.path; metaName = f.name; metaVer = f.version; metaStrict = f.strictness; metaStyle = f.style
      break
  if targetPath.len == 0 or not fileExists(targetPath):
    return %*{"error": "filter-missing"}
  let text = try: readFile(targetPath) except CatchableError: ""
  var blocks = parseFilterBlocks(text)
  var intentsArr = newJArray()
  if st{"intents"} != nil and st{"intents"}.hasKey(metaName) and st["intents"][metaName].kind == JArray:
    intentsArr = st["intents"][metaName]
  var unresolved = newJArray()
  for idx in 0 ..< intentsArr.len:
    if not applySingleIntent(blocks, intentsArr[idx]):
      unresolved.add(%*{"index": idx, "reason": "block-not-found"})
  var catOrder: seq[string]
  var catMap = initTable[string, JsonNode]()
  var untagged = 0
  for order, blk in blocks:
    if blk.tagType.len == 0:
      inc untagged
      continue
    let catId = blk.tagType.split("->")[0]
    if catId notin catMap:
      catOrder.add(catId)
      catMap[catId] = newJArray()
    var bases = newJArray()
    var exactBases = false
    var classes = newJArray()
    var thresholds = newJArray()
    for c in blk.conditions:
      if c.key == "BaseType":
        if c.op == "==": exactBases = true
        for v in c.values: bases.add(%v)
      elif c.key == "Class":
        for v in c.values: classes.add(%v)
      elif c.values.len == 1 and c.values[0].allCharsInSet({'0'..'9'}):
        try: thresholds.add(%*{"key": c.key, "op": c.op, "value": parseInt(c.values[0])})
        except CatchableError: discard
    catMap[catId].add(%*{
      "order": order,
      "type": blk.tagType,
      "tier": blk.tagTier,
      "visibility": blk.visibility,
      "enabled": blk.enabled,
      "editable": (not blk.fragile),
      "bases": bases,
      "exactBases": exactBases,
      "classes": classes,
      "thresholds": thresholds,
      "style": styleToJson(blk),
      "hasContinue": blk.hasContinue,
    })
  var catsArr = newJArray()
  for cid in catOrder:
    catsArr.add(%*{"id": cid, "tiers": catMap[cid]})
  %*{
    "name": metaName,
    "version": metaVer,
    "strictness": metaStrict,
    "style": metaStyle,
    "categories": catsArr,
    "untagged": untagged,
    "intents": intentsArr,
    "unresolved": unresolved,
  }

proc lfEdit*(raw: JsonNode): JsonNode =
  var st = loadLfStore()
  let actNode = st{"active"}
  if actNode == nil or actNode.kind != JObject: return %*{"error": "no-filter"}
  let an = actNode{"name"}.getStr("")
  if not st.hasKey("intents") or st["intents"].kind != JObject:
    st["intents"] = newJObject()
  if not st["intents"].hasKey(an) or st["intents"][an].kind != JArray:
    st["intents"][an] = newJArray()
  let items = if raw.kind == JArray: raw.elems else: @[raw]
  for it in items:
    if it != nil and it.kind == JObject and st["intents"][an].len < LfMaxIntents:
      st["intents"][an].add(it)
  saveLfStore(st)
  lfView()

proc lfUndo*(idx: int): JsonNode =
  var st = loadLfStore()
  let actNode = st{"active"}
  if actNode == nil or actNode.kind != JObject: return %*{"error": "no-filter"}
  let an = actNode{"name"}.getStr("")
  if st{"intents"} != nil and st["intents"].hasKey(an) and st["intents"][an].kind == JArray:
    let arr = st["intents"][an]
    if idx >= 0 and idx < arr.len:
      arr.elems.delete(idx)
      saveLfStore(st)
  lfView()

proc lfResetLook*(target: JsonNode): JsonNode =
  var st = loadLfStore()
  let actNode = st{"active"}
  if actNode == nil or actNode.kind != JObject: return %*{"error": "no-filter"}
  let an = actNode{"name"}.getStr("")
  let tType = target{"type"}.getStr("")
  let tTier = target{"tier"}.getStr("")
  if st{"intents"} != nil and st["intents"].hasKey(an) and st["intents"][an].kind == JArray:
    var kept = newJArray()
    for it in st["intents"][an]:
      let sameT = it{"type"}.getStr(it{"target"}{"type"}.getStr("")) == tType and
                  (tTier.len == 0 or it{"tier"}.getStr(it{"target"}{"tier"}.getStr("")) == tTier)
      if not sameT: kept.add(it)
    st["intents"][an] = kept
    saveLfStore(st)
  lfView()

proc lfReset*(categories: JsonNode): JsonNode =
  var st = loadLfStore()
  let actNode = st{"active"}
  if actNode == nil or actNode.kind != JObject: return %*{"error": "no-filter"}
  let an = actNode{"name"}.getStr("")
  if categories == nil or categories.kind != JArray or categories.len == 0:
    st["intents"][an] = newJArray()
  else:
    var cats: seq[string]
    for c in categories: cats.add(c.getStr(""))
    var kept = newJArray()
    if st{"intents"} != nil and st["intents"].hasKey(an) and st["intents"][an].kind == JArray:
      for it in st["intents"][an]:
        let catId = it{"type"}.getStr(it{"target"}{"type"}.getStr("")).split("->")[0]
        if catId notin cats: kept.add(it)
    st["intents"][an] = kept
  saveLfStore(st)
  lfView()

proc lfApply*(sendToGame: bool): JsonNode =
  var st = loadLfStore()
  let dir = lfGameDir()
  if dir.len == 0: return %*{"error": "no-game-folder"}
  let actNode = st{"active"}
  if actNode == nil or actNode.kind != JObject: return %*{"error": "no-filter"}
  let af = actNode{"file"}.getStr("")
  let an = actNode{"name"}.getStr("")
  var srcPath = ""
  var srcMtime = 0'i64
  for f in lfOnlineList(dir):
    if f.file == af or f.name == an:
      srcPath = f.path; srcMtime = f.mtimeMs
      break
  if srcPath.len == 0 or not fileExists(srcPath): return %*{"error": "filter-missing"}
  var blocks = parseFilterBlocks(readFile(srcPath))
  var unresolvedCount = 0
  if st{"intents"} != nil and st["intents"].hasKey(an) and st["intents"][an].kind == JArray:
    for it in st["intents"][an]:
      if not applySingleIntent(blocks, it): inc unresolvedCount
  let outPath = dir / (LfLocalName & ".filter")
  try:
    if fileExists(outPath): copyFile(outPath, outPath & ".bak")
    writeFile(outPath, serializeBlocks(blocks))
  except CatchableError:
    return %*{"error": "write-failed"}
  if not st.hasKey("applied") or st["applied"].kind != JObject: st["applied"] = newJObject()
  st["applied"][an] = %*{"at": int64(epochTime() * 1000.0), "mtime": srcMtime}
  saveLfStore(st)
  let cmd = "/itemfilter " & LfLocalName
  var sent = false
  if sendToGame and isPoe2Focused():
    sent = sendChatLine(cmd)
  %*{"written": true, "sent": sent, "unresolved": unresolvedCount, "command": cmd}

proc lfFetchUpdate*(sendToGame: bool): JsonNode =
  let st = loadLfStore()
  let actNode = st{"active"}
  if actNode == nil or actNode.kind != JObject: return %*{"error": "no-filter"}
  let an = actNode{"name"}.getStr("").replace("\n", "").replace("\r", "")
  let cmd = "/itemfilter " & an
  var sent = false
  if sendToGame and isPoe2Focused():
    sent = sendChatLine(cmd)
  %*{"sent": sent, "command": cmd}

proc lfSounds*(): JsonNode =
  var list = newJArray()
  for id in 1 .. 16:
    list.add(%*{"id": id, "label": "Som " & $id})
  var custom = newJArray()
  let dir = lfGameDir()
  if dir.len > 0 and dirExists(dir):
    for kind, p in walkDir(dir):
      if kind == pcFile and (p.toLowerAscii().endsWith(".mp3") or p.toLowerAscii().endsWith(".wav")):
        custom.add(%extractFilename(p))
  %*{"builtin": list, "custom": custom}

proc lfPlaySound*(pick: JsonNode): JsonNode =
  let file = if pick.kind == JObject: pick{"file"}.getStr("") else: ""
  if file.len > 0:
    let dir = lfGameDir()
    let full = dir / extractFilename(file)
    if fileExists(full) and full.toLowerAscii().endsWith(".wav"):
      discard PlaySoundW(newWideCString(full), nil, SND_FILENAME or SND_ASYNC or SND_NODEFAULT)
      return %*{"ok": true}
  let sid = if pick.kind == JObject: clamp(pick{"id"}.getInt(1), 1, 16) else: 1
  discard Beep(DWORD(420 + sid * 45), 90)
  %*{"ok": true}
