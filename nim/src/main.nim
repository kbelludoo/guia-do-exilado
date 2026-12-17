## Guia do Exilado — Full Parity Native Nim 2.4+ Edition (--mm:orc, Win32/GDI/WinHTTP)
## Original project by Zahduk (https://github.com/zahduk/guia-do-exilado), MIT License.

import std/[os, strutils, times, json, random, tables]
import win32, config, client_log, campaign, item_parser, regex_engine, trade_client
import craft_engine, economy_stash, lootfilter, obs_server, tree_overlay, pob_bridge
import svg_renderer, instill, live_search, overlay_ui, webui_server, webview2_host

const
  AppVersion* = "0.9.4-nim.5"
  AppMutexName = "Local\\GuiaDoExiladoNimMutex"
  WndClassName = "GuiaDoExiladoNimOverlay"
  HudWndClassName = "GuiaDoExiladoNimHud"
  LayoutWndClassName = "GuiaDoExiladoNimLayout"
  TimerPollLogId = 1'u
  TimerPollWebUiId = 2'u
  WM_APP_ACTION = WM_USER + 10
  WM_TRAY_ICON = WM_USER + 20
  TrayIconId = 1'u32

  TrayCmdOpen = 1001
  TrayCmdToggleHud = 1002
  TrayCmdToggleLock = 1003
  TrayCmdExit = 1004

  ActToggleRegex = 1
  ActToggleLayout = 2
  ActToggleBuild = 3
  ActPriceCheck = 4
  ActHideout = 5
  ActCloseOrHud = 6
  ActToggleLock = 7
  ActToggleCraft = 8
  ActToggleEconomy = 9
  ActToggleTree = 10
  ActCompareItem = 11
  ActToggleFilter = 12
  ActToggleInstill = 13
  ActToggleLive = 14
  ActToggleHud = 15
  ActTreePanUp = 20
  ActTreePanDown = 21
  ActTreePanLeft = 22
  ActTreePanRight = 23
  ActQuickRegex1 = 100

var
  gState: OverlayState
  gWatcher: LogWatcher
  gObs: ObsServer
  gWebUi: WebUiServer
  gWebView: WebView2Host
  gHudWebView: WebView2Host
  gLayoutWebView: WebView2Host
  gMainHwnd: HWND = nil
  gHudHwnd: HWND = nil
  gLayoutHwnd: HWND = nil
  gHudVisible = true
  gLayoutVisible = false
  gLayoutW: int32 = 440
  gLayoutH: int32 = 260
  gHudClickThroughActive = false
  gTrayActive = false
  gExiting = false
  gHook: HHOOK = nil
  gDragHwnd: HWND = nil
  gDragOffX: int32 = 0
  gDragOffY: int32 = 0
  gDragStartX: int32 = 0
  gDragStartY: int32 = 0
  gDragStartMs: uint64 = 0
  gDragMoved = false

