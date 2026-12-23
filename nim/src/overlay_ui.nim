## Native Win32/GDI double-buffered overlay UI covering all Guia do Exilado features
## including SVG layout rendering, PoB tree import, Trade Upgrader, Stash 12x12/24x24, Instill, and Live Search.

import std/[strutils, unicode, tables, random]
import win32, config, campaign, item_parser, regex_engine, trade_client
import craft_engine, economy_stash, lootfilter, tree_overlay, pob_bridge
import svg_renderer, instill, live_search

type
  PanelMode* = enum
    pmHud
    pmRegex
    pmLayout
    pmPrice
    pmBuild
    pmCraft
    pmEconomy
    pmTree
    pmCompare
    pmFilter
    pmInstill
    pmLive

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
    desktopMode*: bool
    lastItem*: ParsedItem
    equippedItem*: ParsedItem
    lastPrice*: PriceCheckResult
    compareVerdict*: ItemCompareVerdict
    upgradeRes*: UpgradeSearchResult
    craftCats*: seq[CraftCategory]
    craftCatIdx*: int
    craftPool*: CraftPool
    craftItem*: CraftItemState
    craftRng*: Rand
    eco*: EconomyState
    ecoShowStash*: bool
    ecoStashGridOnly*: bool
    filters*: seq[LootFilterInfo]
    selectedFilterIdx*: int
    treePlan*: TreePlan
    pobStatus*: PobStatus
    instillCat*: InstillCatalog
    instillFilter*: string
    liveEntries*: seq[LiveSearchEntry]
    layoutSvg*: SvgDoc
    layoutSvgArea*: string
    layoutVarIdx*: int
    obsPort*: int
    obsKey*: string ## OBS per-session key (shown to the user, never logged remotely)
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
  RarityUnique = rgb(175'u8, 96'u8, 37'u8)
  RarityRare = rgb(255'u8, 255'u8, 119'u8)
  RarityMagic = rgb(136'u8, 136'u8, 255'u8)
  RarityGem = rgb(27'u8, 162'u8, 155'u8)

proc rarityColor(r: ItemRarity): COLORREF =
  case r
  of irUnique: RarityUnique
  of irRare: RarityRare
  of irMagic: RarityMagic
  of irGem: RarityGem
  of irCurrency: TextGold
  else: TextMain

proc truncateRunes(s: string, maxRunes: int): string =
  let rs = toRunes(s)
  if rs.len <= maxRunes: return s
  $rs[0 ..< max(1, maxRunes - 1)] & "…"

proc initFonts*(st: var OverlayState) =
  st.fontTitle = CreateFontW(-16, 0, 0, 0, FW_BOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Segoe UI"))
  st.fontBody = CreateFontW(-14, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Segoe UI"))
  st.fontSmall = CreateFontW(-12, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Segoe UI"))
  st.fontMono = CreateFontW(-13, 0, 0, 0, FW_SEMIBOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Consolas"))

proc freeFonts*(st: var OverlayState) =
  if st.fontTitle != nil: discard DeleteObject(st.fontTitle)
  if st.fontBody != nil: discard DeleteObject(st.fontBody)
  if st.fontSmall != nil: discard DeleteObject(st.fontSmall)
  if st.fontMono != nil: discard DeleteObject(st.fontMono)
  st.fontTitle = nil; st.fontBody = nil; st.fontSmall = nil; st.fontMono = nil

proc setStatus*(st: var OverlayState, msg: string, durationMs = 3500'u64) =
  st.statusMsg = msg
  st.statusUntilMs = GetTickCount64() + durationMs

proc desiredSize*(mode: PanelMode): tuple[w, h: int32] =
  case mode
  of pmHud: (440'i32, 168'i32)
  of pmRegex: (500'i32, 480'i32)
  of pmLayout: (520'i32, 490'i32)
  of pmPrice: (490'i32, 410'i32)
  of pmBuild: (510'i32, 450'i32)
  of pmCraft: (550'i32, 490'i32)
  of pmEconomy: (520'i32, 480'i32)
  of pmTree: (550'i32, 490'i32)
  of pmCompare: (520'i32, 450'i32)
  of pmFilter: (510'i32, 420'i32)
  of pmInstill: (520'i32, 470'i32)
  of pmLive: (520'i32, 440'i32)

proc syncWindowMode*(st: var OverlayState) =
  if st.desktopMode:
    if st.hwnd != nil: discard InvalidateRect(st.hwnd, nil, 0)
    return
  let sz = desiredSize(st.mode)
  st.width = sz.w
  st.height = sz.h
  if st.hwnd == nil: return
  let clickThrough = (st.mode == pmHud and st.cfg.hudLocked)
  setClickThrough(st.hwnd, clickThrough)
  discard SetWindowPos(st.hwnd, HWND_TOPMOST, st.cfg.hudX, st.cfg.hudY, st.width, st.height, SWP_NOACTIVATE)
  discard InvalidateRect(st.hwnd, nil, 0)

proc addButton(st: var OverlayState, hdc: HDC, x, y, w, h: int32, label, action: string, active: bool, payload = 0) =
  let r = RECT(left: x, top: y, right: x + w, bottom: y + h)
  drawFramedBox(hdc, r, if active: BgHover else: BgCard, if active: BorderGold else: BorderDim, 5)
  drawText(hdc, label, RECT(left: x + 4, top: y + 3, right: x + w - 3, bottom: y + h - 2),
           if active: TextGold else: TextMain, st.fontSmall)
  st.clickZones.add(ClickZone(rect: r, action: action, payloadIdx: payload))

proc ensureLayoutSvgLoaded*(st: var OverlayState) =
  let areaId = st.progress.currentAreaId
  if areaId.len == 0: return
  if st.layoutSvgArea != areaId:
    st.layoutSvgArea = areaId
    st.layoutVarIdx = 0
  if areaId in st.campData.layouts:
    let vars = st.campData.layouts[areaId].variants
    if vars.len > 0:
      let vi = ((st.layoutVarIdx mod vars.len) + vars.len) mod vars.len
      st.layoutVarIdx = vi
      st.layoutSvg = loadLayoutSvg(st.repoRoot, areaId, vars[vi])
    else:
      st.layoutSvg = SvgDoc()
  else:
    st.layoutSvg = SvgDoc()

proc renderHudContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  let prog = st.progress
  let actNum = if prog.currentAreaId.len > 0: areaAct(st.campData, prog.currentAreaId) else: 1
  let aName = if prog.currentAreaId.len > 0: areaName(st.campData, prog.currentAreaId) else: "Aguardando Client.txt..."

  let nowMs = GetTickCount64()
  let elapsed = if prog.campaignStartMs > 0 and nowMs >= prog.campaignStartMs:
                  formatDuration(nowMs - prog.campaignStartMs)
                else: "00:00"
  let headerLine = "Ato " & $max(1, actNum) & " · " & aName &
                   (if prog.currentAreaLevel > 0: " (Nv " & $prog.currentAreaLevel & ")" else: "")
  drawText(hdc, truncateRunes(headerLine, 42), RECT(left: 14, top: y, right: w - 110, bottom: y + 20), AccentCyan, st.fontBody)
  drawText(hdc, elapsed, RECT(left: w - 106, top: y, right: w - 14, bottom: y + 20),
           TextGold, st.fontMono, DT_RIGHT or DT_NOPREFIX)
  y += 22

  # Campaign progress bar
  let totalSteps = max(1, st.campData.steps.len)
  let pct = float(clamp(prog.currentStepIdx + 1, 0, totalSteps)) / float(totalSteps)
  let barBg = RECT(left: 14, top: y, right: w - 14, bottom: y + 6)
  fillSolidRect(hdc, barBg, BgCard)
  let barFill = RECT(left: 14, top: y, right: 14 + int32(float(w - 28) * pct), bottom: y + 6)
  fillSolidRect(hdc, barFill, BorderGold)
  y += 10

  let charInfo = (if prog.characterName.len > 0: prog.characterName else: "Exilado") &
                 (if prog.characterLevel > 0: " · Nv " & $prog.characterLevel else: "") &
                 " · Mortes: " & $prog.deaths &
                 (if st.obsPort > 0: " · OBS:" & $st.obsPort else: "")
  drawText(hdc, charInfo, RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextMuted, st.fontSmall)
  y += 20

  if st.campData.steps.len > 0:
    let idx = clamp(prog.currentStepIdx, 0, st.campData.steps.high)
    let step = st.campData.steps[idx]
    let cardRect = RECT(left: 12, top: y, right: w - 12, bottom: y + 90)
    drawFramedBox(hdc, cardRect, BgCard, BorderDim, 6)
    drawText(hdc, "[" & $(idx + 1) & "/" & $st.campData.steps.len & "] " & step.title,
             RECT(left: 20, top: y + 6, right: w - 20, bottom: y + 42), TextMain, st.fontBody)
    var noteStr = if step.notes.len > 0: step.notes.join(" ") else: ""
    if step.rewards.len > 0:
      var rws: seq[string]
      for rw in step.rewards:
        if rw.items.len > 0: rws.add(rw.items)
      if rws.len > 0:
        noteStr = (if noteStr.len > 0: noteStr & "\n" else: "") & "Recompensa: " & rws.join(", ")
    if noteStr.len > 0:
      drawText(hdc, truncateRunes(noteStr, 130), RECT(left: 20, top: y + 42, right: w - 20, bottom: y + 86),
               TextMuted, st.fontSmall)
    y += 96

    if idx + 1 <= st.campData.steps.high:
      let nxt = st.campData.steps[idx + 1]
      drawText(hdc, "Próximo: " & truncateRunes(nxt.title, 52),
               RECT(left: 14, top: y, right: w - 14, bottom: y + 18), AccentGreen, st.fontSmall)
      y += 18

  let bList = bonusesForArea(st.campData, prog.currentAreaId)
  if bList.len > 0:
    drawText(hdc, "Bônus permanente aqui: " & bList[0].title,
             RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextGold, st.fontSmall)

proc renderRegexContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Clique ou aperte 1-9 para colar no PoE2 (Ctrl+F + Ctrl+V):",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 20), TextMuted, st.fontSmall)
  y += 22
  for i in 0 ..< min(9, st.presets.len):
    let p = st.presets[i]
    let r = RECT(left: 12, top: y, right: w - 12, bottom: y + 40)
    drawFramedBox(hdc, r, BgCard, BorderDim, 6)
    drawText(hdc, $(i + 1) & ". " & p.name, RECT(left: 20, top: y + 3, right: w - 20, bottom: y + 21), TextGold, st.fontBody)
    drawText(hdc, truncateRunes(p.desc, 68), RECT(left: 20, top: y + 21, right: w - 20, bottom: y + 38), TextMuted, st.fontSmall)
    st.clickZones.add(ClickZone(rect: r, action: "regex", payloadIdx: i))
    y += 43

proc renderLayoutContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  st.ensureLayoutSvgLoaded()
  let areaId = st.progress.currentAreaId
  let aName = if areaId.len > 0: areaName(st.campData, areaId) else: "Sem área ativa"
  drawText(hdc, "Mapa SVG: " & aName & " (" & areaId & ")",
           RECT(left: 14, top: y, right: w - 125, bottom: y + 22), AccentCyan, st.fontBody)
  st.addButton(hdc, w - 118, y, 50, 20, "< Var", "layout_prev", false)
  st.addButton(hdc, w - 64, y, 52, 20, "Var >", "layout_next", false)
  y += 24

  # SVG vector canvas
  let svgBox = RECT(left: 12, top: y, right: w - 12, bottom: y + 270)
  drawFramedBox(hdc, svgBox, BgCard, BorderDim, 6)
  if st.layoutSvg.shapes.len > 0:
    drawSvg(st.layoutSvg, hdc, svgBox)
  else:
    drawText(hdc, "Sem arquivo SVG para esta área (" & areaId & ").",
             RECT(left: 24, top: y + 110, right: w - 24, bottom: y + 140), TextMuted, st.fontBody)
  y += 276

  if areaId in st.campData.layouts and st.campData.layouts[areaId].labels.len > 0:
    var tips: seq[string]
    for lb in st.campData.layouts[areaId].labels: tips.add(lb.text)
    drawText(hdc, "Pontos: " & truncateRunes(tips.join(" · "), 82),
             RECT(left: 14, top: y, right: w - 14, bottom: y + 20), TextGold, st.fontSmall)
    y += 20

  let actNum = max(1, areaAct(st.campData, areaId))
  for b in bonusesForAct(st.campData, actNum):
    if y + 20 > st.height - 26: break
    drawText(hdc, "• [" & b.where & "] " & b.title,
             RECT(left: 14, top: y, right: w - 14, bottom: y + 18), AccentGreen, st.fontSmall)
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
           RECT(left: 14, top: y, right: w - 14, bottom: y + 24), rarityColor(it.rarity), st.fontTitle)
  y += 24
  var meta = it.baseType & " · iLvl " & $it.itemLevel
  if it.waystoneTier > 0: meta &= " · Tier " & $it.waystoneTier
  if it.totalDps > 0.0: meta &= " · DPS " & formatFloat(it.totalDps, ffDecimal, 1)
  drawText(hdc, meta, RECT(left: 14, top: y, right: w - 14, bottom: y + 20), AccentCyan, st.fontSmall)
  y += 22

  let boxR = RECT(left: 12, top: y, right: w - 12, bottom: y + 115)
  drawFramedBox(hdc, boxR, BgCard, BorderDim, 6)
  var modsText = if it.explicits.len > 0: it.explicits.join("\n")
                 elif it.implicits.len > 0: it.implicits.join("\n")
                 else: "(Sem mods explícitos)"
  drawText(hdc, truncateRunes(modsText, 240), RECT(left: 20, top: y + 6, right: w - 20, bottom: y + 110),
           TextMain, st.fontSmall)
  y += 122

  let pr = st.lastPrice
  if pr.ok:
    drawText(hdc, pr.summary & " (" & pr.source & ")",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 22), AccentGreen, st.fontBody)
    y += 22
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
  y += 24
  drawText(hdc, b.className & " (" & b.ascendancy & ") · " & b.skill & " · por " & b.creator,
           RECT(left: 14, top: y, right: w - 14, bottom: y + 20), AccentCyan, st.fontSmall)
  y += 22

  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: y + 110), BgCard, BorderDim, 6)
  drawText(hdc, truncateRunes(b.summary, 280),
           RECT(left: 20, top: y + 8, right: w - 20, bottom: y + 106), TextMain, st.fontSmall)
  y += 116

  drawText(hdc, "Builds disponíveis (clique para alternar):",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextMuted, st.fontSmall)
  y += 20
  for i in 0 ..< min(6, st.campData.builds.len):
    let item = st.campData.builds[i]
    let r = RECT(left: 12, top: y, right: w - 12, bottom: y + 24)
    drawFramedBox(hdc, r, if i == idx: BgHover else: BgCard, if i == idx: BorderGold else: BorderDim, 4)
    drawText(hdc, item.name & " — " & item.ascendancy,
             RECT(left: 18, top: y + 4, right: w - 18, bottom: y + 22),
             if i == idx: TextGold else: TextMain, st.fontSmall)
    st.clickZones.add(ClickZone(rect: r, action: "select_build", payloadIdx: i))
    y += 26

proc renderCraftContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  let catTitle = if st.craftCatIdx >= 0 and st.craftCatIdx < st.craftCats.len:
                   st.craftCats[st.craftCatIdx].title
                 else: "Craft 1.0"
  drawText(hdc, catTitle & " · " & st.craftItem.baseName & " (iLvl " & $st.craftItem.itemLevel & ")",
           RECT(left: 14, top: y, right: w - 130, bottom: y + 22), AccentCyan, st.fontBody)
  st.addButton(hdc, w - 124, y, 54, 20, "< Cat", "craft_prev_cat", false)
  st.addButton(hdc, w - 66, y, 54, 20, "Cat >", "craft_next_cat", false)
  y += 24

  drawText(hdc, "Raridade: " & $st.craftItem.rarity & " · Prefixos " & $st.craftItem.prefixCount &
           " · Sufixos " & $st.craftItem.suffixCount & " · Omen: " & $st.craftItem.omen,
           RECT(left: 14, top: y, right: w - 14, bottom: y + 18), rarityColor(st.craftItem.rarity), st.fontSmall)
  y += 22

  var bx: int32 = 12
  for btn in [("Transm", "craft_transm"), ("Aug", "craft_aug"), ("Regal", "craft_regal"),
              ("Alch", "craft_alch"), ("Exalt", "craft_exalt"), ("Chaos", "craft_chaos"),
              ("Annul", "craft_annul"), ("Desec", "craft_desec")]:
    st.addButton(hdc, bx, y, 62, 22, btn[0], btn[1], false)
    bx += 66
  y += 26

  bx = 12
  for btn in [("Scour", "craft_scour"), ("Omen +/-", "craft_omen"), ("Importar Item", "craft_import")]:
    let bw = if btn[1] == "craft_import": 96'i32 else: 72'i32
    st.addButton(hdc, bx, y, bw, 22, btn[0], btn[1], false)
    bx += bw + 6
  y += 28

  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: st.height - 52), BgCard, BorderDim, 6)
  var my = y + 8
  if st.craftItem.mods.len == 0:
    drawText(hdc, "(Item Normal — clique em Transm ou Alch para rolar mods)",
             RECT(left: 20, top: my, right: w - 20, bottom: my + 24), TextMuted, st.fontSmall)
  else:
    for i, m in st.craftItem.mods:
      let prefixTag = if m.def.gen == 1: "[P] " else: "[S] "
      let stateTag = (if m.fractured: "[FRAT] " else: "") & (if m.desecrated: "[PROF] " else: "")
      let col = if m.fractured: TextGold elif m.desecrated: AccentCyan else: TextMain
      let r = RECT(left: 18, top: my, right: w - 18, bottom: my + 32)
      drawText(hdc, truncateRunes(prefixTag & stateTag & m.def.modText(st.cfg.lang), 70), r, col, st.fontSmall)
      st.clickZones.add(ClickZone(rect: r, action: "craft_frac", payloadIdx: i))
      my += 34
      if my + 34 > st.height - 54: break

  drawText(hdc, "Última ação: " & st.craftItem.lastAction & " (clique no mod para fraturar)",
           RECT(left: 14, top: st.height - 46, right: w - 14, bottom: st.height - 26), AccentGreen, st.fontSmall)

proc renderEconomyContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Economia poe.ninja · 1 Div ≈ " &
           formatFloat(st.eco.divineInExalted, ffDecimal, 1) & " Ex",
           RECT(left: 14, top: y, right: w - 180, bottom: y + 22), TextGold, st.fontBody)
  st.addButton(hdc, w - 172, y, 82, 22, if st.ecoShowStash: "Ver Lista" else: "Baú F7", "eco_toggle_stash", st.ecoShowStash)
  st.addButton(hdc, w - 84, y, 72, 22, "Atualizar", "eco_refresh", false)
  y += 26

  if st.ecoShowStash:
    let gridBox = RECT(left: 14, top: y, right: w - 14, bottom: st.height - 54)
    drawFramedBox(hdc, gridBox, BgCard, BorderDim, 4)

    if not st.ecoStashGridOnly and st.eco.stashTabs.len > 0:
      let tIdx = ((st.eco.selectedStashTab mod st.eco.stashTabs.len) + st.eco.stashTabs.len) mod st.eco.stashTabs.len
      let tab = st.eco.stashTabs[tIdx]
      var minX = 1e9; var minY = 1e9; var maxX = -1e9; var maxY = -1e9
      for s in tab.slots:
        if s.x < minX: minX = s.x
        if s.y < minY: minY = s.y
        if s.x + s.w > maxX: maxX = s.x + s.w
        if s.y + s.h > maxY: maxY = s.y + s.h
      let spanX = max(100.0, maxX - minX)
      let spanY = max(100.0, maxY - minY)
      let boxW = float(gridBox.right - gridBox.left - 16)
      let boxH = float(gridBox.bottom - gridBox.top - 16)
      let sc = min(boxW / spanX, boxH / spanY)
      let ox = float(gridBox.left + 8) + (boxW - spanX * sc) * 0.5
      let oy = float(gridBox.top + 8) + (boxH - spanY * sc) * 0.5

      for s in tab.slots:
        let sx = int32(ox + (s.x - minX) * sc)
        let sy = int32(oy + (s.y - minY) * sc)
        let sw = max(24'i32, int32(s.w * sc))
        let sh = max(22'i32, int32(s.h * sc))
        let valEx = st.eco.lookupExalted(s.name)
        let border = if valEx >= 10.0: BorderGold elif valEx > 0.0: AccentGreen else: BorderDim
        drawFramedBox(hdc, RECT(left: sx, top: sy, right: sx + sw, bottom: sy + sh), BgDark, border, 3)
        let priceLbl = if valEx >= 100.0: formatFloat(valEx, ffDecimal, 0) & "ex"
                       elif valEx > 0.0: formatFloat(valEx, ffDecimal, 1) & "ex"
                       else: "-"
        let shortNm = truncateRunes(s.name.replace("orb of ", "").replace("essence of ", ""), 7)
        drawText(hdc, shortNm, RECT(left: sx + 2, top: sy + 1, right: sx + sw - 2, bottom: sy + 13), TextMuted, st.fontSmall)
        drawText(hdc, priceLbl, RECT(left: sx + 2, top: sy + sh - 14, right: sx + sw - 2, bottom: sy + sh - 1),
                 if valEx >= 10.0: TextGold elif valEx > 0.0: AccentGreen else: TextMuted, st.fontSmall)

      st.addButton(hdc, 14, st.height - 48, 52, 20, "< Aba", "eco_tab_prev", false)
      st.addButton(hdc, 70, st.height - 48, 52, 20, "Aba >", "eco_tab_next", false)
      st.addButton(hdc, 126, st.height - 48, 92, 20, "Grade 12/24", "eco_toggle_grid", false)
      drawText(hdc, "Aba: " & tab.id & " (" & $tab.slots.len & " slots com preço poe.ninja)",
               RECT(left: 224, top: st.height - 46, right: w - 14, bottom: st.height - 28), AccentCyan, st.fontSmall)
    else:
      let dim = if st.eco.stashQuad: 24'i32 else: 12'i32
      let gw = (gridBox.right - gridBox.left - 8) div dim
      let gh = (gridBox.bottom - gridBox.top - 8) div dim
      let cell = min(gw, gh)
      let ox = gridBox.left + 4
      let oy = gridBox.top + 4
      let gridPen = CreatePen(PS_SOLID, 1, BorderDim)
      let oldP = SelectObject(hdc, gridPen)
      for c in 0 .. dim:
        discard MoveToEx(hdc, ox + c * cell, oy, nil)
        discard LineTo(hdc, ox + c * cell, oy + dim * cell)
      for r in 0 .. dim:
        discard MoveToEx(hdc, ox, oy + r * cell, nil)
        discard LineTo(hdc, ox + dim * cell, oy + r * cell)
      discard SelectObject(hdc, oldP)
      discard DeleteObject(gridPen)
      for slot in st.eco.stashSlots:
        if slot.col >= 0 and slot.col < dim and slot.row >= 0 and slot.row < dim:
          let cx = ox + int32(slot.col) * cell
          let cy = oy + int32(slot.row) * cell
          drawFramedBox(hdc, RECT(left: cx + 1, top: cy + 1, right: cx + cell - 1, bottom: cy + cell - 1),
                        BgHover, if slot.exalted >= 10.0: BorderGold else: AccentGreen, 2)
          let pLbl = formatFloat(slot.exalted, ffDecimal, if slot.exalted >= 10.0: 0 else: 1)
          drawText(hdc, pLbl, RECT(left: cx + 1, top: cy + 2, right: cx + cell - 1, bottom: cy + cell - 1), TextGold, st.fontSmall)
      if st.eco.stashTabs.len > 0:
        st.addButton(hdc, 14, st.height - 48, 86, 20, "Abas Baú", "eco_toggle_grid", false)
      st.addButton(hdc, 104, st.height - 48, 120, 20, if st.eco.stashQuad: "Aba 24x24 (Quad)" else: "Aba 12x12", "eco_toggle_quad", false)
      drawText(hdc, "Baú F7 (" & $dim & "x" & $dim & ")",
               RECT(left: 230, top: st.height - 46, right: w - 14, bottom: st.height - 28), TextMuted, st.fontSmall)
    return

  if st.eco.error.len > 0:
    drawText(hdc, "Aviso: " & truncateRunes(st.eco.error, 60) & " (offline ref)",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 18), AccentRed, st.fontSmall)
    y += 20

  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: st.height - 30), BgCard, BorderDim, 6)
  var ry = y + 8
  if st.eco.entries.len > 0:
    for i in 0 ..< min(13, st.eco.entries.len):
      let e = st.eco.entries[i]
      drawText(hdc, e.name, RECT(left: 20, top: ry, right: w - 160, bottom: ry + 20), TextMain, st.fontSmall)
      drawText(hdc, formatFloat(e.exaltedValue, ffDecimal, 2) & " ex",
               RECT(left: w - 150, top: ry, right: w - 22, bottom: ry + 20), AccentGreen, st.fontMono, DT_RIGHT or DT_NOPREFIX)
      ry += 22
  else:
    for k, v in st.eco.priceByName:
      if ry + 22 > st.height - 34: break
      drawText(hdc, k.capitalizeAscii(), RECT(left: 20, top: ry, right: w - 160, bottom: ry + 20), TextMain, st.fontSmall)
      drawText(hdc, formatFloat(v, ffDecimal, 2) & " ex",
               RECT(left: w - 150, top: ry, right: w - 22, bottom: ry + 20), AccentGreen, st.fontMono, DT_RIGHT or DT_NOPREFIX)
      ry += 22

proc renderTreeContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, truncateRunes(st.treePlan.title, 34), RECT(left: 14, top: y, right: w - 275, bottom: y + 20), AccentCyan, st.fontSmall)
  st.addButton(hdc, w - 270, y - 2, 68, 20, "Abrir .build", "tree_open_file", false)
  st.addButton(hdc, w - 198, y - 2, 60, 20, "Imp PoB", "tree_import", false)
  st.addButton(hdc, w - 134, y - 2, 38, 20, "Z+", "tree_zin", false)
  st.addButton(hdc, w - 92, y - 2, 38, 20, "Z-", "tree_zout", false)
  st.addButton(hdc, w - 50, y - 2, 38, 20, "Rst", "tree_reset", false)
  y += 22

  let charLv = max(1, st.progress.characterLevel)
  let hasBuildExtras = st.treePlan.sourceKind == ".build" or st.treePlan.ascendancy.len > 0 or st.treePlan.skills.len > 0
  if hasBuildExtras:
    let meta = (if st.treePlan.ascendancy.len > 0: "Asc: " & st.treePlan.ascendancy else: "Build .build") &
               (if st.treePlan.author.len > 0: " · por " & st.treePlan.author else: "") &
               " · Nv " & $charLv &
               " · " & $st.treePlan.skills.len & " gemas · " & $st.treePlan.slots.len & " slots"
    drawText(hdc, truncateRunes(meta, 76), RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextGold, st.fontSmall)
    y += 18

  let canvasBottom = if hasBuildExtras: st.height - 88 else: st.height - 50
  let canvas = RECT(left: 12, top: y, right: w - 12, bottom: canvasBottom)
  drawFramedBox(hdc, canvas, BgCard, BorderDim, 6)
  drawTreeGraph(st.treePlan, hdc, canvas, st.fontSmall)

  if hasBuildExtras:
    var activeSkills: seq[string]
    for sk in st.treePlan.skills:
      if charLv >= sk.minLevel and charLv <= sk.maxLevel:
        activeSkills.add(sk.name)
    if activeSkills.len == 0:
      for i in 0 ..< min(4, st.treePlan.skills.len):
        activeSkills.add(st.treePlan.skills[i].name)
    var activeSlots: seq[string]
    for sl in st.treePlan.slots:
      if charLv >= sl.minLevel and charLv <= sl.maxLevel:
        activeSlots.add(sl.inventoryId & (if sl.summary.len > 0: ":" & sl.summary else: ""))
    drawText(hdc, "Gemas Nv " & $charLv & ": " & truncateRunes(activeSkills.join(", "), 64),
             RECT(left: 14, top: canvasBottom + 4, right: w - 14, bottom: canvasBottom + 22), AccentGreen, st.fontSmall)
    drawText(hdc, "Slots: " & truncateRunes(activeSlots.join(" | "), 72),
             RECT(left: 14, top: canvasBottom + 22, right: w - 14, bottom: canvasBottom + 40), TextMain, st.fontSmall)

  drawText(hdc, "Verde = Pegar · Azul = Manter · Vermelho = Remover · Abrir .build ou Imp PoB (XML/JSON/URL)",
           RECT(left: 14, top: st.height - 44, right: w - 14, bottom: st.height - 26), TextMuted, st.fontSmall)

