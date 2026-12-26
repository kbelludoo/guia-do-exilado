## Guia do Exilado — Full Parity Native Nim 2.4+ Edition (--mm:orc, Win32/GDI/WinHTTP)
## Original project by Zahduk (https://github.com/zahduk/guia-do-exilado), MIT License.

import std/[os, strutils, times, json, random, tables]
import win32, config, client_log, campaign, item_parser, regex_engine
import craft_engine, economy_stash, lootfilter, obs_server, tree_overlay, pob_bridge, pob_lua_host, trade_auth
import svg_renderer, instill, live_search, overlay_ui, overlay_windows, ipc_handlers, webui_server, webview2_host, poe2_tactical, poe2_ai_advisor, sell_valuator, screen_scanner, services_client, vouch_reminders, author_filters

const
  AppVersion* = "0.9.4-nim.7"
  AppMutexName = "Local\\GuiaDoExiladoNimMutex"
  WndClassName = "GuiaDoExiladoNimOverlay"
  HudWndClassName = "GuiaDoExiladoNimHud"
  TimerPollLogId = 1'u
  TimerPollWebUiId = 2'u
  WM_APP_ACTION = WM_USER + 10
  WM_TRAY_ICON = WM_USER + 20
  TrayIconId = 1'u32

  TrayCmdOpen = 1001
  TrayCmdToggleHud = 1002
  TrayCmdToggleLock = 1003
  TrayCmdExit = 1004
  TrayCmdPoe2Kit = 1005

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
  ActToggleMacros = 16
  ActToggleRunes = 17
  ActToggleItemInfo = 18
  ActPriceCheckLocked = 19
  ActTreePanUp = 20
  ActTreePanDown = 21
  ActTreePanLeft = 22
  ActTreePanRight = 23
  ActTogglePoe2Kit = 24
  ActScanWaystone = 25
  ActScanScreen = 26
  ActScanQuests = 27
  ActQuickCtrlCPrice = 28
  ActStashTabPrev = 29
  ActStashTabNext = 30
  ActToggleWhiteboard = 31
  ActRewardsScan = 32
  ActReloadBuildFilter = 33
  ActQuickRegex1 = 100

var
  gState: OverlayState
  gWatcher: LogWatcher
  gObs: ObsServer
  gWebUi: WebUiServer
  gWebView: WebView2Host
  gHudWebView: WebView2Host
  gMainHwnd: HWND = nil
  gHudHwnd: HWND = nil
  gHudVisible = true
  gHudClickThroughActive = false
  gTrayActive = false
  gExiting = false
  gHook: HHOOK = nil
  gMouseHook: HHOOK = nil
  gLastWheelTickMs: uint64 = 0
  gLastEnvPoeFocused = false
  gLastEnvPushMs: uint64 = 0
  gLastBuildFilterHourTickMs: uint64 = 0
  gHudOnlyWithGame = false
  gHudHiddenByFocus = false
  gHasCliLogOverride = false
  gScreenScanShownMs: uint64 = 0
  gScreenScanAnchorPt: POINT
  gScreenScanIdleTimeoutMs: uint64 = 9000'u64
  gLastCtrlCTickMs: uint64 = 0
  gLastScanETickMs: uint64 = 0
  gLastScanQTickMs: uint64 = 0
  gScanEHeld = false
  gScanQHeld = false
  gCtrlCHeld = false
  gWhiteboardEnabled = true
  gWhiteboardHotkey: HotkeyCombo
  gRewardsScanEnabled = false
  gRewardsScanHotkey: HotkeyCombo
  gLastRewardsScanTickMs: uint64 = 0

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

proc toggleLayoutWindow() =
  toggleOverlay(ovLayouts)

proc closeLayoutWindow() =
  hideOverlay(ovLayouts)

proc showTrayMenu(hwnd: HWND) =
  let menu = CreatePopupMenu()
  if menu == nil: return
  defer: discard DestroyMenu(menu)
  discard AppendMenuW(menu, MF_STRING, TrayCmdOpen, newWideCString("Abrir Guia do Exilado"))
  discard AppendMenuW(menu, MF_STRING, TrayCmdToggleHud, newWideCString(
    if gHudVisible: "Ocultar HUD Overlay (Alt+H)" else: "Mostrar HUD Overlay (Alt+H)"))
  discard AppendMenuW(menu, MF_STRING, TrayCmdToggleLock, newWideCString(
    if gState.cfg.hudLocked: "Destravar HUD (Movel)" else: "Travar HUD (Click-through)"))
  discard AppendMenuW(menu, MF_STRING, TrayCmdPoe2Kit, newWideCString("Kit Tático (Alt+E)"))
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

proc processLogEvents()
proc applyHudFocusVisibility(poeFocused: bool)