proc defaultHudCoords(): tuple[x, y: int32] =
  let sw = max(800'i32, GetSystemMetrics(0))
  let sh = max(600'i32, GetSystemMetrics(1))
  let sz = desiredSize(pmHud)
  ((sw - sz.w) div 2, sh - sz.h - 4)

proc addTrayIcon(hwnd: HWND) =
  if hwnd == nil or gTrayActive: return
  var nid: NOTIFYICONDATAW
  nid.cbSize = DWORD(sizeof(NOTIFYICONDATAW))
  nid.hWnd = hwnd
  nid.uID = TrayIconId
  nid.uFlags = NIF_MESSAGE or NIF_ICON or NIF_TIP
  nid.uCallbackMessage = WM_TRAY_ICON
  nid.hIcon = LoadIconW(nil, cast[pointer](32512))
  let tip = newWideCString("Guia do Exilado (PoE 2)")
  var i = 0
  while i < 127 and uint16(tip[i]) != 0'u16:
    nid.szTip[i] = uint16(tip[i])
    inc i
  if Shell_NotifyIconW(NIM_ADD, addr nid) != 0:
    gTrayActive = true

proc removeTrayIcon(hwnd: HWND) =
  if not gTrayActive: return
  var nid: NOTIFYICONDATAW
  nid.cbSize = DWORD(sizeof(NOTIFYICONDATAW))
  nid.hWnd = hwnd
  nid.uID = TrayIconId
  discard Shell_NotifyIconW(NIM_DELETE, addr nid)
  gTrayActive = false

proc toggleHudVisibility() =
  if gHudHwnd == nil: return
  gHudVisible = not gHudVisible
  discard ShowWindow(gHudHwnd, if gHudVisible: SW_SHOWNOACTIVATE else: SW_HIDE)
  if gHudVisible:
    discard SetWindowPos(gHudHwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE or SWP_NOSIZE or SWP_NOACTIVATE or SWP_SHOWWINDOW)
    discard InvalidateRect(gHudHwnd, nil, 0)

proc layoutWndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  case msg
  of WM_ERASEBKGND:
    return 1
  of WM_SIZE:
    resizeWebView2(gLayoutWebView)
    return 0
  of WM_CLOSE:
    gLayoutVisible = false
    discard ShowWindow(hwnd, SW_HIDE)
    return 0
  of WM_KEYDOWN:
    if int32(wp) == VK_ESCAPE:
      gLayoutVisible = false
      discard ShowWindow(hwnd, SW_HIDE)
      return 0
    return DefWindowProcW(hwnd, msg, wp, lp)
  of WM_DESTROY:
    closeWebView2(gLayoutWebView)
    return 0
  else:
    return DefWindowProcW(hwnd, msg, wp, lp)

proc ensureLayoutWindow() =
  if gLayoutHwnd != nil: return
  let hInst = GetModuleHandleW(nil)
  var wcLay: WNDCLASSEXW
  wcLay.cbSize = UINT(sizeof(WNDCLASSEXW))
  wcLay.lpfnWndProc = layoutWndProc
  wcLay.hInstance = hInst
  wcLay.hbrBackground = CreateSolidBrush(0x00181613'u32)
  wcLay.lpszClassName = newWideCString(LayoutWndClassName)
  wcLay.hCursor = LoadCursorW(nil, cast[pointer](32512))
  discard RegisterClassExW(addr wcLay)

  let sw = max(800'i32, GetSystemMetrics(0))
  let lx = max(0'i32, sw - gLayoutW - 24)
  let ly = 96'i32
  let layEx = WS_EX_TOPMOST or WS_EX_LAYERED or WS_EX_TOOLWINDOW or WS_EX_NOACTIVATE
  gLayoutHwnd = CreateWindowExW(
    layEx,
    wcLay.lpszClassName,
    newWideCString("Guia do Exilado - Rotas"),
    WS_POPUP,
    lx, ly, gLayoutW, gLayoutH,
    nil, nil, hInst, nil
  )
  if gLayoutHwnd != nil:
    discard SetLayeredWindowAttributes(gLayoutHwnd, 0, gState.cfg.opacity, LWA_ALPHA)
    if gWebUi.running:
      let url = "http://127.0.0.1:" & $gWebUi.port & "/#/layouts"
      let wvDir = getAppDir() / "webview2_data"
      discard initWebView2(gLayoutWebView, gLayoutHwnd, url, wvDir, transparentBg = false)

proc closeLayoutWindow() =
  if gLayoutHwnd == nil: return
  gLayoutVisible = false
  discard ShowWindow(gLayoutHwnd, SW_HIDE)

proc toggleLayoutWindow() =
  ensureLayoutWindow()
  if gLayoutHwnd == nil: return
  if gLayoutVisible:
    closeLayoutWindow()
  else:
    gLayoutVisible = true
    discard ShowWindow(gLayoutHwnd, SW_SHOWNOACTIVATE)
    discard SetWindowPos(gLayoutHwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE or SWP_NOSIZE or SWP_NOACTIVATE or SWP_SHOWWINDOW)
    discard UpdateWindow(gLayoutHwnd)

proc syncLayoutWindowSize() =
  if not gWebUi.layoutSizeDirty or gLayoutHwnd == nil:
    return
  gWebUi.layoutSizeDirty = false
  let nw = gWebUi.layoutDesiredW
  let nh = gWebUi.layoutDesiredH
  if nw <= 0 or nh <= 0: return
  gLayoutW = nw
  gLayoutH = nh
  var rc: RECT
  if GetWindowRect(gLayoutHwnd, addr rc) != 0:
    let sw = max(800'i32, GetSystemMetrics(0))
    let sh = max(600'i32, GetSystemMetrics(1))
    let nx = clamp(rc.right - nw, 0'i32, max(0'i32, sw - nw))
    let ny = clamp(rc.top, 0'i32, max(0'i32, sh - nh))
    discard SetWindowPos(gLayoutHwnd, HWND_TOPMOST, nx, ny, nw, nh, SWP_NOACTIVATE)
    resizeWebView2(gLayoutWebView)

proc showTrayMenu(hwnd: HWND) =
  let menu = CreatePopupMenu()
  if menu == nil: return
  defer: discard DestroyMenu(menu)
  discard AppendMenuW(menu, MF_STRING, TrayCmdOpen, newWideCString("Abrir Guia do Exilado"))
  discard AppendMenuW(menu, MF_STRING, TrayCmdToggleHud, newWideCString(
    if gHudVisible: "Ocultar HUD Overlay (Alt+H)" else: "Mostrar HUD Overlay (Alt+H)"))
  discard AppendMenuW(menu, MF_STRING, TrayCmdToggleLock, newWideCString(
    if gState.cfg.hudLocked: "Destravar HUD (Movel)" else: "Travar HUD (Click-through)"))
  discard AppendMenuW(menu, MF_SEPARATOR, 0, nil)
  discard AppendMenuW(menu, MF_STRING, TrayCmdExit, newWideCString("Sair"))
  var pt: POINT
  discard GetCursorPos(addr pt)
  discard SetForegroundWindow(hwnd)
  discard TrackPopupMenu(menu, TPM_RIGHTBUTTON or TPM_BOTTOMALIGN, pt.x, pt.y, 0, hwnd, nil)

proc applyRegexPreset(idx: int) =
  if idx < 0 or idx >= gState.presets.len: return
  let p = gState.presets[idx]
  let pat = p.patternForLang(gState.cfg.lang)
  gState.mode = pmHud
  gState.syncWindowMode()
  if isPoe2Focused():
    let prevClip = if gState.cfg.restoreClipboard: getClipboardUtf8() else: ""
    if sendCtrlFAndPaste(pat):
      gState.setStatus("Regex colada: " & p.name)
      if gState.cfg.restoreClipboard and prevClip.len > 0:
        Sleep(40)
        discard setClipboardUtf8(prevClip)
  else:
    if setClipboardUtf8(pat):
      gState.setStatus("Regex copiada: " & p.name)

proc grabItemFromGameOrClip(): ParsedItem =
  let prevClip = if gState.cfg.restoreClipboard: getClipboardUtf8() else: ""
  if isPoe2Focused():
    discard setClipboardUtf8("")
    sendCtrlC()
    Sleep(70)
  let raw = getClipboardUtf8()
  if gState.cfg.restoreClipboard and prevClip.len > 0 and isPoe2Focused():
    discard setClipboardUtf8(prevClip)
  parseItemText(raw)

proc runPriceCheck() =
  let parsed = grabItemFromGameOrClip()
  gState.lastItem = parsed
  gState.mode = pmPrice
  gState.syncWindowMode()
  if parsed.valid:
    gState.lastPrice = checkItemPrice(parsed, gState.cfg.league, gState.cfg.lang, gState.cfg.tradeCookie)
  else:
    gState.lastPrice = PriceCheckResult(error: "Copie um item com Ctrl+C ou aperte Ctrl+D sobre um item no PoE 2.")
  discard InvalidateRect(gState.hwnd, nil, 0)

proc runCompareItem() =
  let cand = grabItemFromGameOrClip()
  if cand.valid:
    let pobEval = evaluateItemWithPob(gState.pobStatus, gState.repoRoot, cand.rawText)
    if pobEval.ok:
      gState.lastItem = cand
      gState.compareVerdict = pobEval.verdict
    elif not gState.equippedItem.valid:
      gState.equippedItem = cand
      gState.lastItem = cand
      gState.compareVerdict = ItemCompareVerdict(verdict: "Base salva! Aperte Ctrl+Shift+C no item candidato.")
    else:
      let prev = gState.lastItem
      if prev.valid and prev.rawText != cand.rawText:
        gState.equippedItem = prev
      gState.lastItem = cand
      gState.compareVerdict = compareItems(gState.equippedItem, cand)
  else:
    gState.compareVerdict = ItemCompareVerdict(verdict: "Copie um item válido para comparar.")
  gState.mode = pmCompare
  gState.syncWindowMode()

proc loadCraftCategoryIdx(idx: int) =
  if gState.craftCats.len == 0: return
  gState.craftCatIdx = ((idx mod gState.craftCats.len) + gState.craftCats.len) mod gState.craftCats.len
  let slug = gState.craftCats[gState.craftCatIdx].slug
  gState.craftPool = loadCraftPool(dataDir(gState.repoRoot), slug, gState.cfg.lang)
  gState.craftItem = initCraftItem(gState.craftPool, 82)

proc processLogEvents() =
  let events = gWatcher.poll()
  if events.len > 0:
    let nowMs = GetTickCount64()
    for ev in events:
      case ev.kind
      of leArea:
        gState.progress.onEnterArea(gState.campData, ev.areaId, ev.areaLevel, nowMs)
      of leLevel:
        if gState.cfg.character.len == 0 or ev.character.toLowerAscii() == gState.cfg.character.toLowerAscii():
          gState.progress.characterName = ev.character
          gState.progress.className = ev.className
          gState.progress.characterLevel = ev.level
      of leDeath:
        if not ev.initial:
          inc gState.progress.deaths
      of leLogin:
        gState.progress.inLoginScreen = true
      of leNone:
        discard
    if gState.hwnd != nil:
      discard InvalidateRect(gState.hwnd, nil, 0)

  if gObs.running:
    let nowMs = GetTickCount64()
    let elapsed = if gState.progress.campaignStartMs > 0 and nowMs >= gState.progress.campaignStartMs:
                    formatDuration(nowMs - gState.progress.campaignStartMs)
                  else: "00:00"
    pollObsServer(gObs, buildStateJson(gState.progress, gState.campData, elapsed))

  if pollLiveChannel(gState.liveEntries, gState.cfg.tradeCookie) and gState.hwnd != nil:
    discard InvalidateRect(gState.hwnd, nil, 0)

proc kbHookProc(code: int32, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  if code >= 0 and (wp == WM_KEYDOWN or wp == WM_SYSKEYDOWN):
    let kb = cast[ptr KBDLLHOOKSTRUCT](lp)
    if (kb.flags and LLKHF_INJECTED) == 0:
      let ctrl = isKeyDown(VK_CONTROL)
      let alt = isKeyDown(VK_MENU)
      let shift = isKeyDown(VK_SHIFT)
      let vk = int32(kb.vkCode)
      let targetHwnd = if gHudHwnd != nil: gHudHwnd else: gState.hwnd

      if vk == VK_H and alt and not ctrl and not shift and targetHwnd != nil:
        discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleHud), 0)
        return 1

      if isPoe2Focused() and targetHwnd != nil:
        if vk == VK_F6 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleRegex), 0); return 1
        elif vk == VK_F7 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleEconomy), 0); return 1
        elif vk == VK_L and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleLayout), 0); return 1
        elif vk == VK_B and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleBuild), 0); return 1
        elif vk == VK_C and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleCraft), 0); return 1
        elif vk == 0x54 and alt and not ctrl: # Alt+T
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleTree), 0); return 1
        elif vk == VK_F and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleFilter), 0); return 1
        elif vk == 0x49 and alt and not ctrl: # Alt+I
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleInstill), 0); return 1
        elif vk == 0x53 and alt and not ctrl: # Alt+S
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleLive), 0); return 1
        elif vk == VK_D and ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActPriceCheck), 0); return 1
        elif vk == VK_C and ctrl and shift and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActCompareItem), 0); return 1
        elif vk == VK_F5 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActHideout), 0); return 1
        elif vk == VK_ESCAPE and (gState.mode != pmHud or gLayoutVisible):
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActCloseOrHud), 0); return 1
        elif gState.mode == pmRegex and vk >= 0x31 and vk <= 0x39 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActQuickRegex1 + (vk - 0x31)), 0); return 1
        elif gState.mode == pmTree:
          case vk
          of VK_UP: discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActTreePanUp), 0)
          of VK_DOWN: discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActTreePanDown), 0)
          of 0x25: discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActTreePanLeft), 0)
          of 0x27: discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActTreePanRight), 0)
          else: discard

  CallNextHookEx(gHook, code, wp, lp)

