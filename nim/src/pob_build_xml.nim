## PoB2 export-code importer (base64url + zlib, raw XML, pobb.in/raw)
## and XML build data parser mirroring main/src/pob/pob-import.cjs and pob-build-data.cjs.

import std/[os, strutils, json, times, tables]
import win32, inflate_pure

const
  MaxPobbinBytes = 5 * 1024 * 1024
  MaxImportXmlBytes = 20 * 1024 * 1024

proc decodeXmlEntities*(s: string): string =
  result = s.replace("&quot;", "\"")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&amp;", "&")

proc isPobXml*(xml: string): bool =
  let s = xml.strip()
  var body = s
  if body.startsWith("<?xml"):
    let close = body.find("?>")
    if close >= 0: body = body[close + 2 .. ^1].strip()
  body.startsWith("<PathOfBuilding")

proc decodePobExportCode*(code: string): string =
  let raw = base64UrlDecode(code)
  inflateZlib(raw, MaxImportXmlBytes)

proc parseAttrs(attrText: string): Table[string, string] =
  result = initTable[string, string]()
  var i = 0
  let n = attrText.len
  while i < n:
    while i < n and attrText[i] in {' ', '\t', '\r', '\n', '/'}: inc i
    if i >= n: break
    let kStart = i
    while i < n and attrText[i] in {'A'..'Z', 'a'..'z', '0'..'9', '_', ':', '-'}: inc i
    let key = attrText[kStart ..< i]
    if key.len == 0:
      inc i
      continue
    while i < n and attrText[i] in {' ', '\t', '\r', '\n'}: inc i
    if i >= n or attrText[i] != '=': continue
    inc i
    while i < n and attrText[i] in {' ', '\t', '\r', '\n'}: inc i
    if i >= n: break
    let q = attrText[i]
    if q == '"' or q == '\'':
      inc i
      let vStart = i
      while i < n and attrText[i] != q: inc i
      result[key] = decodeXmlEntities(attrText[vStart ..< i])
      if i < n: inc i

type
  XmlTag = object
    attrs: Table[string, string]
    body: string

proc findTags(xml, tag: string): seq[XmlTag] =
  let openPat = "<" & tag
  let closePat = "</" & tag & ">"
  var pos = 0
  while pos < xml.len:
    let idx = xml.find(openPat, pos)
    if idx < 0: break
    let afterName = idx + openPat.len
    if afterName >= xml.len or xml[afterName] notin {' ', '\t', '\r', '\n', '>', '/'}:
      pos = afterName
      continue
    let gt = xml.find('>', afterName)
    if gt < 0: break
    var selfClose = false
    var attrEnd = gt
    if gt > afterName and xml[gt - 1] == '/':
      selfClose = true
      attrEnd = gt - 1
    let attrs = parseAttrs(xml[afterName ..< attrEnd])
    if selfClose:
      result.add(XmlTag(attrs: attrs, body: ""))
      pos = gt + 1
    else:
      let endIdx = xml.find(closePat, gt + 1)
      if endIdx < 0:
        break
      result.add(XmlTag(attrs: attrs, body: xml[gt + 1 ..< endIdx]))
      pos = endIdx + closePat.len

proc parseNodeIds(raw: string): JsonNode =
  result = newJArray()
  for part in raw.split(','):
    let s = part.strip()
    if s.len == 0: continue
    try:
      let v = parseInt(s)
      if v > 0: result.add(%v)
    except ValueError:
      discard

proc parseBuildMetaFromXml*(xml: string): JsonNode =
  let builds = findTags(xml, "Build")
  var cls, asc, lvl, msg, tv = ""
  if builds.len > 0:
    let a = builds[0].attrs
    cls = a.getOrDefault("className", "")
    asc = a.getOrDefault("ascendClassName", "")
    lvl = a.getOrDefault("level", "")
    msg = a.getOrDefault("mainSocketGroup", "")
    tv = a.getOrDefault("targetVersion", "")
  let displayCls = if asc.len > 0 and asc.toLowerAscii() != "none": asc else: cls
  var parts: seq[string] = @[]
  if displayCls.len > 0: parts.add(displayCls)
  if lvl.len > 0: parts.add("Lv " & lvl)
  let sug = if parts.len > 0: parts.join(" · ") else: "Imported PoB2 Build"
  %*{
    "className": cls,
    "ascendClassName": if asc.toLowerAscii() == "none": "" else: asc,
    "level": lvl,
    "mainSocketGroup": msg,
    "targetVersion": tv,
    "suggestedName": sug,
  }