proc syncFromAppConfigJson(cfgJson: string, reloadWatcher: bool, hasCliLogOverride = false) =
  try:
    let j = parseJson(cfgJson)
    if j.kind != JObject: return
    if j.hasKey("hud") and j["hud"].kind == JObject:
      gHudOnlyWithGame = j["hud"]{"onlyWithGame"}.getBool(false)
      applyHudFocusVisibility(isPoe2Focused())
    if j.hasKey("price") and j["price"].kind == JObject:
      let lg = j["price"]{"league"}.getStr("").strip()
      if lg.len > 0:
        gState.cfg.league = lg
    if j.hasKey("ui") and j["ui"].kind == JObject:
      let gn = j["ui"]{"gameNames"}.getStr("").strip().toLowerAscii()
      if gn == "pt" or gn == "en":
        gState.cfg.lang = gn
    if j.hasKey("whiteboard") and j["whiteboard"].kind == JObject:
      gWhiteboardEnabled = j["whiteboard"]{"enabled"}.getBool(true)
      if not gWhiteboardEnabled and gOverlays[ovWhiteboard].visible:
        hideOverlay(ovWhiteboard)
    if j.hasKey("rewardsScan") and j["rewardsScan"].kind == JObject:
      gRewardsScanEnabled = j["rewardsScan"]{"enabled"}.getBool(false)
    if j.hasKey("hotkeys") and j["hotkeys"].kind == JObject:
      gWhiteboardHotkey = parseHotkeyAccelerator(j["hotkeys"]{"whiteboard"}.getStr(""))
      gRewardsScanHotkey = parseHotkeyAccelerator(j["hotkeys"]{"rewardsScan"}.getStr(""))
    let oldLog = gState.cfg.clientLogPath
    let oldChar = gState.cfg.character
    if j.hasKey("log") and j["log"].kind == JObject:
      let lObj = j["log"]
      if lObj.hasKey("character") and lObj["character"].kind == JString:
        gState.cfg.character = lObj["character"].getStr("").strip()
      if not hasCliLogOverride and lObj.hasKey("file") and lObj["file"].kind == JString:
        let fp = lObj["file"].getStr("").strip()
        if fp.len > 0 and fileExists(fp):
          gState.cfg.clientLogPath = fp
    if reloadWatcher and (gState.cfg.clientLogPath != oldLog or gState.cfg.character != oldChar):
      gWatcher = initWatcher(gState.cfg.clientLogPath, gState.cfg.character)
      processLogEvents()
  except CatchableError:
    discard

proc loadHudOnlyWithGameFromDisk() =
  let ad = getEnv("APPDATA")
  let fp = if ad.len > 0: ad / "guia-do-exilado" / "config.json" else: ""
  if fp.len > 0 and fileExists(fp):
    try:
      syncFromAppConfigJson(readFile(fp), reloadWatcher = false, hasCliLogOverride = gHasCliLogOverride)
    except CatchableError:
      discard

proc applyHudFocusVisibility(poeFocused: bool) =
  if gHudHwnd == nil: return
  if gHudOnlyWithGame and not poeFocused:
    if gHudVisible and not gHudHiddenByFocus:
      gHudHiddenByFocus = true
      discard ShowWindow(gHudHwnd, SW_HIDE)
  elif gHudHiddenByFocus:
    gHudHiddenByFocus = false
    if gHudVisible:
      discard ShowWindow(gHudHwnd, SW_SHOWNOACTIVATE)
      discard SetWindowPos(gHudHwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE or SWP_NOSIZE or SWP_NOACTIVATE or SWP_SHOWWINDOW)

proc loadCraftCategoryIdx(idx: int) =
  if gState.craftCats.len == 0: return
  gState.craftCatIdx = ((idx mod gState.craftCats.len) + gState.craftCats.len) mod gState.craftCats.len
  let slug = gState.craftCats[gState.craftCatIdx].slug
  gState.craftPool = loadCraftPool(dataDir(gState.repoRoot), slug, gState.cfg.lang)
  gState.craftItem = initCraftItem(gState.craftPool, 82)

