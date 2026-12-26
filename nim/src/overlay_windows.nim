## Unified WebView2 overlay window manager matching all 16 secondary overlay windows
## in main/src/windowing/ plus proportional zoom (zoom.cjs), pin, drag, and hit-testing.

import std/[os, strutils, json, tables]
import win32, webview2_host

type
  OverlayKind* = enum
    ovLayouts = "layouts"
    ovRegex = "regex"
    ovMacros = "macros"
    ovPrice = "price"
    ovPriceTip = "price-tip"
    ovCompare = "compare"
    ovItem = "item"
    ovGems = "gems"
    ovTree = "tree"
    ovStash = "stash"
    ovRunes = "runes"
    ovFollow = "follow"
    ovNotice = "notice"
    ovLive = "live"
    ovWidgetAlarm = "widget-alarm"
    ovWidgetNote = "widget-note"
    ovPoe2Kit = "poe2-kit"
    ovBossAlert = "boss-alert"
    ovScreenScan = "screen-scan"
    ovWhiteboard = "whiteboard"
    ovRewards = "rewards"

  OverlayPlacement* = enum
    plTopRight
    plCursor
    plCenter
    plBottomRight
    plTopLeft
    plFullScreen

  OverlaySpec* = object
    hash*: string
    title*: string
    className*: string
    defaultW*, defaultH*: int32
    minW*, minH*: int32
    maxW*, maxH*: int32
    placement*: OverlayPlacement
    exclusive*: bool
    focusable*: bool
    anchorRight*: bool
    anchorBottom*: bool

  OvHitRect* = object
    x*, y*, w*, h*: float

  OverlaySlot* = object
    kind*: OverlayKind
    hwnd*: HWND
    wv*: WebView2Host
    visible*: bool
    pinned*: bool
    savedX*, savedY*: int32
    hasSavedPos*: bool
    curW*, curH*: int32
    desiredW*, desiredH*: int32
    sizeDirty*: bool
    rects*: seq[OvHitRect]
    clickThroughActive*: bool

const
  BaseOverlayScale* = 0.69696
  BaseHudW* = 440'i32
  BaseHudH* = 360'i32
  BaseHudBarW* = 940'i32
  BaseHudBarH* = 300'i32
  OverlayEdge = 24'i32

proc overlayZoom*(screenH: int32, userScale = 1.0): float =
  let u = if userScale > 0.0: userScale else: 1.0
  clamp((float(screenH) / 1080.0) * BaseOverlayScale * u, 0.4, 3.0)

proc hudBaseSize*(layout: string): tuple[w, h: int32] =
  if layout == "bar": (BaseHudBarW, BaseHudBarH)
  else: (BaseHudW, BaseHudH)

