## Pure-Nim parser for Lua data tables (`return { ... }`, e.g. PoB2 `tree.lua`)
## plus trimmed PoB2 tree & anoint loader mirroring main/src/pob/lua-table.cjs and pob2-data.cjs.

import std/[os, strutils, json, tables, times, algorithm]

const
  MaxTreeBytes = 64 * 1024 * 1024

type
  LuaParser = object
    src: string
    i: int

  CacheEntry = object
    stamp: string
    data: JsonNode

var
  gTreeCache = initTable[string, CacheEntry]()
  gAnointsCache = initTable[string, CacheEntry]()

proc fail(p: LuaParser, msg: string) {.noreturn.} =
  raise newException(ValueError, "lua table: " & msg & " at " & $p.i)

proc matchLongOpen(p: LuaParser, at: int): int =
  ## Returns length of `[=*[` opening delimiter, or 0 if not present.
  if at >= p.src.len or p.src[at] != '[': return 0
  var j = at + 1
  while j < p.src.len and p.src[j] == '=': inc j
  if j < p.src.len and p.src[j] == '[': return j - at + 1
  0

proc skip(p: var LuaParser) =
  while p.i < p.src.len:
    let c = p.src[p.i]
    if c in {' ', '\t', '\n', '\r'}:
      inc p.i
    elif c == '-' and p.i + 1 < p.src.len and p.src[p.i + 1] == '-':
      let openLen = p.matchLongOpen(p.i + 2)
      if openLen > 0:
        let eqCount = openLen - 2
        let closePat = "]" & repeat("=", eqCount) & "]"
        let endPos = p.src.find(closePat, p.i + 2 + openLen)
        p.i = if endPos < 0: p.src.len else: endPos + closePat.len
      else:
        let nl = p.src.find('\n', p.i)
        p.i = if nl < 0: p.src.len else: nl + 1
    else:
      break

proc encodeUtf8Rune(cp: int): string =
  if cp <= 0x7F:
    result.add(chr(cp))
  elif cp <= 0x7FF:
    result.add(chr(0xC0 or (cp shr 6)))
    result.add(chr(0x80 or (cp and 0x3F)))
  elif cp <= 0xFFFF:
    result.add(chr(0xE0 or (cp shr 12)))
    result.add(chr(0x80 or ((cp shr 6) and 0x3F)))
    result.add(chr(0x80 or (cp and 0x3F)))
  elif cp <= 0x10FFFF:
    result.add(chr(0xF0 or (cp shr 18)))
    result.add(chr(0x80 or ((cp shr 12) and 0x3F)))
    result.add(chr(0x80 or ((cp shr 6) and 0x3F)))
    result.add(chr(0x80 or (cp and 0x3F)))

proc parseStr(p: var LuaParser): string =
  let q = p.src[p.i]
  inc p.i
  while p.i < p.src.len:
    let c = p.src[p.i]
    inc p.i
    if c == q:
      return result
    if c != '\\':
      result.add(c)
      continue
    if p.i >= p.src.len:
      p.fail("unterminated escape")
    let e = p.src[p.i]
    inc p.i
    case e
    of 'n': result.add('\n')
    of 't': result.add('\t')
    of 'r': result.add('\r')
    of 'a': result.add('\a')
    of 'b': result.add('\b')
    of 'f': result.add('\f')
    of 'v': result.add('\v')
    of '\\': result.add('\\')
    of '"': result.add('"')
    of '\'': result.add('\'')
    of '\n': result.add('\n')
    of '\r':
      result.add('\n')
      if p.i < p.src.len and p.src[p.i] == '\n': inc p.i
    of 'z':
      while p.i < p.src.len and p.src[p.i] in {' ', '\t', '\r', '\n', '\f', '\v'}:
        inc p.i
    of 'x':
      if p.i + 1 < p.src.len:
        try:
          let v = parseHexInt(p.src[p.i .. p.i + 1])
          result.add(chr(v and 0xFF))
          p.i += 2
        except ValueError:
          p.fail("bad \\x escape")
      else:
        p.fail("truncated \\x escape")
    of 'u':
      if p.i < p.src.len and p.src[p.i] == '{':
        let endB = p.src.find('}', p.i + 1)
        if endB < 0: p.fail("bad \\u escape")
        try:
          let cp = parseHexInt(p.src[p.i + 1 ..< endB])
          if cp < 0 or cp > 0x10FFFF: p.fail("bad \\u codepoint")
          result.add(encodeUtf8Rune(cp))
          p.i = endB + 1
        except ValueError:
          p.fail("bad \\u escape")
      else:
        p.fail("bad \\u escape")
    of '0'..'9':
      var digits = $e
      for _ in 0 ..< 2:
        if p.i < p.src.len and p.src[p.i] in {'0'..'9'}:
          digits.add(p.src[p.i])
          inc p.i
        else:
          break
      result.add(chr(parseInt(digits) and 0xFF))
    else:
      result.add(e)
  p.fail("unterminated string")

