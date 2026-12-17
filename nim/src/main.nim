## Guia do Exilado — Full Native Nim 2.4+ Edition (--mm:orc, Win32/GDI/WinHTTP)
## Original project by Zahduk (https://github.com/zahduk/guia-do-exilado), MIT License.

import std/[os, strutils, times, tables, json, random]
import win32, config, client_log, campaign, item_parser, regex_engine, trade_client
import craft_engine, economy_stash, lootfilter, obs_server, tree_overlay, pob_bridge, overlay_ui

const
  AppVersion* = "0.9.4-nim.2"
  AppMutexName = "Local\\GuiaDoExiladoNimMutex"
  WndClassName = "GuiaDoExiladoNimOverlay"
  TimerPollLogId = 1'u
  WM_APP_ACTION = WM_USER + 10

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
  ActTreePanUp = 20
  ActTreePanDown = 21
  ActTreePanLeft = 22
  ActTreePanRight = 23
  ActQuickRegex1 = 100

var
  gState: OverlayState
  gWatcher: LogWatcher
  gObs: ObsServer
  gHook: HHOOK = nil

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
    gState.lastPrice = checkItemPrice(parsed, gState.cfg.league, gState.cfg.lang)
  else:
    gState.lastPrice = PriceCheckResult(error: "Copie um item com Ctrl+C ou aperte Ctrl+D sobre um item no PoE 2.")
  discard InvalidateRect(gState.hwnd, nil, 0)

proc runCompareItem() =
  let cand = grabItemFromGameOrClip()
  if cand.valid:
    if not gState.equippedItem.valid:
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

proc kbHookProc(code: int32, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  if code >= 0 and (wp == WM_KEYDOWN or wp == WM_SYSKEYDOWN):
    let kb = cast[ptr KBDLLHOOKSTRUCT](lp)
    if (kb.flags and LLKHF_INJECTED) == 0 and isPoe2Focused():
      let ctrl = isKeyDown(VK_CONTROL)
      let alt = isKeyDown(VK_MENU)
      let shift = isKeyDown(VK_SHIFT)
      let vk = int32(kb.vkCode)

      if vk == VK_F6 and not ctrl and not alt:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActToggleRegex), 0)
        return 1
      elif vk == VK_F7 and not ctrl and not alt:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActToggleEconomy), 0)
        return 1
      elif vk == VK_L and alt and not ctrl:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActToggleLayout), 0)
        return 1
      elif vk == VK_B and alt and not ctrl:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActToggleBuild), 0)
        return 1
      elif vk == VK_C and alt and not ctrl:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActToggleCraft), 0)
        return 1
      elif vk == 0x54 and alt and not ctrl: # Alt+T
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActToggleTree), 0)
        return 1
      elif vk == VK_F and alt and not ctrl:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActToggleFilter), 0)
        return 1
      elif vk == VK_D and ctrl and not alt:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActPriceCheck), 0)
        return 1
      elif vk == VK_C and ctrl and shift and not alt:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActCompareItem), 0)
        return 1
      elif vk == VK_F5 and not ctrl and not alt:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActHideout), 0)
        return 1
      elif vk == VK_ESCAPE and gState.mode != pmHud:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActCloseOrHud), 0)
        return 1
      elif gState.mode == pmRegex and vk >= 0x31 and vk <= 0x39 and not ctrl and not alt:
        discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActQuickRegex1 + (vk - 0x31)), 0)
        return 1
      elif gState.mode == pmTree:
        case vk
        of VK_UP: discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActTreePanUp), 0)
        of VK_DOWN: discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActTreePanDown), 0)
        of 0x25: discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActTreePanLeft), 0)
        of 0x27: discard PostMessageW(gState.hwnd, WM_APP_ACTION, WPARAM(ActTreePanRight), 0)
        else: discard

  CallNextHookEx(gHook, code, wp, lp)