proc parseBuildDataXml*(xml: string): JsonNode =
  let metaRaw = parseBuildMetaFromXml(xml)
  var lvNum = 0
  try:
    let ls = metaRaw{"level"}.getStr("")
    if ls.len > 0: lvNum = parseInt(ls)
  except ValueError:
    discard
  let meta = %*{
    "className": metaRaw{"className"}.getStr(""),
    "ascendClassName": metaRaw{"ascendClassName"}.getStr(""),
    "level": lvNum,
    "targetVersion": metaRaw{"targetVersion"}.getStr(""),
  }

  var skillSets = newJArray()
  let skillsBlocks = findTags(xml, "Skills")
  if skillsBlocks.len > 0:
    let sb = skillsBlocks[0]
    let activeId = try: parseInt(sb.attrs.getOrDefault("activeSkillSet", "1")) except ValueError: 1
    let sets = findTags(sb.body, "SkillSet")
    var rawSets: seq[tuple[id: int, title, body: string]] = @[]
    if sets.len > 0:
      for i, s in sets:
        let sid = try: parseInt(s.attrs.getOrDefault("id", $(i + 1))) except ValueError: i + 1
        rawSets.add((sid, s.attrs.getOrDefault("title", ""), s.body))
    else:
      rawSets.add((1, "", sb.body))
    for rs in rawSets:
      var groups = newJArray()
      for sk in findTags(rs.body, "Skill"):
        var gems = newJArray()
        for g in findTags(sk.body, "Gem"):
          let ga = g.attrs
          let gemId = ga.getOrDefault("gemId", "")
          let skillId = ga.getOrDefault("skillId", "")
          let isSup = ("supportgem" in gemId.toLowerAscii()) or skillId.startsWith("Support")
          let enabled = if "enabled" in ga: ga["enabled"] == "true" else: true
          let gLvl = if "level" in ga and ga["level"].len > 0:
                       try: %parseInt(ga["level"]) except ValueError: newJNull()
                     else: newJNull()
          let gQual = try: parseInt(ga.getOrDefault("quality", "0")) except ValueError: 0
          gems.add(%*{
            "name": ga.getOrDefault("nameSpec", ""),
            "support": isSup,
            "enabled": enabled,
            "level": gLvl,
            "quality": gQual,
            "gemId": gemId,
          })
        groups.add(%*{
          "label": sk.attrs.getOrDefault("label", ""),
          "enabled": (sk.attrs.getOrDefault("enabled", "") == "true") or (sk.attrs.getOrDefault("active", "") == "true"),
          "slot": sk.attrs.getOrDefault("slot", ""),
          "source": sk.attrs.getOrDefault("source", ""),
          "gems": gems,
        })
      skillSets.add(%*{
        "id": rs.id,
        "title": rs.title,
        "active": rs.id == activeId,
        "groups": groups,
      })

  var treeSpecs = newJArray()
  let treeBlocks = findTags(xml, "Tree")
  if treeBlocks.len > 0:
    let tb = treeBlocks[0]
    let activeSpec = try: parseInt(tb.attrs.getOrDefault("activeSpec", "1")) except ValueError: 1
    let specs = findTags(tb.body, "Spec")
    for i, sp in specs:
      let a = sp.attrs
      let clsId = try: parseInt(a.getOrDefault("classId", "0")) except ValueError: 0
      let ascId = try: parseInt(a.getOrDefault("ascendClassId", "0")) except ValueError: 0
      var specObj = %*{
        "id": i + 1,
        "title": a.getOrDefault("title", ""),
        "active": (i + 1) == activeSpec,
        "treeVersion": a.getOrDefault("treeVersion", ""),
        "classId": clsId,
        "ascendClassId": ascId,
        "nodes": parseNodeIds(a.getOrDefault("nodes", "")),
      }
      let ws1 = findTags(sp.body, "WeaponSet1")
      if ws1.len > 0:
        let s1 = parseNodeIds(ws1[0].attrs.getOrDefault("nodes", ""))
        if s1.len > 0: specObj["set1"] = s1
      let ws2 = findTags(sp.body, "WeaponSet2")
      if ws2.len > 0:
        let s2 = parseNodeIds(ws2[0].attrs.getOrDefault("nodes", ""))
        if s2.len > 0: specObj["set2"] = s2
      let attrOv = findTags(sp.body, "AttributeOverride")
      if attrOv.len > 0:
        let oa = attrOv[0].attrs
        let strN = parseNodeIds(oa.getOrDefault("strNodes", ""))
        let dexN = parseNodeIds(oa.getOrDefault("dexNodes", ""))
        let intN = parseNodeIds(oa.getOrDefault("intNodes", ""))
        if strN.len > 0: specObj["str"] = strN
        if dexN.len > 0: specObj["dex"] = dexN
        if intN.len > 0: specObj["int"] = intN
      treeSpecs.add(specObj)

  %*{"meta": meta, "skillSets": skillSets, "treeSpecs": treeSpecs}

