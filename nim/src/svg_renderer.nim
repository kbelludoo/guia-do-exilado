## Lightweight native SVG vector parser & Win32/GDI renderer for PoE 2 area layouts.
## Supports <svg viewBox>, <g transform/stroke/fill>, <path d="M Q L H V C Z">, <rect>, <circle>, <line>.

import std/[os, strutils, math]
import win32

type
  SvgShapeKind* = enum
    skPath
    skRect
    skCircle
    skLine

  SvgShape* = object
    kind*: SvgShapeKind
    points*: seq[tuple[x, y: float]]
    closed*: bool
    strokeColor*: COLORREF
    hasStroke*: bool
    strokeWidth*: float
    fillColor*: COLORREF
    hasFill*: bool
    rx*, ry*, rw*, rh*: float

  SvgDoc* = object
    viewX*, viewY*, viewW*, viewH*: float
    shapes*: seq[SvgShape]

  SvgTransform = object
    tx, ty, sx, sy: float

proc parseHexColor(s: string, def = rgb(205'u8, 196'u8, 181'u8)): tuple[ok: bool, col: COLORREF] =
  let t = s.strip().toLowerAscii()
  if t.len == 0 or t == "none":
    return (false, def)
  if t.startsWith("#"):
    var hex = t[1 .. ^1]
    if hex.len == 3:
      hex = $hex[0] & $hex[0] & $hex[1] & $hex[1] & $hex[2] & $hex[2]
    if hex.len == 6:
      try:
        let r = uint8(parseHexInt(hex[0 .. 1]))
        let g = uint8(parseHexInt(hex[2 .. 3]))
        let b = uint8(parseHexInt(hex[4 .. 5]))
        return (true, rgb(r, g, b))
      except CatchableError:
        discard
  (true, def)

proc extractAttr(tag, attrName: string): string =
  let key = attrName & "=\""
  var p = tag.find(key)
  var quote = '"'
  if p < 0:
    let key2 = attrName & "='"
    p = tag.find(key2)
    quote = '\''
    if p < 0: return ""
    p += key2.len
  else:
    p += key.len
  let q = tag.find(quote, p)
  if q < 0: return ""
  tag[p ..< q]

proc parseTransform(s: string, parent: SvgTransform): SvgTransform =
  result = parent
  let t = s.strip()
  if t.len == 0: return
  let trPos = t.find("translate(")
  if trPos >= 0:
    let e = t.find(')', trPos)
    if e > trPos:
      let inner = t[trPos + 10 ..< e].replace(",", " ").splitWhitespace()
      try:
        if inner.len >= 1: result.tx += parseFloat(inner[0]) * parent.sx
        if inner.len >= 2: result.ty += parseFloat(inner[1]) * parent.sy
      except CatchableError: discard
  let scPos = t.find("scale(")
  if scPos >= 0:
    let e = t.find(')', scPos)
    if e > scPos:
      let inner = t[scPos + 6 ..< e].replace(",", " ").splitWhitespace()
      try:
        if inner.len == 1:
          let v = parseFloat(inner[0])
          result.sx *= v
          result.sy *= v
        elif inner.len >= 2:
          result.sx *= parseFloat(inner[0])
          result.sy *= parseFloat(inner[1])
      except CatchableError: discard

proc tokenizePath(d: string): seq[string] =
  var i = 0
  while i < d.len:
    let ch = d[i]
    if ch in {' ', '\t', '\r', '\n', ','}:
      inc i
    elif ch in {'M', 'm', 'L', 'l', 'H', 'h', 'V', 'v', 'Q', 'q', 'C', 'c', 'A', 'a', 'Z', 'z'}:
      result.add($ch)
      inc i
    else:
      let start = i
      if ch in {'-', '+'}: inc i
      var hasDot = false
      while i < d.len and (d[i].isDigit or (d[i] == '.' and not hasDot)):
        if d[i] == '.': hasDot = true
        inc i
      if i > start:
        result.add(d[start ..< i])
      else:
        inc i

proc nextNum(toks: seq[string], idx: var int): float =
  if idx >= toks.len: return 0.0
  try:
    result = parseFloat(toks[idx])
  except CatchableError:
    result = 0.0
  inc idx

proc parsePathD(d: string, tf: SvgTransform): tuple[pts: seq[tuple[x, y: float]], closed: bool] =
  let toks = tokenizePath(d)
  var i = 0
  var cmd = ' '
  var cx = 0.0
  var cy = 0.0
  var sx = 0.0
  var sy = 0.0

  template addPt(px, py: float) =
    result.pts.add((tf.tx + px * tf.sx, tf.ty + py * tf.sy))

  while i < toks.len:
    let tk = toks[i]
    if tk.len == 1 and tk[0] in {'M', 'm', 'L', 'l', 'H', 'h', 'V', 'v', 'Q', 'q', 'C', 'c', 'A', 'a', 'Z', 'z'}:
      cmd = tk[0]
      inc i
      if cmd in {'Z', 'z'}:
        addPt(sx, sy)
        result.closed = true
        cx = sx; cy = sy
      continue

    case cmd
    of 'M':
      cx = nextNum(toks, i); cy = nextNum(toks, i)
      sx = cx; sy = cy
      addPt(cx, cy)
      cmd = 'L'
    of 'm':
      cx += nextNum(toks, i); cy += nextNum(toks, i)
      sx = cx; sy = cy
      addPt(cx, cy)
      cmd = 'l'
    of 'L':
      cx = nextNum(toks, i); cy = nextNum(toks, i)
      addPt(cx, cy)
    of 'l':
      cx += nextNum(toks, i); cy += nextNum(toks, i)
      addPt(cx, cy)
    of 'H':
      cx = nextNum(toks, i); addPt(cx, cy)
    of 'h':
      cx += nextNum(toks, i); addPt(cx, cy)
    of 'V':
      cy = nextNum(toks, i); addPt(cx, cy)
    of 'v':
      cy += nextNum(toks, i); addPt(cx, cy)
    of 'Q', 'q':
      let rel = (cmd == 'q')
      let qx = nextNum(toks, i) + (if rel: cx else: 0.0)
      let qy = nextNum(toks, i) + (if rel: cy else: 0.0)
      let ex = nextNum(toks, i) + (if rel: cx else: 0.0)
      let ey = nextNum(toks, i) + (if rel: cy else: 0.0)
      for step in 1 .. 4:
        let t = float(step) / 4.0
        let u = 1.0 - t
        let bx = u * u * cx + 2.0 * u * t * qx + t * t * ex
        let by = u * u * cy + 2.0 * u * t * qy + t * t * ey
        addPt(bx, by)
      cx = ex; cy = ey
    of 'C', 'c':
      let rel = (cmd == 'c')
      let c1x = nextNum(toks, i) + (if rel: cx else: 0.0)
      let c1y = nextNum(toks, i) + (if rel: cy else: 0.0)
      let c2x = nextNum(toks, i) + (if rel: cx else: 0.0)
      let c2y = nextNum(toks, i) + (if rel: cy else: 0.0)
      let ex = nextNum(toks, i) + (if rel: cx else: 0.0)
      let ey = nextNum(toks, i) + (if rel: cy else: 0.0)
      for step in 1 .. 4:
        let t = float(step) / 4.0
        let u = 1.0 - t
        let bx = u*u*u*cx + 3*u*u*t*c1x + 3*u*t*t*c2x + t*t*t*ex
        let by = u*u*u*cy + 3*u*u*t*c1y + 3*u*t*t*c2y + t*t*t*ey
        addPt(bx, by)
      cx = ex; cy = ey
    of 'A', 'a':
      discard nextNum(toks, i); discard nextNum(toks, i); discard nextNum(toks, i)
      discard nextNum(toks, i); discard nextNum(toks, i)
      let rel = (cmd == 'a')
      cx = nextNum(toks, i) + (if rel: cx else: 0.0)
      cy = nextNum(toks, i) + (if rel: cy else: 0.0)
      addPt(cx, cy)
    else:
      inc i

proc parseSvg*(svgText: string): SvgDoc =
  result = SvgDoc(viewX: 0, viewY: 0, viewW: 600, viewH: 600)
  type GroupCtx = object
    tf: SvgTransform
    strokeCol: COLORREF
    hasStroke: bool
    strokeWidth: float
    fillCol: COLORREF
    hasFill: bool

  var stack = @[GroupCtx(
    tf: SvgTransform(tx: 0, ty: 0, sx: 1, sy: 1),
    strokeCol: rgb(205'u8, 196'u8, 181'u8),
    hasStroke: true,
    strokeWidth: 2.0,
    fillCol: rgb(36'u8, 32'u8, 28'u8),
    hasFill: false,
  )]

  var pos = 0
  while pos < svgText.len:
    let lt = svgText.find('<', pos)
    if lt < 0: break
    let gt = svgText.find('>', lt)
    if gt < 0: break
    let rawTag = svgText[lt + 1 ..< gt].strip()
    pos = gt + 1
    if rawTag.len == 0 or rawTag.startsWith("?") or rawTag.startsWith("!"): continue

    if rawTag.startsWith("/g"):
      if stack.len > 1: discard stack.pop()
      continue

    let selfClosing = rawTag.endsWith("/")
    let sp = rawTag.find({' ', '\t', '\r', '\n'})
    let tagName = (if sp > 0: rawTag[0 ..< sp] else: rawTag.strip(chars = {'/'})).toLowerAscii()

    let cur = stack[^1]
    var nextCtx = cur
    let sAttr = extractAttr(rawTag, "stroke")
    if sAttr.len > 0:
      let p = parseHexColor(sAttr, cur.strokeCol)
      nextCtx.hasStroke = p.ok
      nextCtx.strokeCol = p.col
    let fAttr = extractAttr(rawTag, "fill")
    if fAttr.len > 0:
      let p = parseHexColor(fAttr, cur.fillCol)
      nextCtx.hasFill = p.ok
      nextCtx.fillCol = p.col
    let swAttr = extractAttr(rawTag, "stroke-width")
    if swAttr.len > 0:
      try: nextCtx.strokeWidth = parseFloat(swAttr)
      except CatchableError: discard
    let tfAttr = extractAttr(rawTag, "transform")
    if tfAttr.len > 0:
      nextCtx.tf = parseTransform(tfAttr, cur.tf)

    case tagName
    of "svg":
      let vb = extractAttr(rawTag, "viewBox")
      if vb.len > 0:
        let parts = vb.replace(",", " ").splitWhitespace()
        if parts.len == 4:
          try:
            result.viewX = parseFloat(parts[0])
            result.viewY = parseFloat(parts[1])
            result.viewW = max(1.0, parseFloat(parts[2]))
            result.viewH = max(1.0, parseFloat(parts[3]))
          except CatchableError: discard
    of "g":
      if not selfClosing:
        stack.add(nextCtx)
    of "path":
      let d = extractAttr(rawTag, "d")
      if d.len > 0:
        let (pts, closed) = parsePathD(d, nextCtx.tf)
        if pts.len >= 2:
          result.shapes.add(SvgShape(
            kind: skPath, points: pts, closed: closed,
            strokeColor: nextCtx.strokeCol, hasStroke: nextCtx.hasStroke, strokeWidth: nextCtx.strokeWidth,
            fillColor: nextCtx.fillCol, hasFill: nextCtx.hasFill,
          ))
    of "rect":
      try:
        let x = nextCtx.tf.tx + parseFloat(extractAttr(rawTag, "x")) * nextCtx.tf.sx
        let y = nextCtx.tf.ty + parseFloat(extractAttr(rawTag, "y")) * nextCtx.tf.sy
        let w = parseFloat(extractAttr(rawTag, "width")) * nextCtx.tf.sx
        let h = parseFloat(extractAttr(rawTag, "height")) * nextCtx.tf.sy
        result.shapes.add(SvgShape(
          kind: skRect, rx: x, ry: y, rw: w, rh: h,
          strokeColor: nextCtx.strokeCol, hasStroke: nextCtx.hasStroke, strokeWidth: nextCtx.strokeWidth,
          fillColor: nextCtx.fillCol, hasFill: nextCtx.hasFill,
        ))
      except CatchableError: discard
    of "circle":
      try:
        let cx = nextCtx.tf.tx + parseFloat(extractAttr(rawTag, "cx")) * nextCtx.tf.sx
        let cy = nextCtx.tf.ty + parseFloat(extractAttr(rawTag, "cy")) * nextCtx.tf.sy
        let r = parseFloat(extractAttr(rawTag, "r")) * nextCtx.tf.sx
        result.shapes.add(SvgShape(
          kind: skCircle, rx: cx, ry: cy, rw: r, rh: r,
          strokeColor: nextCtx.strokeCol, hasStroke: nextCtx.hasStroke, strokeWidth: nextCtx.strokeWidth,
          fillColor: nextCtx.fillCol, hasFill: nextCtx.hasFill,
        ))
      except CatchableError: discard
    of "line":
      try:
        let x1 = nextCtx.tf.tx + parseFloat(extractAttr(rawTag, "x1")) * nextCtx.tf.sx
        let y1 = nextCtx.tf.ty + parseFloat(extractAttr(rawTag, "y1")) * nextCtx.tf.sy
        let x2 = nextCtx.tf.tx + parseFloat(extractAttr(rawTag, "x2")) * nextCtx.tf.sx
        let y2 = nextCtx.tf.ty + parseFloat(extractAttr(rawTag, "y2")) * nextCtx.tf.sy
        result.shapes.add(SvgShape(
          kind: skLine, points: @[(x1, y1), (x2, y2)],
          strokeColor: nextCtx.strokeCol, hasStroke: nextCtx.hasStroke, strokeWidth: nextCtx.strokeWidth,
        ))
      except CatchableError: discard
    else:
      discard

proc loadLayoutSvg*(repoRoot, areaId, variant: string): SvgDoc =
  let fp = repoRoot / "renderer" / "public" / "layouts" / areaId / (variant & ".svg")
  if not fileExists(fp): return SvgDoc()
  try:
    return parseSvg(readFile(fp))
  except CatchableError:
    SvgDoc()

proc drawSvg*(doc: SvgDoc, hdc: HDC, bounds: RECT) =
  if doc.shapes.len == 0 or doc.viewW <= 0 or doc.viewH <= 0: return
  let bw = float(bounds.right - bounds.left - 8)
  let bh = float(bounds.bottom - bounds.top - 8)
  let scale = min(bw / doc.viewW, bh / doc.viewH)
  let ox = float(bounds.left + 4) + (bw - doc.viewW * scale) * 0.5
  let oy = float(bounds.top + 4) + (bh - doc.viewH * scale) * 0.5

  template tx(x: float): int32 = int32(ox + (x - doc.viewX) * scale)
  template ty(y: float): int32 = int32(oy + (y - doc.viewY) * scale)

  for sh in doc.shapes:
    let penW = max(1'i32, int32(round(sh.strokeWidth * scale)))
    let pen = CreatePen(PS_SOLID, penW, if sh.hasStroke: sh.strokeColor else: sh.fillColor)
    let br = if sh.hasFill: CreateSolidBrush(sh.fillColor) else: cast[HBRUSH](GetStockObject(NULL_BRUSH))
    let oldP = SelectObject(hdc, pen)
    let oldB = SelectObject(hdc, br)
    case sh.kind
    of skPath, skLine:
      if sh.points.len >= 2:
        discard MoveToEx(hdc, tx(sh.points[0].x), ty(sh.points[0].y), nil)
        for k in 1 ..< sh.points.len:
          discard LineTo(hdc, tx(sh.points[k].x), ty(sh.points[k].y))
    of skRect:
      discard RoundRect(hdc, tx(sh.rx), ty(sh.ry), tx(sh.rx + sh.rw), ty(sh.ry + sh.rh), 4, 4)
    of skCircle:
      discard Ellipse(hdc, tx(sh.rx - sh.rw), ty(sh.ry - sh.rh), tx(sh.rx + sh.rw), ty(sh.ry + sh.rh))
    discard SelectObject(hdc, oldP)
    discard SelectObject(hdc, oldB)
    discard DeleteObject(pen)
    if sh.hasFill:
      discard DeleteObject(br)
