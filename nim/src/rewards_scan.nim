## Rewards Scan backend (port of main/src/rewards-scan/scan-parse.cjs + rewards-scan.cjs).
## One-shot capture -> WinRT OCR -> Ritual / Well of Souls / Remnant classification.
## Clean-room Nim 2.4+ (--mm:orc), zero external dependencies, 0% GPU, no std/re.

import std/[base64, json, math, os, strutils, times]
import screen_scanner

const
  RsPanelTop = 0.10
  RsPanelBottom = 0.76
  RsPanelRight = 1.20
  RsTitleX = 0.58
  RsTitleSpread = 0.20
  RsGridCols* = 12
  RsGridRows* = 10
  RsGridCell = 0.0488
  RsGridDx = -0.2928
  RsGridDy = 0.1056
  RsGridFallbackX = 0.2856
  RsGridFallbackY = 0.2472
  RsSlotDy = 0.131
  RsSlotW = 0.12
  RsSlotH = 0.21
  RsWellWidth = 0.50
  RsListLeft = 0.02
  RsListRight = 0.52
  RsListTop = 0.12
  RsListBottom = 0.66
  RsNamesLeft = 0.13
  RsNamesRight = 0.51
  RsNamesTop = 0.13
  RsNamesBottom = 0.68
  RsMinRewards = 2
  RsSlotDstW* = 120
  RsSlotDstH* = 210

type
  RewardsRect* = object
    x*, y*, w*, h*: int

  RewardsGrid* = object
    x*, y*, cell*: float
    cols*, rows*: int

  RewardsClassifyResult* = object
    kind*: string ## "ritual", "well", "remnant", "none"
    hasHeader*: bool
    header*: OcrLineBox
    lines*: seq[OcrLineBox]

  RewardsIconEntry* = object
    name*: string
    cat*: string
    thumb*: array[ThumbLen, float32]

  RewardsScanItem* = object
    name*: string
    cat*: string
    score*: float
    x*, y*, size*: int

var
  gCachedNinjaIcons: seq[RewardsIconEntry] = @[]
  gCachedNinjaIconsDir = ""

proc sideBandPx*(imgW, imgH: int, ultrawideMode = "auto"): int =
  if imgW <= 0 or imgH <= 0: return 0
  let mode = ultrawideMode.toLowerAscii()
  if mode == "off": return 0
  let targetW = int(round(float(imgH) * 16.0 / 9.0))
  if imgW <= targetW + 2: return 0
  (imgW - targetW) div 2

proc rewardsPanelRegion*(imgW, imgH: int, left = 0): RewardsRect =
  let y = int(round(RsPanelTop * float(imgH)))
  let rw = min(max(0, imgW - left), int(round(RsPanelRight * float(imgH))))
  let rh = min(max(0, imgH - y), int(round((RsPanelBottom - RsPanelTop) * float(imgH))))
  RewardsRect(x: left, y: y, w: rw, h: rh)

proc rewardsNamesRegion*(imgW, imgH: int, left = 0): RewardsRect =
  let x = left + int(round(RsNamesLeft * float(imgH)))
  let y = int(round(RsNamesTop * float(imgH)))
  let rw = min(max(0, imgW - x), int(round((RsNamesRight - RsNamesLeft) * float(imgH))))
  let rh = min(max(0, imgH - y), int(round((RsNamesBottom - RsNamesTop) * float(imgH))))
  RewardsRect(x: x, y: y, w: rw, h: rh)

proc foldCompactAlnum(s: string): string =
  ## Lowercases and keeps only ASCII letters/digits, folding common PT-BR accents.
  var i = 0
  while i < s.len:
    let b = uint8(s[i])
    if b < 0x80:
      let ch = chr(b).toLowerAscii()
      if ch in {'a'..'z', '0'..'9'}:
        result.add(ch)
      inc i
    elif b == 0xC3 and i + 1 < s.len:
      let b2 = uint8(s[i + 1])
      case b2
      of 0xA0..0xA5, 0x80..0x85: result.add('a')
      of 0xA7, 0x87: result.add('c')
      of 0xA8..0xAB, 0x88..0x8B: result.add('e')
      of 0xAC..0xAF, 0x8C..0x8F: result.add('i')
      of 0xB1, 0x91: result.add('n')
      of 0xB2..0xB6, 0x92..0x96: result.add('o')
      of 0xB9..0xBC, 0x99..0x9C: result.add('u')
      else: discard
      i += 2
    else:
      inc i