proc parseLongStr(p: var LuaParser): string =
  let openLen = p.matchLongOpen(p.i)
  let eqCount = openLen - 2
  let closePat = "]" & repeat("=", eqCount) & "]"
  var startPos = p.i + openLen
  let endPos = p.src.find(closePat, startPos)
  if endPos < 0:
    p.fail("unterminated long string")
  if startPos < endPos and p.src[startPos] == '\n':
    inc startPos
  elif startPos + 1 < endPos and p.src[startPos] == '\r' and p.src[startPos + 1] == '\n':
    startPos += 2
  p.i = endPos + closePat.len
  p.src[startPos ..< endPos]

proc parseNum(p: var LuaParser): JsonNode =
  let start = p.i
  if p.i < p.src.len and p.src[p.i] == '-': inc p.i
  if p.i + 1 < p.src.len and p.src[p.i] == '0' and p.src[p.i + 1] in {'x', 'X'}:
    p.i += 2
    while p.i < p.src.len and p.src[p.i] in {'0'..'9', 'a'..'f', 'A'..'F'}: inc p.i
    let raw = p.src[start ..< p.i]
    let neg = raw.startsWith("-")
    let hexBody = if neg: raw[1 .. ^1] else: raw
    let val = parseHexInt(hexBody)
    return %(if neg: -val else: val)
  var isFloat = false
  while p.i < p.src.len and p.src[p.i] in {'0'..'9'}: inc p.i
  if p.i < p.src.len and p.src[p.i] == '.':
    isFloat = true
    inc p.i
    while p.i < p.src.len and p.src[p.i] in {'0'..'9'}: inc p.i
  if p.i < p.src.len and p.src[p.i] in {'e', 'E'}:
    isFloat = true
    inc p.i
    if p.i < p.src.len and p.src[p.i] in {'+', '-'}: inc p.i
    while p.i < p.src.len and p.src[p.i] in {'0'..'9'}: inc p.i
  let raw = p.src[start ..< p.i]
  if raw.len == 0 or raw == "-" or raw == ".":
    p.fail("bad number")
  if isFloat:
    %parseFloat(raw)
  else:
    try: %parseBiggestInt(raw)
    except ValueError: %parseFloat(raw)

proc parseValue(p: var LuaParser): JsonNode

proc parseKey(p: var LuaParser): tuple[hasKey: bool, key: JsonNode] =
  if p.i < p.src.len and p.src[p.i] == '[' and p.matchLongOpen(p.i) == 0:
    inc p.i
    let k = p.parseValue()
    p.skip()
    if p.i >= p.src.len or p.src[p.i] != ']': p.fail("expected ]")
    inc p.i
    p.skip()
    if p.i >= p.src.len or p.src[p.i] != '=': p.fail("expected =")
    inc p.i
    return (true, k)
  if p.i < p.src.len and p.src[p.i] in {'A'..'Z', 'a'..'z', '_'}:
    var j = p.i + 1
    while j < p.src.len and p.src[j] in {'A'..'Z', 'a'..'z', '0'..'9', '_'}: inc j
    let name = p.src[p.i ..< j]
    var k = j
    while k < p.src.len and p.src[k] in {' ', '\t', '\r', '\n'}: inc k
    if k < p.src.len and p.src[k] == '=' and (k + 1 >= p.src.len or p.src[k + 1] != '='):
      p.i = k + 1
      return (true, %name)
  (false, nil)

