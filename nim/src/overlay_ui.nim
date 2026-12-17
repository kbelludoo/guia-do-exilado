## Native Win32/GDI double-buffered overlay UI covering all Guia do Exilado features.

import std/[strutils, unicode, tables, random]
import win32, config, campaign, item_parser, regex_engine, trade_client
import craft_engine, economy_stash, lootfilter, tree_overlay, pob_bridge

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
    equippedItem*: ParsedItem
    lastPrice*: PriceCheckResult
    compareVerdict*: ItemCompareVerdict
    craftCats*: seq[CraftCategory]
    craftCatIdx*: int
    craftPool*: CraftPool
    craftItem*: CraftItemState
    craftRng*: Rand
    eco*: EconomyState
    filters*: seq[LootFilterInfo]
    selectedFilterIdx*: int
    treePlan*: TreePlan
    pobStatus*: PobStatus
    obsPort*: int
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
  st.fontTitle = CreateFontW(-16, 0, 0, 0, FW_BOLD, 0, 0, 0, DEFAULT_CHARSET, 0, 0, CLEARTYPE_QUALITY, 0, newWideCString("Segoe UI"))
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
  of pmHud: (440'i32, 250'i32)
  of pmRegex: (480'i32, 480'i32)
  of pmLayout: (470'i32, 400'i32)
  of pmPrice: (480'i32, 400'i32)
  of pmBuild: (500'i32, 440'i32)
  of pmCraft: (540'i32, 480'i32)
  of pmEconomy: (490'i32, 440'i32)
  of pmTree: (540'i32, 480'i32)
  of pmCompare: (500'i32, 400'i32)
  of pmFilter: (500'i32, 400'i32)