proc handleClick(x, y: int32) =
  for cz in gState.clickZones:
    if x >= cz.rect.left and x <= cz.rect.right and y >= cz.rect.top and y <= cz.rect.bottom:
      case cz.action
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
      of "toggle_lock":
        gState.cfg.hudLocked = not gState.cfg.hudLocked
        saveConfig(gState.cfg, gState.repoRoot)
        gState.syncWindowMode()
      of "regex":
        applyRegexPreset(cz.payloadIdx)
      of "select_build":
        gState.selectedBuildIdx = cz.payloadIdx
        if cz.payloadIdx >= 0 and cz.payloadIdx < gState.campData.builds.len:
          gState.cfg.selectedBuildId = gState.campData.builds[cz.payloadIdx].id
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
        discard gState.craftItem.toggleFractureMod(cz.payloadIdx)
        discard InvalidateRect(gState.hwnd, nil, 0)
      of "craft_import":
        let parsed = parseItemText(getClipboardUtf8())
        if parsed.valid:
          gState.craftItem = importFromParsedItem(parsed, gState.craftPool)
        else:
          gState.setStatus("Copie um item primeiro com Ctrl+C.")
        discard InvalidateRect(gState.hwnd, nil, 0)
      of "eco_refresh":
        gState.eco.loaded = false
        gState.eco.fetchNinjaCurrency(gState.cfg.league)
        discard InvalidateRect(gState.hwnd, nil, 0)
      of "tree_zin": gState.treePlan.cam.zoom = min(3.0, gState.treePlan.cam.zoom * 1.2); discard InvalidateRect(gState.hwnd, nil, 0)
      of "tree_zout": gState.treePlan.cam.zoom = max(0.4, gState.treePlan.cam.zoom / 1.2); discard InvalidateRect(gState.hwnd, nil, 0)
      of "tree_reset": gState.treePlan.cam = TreeCamera(panX: 0, panY: 0, zoom: 1.0); discard InvalidateRect(gState.hwnd, nil, 0)
      of "filter_refresh": gState.filters = discoverFilters(); discard InvalidateRect(gState.hwnd, nil, 0)
      of "filter_sel": gState.selectedFilterIdx = cz.payloadIdx; discard InvalidateRect(gState.hwnd, nil, 0)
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
      else:
        discard
      return

proc wndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  case msg
  of WM_ERASEBKGND:
    return 1
  of WM_PAINT:
    var ps: PAINTSTRUCT
    let hdc = BeginPaint(hwnd, addr ps)
    if hdc != nil:
      paintOverlay(gState, hdc)
      discard EndPaint(hwnd, addr ps)
    return 0
  of WM_TIMER:
    if wp == TimerPollLogId:
      processLogEvents()
    return 0
  of WM_LBUTTONDOWN:
    let x = int32(int16(lp and 0xFFFF))
    let y = int32(int16((lp shr 16) and 0xFFFF))
    handleClick(x, y)
    return 0
  of WM_APP_ACTION:
    let act = int(wp)
    case act
    of ActToggleRegex:
      gState.mode = if gState.mode == pmRegex: pmHud else: pmRegex
      gState.syncWindowMode()
    of ActToggleLayout:
      gState.mode = if gState.mode == pmLayout: pmHud else: pmLayout
      gState.syncWindowMode()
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
    of ActPriceCheck: runPriceCheck()
    of ActCompareItem: runCompareItem()
    of ActHideout:
      if isPoe2Focused():
        discard sendChatLine("/hideout")
        gState.setStatus("Enviado: /hideout")
    of ActCloseOrHud:
      gState.mode = pmHud
      gState.syncWindowMode()
    of ActToggleLock:
      gState.cfg.hudLocked = not gState.cfg.hudLocked
      gState.syncWindowMode()
    of ActTreePanUp: gState.treePlan.cam.panY += 25.0; discard InvalidateRect(gState.hwnd, nil, 0)
    of ActTreePanDown: gState.treePlan.cam.panY -= 25.0; discard InvalidateRect(gState.hwnd, nil, 0)
    of ActTreePanLeft: gState.treePlan.cam.panX += 25.0; discard InvalidateRect(gState.hwnd, nil, 0)
    of ActTreePanRight: gState.treePlan.cam.panX -= 25.0; discard InvalidateRect(gState.hwnd, nil, 0)
    of ActQuickRegex1 .. (ActQuickRegex1 + 8): applyRegexPreset(act - ActQuickRegex1)
    else: discard
    return 0
  of WM_DESTROY:
    PostQuitMessage(0)
    return 0
  else:
    return DefWindowProcW(hwnd, msg, wp, lp)