proc parseTable(p: var LuaParser): JsonNode =
  inc p.i # '{'
  var entries: seq[tuple[isInt: bool, intKey: int, strKey: string, val: JsonNode]] = @[]
  var nextIdx = 1
  while true:
    p.skip()
    if p.i >= p.src.len:
      p.fail("unterminated table")
    if p.src[p.i] == '}':
      inc p.i
      break
    let pk = p.parseKey()
    let val = p.parseValue()
    if pk.hasKey:
      if pk.key.kind == JInt:
        entries.add((true, pk.key.getInt(), "", val))
      elif pk.key.kind == JString:
        entries.add((false, 0, pk.key.getStr(), val))
      else:
        entries.add((false, 0, $pk.key, val))
    else:
      entries.add((true, nextIdx, "", val))
      inc nextIdx
    p.skip()
    if p.i < p.src.len and p.src[p.i] in {',', ';'}:
      inc p.i

  if entries.len == 0:
    return newJArray()

  var sequential = true
  var allPosInts = true
  var maxInt = 0
  for idx, e in entries:
    if not e.isInt or e.intKey <= 0:
      sequential = false
      allPosInts = false
    else:
      if e.intKey != idx + 1: sequential = false
      if e.intKey > maxInt: maxInt = e.intKey

  if sequential:
    result = newJArray()
    for e in entries: result.add(e.val)
    return

  if allPosInts and maxInt <= entries.len * 2:
    result = newJArray()
    var arr = newSeq[JsonNode](maxInt)
    for e in entries:
      arr[e.intKey - 1] = e.val
    for item in arr:
      result.add(if item == nil: newJNull() else: item)
    return

  result = newJObject()
  for e in entries:
    let k = if e.isInt: $e.intKey else: e.strKey
    result[k] = e.val

proc parseValue(p: var LuaParser): JsonNode =
  p.skip()
  if p.i >= p.src.len:
    p.fail("unexpected end of input")
  let c = p.src[p.i]
  if c == '{': return p.parseTable()
  if c == '"' or c == '\'': return %p.parseStr()
  if c == '[' and p.matchLongOpen(p.i) > 0: return %p.parseLongStr()
  if c == '-' or c == '.' or c in {'0'..'9'}: return p.parseNum()
  if c in {'A'..'Z', 'a'..'z', '_'}:
    let start = p.i
    while p.i < p.src.len and p.src[p.i] in {'A'..'Z', 'a'..'z', '0'..'9', '_'}: inc p.i
    let word = p.src[start ..< p.i]
    if word == "true": return %true
    if word == "false": return %false
    if word == "nil": return newJNull()
  p.fail("unexpected value")

proc parseLuaTable*(text: string): JsonNode =
  var p = LuaParser(src: text, i: 0)
  p.skip()
  if not p.src.continuesWith("return", p.i):
    p.fail("expected return")
  p.i += 6
  result = p.parseValue()
  p.skip()
  if p.i < p.src.len:
    p.fail("trailing data")

proc isTreeVersionDir(name: string): bool =
  let parts = name.split('_')
  if parts.len != 2: return false
  if parts[0].len == 0 or parts[1].len == 0: return false
  for ch in parts[0]:
    if ch notin {'0'..'9'}: return false
  for ch in parts[1]:
    if ch notin {'0'..'9'}: return false
  true

proc versionTuple(v: string): tuple[a, b: int] =
  let parts = v.split('_')
  if parts.len == 2:
    try: return (parseInt(parts[0]), parseInt(parts[1]))
    except ValueError: discard
  (0, 0)

proc findTreeFile(dir: string): string =
  for nm in ["tree.json", "tree.lua"]:
    let fp = dir / nm
    if fileExists(fp): return fp
  ""

proc resolveProgramDir(pobDir: string): string =
  if pobDir.len == 0: return ""
  if dirExists(pobDir / "TreeData"): return pobDir
  if dirExists(pobDir / "src" / "TreeData"): return pobDir / "src"
  ""

proc listTreeVersions*(programDir: string): seq[string] =
  let td = programDir / "TreeData"
  if not dirExists(td): return @[]
  for kind, path in walkDir(td):
    if kind == pcDir:
      let nm = extractFilename(path)
      if isTreeVersionDir(nm) and findTreeFile(path).len > 0:
        result.add(nm)
  result.sort(proc(x, y: string): int =
    let tx = versionTuple(x)
    let ty = versionTuple(y)
    result = cmp(ty.a, tx.a)
    if result == 0: result = cmp(ty.b, tx.b)
  )