proc specFor*(k: OverlayKind): OverlaySpec =
  case k
  of ovLayouts:
    OverlaySpec(hash: "layouts", title: "Guia do Exilado - Rotas", className: "GuiaDoExiladoNimLayouts",
      defaultW: 440, defaultH: 260, minW: 220, minH: 110, maxW: 1200, maxH: 900,
      placement: plTopRight, exclusive: false, anchorRight: true)
  of ovRegex:
    OverlaySpec(hash: "regex-quick", title: "Guia do Exilado - Regex", className: "GuiaDoExiladoNimRegex",
      defaultW: 380, defaultH: 360, minW: 260, minH: 120, maxW: 720, maxH: 900,
      placement: plCursor, exclusive: true)
  of ovMacros:
    OverlaySpec(hash: "macros", title: "Guia do Exilado - Macros", className: "GuiaDoExiladoNimMacros",
      defaultW: 300, defaultH: 240, minW: 220, minH: 90, maxW: 560, maxH: 700,
      placement: plCursor, exclusive: true)
  of ovPrice:
    OverlaySpec(hash: "price", title: "Guia do Exilado - Preço", className: "GuiaDoExiladoNimPrice",
      defaultW: 480, defaultH: 520, minW: 320, minH: 180, maxW: 900, maxH: 1100,
      placement: plCursor, exclusive: true, focusable: true)
  of ovPriceTip:
    OverlaySpec(hash: "price-tip", title: "Guia do Exilado - Dica", className: "GuiaDoExiladoNimPriceTip",
      defaultW: 380, defaultH: 220, minW: 240, minH: 80, maxW: 680, maxH: 720,
      placement: plCursor, exclusive: false)
  of ovCompare:
    OverlaySpec(hash: "compare", title: "Guia do Exilado - Comparar", className: "GuiaDoExiladoNimCompare",
      defaultW: 440, defaultH: 340, minW: 280, minH: 140, maxW: 860, maxH: 900,
      placement: plCursor, exclusive: true)
  of ovItem:
    OverlaySpec(hash: "item", title: "Guia do Exilado - Item", className: "GuiaDoExiladoNimItem",
      defaultW: 420, defaultH: 320, minW: 260, minH: 120, maxW: 820, maxH: 980,
      placement: plCursor, exclusive: false)
  of ovGems:
    OverlaySpec(hash: "gems", title: "Guia do Exilado - Gemas", className: "GuiaDoExiladoNimGems",
      defaultW: 460, defaultH: 380, minW: 260, minH: 140, maxW: 920, maxH: 960,
      placement: plCenter, exclusive: true)
  of ovTree:
    OverlaySpec(hash: "tree", title: "Guia do Exilado - Árvore", className: "GuiaDoExiladoNimTree",
      defaultW: 960, defaultH: 700, minW: 400, minH: 300, maxW: 3840, maxH: 2160,
      placement: plFullScreen, exclusive: true)
  of ovStash:
    OverlaySpec(hash: "stash-prices", title: "Guia do Exilado - Baú", className: "GuiaDoExiladoNimStash",
      defaultW: 960, defaultH: 800, minW: 400, minH: 300, maxW: 3840, maxH: 2160,
      placement: plFullScreen, exclusive: true)
  of ovRunes:
    OverlaySpec(hash: "runes", title: "Guia do Exilado - Runas", className: "GuiaDoExiladoNimRunes",
      defaultW: 480, defaultH: 420, minW: 300, minH: 200, maxW: 960, maxH: 960,
      placement: plCenter, exclusive: true, focusable: true)
  of ovFollow:
    OverlaySpec(hash: "follow", title: "Guia do Exilado - Build", className: "GuiaDoExiladoNimFollow",
      defaultW: 420, defaultH: 460, minW: 260, minH: 160, maxW: 820, maxH: 1000,
      placement: plTopLeft, exclusive: false)
  of ovNotice:
    OverlaySpec(hash: "notice", title: "Guia do Exilado - Aviso", className: "GuiaDoExiladoNimNotice",
      defaultW: 380, defaultH: 110, minW: 240, minH: 64, maxW: 680, maxH: 260,
      placement: plTopRight, exclusive: false, anchorRight: true)
  of ovLive:
    OverlaySpec(hash: "live-card", title: "Guia do Exilado - Live", className: "GuiaDoExiladoNimLive",
      defaultW: 400, defaultH: 220, minW: 280, minH: 90, maxW: 720, maxH: 700,
      placement: plBottomRight, exclusive: false, anchorRight: true, anchorBottom: true)
  of ovWidgetAlarm:
    OverlaySpec(hash: "widget/alarm", title: "Guia do Exilado - Alarme", className: "GuiaDoExiladoNimAlarm",
      defaultW: 340, defaultH: 120, minW: 220, minH: 64, maxW: 640, maxH: 400,
      placement: plTopRight, exclusive: false, anchorRight: true)
  of ovWidgetNote:
    OverlaySpec(hash: "widget/note", title: "Guia do Exilado - Nota", className: "GuiaDoExiladoNimNote",
      defaultW: 330, defaultH: 140, minW: 220, minH: 64, maxW: 640, maxH: 500,
      placement: plTopLeft, exclusive: false)
  of ovPoe2Kit:
    OverlaySpec(hash: "poe2-kit", title: "Guia do Exilado - Kit PoE 2", className: "GuiaDoExiladoNimPoe2Kit",
      defaultW: 640, defaultH: 660, minW: 480, minH: 420, maxW: 1100, maxH: 980,
      placement: plCenter, exclusive: false, focusable: true)
  of ovBossAlert:
    OverlaySpec(hash: "boss-alert", title: "Guia do Exilado - Alerta de Boss", className: "GuiaDoExiladoNimBossAlert",
      defaultW: 400, defaultH: 185, minW: 300, minH: 120, maxW: 560, maxH: 320,
      placement: plTopRight, exclusive: false, focusable: false, anchorRight: true)
  of ovScreenScan:
    OverlaySpec(hash: "screen-scan", title: "Guia do Exilado - Scan de Tela", className: "GuiaDoExiladoNimScreenScan",
      defaultW: 1920, defaultH: 1080, minW: 800, minH: 600, maxW: 3840, maxH: 2160,
      placement: plFullScreen, exclusive: false, focusable: true)
  of ovWhiteboard:
    OverlaySpec(hash: "whiteboard", title: "Guia do Exilado - Lousa", className: "GuiaDoExiladoNimWhiteboard",
      defaultW: 1920, defaultH: 1080, minW: 800, minH: 600, maxW: 3840, maxH: 2160,
      placement: plFullScreen, exclusive: false, focusable: false)
  of ovRewards:
    OverlaySpec(hash: "rewards", title: "Guia do Exilado - Recompensas", className: "GuiaDoExiladoNimRewards",
      defaultW: 1920, defaultH: 1080, minW: 800, minH: 600, maxW: 3840, maxH: 2160,
      placement: plFullScreen, exclusive: false, focusable: false)

