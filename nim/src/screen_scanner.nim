## Clean-room Screen Scanner for Path of Exile 2 (pure Nim, zero external deps, 0% GPU, 0 memory reads).
## Features:
##   - Pure-Nim PNG RGBA decoder (8-bit colorType 0/2/3/4/6, scanline filters 0..4, inflateZlib)
##   - 16x16 alpha-weighted RGBA thumbnail icon matcher for the 12x5 PoE 2 inventory grid & 12x10 Ritual reward grid
##   - Local signature cache (`icon_sigs_16x16.json`) built once from official Trade2 static icons (including Omens/Ritual)
##   - One-shot native Windows `Windows.Media.Ocr.OcrEngine` scanner for Expedition rewards and HUD quest tracker (BMP 32-bit, 2x upscale+contrast)
##   - Pure auto-dismiss helper (grace period, cursor movement threshold, idle timeout, pin/hover guard)

import std/[os, osproc, streams, json, strutils, tables, math, sets]
import inflate_pure, win32, campaign

const
  ThumbSize* = 16
  ThumbLen* = ThumbSize * ThumbSize * 4
  PngSig = "\x89PNG\r\n\x1a\n"
  MaxPngBytes = 16 * 1024 * 1024
  IconCacheMaxFetch = 260

type
  IconSig* = object
    name*: string
    id*: string
    thumb*: array[ThumbLen, float32]

  OcrLineBox* = object
    text*: string
    x*, y*, w*, h*: int

  InventoryPriceLabel* = object
    col*, row*: int
    x*, y*, w*, h*: int
    name*: string
    exalted*: float
    divine*: float
    label*: string
    dist*: float
    best*: bool

  RitualPriceLabel* = object
    col*, row*: int
    x*, y*, w*, h*: int
    name*: string
    exalted*: float
    divine*: float
    label*: string
    dist*: float
    best*: bool

  ExpeditionPriceLabel* = object
    x*, y*, w*, h*: int
    rawText*: string
    matchedName*: string
    qty*: int
    unitEx*: float
    totalEx*: float
    label*: string
    best*: bool

  TacticalOcrBadge* = object
    x*, y*, w*, h*: int
    rawText*: string
    label*: string
    tone*: string ## "good", "warn", "danger"
    category*: string ## "sekhemas", "chaos", "expedition"

  QuestScanResult* = object
    ok*: bool
    matchedStepIdx*: int
    matchedStepId*: string
    matchedTitle*: string
    completedStepIds*: seq[string]
    matchedLines*: seq[string]
    advanced*: bool

proc readBeU32(s: string, pos: int): uint32 {.inline.} =
  (uint32(uint8(s[pos])) shl 24) or
  (uint32(uint8(s[pos + 1])) shl 16) or
  (uint32(uint8(s[pos + 2])) shl 8) or
  uint32(uint8(s[pos + 3]))

proc paethPredictor(a, b, c: int): int {.inline.} =
  let p = a + b - c
  let pa = abs(p - a)
  let pb = abs(p - b)
  let pc = abs(p - c)
  if pa <= pb and pa <= pc: a
  elif pb <= pc: b
  else: c

proc decodePngRgba*(bytes: string): tuple[ok: bool, w, h: int, rgba: seq[uint8]] =
  ## Decodificador PNG 8-bit puro em Nim (colorType 0/2/3/4/6, filtros 0..4, não entrelaçado).
  if bytes.len < 33 or bytes[0 ..< 8] != PngSig:
    return
  var pos = 8
  var w = 0
  var h = 0
  var bitDepth = 0
  var colorType = 0
  var interlace = 0
  var plte: seq[uint8] = @[]
  var trns: seq[uint8] = @[]
  var idat = ""
  while pos + 8 <= bytes.len:
    let chunkLen = int(readBeU32(bytes, pos))
    if chunkLen < 0 or pos + 12 + chunkLen > bytes.len:
      return
    let cType = bytes[pos + 4 ..< pos + 8]
    let dStart = pos + 8
    let dEnd = dStart + chunkLen
    case cType
    of "IHDR":
      if chunkLen < 13: return
      w = int(readBeU32(bytes, dStart))
      h = int(readBeU32(bytes, dStart + 4))
      bitDepth = int(uint8(bytes[dStart + 8]))
      colorType = int(uint8(bytes[dStart + 9]))
      interlace = int(uint8(bytes[dStart + 12]))
      if w <= 0 or h <= 0 or w > 2048 or h > 2048: return
      if bitDepth != 8 or interlace != 0: return
    of "PLTE":
      plte.setLen(chunkLen)
      for i in 0 ..< chunkLen:
        plte[i] = uint8(bytes[dStart + i])
    of "tRNS":
      trns.setLen(chunkLen)
      for i in 0 ..< chunkLen:
        trns[i] = uint8(bytes[dStart + i])
    of "IDAT":
      idat.add(bytes[dStart ..< dEnd])
    of "IEND":
      break
    else:
      discard
    pos = dEnd + 4

  if w <= 0 or h <= 0 or idat.len == 0:
    return
  let bpp = case colorType
    of 0: 1 # grayscale
    of 2: 3 # RGB
    of 3: 1 # indexed
    of 4: 2 # gray+alpha
    of 6: 4 # RGBA
    else: return
  let stride = w * bpp
  let expectedRaw = h * (1 + stride)
  if expectedRaw > MaxPngBytes:
    return
  var raw = ""
  try:
    raw = inflateZlib(idat, expectedRaw + 4096)
  except CatchableError:
    return
  if raw.len < expectedRaw:
    return

  var recon = newSeq[uint8](h * stride)
  for y in 0 ..< h:
    let fType = int(uint8(raw[y * (1 + stride)]))
    let srcOff = y * (1 + stride) + 1
    let dstOff = y * stride
    let prevOff = (y - 1) * stride
    for x in 0 ..< stride:
      let cur = int(uint8(raw[srcOff + x]))
      let a = if x >= bpp: int(recon[dstOff + x - bpp]) else: 0
      let b = if y > 0: int(recon[prevOff + x]) else: 0
      let c = if y > 0 and x >= bpp: int(recon[prevOff + x - bpp]) else: 0
      let val = case fType
        of 0: cur
        of 1: cur + a
        of 2: cur + b
        of 3: cur + ((a + b) shr 1)
        of 4: cur + paethPredictor(a, b, c)
        else: return
      recon[dstOff + x] = uint8(val and 0xFF)

  var rgba = newSeq[uint8](w * h * 4)
  for y in 0 ..< h:
    let rOff = y * stride
    let oOff = y * w * 4
    case colorType
    of 6:
      for i in 0 ..< w * 4:
        rgba[oOff + i] = recon[rOff + i]
    of 2:
      for x in 0 ..< w:
        rgba[oOff + x * 4 + 0] = recon[rOff + x * 3 + 0]
        rgba[oOff + x * 4 + 1] = recon[rOff + x * 3 + 1]
        rgba[oOff + x * 4 + 2] = recon[rOff + x * 3 + 2]
        rgba[oOff + x * 4 + 3] = 255'u8
    of 0:
      for x in 0 ..< w:
        let g = recon[rOff + x]
        rgba[oOff + x * 4 + 0] = g
        rgba[oOff + x * 4 + 1] = g
        rgba[oOff + x * 4 + 2] = g
        rgba[oOff + x * 4 + 3] = 255'u8
    of 4:
      for x in 0 ..< w:
        let g = recon[rOff + x * 2 + 0]
        let a = recon[rOff + x * 2 + 1]
        rgba[oOff + x * 4 + 0] = g
        rgba[oOff + x * 4 + 1] = g
        rgba[oOff + x * 4 + 2] = g
        rgba[oOff + x * 4 + 3] = a
    of 3:
      for x in 0 ..< w:
        let idx = int(recon[rOff + x])
        if idx * 3 + 2 < plte.len:
          rgba[oOff + x * 4 + 0] = plte[idx * 3 + 0]
          rgba[oOff + x * 4 + 1] = plte[idx * 3 + 1]
          rgba[oOff + x * 4 + 2] = plte[idx * 3 + 2]
          rgba[oOff + x * 4 + 3] = if idx < trns.len: trns[idx] else: 255'u8
    else:
      return
  (true, w, h, rgba)