proc readRawTree(programDir, version: string): JsonNode =
  let fp = findTreeFile(programDir / "TreeData" / version)
  if fp.len == 0:
    raise newException(IOError, "no tree data for " & version)
  let sz = getFileSize(fp)
  if sz > MaxTreeBytes:
    raise newException(IOError, "tree file too large: " & extractFilename(fp))
  let text = readFile(fp)
  if fp.endsWith(".lua"): parseLuaTable(text)
  else: parseJson(text)

proc treeFileStamp(programDir, version: string): string =
  let fp = findTreeFile(programDir / "TreeData" / version)
  if fp.len == 0: return version & "|none"
  try:
    let sz = getFileSize(fp)
    let mt = toUnix(getLastModificationTime(fp))
    version & "|" & $sz & "|" & $mt
  except CatchableError:
    version & "|0|0"

proc trimTree(tree: JsonNode, version: string): JsonNode =
  var nodes = newJObject()
  var startNodes = initTable[string, int]()
  let rawNodes = tree{"nodes"}
  if rawNodes != nil:
    template processNode(n: JsonNode) =
      if n != nil and n.kind == JObject and n.hasKey("skill") and n["skill"].kind in {JInt, JFloat}:
        let id = n["skill"].getInt()
        var conns = newJArray()
        if n.hasKey("connections") and n["connections"].kind == JArray:
          for c in n["connections"]:
            if c.kind == JObject and c.hasKey("id"):
              conns.add(%*{"id": c["id"].getInt(), "orbit": c{"orbit"}.getInt(0)})
        var outN = %*{
          "id": id,
          "group": if n.hasKey("group"): n["group"] else: newJNull(),
          "orbit": n{"orbit"}.getInt(0),
          "orbitIndex": n{"orbitIndex"}.getInt(0),
          "connections": conns,
          "name": n{"name"}.getStr(""),
        }
        if n{"isNotable"}.getBool(false): outN["notable"] = %true
        if n{"isKeystone"}.getBool(false): outN["keystone"] = %true
        if n{"isJewelSocket"}.getBool(false): outN["jewel"] = %true
        if n{"isAttribute"}.getBool(false): outN["attribute"] = %true
        if n{"isOnlyImage"}.getBool(false): outN["onlyImage"] = %true
        let asc = n{"ascendancyName"}.getStr("")
        if asc.len > 0: outN["ascendancy"] = %asc
        if n{"isAscendancyStart"}.getBool(false): outN["ascendancyStart"] = %true
        if n.hasKey("classesStart") and n["classesStart"].kind == JArray:
          outN["classesStart"] = n["classesStart"]
          for cs in n["classesStart"]:
            if cs.kind == JString: startNodes[cs.getStr()] = id
        nodes[$id] = outN
    if rawNodes.kind == JObject:
      for _, n in rawNodes: processNode(n)
    elif rawNodes.kind == JArray:
      for n in rawNodes: processNode(n)

  var groups = newJObject()
  let rawGroups = tree{"groups"}
  if rawGroups != nil:
    if rawGroups.kind == JArray:
      for i, g in rawGroups.elems:
        if g.kind == JObject:
          groups[$(i + 1)] = %*{"x": g{"x"}.getFloat(0.0), "y": g{"y"}.getFloat(0.0)}
    elif rawGroups.kind == JObject:
      for id, g in rawGroups:
        if g.kind == JObject:
          groups[id] = %*{"x": g{"x"}.getFloat(0.0), "y": g{"y"}.getFloat(0.0)}

  var classes = newJArray()
  if tree.hasKey("classes") and tree["classes"].kind == JArray:
    for c in tree["classes"]:
      if c.kind != JObject: continue
      let nm = c{"name"}.getStr("")
      var ascs = newJArray()
      if c.hasKey("ascendancies") and c["ascendancies"].kind == JArray:
        for a in c["ascendancies"]:
          if a.kind == JObject:
            ascs.add(%*{"id": a{"id"}.getStr(""), "name": a{"name"}.getStr("")})
      classes.add(%*{
        "id": c{"integerId"}.getInt(0),
        "name": nm,
        "startNode": if nm in startNodes: %startNodes[nm] else: newJNull(),
        "ascendancies": ascs,
      })

  let k = tree{"constants"}
  let orbitRadii = if k != nil and k.hasKey("orbitRadii"): k["orbitRadii"] else: newJArray()
  let skillsPerOrbit = if k != nil and k.hasKey("skillsPerOrbit"): k["skillsPerOrbit"] else: newJArray()

  %*{
    "version": version,
    "bounds": {
      "minX": tree{"min_x"}.getFloat(0.0),
      "minY": tree{"min_y"}.getFloat(0.0),
      "maxX": tree{"max_x"}.getFloat(0.0),
      "maxY": tree{"max_y"}.getFloat(0.0),
    },
    "constants": {
      "orbitRadii": orbitRadii,
      "skillsPerOrbit": skillsPerOrbit,
    },
    "classes": classes,
    "groups": groups,
    "nodes": nodes,
  }