proc startWindowDrag(hwnd: HWND) =
  if hwnd == nil: return
  var cur: POINT
  var rc: RECT
  if GetCursorPos(addr cur) == 0 or GetWindowRect(hwnd, addr rc) == 0:
    return
  gDragHwnd = hwnd
  gDragOffX = cur.x - rc.left
  gDragOffY = cur.y - rc.top
  gDragStartX = cur.x
  gDragStartY = cur.y
  gDragStartMs = GetTickCount64()
  gDragMoved = false

proc finishWindowDrag() =
  if gDragHwnd == nil: return
  if gDragMoved and gDragHwnd == gHudHwnd:
    var rc: RECT
    if GetWindowRect(gHudHwnd, addr rc) != 0:
      gState.cfg.hudX = rc.left
      gState.cfg.hudY = rc.top
      saveConfig(gState.cfg, gState.repoRoot)
  gDragHwnd = nil
  gDragMoved = false

proc updateActiveDrag() =
  if gDragHwnd == nil: return
  if GetTickCount64() - gDragStartMs > 250'u64 and not isKeyDown(0x01):
    finishWindowDrag()
    return
  var pt: POINT
  if GetCursorPos(addr pt) == 0: return
  if not gDragMoved and abs(pt.x - gDragStartX) < 4 and abs(pt.y - gDragStartY) < 4:
    return
  gDragMoved = true
  let nx = pt.x - gDragOffX
  let ny = pt.y - gDragOffY
  if gDragHwnd == gMainHwnd and gMainHwnd != gHudHwnd:
    discard SetWindowPos(gDragHwnd, nil, nx, ny, 0, 0, SWP_NOACTIVATE or SWP_NOSIZE or SWP_NOZORDER)
  else:
    discard SetWindowPos(gDragHwnd, HWND_TOPMOST, nx, ny, 0, 0, SWP_NOACTIVATE or SWP_NOSIZE)