proc processLogEvents() =
  let nowMs = GetTickCount64()
  let events = gWatcher.poll()
  if events.len > 0:
    for ev in events:
      case ev.kind
      of leArea:
        let prevArea = gState.progress.currentAreaId
        let prevWasCombat = gSessionTelemetry.currentZoneId.len > 0 and not gSessionTelemetry.currentZoneIsTown
        gState.progress.onEnterArea(gState.campData, ev.areaId, ev.areaLevel, nowMs)
        let aName = areaName(gState.campData, ev.areaId)
        let isTown = (ev.areaId in gState.campData.areas and gState.campData.areas[ev.areaId].town)
        if not ev.initial and prevWasCombat and isTown and gSessionTelemetry.autoSnapshotEnabled and isPoe2Focused() and gIconSigsCache.len > 0:
          let rect = getForegroundClientRect()
          if rect.ok and rect.w >= 640 and rect.h >= 480:
            let bgra = captureScreenRectBgra(rect.x, rect.y, rect.w, rect.h)
            if bgra.len > 0:
              let dr = if gState.eco.divineInExalted > 0.0: gState.eco.divineInExalted else: 120.0
              let inv = scanInventoryBgra(bgra, int(rect.w), int(rect.h), gIconSigsCache, gState.eco.priceByName, dr, offX = gScanInvOffX, offY = gScanInvOffY)
              var invTotalEx = 0.0
              for it in inv: invTotalEx += it.exalted
              let snap = gSessionTelemetry.recordMapAutoSnapshot(invTotalEx, nowMs)
              if snap.recorded and snap.deltaEx > 0.0:
                pushEvent("poe2:map-profit", $(%*{"zone": gSessionTelemetry.currentZoneName, "deltaEx": snap.deltaEx, "totalLootEx": gSessionTelemetry.totalLootEx}))
        let divRate = if gState.eco.divineInExalted > 0.0: gState.eco.divineInExalted else: 120.0
        gSessionTelemetry.onArea(ev.areaId, aName, ev.areaLevel, isTown, nowMs, divRate)
        if not ev.initial and gBossAlertsEnabled and ev.areaId != prevArea:
          let alert = bossAlertForArea(ev.areaId, gState.repoRoot)
          if alert{"hasAlert"}.getBool(false):
            gLastBossAlertJson = $alert
            showOverlay(ovBossAlert, closeOthers = false)
            pushEvent("poe2:boss-alert", gLastBossAlertJson)
      of leWhisperIn, leWhisperOut, leAreaJoin, leAreaLeave:
        if not ev.initial and onClientTradeEvent(ev):
          gScreenScanShownMs = GetTickCount64()
          discard GetCursorPos(addr gScreenScanAnchorPt)
          gScreenScanIdleTimeoutMs = 15000'u64
          showOverlay(ovScreenScan, closeOthers = false)
      of leLevel:
        if gState.cfg.character.len == 0 or ev.character.toLowerAscii() == gState.cfg.character.toLowerAscii():
          gState.progress.characterName = ev.character
          gState.progress.className = ev.className
          gState.progress.characterLevel = ev.level
          gSessionTelemetry.onLevel(ev.level)
          if not ev.initial:
            discard syncBuildFilterForState(gState, "level-up")
      of leDeath:
        if not ev.initial:
          inc gState.progress.deaths
          gSessionTelemetry.onDeath()
      of leLogin:
        gState.progress.inLoginScreen = true
      of leNone:
        discard
    if gState.hwnd != nil:
      discard InvalidateRect(gState.hwnd, nil, 0)

  if checkPobIdleShutdown(gPobLuaHost, nowMs):
    pushEvent("pob:status", $(%*{"state": "idle", "running": false, "pobPath": gState.pobStatus.pobDir, "buildPath": "", "lastError": ""}))

  if gObs.running:
    let elapsed = if gState.progress.campaignStartMs > 0 and nowMs >= gState.progress.campaignStartMs:
                    formatDuration(nowMs - gState.progress.campaignStartMs)
                  else: "00:00"
    pollObsServer(gObs, buildStateJson(gState.progress, gState.campData, elapsed))

  let liveRes = pollLiveChannel(gState.liveEntries, activeTradeCookie(gState.cfg.tradeCookie))
  let liveTick = tickLiveTimers(gState.liveEntries, activeTradeCookie(gState.cfg.tradeCookie), int64(epochTime() * 1000.0))
  if liveRes.changed or liveTick.changed:
    pushEvent("live:state", loadLiveStateJson(gState))
    if liveRes.newHits > 0 or liveTick.warnFired:
      let cardJson = buildLiveCardPayloadJson(gState.liveEntries, gLiveDismissed, ding = liveRes.newHits > 0)
      if isPoe2Focused():
        showOverlay(ovLive, closeOthers = false)
      pushEvent("live:card", cardJson)
    if gState.hwnd != nil:
      discard InvalidateRect(gState.hwnd, nil, 0)

var kitKeyHeld = false