proc midX(l: OcrLineBox): float {.inline.} =
  float(l.x) + float(l.w) * 0.5

proc midY(l: OcrLineBox): float {.inline.} =
  float(l.y) + float(l.h) * 0.5

proc isRitualTitle(compact: string): bool =
  compact == "favors" or compact == "favours" or compact == "favores"

proc isTributeTitle(compact: string): bool =
  for suffix in ["tribute", "tributo"]:
    if compact.endsWith(suffix) and compact.len > suffix.len:
      if compact[compact.len - suffix.len - 1] in {'0'..'9'}:
        return true
  false

proc isWellTitle(compact: string): bool =
  for pat in ["wellofsouls", "pocodasalmas"]:
    let idx = compact.find(pat)
    if idx >= 0 and idx <= 3 and idx + pat.len == compact.len:
      return true
  false

proc isRemnantTitle(compact: string): bool =
  "runeshape" in compact or "combinations" in compact or "combinacoes" in compact

proc isRewardLine(raw: string): bool =
  ## Matches ^\W{0,3}(\d{1,2}|[il|t!])\s?[x×]\s+\S{3} without std/re.
  var i = 0
  var leadNonWord = 0
  while i < raw.len and leadNonWord < 3:
    let b = uint8(raw[i])
    let isWord = (b < 0x80 and (chr(b) in {'a'..'z', 'A'..'Z', '0'..'9', '_'}))
    if isWord: break
    if b == 0xC3 or b == 0xC2:
      if i + 1 < raw.len: inc i, 2 else: inc i
    else:
      inc i
    inc leadNonWord
  if i >= raw.len: return false

  # 1-2 digits or OCR confusion char (i, l, I, L, |, t, T, !)
  if raw[i] in {'0'..'9'}:
    inc i
    if i < raw.len and raw[i] in {'0'..'9'}: inc i
  elif raw[i].toLowerAscii() in {'i', 'l', '|', 't', '!'}:
    inc i
  else:
    return false

  # optional whitespace
  if i < raw.len and raw[i] in {' ', '\t'}:
    inc i
  if i >= raw.len: return false

  # 'x'/'X' or UTF-8 multiplication sign × (0xC3 0x97)
  if raw[i] == 'x' or raw[i] == 'X':
    inc i
  elif i + 1 < raw.len and uint8(raw[i]) == 0xC3 and uint8(raw[i + 1]) == 0x97:
    inc i, 2
  else:
    return false

  # at least one space
  var spaces = 0
  while i < raw.len and raw[i] in {' ', '\t'}:
    inc spaces
    inc i
  if spaces == 0: return false

  # at least 3 non-space chars
  var nonSpace = 0
  while i < raw.len and raw[i] notin {' ', '\t', '\r', '\n'}:
    inc nonSpace
    inc i
  nonSpace >= 3

proc wellOptionsLines(list: seq[OcrLineBox], title: OcrLineBox, imgH: int): seq[OcrLineBox] =
  let cx = midX(title)
  let hF = float(imgH)
  for l in list:
    if l.x == title.x and l.y == title.y and l.text == title.text:
      continue
    if l.y > title.y + title.h and abs(midX(l) - cx) < 0.04 * hF and float(l.w) < RsWellWidth * hF:
      result.add(l)