proc computeThumb16*(pixels: seq[uint8], w, h, rx, ry, rw, rh: int, isBgra = false): array[ThumbLen, float32] =
  ## Reduz uma região (rx, ry, rw, rh) para miniatura 16x16 RGBA (média ponderada por alpha).
  if w <= 0 or h <= 0 or rw <= 0 or rh <= 0 or pixels.len < w * h * 4:
    return
  for j in 0 ..< ThumbSize:
    let ya = ry + (j * rh) div ThumbSize
    let yb = max(ya + 1, ry + ((j + 1) * rh) div ThumbSize)
    for i in 0 ..< ThumbSize:
      let xa = rx + (i * rw) div ThumbSize
      let xb = max(xa + 1, rx + ((i + 1) * rw) div ThumbSize)
      var sr = 0.0'f32
      var sg = 0.0'f32
      var sb = 0.0'f32
      var sa = 0.0'f32
      var cnt = 0.0'f32
      for yy in ya ..< yb:
        if yy < 0 or yy >= h: continue
        for xx in xa ..< xb:
          if xx < 0 or xx >= w: continue
          let o = (yy * w + xx) * 4
          let r = if isBgra: float32(pixels[o + 2]) else: float32(pixels[o + 0])
          let g = float32(pixels[o + 1])
          let b = if isBgra: float32(pixels[o + 0]) else: float32(pixels[o + 2])
          let a = float32(pixels[o + 3]) / 255.0'f32
          sr += r * a
          sg += g * a
          sb += b * a
          sa += a
          cnt += 1.0'f32
      let outOff = (j * ThumbSize + i) * 4
      if sa > 0.001'f32:
        result[outOff + 0] = sr / sa
        result[outOff + 1] = sg / sa
        result[outOff + 2] = sb / sa
      result[outOff + 3] = if cnt > 0.0'f32: sa / cnt else: 0.0'f32

proc thumbDistance*(cell, refIcon: array[ThumbLen, float32]): float32 =
  ## Distância L1 média ponderada pela cobertura alpha do ícone de referência (0 = idêntico).
  var sum = 0.0'f32
  var wSum = 0.0'f32
  for p in 0 ..< ThumbSize * ThumbSize:
    let o = p * 4
    let a = refIcon[o + 3]
    if a < 0.15'f32: continue
    let dr = abs(cell[o + 0] - refIcon[o + 0])
    let dg = abs(cell[o + 1] - refIcon[o + 1])
    let db = abs(cell[o + 2] - refIcon[o + 2])
    sum += (dr + dg + db) * a / 3.0'f32
    wSum += a
  if wSum < 0.5'f32:
    return 999.0'f32
  sum / wSum