proc syncWindowMode*(st: var OverlayState) =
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
  drawText(hdc, label, RECT(left: x + 5, top: y + 3, right: x + w - 4, bottom: y + h - 2),
           if active: TextGold else: TextMain, st.fontSmall)
  st.clickZones.add(ClickZone(rect: r, action: action, payloadIdx: payload))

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
  drawText(hdc, truncateRunes(headerLine, 42), RECT(left: 14, top: y, right: w - 110, bottom: y + 22), AccentCyan, st.fontBody)
  drawText(hdc, elapsed, RECT(left: w - 106, top: y, right: w - 14, bottom: y + 22),
           TextGold, st.fontMono, DT_RIGHT or DT_NOPREFIX)
  y += 22

  let charInfo = (if prog.characterName.len > 0: prog.characterName else: "Exilado") &
                 (if prog.characterLevel > 0: " · Nv " & $prog.characterLevel else: "") &
                 " · Mortes: " & $prog.deaths &
                 (if st.obsPort > 0: " · OBS:" & $st.obsPort else: "")
  drawText(hdc, charInfo, RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextMuted, st.fontSmall)
  y += 20

  if st.campData.steps.len > 0:
    let idx = clamp(prog.currentStepIdx, 0, st.campData.steps.high)
    let step = st.campData.steps[idx]
    let cardRect = RECT(left: 12, top: y, right: w - 12, bottom: y + 92)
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
      drawText(hdc, truncateRunes(noteStr, 130), RECT(left: 20, top: y + 42, right: w - 20, bottom: y + 88),
               TextMuted, st.fontSmall)
    y += 98

    if idx + 1 <= st.campData.steps.high:
      let nxt = st.campData.steps[idx + 1]
      drawText(hdc, "Próximo: " & truncateRunes(nxt.title, 50),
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
  let maxItems = min(9, st.presets.len)
  for i in 0 ..< maxItems:
    let p = st.presets[i]
    let r = RECT(left: 12, top: y, right: w - 12, bottom: y + 40)
    drawFramedBox(hdc, r, BgCard, BorderDim, 6)
    drawText(hdc, $(i + 1) & ". " & p.name, RECT(left: 20, top: y + 3, right: w - 20, bottom: y + 21), TextGold, st.fontBody)
    drawText(hdc, truncateRunes(p.desc, 66), RECT(left: 20, top: y + 21, right: w - 20, bottom: y + 38), TextMuted, st.fontSmall)
    st.clickZones.add(ClickZone(rect: r, action: "regex", payloadIdx: i))
    y += 43

proc renderLayoutContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  let areaId = st.progress.currentAreaId
  let aName = if areaId.len > 0: areaName(st.campData, areaId) else: "Sem área ativa"
  drawText(hdc, "Área atual: " & aName & " (" & areaId & ")",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 22), AccentCyan, st.fontBody)
  y += 24

  if areaId in st.campData.layouts:
    let lay = st.campData.layouts[areaId]
    drawText(hdc, "Variantes conhecidas: " & lay.variants.join(", "),
             RECT(left: 14, top: y, right: w - 14, bottom: y + 34), TextMain, st.fontSmall)
    y += 36
    if lay.labels.len > 0:
      drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: y + 92), BgCard, BorderDim, 6)
      var tips: seq[string]
      for lb in lay.labels:
        tips.add("• " & lb.text)
      drawText(hdc, truncateRunes(tips.join("\n"), 220),
               RECT(left: 20, top: y + 6, right: w - 20, bottom: y + 88), TextGold, st.fontSmall)
      y += 98
  else:
    drawText(hdc, "Nenhum layout especial catalogado para esta área.",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 22), TextMuted, st.fontSmall)
    y += 26

  let actNum = max(1, areaAct(st.campData, areaId))
  drawText(hdc, "Bônus permanentes do Ato " & $actNum & ":",
           RECT(left: 14, top: y, right: w - 14, bottom: y + 20), TextGold, st.fontBody)
  y += 22
  for b in bonusesForAct(st.campData, actNum):
    if y + 24 > st.height - 26: break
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
           RECT(left: 14, top: y, right: w - 14, bottom: y + 18), TextGold, st.fontSmall)
  y += 22

  # Currencies row 1
  var bx: int32 = 12
  for btn in [("Transm", "craft_transm"), ("Aug", "craft_aug"), ("Regal", "craft_regal"),
              ("Alch", "craft_alch"), ("Exalt", "craft_exalt"), ("Chaos", "craft_chaos"),
              ("Annul", "craft_annul"), ("Desec", "craft_desec")]:
    st.addButton(hdc, bx, y, 62, 22, btn[0], btn[1], false)
    bx += 65
  y += 26

  bx = 12
  for btn in [("Scour", "craft_scour"), ("Omen +/-", "craft_omen"), ("Importar Item", "craft_import")]:
    let bw = if btn[1] == "craft_import": 96'i32 else: 72'i32
    st.addButton(hdc, bx, y, bw, 22, btn[0], btn[1], false)
    bx += bw + 6
  y += 28

  # Mods list (clickable to toggle fracture)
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
      drawText(hdc, truncateRunes(prefixTag & stateTag & m.def.modText(st.cfg.lang), 68), r, col, st.fontSmall)
      st.clickZones.add(ClickZone(rect: r, action: "craft_frac", payloadIdx: i))
      my += 34
      if my + 34 > st.height - 54: break

  drawText(hdc, "Última ação: " & st.craftItem.lastAction & " (clique no mod para fraturar)",
           RECT(left: 14, top: st.height - 46, right: w - 14, bottom: st.height - 26), AccentGreen, st.fontSmall)

proc renderEconomyContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Economia poe.ninja (" & st.cfg.league & ") · 1 Div ≈ " &
           formatFloat(st.eco.divineInExalted, ffDecimal, 1) & " Ex",
           RECT(left: 14, top: y, right: w - 110, bottom: y + 22), TextGold, st.fontBody)
  st.addButton(hdc, w - 102, y, 90, 22, "Atualizar", "eco_refresh", false)
  y += 26

  if st.eco.error.len > 0:
    drawText(hdc, "Aviso: " & truncateRunes(st.eco.error, 60) & " (exibindo referência offline)",
             RECT(left: 14, top: y, right: w - 14, bottom: y + 18), AccentRed, st.fontSmall)
    y += 20

  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: st.height - 30), BgCard, BorderDim, 6)
  var ry = y + 8
  if st.eco.entries.len > 0:
    for i in 0 ..< min(12, st.eco.entries.len):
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
  drawText(hdc, st.treePlan.title, RECT(left: 14, top: y, right: w - 145, bottom: y + 20), AccentCyan, st.fontSmall)
  st.addButton(hdc, w - 138, y - 2, 36, 20, "Zoom+", "tree_zin", false)
  st.addButton(hdc, w - 98, y - 2, 40, 20, "Zoom-", "tree_zout", false)
  st.addButton(hdc, w - 54, y - 2, 42, 20, "Reset", "tree_reset", false)
  y += 22

  let canvas = RECT(left: 12, top: y, right: w - 12, bottom: st.height - 50)
  drawFramedBox(hdc, canvas, BgCard, BorderDim, 6)
  drawTreeGraph(st.treePlan, hdc, canvas, st.fontSmall)

  drawText(hdc, "Verde = Pegar · Azul = Manter · Vermelho = Remover (Respec)",
           RECT(left: 14, top: st.height - 44, right: w - 14, bottom: st.height - 26), TextMuted, st.fontSmall)