proc classifyRewardsScreen*(lines: seq[OcrLineBox], imgH: int, left = 0): RewardsClassifyResult =
  if imgH <= 0 or lines.len == 0:
    return RewardsClassifyResult(kind: "none", hasHeader: false, lines: @[])
  let hF = float(imgH)
  let leftF = float(left)

  # Ritual check
  for l in lines:
    let c = foldCompactAlnum(l.text)
    if isRitualTitle(c) and abs((midX(l) - leftF) / hF - RsTitleX) < RsTitleSpread:
      return RewardsClassifyResult(kind: "ritual", hasHeader: true, header: l, lines: @[])
  for l in lines:
    let c = foldCompactAlnum(l.text)
    if isTributeTitle(c) and abs((midX(l) - leftF) / hF - RsTitleX) < RsTitleSpread:
      return RewardsClassifyResult(kind: "ritual", hasHeader: false, lines: @[])

  # Well of Souls check
  for l in lines:
    let c = foldCompactAlnum(l.text)
    if isWellTitle(c) and abs((midX(l) - leftF) / hF - RsTitleX) < RsTitleSpread:
      return RewardsClassifyResult(kind: "well", hasHeader: true, header: l, lines: wellOptionsLines(lines, l, imgH))

  # Remnant check
  var inList: seq[OcrLineBox] = @[]
  var named = false
  var rewardCount = 0
  for l in lines:
    let c = foldCompactAlnum(l.text)
    if isRemnantTitle(c) and (midX(l) - leftF) < RsListRight * hF:
      named = true
    if float(l.x) - leftF >= RsListLeft * hF and
       float(l.x + l.w) - leftF <= RsListRight * hF and
       midY(l) >= RsListTop * hF and midY(l) <= RsListBottom * hF:
      inList.add(l)
      if isRewardLine(l.text):
        inc rewardCount
  let minNeeded = if named: 1 else: RsMinRewards
  if rewardCount >= minNeeded:
    return RewardsClassifyResult(kind: "remnant", hasHeader: false, lines: inList)

  RewardsClassifyResult(kind: "none", hasHeader: false, lines: @[])

proc rewardsRitualGrid*(hasHeader: bool, header: OcrLineBox, imgW, imgH: int, left = 0): RewardsGrid =
  let hF = float(imgH)
  let cell = RsGridCell * hF
  let gx = if hasHeader: midX(header) + RsGridDx * hF else: float(left) + RsGridFallbackX * hF
  let gy = if hasHeader: midY(header) + RsGridDy * hF else: RsGridFallbackY * hF
  RewardsGrid(x: gx, y: gy, cell: cell, cols: RsGridCols, rows: RsGridRows)

proc rewardsWellSlotRect*(header: OcrLineBox, imgW, imgH: int): tuple[ok: bool, rect: RewardsRect] =
  let hF = float(imgH)
  let rw = int(round(RsSlotW * hF))
  let rh = int(round(RsSlotH * hF))
  let rx = int(round(midX(header) - float(rw) * 0.5))
  let ry = int(round(midY(header) + RsSlotDy * hF - float(rh) * 0.5))
  if rw > 0 and rh > 0 and rx >= 0 and ry >= 0 and rx + rw <= imgW and ry + rh <= imgH:
    (true, RewardsRect(x: rx, y: ry, w: rw, h: rh))
  else:
    (false, RewardsRect())

proc resizeBgraNearest*(src: seq[uint8], srcW, srcH, dstW, dstH: int): seq[uint8] =
  if srcW <= 0 or srcH <= 0 or dstW <= 0 or dstH <= 0 or src.len < srcW * srcH * 4:
    return @[]
  result = newSeq[uint8](dstW * dstH * 4)
  for y in 0 ..< dstH:
    let sy = min(srcH - 1, (y * srcH) div dstH)
    for x in 0 ..< dstW:
      let sx = min(srcW - 1, (x * srcW) div dstW)
      let si = (sy * srcW + sx) * 4
      let di = (y * dstW + x) * 4
      result[di] = src[si]
      result[di + 1] = src[si + 1]
      result[di + 2] = src[si + 2]
      result[di + 3] = src[si + 3]