proc executeAction(action: string, payloadIdx: int, payloadStr = "") =
  case action
  of "drag_window":
    startWindowDrag(if gHudHwnd != nil: gHudHwnd else: gState.hwnd)
  of "drag_end":
    finishWindowDrag()
  of "open_main":
    if gMainHwnd != nil:
      discard ShowWindow(gMainHwnd, SW_SHOWNORMAL)
      discard SetForegroundWindow(gMainHwnd)
  of "main_drag":
    startWindowDrag(gMainHwnd)
  of "main_min":
    if gMainHwnd != nil:
      discard ShowWindow(gMainHwnd, SW_MINIMIZE)
  of "main_max":
    if gMainHwnd != nil:
      discard ShowWindow(gMainHwnd, if IsZoomed(gMainHwnd) != 0: SW_RESTORE else: SW_MAXIMIZE)
  of "main_close":
    if gMainHwnd != nil:
      discard PostMessageW(gMainHwnd, WM_CLOSE, 0, 0)
  of "toggle_layouts_win":
    toggleLayoutWindow()
  of "close_layouts_win":
    closeLayoutWindow()
  of "drag_layouts_win":
    startWindowDrag(gLayoutHwnd)
  of "tab_hud": gState.mode = pmHud; gState.syncWindowMode()
  of "tab_regex": gState.mode = pmRegex; gState.syncWindowMode()
  of "tab_layout": gState.mode = pmLayout; gState.syncWindowMode()
  of "tab_build": gState.mode = pmBuild; gState.syncWindowMode()
  of "tab_craft": gState.mode = pmCraft; gState.syncWindowMode()
  of "tab_eco":
    if not gState.eco.loaded: gState.eco.fetchNinjaCurrency(gState.cfg.league)
    gState.mode = pmEconomy; gState.syncWindowMode()
  of "tab_tree": gState.mode = pmTree; gState.syncWindowMode()
  of "tab_cmp": gState.mode = pmCompare; gState.syncWindowMode()
  of "tab_flt":
    gState.filters = discoverFilters()
    gState.mode = pmFilter; gState.syncWindowMode()
  of "tab_ins": gState.mode = pmInstill; gState.syncWindowMode()
  of "tab_live": gState.mode = pmLive; gState.syncWindowMode()
  of "toggle_lock":
    gState.cfg.hudLocked = not gState.cfg.hudLocked
    saveConfig(gState.cfg, gState.repoRoot)
    gState.syncWindowMode()
  of "regex":
    applyRegexPreset(payloadIdx)
  of "layout_prev":
    dec gState.layoutVarIdx
    gState.ensureLayoutSvgLoaded()
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "layout_next":
    inc gState.layoutVarIdx
    gState.ensureLayoutSvgLoaded()
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "select_build":
    gState.selectedBuildIdx = payloadIdx
    if payloadIdx >= 0 and payloadIdx < gState.campData.builds.len:
      gState.cfg.selectedBuildId = gState.campData.builds[payloadIdx].id
      saveConfig(gState.cfg, gState.repoRoot)
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_prev_cat": loadCraftCategoryIdx(gState.craftCatIdx - 1); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_next_cat": loadCraftCategoryIdx(gState.craftCatIdx + 1); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_transm": discard gState.craftItem.applyTransmute(gState.craftPool, gState.craftRng); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_aug": discard gState.craftItem.applyAugment(gState.craftPool, gState.craftRng); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_regal": discard gState.craftItem.applyRegal(gState.craftPool, gState.craftRng); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_alch": discard gState.craftItem.applyAlchemy(gState.craftPool, gState.craftRng); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_exalt": discard gState.craftItem.applyExalt(gState.craftPool, gState.craftRng); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_chaos": discard gState.craftItem.applyChaos(gState.craftPool, gState.craftRng); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_annul": discard gState.craftItem.applyAnnul(gState.craftRng); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_desec": discard gState.craftItem.applyDesecrate(gState.craftPool, gState.craftRng); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_scour": discard gState.craftItem.applyScour(); discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_omen":
    gState.craftItem.omen = case gState.craftItem.omen
                            of omenNone: omenSinistral
                            of omenSinistral: omenDextral
                            of omenDextral: omenNone
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_frac":
    discard gState.craftItem.toggleFractureMod(payloadIdx)
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "craft_import":
    let parsed = parseItemText(getClipboardUtf8())
    if parsed.valid: gState.craftItem = importFromParsedItem(parsed, gState.craftPool)
    else: gState.setStatus("Copie um item primeiro com Ctrl+C.")
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "eco_refresh":
    gState.eco.loaded = false
    gState.eco.fetchNinjaCurrency(gState.cfg.league)
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "eco_toggle_stash":
    gState.ecoShowStash = not gState.ecoShowStash
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "eco_toggle_grid":
    gState.ecoStashGridOnly = not gState.ecoStashGridOnly
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "eco_tab_prev":
    dec gState.eco.selectedStashTab
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "eco_tab_next":
    inc gState.eco.selectedStashTab
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "eco_toggle_quad":
    gState.eco.stashQuad = not gState.eco.stashQuad
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "tree_open_file":
    let path = openFileDialog(
      gState.hwnd,
      "Abrir arquivo .build do PoE 2",
      [("PoE 2 Build (*.build;*.json)", "*.build;*.json"), ("Todos (*.*)", "*.*")]
    )
    if path.len > 0:
      let lv = max(1, gState.progress.characterLevel)
      gState.treePlan = loadPoe2BuildFile(path, lv)
      gState.setStatus("Arquivo .build carregado: " & extractFilename(path))
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "tree_import":
    let txt = getClipboardUtf8().strip()
    if "<Spec " in txt:
      gState.treePlan = importPobXml(txt)
      gState.setStatus("Árvore PoB2 importada!")
    elif txt.startsWith("https://"):
      gState.treePlan = importBuildUrl(txt)
      gState.setStatus("URL de build importada!")
    elif txt.startsWith("{") and "\"passives\"" in txt:
      let lv = max(1, gState.progress.characterLevel)
      gState.treePlan = importPoe2BuildJson(txt, lv)
      gState.setStatus("Build .build JSON importada do clipboard!")
    else:
      gState.setStatus("Copie XML PoB2, JSON .build ou URL — ou use Abrir .build.")
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "tree_zin": gState.treePlan.cam.zoom = min(3.0, gState.treePlan.cam.zoom * 1.2); discard InvalidateRect(gState.hwnd, nil, 0)
  of "tree_zout": gState.treePlan.cam.zoom = max(0.4, gState.treePlan.cam.zoom / 1.2); discard InvalidateRect(gState.hwnd, nil, 0)
  of "tree_reset": gState.treePlan.cam = TreeCamera(panX: 0, panY: 0, zoom: 1.0); discard InvalidateRect(gState.hwnd, nil, 0)
  of "cmp_upgrader":
    let baseIt = if gState.equippedItem.valid: gState.equippedItem else: gState.lastItem
    gState.upgradeRes = searchUpgrades(baseIt, gState.cfg.league, gState.cfg.lang, gState.cfg.tradeCookie)
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "filter_refresh": gState.filters = discoverFilters(); discard InvalidateRect(gState.hwnd, nil, 0)
  of "filter_sel": gState.selectedFilterIdx = payloadIdx; discard InvalidateRect(gState.hwnd, nil, 0)
  of "filter_inject":
    if gState.selectedFilterIdx >= 0 and gState.selectedFilterIdx < gState.filters.len:
      let fl = gState.filters[gState.selectedFilterIdx]
      if not fl.isOnline and injectCustomBlock(fl.path, buildCampaignHighlightRules()):
        gState.setStatus("Regras aplicadas + backup .bak salvo!")
        gState.filters = discoverFilters()
      else:
        gState.setStatus("Selecione um filtro .filter local.")
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "filter_reload":
    if gState.selectedFilterIdx >= 0 and gState.selectedFilterIdx < gState.filters.len and isPoe2Focused():
      discard sendChatLine("/itemfilter " & gState.filters[gState.selectedFilterIdx].name)
      gState.setStatus("Enviado /itemfilter")
    else:
      gState.setStatus("Deixe o PoE 2 em foco para enviar /itemfilter.")
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "instill_clip":
    gState.instillFilter = getClipboardUtf8().strip()
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "live_add":
    if gState.liveEntries.len >= 10:
      gState.setStatus("Máximo de 10 buscas ao vivo.")
    else:
      let info = parseTradeLiveLink(getClipboardUtf8())
      if info.valid:
        var entry = LiveSearchEntry(info: info)
        if connectLiveSocket(entry, gState.cfg.tradeCookie):
          gState.liveEntries.add(entry)
          let idx = gState.liveEntries.high
          startLiveReader(gState.liveEntries[idx], idx)
        else:
          gState.liveEntries.add(entry)
      else:
        gState.setStatus("Copie uma URL válida do trade2 primeiro.")
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "live_whisp":
    let eIdx = payloadIdx div 16
    let hIdx = payloadIdx mod 16
    if eIdx >= 0 and eIdx < gState.liveEntries.len and hIdx >= 0 and hIdx < gState.liveEntries[eIdx].recentHits.len:
      let wh = gState.liveEntries[eIdx].recentHits[hIdx].whisper
      if wh.len > 0 and setClipboardUtf8(wh):
        gState.setStatus("Whisper copiado para o clipboard!")
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "live_del":
    if payloadIdx >= 0 and payloadIdx < gState.liveEntries.len:
      closeLiveSocket(gState.liveEntries[payloadIdx])
      gState.liveEntries.delete(payloadIdx)
    discard InvalidateRect(gState.hwnd, nil, 0)
  of "clip_write":
    if payloadStr.len > 0:
      discard setClipboardUtf8(payloadStr)
      gState.setStatus("Copiado para a área de transferência.")
  of "open_external":
    if payloadStr.startsWith("https://") or payloadStr.startsWith("http://"):
      discard ShellExecuteW(gState.hwnd, newWideCString("open"), newWideCString(payloadStr), nil, nil, SW_SHOW)
  of "follow_import":
    if payloadStr.len > 0:
      let lv = max(1, gState.progress.characterLevel)
      if payloadStr.startsWith("https://"):
        gState.treePlan = importBuildUrl(payloadStr)
      elif "<Spec " in payloadStr:
        gState.treePlan = importPobXml(payloadStr)
      elif payloadStr.strip().startsWith("{"):
        gState.treePlan = importPoe2BuildJson(payloadStr, lv)
      gState.setStatus("Build importada!")
  of "hud_hide":
    if gHudHwnd != nil:
      gHudVisible = false
      discard ShowWindow(gHudHwnd, SW_HIDE)
  of "hud_reset_pos":
    let dc = defaultHudCoords()
    gState.cfg.hudX = dc.x
    gState.cfg.hudY = dc.y
    saveConfig(gState.cfg, gState.repoRoot)
    gState.syncWindowMode()
  else:
    discard