proc renderCompareContent(st: var OverlayState, hdc: HDC, topY: int32) =
  var y = topY
  let w = st.width
  drawText(hdc, "Comparador de Itens (Ctrl+Shift+C)", RECT(left: 14, top: y, right: w - 14, bottom: y + 22), TextGold, st.fontTitle)
  y += 24
  let pobLine = if st.pobStatus.installed: "PoB2 detectado: " & st.pobStatus.pobDir
                else: "PoB2 não encontrado — usando avaliador nativo Nim"
  drawText(hdc, truncateRunes(pobLine, 68), RECT(left: 14, top: y, right: w - 14, bottom: y + 18), AccentCyan, st.fontSmall)
  y += 22

  let eqName = if st.equippedItem.valid: st.equippedItem.name & " (" & st.equippedItem.baseType & ")"
               else: "(Nenhum item base ainda — copie 2 itens)"
  let candName = if st.lastItem.valid: st.lastItem.name & " (" & st.lastItem.baseType & ")"
                 else: "(Nenhum candidato copiado)"
  drawText(hdc, "Base: " & truncateRunes(eqName, 58), RECT(left: 14, top: y, right: w - 14, bottom: y + 20), TextMuted, st.fontSmall)
  y += 20
  drawText(hdc, "Novo: " & truncateRunes(candName, 58), RECT(left: 14, top: y, right: w - 14, bottom: y + 20), TextMain, st.fontBody)
  y += 26

  let col = if st.compareVerdict.scoreDelta > 5.0: AccentGreen
            elif st.compareVerdict.scoreDelta < -5.0: AccentRed
            else: TextGold
  drawFramedBox(hdc, RECT(left: 12, top: y, right: w - 12, bottom: st.height - 34), BgCard, BorderDim, 6)
  let vTitle = if st.compareVerdict.verdict.len > 0: st.compareVerdict.verdict
               else: "Aperte Ctrl+Shift+C em 2 itens no PoE 2 para comparar."
  drawText(hdc, vTitle, RECT(left: 20, top: y + 10, right: w - 20, bottom: y + 36), col, st.fontTitle)
  if st.compareVerdict.reasons.len > 0:
    drawText(hdc, st.compareVerdict.reasons.join("\n"),
             RECT(left: 20, top: y + 40, right: w - 20, bottom: st.height - 40), TextMain, st.fontSmall)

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

  # Header row 1
  drawText(memDc, "GUIA DO EXILADO · NIM", RECT(left: 12, top: 7, right: 205, bottom: 26), TextGold, st.fontTitle)
  st.addButton(memDc, w - 48, 6, 36, 20, if st.cfg.hudLocked: "Lck" else: "Mov", "toggle_lock", not st.cfg.hudLocked)

  # Navigation tabs row 2 (clean access to all modules)
  var bx: int32 = 10
  let tabs = [
    ("HUD", "tab_hud", pmHud, 36'i32),
    ("Regex", "tab_regex", pmRegex, 44'i32),
    ("Layout", "tab_layout", pmLayout, 46'i32),
    ("Build", "tab_build", pmBuild, 40'i32),
    ("Craft", "tab_craft", pmCraft, 40'i32),
    ("Eco", "tab_eco", pmEconomy, 34'i32),
    ("Árv", "tab_tree", pmTree, 34'i32),
    ("Comp", "tab_cmp", pmCompare, 42'i32),
    ("Filtro", "tab_flt", pmFilter, 40'i32),
  ]
  for t in tabs:
    if bx + t[3] > w - 8: break
    st.addButton(memDc, bx, 29, t[3], 20, t[0], t[1], st.mode == t[2])
    bx += t[3] + 3

  let topY = 55'i32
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

  let footR = RECT(left: 12, top: h - 22, right: w - 12, bottom: h - 4)
  if st.statusMsg.len > 0 and GetTickCount64() < st.statusUntilMs:
    drawText(memDc, st.statusMsg, footR, AccentGreen, st.fontSmall)
  else:
    drawText(memDc, "F6 Regex · Ctrl+D Preço · Ctrl+Shift+C Comp · Alt+C Craft · Alt+T Árv · F7 Eco",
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