proc loadTrimmedPob2Tree*(pobDir, version: string): JsonNode =
  let program = resolveProgramDir(pobDir)
  if program.len == 0:
    return %*{"ok": false, "code": "POB2_MISSING", "error": "Path of Building 2 not found."}
  let versions = listTreeVersions(program)
  if versions.len == 0:
    return %*{"ok": false, "code": "POB2_NO_TREE", "error": "No passive tree data in Path of Building 2."}
  let v = if version.len > 0 and version in versions: version else: versions[0]
  try:
    let key = program & "|tree|" & v
    let stamp = treeFileStamp(program, v)
    if key notin gTreeCache or gTreeCache[key].stamp != stamp:
      let trimmed = trimTree(readRawTree(program, v), v)
      gTreeCache[key] = CacheEntry(stamp: stamp, data: trimmed)
    var data = copy(gTreeCache[key].data)
    var vArr = newJArray()
    for ver in versions: vArr.add(%ver)
    data["versions"] = vArr
    return %*{"ok": true, "data": data}
  except CatchableError as e:
    return %*{"ok": false, "code": "POB2_READ_FAILED", "error": e.msg}

proc recipesOf(tree: JsonNode): seq[JsonNode] =
  let rawNodes = tree{"nodes"}
  if rawNodes == nil: return @[]
  template addIfRecipe(n: JsonNode) =
    if n != nil and n.kind == JObject and n.hasKey("recipe") and n["recipe"].kind == JArray and n["recipe"].len == 3:
      var stats = newJArray()
      if n.hasKey("stats") and n["stats"].kind == JArray:
        for s in n["stats"]: stats.add(%s.getStr(""))
      var rec = newJArray()
      for r in n["recipe"]: rec.add(%r.getStr(""))
      result.add(%*{
        "id": n{"skill"}.getInt(0),
        "name": n{"name"}.getStr(""),
        "stats": stats,
        "recipe": rec,
      })
  if rawNodes.kind == JObject:
    for _, n in rawNodes: addIfRecipe(n)
  elif rawNodes.kind == JArray:
    for n in rawNodes: addIfRecipe(n)
  result.sort(proc(a, b: JsonNode): int = cmp(a{"name"}.getStr(""), b{"name"}.getStr("")))

proc loadPob2Anoints*(pobDir: string): JsonNode =
  let program = resolveProgramDir(pobDir)
  if program.len == 0:
    return %*{"ok": false, "code": "POB2_MISSING", "error": "Path of Building 2 not found."}
  let versions = listTreeVersions(program)
  if versions.len == 0:
    return %*{"ok": false, "code": "POB2_NO_TREE", "error": "No passive tree data in Path of Building 2."}
  try:
    let key = program & "|anoints"
    let stamp = treeFileStamp(program, versions[0])
    if key notin gAnointsCache or gAnointsCache[key].stamp != stamp:
      var foundVer = versions[0]
      var foundArr = newJArray()
      for v in versions:
        try:
          let recs = recipesOf(readRawTree(program, v))
          if recs.len > 0:
            foundVer = v
            for r in recs: foundArr.add(r)
            break
        except CatchableError:
          continue
      gAnointsCache[key] = CacheEntry(stamp: stamp, data: %*{"version": foundVer, "recipes": foundArr})
    return %*{"ok": true, "data": gAnointsCache[key].data}
  except CatchableError as e:
    return %*{"ok": false, "code": "POB2_READ_FAILED", "error": e.msg}