proc handleWebAction(action, payload: string) =
  var pIdx = 0
  if payload.len > 0:
    try: pIdx = parseInt(payload)
    except CatchableError: discard
  executeAction(action, pIdx, payload)

proc handleClick(x, y: int32): bool =
  for cz in gState.clickZones:
    if x >= cz.rect.left and x <= cz.rect.right and y >= cz.rect.top and y <= cz.rect.bottom:
      executeAction(cz.action, cz.payloadIdx)
      return true
  false

proc syncHudWebRoute() =
  if not gWebUi.running or not gHudWebView.ready: return
  let route = case gState.mode
              of pmHud: "/#/hud"
              of pmRegex: "/#/regex-quick"
              of pmLayout: "/#/layouts"
              of pmPrice: "/#/price"
              of pmBuild: "/#/follow"
              of pmCraft: "/#/ferramentas?tab=craft"
              of pmEconomy: "/#/stash-prices"
              of pmTree: "/#/tree"
              of pmCompare: "/#/compare"
              of pmFilter: "/#/filtro"
              of pmInstill: "/#/ferramentas?tab=anoints"
              of pmLive: "/#/live-card"
  navigateWebView2(gHudWebView, "http://127.0.0.1:" & $gWebUi.port & route)

proc dispatchHudAction(act: int) =
  let prevMode = gState.mode
  case act
  of ActToggleHud:
    toggleHudVisibility()
  of ActToggleRegex:
    gState.mode = if gState.mode == pmRegex: pmHud else: pmRegex
    gState.syncWindowMode()
  of ActToggleLayout:
    toggleLayoutWindow()
  of ActToggleBuild:
    gState.mode = if gState.mode == pmBuild: pmHud else: pmBuild
    gState.syncWindowMode()
  of ActToggleCraft:
    gState.mode = if gState.mode == pmCraft: pmHud else: pmCraft
    gState.syncWindowMode()
  of ActToggleEconomy:
    if not gState.eco.loaded: gState.eco.fetchNinjaCurrency(gState.cfg.league)
    gState.mode = if gState.mode == pmEconomy: pmHud else: pmEconomy
    gState.syncWindowMode()
  of ActToggleTree:
    gState.mode = if gState.mode == pmTree: pmHud else: pmTree
    gState.syncWindowMode()
  of ActToggleFilter:
    gState.filters = discoverFilters()
    gState.mode = if gState.mode == pmFilter: pmHud else: pmFilter
    gState.syncWindowMode()
  of ActToggleInstill:
    gState.mode = if gState.mode == pmInstill: pmHud else: pmInstill
    gState.syncWindowMode()
  of ActToggleLive:
    gState.mode = if gState.mode == pmLive: pmHud else: pmLive
    gState.syncWindowMode()
  of ActPriceCheck: runPriceCheck()
  of ActCompareItem: runCompareItem()
  of ActHideout:
    if isPoe2Focused():
      discard sendChatLine("/hideout")
      gState.setStatus("Enviado: /hideout")
  of ActCloseOrHud:
    if gLayoutVisible:
      closeLayoutWindow()
    gState.mode = pmHud
    gState.syncWindowMode()
  of ActToggleLock:
    gState.cfg.hudLocked = not gState.cfg.hudLocked
    saveConfig(gState.cfg, gState.repoRoot)
    gState.syncWindowMode()
  of ActTreePanUp: gState.treePlan.cam.panY += 25.0; discard InvalidateRect(gState.hwnd, nil, 0)
  of ActTreePanDown: gState.treePlan.cam.panY -= 25.0; discard InvalidateRect(gState.hwnd, nil, 0)
  of ActTreePanLeft: gState.treePlan.cam.panX += 25.0; discard InvalidateRect(gState.hwnd, nil, 0)
  of ActTreePanRight: gState.treePlan.cam.panX -= 25.0; discard InvalidateRect(gState.hwnd, nil, 0)
  of ActQuickRegex1 .. (ActQuickRegex1 + 8): applyRegexPreset(act - ActQuickRegex1)
  else: discard
  if gState.mode != prevMode:
    syncHudWebRoute()