proc initAppState(clientLogOverride, langOverride: string) =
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

  gState = OverlayState(
    cfg: cfg,
    repoRoot: repoRoot,
    campData: loadCampaignData(dDir, bDir, cfg.lang),
    presets: loadRegexPresets(dDir),
    craftCats: cats,
    craftCatIdx: defCatIdx,
    craftRng: initRand(20261216),
    filters: discoverFilters(),
    treePlan: defaultTreePlan(),
    pobStatus: findPob2Installation(),
    mode: pmHud,
    visible: true,
    width: 440,
    height: 250,
  )
  if cats.len > 0:
    gState.craftPool = loadCraftPool(dDir, cats[defCatIdx].slug, cfg.lang)
    gState.craftItem = initCraftItem(gState.craftPool, 82)

  for i, b in gState.campData.builds:
    if b.id == cfg.selectedBuildId:
      gState.selectedBuildIdx = i
      break

  gState.initFonts()
  gWatcher = initWatcher(cfg.clientLogPath, cfg.character)
  processLogEvents()

proc runSmokeTest() =
  let t0 = epochTime()
  initAppState("", "")
  defer: gState.freeFonts()

  let loadMs = (epochTime() - t0) * 1000.0
  let renderMs = gState.renderOffscreenBenchmark()
  let memMb = getWorkingSetMB()

  # Verify craft engine roll cycle
  discard gState.craftItem.applyTransmute(gState.craftPool, gState.craftRng)
  discard gState.craftItem.applyRegal(gState.craftPool, gState.craftRng)
  discard gState.craftItem.applyExalt(gState.craftPool, gState.craftRng)
  let craftMods = gState.craftItem.mods.len

  # Verify item parser + trade query + comparator
  let item1 = parseItemText("Item Class: Boots\nRarity: Rare\nWind Step\nWrapped Sandals\n--------\nItem Level: 18\n--------\n15% increased Movement Speed")
  let item2 = parseItemText("Item Class: Boots\nRarity: Rare\nGale Stride\nWrapped Sandals\n--------\nItem Level: 40\n--------\n25% increased Movement Speed\n+40 to maximum Life")
  let cmpRes = compareItems(item1, item2)
  let q = buildTradeQuery(item2)

  # Verify OBS server on ephemeral port 0
  var testObs = startObsServer(0)
  let obsOk = testObs.running and testObs.port > 0
  testObs.stopObsServer()

  var outText = "GUIA_NIM_SMOKE_TEST=OK\n"
  outText &= "version=" & AppVersion & "\n"
  outText &= "repo_root=" & gState.repoRoot & "\n"
  outText &= "client_log=" & gState.cfg.clientLogPath & "\n"
  outText &= "steps_loaded=" & $gState.campData.steps.len & "\n"
  outText &= "areas_loaded=" & $gState.campData.areas.len & "\n"
  outText &= "bonuses_loaded=" & $gState.campData.bonuses.len & "\n"
  outText &= "layouts_loaded=" & $gState.campData.layouts.len & "\n"
  outText &= "builds_loaded=" & $gState.campData.builds.len & "\n"
  outText &= "craft_categories=" & $gState.craftCats.len & " pool_mods=" & $gState.craftPool.mods.len & " rolled=" & $craftMods & "\n"
  outText &= "tree_nodes=" & $gState.treePlan.nodes.len & "\n"
  outText &= "filters_found=" & $gState.filters.len & "\n"
  outText &= "pob2_installed=" & $gState.pobStatus.installed & "\n"
  outText &= "obs_server_ok=" & $obsOk & "\n"
  outText &= "compare_verdict=" & cmpRes.verdict & "\n"
  outText &= "trade_query_ok=" & $(q.hasKey("query")) & "\n"
  outText &= "startup_load_ms=" & formatFloat(loadMs, ffDecimal, 2) & "\n"
  outText &= "gdi_frame_ms=" & formatFloat(renderMs, ffDecimal, 2) & "\n"
  outText &= "working_set_mb=" & formatFloat(memMb, ffDecimal, 2) & "\n"
  writeFile(getAppDir() / "smoke_report.txt", outText)
  echo outText

