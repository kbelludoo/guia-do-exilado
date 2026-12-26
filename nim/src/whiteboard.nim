## Whiteboard settings validation and safe PNG export (port of main/src/whiteboard/whiteboard-data.cjs
## and whiteboard-window.cjs). Clean-room Nim 2.4+ (--mm:orc), zero external dependencies, no std/re.

import std/[base64, json, math, os, strutils, times]

const
  WbColors* = ["#ff9b4a", "#ec6a5a", "#7fd18b", "#9cc0f0", "#f1ebe0"]
  WbWidthMin* = 2
  WbWidthMax* = 14
  WbPngPrefix* = "data:image/png;base64,"
  WbMaxPngBytes* = 25 * 1024 * 1024
  WbMaxPngSide* = 8192
  WbPngGapMs* = 2000'u64
  WbSameNameTries* = 20
  PngSignature = "\x89PNG\r\n\x1a\n"

proc clampUnit(v: float): float =
  if v < 0.0: 0.0
  elif v > 1.0: 1.0
  else: v

proc isFiniteNum(n: JsonNode): bool =
  if n == nil or n.kind notin {JInt, JFloat}: return false
  let v = n.getFloat(0.0)
  v == v and v > -1e300 and v < 1e300

proc cleanWhiteboardPrefs*(v, cur: JsonNode): JsonNode =
  result = if cur != nil and cur.kind == JObject: cur.copy() else: %*{"enabled": true}
  if v == nil or v.kind != JObject: return result
  if v.hasKey("color") and v["color"].kind == JString:
    let col = v["color"].getStr("").toLowerAscii()
    if col in WbColors:
      result["color"] = %col
  if v.hasKey("width") and isFiniteNum(v["width"]):
    let w = int(round(v["width"].getFloat(5.0)))
    result["width"] = %clamp(w, WbWidthMin, WbWidthMax)
  if v.hasKey("medalAt"):
    let ma = v["medalAt"]
    if ma.kind == JNull:
      result["medalAt"] = newJNull()
    elif ma.kind == JObject and isFiniteNum(ma{"x"}) and isFiniteNum(ma{"y"}):
      result["medalAt"] = %*{
        "x": clampUnit(ma["x"].getFloat(0.0)),
        "y": clampUnit(ma["y"].getFloat(0.0)),
      }
  if v.hasKey("collapsed") and v["collapsed"].kind == JBool:
    result["collapsed"] = %v["collapsed"].getBool(false)

proc cleanWhiteboardConfig*(v: JsonNode): JsonNode =
  if v == nil or v.kind != JObject:
    return %*{"enabled": true}
  let enabled = if v.hasKey("enabled") and v["enabled"].kind == JBool: v["enabled"].getBool(true) else: true
  let base = %*{"enabled": enabled, "medalAt": newJNull()}
  var patch = newJObject()
  if v.hasKey("color"): patch["color"] = v["color"]
  if v.hasKey("width"): patch["width"] = v["width"]
  patch["medalAt"] = if v.hasKey("medalAt"): v["medalAt"] else: newJNull()
  if v.hasKey("collapsed"): patch["collapsed"] = v["collapsed"]
  cleanWhiteboardPrefs(patch, base)

proc keepWhiteboardToolbarFields*(next, prev: JsonNode): JsonNode =
  if next == nil or next.kind != JObject: return next
  result = next.copy()
  let p = if prev != nil and prev.kind == JObject: prev else: newJObject()
  result["medalAt"] = if p.hasKey("medalAt") and p["medalAt"].kind == JObject: p["medalAt"].copy() else: newJNull()
  result["collapsed"] = %(p.hasKey("collapsed") and p["collapsed"].kind == JBool and p["collapsed"].getBool(false))
  if p.hasKey("color"): result["color"] = p["color"].copy()
  elif result.hasKey("color"): result.delete("color")
  if p.hasKey("width"): result["width"] = p["width"].copy()
  elif result.hasKey("width"): result.delete("width")