proc hudWndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  case msg
  of WM_ERASEBKGND:
    return 1
  of WM_SIZE:
    resizeWebView2(gHudWebView)
    return 0
  of WM_PAINT:
    var ps: PAINTSTRUCT
    let hdc = BeginPaint(hwnd, addr ps)
    if hdc != nil:
      if not gHudWebView.ready:
        paintOverlay(gState, hdc)
      discard EndPaint(hwnd, addr ps)
    return 0
  of WM_LBUTTONDOWN:
    let x = int32(int16(lp and 0xFFFF))
    let y = int32(int16((lp shr 16) and 0xFFFF))
    if not handleClick(x, y) and y <= 26 and not gState.cfg.hudLocked:
      executeAction("drag_window", 0)
    return 0
  of WM_APP_ACTION:
    dispatchHudAction(int(wp))
    return 0
  else:
    return DefWindowProcW(hwnd, msg, wp, lp)

proc updateHudHitTest() =
  if gHudHwnd == nil or not gHudVisible or not gHudWebView.ready:
    return
  if gDragHwnd == gHudHwnd:
    if gHudClickThroughActive:
      setClickThrough(gHudHwnd, false)
      gHudClickThroughActive = false
    return
  if gState.mode != pmHud:
    if gHudClickThroughActive:
      setClickThrough(gHudHwnd, false)
      gHudClickThroughActive = false
    return
  var pt: POINT
  var rc: RECT
  if GetCursorPos(addr pt) == 0 or GetWindowRect(gHudHwnd, addr rc) == 0:
    return
  let lx = float(pt.x - rc.left)
  let ly = float(pt.y - rc.top)
  var overControl = false
  for r in gWebUi.hudRects:
    if lx >= r.x - 4.0 and lx <= r.x + r.w + 4.0 and ly >= r.y - 4.0 and ly <= r.y + r.h + 4.0:
      overControl = true
      break
  let wantThrough = not overControl
  if wantThrough != gHudClickThroughActive:
    setClickThrough(gHudHwnd, wantThrough)
    gHudClickThroughActive = wantThrough