proc parseOverlayKind*(name: string): tuple[ok: bool, kind: OverlayKind] =
  let low = name.strip().toLowerAscii()
  for k in OverlayKind:
    if ($k).toLowerAscii() == low:
      return (true, k)
  case low
  of "regex-quick": (true, ovRegex)
  of "stash-prices": (true, ovStash)
  of "live-card": (true, ovLive)
  of "widget/alarm", "alarm": (true, ovWidgetAlarm)
  of "widget/note", "note": (true, ovWidgetNote)
  of "poe2-kit", "poe2kit", "kit": (true, ovPoe2Kit)
  of "boss-alert", "boss": (true, ovBossAlert)
  of "screen-scan", "screenscan", "scan": (true, ovScreenScan)
  of "whiteboard", "lousa": (true, ovWhiteboard)
  of "rewards", "rewards-scan", "rscan": (true, ovRewards)
  else: (false, ovLayouts)

var
  gOverlays*: array[OverlayKind, OverlaySlot]
  gRegisteredClasses = initTable[string, bool]()
  gOverlayPort*: int = 0
  gOverlayToken*: string = "" ## WebUI session token, appended as ?t= to page loads
  gOverlayOpacity*: BYTE = 240'u8
  gOverlayWvDir*: string = ""
  gOverlayOnClose*: proc(k: OverlayKind) = nil

  gOvDragHwnd*: HWND = nil
  gOvDragKind*: OverlayKind
  gOvDragIsOverlay*: bool = false
  gOvDragOffX*: int32 = 0
  gOvDragOffY*: int32 = 0
  gOvDragStartX*: int32 = 0
  gOvDragStartY*: int32 = 0
  gOvDragStartMs*: uint64 = 0
  gOvDragMoved*: bool = false
  gOvOnHudDragEnd*: proc(x, y: int32) = nil
  gOvMainHwndRef*: HWND = nil
  gOvHudHwndRef*: HWND = nil
  gWhiteboardPlayMode*: bool = false
  gWhiteboardAway*: bool = false

