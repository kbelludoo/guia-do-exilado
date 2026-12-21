## PoB2 character import parity (mirrors main/src/character/character-ipc.cjs,
## import-input.cjs, and import-paste.cjs). Only accepts PoB2 export codes and
## allowlisted paste hosts; writes character.xml atomically.

import std/[os, strutils, json]
import win32, pob_build_xml

const
  MaxCharacterXmlBytes* = 16 * 1024 * 1024
  MaxInputChars* = 4 * 1024 * 1024
  MinPobCodeChars* = 64
  MaxSegmentChars = 100
  CharacterFileName* = "character.xml"

type
  CharacterFetcher* = proc(host, path: string): tuple[ok: bool, status: int, body: string]

  CharacterInputKind* = enum
    cikError
    cikPobCode
    cikPaste

  ClassifiedCharacterInput* = object
    kind*: CharacterInputKind
    code*: string
    errCode*: string
    host*: string
    path*: string

proc isIdChars(s: string): bool =
  if s.len == 0 or s.len > 80: return false
  for ch in s:
    if ch notin {'A'..'Z', 'a'..'z', '0'..'9', '_', '-'}:
      return false
  true

proc isPobCodeChars(s: string): bool =
  if s.len == 0: return false
  for ch in s:
    if ch notin {'A'..'Z', 'a'..'z', '0'..'9', '+', '/', '_', '=', '-'}:
      return false
  true

proc stripWhitespace(s: string): string =
  result = newStringOfCap(s.len)
  for ch in s:
    if ch notin {' ', '\t', '\r', '\n', '\f', '\v'}:
      result.add(ch)

proc looksLikeRawXml(s: string): bool =
  let low = s.toLowerAscii()
  if low.startsWith("<?xml"):
    return low.len == 5 or low[5] in {' ', '\t', '\r', '\n', '?', '>'}
  if low.startsWith("<pathofbuilding"):
    return low.len == 15 or low[15] in {'2', ' ', '\t', '\r', '\n', '>', '/'}
  false

proc percentDecodeSeg(raw: string): tuple[ok: bool, val: string] =
  var s = newStringOfCap(raw.len)
  var i = 0
  while i < raw.len:
    if raw[i] == '%':
      if i + 2 >= raw.len: return (false, "")
      try:
        let code = parseHexInt(raw[i + 1 .. i + 2])
        s.add(chr(code))
        i += 3
        continue
      except CatchableError:
        return (false, "")
    s.add(raw[i])
    inc i
  if s.len == 0 or s == "." or s == ".." or s.len > MaxSegmentChars:
    return (false, "")
  for ch in s:
    if ch == '/' or ch == '\\' or ord(ch) < 0x20:
      return (false, "")
  (true, s)

proc looksLikeBareDomain(s: string): bool =
  let endHost = s.find({'/', '?', '#'})
  let hostPart = if endHost >= 0: s[0 ..< endHost] else: s
  let dot = hostPart.rfind('.')
  if dot <= 0 or dot >= hostPart.len - 2: return false
  let tld = hostPart[dot + 1 .. ^1]
  for ch in tld:
    if ch notin {'A'..'Z', 'a'..'z'}: return false
  for ch in hostPart:
    if ch notin {'A'..'Z', 'a'..'z', '0'..'9', '.', '-', '_'}: return false
  true

proc parseAllowedUrl(text: string): tuple[ok: bool, host: string, segs: seq[string]] =
  var s = text
  let colon = s.find(':')
  let hasScheme = colon > 0 and s[0 ..< colon].len > 0 and
                  s[0].isAlphaAscii() and
                  (block:
                    var ok = true
                    for i in 1 ..< colon:
                      if s[i] notin {'A'..'Z', 'a'..'z', '0'..'9', '+', '.', '-'}:
                        ok = false
                        break
                    ok)
  if hasScheme:
    let scheme = s[0 ..< colon].toLowerAscii()
    if scheme != "https" and scheme != "http":
      return (false, "", @[])
    if colon + 2 >= s.len or s[colon + 1] != '/' or s[colon + 2] != '/':
      return (false, "", @[])
    s = s[colon + 3 .. ^1]
  else:
    if not looksLikeBareDomain(s):
      return (false, "", @[])

  # Strip query and fragment
  let qIdx = s.find({'?', '#'})
  if qIdx >= 0:
    s = s[0 ..< qIdx]

  let slashIdx = s.find('/')
  let authority = if slashIdx >= 0: s[0 ..< slashIdx] else: s
  let pathPart = if slashIdx >= 0: s[slashIdx .. ^1] else: ""

  # Reject userinfo (user:pass@host) and explicit ports
  if '@' in authority or ':' in authority or authority.len == 0:
    return (false, "", @[])

  var host = authority.toLowerAscii()
  if host.startsWith("www."):
    host = host[4 .. ^1]

  var segs: seq[string] = @[]
  for raw in pathPart.split('/'):
    if raw.len == 0: continue
    let dec = percentDecodeSeg(raw)
    if not dec.ok:
      return (false, "", @[])
    segs.add(dec.val)

  (true, host, segs)