proc extractWellSlotJson*(bgra: seq[uint8], imgW, imgH: int, header: OcrLineBox): JsonNode =
  let sr = rewardsWellSlotRect(header, imgW, imgH)
  if not sr.ok: return newJNull()
  let cropped = cropBgraRect(bgra, imgW, imgH, sr.rect.x, sr.rect.y, sr.rect.w, sr.rect.h)
  let small = resizeBgraNearest(cropped, sr.rect.w, sr.rect.h, RsSlotDstW, RsSlotDstH)
  if small.len != RsSlotDstW * RsSlotDstH * 4:
    return newJNull()
  var rawBytes = newString(small.len)
  copyMem(addr rawBytes[0], unsafeAddr small[0], small.len)
  %*{
    "w": RsSlotDstW,
    "h": RsSlotDstH,
    "bgraB64": encode(rawBytes),
  }

proc safeNinjaIconRel(rel: string): bool =
  if not rel.startsWith("icons/ninja/") or not rel.endsWith(".png"): return false
  if ".." in rel or '\\' in rel: return false
  let stem = rel[12 ..< rel.len - 4]
  if stem.len == 0: return false
  for ch in stem:
    if ch notin {'a'..'z', '0'..'9', '-'}: return false
  true

proc loadRewardsNinjaIcons*(rendererPublicDir: string): seq[RewardsIconEntry] =
  if gCachedNinjaIconsDir == rendererPublicDir and gCachedNinjaIcons.len > 0:
    return gCachedNinjaIcons
  let iconsJsonPath = rendererPublicDir / "data" / "icons.json"
  if not fileExists(iconsJsonPath):
    return @[]
  var loaded: seq[RewardsIconEntry] = @[]
  try:
    let j = parseFile(iconsJsonPath)
    let namesNode = j{"names"}
    if namesNode != nil and namesNode.kind == JObject:
      for name, relNode in namesNode:
        if relNode == nil or relNode.kind != JString: continue
        let rel = relNode.getStr("")
        if not safeNinjaIconRel(rel): continue
        let fp = rendererPublicDir / rel.replace('/', DirSep)
        if not fileExists(fp): continue
        let dec = decodePngRgba(readFile(fp))
        if not dec.ok: continue
        let baseName = rel[12 ..< rel.len - 4]
        let dash = baseName.find('-')
        let cat = if dash > 0: baseName[0 ..< dash] else: baseName
        let thumb = computeThumb16(dec.rgba, dec.w, dec.h, 0, 0, dec.w, dec.h, isBgra = false)
        loaded.add(RewardsIconEntry(name: name, cat: cat, thumb: thumb))
  except CatchableError:
    discard
  if loaded.len > 0:
    gCachedNinjaIconsDir = rendererPublicDir
    gCachedNinjaIcons = loaded
  loaded

proc matchRitualGridIcons*(
  bgra: seq[uint8], imgW, imgH: int,
  grid: RewardsGrid,
  icons: seq[RewardsIconEntry],
  maxDist = 0.24
): seq[RewardsScanItem] =
  if icons.len == 0 or bgra.len < imgW * imgH * 4 or grid.cell <= 4.0:
    return @[]
  let cellI = int(round(grid.cell))
  for row in 0 ..< grid.rows:
    for col in 0 ..< grid.cols:
      let rx = int(round(grid.x + float(col) * grid.cell))
      let ry = int(round(grid.y + float(row) * grid.cell))
      if rx < 0 or ry < 0 or rx + cellI > imgW or ry + cellI > imgH:
        continue
      let v = cellVariance(bgra, imgW, imgH, rx, ry, cellI, cellI, isBgra = true)
      if v < 0.015:
        continue
      let th = computeThumb16(bgra, imgW, imgH, rx, ry, cellI, cellI, isBgra = true)
      var bestIdx = -1
      var bestDist = 999.0'f32
      for i, ic in icons:
        let d = thumbDistance(th, ic.thumb)
        if d < bestDist:
          bestDist = d
          bestIdx = i
      if bestIdx >= 0 and float(bestDist) <= maxDist:
        let score = clamp(1.0 - float(bestDist), 0.0, 1.0)
        result.add(RewardsScanItem(
          name: icons[bestIdx].name,
          cat: icons[bestIdx].cat,
          score: score,
          x: rx,
          y: ry,
          size: cellI,
        ))

proc lineToJson(l: OcrLineBox): JsonNode =
  %*{"t": l.text, "x": l.x, "y": l.y, "w": l.w, "h": l.h}

