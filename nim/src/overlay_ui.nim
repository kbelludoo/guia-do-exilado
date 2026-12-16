## Native Win32/GDI double-buffered overlay UI (zero Chromium/WebView).

import std/[strutils, unicode, tables]
import win32, config, campaign, item_parser, regex_engine, trade_client

type
  PanelMode* = enum
    pmHud
    pmRegex
    pmLayout
    pmPrice
    pmBuild

  ClickZone* = object
    rect*: RECT
    action*: string
    payloadIdx*: int

  OverlayState* = object
    hwnd*: HWND
    cfg*: AppConfig
    repoRoot*: string
    campData*: CampaignData
    progress*: CampaignProgress
    presets*: seq[RegexPreset]
    mode*: PanelMode
    visible*: bool
    lastItem*: ParsedItem
    lastPrice*: PriceCheckResult
    statusMsg*: string
    statusUntilMs*: uint64
    selectedBuildIdx*: int
    clickZones*: seq[ClickZone]
    fontTitle*: HFONT
    fontBody*: HFONT
    fontSmall*: HFONT
    fontMono*: HFONT
    width*: int32
    height*: int32

const
  BgDark = rgb(14'u8, 16'u8, 22'u8)
  BgCard = rgb(24'u8, 28'u8, 38'u8)
  BgHover = rgb(36'u8, 42'u8, 56'u8)
  BorderGold = rgb(196'u8, 160'u8, 92'u8)
  BorderDim = rgb(58'u8, 64'u8, 82'u8)
  TextMain = rgb(238'u8, 234'u8, 224'u8)
  TextGold = rgb(228'u8, 192'u8, 118'u8)
  TextMuted = rgb(154'u8, 160'u8, 176'u8)
  AccentGreen = rgb(104'u8, 206'u8, 142'u8)
  AccentCyan = rgb(108'u8, 196'u8, 228'u8)
  AccentRed = rgb(228'u8, 110'u8, 120'u8)

proc truncateRunes(s: string, maxRunes: int): string =
  let rs = toRunes(s)
  if rs.len <= maxRunes: return s
  $rs[0 ..< max(1, maxRunes - 1)] & "…"

proc initFonts*(st: var OverlayState) =
  st.fontTitle = CreateFontW(-17, 0, 0, 0, FW_BOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Segoe UI"))
  st.fontBody = CreateFontW(-14, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Segoe UI"))
  st.fontSmall = CreateFontW(-12, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Segoe UI"))
  st.fontMono = CreateFontW(-13, 0, 0, 0, FW_SEMIBOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Consolas"))

proc freeFonts*(st: var OverlayState) =
  if st.fontTitle != nil: discard DeleteObject(st.fontTitle)
  if st.fontBody != nil: discard DeleteObject(st.fontBody)
  if st.fontSmall != nil: discard DeleteObject(st.fontSmall)
  if st.fontMono != nil: discard DeleteObject(st.fontMono)
  st.fontTitle = nil
  st.fontBody = nil
  st.fontSmall = nil
  st.fontMono = nil

proc setStatus*(st: var OverlayState, msg: string, durationMs = 3500'u64) =
  st.statusMsg = msg
  st.statusUntilMs = GetTickCount64() + durationMs

proc desiredSize*(mode: PanelMode): tuple[w, h: int32] =
  case mode
  of pmHud: (420'i32, 235'i32)
  of pmRegex: (460'i32, 470'i32)
  of pmLayout: (450'i32, 380'i32)
  of pmPrice: (460'i32, 390'i32)
  of pmBuild: (480'i32, 420'i32)

proc syncWindowMode*(st: var OverlayState) =
  let sz = desiredSize(st.mode)
  st.width = sz.w
  st.height = sz.h
  if st.hwnd == nil: return
  let clickThrough = (st.mode == pmHud and st.cfg.hudLocked)
  setClickThrough(st.hwnd, clickThrough)
  discard SetWindowPos(st.hwnd, HWND_TOPMOST, st.cfg.hudX, st.cfg.hudY, st.width, st.height, SWP_NOACTIVATE)
  discard InvalidateRect(st.hwnd, nil, 0)

proc addTabButton(st: var OverlayState, hdc: HDC, x, y, w, h: int32, label, action: string, active: bool) =
  let r = RECT(left: x, top: y, right: x + w, bottom: y + h)
  drawFramedBox(hdc, r, if active: BgHover else: BgCard, if active: BorderGold else: BorderDim, 5)
  drawText(hdc, label, RECT(left: x + 6, top: y + 4, right: x + w - 4, bottom: y + h - 2),
           if active: TextGold else: TextMuted, st.fontSmall)
  st.clickZones.add(ClickZone(rect: r, action: action, payloadIdx: 0))

proc renderHudContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  let prog = st.progress
  let actNum = if prog.currentAreaId.len > 0: areaAct(st.campData, prog.currentAreaId) else: 1
  let aName = if prog.currentAreaId.len > 0: areaName(st.campData, prog.currentAreaId) else: "Aguardando Client.txt..."

  # Zone & Timer header
  let nowMs = GetTickCount64()
  let elapsed = if prog.campaignStartMs > 0 and nowMs >= prog.campaignStartMs:
                  formatDuration(nowMs - prog.campaignStartMs)
                else: "00:00"
  let headerLine = "Ato " & $max(1, actNum) & " · " & aName &
                   (if prog.currentAreaLevel > 0: " (Nv " & $prog.currentAreaLevel & ")" else: "")
  drawText(hdc, truncateRunes(headerLine, 40), RECT(left: 14, top: y, right: w - 110, bottom: y + 22), AccentCyan, st.fontBody)
  drawText(hdc, elapsed, RECT(left: w - 106, top: y, right: w - 14, bottom: y + 22),
           TextGold, st.fontMono, DT_RIGHT or DT_NOPREFIX)
  y += 24

  # Character info line
  let charInfo = (if prog.characterName.len > 0: prog.characterName else: "Exilado") &
                 (if prog.characterLevel > 0: " · Nv " & $prog.characterLevel else: "") &
                 " · Mortes: " & $prog.deaths
  drawText(hdc, charInfo, RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextMuted, st.fontSmall)
  y += 22

  # Current step card
  if st.campData.steps.len > 0:
    let idx = clamp(prog.currentStepIdx, 0, st.campData.steps.high)
    let step = st.campData.steps[idx]
    let cardRect = RECT(left: 12, top: y, right: w - 12, bottom: y + 96)
    drawFramedBox(hdc, cardRect, BgCard, BorderDim, 6)
    drawText(hdc, "[" & $(idx + 1) & "/" & $st.campData.steps.len & "] " & step.title,
             RECT(left: 20, top: y + 6, right: w - 20, bottom: y + 44), TextMain, st.fontBody)
    var noteStr = if step.notes.len > 0: step.notes.join(" ") else: ""
    if step.rewards.len > 0:
      var rws: seq[string]
      for rw in step.rewards:
        if rw.items.len > 0: rws.add(rw.items)
      if rws.len > 0:
        noteStr = (if noteStr.len > 0: noteStr & "\n" else: "") & "Recompensa: " & rws.join(", ")
    if noteStr.len > 0:
      drawText(hdc, truncateRunes(noteStr, 130), RECT(left: 20, top: y + 44, right: w - 20, bottom: y + 92),
               TextMuted, st.fontSmall)
    y += 102

    # Next step preview
    if idx + 1 <= st.campData.steps.high:
      let nxt = st.campData.steps[idx + 1]
      drawText(hdc, "Próximo: " & truncateRunes(nxt.title, 48),
               RECT(left: 14, top: y, right: w - 14, bottom: y + 18), AccentGreen, st.fontSmall)
      y += 20

  # Area permanent bonuses alert
  let bList = bonusesForArea(st.campData, prog.currentAreaId)
  if bList.len > 0:
    drawText(hdc, "Bônus permanente aqui: " & bList[0].title,
             RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextGold, st.fontSmall)

proc renderRegexContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Clique ou aperte 1-9 para colar no PoE2 (Ctrl+F + Ctrl+V):",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 20), TextMuted, st.fontSmall)
  y += 24
  let maxItems = min(9, st.presets.len)
  for i in 0 ..< maxItems:
    let p = st.presets[i]
    let r = RECT(left: 12, top: y, right: w - 12, bottom: y + 42)
    drawFramedBox(hdc, r, BgCard, BorderDim, 6)
    drawText(hdc, $(i + 1) & ". " & p.name, RECT(left: 20, top: y + 4, right: w - 20, bottom: y + 22), TextGold, st.fontBody)
    drawText(hdc, truncateRunes(p.desc, 64), RECT(left: 20, top: y + 22, right: w - 20, bottom: y + 40), TextMuted, st.fontSmall)
    st.clickZones.add(ClickZone(rect: r, action: "regex", payloadIdx: i))
    y += 45

proc renderLayoutContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  let areaId = st.progress.currentAreaId
  let aName = if areaId.len > 0: areaName(st.campData, areaId) else: "Sem área ativa"
  drawText(hdc, "Área atual: " & aName & " (" & areaId & ")",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 22), AccentCyan, st.fontBody)
  y += 26

  if areaId in st.campData.layouts:
    let lay = st.campData.layouts[areaId]
    drawText(hdc, "Variantes conhecidas: " & lay.variants.join(", "),
             RECT(left: 14, top: y, right: w - 14, bottom: y + 36), TextMain, st.fontSmall)
    y += 38
    if lay.labels.len > 0:
      drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: y + 95), BgCard, BorderDim, 6)
      var tips: seq[string]
      for lb in lay.labels:
        tips.add("• " & lb.text)
      drawText(hdc, truncateRunes(tips.join("\n"), 220),
               RECT(left: 20, top: y + 6, right: w - 20, bottom: y + 90), TextGold, st.fontSmall)
      y += 102
  else:
    drawText(hdc, "Nenhum layout especial catalogado para esta área.",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 22), TextMuted, st.fontSmall)
    y += 28

  let actNum = max(1, areaAct(st.campData, areaId))
  drawText(hdc, "Bônus permanentes do Ato " & $actNum & ":",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 20), TextGold, st.fontBody)
  y += 22
  for b in bonusesForAct(st.campData, actNum):
    if y + 30 > st.height - 24: break
    drawText(hdc, "• [" & b.where & "] " & b.title,
             RECT(left: 16, top: y, right: w - 14, bottom: y + 18), AccentGreen, st.fontSmall)
    y += 18

proc renderPriceContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  let it = st.lastItem
  if not it.valid:
    drawText(hdc, "Passe o mouse sobre um item no PoE 2 e aperte Ctrl+D.",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 28), TextMuted, st.fontBody)
    return

  let title = if it.name.len > 0: it.name else: it.baseType
  drawText(hdc, title & " [" & $it.rarity & "]",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 24), TextGold, st.fontTitle)
  y += 26
  var meta = it.baseType & " · iLvl " & $it.itemLevel
  if it.waystoneTier > 0: meta &= " · Tier " & $it.waystoneTier
  if it.totalDps > 0.0: meta &= " · DPS " & formatFloat(it.totalDps, ffDecimal, 1)
  drawText(hdc, meta, RECT(left: 14, top: y, right: w - 14, bottom: y + 20), AccentCyan, st.fontSmall)
  y += 24

  let boxR = RECT(left: 12, top: y, right: w - 12, bottom: y + 120)
  drawFramedBox(hdc, boxR, BgCard, BorderDim, 6)
  var modsText = if it.explicits.len > 0: it.explicits.join("\n")
                 elif it.implicits.len > 0: it.implicits.join("\n")
                 else: "(Sem mods explícitos)"
  drawText(hdc, truncateRunes(modsText, 240), RECT(left: 20, top: y + 6, right: w - 20, bottom: y + 114),
           TextMain, st.fontSmall)
  y += 128

  let pr = st.lastPrice
  if pr.ok:
    drawText(hdc, pr.summary & " (" & pr.source & ")",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 22), AccentGreen, st.fontBody)
    y += 24
    for i in 0 ..< min(5, pr.listings.len):
      let ls = pr.listings[i]
      drawText(hdc, "  " & formatFloat(ls.amount, ffDecimal, 1) & " " & ls.currency & " — @" & ls.account,
               RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextMain, st.fontSmall)
      y += 18
  elif pr.error.len > 0:
    drawText(hdc, "Trade: " & truncateRunes(pr.error, 80),
             RECT(left: 14, top: y, right: w - 14, bottom: y + 36), AccentRed, st.fontSmall)

proc renderBuildContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  if st.campData.builds.len == 0:
    drawText(hdc, "Nenhuma build encontrada em content/builds/.",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 22), TextMuted, st.fontBody)
    return

  let idx = clamp(st.selectedBuildIdx, 0, st.campData.builds.high)
  let b = st.campData.builds[idx]
  drawText(hdc, b.name, RECT(left: 14, top: y, right: w - 14, bottom: y + 24), TextGold, st.fontTitle)
  y += 26
  drawText(hdc, b.className & " (" & b.ascendancy & ") · " & b.skill & " · por " & b.creator,
           RECT(left: 14, top: y, right: w - 14, bottom: y + 20), AccentCyan, st.fontSmall)
  y += 24

  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: y + 115), BgCard, BorderDim, 6)
  drawText(hdc, truncateRunes(b.summary, 280),
           RECT(left: 20, top: y + 8, right: w - 20, bottom: y + 110), TextMain, st.fontSmall)
  y += 122

  drawText(hdc, "Builds disponíveis (clique para alternar):",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextMuted, st.fontSmall)
  y += 20
  let maxShow = min(6, st.campData.builds.len)
  for i in 0 ..< maxShow:
    let item = st.campData.builds[i]
    let r = RECT(left: 12, top: y, right: w - 12, bottom: y + 24)
    drawFramedBox(hdc, r, if i == idx: BgHover else: BgCard, if i == idx: BorderGold else: BorderDim, 4)
    drawText(hdc, item.name & " — " & item.ascendancy,
             RECT(left: 18, top: y + 4, right: w - 18, bottom: y + 22),
             if i == idx: TextGold else: TextMain, st.fontSmall)
    st.clickZones.add(ClickZone(rect: r, action: "select_build", payloadIdx: i))
    y += 26

proc paintOverlay*(st: var OverlayState, targetHdc: HDC) =
  let w = st.width
  let h = st.height
  let memDc = CreateCompatibleDC(targetHdc)
  let bmp = CreateCompatibleBitmap(targetHdc, w, h)
  let oldBmp = SelectObject(memDc, bmp)
  defer:
    discard SelectObject(memDc, oldBmp)
    discard DeleteObject(bmp)
    discard DeleteDC(memDc)

  st.clickZones.setLen(0)
  let fullRect = RECT(left: 0, top: 0, right: w, bottom: h)
  fillSolidRect(memDc, fullRect, BgDark)
  drawFramedBox(memDc, fullRect, BgDark, BorderGold, 8)

  # Top bar
  drawText(memDc, "GUIA DO EXILADO · NIM", RECT(left: 12, top: 8, right: 205, bottom: 28), TextGold, st.fontTitle)

  var bx: int32 = w - 252
  st.addTabButton(memDc, bx, 6, 44, 22, "HUD", "tab_hud", st.mode == pmHud); bx += 48
  st.addTabButton(memDc, bx, 6, 50, 22, "Regex", "tab_regex", st.mode == pmRegex); bx += 54
  st.addTabButton(memDc, bx, 6, 52, 22, "Layout", "tab_layout", st.mode == pmLayout); bx += 56
  st.addTabButton(memDc, bx, 6, 46, 22, "Build", "tab_build", st.mode == pmBuild); bx += 50
  st.addTabButton(memDc, bx, 6, 36, 22, if st.cfg.hudLocked: "Lck" else: "Mov", "toggle_lock", not st.cfg.hudLocked)

  let topY = 36'i32
  case st.mode
  of pmHud: renderHudContent(st, memDc, topY)
  of pmRegex: renderRegexContent(st, memDc, topY)
  of pmLayout: renderLayoutContent(st, memDc, topY)
  of pmPrice: renderPriceContent(st, memDc, topY)
  of pmBuild: renderBuildContent(st, memDc, topY)

  # Bottom bar / status
  let footR = RECT(left: 12, top: h - 22, right: w - 12, bottom: h - 4)
  if st.statusMsg.len > 0 and GetTickCount64() < st.statusUntilMs:
    drawText(memDc, st.statusMsg, footR, AccentGreen, st.fontSmall)
  else:
    drawText(memDc, "F6 Regex · Ctrl+D Preço · Alt+L Layout · Alt+B Build · F5 Hideout",
             footR, TextMuted, st.fontSmall)

  discard BitBlt(targetHdc, 0, 0, w, h, memDc, 0, 0, SRCCOPY)

proc renderOffscreenBenchmark*(st: var OverlayState): float64 =
  ## Measures a full GDI double-buffered paint cycle in milliseconds without showing a window.
  let screenDc = BeginPaint(nil, cast[ptr PAINTSTRUCT](nil))
  discard screenDc
  let dc = CreateCompatibleDC(nil)
  if dc == nil: return -1.0
  let bmp = CreateCompatibleBitmap(dc, st.width, st.height)
  let old = SelectObject(dc, bmp)
  defer:
    discard SelectObject(dc, old)
    discard DeleteObject(bmp)
    discard DeleteDC(dc)

  let t0 = GetTickCount64()
  for _ in 0 ..< 10:
    paintOverlay(st, dc)
  let dt = float64(GetTickCount64() - t0) / 10.0
  dt