proc kbHookProc(code: int32, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  if code >= 0 and (wp == WM_KEYUP or wp == 0x0105'u32):
    let kbUp = cast[ptr KBDLLHOOKSTRUCT](lp)
    let vkUp = int32(kbUp.vkCode)
    if vkUp == ord('E'):
      gScanEHeld = false
      kitKeyHeld = false
    elif vkUp == ord('Q'): gScanQHeld = false
    elif vkUp == VK_C: gCtrlCHeld = false
  elif code >= 0 and (wp == WM_KEYDOWN or wp == WM_SYSKEYDOWN) and not gKeyCapture:
    let kb = cast[ptr KBDLLHOOKSTRUCT](lp)
    if (kb.flags and LLKHF_INJECTED) == 0:
      let ctrl = isKeyDown(VK_CONTROL)
      let alt = isKeyDown(VK_MENU)
      let shift = isKeyDown(VK_SHIFT)
      let vk = int32(kb.vkCode)
      let targetHwnd = if gHudHwnd != nil: gHudHwnd else: gState.hwnd
      let nowTick = GetTickCount64()

      if vk == VK_H and alt and not ctrl and not shift and targetHwnd != nil:
        discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleHud), 0)
        return 1
      if vk == ord('E') and alt and not ctrl and not shift and targetHwnd != nil:
        if kitKeyHeld: return 1
        kitKeyHeld = true
        discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActTogglePoe2Kit), 0)
        return 1

      if isPoe2Focused() and targetHwnd != nil:
        if gWhiteboardEnabled and gWhiteboardHotkey.valid and
           vk == gWhiteboardHotkey.vk and ctrl == gWhiteboardHotkey.ctrl and
           alt == gWhiteboardHotkey.alt and shift == gWhiteboardHotkey.shift:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleWhiteboard), 0)
          return 1
        elif gRewardsScanEnabled and gRewardsScanHotkey.valid and
             vk == gRewardsScanHotkey.vk and ctrl == gRewardsScanHotkey.ctrl and
             alt == gRewardsScanHotkey.alt and shift == gRewardsScanHotkey.shift:
          if nowTick - gLastRewardsScanTickMs > 300'u64:
            gLastRewardsScanTickMs = nowTick
            discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActRewardsScan), 0)
          return 1
        elif gOverlays[ovWhiteboard].visible and not gWhiteboardPlayMode and vk == VK_ESCAPE:
          setWhiteboardPlayMode(true)
          pushEvent("whiteboard:mode", """{"play":true}""")
          return 1
        elif gOverlays[ovRewards].visible and vk == VK_ESCAPE:
          hideOverlay(ovRewards)
          return 1
        elif gOverlays[ovWhiteboard].visible and not gWhiteboardPlayMode and ctrl and not alt and not shift and vk == ord('Z'):
          pushEvent("whiteboard:key", "\"undo\"")
        elif gOverlays[ovWhiteboard].visible and not gWhiteboardPlayMode and ctrl and not alt and not shift and vk == ord('Y'):
          pushEvent("whiteboard:key", "\"redo\"")

        if vk == VK_F3 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleMacros), 0); return 1
        elif vk == VK_F6 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleRegex), 0); return 1
        elif vk == VK_F7 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleEconomy), 0); return 1
        elif vk == VK_F8 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleLive), 0); return 1
        elif vk == VK_L and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleLayout), 0); return 1
        elif vk == VK_B and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleBuild), 0); return 1
        elif vk == VK_C and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleCraft), 0); return 1
        elif vk == VK_T and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleTree), 0); return 1
        elif vk == VK_R and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleRunes), 0); return 1
        elif vk == VK_F and alt and not ctrl and not shift:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleFilter), 0); return 1
        elif vk == VK_F and alt and shift and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActReloadBuildFilter), 0); return 1
        elif vk == VK_I and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleInstill), 0); return 1
        elif vk == VK_S and alt and not ctrl:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleLive), 0); return 1
        elif vk == ord('W') and alt and not ctrl and not shift:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActScanWaystone), 0); return 1
        elif vk == ord('E') and ctrl and shift and not alt:
          if not gScanEHeld and (nowTick - gLastScanETickMs > 300'u64):
            gScanEHeld = true
            gLastScanETickMs = nowTick
            discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActScanScreen), 0)
          return 1
        elif vk == ord('Q') and ctrl and shift and not alt:
          if not gScanQHeld and (nowTick - gLastScanQTickMs > 300'u64):
            gScanQHeld = true
            gLastScanQTickMs = nowTick
            discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActScanQuests), 0)
          return 1
        elif vk == VK_D and ctrl and alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActPriceCheckLocked), 0); return 1
        elif vk == VK_D and ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActPriceCheck), 0); return 1
        elif vk == VK_C and ctrl and shift and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActCompareItem), 0); return 1
        elif vk == VK_C and ctrl and not shift and not alt:
          if not gCtrlCHeld and (nowTick - gLastCtrlCTickMs > 350'u64):
            gCtrlCHeld = true
            gLastCtrlCTickMs = nowTick
            discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActQuickCtrlCPrice), 0)
          # Não consumir o Ctrl+C: deixa o jogo copiar o texto do item normalmente.
        elif vk == VK_CAPITAL and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActToggleItemInfo), 0); return 1
        elif vk == VK_F5 and not ctrl and not alt:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActHideout), 0); return 1
        elif vk == VK_ESCAPE:
          discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(ActCloseOrHud), 0); return 1
        elif gOverlays[ovRegex].visible and vk >= 0x31 and vk <= 0x39 and not ctrl and not alt:
          pushEvent("regex:key", $(%*($chr(vk))))
          return 1
        elif gOverlays[ovTree].visible:
          case vk
          of VK_UP: pushEvent("tree:key", """"up"""")
          of VK_DOWN: pushEvent("tree:key", """"down"""")
          of 0x25: pushEvent("tree:key", """"left"""")
          of 0x27: pushEvent("tree:key", """"right"""")
          else: discard

  CallNextHookEx(gHook, code, wp, lp)

proc startWindowDrag(hwnd: HWND) =
  startWindowDragEx(hwnd, isOverlay = false)

proc finishWindowDrag() =
  finishWindowDragEx()

proc updateActiveDrag() =
  updateWindowDragEx()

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
  of "toggle_poe2_kit":
    if gOverlays[ovPoe2Kit].visible: hideOverlay(ovPoe2Kit)
    if gMainHwnd != nil:
      discard ShowWindow(gMainHwnd, SW_SHOWNORMAL)
      discard SetForegroundWindow(gMainHwnd)
    pushEvent("poe2:open-kit", """{"toggle":true}""")
  of "close_layouts_win":
    closeLayoutWindow()
  of "drag_layouts_win":
    startWindowDragEx(ensureOverlay(ovLayouts), isOverlay = true, kind = ovLayouts)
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
  navigateWebView2(gHudWebView, "http://127.0.0.1:" & $gWebUi.port & "/?t=" & gWebUi.sessionToken & "#" & route[2 .. ^1])

proc dispatchHudAction(act: int) =
  let prevMode = gState.mode
  case act
  of ActToggleHud:
    toggleHudVisibility()
  of ActTogglePoe2Kit:
    if gOverlays[ovPoe2Kit].visible:
      hideOverlay(ovPoe2Kit)
    elif isPoe2Focused():
      showOverlay(ovPoe2Kit, closeOthers = false)
    else:
      executeAction("toggle_poe2_kit", 0)
  of ActScanWaystone:
    let it = grabItemFromGameOrClip()
    let ws = if isTabletText(it.rawText): analyzeTabletText(it.rawText)
             else: analyzeWaystoneText(it.rawText, gWaystoneProfile)
    gLastWaystoneJson = $ws
    if isPoe2Focused():
      showOverlay(ovPoe2Kit, closeOthers = false)
    else:
      if gOverlays[ovPoe2Kit].visible: hideOverlay(ovPoe2Kit)
      if gMainHwnd != nil:
        discard ShowWindow(gMainHwnd, SW_SHOWNORMAL)
        discard SetForegroundWindow(gMainHwnd)
      pushEvent("poe2:open-kit", """{"tab":"ws"}""")
    pushEvent("poe2:waystone", gLastWaystoneJson)
  of ActScanScreen:
    if gOverlays[ovScreenScan].visible:
      gScreenScanPinned = false
      hideOverlay(ovScreenScan)
    else:
      discard grabItemFromGameOrClip()
      discard runScreenScanNow(gState, runOcr = true)
      gScreenScanShownMs = GetTickCount64()
      discard GetCursorPos(addr gScreenScanAnchorPt)
      gScreenScanPinned = false
      gScreenScanIdleTimeoutMs = 9000'u64
      showOverlay(ovScreenScan, closeOthers = false)
  of ActScanQuests:
    discard runQuestScanNow(gState)
    gScreenScanShownMs = GetTickCount64()
    discard GetCursorPos(addr gScreenScanAnchorPt)
    gScreenScanPinned = false
    gScreenScanIdleTimeoutMs = 4500'u64
    showOverlay(ovScreenScan, closeOthers = false)
  of ActQuickCtrlCPrice:
    Sleep(85)
    let raw = getClipboardUtf8()
    let it = parseItemText(raw)
    if it.valid:
      var pt: POINT
      discard GetCursorPos(addr pt)
      startQuickCtrlCPriceAsync(gState, it, pt.x, pt.y)
      gScreenScanShownMs = GetTickCount64()
      gScreenScanAnchorPt = pt
      gScreenScanPinned = false
      gScreenScanIdleTimeoutMs = 7500'u64
      showOverlay(ovScreenScan, closeOthers = false)
  of ActToggleMacros:
    toggleOverlay(ovMacros)
    if gOverlays[ovMacros].visible:
      pushEvent("macros:show", """[{"label":"Hideout","command":"/hideout"}]""")
  of ActToggleRegex:
    toggleOverlay(ovRegex)
    if gOverlays[ovRegex].visible:
      pushEvent("regex:show", """{"items":[],"last":null}""")
  of ActToggleLayout:
    toggleOverlay(ovLayouts)
    if gOverlays[ovLayouts].visible:
      pushEvent("layouts:show", $(%*{"areaId": gState.progress.currentAreaId, "seed": ""}))
  of ActToggleBuild:
    toggleOverlay(ovFollow)
    if gOverlays[ovFollow].visible:
      pushEvent("follow:state", if gLastFollowStateJson.len > 1: gLastFollowStateJson else: "null")
  of ActToggleCraft:
    gState.mode = if gState.mode == pmCraft: pmHud else: pmCraft
    gState.syncWindowMode()
  of ActToggleEconomy:
    toggleOverlay(ovStash)
    if gOverlays[ovStash].visible:
      let g = getForegroundClientRect()
      pushEvent("stash:show", $(%*{"clientW": g.w, "clientH": g.h, "game": {"x": g.x, "y": g.y, "w": g.w, "h": g.h}}))
  of ActToggleTree:
    toggleOverlay(ovTree)
    if gOverlays[ovTree].visible:
      pushEvent("tree:show", $(%*{"areaId": gState.progress.currentAreaId}))
  of ActToggleRunes:
    toggleOverlay(ovRunes)
    if gOverlays[ovRunes].visible:
      pushEvent("runes:show", "null")
  of ActToggleItemInfo:
    let it = grabItemFromGameOrClip()
    showOverlay(ovItem, closeOthers = false)
    pushEvent("item:show", $(%*it.rawText))
  of ActToggleFilter:
    gState.filters = discoverFilters()
    if gMainHwnd != nil:
      discard ShowWindow(gMainHwnd, SW_SHOWNORMAL)
      discard SetForegroundWindow(gMainHwnd)
  of ActToggleInstill:
    if gMainHwnd != nil:
      discard ShowWindow(gMainHwnd, SW_SHOWNORMAL)
      discard SetForegroundWindow(gMainHwnd)
  of ActToggleLive:
    toggleOverlay(ovLive)
    if gOverlays[ovLive].visible:
      pushEvent("live:card", $(%*{"searches": [], "rows": [], "more": 0, "warnings": [], "sound": true, "volume": 0.6}))
  of ActPriceCheck, ActPriceCheckLocked:
    let it = grabItemFromGameOrClip()
    showOverlay(ovPrice)
    pushEvent("price:show", $(%*{"text": it.rawText, "locked": (act == ActPriceCheckLocked), "token": GetTickCount64(), "maxHeight": 640}))
    if it.valid:
      ensurePoe2Kb(gState.repoRoot)
      ensureAdvisorInit(gAdvisor, gState.repoRoot)
      let sv = evaluateSellValue(it.rawText, gState.cfg.league, max(1, gState.progress.characterLevel), gPoe2Kb, gAdvisor, gState.eco, "", false, true)
      pushEvent("price:sell-value", $sv)
  of ActCompareItem:
    let cand = grabItemFromGameOrClip()
    let v = compareItems(gState.equippedItem, cand)
    showOverlay(ovCompare)
    pushEvent("compare:state", $(%*{"raw": cand.rawText, "verdict": v.verdict, "delta": v.scoreDelta, "reasons": v.reasons}))
  of ActHideout:
    if isPoe2Focused():
      discard sendChatLine("/hideout")
      gState.setStatus("Enviado: /hideout")
  of ActCloseOrHud:
    discard hideAllNonPinned()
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
  of ActStashTabPrev:
    if isPoe2Focused():
      sendKeyCombo([], WORD(VK_LEFT))
  of ActStashTabNext:
    if isPoe2Focused():
      sendKeyCombo([], WORD(VK_RIGHT))
  of ActReloadBuildFilter:
    if isPoe2Focused():
      let sent = sendChatLine("/itemfilter GuiaDoExilado_Build")
      gScreenScanShownMs = GetTickCount64()
      discard GetCursorPos(addr gScreenScanAnchorPt)
      gScreenScanIdleTimeoutMs = 4500'u64
      showOverlay(ovScreenScan, closeOthers = false)
      pushEvent("lootfilter:build-toast", $(%*{"message": (if sent: "Filtro da build recarregado (/itemfilter GuiaDoExilado_Build)" else: "Falha ao enviar /itemfilter GuiaDoExilado_Build")}))
  of ActToggleWhiteboard:
    if gWhiteboardEnabled:
      discard handleIpcRequest("POST", "/api/whiteboard/toggle", "{}", gState, nil)
  of ActRewardsScan:
    if gRewardsScanEnabled and isPoe2Focused():
      discard handleIpcRequest("POST", "/api/rewards-scan/trigger", "{}", gState, nil)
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
  if gOvDragHwnd == gHudHwnd:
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
  of WM_GETMINMAXINFO:
    if hwnd == gMainHwnd and gMainHwnd != gHudHwnd:
      let mmi = cast[ptr MINMAXINFO](lp)
      mmi.ptMinTrackSize.x = 1200
      mmi.ptMinTrackSize.y = 680
      return 0
    return DefWindowProcW(hwnd, msg, wp, lp)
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
      pollTradeAuthCookies()
      pollAuthorFilterWindow(appDataDir())
      pollServicesLogin(appDataDir())
      pollAsyncQuickPrice()
      updateActiveDrag()
      syncHudWindowSize()
      syncAllOverlaySizes()
      updateHudHitTest()
      updateOverlayHitTests()
      let nowTick = GetTickCount64()
      if gOverlays[ovScreenScan].visible and gTradeWhispers.len == 0:
        var curPt: POINT
        if GetCursorPos(addr curPt) != 0 and
           shouldAutoDismissOverlay(gScreenScanShownMs, nowTick, gScreenScanAnchorPt.x, gScreenScanAnchorPt.y,
             curPt.x, curPt.y, gScreenScanPinned, isCursorOverOverlayRects(ovScreenScan),
             idleTimeoutMs = gScreenScanIdleTimeoutMs):
          hideOverlay(ovScreenScan)
      let poeF = isPoe2Focused()
      applyHudFocusVisibility(poeF)
      if gOverlays[ovWhiteboard].visible and not poeF and not gWhiteboardAway:
        gWhiteboardAway = true
        if gOverlays[ovWhiteboard].hwnd != nil:
          discard ShowWindow(gOverlays[ovWhiteboard].hwnd, SW_HIDE)
      elif gWhiteboardAway and poeF:
        gWhiteboardAway = false
        if gWhiteboardEnabled:
          setWhiteboardPlayMode(true)
          showOverlay(ovWhiteboard, closeOthers = false)
          pushEvent("whiteboard:mode", """{"play":true}""")
        else:
          hideOverlay(ovWhiteboard)
      if gOverlays[ovRewards].visible and not poeF:
        hideOverlay(ovRewards)
      if gLastBuildFilterHourTickMs == 0'u64:
        gLastBuildFilterHourTickMs = nowTick
      elif nowTick - gLastBuildFilterHourTickMs >= 3_600_000'u64:
        gLastBuildFilterHourTickMs = nowTick
        discard syncBuildFilterForState(gState, "hourly-price-sync")
      if poeF != gLastEnvPoeFocused or (nowTick - gLastEnvPushMs > 5000'u64):
        gLastEnvPoeFocused = poeF
        gLastEnvPushMs = nowTick
        let fg = GetForegroundWindow()
        pushEvent("env:update", $(%*{"focusDetection": true, "poeFocused": poeF, "appFocused": (fg == gMainHwnd), "idleSec": getIdleSeconds()}))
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
    of TrayCmdPoe2Kit:
      if gOverlays[ovPoe2Kit].visible: hideOverlay(ovPoe2Kit)
      if gMainHwnd != nil:
        discard ShowWindow(gMainHwnd, SW_SHOWNORMAL)
        discard SetForegroundWindow(gMainHwnd)
      pushEvent("poe2:open-kit", """{"toggle":true}""")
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
    closeTradeAuth()
    shutdownPobLuaHost(gPobLuaHost)
    destroyAllOverlays()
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

proc initAppState(clientLogOverride, langOverride, buildFileOverride: string, videoOnly = false) =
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
  gHasCliLogOverride = clientLogOverride.len > 0
  let adCfg = getEnv("APPDATA")
  let appCfgFp = if adCfg.len > 0: adCfg / "guia-do-exilado" / "config.json" else: ""
  if appCfgFp.len > 0 and fileExists(appCfgFp):
    try:
      syncFromAppConfigJson(readFile(appCfgFp), reloadWatcher = false, hasCliLogOverride = gHasCliLogOverride)
    except CatchableError:
      discard
  if videoOnly: return
  gWatcher = initWatcher(gState.cfg.clientLogPath, gState.cfg.character)
  processLogEvents()
  gOnBuildFilterUpdatedToast = proc(msg: string) =
    if isPoe2Focused():
      gScreenScanShownMs = GetTickCount64()
      discard GetCursorPos(addr gScreenScanAnchorPt)
      gScreenScanIdleTimeoutMs = 6000'u64
      showOverlay(ovScreenScan, closeOthers = false)
      pushEvent("lootfilter:build-toast", $(%*{"message": msg}))
  if buildFileOverride.len > 0 and fileExists(buildFileOverride):
    gState.treePlan = loadPoe2BuildFile(buildFileOverride, max(1, gState.progress.characterLevel))
  if gState.cfg.clientLogPath.len > 0 or buildFileOverride.len > 0:
    discard syncBuildFilterForState(gState, "startup")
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
  let liveInfo = parseTradeLiveLink("https://pathofexile2.com/br/trade/search/poe2/Standard/abcd1234/live")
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

  discard enablePerMonitorDpiAwareness()
  let hMutex = CreateMutexW(nil, 1, newWideCString(AppMutexName))
  if hMutex == nil or GetLastError() == ERROR_ALREADY_EXISTS:
    if hMutex != nil: discard CloseHandle(hMutex)
    quit(0)
  defer: discard CloseHandle(hMutex)

  initAppState(clientLogOverride, langOverride, buildFileOverride)
  gAuthOnStateChanged = proc(loggedIn: bool, account: string) =
    gTradeAuthLoggedIn = loggedIn
    gTradeAuthAccount = account
    pushEvent("trade:auth", $(%*{"loggedIn": loggedIn, "authenticated": loggedIn, "account": account}))
  loadTradeAuthFromDisk()
  gServicesOnAuthDone = proc(userId: string) =
    let nowMs = int64(epochTime() * 1000.0)
    if not gVouchRemindersLoaded:
      gVouchRemindersState = loadRemindersFromDisk(appDataDir(), nowMs)
      gVouchRemindersLoaded = true
    if userId.len > 0:
      gVouchRemindersState = signInReminders(gVouchRemindersState, userId)
      saveRemindersToDisk(appDataDir(), gVouchRemindersState)
      pushEvent("services:reminders-changed", $remindersForPc(gVouchRemindersState, nowMs))
  defer: closeServicesAuth()
  loadPoe2KitSettings()
  startWarmLeaguesAsync()
  gSessionTelemetry = initTelemetry(GetTickCount64())
  loadHudOnlyWithGameFromDisk()
  defer: gState.freeFonts()

  if enableObs:
    gObs = startObsServer(43120, gState.repoRoot)
    if gObs.running:
      gState.obsPort = gObs.port
      gState.obsKey = gObs.key
      echo "[OBS] Browser Source: http://127.0.0.1:" & $gObs.port & "/?key=" & gObs.key
      echo "[OBS] Mirror:         http://127.0.0.1:" & $gObs.port & "/?mirror=1&key=" & gObs.key
      gObs.onClientConnect = proc() =
        let sw = max(800'i32, GetSystemMetrics(0))
        let sh = max(600'i32, GetSystemMetrics(1))
        gObs.broadcastObsScreen(sw, sh)
        if gMainHwnd != nil:
          var r: RECT
          if GetWindowRect(gMainHwnd, addr r) != 0:
            gObs.broadcastObsLayer("main", r.left, r.top, r.right - r.left, r.bottom - r.top, 1)
        if gHudHwnd != nil and gHudVisible:
          var r: RECT
          if GetWindowRect(gHudHwnd, addr r) != 0:
            gObs.broadcastObsLayer("hud", r.left, r.top, r.right - r.left, r.bottom - r.top, 2)
        pushEvent("obs:app-view", "true")
        pushEvent("obs:app-snapshot", "null")
      gOnObsAppEvent = proc(layerName, payloadJson: string) =
        gObs.broadcastObsAppEvent(layerName, payloadJson)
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
      gOverlayPort = gWebUi.port
      gOverlayToken = gWebUi.sessionToken
      if gObs.running:
        gObs.webOrigin = "http://127.0.0.1:" & $gWebUi.port & "/"
      gOnAppConfigChanged = proc(cfgJson: string) =
        syncFromAppConfigJson(cfgJson, reloadWatcher = true, hasCliLogOverride = gHasCliLogOverride)
      gOverlayOpacity = gState.cfg.opacity
      gOverlayWvDir = getAppDir() / "webview2_data"
      gOvMainHwndRef = gMainHwnd
      gOvHudHwndRef = gHudHwnd
      gOvOnHudDragEnd = proc(x, y: int32) =
        gState.cfg.hudX = x
        gState.cfg.hudY = y
        saveConfig(gState.cfg, gState.repoRoot)
      gOnOpenMainRequested = proc() =
        if gMainHwnd != nil:
          discard ShowWindow(gMainHwnd, SW_SHOWNORMAL)
          discard SetForegroundWindow(gMainHwnd)
      gOnCookieProbe = proc() =
        var target: ptr WebView2Host = addr gWebView
        if gAuthOpen and gAuthWv.ready: target = addr gAuthWv
        if target[].ready:
          discard requestWebView2Cookies(target[], "https://pathofexile2.com", proc(hr: HRESULT, cookies: seq[CookiePair]) =
            gAuthLastHr = hr
            gAuthLastCookieCount = cookies.len
          )
      loadOverlayPositions()
      let webRoute = if hudOnlyMode and distDir.len > 0: "/#/hud" else: "/"
      let webUrl = "http://127.0.0.1:" & $gWebUi.port & "/?t=" & gWebUi.sessionToken &
                   (if webRoute.startsWith("/#"): "#" & webRoute[2 .. ^1] else: "")
      let wvDir = getAppDir() / "webview2_data"
      discard initWebView2(gWebView, gMainHwnd, webUrl, wvDir)
      if useOfficialDesktop and gHudHwnd != nil and gHudHwnd != gMainHwnd:
        let hudUrl = "http://127.0.0.1:" & $gWebUi.port & "/?t=" & gWebUi.sessionToken & "#/hud"
        discard initWebView2(gHudWebView, gHudHwnd, hudUrl, wvDir, transparentBg = false)
      discard SetTimer(gMainHwnd, TimerPollWebUiId, 15, nil)

  gHook = SetWindowsHookExW(WH_KEYBOARD_LL, kbHookProc, hInst, 0)
  defer:
    if gHook != nil: discard UnhookWindowsHookEx(gHook)

  proc mouseHookProc(code: int32, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
    if code >= 0 and wp == WM_MOUSEWHEEL and not gKeyCapture and gState.cfg.ctrlWheelStash:
      if isKeyDown(VK_CONTROL) and not isKeyDown(VK_SHIFT) and not isKeyDown(VK_MENU) and isPoe2Focused():
        let ms = cast[ptr MSLLHOOKSTRUCT](lp)
        let delta = int16((ms.mouseData shr 16) and 0xFFFF'u32)
        let nowTick = GetTickCount64()
        if delta != 0 and (nowTick - gLastWheelTickMs >= 40'u64):
          gLastWheelTickMs = nowTick
          let targetHwnd = if gHudHwnd != nil: gHudHwnd else: gState.hwnd
          if targetHwnd != nil:
            let act = if delta > 0: ActStashTabPrev else: ActStashTabNext
            discard PostMessageW(targetHwnd, WM_APP_ACTION, WPARAM(act), 0)
            return 1
    CallNextHookEx(nil, code, wp, lp)

  gMouseHook = SetWindowsHookExW(WH_MOUSE_LL, mouseHookProc, hInst, 0)
  defer:
    if gMouseHook != nil: discard UnhookWindowsHookEx(gMouseHook)

  discard SetTimer(gMainHwnd, TimerPollLogId, 400, nil)
  defer:
    discard KillTimer(gMainHwnd, TimerPollLogId)
    discard KillTimer(gMainHwnd, TimerPollWebUiId)
    removeTrayIcon(gMainHwnd)
    shutdownAsyncQuickPrice()
    closeTradeAuth()
    shutdownPobLuaHost(gPobLuaHost)
    destroyAllOverlays()
    closeWebView2(gHudWebView)
    closeWebView2(gWebView)
    stopWebUiServer(gWebUi)

  var msg: MSG
  while GetMessageW(addr msg, nil, 0, 0) > 0:
    discard TranslateMessage(addr msg)
    discard DispatchMessageW(addr msg)

when defined(videoKit):
  proc runVideoKit() =
    let lock = CreateMutexW(nil, 1, newWideCString("Local\\GuiaDoExiladoVideoKit"))
    if lock == nil: return
    let duplicate = GetLastError() == ERROR_ALREADY_EXISTS
    defer: discard CloseHandle(lock)
    if duplicate: return
    discard enablePerMonitorDpiAwareness()
    initAppState("", "", "", videoOnly = true)
    defer: gState.freeFonts()
    gSessionTelemetry = initTelemetry(GetTickCount64())
    gWebUi = startWebUiServer(0)
    if not gWebUi.running: quit(1)
    defer: stopWebUiServer(gWebUi)
    gOverlayPort = gWebUi.port
    gOverlayToken = gWebUi.sessionToken
    gOverlayWvDir = getAppDir() / "video_webview2_data"
    loadOverlayPositions()
    gOverlays[ovPoe2Kit].hasSavedPos = false
    showOverlay(ovPoe2Kit, closeOthers = false)
    defer: destroyAllOverlays()
    var msg: MSG
    while gOverlays[ovPoe2Kit].visible:
      while PeekMessageW(addr msg, nil, 0, 0, 1) != 0:
        if msg.message == 0x12: return
        discard TranslateMessage(addr msg)
        discard DispatchMessageW(addr msg)
      pollWebUiServer(gWebUi, gState, handleWebAction)
      updateWindowDragEx()
      sleep(15)

when isMainModule:
  when defined(videoKit): runVideoKit()
  else: main()