proc buildRewardsScanPayload*(
  kind: string,
  imgW = 1, imgH = 1, left = 0,
  error = "", step = "", busy = false,
  lines: seq[OcrLineBox] = @[],
  items: seq[RewardsScanItem] = @[],
  hasGrid = false, grid = RewardsGrid(),
  hasHeader = false, header = OcrLineBox(),
  slot: JsonNode = newJNull()
): JsonNode =
  var linesArr = newJArray()
  for l in lines: linesArr.add(lineToJson(l))
  var itemsArr = newJArray()
  for it in items:
    itemsArr.add(%*{
      "name": it.name,
      "cat": it.cat,
      "score": it.score,
      "x": it.x,
      "y": it.y,
      "size": it.size,
    })
  result = %*{
    "at": int64(epochTime() * 1000.0),
    "kind": kind,
    "error": error,
    "imgW": imgW,
    "imgH": imgH,
    "left": left,
    "lines": linesArr,
    "items": itemsArr,
  }
  if hasGrid:
    result["grid"] = %*{
      "x": grid.x,
      "y": grid.y,
      "cell": grid.cell,
      "cols": grid.cols,
      "rows": grid.rows,
    }
  if hasHeader:
    result["header"] = lineToJson(header)
  if slot != nil and slot.kind != JNull:
    result["slot"] = slot
  if step.len > 0:
    result["step"] = %step
  if busy:
    result["busy"] = %true

proc analyzeRewardsCaptureBgra*(
  bgra: seq[uint8], imgW, imgH: int,
  lang, rendererPublicDir: string,
  ultrawideMode = "auto",
  onStep: proc(step: string) = nil
): JsonNode =
  if imgW < 100 or imgH < 100 or bgra.len < imgW * imgH * 4:
    return buildRewardsScanPayload("error", imgW = max(1, imgW), imgH = max(1, imgH), error = "capture")
  let left = sideBandPx(imgW, imgH, ultrawideMode)
  let region = rewardsPanelRegion(imgW, imgH, left)
  if region.w <= 10 or region.h <= 10:
    return buildRewardsScanPayload("error", imgW = imgW, imgH = imgH, left = left, error = "capture")
  let panel = cropBgraRect(bgra, imgW, imgH, region.x, region.y, region.w, region.h)
  let fullBoxes = runWindowsOcrLines(panel, region.w, region.h, region.x, region.y)
  var found = classifyRewardsScreen(fullBoxes, imgH, left)
  if found.kind != "ritual" and found.kind != "well":
    let nr = rewardsNamesRegion(imgW, imgH, left)
    if nr.w > 10 and nr.h > 10:
      let namesCrop = cropBgraRect(bgra, imgW, imgH, nr.x, nr.y, nr.w, nr.h)
      let namesBoxes = runWindowsOcrLines(namesCrop, nr.w, nr.h, nr.x, nr.y)
      if namesBoxes.len > 0:
        let again = classifyRewardsScreen(namesBoxes, imgH, left)
        if again.kind == "remnant" and again.lines.len >= found.lines.len:
          found = again
  if found.kind == "well":
    let slotNode = if found.hasHeader: extractWellSlotJson(bgra, imgW, imgH, found.header) else: newJNull()
    return buildRewardsScanPayload(
      "well", imgW = imgW, imgH = imgH, left = left,
      lines = found.lines, hasHeader = found.hasHeader, header = found.header, slot = slotNode
    )
  if found.kind != "ritual":
    return buildRewardsScanPayload(found.kind, imgW = imgW, imgH = imgH, left = left, lines = found.lines)
  if onStep != nil: onStep("items")
  let grid = rewardsRitualGrid(found.hasHeader, found.header, imgW, imgH, left)
  let icons = loadRewardsNinjaIcons(rendererPublicDir)
  let items = matchRitualGridIcons(bgra, imgW, imgH, grid, icons)
  buildRewardsScanPayload(
    "ritual", imgW = imgW, imgH = imgH, left = left,
    items = items, hasGrid = true, grid = grid, hasHeader = found.hasHeader, header = found.header
  )