proc cellVariance*(pixels: seq[uint8], w, h, rx, ry, rw, rh: int, isBgra = true): float32 =
  ## Descarta células vazias do inventário medindo a variância de luminância.
  if w <= 0 or h <= 0 or rw <= 0 or rh <= 0 or pixels.len < w * h * 4:
    return 0.0'f32
  var sum = 0.0'f32
  var sumSq = 0.0'f32
  var cnt = 0.0'f32
  let step = max(1, min(rw, rh) div 12)
  var yy = ry + rw div 6
  while yy < ry + rh - rh div 6:
    if yy >= 0 and yy < h:
      var xx = rx + rw div 6
      while xx < rx + rw - rw div 6:
        if xx >= 0 and xx < w:
          let o = (yy * w + xx) * 4
          let r = if isBgra: float32(pixels[o + 2]) else: float32(pixels[o + 0])
          let g = float32(pixels[o + 1])
          let b = if isBgra: float32(pixels[o + 0]) else: float32(pixels[o + 2])
          let lum = 0.299'f32 * r + 0.587'f32 * g + 0.114'f32 * b
          sum += lum
          sumSq += lum * lum
          cnt += 1.0'f32
        xx += step
    yy += step
  if cnt < 4.0'f32: return 0.0'f32
  let mean = sum / cnt
  max(0.0'f32, (sumSq / cnt) - mean * mean)

proc inventoryGridRect*(winW, winH: int, offX = 0, offY = 0): tuple[x, y, cellSize: float, cols, rows: int] =
  ## Geometria proporcional da grade 12x5 do inventário PoE 2 (ancorada à direita pela altura).
  let s = (float(winH) * 52.68) / 1080.0
  let x = float(winW) - (float(winH) * 649.0) / 1080.0 + float(offX)
  let y = (float(winH) * 590.0) / 1080.0 + float(offY)
  (x, y, s, 12, 5)

proc ritualGridRect*(winW, winH: int, offX = 0, offY = 0): tuple[x, y, cellSize: float, cols, rows: int] =
  ## Geometria proporcional da grade 12x10 de recompensas do Altar de Ritual (FAVOURS) PoE 2.
  ## Calibrada contra frame real 16:9 do PoE 2 (YouTube mj7NNNy13Y8) e ancorada ao viewport 16:9
  ## centralizado para suportar 1080p/1440p/4K e ultrawide.
  let vpW = float(winH) * 16.0 / 9.0
  let vpX = max(0.0, (float(winW) - vpW) * 0.5)
  let s = (float(winH) * 52.68) / 1080.0
  let x = vpX + (float(winH) * 307.0) / 1080.0 + float(offX)
  let y = (float(winH) * 265.0) / 1080.0 + float(offY)
  (x, y, s, 12, 10)

proc questTrackerCropRect*(winW, winH: int): tuple[x, y, w, h: int] =
  ## Recorte da área direita do HUD abaixo do minimapa onde ficam listadas as missões ativas do PoE 2
  ## (calibrado contra frame real de campanha YouTube ecuGxyr_BZc).
  if winW <= 0 or winH <= 0:
    return (0, 0, 0, 0)
  let rx = clamp(int(float(winW) * 0.74), 0, winW - 1)
  let ry = clamp(int(float(winH) * 0.24), 0, winH - 1)
  let rw = clamp(winW - rx, 0, winW - rx)
  let rh = clamp(int(float(winH) * 0.38), 0, winH - ry)
  (rx, ry, rw, rh)

proc preprocessBgraForOcr*(bgra: seq[uint8], w, h: int, scale = 2): tuple[w, h: int, bgra: seq[uint8]] =
  ## Upscale bilinear + stretch de alto contraste sobre luminância para leitura OCR
  ## de texto dourado/claro pequeno em fundo translúcido/escuro do HUD do PoE 2.
  if w <= 0 or h <= 0 or bgra.len < w * h * 4:
    return (0, 0, @[])
  let sc = clamp(scale, 1, 3)
  let dw = w * sc
  let dh = h * sc
  var outBuf = newSeq[uint8](dw * dh * 4)
  for y in 0 ..< dh:
    let fy = (float32(y) + 0.5'f32) / float32(sc) - 0.5'f32
    let sy0 = clamp(int(floor(fy)), 0, h - 1)
    let sy1 = min(h - 1, sy0 + 1)
    let wy = clamp(fy - float32(sy0), 0.0'f32, 1.0'f32)
    for x in 0 ..< dw:
      let fx = (float32(x) + 0.5'f32) / float32(sc) - 0.5'f32
      let sx0 = clamp(int(floor(fx)), 0, w - 1)
      let sx1 = min(w - 1, sx0 + 1)
      let wx = clamp(fx - float32(sx0), 0.0'f32, 1.0'f32)

      let o00 = (sy0 * w + sx0) * 4
      let o10 = (sy0 * w + sx1) * 4
      let o01 = (sy1 * w + sx0) * 4
      let o11 = (sy1 * w + sx1) * 4

      let l00 = 0.299'f32 * float32(bgra[o00 + 2]) + 0.587'f32 * float32(bgra[o00 + 1]) + 0.114'f32 * float32(bgra[o00 + 0])
      let l10 = 0.299'f32 * float32(bgra[o10 + 2]) + 0.587'f32 * float32(bgra[o10 + 1]) + 0.114'f32 * float32(bgra[o10 + 0])
      let l01 = 0.299'f32 * float32(bgra[o01 + 2]) + 0.587'f32 * float32(bgra[o01 + 1]) + 0.114'f32 * float32(bgra[o01 + 0])
      let l11 = 0.299'f32 * float32(bgra[o11 + 2]) + 0.587'f32 * float32(bgra[o11 + 1]) + 0.114'f32 * float32(bgra[o11 + 0])

      let top = l00 + (l10 - l00) * wx
      let bot = l01 + (l11 - l01) * wx
      let lum = top + (bot - top) * wy
      let v = if lum < 68.0'f32: 0'u8
              else: uint8(min(255, int((lum - 68.0'f32) * 2.1'f32)))
      let dstOff = (y * dw + x) * 4
      outBuf[dstOff + 0] = v
      outBuf[dstOff + 1] = v
      outBuf[dstOff + 2] = v
      outBuf[dstOff + 3] = 255'u8
  (dw, dh, outBuf)

proc cropBgraRect*(bgra: seq[uint8], w, h, rx, ry, rw, rh: int): seq[uint8] =
  ## Recorta um retângulo (rx, ry, rw, rh) de um buffer BGRA top-down com checagem de limites.
  if w <= 0 or h <= 0 or rw <= 0 or rh <= 0 or bgra.len < w * h * 4:
    return @[]
  let x0 = clamp(rx, 0, w)
  let y0 = clamp(ry, 0, h)
  let x1 = clamp(rx + rw, x0, w)
  let y1 = clamp(ry + rh, y0, h)
  let cw = x1 - x0
  let ch = y1 - y0
  if cw <= 0 or ch <= 0:
    return @[]
  result = newSeq[uint8](cw * ch * 4)
  for row in 0 ..< ch:
    let srcOff = ((y0 + row) * w + x0) * 4
    let dstOff = row * cw * 4
    copyMem(addr result[dstOff], unsafeAddr bgra[srcOff], cw * 4)

proc stashCellScreenRect*(
  winW, winH, left, top: int,
  quad = false,
  offX = 0, offY = 0
): tuple[ok: bool, x, y, w, h: float] =
  ## Calcula o retângulo da célula `(left, top)` (1-based) do baú aberto (12×12 Normal ou 24×24 Quad).
  ## Geometria proporcional 16:9 PoE 2 (referência 1440p: x=21, y=170, grid=844 px).
  if winW < 640 or winH < 480 or left <= 0 or top <= 0:
    return
  let dim = if quad: 24 else: 12
  let cLeft = clamp(left, 1, dim)
  let cTop = clamp(top, 1, dim)
  let scale = float(winH) / 1440.0
  let vpX = max(0.0, (float(winW) - float(winH) * (16.0 / 9.0)) * 0.5)
  let gridSize = 844.0 * scale
  let cell = gridSize / float(dim)
  let gx = vpX + 21.0 * scale + float(offX)
  let gy = 170.0 * scale + float(offY)
  (true, gx + float(cLeft - 1) * cell, gy + float(cTop - 1) * cell, cell, cell)

proc formatExPrice*(exalted, divInEx: float): string =
  if exalted <= 0.0: return ""
  let d = if divInEx > 1.0: divInEx else: 120.0
  if exalted >= d * 0.9:
    let v = round(exalted / d * 10.0) / 10.0
    $v & " div"
  elif exalted >= 10.0:
    $int(round(exalted)) & " ex"
  else:
    $(round(exalted * 10.0) / 10.0) & " ex"

proc loadIconSignatures*(cacheDir: string): seq[IconSig] =
  let fp = cacheDir / "icon_sigs_16x16.json"
  if not fileExists(fp): return @[]
  try:
    let j = parseJson(readFile(fp))
    if j.kind != JArray: return @[]
    for el in j:
      let nm = el{"name"}.getStr("")
      let id = el{"id"}.getStr("")
      let arr = el{"thumb"}
      if nm.len == 0 or arr == nil or arr.kind != JArray or arr.len != ThumbLen: continue
      var sig = IconSig(name: nm, id: id)
      for i in 0 ..< ThumbLen:
        sig.thumb[i] = float32(arr[i].getFloat(0.0))
      result.add(sig)
  except CatchableError:
    return @[]

proc saveIconSignatures*(cacheDir: string, sigs: seq[IconSig]) =
  try:
    createDir(cacheDir)
    var root = newJArray()
    for s in sigs:
      var arr = newJArray()
      for i in 0 ..< ThumbLen:
        arr.add(%(round(float(s.thumb[i]) * 10.0) / 10.0))
      root.add(%*{"name": s.name, "id": s.id, "thumb": arr})
    writeFile(cacheDir / "icon_sigs_16x16.json", $root)
  except CatchableError:
    discard

proc ensureIconSignatures*(cacheDir: string, priceByName: Table[string, float], forceRefresh = false): seq[IconSig] =
  ## Carrega ou constrói uma única vez o cache local de assinaturas 16x16 a partir do endpoint oficial Trade2.
  if not forceRefresh:
    let cached = loadIconSignatures(cacheDir)
    if cached.len > 0:
      return cached
  let resp = httpRequest("GET", "www.pathofexile.com", "/api/trade2/data/static", "Accept: application/json\r\n", "", 10000)
  if resp.error.len > 0 or resp.statusCode != 200 or resp.body.len < 50:
    return @[]
  var built: seq[IconSig] = @[]
  try:
    let j = parseJson(resp.body)
    let groups = j{"result"}
    if groups == nil or groups.kind != JArray: return @[]
    var fetched = 0
    for grp in groups:
      let grpIdLow = grp{"id"}.getStr("").toLowerAscii()
      let entries = grp{"entries"}
      if entries == nil or entries.kind != JArray: continue
      for e in entries:
        if fetched >= IconCacheMaxFetch: break
        let nm = e{"text"}.getStr("").strip()
        let id = e{"id"}.getStr("").strip()
        let imgPath = e{"image"}.getStr("").strip()
        if nm.len == 0 or imgPath.len == 0 or not imgPath.startsWith("/"): continue
        let nmLow = nm.toLowerAscii()
        let idLow = id.toLowerAscii()
        let isOmenOrRitual = ("omen" in grpIdLow) or ("ritual" in grpIdLow) or ("omen" in nmLow) or ("ritual" in nmLow)
        if priceByName.len > 0 and not isOmenOrRitual and
           not priceByName.hasKey(nmLow) and not priceByName.hasKey(idLow):
          continue
        let iResp = httpRequest("GET", "web.poecdn.com", imgPath, "Accept: image/png\r\n", "", 4500)
        if iResp.error.len == 0 and iResp.statusCode == 200 and iResp.body.len > 33:
          let dec = decodePngRgba(iResp.body)
          if dec.ok:
            let th = computeThumb16(dec.rgba, dec.w, dec.h, 0, 0, dec.w, dec.h, isBgra = false)
            built.add(IconSig(name: nm, id: id, thumb: th))
            inc fetched
  except CatchableError:
    discard
  if built.len > 0:
    saveIconSignatures(cacheDir, built)
  built

proc scanInventoryBgra*(
  bgra: seq[uint8],
  w, h: int,
  sigs: seq[IconSig],
  priceByName: Table[string, float],
  divInEx: float,
  maxDist = 42.0'f32,
  minVar = 120.0'f32,
  offX = 0,
  offY = 0
): seq[InventoryPriceLabel] =
  ## Analisa as 12x5 células do inventário no buffer BGRA top-down e marca `best = true` na mais valiosa.
  if bgra.len < w * h * 4 or sigs.len == 0:
    return @[]
  let g = inventoryGridRect(w, h, offX, offY)
  let cs = int(round(g.cellSize))
  if cs < 12: return @[]
  var bestIdx = -1
  var bestEx = 0.0
  for row in 0 ..< g.rows:
    for col in 0 ..< g.cols:
      let rx = int(round(g.x + float(col) * g.cellSize))
      let ry = int(round(g.y + float(row) * g.cellSize))
      if rx < 0 or ry < 0 or rx + cs > w or ry + cs > h: continue
      if cellVariance(bgra, w, h, rx, ry, cs, cs, isBgra = true) < minVar:
        continue
      let th = computeThumb16(bgra, w, h, rx, ry, cs, cs, isBgra = true)
      var nearIdx = -1
      var nearDist = 999.0'f32
      for si in 0 ..< sigs.len:
        let d = thumbDistance(th, sigs[si].thumb)
        if d < nearDist:
          nearDist = d
          nearIdx = si
      if nearIdx >= 0 and nearDist <= maxDist:
        let sig = sigs[nearIdx]
        var ex = priceByName.getOrDefault(sig.name.toLowerAscii(), 0.0)
        if ex <= 0.0:
          ex = priceByName.getOrDefault(sig.id.toLowerAscii(), 0.0)
        if ex > 0.0:
          let dVal = if divInEx > 1.0: round(ex / divInEx * 100.0) / 100.0 else: 0.0
          result.add(InventoryPriceLabel(
            col: col, row: row,
            x: rx, y: ry, w: cs, h: cs,
            name: sig.name,
            exalted: round(ex * 100.0) / 100.0,
            divine: dVal,
            label: formatExPrice(ex, divInEx),
            dist: float(round(nearDist * 10.0) / 10.0),
            best: false
          ))
          if ex > bestEx:
            bestEx = ex
            bestIdx = result.high
  if bestIdx >= 0:
    result[bestIdx].best = true

proc scanRitualBgra*(
  bgra: seq[uint8],
  w, h: int,
  sigs: seq[IconSig],
  priceByName: Table[string, float],
  divInEx: float,
  maxDist = 42.0'f32,
  minVar = 120.0'f32,
  offX = 0,
  offY = 0
): seq[RitualPriceLabel] =
  ## Analisa a grade 12x10 de recompensas do Altar de Ritual no buffer BGRA top-down e marca `best = true` na mais valiosa.
  if bgra.len < w * h * 4 or sigs.len == 0:
    return @[]
  let g = ritualGridRect(w, h, offX, offY)
  let cs = int(round(g.cellSize))
  if cs < 12: return @[]
  var bestIdx = -1
  var bestEx = 0.0
  for row in 0 ..< g.rows:
    for col in 0 ..< g.cols:
      let rx = int(round(g.x + float(col) * g.cellSize))
      let ry = int(round(g.y + float(row) * g.cellSize))
      if rx < 0 or ry < 0 or rx + cs > w or ry + cs > h: continue
      if cellVariance(bgra, w, h, rx, ry, cs, cs, isBgra = true) < minVar:
        continue
      let th = computeThumb16(bgra, w, h, rx, ry, cs, cs, isBgra = true)
      var nearIdx = -1
      var nearDist = 999.0'f32
      for si in 0 ..< sigs.len:
        let d = thumbDistance(th, sigs[si].thumb)
        if d < nearDist:
          nearDist = d
          nearIdx = si
      if nearIdx >= 0 and nearDist <= maxDist:
        let sig = sigs[nearIdx]
        var ex = priceByName.getOrDefault(sig.name.toLowerAscii(), 0.0)
        if ex <= 0.0:
          ex = priceByName.getOrDefault(sig.id.toLowerAscii(), 0.0)
        if ex > 0.0:
          let dVal = if divInEx > 1.0: round(ex / divInEx * 100.0) / 100.0 else: 0.0
          result.add(RitualPriceLabel(
            col: col, row: row,
            x: rx, y: ry, w: cs, h: cs,
            name: sig.name,
            exalted: round(ex * 100.0) / 100.0,
            divine: dVal,
            label: formatExPrice(ex, divInEx),
            dist: float(round(nearDist * 10.0) / 10.0),
            best: false
          ))
          if ex > bestEx:
            bestEx = ex
            bestIdx = result.high
  if bestIdx >= 0:
    result[bestIdx].best = true

proc writeBmp32TopDown(path: string, bgra: seq[uint8], w, h: int): bool =
  ## Grava buffer BGRA como BMP 32-bit bottom-up (biHeight > 0, alpha opaco 255)
  ## para máxima compatibilidade com `Windows.Graphics.Imaging.BitmapDecoder` (WIC).
  if w <= 0 or h <= 0 or bgra.len < w * h * 4: return false
  let rowBytes = w * 4
  let dataLen = rowBytes * h
  let fileSize = 54 + dataLen
  var hdr = newString(54)
  proc putU32(s: var string, off: int, v: uint32) =
    s[off + 0] = char(v and 0xFF'u32)
    s[off + 1] = char((v shr 8) and 0xFF'u32)
    s[off + 2] = char((v shr 16) and 0xFF'u32)
    s[off + 3] = char((v shr 24) and 0xFF'u32)
  proc putU16(s: var string, off: int, v: uint16) =
    s[off + 0] = char(v and 0xFF'u16)
    s[off + 1] = char((v shr 8) and 0xFF'u16)
  hdr[0] = 'B'; hdr[1] = 'M'
  putU32(hdr, 2, uint32(fileSize))
  putU32(hdr, 10, 54'u32)
  putU32(hdr, 14, 40'u32) # BITMAPINFOHEADER
  putU32(hdr, 18, uint32(w))
  putU32(hdr, 22, uint32(h)) # bottom-up (compatibilidade WIC)
  putU16(hdr, 26, 1'u16)
  putU16(hdr, 28, 32'u16)
  putU32(hdr, 30, 0'u32) # BI_RGB
  putU32(hdr, 34, uint32(dataLen))
  var rowBuf = newSeq[uint8](rowBytes)
  try:
    var f = open(path, fmWrite)
    defer: f.close()
    discard f.writeBuffer(unsafeAddr hdr[0], 54)
    for y in countdown(h - 1, 0):
      let srcOff = y * rowBytes
      copyMem(addr rowBuf[0], unsafeAddr bgra[srcOff], rowBytes)
      for x in 0 ..< w:
        rowBuf[x * 4 + 3] = 255'u8
      discard f.writeBuffer(addr rowBuf[0], rowBytes)
    true
  except CatchableError:
    false

proc parseQtyAndName(line: string): tuple[qty: int, name: string] =
  let t = line.strip()
  var i = 0
  while i < t.len and t[i].isDigit:
    inc i
  if i > 0 and i < t.len and (t[i] == 'x' or t[i] == 'X'):
    try:
      let q = max(1, parseInt(t[0 ..< i]))
      return (q, t[i + 1 .. ^1].strip())
    except CatchableError:
      discard
  (1, t)

proc matchPriceByName(rawName: string, priceByName: Table[string, float]): tuple[name: string, ex: float] =
  let key = rawName.toLowerAscii().strip()
  if key.len < 3: return ("", 0.0)
  if priceByName.hasKey(key):
    return (rawName, priceByName[key])
  var bestKey = ""
  var bestScore = 0
  for k, v in priceByName:
    if k.len < 4 or v <= 0.0: continue
    if key in k or k in key:
      let sc = min(k.len, key.len)
      if sc > bestScore:
        bestScore = sc
        bestKey = k
  if bestKey.len > 0 and bestScore >= max(5, key.len div 2):
    return (bestKey, priceByName[bestKey])
  ("", 0.0)

var gOcrSeq = 0

proc runWindowsOcrLines*(
  bgra: seq[uint8],
  w, h, ox, oy: int,
  timeoutMs = 6000
): seq[OcrLineBox] =
  ## Executa OCR nativo do Windows (`Windows.Media.Ocr.OcrEngine`) em modo one-shot sobre o BMP temporário.
  if w <= 0 or h <= 0 or bgra.len < w * h * 4:
    return @[]
  inc gOcrSeq
  let tag = $getCurrentProcessId() & "_" & $gOcrSeq
  let bmpPath = getTempDir() / ("gde_ocr_crop_" & tag & ".bmp")
  if not writeBmp32TopDown(bmpPath, bgra, w, h):
    return @[]
  defer:
    if fileExists(bmpPath):
      try: removeFile(bmpPath)
      except CatchableError: discard

  let psScript = """
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
function Await($op,$t){$tk=$asTask.MakeGenericMethod($t).Invoke($null,@($op));$tk.Wait(-1)|Out-Null;$tk.Result}
$f=Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:GDE_OCR_BMP)) ([Windows.Storage.StorageFile])
$s=Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
  $d=Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $b=Await ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $e=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if($null -eq $e){'[]';exit 0}
  $r=Await ($e.RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])
  $out=@()
  foreach($ln in $r.Lines){
    $x0=[int]::MaxValue;$y0=[int]::MaxValue;$x1=0;$y1=0;$hasW=$false
    foreach($wd in $ln.Words){
      $br=$wd.BoundingRect
      $bx=[int]$br.X;$by=[int]$br.Y
      $ex=$bx+[int]$br.Width;$ey=$by+[int]$br.Height
      if($bx -lt $x0){$x0=$bx};if($by -lt $y0){$y0=$by}
      if($ex -gt $x1){$x1=$ex};if($ey -gt $y1){$y1=$ey}
      $hasW=$true
    }
    if(-not $hasW){continue}
    $out+=@{text=$ln.Text;x=$x0;y=$y0;w=($x1-$x0);h=($y1-$y0)}
  }
  ConvertTo-Json -InputObject @($out) -Compress
} finally {
  if($null -ne $s){$s.Dispose()}
}
"""
  let psPath = getTempDir() / ("gde_ocr_run_" & tag & ".ps1")
  try:
    writeFile(psPath, psScript)
  except CatchableError:
    return @[]
  defer:
    if fileExists(psPath):
      try: removeFile(psPath)
      except CatchableError: discard

  putEnv("GDE_OCR_BMP", bmpPath)
  defer: delEnv("GDE_OCR_BMP")
  var output = ""
  var p: Process = nil
  try:
    p = startProcess("powershell.exe",
      args = @["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", psPath],
      options = {poUsePath, poStdErrToStdOut})
    var elapsed = 0
    while p.running() and elapsed < timeoutMs:
      sleep(25)
      elapsed += 25
    if p.running():
      try: p.terminate()
      except CatchableError: discard
      return @[]
    output = p.outputStream.readAll()
  except CatchableError:
    return @[]
  finally:
    if p != nil:
      try: p.close()
      except CatchableError: discard
  let trimmed = output.strip()
  if trimmed.len < 2 or not (trimmed.startsWith("[") or trimmed.startsWith("{")):
    return @[]
  try:
    let parsed = parseJson(if trimmed.startsWith("["): trimmed else: "[" & trimmed & "]")
    for el in parsed:
      let rawText = el{"text"}.getStr("").strip()
      if rawText.len < 2: continue
      result.add(OcrLineBox(
        text: rawText,
        x: ox + el{"x"}.getInt(0),
        y: oy + el{"y"}.getInt(0),
        w: el{"w"}.getInt(0),
        h: el{"h"}.getInt(0)
      ))
  except CatchableError:
    return @[]

proc matchTacticalOcrLines*(boxes: seq[OcrLineBox]): seq[TacticalOcrBadge] =
  ## Analisa linhas de OCR já capturadas (zero OCR extra!) para destacar:
  ##   - Boons/Afflictions do Trial of the Sekhemas
  ##   - Mods do Trial of Chaos (Ultimatum)
  ##   - Remnants letais/brick da Expedição
  const Rules = [
    # Sekhemas Boons (good)
    ("hare foot", "Boon S: +40% MS", "good", "sekhemas"),
    ("silver tongue", "Boon S: -50% Merchant", "good", "sekhemas"),
    ("moment of peace", "Boon S: Imune pós-hit", "good", "sekhemas"),
    ("honed blade", "Boon A: +50% Dano", "good", "sekhemas"),
    ("rusted mallet", "Boon A: Mobs lentos", "good", "sekhemas"),
    # Sekhemas Afflictions (danger / warn)
    ("deceptive mirror", "EVITAR: Sala aleatória!", "danger", "sekhemas"),
    ("glass shard", "RUN-ENDER: Dano Honour!", "danger", "sekhemas"),
    ("shattered shield", "EVITAR: Sem defesas!", "danger", "sekhemas"),
    ("hungry fangs", "EVITAR: +Dreno Honour", "danger", "sekhemas"),
    ("unknown rooms", "EVITAR: Esconde salas", "warn", "sekhemas"),
    # Trial of Chaos (danger / good)
    ("stalking shade", "LETAL: Aplica Ruin!", "danger", "chaos"),
    ("impending doom", "LETAL: Explosões enormes", "danger", "chaos"),
    ("blood globules", "PERIGO: Esferas físicas", "danger", "chaos"),
    ("volatile fiends", "PERIGO: Explodem ao morrer", "danger", "chaos"),
    ("ruin", "PERIGO: 7 stacks = derrota", "danger", "chaos"),
    ("shielding", "OK: Gerenciável", "good", "chaos"),
    ("hasted", "OK: Gerenciável", "good", "chaos"),
    # Expedition Remnants (danger)
    ("immune to fire", "BRICK: Imune Fogo!", "danger", "expedition"),
    ("immune to cold", "BRICK: Imune Frio!", "danger", "expedition"),
    ("immune to lightning", "BRICK: Imune Raio!", "danger", "expedition"),
    ("immune to physical", "BRICK: Imune Físico!", "danger", "expedition"),
    ("immune to chaos", "BRICK: Imune Caos!", "danger", "expedition"),
    ("imune a fogo", "BRICK: Imune Fogo!", "danger", "expedition"),
    ("imune a frio", "BRICK: Imune Frio!", "danger", "expedition"),
    ("imune a raio", "BRICK: Imune Raio!", "danger", "expedition"),
    ("imune a fisico", "BRICK: Imune Físico!", "danger", "expedition"),
    ("imune a caos", "BRICK: Imune Caos!", "danger", "expedition"),
    ("cull players below", "BRICK: Cull 20% Vida!", "danger", "expedition"),
    ("hits cannot be evaded", "PERIGO: Sem Evasão!", "danger", "expedition"),
    ("cannot be leeched", "PERIGO: Sem Leech!", "warn", "expedition"),
    # Sekhemas Floor / Room Planner OCR (Lailloken/Exile-UI style)
    ("sacred water fountain", "Sala S: Água Sagrada", "good", "sekhemas-room"),
    ("honour restore", "Sala S: Restaura Honour", "good", "sekhemas-room"),
    ("merchant", "Sala A: Comprador (Boons)", "good", "sekhemas-room"),
    ("golden key", "Sala A: Chave Dourada", "good", "sekhemas-room"),
    ("silver key", "Sala B: Chave Prateada", "good", "sekhemas-room"),
    ("bronze key", "Sala C: Chave Bronze", "warn", "sekhemas-room"),
    ("pledge to balbala", "Sala: Pacto Balbala", "warn", "sekhemas-room"),
    ("gauntlet", "Sala: Armadilhas (Cuidado)", "warn", "sekhemas-room"),
    ("hourglass", "Sala: Ampulheta (Tempo)", "warn", "sekhemas-room"),
    ("chalice", "Sala: Cálice (Rares)", "warn", "sekhemas-room"),
    ("escape", "Sala: Fuga (Rápida)", "good", "sekhemas-room"),
  ]
  for b in boxes:
    let low = b.text.toLowerAscii().strip()
    if low.len < 4: continue
    for (needle, lbl, tone, cat) in Rules:
      if needle in low:
        result.add(TacticalOcrBadge(
          x: b.x, y: b.y, w: b.w, h: b.h,
          rawText: b.text, label: lbl, tone: tone, category: cat
        ))
        break

proc scanExpeditionAndTacticalOcr*(
  bgra: seq[uint8],
  w, h, ox, oy: int,
  priceByName: Table[string, float],
  divInEx: float
): tuple[expedition: seq[ExpeditionPriceLabel], tactical: seq[TacticalOcrBadge]] =
  ## Executa UMA única leitura OCR one-shot e alimenta tanto preços da Expedição
  ## quanto badges táticos de Trials (Sekhemas/Chaos) e Remnants brick.
  if bgra.len < w * h * 4:
    return
  let lines = runWindowsOcrLines(bgra, w, h, ox, oy)
  if lines.len == 0:
    return
  result.tactical = matchTacticalOcrLines(lines)
  if priceByName.len == 0:
    return
  var bestIdx = -1
  var bestTotal = 0.0
  for ln in lines:
    let rawText = ln.text.strip()
    if rawText.len < 3: continue
    let (qty, nm) = parseQtyAndName(rawText)
    let (matched, unitEx) = matchPriceByName(nm, priceByName)
    if unitEx > 0.0:
      let tot = unitEx * float(qty)
      result.expedition.add(ExpeditionPriceLabel(
        x: ln.x, y: ln.y, w: ln.w, h: ln.h,
        rawText: rawText, matchedName: matched, qty: qty,
        unitEx: round(unitEx * 100.0) / 100.0,
        totalEx: round(tot * 100.0) / 100.0,
        label: formatExPrice(tot, divInEx),
        best: false
      ))
      if tot > bestTotal:
        bestTotal = tot
        bestIdx = result.expedition.high
  if bestIdx >= 0:
    result.expedition[bestIdx].best = true

proc scanExpeditionOcr*(
  bgra: seq[uint8],
  w, h, ox, oy: int,
  priceByName: Table[string, float],
  divInEx: float
): seq[ExpeditionPriceLabel] =
  ## Analisa linhas de recompensa da Expedição via OCR nativo one-shot e marca `best = true` na mais valiosa.
  if bgra.len < w * h * 4 or priceByName.len == 0:
    return @[]
  let lines = runWindowsOcrLines(bgra, w, h, ox, oy)
  var bestIdx = -1
  var bestTotal = 0.0
  for ln in lines:
    let rawText = ln.text.strip()
    if rawText.len < 3: continue
    let (qty, nm) = parseQtyAndName(rawText)
    let (matched, unitEx) = matchPriceByName(nm, priceByName)
    if unitEx > 0.0:
      let tot = unitEx * float(qty)
      result.add(ExpeditionPriceLabel(
        x: ln.x,
        y: ln.y,
        w: ln.w,
        h: ln.h,
        rawText: rawText,
        matchedName: matched,
        qty: qty,
        unitEx: round(unitEx * 100.0) / 100.0,
        totalEx: round(tot * 100.0) / 100.0,
        label: formatExPrice(tot, divInEx),
        best: false
      ))
      if tot > bestTotal:
        bestTotal = tot
        bestIdx = result.high
  if bestIdx >= 0:
    result[bestIdx].best = true

proc normalizeQuestText(s: string): string =
  result = newStringOfCap(s.len)
  var prevSpace = true
  for ch in s.toLowerAscii():
    if ch in {'a'..'z', '0'..'9'}:
      result.add(ch)
      prevSpace = false
    elif not prevSpace:
      result.add(' ')
      prevSpace = true
  result = result.strip()

proc questTokens(norm: string): HashSet[string] =
  const StopWords = ["the", "to", "of", "and", "in", "on", "at", "for", "a", "an", "with", "from", "by", "de", "do", "da", "e", "o", "para", "com", "na", "no"]
  for tok in norm.splitWhitespace():
    if tok.len >= 2 and tok notin StopWords:
      result.incl(tok)

const HudQuestAliases = [
  ("finding the forge", "g1_13_2"),
  ("ominous altars", "g1_12"),
  ("the lost lute", "g1_13_1"),
  ("the trail of corruption", "g1_11"),
  ("secrets in the dark", "g1_5"),
  ("sorrow among stones", "g1_7"),
  ("the mad wolf of ogham", "g1_15"),
  ("the city of seven waters", "g2_13"),
  ("a crown of stone", "g2_12"),
  ("legacy of the vaal", "g3_17"),
  ("reaching clearfell", "g1_town"),
  ("a theft of ivory", "g2_town"),
  ("earning passage", "g2_town"),
]

proc diceBigramSim(a, b: string): float =
  ## Similaridade de bigramas de Dice (0..1) para tolerar 1-2 erros de OCR em HUD comprimido.
  if a.len < 2 or b.len < 2: return 0.0
  var ba = initHashSet[string]()
  var bb = initHashSet[string]()
  for i in 0 ..< a.len - 1: ba.incl(a[i .. i + 1])
  for i in 0 ..< b.len - 1: bb.incl(b[i .. i + 1])
  var inter = 0
  for g in ba:
    if g in bb: inc inter
  (2.0 * float(inter)) / float(ba.len + bb.len)

proc matchQuestLinesToSteps*(
  ocrLines: seq[string],
  steps: seq[CampaignStep],
  enTitles: Table[string, string],
  currentStepIdx: int,
  areas: Table[string, AreaInfo] = initTable[string, AreaInfo](),
  questAliasesPt: Table[string, string] = initTable[string, string]()
): QuestScanResult =
  ## Correlaciona linhas de texto lidas do tracker de quests (EN ou PT-BR via `quests.json`
  ## e objetivos "Travel to <Area>") com os passos da campanha usando `guide.json` + `areas.json`.
  ## Prioriza o primeiro passo ativo no ato atual e >= currentStepIdx para evitar saltos falsos.
  result.matchedStepIdx = -1
  if ocrLines.len == 0 or steps.len == 0:
    return
  var normLines: seq[tuple[raw, norm: string, toks: HashSet[string]]] = @[]
  for raw in ocrLines:
    let n = normalizeQuestText(raw)
    if n.len >= 4:
      normLines.add((raw, n, questTokens(n)))
    # Mapeia nomes de quest em PT-BR (de quests.json) para o nome oficial em EN.
    if questAliasesPt.len > 0:
      let lowRaw = raw.toLowerAscii().strip()
      for ptKey, enVal in questAliasesPt:
        if ptKey.len >= 5 and (ptKey in lowRaw or lowRaw in ptKey):
          let enNorm = normalizeQuestText(enVal)
          if enNorm.len >= 4:
            normLines.add((raw, enNorm, questTokens(enNorm)))
          break
  if normLines.len == 0:
    return

  let curIdx = clamp(currentStepIdx, 0, steps.high)
  let curAct = steps[curIdx].act
  var bestIdx = -1
  var bestScore = 0.0
  var bestTitle = ""
  var bestLines: seq[string] = @[]

  for i, st in steps:
    var candidates: seq[tuple[text: string, bonus: float]] = @[]
    let enT = enTitles.getOrDefault(st.id, "").strip()
    if enT.len > 0: candidates.add((enT, 0.0))
    if st.title.strip().len > 0: candidates.add((st.title.strip(), 0.0))
    for rw in st.rewards:
      if rw.quest.strip().len > 0:
        candidates.add((rw.quest.strip(), 2.0))
    if areas.hasKey(st.areaId):
      let an = areas[st.areaId].name.strip()
      if an.len >= 5:
        candidates.add(("travel to " & an, 4.0))
        candidates.add(("enter " & an, 3.0))
    if areas.hasKey(st.targetAreaId):
      let tn = areas[st.targetAreaId].name.strip()
      if tn.len >= 5:
        candidates.add(("travel to " & tn, 4.0))
        candidates.add(("enter " & tn, 3.0))
    for (qAlias, qArea) in HudQuestAliases:
      if st.areaId == qArea:
        candidates.add((qAlias, 3.5))
    if candidates.len == 0: continue

    var stepBestScore = 0.0
    var stepLines: seq[string] = @[]
    for cand in candidates:
      let cn = normalizeQuestText(cand.text)
      if cn.len < 4: continue
      let cToks = questTokens(cn)
      if cToks.len == 0: continue
      for ln in normLines:
        var score = 0.0
        if cn.len >= 8 and (cn in ln.norm or ln.norm in cn):
          score = 10.0 + float(min(cn.len, ln.norm.len)) * 0.05 + cand.bonus
        else:
          var overlap = 0
          for t in cToks:
            if t in ln.toks:
              inc overlap
          if overlap >= 2:
            let ratio = float(overlap) / float(cToks.len)
            score = float(overlap) * 2.0 + ratio * 3.0 + cand.bonus * 0.5
          elif cn.len >= 10 and ln.norm.len >= 8:
            let sim = diceBigramSim(cn, ln.norm)
            if sim >= 0.62:
              score = sim * 8.0 + cand.bonus * 0.5
        if score > 0.0:
          if st.act == curAct:
            score += 2.5
          elif abs(st.act - curAct) > 1:
            score -= 3.0
          if i >= curIdx and i <= curIdx + 15:
            # Pequeno bônus de proximidade evita pular etapas quando múltiplas quests estão visíveis.
            score += 2.0 - float(i - curIdx) * 0.08
          elif i < curIdx:
            score -= 0.5
          if score > stepBestScore:
            stepBestScore = score
            stepLines = @[ln.raw]
    if stepBestScore >= 4.0 and stepBestScore > bestScore:
      bestScore = stepBestScore
      bestIdx = i
      bestTitle = if enT.len > 0: enT else: st.title
      bestLines = stepLines

  if bestIdx >= 0:
    result.ok = true
    result.matchedStepIdx = bestIdx
    result.matchedStepId = steps[bestIdx].id
    result.matchedTitle = bestTitle
    result.matchedLines = bestLines
    result.advanced = (bestIdx > curIdx)
    if bestIdx > curIdx:
      let targetAct = steps[bestIdx].act
      for i in curIdx ..< bestIdx:
        if steps[i].act == targetAct:
          result.completedStepIds.add(steps[i].id)

proc scanQuestTrackerOcr*(
  bgra: seq[uint8],
  w, h: int,
  steps: seq[CampaignStep],
  enTitles: Table[string, string],
  currentStepIdx: int,
  areas: Table[string, AreaInfo] = initTable[string, AreaInfo](),
  questAliasesPt: Table[string, string] = initTable[string, string]()
): QuestScanResult =
  ## Captura one-shot da região direita do tracker de quests (abaixo do minimapa),
  ## aplica upscale 2x + alto contraste e correlaciona via OCR nativo do Windows (EN e PT-BR).
  result.matchedStepIdx = -1
  if bgra.len < w * h * 4 or steps.len == 0:
    return
  let cr = questTrackerCropRect(w, h)
  if cr.w < 40 or cr.h < 40:
    return
  let cropped = cropBgraRect(bgra, w, h, cr.x, cr.y, cr.w, cr.h)
  if cropped.len == 0:
    return
  let prep = preprocessBgraForOcr(cropped, cr.w, cr.h, scale = 2)
  let ocrBoxes = runWindowsOcrLines(prep.bgra, prep.w, prep.h, cr.x, cr.y)
  var lines: seq[string] = @[]
  for b in ocrBoxes:
    lines.add(b.text)
  matchQuestLinesToSteps(lines, steps, enTitles, currentStepIdx, areas, questAliasesPt)

proc shouldAutoDismissOverlay*(
  shownMs, nowMs: uint64,
  anchorX, anchorY, curX, curY: int32,
  pinned, cursorInInteractive: bool,
  graceMs = 1200'u64,
  moveThresholdPx = 160'i32,
  idleTimeoutMs = 9000'u64
): bool =
  ## Decide se rótulos flutuantes do `ovScreenScan` devem fechar automaticamente
  ## quando o mouse volta a andar pelo jogo ou após timeout, respeitando `pinned`/hover.
  if pinned or cursorInInteractive:
    return false
  if nowMs < shownMs or (nowMs - shownMs) < graceMs:
    return false
  if (nowMs - shownMs) >= idleTimeoutMs:
    return true
  let dist = abs(curX - anchorX) + abs(curY - anchorY)
  dist > moveThresholdPx