proc main() =
  var smokeTest = false
  var demoMode = false
  var enableObs = true
  var clientLogOverride = ""
  var langOverride = ""

  let args = commandLineParams()
  var i = 0
  while i < args.len:
    case args[i]
    of "--version": echo AppVersion; quit(0)
    of "--smoke-test": smokeTest = true
    of "--demo": demoMode = true
    of "--no-obs": enableObs = false
    of "--client-log":
      if i + 1 < args.len: inc i; clientLogOverride = args[i]
    of "--lang":
      if i + 1 < args.len: inc i; langOverride = args[i]
    else: discard
    inc i

  if smokeTest:
    runSmokeTest()
    quit(0)

  let hMutex = CreateMutexW(nil, 1, newWideCString(AppMutexName))
  if hMutex == nil or GetLastError() == ERROR_ALREADY_EXISTS:
    if hMutex != nil: discard CloseHandle(hMutex)
    quit(0)
  defer: discard CloseHandle(hMutex)

  initAppState(clientLogOverride, langOverride)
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

  let hInst = GetModuleHandleW(nil)
  var wc: WNDCLASSEXW
  wc.cbSize = UINT(sizeof(WNDCLASSEXW))
  wc.lpfnWndProc = wndProc
  wc.hInstance = hInst
  wc.lpszClassName = newWideCString(WndClassName)
  wc.hCursor = LoadCursorW(nil, cast[pointer](32512))
  if RegisterClassExW(addr wc) == 0:
    quit(1)

  let exStyle = WS_EX_TOPMOST or WS_EX_LAYERED or WS_EX_TOOLWINDOW or WS_EX_NOACTIVATE or
                (if gState.cfg.hudLocked: WS_EX_TRANSPARENT else: 0'u32)
  gState.hwnd = CreateWindowExW(
    exStyle,
    wc.lpszClassName,
    newWideCString("Guia do Exilado (Nim)"),
    WS_POPUP or WS_VISIBLE,
    gState.cfg.hudX, gState.cfg.hudY, gState.width, gState.height,
    nil, nil, hInst, nil
  )
  if gState.hwnd == nil:
    quit(1)
  defer: discard DestroyWindow(gState.hwnd)

  discard SetLayeredWindowAttributes(gState.hwnd, 0, gState.cfg.opacity, LWA_ALPHA)
  discard ShowWindow(gState.hwnd, SW_SHOWNOACTIVATE)
  discard UpdateWindow(gState.hwnd)

  gHook = SetWindowsHookExW(WH_KEYBOARD_LL, kbHookProc, hInst, 0)
  defer:
    if gHook != nil: discard UnhookWindowsHookEx(gHook)

  discard SetTimer(gState.hwnd, TimerPollLogId, 400, nil)
  defer: discard KillTimer(gState.hwnd, TimerPollLogId)

  var msg: MSG
  while GetMessageW(addr msg, nil, 0, 0) > 0:
    discard TranslateMessage(addr msg)
    discard DispatchMessageW(addr msg)

when isMainModule:
  main()
