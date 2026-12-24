## Clean-room Screen Scanner for Path of Exile 2 (pure Nim, zero external deps, 0% GPU, 0 memory reads).
## Features:
##   - Pure-Nim PNG RGBA decoder (8-bit colorType 0/2/3/4/6, scanline filters 0..4, inflateZlib)
##   - 16x16 alpha-weighted RGBA thumbnail icon matcher for the 12x5 PoE 2 inventory grid
##   - Local signature cache (`icon_sigs_16x16.json`) built once from official Trade2 static icons
##   - One-shot native Windows `Windows.Media.Ocr.OcrEngine` Expedition reward line scanner (BMP 32-bit)

import std/[os, osproc, json, strutils, tables, math]
import inflate_pure, win32

const
  ThumbSize* = 16
  ThumbLen* = ThumbSize * ThumbSize * 4
  PngSig = "\x89PNG\r\n\x1a\n"
  MaxPngBytes = 16 * 1024 * 1024
  IconCacheMaxFetch = 180

type
  IconSig* = object
    name*: string
    id*: string
    thumb*: array[ThumbLen, float32]

  InventoryPriceLabel* = object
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

proc inventoryGridRect*(winW, winH: int): tuple[x, y, cellSize: float, cols, rows: int] =
  ## Geometria proporcional da grade 12x5 do inventário PoE 2 (ancorada à direita pela altura).
  let s = (float(winH) * 52.68) / 1080.0
  let x = float(winW) - (float(winH) * 649.0) / 1080.0
  let y = (float(winH) * 590.0) / 1080.0
  (x, y, s, 12, 5)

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
      let entries = grp{"entries"}
      if entries == nil or entries.kind != JArray: continue
      for e in entries:
        if fetched >= IconCacheMaxFetch: break
        let nm = e{"text"}.getStr("").strip()
        let id = e{"id"}.getStr("").strip()
        let imgPath = e{"image"}.getStr("").strip()
        if nm.len == 0 or imgPath.len == 0 or not imgPath.startsWith("/"): continue
        if priceByName.len > 0 and not priceByName.hasKey(nm.toLowerAscii()) and not priceByName.hasKey(id.toLowerAscii()):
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
  minVar = 120.0'f32
): seq[InventoryPriceLabel] =
  ## Analisa as 12x5 células do inventário no buffer BGRA top-down e marca `best = true` na mais valiosa.
  if bgra.len < w * h * 4 or sigs.len == 0:
    return @[]
  let g = inventoryGridRect(w, h)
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

proc writeBmp32TopDown(path: string, bgra: seq[uint8], w, h: int): bool =
  ## Grava buffer BGRA top-down como BMP 32-bit padrão (cabeçalho 54 bytes, zero deps).
  if w <= 0 or h <= 0 or bgra.len < w * h * 4: return false
  let dataLen = w * h * 4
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
  putU32(hdr, 22, uint32(cast[uint32](int32(-h)))) # top-down
  putU16(hdr, 26, 1'u16)
  putU16(hdr, 28, 32'u16)
  putU32(hdr, 30, 0'u32) # BI_RGB
  putU32(hdr, 34, uint32(dataLen))
  try:
    var f = open(path, fmWrite)
    defer: f.close()
    discard f.writeBuffer(unsafeAddr hdr[0], 54)
    discard f.writeBuffer(unsafeAddr bgra[0], dataLen)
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

proc scanExpeditionOcr*(
  bgra: seq[uint8],
  w, h, ox, oy: int,
  priceByName: Table[string, float],
  divInEx: float
): seq[ExpeditionPriceLabel] =
  ## Executa OCR nativo do Windows (`Windows.Media.Ocr.OcrEngine`) em modo one-shot sobre o BMP temporário.
  if bgra.len < w * h * 4 or priceByName.len == 0:
    return @[]
  let bmpPath = getTempDir() / "gde_ocr_crop.bmp"
  if not writeBmp32TopDown(bmpPath, bgra, w, h):
    return @[]
  defer:
    if fileExists(bmpPath):
      try: removeFile(bmpPath)
      except CatchableError: discard

  let psScript = """
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
function Await($op,$t){$tk=$asTask.MakeGenericMethod($t).Invoke($null,@($op));$tk.Wait(-1)|Out-Null;$tk.Result}
$f=Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:GDE_OCR_BMP)) ([Windows.Storage.StorageFile])
$s=Await ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$d=Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
$b=Await ($d.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$e=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if($null -eq $e){'[]';exit 0}
$r=Await ($e.RecognizeAsync($b)) ([Windows.Media.Ocr.OcrResult])
$out=@()
foreach($ln in $r.Lines){
  if($ln.Words.Count -eq 0){continue}
  $x0=[int]$ln.Words[0].BoundingRect.X;$y0=[int]$ln.Words[0].BoundingRect.Y
  $x1=$x0+[int]$ln.Words[0].BoundingRect.Width;$y1=$y0+[int]$ln.Words[0].BoundingRect.Height
  foreach($wd in $ln.Words){
    $bx=[int]$wd.BoundingRect.X;$by=[int]$wd.BoundingRect.Y
    $ex=$bx+[int]$wd.BoundingRect.Width;$ey=$by+[int]$wd.BoundingRect.Height
    if($bx -lt $x0){$x0=$bx};if($by -lt $y0){$y0=$by}
    if($ex -gt $x1){$x1=$ex};if($ey -gt $y1){$y1=$ey}
  }
  $out+=@{text=$ln.Text;x=$x0;y=$y0;w=($x1-$x0);h=($y1-$y0)}
}
$out|ConvertTo-Json -Compress
"""
  putEnv("GDE_OCR_BMP", bmpPath)
  defer: delEnv("GDE_OCR_BMP")
  let (output, rc) = execCmdEx("powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command " & quoteShell(psScript))
  if rc != 0 or output.strip().len < 2:
    return @[]
  var bestIdx = -1
  var bestTotal = 0.0
  try:
    let trimmed = output.strip()
    let parsed = parseJson(if trimmed.startsWith("["): trimmed else: "[" & trimmed & "]")
    for el in parsed:
      let rawText = el{"text"}.getStr("").strip()
      if rawText.len < 3: continue
      let (qty, nm) = parseQtyAndName(rawText)
      let (matched, unitEx) = matchPriceByName(nm, priceByName)
      if unitEx > 0.0:
        let tot = unitEx * float(qty)
        result.add(ExpeditionPriceLabel(
          x: ox + el{"x"}.getInt(0),
          y: oy + el{"y"}.getInt(0),
          w: el{"w"}.getInt(0),
          h: el{"h"}.getInt(0),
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
  except CatchableError:
    return @[]
  if bestIdx >= 0:
    result[bestIdx].best = true