proc fetchPobbinRaw*(rawUrl: string): string =
  let u = rawUrl.strip()
  if not u.startsWith("https://"):
    raise newException(ValueError, "Only https://pobb.in URLs are supported")
  let rest = u[8 .. ^1]
  let slash = rest.find('/')
  if slash < 0:
    raise newException(ValueError, "Missing build ID in pobb.in URL")
  let host = rest[0 ..< slash].toLowerAscii()
  if host notin ["pobb.in", "www.pobb.in"]:
    raise newException(ValueError, "Host '" & host & "' is not allowed; expected pobb.in")
  var cleanPath = rest[slash .. ^1].strip(chars = {'/'})
  let qPos = cleanPath.find('?')
  if qPos >= 0: cleanPath = cleanPath[0 ..< qPos]
  if cleanPath.len == 0:
    raise newException(ValueError, "Missing build ID in pobb.in URL")
  if not cleanPath.endsWith("/raw"):
    cleanPath &= "/raw"
  let resp = httpRequest("GET", "pobb.in", "/" & cleanPath, "Accept: text/plain\r\n", "", 10000)
  if resp.statusCode != 200:
    raise newException(IOError, "pobb.in responded with HTTP " & $resp.statusCode)
  if resp.body.len > MaxPobbinBytes:
    raise newException(ValueError, "Downloaded pobb.in payload exceeds 5 MB limit")
  resp.body

proc sanitizeProfileId(raw: string): string =
  for ch in raw:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '_', '-'}:
      result.add(ch)
  if result.len == 0:
    result = "build-" & $int64(epochTime() * 1000.0)

proc importPobCodeToDisk*(rawInput, profileId, buildsDir: string): JsonNode =
  let inp = rawInput.strip()
  if inp.len == 0:
    return %*{"ok": false, "code": "INVALID_INPUT", "error": "No PoB2 code, XML, or pobb.in link was provided."}
  try:
    var sourceKind = "code"
    var xmlText = ""
    if inp.startsWith("https://pobb.in") or inp.startsWith("https://www.pobb.in"):
      sourceKind = "pobbin"
      let fetched = fetchPobbinRaw(inp).strip()
      xmlText = if fetched.startsWith("<"): fetched else: decodePobExportCode(fetched)
    elif inp.startsWith("<"):
      sourceKind = "xml"
      xmlText = inp
    else:
      sourceKind = "code"
      xmlText = decodePobExportCode(inp)

    if xmlText.len > MaxImportXmlBytes:
      return %*{"ok": false, "code": "TOO_LARGE", "error": "Build XML exceeds 20 MB limit."}
    if not isPobXml(xmlText):
      return %*{"ok": false, "code": "INVALID_XML", "error": "XML is not a valid PathOfBuilding / PathOfBuilding2 file."}

    let meta = parseBuildMetaFromXml(xmlText)
    let safeId = sanitizeProfileId(profileId)
    createDir(buildsDir)
    let dest = buildsDir / (safeId & ".xml")
    let tmp = buildsDir / (".pob-import-" & safeId & ".tmp")
    writeFile(tmp, xmlText)
    moveFile(tmp, dest)

    return %*{
      "ok": true,
      "data": {
        "profileId": safeId,
        "xml_path": dest,
        "xmlPath": dest,
        "bytes": xmlText.len,
        "source_kind": sourceKind,
        "meta": meta,
      }
    }
  except CatchableError as e:
    return %*{"ok": false, "code": "IMPORT_FAILED", "error": e.msg}