proc readBeU32Wb(s: string, pos: int): uint32 {.inline.} =
  (uint32(uint8(s[pos])) shl 24) or
  (uint32(uint8(s[pos + 1])) shl 16) or
  (uint32(uint8(s[pos + 2])) shl 8) or
  uint32(uint8(s[pos + 3]))

proc validBase64Chars(s: string): bool =
  if s.len == 0: return false
  var padCount = 0
  for i, ch in s:
    if ch == '=':
      inc padCount
      if padCount > 2: return false
    else:
      if padCount > 0: return false
      if ch notin {'A'..'Z', 'a'..'z', '0'..'9', '+', '/'}:
        return false
  true

proc decodeWhiteboardPng*(dataUrl: string): tuple[ok: bool, bytes: string, width, height: int] =
  if not dataUrl.startsWith(WbPngPrefix):
    return (false, "", 0, 0)
  let b64 = dataUrl[WbPngPrefix.len .. ^1]
  let maxB64Len = ((WbMaxPngBytes * 4 + 2) div 3) + 4
  if b64.len == 0 or b64.len > maxB64Len or not validBase64Chars(b64):
    return (false, "", 0, 0)
  var raw = ""
  try:
    raw = decode(b64)
  except CatchableError:
    return (false, "", 0, 0)
  if raw.len < 24 or raw.len > WbMaxPngBytes:
    return (false, "", 0, 0)
  if raw[0 ..< 8] != PngSignature:
    return (false, "", 0, 0)
  if raw[12 ..< 16] != "IHDR":
    return (false, "", 0, 0)
  let w = int(readBeU32Wb(raw, 16))
  let h = int(readBeU32Wb(raw, 20))
  if w <= 0 or h <= 0 or w > WbMaxPngSide or h > WbMaxPngSide:
    return (false, "", 0, 0)
  (true, raw, w, h)

proc isAsciiLetters(s: string): bool =
  if s.len == 0 or s.len > 20: return false
  for ch in s:
    if ch notin {'A'..'Z', 'a'..'z'}: return false
  true

proc pad2(n: int): string =
  if n < 10: "0" & $n else: $n

proc whiteboardPngFileName*(prefix: string, dt: DateTime, n = 0): string =
  let safePrefix = if isAsciiLetters(prefix): prefix else: "whiteboard"
  let stamp = $dt.year & "-" & pad2(ord(dt.month)) & "-" & pad2(dt.monthday) &
              "_" & pad2(dt.hour) & "-" & pad2(dt.minute) & "-" & pad2(dt.second)
  if n > 0:
    safePrefix & "_" & stamp & "_" & $n & ".png"
  else:
    safePrefix & "_" & stamp & ".png"

proc picturesDirPath*(): string =
  let h = getHomeDir()
  if h.len > 0: h / "Pictures"
  else: getAppDir() / "Pictures"

proc saveWhiteboardPng*(
  dataUrl, targetDir, lang: string,
  nowMs: uint64,
  lastPngMs: var uint64,
  ignoreRateLimit = false
): tuple[ok: bool, name: string] =
  if not ignoreRateLimit and lastPngMs > 0'u64 and nowMs >= lastPngMs and (nowMs - lastPngMs) < WbPngGapMs:
    return (false, "")
  lastPngMs = nowMs
  let dec = decodeWhiteboardPng(dataUrl)
  if not dec.ok:
    return (false, "")
  let prefix = if lang.toLowerAscii().startsWith("pt"): "lousa" else: "whiteboard"
  let dt = now()
  try:
    createDir(targetDir)
  except CatchableError:
    return (false, "")
  for n in 0 ..< WbSameNameTries:
    let fname = whiteboardPngFileName(prefix, dt, n)
    let fullPath = targetDir / fname
    if fileExists(fullPath):
      continue
    try:
      writeFile(fullPath, dec.bytes)
      return (true, fname)
    except CatchableError:
      return (false, "")
  (false, "")