proc positionsFilePath(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0: ad / "guia-do-exilado" / "nim-overlays.json"
  else: getAppDir() / "nim-overlays.json"

proc loadOverlayPositions*() =
  for k in OverlayKind:
    gOverlays[k].kind = k
    let sp = specFor(k)
    gOverlays[k].curW = sp.defaultW
    gOverlays[k].curH = sp.defaultH
  let fp = positionsFilePath()
  if not fileExists(fp): return
  try:
    let j = parseFile(fp)
    if j.kind != JObject: return
    for k in OverlayKind:
      let key = $k
      if j.hasKey(key) and j[key].kind == JObject:
        let node = j[key]
        if node.hasKey("x") and node.hasKey("y"):
          gOverlays[k].savedX = int32(node["x"].getInt(0))
          gOverlays[k].savedY = int32(node["y"].getInt(0))
          gOverlays[k].hasSavedPos = true
        if node.hasKey("pinned"):
          gOverlays[k].pinned = node["pinned"].getBool(false)
  except CatchableError:
    discard

proc saveOverlayPositions*() =
  var j = newJObject()
  for k in OverlayKind:
    let sl = gOverlays[k]
    if sl.hasSavedPos or sl.pinned:
      var n = newJObject()
      if sl.hasSavedPos:
        n["x"] = %sl.savedX
        n["y"] = %sl.savedY
      n["pinned"] = %sl.pinned
      j[$k] = n
  let fp = positionsFilePath()
  try:
    createDir(parentDir(fp))
    writeFile(fp, $j)
  except CatchableError:
    discard

proc findKindByHwnd(hwnd: HWND): tuple[ok: bool, kind: OverlayKind] =
  for k in OverlayKind:
    if gOverlays[k].hwnd == hwnd:
      return (true, k)
  (false, ovLayouts)

proc overlayWndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  case msg
  of WM_ERASEBKGND:
    return 1
  of WM_SIZE:
    let f = findKindByHwnd(hwnd)
    if f.ok: resizeWebView2(gOverlays[f.kind].wv)
    return 0
  of WM_CLOSE:
    let f = findKindByHwnd(hwnd)
    if f.ok:
      gOverlays[f.kind].visible = false
      discard ShowWindow(hwnd, SW_HIDE)
      if gOverlayOnClose != nil: gOverlayOnClose(f.kind)
    return 0
  of WM_KEYDOWN:
    if int32(wp) == VK_ESCAPE:
      let f = findKindByHwnd(hwnd)
      if f.ok and not gOverlays[f.kind].pinned:
        gOverlays[f.kind].visible = false
        discard ShowWindow(hwnd, SW_HIDE)
        if gOverlayOnClose != nil: gOverlayOnClose(f.kind)
        return 0
    return DefWindowProcW(hwnd, msg, wp, lp)
  of WM_DESTROY:
    let f = findKindByHwnd(hwnd)
    if f.ok: closeWebView2(gOverlays[f.kind].wv)
    return 0
  else:
    return DefWindowProcW(hwnd, msg, wp, lp)

proc computePlacement(k: OverlayKind, w, h: int32): tuple[x, y, ww, hh: int32] =
  let sw = max(800'i32, GetSystemMetrics(0))
  let sh = max(600'i32, GetSystemMetrics(1))
  let sp = specFor(k)
  if sp.placement == plFullScreen:
    let g = getForegroundClientRect()
    if g.ok and g.w >= 400 and g.h >= 300:
      return (g.x, g.y, g.w, g.h)
    return (0'i32, 0'i32, sw, sh)
  if gOverlays[k].hasSavedPos:
    let sx = clamp(gOverlays[k].savedX, 0'i32, max(0'i32, sw - w))
    let sy = clamp(gOverlays[k].savedY, 0'i32, max(0'i32, sh - h))
    return (sx, sy, w, h)
  if k == ovPoe2Kit:
    return (OverlayEdge, 24'i32, min(w, max(340'i32, sw * 35 div 100)), min(h, sh * 72 div 100))
  case sp.placement
  of plTopRight:
    (max(0'i32, sw - w - OverlayEdge), 96'i32, w, h)
  of plTopLeft:
    (OverlayEdge, 140'i32, w, h)
  of plBottomRight:
    (max(0'i32, sw - w - OverlayEdge), max(0'i32, sh - h - 96'i32), w, h)
  of plCenter:
    (max(0'i32, (sw - w) div 2), max(0'i32, (sh - h) div 2), w, h)
  of plCursor:
    var pt: POINT
    if GetCursorPos(addr pt) != 0:
      var cx = pt.x + 14
      var cy = pt.y + 14
      if cx + w > sw: cx = max(0'i32, pt.x - w - 14)
      if cy + h > sh: cy = max(0'i32, sh - h - 16)
      return (cx, cy, w, h)
    (max(0'i32, (sw - w) div 2), max(0'i32, (sh - h) div 2), w, h)
  of plFullScreen:
    (0'i32, 0'i32, sw, sh)

proc ensureOverlay*(k: OverlayKind): HWND =
  if gOverlays[k].hwnd != nil: return gOverlays[k].hwnd
  let sp = specFor(k)
  let hInst = GetModuleHandleW(nil)
  if sp.className notin gRegisteredClasses:
    var wc: WNDCLASSEXW
    wc.cbSize = UINT(sizeof(WNDCLASSEXW))
    wc.lpfnWndProc = overlayWndProc
    wc.hInstance = hInst
    wc.hbrBackground = CreateSolidBrush(0x00131618'u32)
    wc.lpszClassName = newWideCString(sp.className)
    wc.hCursor = LoadCursorW(nil, cast[pointer](32512))
    discard RegisterClassExW(addr wc)
    gRegisteredClasses[sp.className] = true

  let pos = computePlacement(k, gOverlays[k].curW, gOverlays[k].curH)
  gOverlays[k].curW = pos.ww
  gOverlays[k].curH = pos.hh
  var exStyle = WS_EX_TOPMOST or WS_EX_LAYERED or WS_EX_TOOLWINDOW
  if not sp.focusable:
    exStyle = exStyle or WS_EX_NOACTIVATE
  let hwnd = CreateWindowExW(
    exStyle,
    newWideCString(sp.className),
    newWideCString(sp.title),
    WS_POPUP,
    pos.x, pos.y, pos.ww, pos.hh,
    nil, nil, hInst, nil
  )
  gOverlays[k].hwnd = hwnd
  if hwnd != nil:
    discard SetLayeredWindowAttributes(hwnd, 0, gOverlayOpacity, LWA_ALPHA)
    if gOverlayPort > 0:
      let url = if k in [ovPoe2Kit, ovBossAlert, ovScreenScan]:
                  "http://127.0.0.1:" & $gOverlayPort & "/" & sp.hash & "?t=" & gOverlayToken
                else:
                  "http://127.0.0.1:" & $gOverlayPort & "/?t=" & gOverlayToken & "#/" & sp.hash
      let wvDir = if gOverlayWvDir.len > 0: gOverlayWvDir else: getAppDir() / "webview2_data"
      discard initWebView2(gOverlays[k].wv, hwnd, url, wvDir, transparentBg = (k in [ovScreenScan, ovWhiteboard, ovRewards]))
    if k == ovRewards:
      setClickThrough(hwnd, true)
      gOverlays[k].clickThroughActive = true
  hwnd

proc closeNonPinnedExcept*(keep: OverlayKind) =
  for k in OverlayKind:
    if k == keep: continue
    let sp = specFor(k)
    if sp.exclusive and gOverlays[k].visible and not gOverlays[k].pinned:
      gOverlays[k].visible = false
      if gOverlays[k].hwnd != nil:
        discard ShowWindow(gOverlays[k].hwnd, SW_HIDE)

proc showOverlay*(k: OverlayKind, closeOthers = true) =
  let hwnd = ensureOverlay(k)
  if hwnd == nil: return
  let sp = specFor(k)
  if closeOthers and sp.exclusive:
    closeNonPinnedExcept(k)
  if sp.placement in [plCursor, plFullScreen] and not gOverlays[k].hasSavedPos:
    let pos = computePlacement(k, gOverlays[k].curW, gOverlays[k].curH)
    discard SetWindowPos(hwnd, HWND_TOPMOST, pos.x, pos.y, pos.ww, pos.hh,
      (if sp.focusable: SWP_SHOWWINDOW else: SWP_NOACTIVATE or SWP_SHOWWINDOW))
    gOverlays[k].curW = pos.ww
    gOverlays[k].curH = pos.hh
    resizeWebView2(gOverlays[k].wv)
  else:
    discard ShowWindow(hwnd, if sp.focusable: SW_SHOW else: SW_SHOWNOACTIVATE)
    discard SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0,
      SWP_NOMOVE or SWP_NOSIZE or SWP_SHOWWINDOW or (if sp.focusable: 0'u32 else: SWP_NOACTIVATE))
  gOverlays[k].visible = true
  if k == ovRewards:
    setClickThrough(hwnd, true)
    gOverlays[k].clickThroughActive = true
  discard UpdateWindow(hwnd)

proc setWhiteboardPlayMode*(play: bool) =
  gWhiteboardPlayMode = play
  if gOverlays[ovWhiteboard].hwnd != nil:
    setClickThrough(gOverlays[ovWhiteboard].hwnd, play)
    gOverlays[ovWhiteboard].clickThroughActive = play

proc hideOverlay*(k: OverlayKind) =
  if gOverlays[k].hwnd == nil: return
  gOverlays[k].visible = false
  discard ShowWindow(gOverlays[k].hwnd, SW_HIDE)

proc toggleOverlay*(k: OverlayKind) =
  if gOverlays[k].visible: hideOverlay(k)
  else: showOverlay(k)

proc hideAllNonPinned*(): int =
  for k in OverlayKind:
    if gOverlays[k].visible and not gOverlays[k].pinned:
      hideOverlay(k)
      inc result

proc requestOverlaySize*(k: OverlayKind, w, h: int32) =
  let sp = specFor(k)
  let nw = clamp(w, sp.minW, sp.maxW)
  let nh = clamp(h, sp.minH, sp.maxH)
  if nw != gOverlays[k].desiredW or nh != gOverlays[k].desiredH:
    gOverlays[k].desiredW = nw
    gOverlays[k].desiredH = nh
    gOverlays[k].sizeDirty = true

proc pinOverlay*(k: OverlayKind, pinned: bool) =
  gOverlays[k].pinned = pinned
  saveOverlayPositions()

proc resetOverlayPos*(k: OverlayKind) =
  gOverlays[k].hasSavedPos = false
  saveOverlayPositions()
  if gOverlays[k].hwnd != nil:
    let pos = computePlacement(k, gOverlays[k].curW, gOverlays[k].curH)
    discard SetWindowPos(gOverlays[k].hwnd, HWND_TOPMOST, pos.x, pos.y, pos.ww, pos.hh, SWP_NOACTIVATE)

proc setOverlayRects*(k: OverlayKind, rects: seq[OvHitRect]) =
  gOverlays[k].rects = rects

proc syncAllOverlaySizes*() =
  let sw = max(800'i32, GetSystemMetrics(0))
  let sh = max(600'i32, GetSystemMetrics(1))
  for k in OverlayKind:
    if not gOverlays[k].sizeDirty or gOverlays[k].hwnd == nil: continue
    gOverlays[k].sizeDirty = false
    let nw = gOverlays[k].desiredW
    let nh = gOverlays[k].desiredH
    if nw <= 0 or nh <= 0: continue
    let sp = specFor(k)
    var rc: RECT
    if GetWindowRect(gOverlays[k].hwnd, addr rc) != 0:
      var nx = rc.left
      var ny = rc.top
      if sp.anchorRight: nx = rc.right - nw
      if sp.anchorBottom: ny = rc.bottom - nh
      nx = clamp(nx, 0'i32, max(0'i32, sw - nw))
      ny = clamp(ny, 0'i32, max(0'i32, sh - nh))
      gOverlays[k].curW = nw
      gOverlays[k].curH = nh
      discard SetWindowPos(gOverlays[k].hwnd, HWND_TOPMOST, nx, ny, nw, nh, SWP_NOACTIVATE)
      resizeWebView2(gOverlays[k].wv)

proc updateOverlayHitTests*() =
  for k in [ovTree, ovStash, ovScreenScan]:
    let sl = addr gOverlays[k]
    if sl.hwnd == nil or not sl.visible or sl.rects.len == 0: continue
    if gOvDragHwnd == sl.hwnd:
      if sl.clickThroughActive:
        setClickThrough(sl.hwnd, false)
        sl.clickThroughActive = false
      continue
    var pt: POINT
    var rc: RECT
    if GetCursorPos(addr pt) == 0 or GetWindowRect(sl.hwnd, addr rc) == 0: continue
    let lx = float(pt.x - rc.left)
    let ly = float(pt.y - rc.top)
    var hit = false
    for r in sl.rects:
      if lx >= r.x - 4.0 and lx <= r.x + r.w + 4.0 and ly >= r.y - 4.0 and ly <= r.y + r.h + 4.0:
        hit = true
        break
    let wantThrough = not hit
    if wantThrough != sl.clickThroughActive:
      setClickThrough(sl.hwnd, wantThrough)
      sl.clickThroughActive = wantThrough

  # Whiteboard: drawing mode captures all clicks; play mode passes through except over toolbar rects.
  let wb = addr gOverlays[ovWhiteboard]
  if wb.hwnd != nil and wb.visible:
    if not gWhiteboardPlayMode:
      if wb.clickThroughActive:
        setClickThrough(wb.hwnd, false)
        wb.clickThroughActive = false
    else:
      var pt: POINT
      var rc: RECT
      if GetCursorPos(addr pt) != 0 and GetWindowRect(wb.hwnd, addr rc) != 0:
        let lx = float(pt.x - rc.left)
        let ly = float(pt.y - rc.top)
        var inside = false
        for r in wb.rects:
          if lx >= r.x - 8.0 and lx <= r.x + r.w + 8.0 and ly >= r.y - 8.0 and ly <= r.y + r.h + 8.0:
            inside = true
            break
        if not inside and not wb.clickThroughActive and isKeyDown(0x01):
          # Keep mouse while dragging the toolbar
          discard
        else:
          let wantThrough = not inside
          if wantThrough != wb.clickThroughActive:
            setClickThrough(wb.hwnd, wantThrough)
            wb.clickThroughActive = wantThrough

proc isCursorOverOverlayRects*(k: OverlayKind): bool =
  let sl = addr gOverlays[k]
  if sl.hwnd == nil or not sl.visible or sl.rects.len == 0:
    return false
  var pt: POINT
  var rc: RECT
  if GetCursorPos(addr pt) == 0 or GetWindowRect(sl.hwnd, addr rc) == 0:
    return false
  let lx = float(pt.x - rc.left)
  let ly = float(pt.y - rc.top)
  for r in sl.rects:
    if lx >= r.x - 6.0 and lx <= r.x + r.w + 6.0 and ly >= r.y - 6.0 and ly <= r.y + r.h + 6.0:
      return true
  false

proc startWindowDragEx*(hwnd: HWND, isOverlay = false, kind = ovLayouts) =
  if hwnd == nil: return
  var cur: POINT
  var rc: RECT
  if GetCursorPos(addr cur) == 0 or GetWindowRect(hwnd, addr rc) == 0: return
  gOvDragHwnd = hwnd
  gOvDragIsOverlay = isOverlay
  gOvDragKind = kind
  gOvDragOffX = cur.x - rc.left
  gOvDragOffY = cur.y - rc.top
  gOvDragStartX = cur.x
  gOvDragStartY = cur.y
  gOvDragStartMs = GetTickCount64()
  gOvDragMoved = false

proc finishWindowDragEx*() =
  if gOvDragHwnd == nil: return
  if gOvDragMoved:
    var rc: RECT
    if GetWindowRect(gOvDragHwnd, addr rc) != 0:
      if gOvDragIsOverlay:
        gOverlays[gOvDragKind].savedX = rc.left
        gOverlays[gOvDragKind].savedY = rc.top
        gOverlays[gOvDragKind].hasSavedPos = true
        saveOverlayPositions()
      elif gOvDragHwnd == gOvHudHwndRef and gOvOnHudDragEnd != nil:
        gOvOnHudDragEnd(rc.left, rc.top)
  gOvDragHwnd = nil
  gOvDragMoved = false

proc updateWindowDragEx*() =
  if gOvDragHwnd == nil: return
  if GetTickCount64() - gOvDragStartMs > 250'u64 and not isKeyDown(0x01):
    finishWindowDragEx()
    return
  var pt: POINT
  if GetCursorPos(addr pt) == 0: return
  if not gOvDragMoved and abs(pt.x - gOvDragStartX) < 4 and abs(pt.y - gOvDragStartY) < 4:
    return
  gOvDragMoved = true
  let nx = pt.x - gOvDragOffX
  let ny = pt.y - gOvDragOffY
  if gOvDragHwnd == gOvMainHwndRef and gOvMainHwndRef != gOvHudHwndRef:
    discard SetWindowPos(gOvDragHwnd, nil, nx, ny, 0, 0, SWP_NOACTIVATE or SWP_NOSIZE or SWP_NOZORDER)
  else:
    discard SetWindowPos(gOvDragHwnd, HWND_TOPMOST, nx, ny, 0, 0, SWP_NOACTIVATE or SWP_NOSIZE)

proc destroyAllOverlays*() =
  for k in OverlayKind:
    closeWebView2(gOverlays[k].wv)
    if gOverlays[k].hwnd != nil:
      discard DestroyWindow(gOverlays[k].hwnd)
      gOverlays[k].hwnd = nil
    gOverlays[k].visible = false

proc overlaysSnapshotJson*(): JsonNode =
  result = newJArray()
  for k in OverlayKind:
    let sl = gOverlays[k]
    if sl.hwnd != nil:
      var rc: RECT
      var x, y, w, h: int32
      if GetWindowRect(sl.hwnd, addr rc) != 0:
        x = rc.left; y = rc.top; w = rc.right - rc.left; h = rc.bottom - rc.top
      result.add(%*{
        "kind": $k,
        "hash": specFor(k).hash,
        "visible": sl.visible,
        "pinned": sl.pinned,
        "x": x, "y": y, "w": w, "h": h,
        "wvReady": sl.wv.ready,
      })