proc renderCompareContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Comparador & Trade Upgrader (Ctrl+Shift+C)", RECT(left: 14, top: y, right: w - 125, bottom: y + 22), TextGold, st.fontTitle)
  st.addButton(hdc, w - 120, y, 108, 22, "Buscar Upgrades", "cmp_upgrader", false)
  y += 24
  let pobLine = if st.pobStatus.installed: "PoB2 detectado: " & st.pobStatus.pobDir
                else: "PoB2 não encontrado — avaliador nativo + Trade Upgrader"
  drawText(hdc, truncateRunes(pobLine, 68), RECT(left: 14, top: y, right: w - 14, bottom: y + 18), AccentCyan, st.fontSmall)
  y += 20

  let eqName = if st.equippedItem.valid: st.equippedItem.name & " (" & st.equippedItem.baseType & ")"
               else: "(Sem item base — copie 2 itens com Ctrl+Shift+C)"
  let candName = if st.lastItem.valid: st.lastItem.name & " (" & st.lastItem.baseType & ")"
                 else: "(Nenhum candidato)"
  drawText(hdc, "Base: " & truncateRunes(eqName, 60), RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextMuted, st.fontSmall)
  y += 18
  drawText(hdc, "Novo: " & truncateRunes(candName, 60), RECT(left: 14, top: y, right: w - 14, bottom: y + 20), rarityColor(st.lastItem.rarity), st.fontBody)
  y += 24

  let col = if st.compareVerdict.scoreDelta > 5.0: AccentGreen
            elif st.compareVerdict.scoreDelta < -5.0: AccentRed
            else: TextGold
  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: st.height - 34), BgCard, BorderDim, 6)
  let vTitle = if st.compareVerdict.verdict.len > 0: st.compareVerdict.verdict
               else: "Aperte Ctrl+Shift+C em 2 itens ou clique Buscar Upgrades."
  drawText(hdc, vTitle, RECT(left: 20, top: y + 8, right: w - 20, bottom: y + 32), col, st.fontTitle)
  var dy = y + 36
  if st.compareVerdict.reasons.len > 0:
    drawText(hdc, st.compareVerdict.reasons.join("\n"),
             RECT(left: 20, top: dy, right: w - 20, bottom: dy + 60), TextMain, st.fontSmall)
    dy += 62
  if st.upgradeRes.ok and st.upgradeRes.candidates.len > 0:
    drawText(hdc, "Top Upgrades no Trade:", RECT(left: 20, top: dy, right: w - 20, bottom: dy + 18), AccentCyan, st.fontSmall)
    dy += 20
    for i in 0 ..< min(5, st.upgradeRes.candidates.len):
      let c = st.upgradeRes.candidates[i]
      drawText(hdc, "  +" & formatFloat(c.scoreDelta, ffDecimal, 1) & " pts · " & c.price & " — " & truncateRunes(c.name, 26),
               RECT(left: 20, top: dy, right: w - 20, bottom: dy + 18), AccentGreen, st.fontSmall)
      dy += 18
  elif st.upgradeRes.error.len > 0:
    drawText(hdc, "Upgrader: " & truncateRunes(st.upgradeRes.error, 68),
             RECT(left: 20, top: dy, right: w - 20, bottom: dy + 22), AccentRed, st.fontSmall)