proc syncHudWindowSize() =
  if not gWebUi.hudSizeDirty or gHudHwnd == nil or gState.mode != pmHud:
    return
  gWebUi.hudSizeDirty = false
  let nw = gWebUi.hudDesiredW
  let nh = gWebUi.hudDesiredH
  if nw <= 0 or nh <= 0: return
  var rc: RECT
  if GetWindowRect(gHudHwnd, addr rc) != 0:
    let bottomY = rc.bottom
    let centerX = (rc.left + rc.right) div 2
    let nx = max(0'i32, centerX - (nw div 2))
    let ny = max(0'i32, bottomY - nh)
    gState.width = nw
    gState.height = nh
    gState.cfg.hudX = nx
    gState.cfg.hudY = ny
    discard SetWindowPos(gHudHwnd, HWND_TOPMOST, nx, ny, nw, nh, SWP_NOACTIVATE)
    resizeWebView2(gHudWebView)

proc wndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  case msg
  of WM_NCCALCSIZE:
    if wp != 0 and hwnd == gMainHwnd and gMainHwnd != gHudHwnd:
      return 0
    return DefWindowProcW(hwnd, msg, wp, lp)
  of WM_ERASEBKGND:
    return 1
  of WM_SIZE:
    resizeWebView2(gWebView)
    return 0
  of WM_PAINT:
    var ps: PAINTSTRUCT
    let hdc = BeginPaint(hwnd, addr ps)
    if hdc != nil:
      if not gWebView.ready and gHudHwnd == hwnd:
        paintOverlay(gState, hdc)
      discard EndPaint(hwnd, addr ps)
    return 0
  of WM_TIMER:
    if wp == TimerPollLogId:
      processLogEvents()
    elif wp == TimerPollWebUiId:
      pollWebUiServer(gWebUi, gState, handleWebAction)
      updateActiveDrag()
      syncHudWindowSize()
      syncLayoutWindowSize()
      updateHudHitTest()
    return 0
  of WM_LBUTTONDOWN:
    let x = int32(int16(lp and 0xFFFF))
    let y = int32(int16((lp shr 16) and 0xFFFF))
    discard handleClick(x, y)
    return 0
  of WM_TRAY_ICON:
    let ev = uint32(lp and 0xFFFF)
    if ev == WM_LBUTTONDBLCLK:
      discard ShowWindow(hwnd, SW_SHOWNORMAL)
      discard SetForegroundWindow(hwnd)
    elif ev == WM_RBUTTONUP:
      showTrayMenu(hwnd)
    return 0
  of WM_COMMAND:
    case int(wp and 0xFFFF)
    of TrayCmdOpen:
      discard ShowWindow(hwnd, SW_SHOWNORMAL)
      discard SetForegroundWindow(hwnd)
    of TrayCmdToggleHud:
      toggleHudVisibility()
    of TrayCmdToggleLock:
      gState.cfg.hudLocked = not gState.cfg.hudLocked
      saveConfig(gState.cfg, gState.repoRoot)
      gState.syncWindowMode()
    of TrayCmdExit:
      gExiting = true
      discard DestroyWindow(hwnd)
    else: discard
    return 0
  of WM_CLOSE:
    if gTrayActive and not gExiting and gHudHwnd != hwnd:
      discard ShowWindow(hwnd, SW_HIDE)
      return 0
    return DefWindowProcW(hwnd, msg, wp, lp)
  of WM_APP_ACTION:
    dispatchHudAction(int(wp))
    return 0
  of WM_DESTROY:
    removeTrayIcon(hwnd)
    closeWebView2(gLayoutWebView)
    if gLayoutHwnd != nil and gLayoutHwnd != hwnd:
      discard DestroyWindow(gLayoutHwnd)
      gLayoutHwnd = nil
    closeWebView2(gHudWebView)
    if gHudHwnd != nil and gHudHwnd != hwnd:
      discard DestroyWindow(gHudHwnd)
      gHudHwnd = nil
    closeWebView2(gWebView)
    stopWebUiServer(gWebUi)
    for i in 0 ..< gState.liveEntries.len:
      closeLiveSocket(gState.liveEntries[i])
    PostQuitMessage(0)
    return 0
  else:
    return DefWindowProcW(hwnd, msg, wp, lp)

proc initAppState(clientLogOverride, langOverride, buildFileOverride: string) =
  let repoRoot = findRepoRoot()
  var cfg = loadConfig(repoRoot)
  if langOverride.len > 0: cfg.lang = langOverride
  if clientLogOverride.len > 0: cfg.clientLogPath = clientLogOverride

  let dDir = dataDir(repoRoot)
  let bDir = buildsDir(repoRoot)
  let cats = listCraftCategories(dDir, cfg.lang)
  var defCatIdx = 0
  for i, c in cats:
    if c.slug == "Boots_dex":
      defCatIdx = i
      break

  let pobSt = findPob2Installation()
  var initTree = defaultTreePlan()
  if pobSt.buildsFound.len > 0:
    try:
      initTree = importPobXml(readFile(pobSt.buildsFound[0]))
    except CatchableError:
      discard

  gState = OverlayState(
    cfg: cfg,
    repoRoot: repoRoot,
    campData: loadCampaignData(dDir, bDir, cfg.lang),
    presets: loadRegexPresets(dDir),
    craftCats: cats,
    craftCatIdx: defCatIdx,
    craftRng: initRand(20261216),
    filters: discoverFilters(),
    treePlan: initTree,
    pobStatus: pobSt,
    instillCat: loadInstillCatalog(dDir, cfg.lang),
    mode: pmHud,
    visible: true,
    width: 460,
    height: 260,
  )
  if cats.len > 0:
    gState.craftPool = loadCraftPool(dDir, cats[defCatIdx].slug, cfg.lang)
    gState.craftItem = initCraftItem(gState.craftPool, 82)

  for i, b in gState.campData.builds:
    if b.id == cfg.selectedBuildId:
      gState.selectedBuildIdx = i
      break

  gState.eco.loadStashTabs(dDir)
  gState.eco.priceByName = {"divine orb": 120.0, "exalted orb": 1.0, "orb of alchemy": 0.25, "chaos orb": 2.5, "vaal orb": 0.5}.toTable
  gState.eco.divineInExalted = 120.0
  gState.initFonts()
  gWatcher = initWatcher(cfg.clientLogPath, cfg.character)
  processLogEvents()
  if buildFileOverride.len > 0 and fileExists(buildFileOverride):
    gState.treePlan = loadPoe2BuildFile(buildFileOverride, max(1, gState.progress.characterLevel))
  gState.ensureLayoutSvgLoaded()

proc runSmokeTest(buildFileOverride: string) =
  let t0 = epochTime()
  initAppState("", "", buildFileOverride)
  defer: gState.freeFonts()

  let loadMs = (epochTime() - t0) * 1000.0
  let renderMs = gState.renderOffscreenBenchmark()
  let memMb = getWorkingSetMB()

  let svgTest = loadLayoutSvg(gState.repoRoot, "g1_2", "1")
  let item1 = parseItemText("Item Class: Boots\nRarity: Rare\nWind Step\nWrapped Sandals\n--------\nItem Level: 18\n--------\n15% increased Movement Speed")
  let item2 = parseItemText("Item Class: Boots\nRarity: Rare\nGale Stride\nWrapped Sandals\n--------\nItem Level: 40\n--------\n25% increased Movement Speed\n+40 to maximum Life")
  let cmpRes = compareItems(item1, item2)
  let upgQ = buildUpgradeQuery(item1)
  let liveInfo = parseTradeLiveLink("https://br.pathofexile.com/trade2/search/poe2/Standard/abcd1234/live")
  let pobTree = importPobXml("""<PathOfBuilding2><Build className="Monk" ascendClassName="Invoker"/><Tree><Spec nodes="10,20,30,40,50"/></Tree></PathOfBuilding2>""")

  var testObs = startObsServer(0)
  let obsOk = testObs.running and testObs.port > 0
  testObs.stopObsServer()

  var testWeb = startWebUiServer(0)
  let webUiOk = testWeb.running and testWeb.port > 0 and buildUiStateJson(gState).len > 100
  testWeb.stopWebUiServer()

  var outText = "GUIA_NIM_SMOKE_TEST=OK\n"
  outText &= "version=" & AppVersion & "\n"
  outText &= "webui_ok=" & $webUiOk & "\n"
  outText &= "svg_g1_2_shapes=" & $svgTest.shapes.len & "\n"
  outText &= "instill_oils=" & $gState.instillCat.oils.len & " recipes=" & $gState.instillCat.recipes.len & "\n"
  outText &= "live_link_ok=" & $liveInfo.valid & " host=" & liveInfo.host & "\n"
  outText &= "pob_xml_nodes=" & $pobTree.nodes.len & "\n"
  outText &= "stash_tabs=" & $gState.eco.stashTabs.len & "\n"
  if buildFileOverride.len > 0:
    outText &= "build_file_ok=" & $(gState.treePlan.sourceKind == ".build") &
               " build_passives=" & $gState.treePlan.nodes.len &
               " build_skills=" & $gState.treePlan.skills.len &
               " build_slots=" & $gState.treePlan.slots.len & "\n"
  outText &= "upgrade_query_ok=" & $(upgQ.hasKey("query")) & "\n"
  outText &= "obs_server_ok=" & $obsOk & "\n"
  outText &= "compare_verdict=" & cmpRes.verdict & "\n"
  outText &= "startup_load_ms=" & formatFloat(loadMs, ffDecimal, 2) & "\n"
  outText &= "gdi_frame_ms=" & formatFloat(renderMs, ffDecimal, 2) & "\n"
  outText &= "working_set_mb=" & formatFloat(memMb, ffDecimal, 2) & "\n"
  writeFile(getAppDir() / "smoke_report.txt", outText)
  echo outText

proc main() =
  var smokeTest = false
  var demoMode = false
  var enableObs = true
  var forceGdi = false
  var hudOnlyMode = false
  var clientLogOverride = ""
  var langOverride = ""
  var buildFileOverride = ""

  let args = commandLineParams()
  var i = 0
  while i < args.len:
    let a = args[i]
    if a == "--version": echo AppVersion; quit(0)
    elif a == "--smoke-test": smokeTest = true
    elif a == "--demo": demoMode = true
    elif a == "--no-obs": enableObs = false
    elif a == "--gdi": forceGdi = true
    elif a == "--hud": hudOnlyMode = true
    elif a == "--client-log" and i + 1 < args.len:
      inc i; clientLogOverride = args[i]
    elif a == "--lang" and i + 1 < args.len:
      inc i; langOverride = args[i]
    elif a == "--build-file" and i + 1 < args.len:
      inc i; buildFileOverride = args[i]
    elif a.startsWith("--build-file:"):
      buildFileOverride = a["--build-file:".len .. ^1]
    elif a.startsWith("--build-file="):
      buildFileOverride = a["--build-file=".len .. ^1]
    inc i

  if smokeTest:
    runSmokeTest(buildFileOverride)
    quit(0)

  let hMutex = CreateMutexW(nil, 1, newWideCString(AppMutexName))
  if hMutex == nil or GetLastError() == ERROR_ALREADY_EXISTS:
    if hMutex != nil: discard CloseHandle(hMutex)
    quit(0)
  defer: discard CloseHandle(hMutex)

  initAppState(clientLogOverride, langOverride, buildFileOverride)
  defer: gState.freeFonts()

  if enableObs:
    gObs = startObsServer(43120)
    if gObs.running: gState.obsPort = gObs.port
  defer: gObs.stopObsServer()

  if demoMode:
    gState.cfg.hudLocked = false
    if gState.progress.currentAreaId.len == 0:
      gState.progress.onEnterArea(gState.campData, "g1_2", 2, GetTickCount64())
      gState.progress.characterName = "DemoExile"
      gState.progress.characterLevel = 4
      gState.ensureLayoutSvgLoaded()

  if gState.cfg.hudX == 24 and gState.cfg.hudY == 24:
    let dc = defaultHudCoords()
    gState.cfg.hudX = dc.x
    gState.cfg.hudY = dc.y
  let hSz = desiredSize(pmHud)
  gState.width = hSz.w
  gState.height = hSz.h

  let distDir = findAngularDistDir(gState.repoRoot)
  let useOfficialDesktop = (not forceGdi) and (not hudOnlyMode) and (distDir.len > 0)
  gState.desktopMode = false

  let hInst = GetModuleHandleW(nil)
  var wc: WNDCLASSEXW
  wc.cbSize = UINT(sizeof(WNDCLASSEXW))
  wc.lpfnWndProc = wndProc
  wc.hInstance = hInst
  wc.hbrBackground = CreateSolidBrush(0x00131618'u32)
  wc.lpszClassName = newWideCString(WndClassName)
  wc.hCursor = LoadCursorW(nil, cast[pointer](32512))
  if RegisterClassExW(addr wc) == 0:
    quit(1)

  var wcHud: WNDCLASSEXW
  wcHud.cbSize = UINT(sizeof(WNDCLASSEXW))
  wcHud.lpfnWndProc = hudWndProc
  wcHud.hInstance = hInst
  wcHud.lpszClassName = newWideCString(HudWndClassName)
  wcHud.hCursor = LoadCursorW(nil, cast[pointer](32512))
  discard RegisterClassExW(addr wcHud)

  if useOfficialDesktop:
    let sw = max(1320'i32, GetSystemMetrics(0))
    let sh = max(820'i32, GetSystemMetrics(1))
    let mw = 1320'i32
    let mh = 820'i32
    let mx = max(0'i32, (sw - mw) div 2)
    let my = max(0'i32, (sh - mh) div 2)
    gMainHwnd = CreateWindowExW(
      0'u32,
      wc.lpszClassName,
      newWideCString("Guia do Exilado"),
      WS_POPUP or WS_THICKFRAME or WS_MINIMIZEBOX or WS_MAXIMIZEBOX or WS_VISIBLE,
      mx, my, mw, mh,
      nil, nil, hInst, nil
    )
    if gMainHwnd == nil: quit(1)
    discard ShowWindow(gMainHwnd, SW_SHOWNORMAL)
    discard SetWindowPos(gMainHwnd, nil, mx, my, mw, mh, SWP_SHOWWINDOW)
    discard UpdateWindow(gMainHwnd)
    addTrayIcon(gMainHwnd)

    let hudEx = WS_EX_TOPMOST or WS_EX_LAYERED or WS_EX_TOOLWINDOW or WS_EX_NOACTIVATE
    gHudHwnd = CreateWindowExW(
      hudEx,
      wcHud.lpszClassName,
      newWideCString("Guia do Exilado HUD"),
      WS_POPUP or WS_VISIBLE,
      gState.cfg.hudX, gState.cfg.hudY, gState.width, gState.height,
      nil, nil, hInst, nil
    )
    if gHudHwnd != nil:
      discard SetLayeredWindowAttributes(gHudHwnd, 0, gState.cfg.opacity, LWA_ALPHA)
      discard ShowWindow(gHudHwnd, SW_SHOWNOACTIVATE)
      discard SetWindowPos(gHudHwnd, HWND_TOPMOST, gState.cfg.hudX, gState.cfg.hudY, gState.width, gState.height, SWP_NOACTIVATE)
      discard UpdateWindow(gHudHwnd)
    gState.hwnd = gHudHwnd
  else:
    let exStyle = WS_EX_TOPMOST or WS_EX_LAYERED or WS_EX_TOOLWINDOW or WS_EX_NOACTIVATE or
                  (if gState.cfg.hudLocked: WS_EX_TRANSPARENT else: 0'u32)
    gMainHwnd = CreateWindowExW(
      exStyle,
      wc.lpszClassName,
      newWideCString("Guia do Exilado (Nim)"),
      WS_POPUP or WS_VISIBLE,
      gState.cfg.hudX, gState.cfg.hudY, gState.width, gState.height,
      nil, nil, hInst, nil
    )
    if gMainHwnd == nil: quit(1)
    gHudHwnd = gMainHwnd
    gState.hwnd = gHudHwnd
    discard SetLayeredWindowAttributes(gMainHwnd, 0, gState.cfg.opacity, LWA_ALPHA)
    discard ShowWindow(gMainHwnd, SW_SHOWNOACTIVATE)
    discard UpdateWindow(gMainHwnd)
    addTrayIcon(gMainHwnd)

  if not forceGdi:
    gWebUi = startWebUiServer(0)
    if gWebUi.running:
      let webRoute = if hudOnlyMode and distDir.len > 0: "/#/hud" else: "/"
      let webUrl = "http://127.0.0.1:" & $gWebUi.port & webRoute
      let wvDir = getAppDir() / "webview2_data"
      discard initWebView2(gWebView, gMainHwnd, webUrl, wvDir)
      if useOfficialDesktop and gHudHwnd != nil and gHudHwnd != gMainHwnd:
        let hudUrl = "http://127.0.0.1:" & $gWebUi.port & "/#/hud"
        discard initWebView2(gHudWebView, gHudHwnd, hudUrl, wvDir, transparentBg = false)
      discard SetTimer(gMainHwnd, TimerPollWebUiId, 15, nil)

  gHook = SetWindowsHookExW(WH_KEYBOARD_LL, kbHookProc, hInst, 0)
  defer:
    if gHook != nil: discard UnhookWindowsHookEx(gHook)

  discard SetTimer(gMainHwnd, TimerPollLogId, 400, nil)
  defer:
    discard KillTimer(gMainHwnd, TimerPollLogId)
    discard KillTimer(gMainHwnd, TimerPollWebUiId)
    removeTrayIcon(gMainHwnd)
    closeWebView2(gLayoutWebView)
    closeWebView2(gHudWebView)
    closeWebView2(gWebView)
    stopWebUiServer(gWebUi)

  var msg: MSG
  while GetMessageW(addr msg, nil, 0, 0) > 0:
    discard TranslateMessage(addr msg)
    discard DispatchMessageW(addr msg)

when isMainModule:
  main()