proc classifyCharacterInput*(rawInput: string): ClassifiedCharacterInput =
  let text = rawInput.strip()
  if text.len == 0:
    return ClassifiedCharacterInput(kind: cikError, errCode: "empty")
  if text.len > MaxInputChars:
    return ClassifiedCharacterInput(kind: cikError, errCode: "invalid")
  if looksLikeRawXml(text):
    return ClassifiedCharacterInput(kind: cikError, errCode: "not-pob")

  let compact = stripWhitespace(text)
  if compact.len >= MinPobCodeChars and isPobCodeChars(compact):
    return ClassifiedCharacterInput(kind: cikPobCode, code: compact)

  let parsed = parseAllowedUrl(text)
  if not parsed.ok:
    return ClassifiedCharacterInput(
      kind: cikError,
      errCode: (if isPobCodeChars(compact): "invalid" else: "not-pob"),
    )

  let h = parsed.host
  let seg = parsed.segs

  case h
  of "pobb.in":
    let id = if seg.len >= 2 and seg[0] == "pob": seg[1] elif seg.len >= 1: seg[0] else: ""
    let tailLen = if seg.len >= 2 and seg[0] == "pob": seg.len - 2 elif seg.len >= 1: seg.len - 1 else: -1
    let tailOk = tailLen == 0 or (tailLen == 1 and seg[^1] == "raw")
    if isIdChars(id) and tailOk:
      return ClassifiedCharacterInput(kind: cikPaste, host: "pobb.in", path: "/" & id & "/raw")
  of "poe.ninja":
    if seg.len >= 3 and seg[0] == "poe2" and seg[1] == "pob":
      let id = if seg[2] == "raw" and seg.len >= 4: seg[3] else: seg[2]
      if isIdChars(id):
        return ClassifiedCharacterInput(kind: cikPaste, host: "poe.ninja", path: "/poe2/pob/raw/" & id)
  of "maxroll.gg":
    if seg.len >= 3 and seg[0] == "poe2":
      let pobId = if seg[1] == "api" and seg[2] == "pob" and seg.len >= 4: seg[3]
                  elif seg[1] == "pob": seg[2]
                  else: ""
      if isIdChars(pobId):
        return ClassifiedCharacterInput(kind: cikPaste, host: "maxroll.gg", path: "/poe2/api/pob/" & pobId)
  of "poe2db.tw":
    let at = seg.find("pob")
    let id = if at >= 0 and at + 1 < seg.len: seg[at + 1] else: ""
    if isIdChars(id):
      return ClassifiedCharacterInput(kind: cikPaste, host: "poe2db.tw", path: "/pob/" & id & "/raw")
  of "pastebin.com":
    if seg.len >= 1:
      let id = if seg[0] == "raw" and seg.len >= 2: seg[1] else: seg[0]
      let maxLen = if seg[0] == "raw": 2 else: 1
      if isIdChars(id) and seg.len <= maxLen:
        return ClassifiedCharacterInput(kind: cikPaste, host: "pastebin.com", path: "/raw/" & id)
  of "rentry.co":
    if seg.len >= 1 and seg.len <= 2 and (seg.len == 1 or seg[1] == "raw"):
      if isIdChars(seg[0]):
        return ClassifiedCharacterInput(kind: cikPaste, host: "rentry.co", path: "/" & seg[0] & "/raw")
  else:
    discard

  ClassifiedCharacterInput(kind: cikError, errCode: "not-pob")

proc defaultCharacterFetch(host, path: string): tuple[ok: bool, status: int, body: string] =
  let resp = httpRequest("GET", host, path, "Accept: text/plain\r\n", "", 10000)
  if resp.error.len > 0:
    return (false, 0, "")
  (true, resp.statusCode, resp.body)

proc writeCharacterAtomic(dir, xml: string): string =
  createDir(dir)
  let target = dir / CharacterFileName
  let tmp = target & "." & $getCurrentProcessId() & ".tmp"
  writeFile(tmp, xml)
  try:
    moveFile(tmp, target)
  except CatchableError:
    try:
      if fileExists(tmp): removeFile(tmp)
    except CatchableError:
      discard
    raise
  target

proc importCharacterToDisk*(rawInput, buildsDir: string, fetcher: CharacterFetcher = nil): JsonNode =
  let target = classifyCharacterInput(rawInput)
  if target.kind == cikError:
    return %*{"ok": false, "code": target.errCode}

  var xml = ""
  case target.kind
  of cikPobCode:
    try:
      xml = decodePobExportCode(target.code)
    except CatchableError:
      return %*{"ok": false, "code": "invalid"}
  of cikPaste:
    let fn = if fetcher != nil: fetcher else: defaultCharacterFetch
    let fetched = fn(target.host, target.path)
    if not fetched.ok or fetched.status != 200:
      return %*{"ok": false, "code": "fetch"}
    let trimmed = fetched.body.strip()
    if trimmed.len == 0:
      return %*{"ok": false, "code": "invalid"}
    try:
      xml = if trimmed.startsWith("<"): trimmed else: decodePobExportCode(trimmed)
    except CatchableError:
      return %*{"ok": false, "code": "invalid"}
  of cikError:
    return %*{"ok": false, "code": target.errCode}

  if not isPobXml(xml) or xml.len > MaxCharacterXmlBytes:
    return %*{"ok": false, "code": "invalid"}

  let m = parseBuildMetaFromXml(xml)
  var lvInt = 0
  try:
    let ls = m{"level"}.getStr("")
    if ls.len > 0: lvInt = parseInt(ls)
  except ValueError:
    lvInt = 0
  let lvNode = if lvInt > 0: %lvInt else: newJNull()
  let meta = %*{
    "level": lvNode,
    "className": m{"className"}.getStr(""),
    "ascendancy": m{"ascendClassName"}.getStr(""),
  }
  try:
    let dest = writeCharacterAtomic(buildsDir, xml)
    return %*{"ok": true, "xmlPath": dest, "meta": meta}
  except CatchableError:
    return %*{"ok": false, "code": "invalid"}