proc renderFilterContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Filtros de Itens locais (My Games\\Path of Exile 2):",
           RECT(left: 14, top: y, right: w - 110, bottom: y + 20), AccentCyan, st.fontSmall)
  st.addButton(hdc, w - 104, y - 2, 92, 22, "Atualizar", "filter_refresh", false)
  y += 24

  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: st.height - 64), BgCard, BorderDim, 6)
  var fy = y + 8
  if st.filters.len == 0:
    drawText(hdc, "Nenhum arquivo .filter encontrado em Documents\\My Games\\Path of Exile 2.",
             RECT(left: 20, top: fy, right: w - 20, bottom: fy + 36), TextMuted, st.fontSmall)
  else:
    for i in 0 ..< min(8, st.filters.len):
      let fl = st.filters[i]
      let r = RECT(left: 18, top: fy, right: w - 18, bottom: fy + 24)
      let sel = (i == st.selectedFilterIdx)
      drawFramedBox(hdc, r, if sel: BgHover else: BgDark, if sel: BorderGold else: BorderDim, 4)
      let tag = (if fl.isOnline: "[Online] " else: "[Local] ") &
                (if fl.hasCustomBlock: "[+Guia] " else: "")
      drawText(hdc, tag & fl.name, RECT(left: 24, top: fy + 4, right: w - 24, bottom: fy + 22),
               if sel: TextGold else: TextMain, st.fontSmall)
      st.clickZones.add(ClickZone(rect: r, action: "filter_sel", payloadIdx: i))
      fy += 26

  st.addButton(hdc, 12, st.height - 56, 210, 24, "Injetar Destaque Campanha (.bak)", "filter_inject", false)
  st.addButton(hdc, 228, st.height - 56, 150, 24, "Recarregar (/itemfilter)", "filter_reload", false)

proc renderInstillContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Instill / Emoções Destiladas (" & $st.instillCat.recipes.len & " receitas)",
           RECT(left: 14, top: y, right: w - 120, bottom: y + 22), TextGold, st.fontBody)
  st.addButton(hdc, w - 114, y, 102, 20, "Filtrar Clip", "instill_clip", false)
  y += 26

  let list = filterRecipes(st.instillCat, st.instillFilter)
  if st.instillFilter.len > 0:
    drawText(hdc, "Filtro ativo: \"" & st.instillFilter & "\" (" & $list.len & " resultados)",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 18), AccentCyan, st.fontSmall)
    y += 20

  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: st.height - 30), BgCard, BorderDim, 6)
  var ry = y + 8
  for i in 0 ..< min(13, list.len):
    let rc = list[i]
    drawText(hdc, rc.notable, RECT(left: 20, top: ry, right: 200, bottom: ry + 20), TextGold, st.fontSmall)
    drawText(hdc, truncateRunes(rc.oilsText, 44), RECT(left: 204, top: ry, right: w - 20, bottom: ry + 20), AccentCyan, st.fontSmall)
    ry += 24

proc renderLiveContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Live Search Trade (máx 10 · pathofexile2.com / links antigos)",
           RECT(left: 14, top: y, right: w - 130, bottom: y + 22), TextGold, st.fontBody)
  st.addButton(hdc, w - 124, y, 112, 22, "+ Colar URL Trade", "live_add", false)
  y += 28

  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: st.height - 34), BgCard, BorderDim, 6)
  var ly = y + 10
  if st.liveEntries.len == 0:
    drawText(hdc, "Copie uma URL de busca do site oficial de trade do PoE 2 e clique '+ Colar URL Trade'.\n" &
                  "Obs: exige POESESSID opcional em config.json/POE_TRADE_COOKIE se o site exigir sessão.",
             RECT(left: 20, top: ly, right: w - 20, bottom: ly + 60), TextMuted, st.fontSmall)
  else:
    for i, e in st.liveEntries:
      if ly + 24 > st.height - 38: break
      let col = if e.active: AccentGreen else: TextMuted
      drawText(hdc, $(i + 1) & ". [" & e.info.league & "] " & e.info.searchId[0 ..< min(12, e.info.searchId.len)] &
               " · " & e.status & " · hits: " & $e.hitsReceived,
               RECT(left: 20, top: ly, right: w - 80, bottom: ly + 22), col, st.fontSmall)
      st.addButton(hdc, w - 74, ly - 2, 54, 20, "Fechar", "live_del", false, i)
      ly += 24
      for hi, hit in e.recentHits:
        if hi >= 2 or ly + 22 > st.height - 38: break
        drawText(hdc, "   -> " & truncateRunes(hit.name, 28) & " (" & hit.price & ")",
                 RECT(left: 24, top: ly, right: w - 84, bottom: ly + 20), TextGold, st.fontSmall)
        if hit.whisper.len > 0:
          st.addButton(hdc, w - 78, ly - 2, 58, 18, "Whisper", "live_whisp", false, i * 16 + hi)
        ly += 22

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

  drawText(memDc, "GUIA DO EXILADO · NIM", RECT(left: 12, top: 6, right: 205, bottom: 25), TextGold, st.fontTitle)
  st.addButton(memDc, w - 48, 5, 36, 20, if st.cfg.hudLocked: "Lck" else: "Mov", "toggle_lock", not st.cfg.hudLocked)

  var bx: int32 = 8
  let tabs = [
    ("HUD", "tab_hud", pmHud, 33'i32),
    ("Rgc", "tab_regex", pmRegex, 32'i32),
    ("Map", "tab_layout", pmLayout, 34'i32),
    ("Bld", "tab_build", pmBuild, 32'i32),
    ("Crft", "tab_craft", pmCraft, 34'i32),
    ("Eco", "tab_eco", pmEconomy, 32'i32),
    ("Árv", "tab_tree", pmTree, 32'i32),
    ("Cmp", "tab_cmp", pmCompare, 34'i32),
    ("Flt", "tab_flt", pmFilter, 30'i32),
    ("Ins", "tab_ins", pmInstill, 30'i32),
    ("Live", "tab_live", pmLive, 34'i32),
  ]
  for t in tabs:
    if bx + t[3] > w - 6: break
    st.addButton(memDc, bx, 28, t[3], 20, t[0], t[1], st.mode == t[2])
    bx += t[3] + 3

  let topY = 54'i32
  case st.mode
  of pmHud: renderHudContent(st, memDc, topY)
  of pmRegex: renderRegexContent(st, memDc, topY)
  of pmLayout: renderLayoutContent(st, memDc, topY)
  of pmPrice: renderPriceContent(st, memDc, topY)
  of pmBuild: renderBuildContent(st, memDc, topY)
  of pmCraft: renderCraftContent(st, memDc, topY)
  of pmEconomy: renderEconomyContent(st, memDc, topY)
  of pmTree: renderTreeContent(st, memDc, topY)
  of pmCompare: renderCompareContent(st, memDc, topY)
  of pmFilter: renderFilterContent(st, memDc, topY)
  of pmInstill: renderInstillContent(st, memDc, topY)
  of pmLive: renderLiveContent(st, memDc, topY)

  let footR = RECT(left: 12, top: h - 22, right: w - 12, bottom: h - 4)
  if st.statusMsg.len > 0 and GetTickCount64() < st.statusUntilMs:
    drawText(memDc, st.statusMsg, footR, AccentGreen, st.fontSmall)
  else:
    drawText(memDc, "F6 Regex · Ctrl+D Preço · Ctrl+Shift+C Comp · Alt+L Mapa · Alt+C Craft · Alt+I Instill",
             footR, TextMuted, st.fontSmall)

  discard BitBlt(targetHdc, 0, 0, w, h, memDc, 0, 0, SRCCOPY)

proc renderOffscreenBenchmark*(st: var OverlayState): float64 =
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
  float64(GetTickCount64() - t0) / 10.0
