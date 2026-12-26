import std/[unittest, json, tables, math, os, times, strutils, algorithm]
import ../src/[screen_scanner, trade_client, item_parser, sell_valuator, campaign, win32, poe2_tactical, client_log, craft_inspector]

proc crc32(data: string): uint32 =
  result = 0xFFFFFFFF'u32
  for ch in data:
    var c = (result xor uint32(uint8(ch))) and 0xFF'u32
    for _ in 0 ..< 8:
      if (c and 1'u32) != 0'u32:
        c = (c shr 1) xor 0xEDB88320'u32
      else:
        c = c shr 1
    result = (result shr 8) xor c
  result = result xor 0xFFFFFFFF'u32

proc adler32(data: string): uint32 =
  var s1 = 1'u32
  var s2 = 0'u32
  for ch in data:
    s1 = (s1 + uint32(uint8(ch))) mod 65521'u32
    s2 = (s2 + s1) mod 65521'u32
  (s2 shl 16) or s1

proc putBeU32(s: var string, v: uint32) =
  s.add(char((v shr 24) and 0xFF'u32))
  s.add(char((v shr 16) and 0xFF'u32))
  s.add(char((v shr 8) and 0xFF'u32))
  s.add(char(v and 0xFF'u32))

proc makePngChunk(cType, data: string): string =
  putBeU32(result, uint32(data.len))
  result.add(cType)
  result.add(data)
  putBeU32(result, crc32(cType & data))

proc makeStoredZlib(raw: string): string =
  ## Constrói um stream zlib válido com blocos DEFLATE stored (tipo 0, sem deps externas).
  result.add('\x78')
  result.add('\x01')
  var pos = 0
  while pos < raw.len:
    let chunk = min(65535, raw.len - pos)
    let isLast = (pos + chunk == raw.len)
    result.add(if isLast: '\x01' else: '\x00')
    let nlen = uint16(not uint16(chunk))
    result.add(char(chunk and 0xFF))
    result.add(char((chunk shr 8) and 0xFF))
    result.add(char(nlen and 0xFF'u16))
    result.add(char((nlen shr 8) and 0xFF'u16))
    result.add(raw[pos ..< pos + chunk])
    pos += chunk
  putBeU32(result, adler32(raw))

proc buildSyntheticRgbaPng(w, h: int, rgba: seq[uint8]): string =
  var ihdr = ""
  putBeU32(ihdr, uint32(w))
  putBeU32(ihdr, uint32(h))
  ihdr.add('\x08') # 8-bit
  ihdr.add('\x06') # RGBA
  ihdr.add('\x00') # deflate
  ihdr.add('\x00') # filter
  ihdr.add('\x00') # non-interlaced
  var scan = ""
  for y in 0 ..< h:
    scan.add('\x00') # filter None
    for x in 0 ..< w * 4:
      scan.add(char(rgba[y * w * 4 + x]))
  let idat = makeStoredZlib(scan)
  "\x89PNG\r\n\x1a\n" &
    makePngChunk("IHDR", ihdr) &
    makePngChunk("IDAT", idat) &
    makePngChunk("IEND", "")

proc paintIconBox(buf: var seq[uint8], bw, bh, rx, ry, rw, rh: int, r, g, b: uint8, isBgra: bool) =
  for y in ry ..< ry + rh:
    for x in rx ..< rx + rw:
      if x < 0 or x >= bw or y < 0 or y >= bh: continue
      let cx = x - rx
      let cy = y - ry
      let stripe = ((cx + cy) div 4) mod 2 == 0
      let rr = if stripe: r else: uint8(r div 3)
      let gg = if stripe: g else: uint8(g div 3)
      let bb = if stripe: b else: uint8(b div 3)
      let o = (y * bw + x) * 4
      if isBgra:
        buf[o + 0] = bb; buf[o + 1] = gg; buf[o + 2] = rr; buf[o + 3] = 255'u8
      else:
        buf[o + 0] = rr; buf[o + 1] = gg; buf[o + 2] = bb; buf[o + 3] = 255'u8

suite "Clean-Room Screen Scanner & Trade2 PT-BR Suite":
  test "decodes pure-Nim RGBA PNG accurately":
    let w = 16
    let h = 16
    var px = newSeq[uint8](w * h * 4)
    paintIconBox(px, w, h, 0, 0, w, h, 220, 170, 50, isBgra = false)
    let png = buildSyntheticRgbaPng(w, h, px)
    let dec = decodePngRgba(png)
    check dec.ok
    check dec.w == w
    check dec.h == h
    check dec.rgba.len == px.len
    check dec.rgba[0] == px[0]
    check dec.rgba[1] == px[1]
    check dec.rgba[2] == px[2]
    check dec.rgba[3] == 255'u8

  test "computes proportional 12x5 inventory grid for 1080p, 1440p and 4K":
    let g1 = inventoryGridRect(1920, 1080)
    check g1.cols == 12 and g1.rows == 5
    check abs(g1.cellSize - 52.68) < 0.01
    check abs(g1.x - 1271.0) < 0.5
    check abs(g1.y - 590.0) < 0.5

    let g2 = inventoryGridRect(2560, 1440)
    check abs(g2.cellSize - (52.68 * 1440.0 / 1080.0)) < 0.01
    check abs(g2.x - (2560.0 - 649.0 * 1440.0 / 1080.0)) < 0.5

    let g3 = inventoryGridRect(3840, 2160)
    check abs(g3.cellSize - (52.68 * 2.0)) < 0.01
    check abs(g3.y - 1180.0) < 0.5

  test "matches synthetic inventory icons at (3,2) and (7,4) and marks highest value as best":
    let w = 1920
    let h = 1080
    var screen = newSeq[uint8](w * h * 4)
    let gr = inventoryGridRect(w, h)
    let cs = int(round(gr.cellSize))

    var exPx = newSeq[uint8](cs * cs * 4)
    paintIconBox(exPx, cs, cs, 0, 0, cs, cs, 210, 165, 65, isBgra = false)
    var divPx = newSeq[uint8](cs * cs * 4)
    paintIconBox(divPx, cs, cs, 0, 0, cs, cs, 60, 200, 235, isBgra = false)

    let sigs = @[
      IconSig(name: "Exalted Orb", id: "exalted", thumb: computeThumb16(exPx, cs, cs, 0, 0, cs, cs, isBgra = false)),
      IconSig(name: "Divine Orb", id: "divine", thumb: computeThumb16(divPx, cs, cs, 0, 0, cs, cs, isBgra = false))
    ]
    var prices = initTable[string, float]()
    prices["exalted orb"] = 1.0
    prices["divine orb"] = 300.0

    let x1 = int(round(gr.x + 3.0 * gr.cellSize))
    let y1 = int(round(gr.y + 2.0 * gr.cellSize))
    paintIconBox(screen, w, h, x1, y1, cs, cs, 210, 165, 65, isBgra = true)

    let x2 = int(round(gr.x + 7.0 * gr.cellSize))
    let y2 = int(round(gr.y + 4.0 * gr.cellSize))
    paintIconBox(screen, w, h, x2, y2, cs, cs, 60, 200, 235, isBgra = true)

    let labels = scanInventoryBgra(screen, w, h, sigs, prices, 300.0)
    check labels.len == 2
    var foundEx = false
    var foundDiv = false
    for l in labels:
      if l.name == "Exalted Orb":
        foundEx = true
        check l.col == 3 and l.row == 2
        check not l.best
      elif l.name == "Divine Orb":
        foundDiv = true
        check l.col == 7 and l.row == 4
        check l.best
    check foundEx and foundDiv

  test "maps Trade2 categories in EN and PT-BR":
    check trade2CategoryForItemClass("Quarterstaves") == "weapon.warstaff"
    check trade2CategoryForItemClass("Cajados de Combate") == "weapon.warstaff"
    check trade2CategoryForItemClass("Talismans") == "weapon.talisman"
    check trade2CategoryForItemClass("Talismãs") == "weapon.talisman"
    check trade2CategoryForItemClass("Flails") == "weapon.flail"
    check trade2CategoryForItemClass("Traps") == "weapon.trap"
    check trade2CategoryForItemClass("Bucklers") == "armour.buckler"
    check trade2CategoryForItemClass("Body Armours") == "armour.chest"
    check trade2CategoryForItemClass("Armaduras") == "armour.chest"
    check trade2CategoryForItemClass("Charms") == "charm"
    check trade2CategoryForItemClass("Tablets") == "tablet"

  test "parses PT-BR item mods and builds custom Trade2 query with 80% slider":
    let ptRaw = """Classe do Item: Anéis
Raridade: Raro
Banda do Caos
Anel de Ametista
--------
Requisitos:
Nível: 60
--------
+23% à Resistência ao Caos (implícito)
--------
+100 à Vida Máxima
+40% à Resistência ao Fogo
"""
    let item = parseItemText(ptRaw)
    check item.valid
    check item.lang == "pt"
    var statsPt = initTable[string, string]()
    statsPt[normalizeModKey("+#% à Resistência ao Caos (implícito)")] = "implicit.stat_2923486259"
    statsPt[normalizeModKey("+# à Vida Máxima")] = "explicit.stat_3299347043"
    statsPt[normalizeModKey("+#% à Resistência ao Fogo")] = "explicit.stat_3372524247"
    let emptyEn = initTable[string, string]()

    let mods = parseItemModsForCustomSearch(item, statsPt, emptyEn)
    check mods.len == 3
    check mods[0].statId == "implicit.stat_2923486259"
    check mods[1].statId == "explicit.stat_3299347043"
    check mods[2].statId == "explicit.stat_3372524247"
    let q = buildCustomTradeQuery(item, mods, 80)
    check q["query"]["filters"]["type_filters"]["filters"]["category"]["option"].getStr("") == "accessory.ring"
    let flt = q["query"]["stats"][0]["filters"]
    check flt.len == 3
    check flt[0]["value"]["min"].getInt(0) == 18 # floor(23 * 0.8) = 18
    check flt[1]["value"]["min"].getInt(0) == 80 # floor(100 * 0.8) = 80
    check flt[2]["value"]["min"].getInt(0) == 32 # floor(40 * 0.8) = 32

  test "accepts Forgemarks in sell_valuator categories":
    var it = ParsedItem(valid: true, rarity: irCurrency, name: "Iron Forgemark", baseType: "Iron Forgemark", itemClass: "Stackable Currency")
    let cats = inferNinjaCategories(it, it.name, it.baseType, it.itemClass)
    check "Forgemarks" in cats

  test "computes proportional 12x10 Ritual grid for 1080p, 1440p, ultrawide 3440x1440 and offsets":
    let g1 = ritualGridRect(1920, 1080)
    check g1.cols == 12 and g1.rows == 10
    check abs(g1.cellSize - 52.68) < 0.01
    check abs(g1.x - 307.0) < 0.5
    check abs(g1.y - 265.0) < 0.5

    let g1Off = ritualGridRect(1920, 1080, offX = 12, offY = -6)
    check abs(g1Off.x - 319.0) < 0.5
    check abs(g1Off.y - 259.0) < 0.5

    let g2 = ritualGridRect(2560, 1440)
    check abs(g2.cellSize - (52.68 * 1440.0 / 1080.0)) < 0.01
    check abs(g2.x - (307.0 * 1440.0 / 1080.0)) < 0.5
    check abs(g2.y - (265.0 * 1440.0 / 1080.0)) < 0.5

    # Ultrawide 3440x1440: 16:9 viewport width = 2560, left letterbox offset vpX = (3440-2560)/2 = 440
    let g3 = ritualGridRect(3440, 1440)
    check abs(g3.cellSize - g2.cellSize) < 0.01
    check abs(g3.x - (440.0 + g2.x)) < 0.5
    check abs(g3.y - g2.y) < 0.5

  test "matches synthetic Ritual reward icons and marks highest value Omen as best":
    let w = 1920
    let h = 1080
    var screen = newSeq[uint8](w * h * 4)
    let gr = ritualGridRect(w, h)
    let cs = int(round(gr.cellSize))

    var exPx = newSeq[uint8](cs * cs * 4)
    paintIconBox(exPx, cs, cs, 0, 0, cs, cs, 210, 165, 65, isBgra = false)
    var omenPx = newSeq[uint8](cs * cs * 4)
    paintIconBox(omenPx, cs, cs, 0, 0, cs, cs, 195, 70, 220, isBgra = false)

    let sigs = @[
      IconSig(name: "Exalted Orb", id: "exalted", thumb: computeThumb16(exPx, cs, cs, 0, 0, cs, cs, isBgra = false)),
      IconSig(name: "Omen of Whittling", id: "omen-of-whittling", thumb: computeThumb16(omenPx, cs, cs, 0, 0, cs, cs, isBgra = false))
    ]
    var prices = initTable[string, float]()
    prices["exalted orb"] = 1.0
    prices["omen of whittling"] = 480.0

    let x1 = int(round(gr.x + 1.0 * gr.cellSize))
    let y1 = int(round(gr.y + 0.0 * gr.cellSize))
    paintIconBox(screen, w, h, x1, y1, cs, cs, 210, 165, 65, isBgra = true)

    let x2 = int(round(gr.x + 4.0 * gr.cellSize))
    let y2 = int(round(gr.y + 2.0 * gr.cellSize))
    paintIconBox(screen, w, h, x2, y2, cs, cs, 195, 70, 220, isBgra = true)

    let labels = scanRitualBgra(screen, w, h, sigs, prices, 120.0)
    check labels.len == 2
    var foundEx = false
    var foundOmen = false
    for l in labels:
      if l.name == "Exalted Orb":
        foundEx = true
        check l.col == 1 and l.row == 0
        check not l.best
      elif l.name == "Omen of Whittling":
        foundOmen = true
        check l.col == 4 and l.row == 2
        check l.best
    check foundEx and foundOmen

  test "crops quest tracker below minimap and matches real YouTube Act 1 HUD lines with areas.json":
    let crop = questTrackerCropRect(1920, 1080)
    check crop.x >= 1400 and crop.y >= 240
    check crop.x + crop.w <= 1920
    check crop.y + crop.h <= 1080

    # Verify cropBgraRect preserves pixel data accurately
    var buf = newSeq[uint8](100 * 60 * 4)
    buf[(10 * 100 + 20) * 4 + 2] = 0xAB'u8
    let sub = cropBgraRect(buf, 100, 60, 20, 10, 30, 20)
    check sub.len == 30 * 20 * 4
    check sub[2] == 0xAB'u8

    let repoRoot = currentSourcePath().parentDir().parentDir().parentDir()
    let dataDir = repoRoot / "renderer" / "public" / "data"
    let camp = loadCampaignData(dataDir, repoRoot / "content" / "builds", "en")
    check camp.steps.len > 10

    var enTitles = initTable[string, string]()
    let enJson = parseJson(readFile(dataDir / "en" / "guide.json"))
    for k, v in enJson:
      let t = v{"title"}.getStr("")
      if t.len > 0:
        enTitles[k] = t

    let res = matchQuestLinesToSteps(@["Destroy the 3 obelisks and take the runes"], camp.steps, enTitles, 0, camp.areas)
    check res.ok
    check res.matchedStepId == "a1-07"
    check res.advanced
    check res.completedStepIds.len >= 2
    check "a1-01" in res.completedStepIds

    # Real YouTube Act 1 Quest Tracker lines (step_47_shot_1.png, multiple quests active simultaneously)
    let ytLines = @[
      "FINDING THE FORGE",
      "Travel to Ogham Village",
      "THE LOST LUTE",
      "Travel to Ogham Farmlands",
      "OMINOUS ALTARS",
      "THE TRAIL OF CORRUPTION",
      "Travel to Hunting Grounds"
    ]
    let resYt = matchQuestLinesToSteps(ytLines, camp.steps, enTitles, 0, camp.areas)
    check resYt.ok
    check resYt.matchedStepId.startsWith("a1-")
    check resYt.advanced

  test "analyzes PT-BR Waystones (tabletSlotsUnlocked), Precursor Tablets and updated Craft 2.0/Bosses":
    let wsPt = """Classe do Item: Pedras de Caminho
Raridade: Raro
Trilha do Terror
--------
Nível da Pedra de Caminho: 15
Raridade de Itens: +40%
Quantidade de Itens: +25%
Tamanho dos Grupos: +15%
--------
Os monstros refletem dano físico
+20% de chance de sangramento ao acertar
Os monstros têm 2 projéteis adicionais
Mod 4
Mod 5
Mod 6
"""
    let wsRes = analyzeWaystoneText(wsPt, "all")
    check wsRes["isWaystone"].getBool(false)
    check wsRes["tier"].getInt(0) == 15
    check wsRes["verdict"].getStr("") == "BRICK"
    check wsRes["tabletSlotsUnlocked"].getInt(0) == 3

    let wsShort = analyzeWaystoneText("Item Class: Waystone\n--------\nWaystone Tier: 10\n--------\n+10% pack size\n", "all")
    check wsShort["tabletSlotsUnlocked"].getInt(0) == 1

    let tabRaw = """Item Class: Tablet
Rarity: Magic
Ritual Precursor Tablet of Omen
--------
Uses Remaining: 10
--------
+15% Quantity of Items found in your Maps
+10% Monster Pack Size
Additional Omen offered in Ritual Altars
"""
    check isTabletText(tabRaw)
    let tabRes = analyzeTabletText(tabRaw)
    check tabRes["isTablet"].getBool(false)
    check tabRes["tabletType"].getStr("") == "Ritual"
    check tabRes["usesRemaining"].getInt(0) == 10
    check tabRes["verdict"].getStr("") == "PREMIUM"

    check bossAlertForArea("king_ritual")["hasAlert"].getBool(false)
    check bossAlertForArea("vaal_temple")["hasAlert"].getBool(false)
    check bossAlertForArea("abyss_pinnacle")["hasAlert"].getBool(false)
    let c2 = getCraft2GuideJson()
    check c2.hasKey("desecrated") and c2["desecrated"].len >= 2
    check c2.hasKey("expeditionVendors") and c2["expeditionVendors"].len == 4

  test "parses Client.txt Trade Whispers (EN/PT-BR), guild tags, stash coords and area join/leave":
    let wEn = parseLogLine("""2026/12/26 02:20:00 123456 c [INFO Client 99] @From <Exiles> BuyerGuy: Hi, I would like to buy your Dusk Band Amethyst Ring listed for 2 divine in Conquerors of Wraeclast (stash tab "Trade1"; position: left 7, top 3)""")
    check wEn.kind == leWhisperIn
    check wEn.character == "BuyerGuy"
    check wEn.tradeItem == "Dusk Band Amethyst Ring"
    check wEn.tradePrice == "2 divine"
    check wEn.tradeLeague == "Conquerors of Wraeclast"
    check wEn.stashTab == "Trade1"
    check wEn.stashLeft == 7 and wEn.stashTop == 3

    let wPt = parseLogLine("""2026/12/26 02:21:00 123456 c [INFO Client 99] @From CompradorBR: Olá, eu gostaria de comprar o seu item Anel do Caos listado por 45 exalted na liga Standard (aba do baú "Venda"; posição: esquerda 2, topo 9)""")
    check wPt.kind == leWhisperIn
    check wPt.character == "CompradorBR"
    check wPt.tradeItem == "Anel do Caos"
    check wPt.tradePrice == "45 exalted"
    check wPt.stashTab == "Venda"
    check wPt.stashLeft == 2 and wPt.stashTop == 9

    let wOut = parseLogLine("""2026/12/26 02:22:00 123456 c [INFO Client 99] @To SellerOne: ty""")
    check wOut.kind == leWhisperOut and wOut.character == "SellerOne"

    let jEn = parseLogLine("""2026/12/26 02:23:00 123456 c [INFO Client 99] : BuyerGuy has joined the area.""")
    check jEn.kind == leAreaJoin and jEn.character == "BuyerGuy"

    let lPt = parseLogLine("""2026/12/26 02:24:00 123456 c [INFO Client 99] : CompradorBR saiu da área.""")
    check lPt.kind == leAreaLeave and lPt.character == "CompradorBR"

  test "inspects rare Ring tiers, open P/S and exact Omen of Whittling target using real craft/Rings.json":
    let repoRoot = currentSourcePath().parentDir().parentDir().parentDir()
    let ringRaw = """Item Class: Rings
Rarity: Rare
Storm Coil
Amethyst Ring
--------
Item Level: 75
--------
+20% to Chaos Resistance (implicit)
--------
+110 to maximum Life
+42% to Fire Resistance
+7 to Strength
"""
    let it = parseItemText(ringRaw)
    check it.valid
    let res = inspectItemCraft(it, repoRoot)
    check res.ok
    check res.slug == "Rings"
    check res.prefixes == 1 and res.suffixes == 2
    check res.openPrefixes == 2 and res.openSuffixes == 1
    check res.whittlingIdx >= 0
    check res.mods[res.whittlingIdx].fam == "Strength" # lvl 1 lowest!
    check res.mods[res.whittlingIdx].lvl == 1

    # Full scan of all 60 real craft/*.json pools
    let pools = loadAllCraftPools(repoRoot)
    echo "    [METRIC] craft_pools indexed=", pools.indexed, " loaded=", pools.loaded, " total_mods=", pools.totalMods
    check pools.indexed == 60 and pools.loaded == 60 and pools.totalMods > 1000

    # Whittling tie detection (2 lvl-1 mods)
    let tieRaw = """
Item Class: Rings
Rarity: Rare
Twin Band
Iron Ring
--------
Item Level: 75
--------
+7 to Strength
+7 to Dexterity
"""
    let tieRes = inspectItemCraft(parseItemText(tieRaw), repoRoot)
    check tieRes.ok and tieRes.whittlingTie and "empate" in tieRes.whittlingNote

    # Magic item (1P/1S -> 2P/2S open)
    let magRaw = """
Item Class: Rings
Rarity: Magic
Vital Ring of Strength
Iron Ring
--------
Item Level: 75
--------
+110 to maximum Life
+7 to Strength
"""
    let magRes = inspectItemCraft(parseItemText(magRaw), repoRoot)
    check magRes.ok and magRes.prefixes == 1 and magRes.suffixes == 1
    check magRes.openPrefixes == 2 and magRes.openSuffixes == 2

    # Full rare (3P/3S -> 0 open)
    let fullRaw = """
Item Class: Rings
Rarity: Rare
Full Coil
Amethyst Ring
--------
Item Level: 82
--------
+110 to maximum Life
+70 to maximum Mana
+45 to Evasion Rating
+42% to Fire Resistance
+42% to Cold Resistance
+7 to Strength
"""
    let fullRes = inspectItemCraft(parseItemText(fullRaw), repoRoot)
    check fullRes.ok and fullRes.prefixes == 3 and fullRes.suffixes == 3
    check fullRes.openPrefixes == 0 and fullRes.openSuffixes == 0
    check "cheio" in fullRes.craftTip

    # Non-craftable currency / normal without explicits
    let curItem = ParsedItem(valid: true, rarity: irCurrency, itemClass: "Stackable Currency", name: "Exalted Orb", explicits: @[])
    check not inspectItemCraft(curItem, repoRoot).ok
    let normItem = ParsedItem(valid: true, rarity: irNormal, itemClass: "Rings", baseType: "Iron Ring", explicits: @[])
    check not inspectItemCraft(normItem, repoRoot).ok

  test "loads all 143 Atlas maps, new 1.0 Pinnacles, Div/h snapshots, Tactical OCR badges and PT-BR quests":
    let repoRoot = currentSourcePath().parentDir().parentDir().parentDir()
    loadAtlasMaps(repoRoot)
    check atlasMapCount() == 143
    let m1 = bossAlertForArea("alpineridge", repoRoot)
    check m1["hasAlert"].getBool(false) and "beira" in m1["bossName"].getStr("").toLowerAscii()
    let m2 = bossAlertForArea("augury", repoRoot)
    check m2["hasAlert"].getBool(false) and "uxmal" in m2["bossName"].getStr("").toLowerAscii()
    for pPair in [
      ("stone_citadel", "doryani"),
      ("copper_citadel", "jamanra"),
      ("iron_citadel", "geonor"),
      ("tangmazu", "tangmazu"),
      ("kulemak", "kulemak"),
      ("zarokh", "zarokh"),
      ("trialmaster", "trialmaster")
    ]:
      let pa = bossAlertForArea(pPair[0], repoRoot)
      check pa["hasAlert"].getBool(false)
      check pa["threatLevel"].getStr("") == "PINNACLE"
      check pPair[1] in pa["bossName"].getStr("").toLowerAscii()

    var tel = initTelemetry(1_000'u64)
    tel.onArea("g_map1", "Alpine Ridge", 79, false, 1_000'u64)
    tel.recordLootSnapshot(100.0) # baseline -> totalLootEx stays 0.0
    tel.onArea("g_town", "Hideout", 79, true, 1_801_000'u64) # 30 min
    tel.recordLootSnapshot(340.0) # +240 Ex delta
    let tj = tel.toJson(3_601_000'u64, divRate = 120.0) # 1h total
    check abs(tj["totalLootEx"].getFloat(0.0) - 240.0) < 0.01
    check abs(tj["divPerHour"].getFloat(0.0) - 2.00) < 0.05
    # Stash clears inventory to 0 -> next pickup adds +60 Ex cleanly
    tel.recordLootSnapshot(0.0)
    tel.recordLootSnapshot(60.0)
    let tj2 = tel.toJson(3_601_000'u64, divRate = 120.0)
    check abs(tj2["totalLootEx"].getFloat(0.0) - 300.0) < 0.01
    check abs(tj2["divPerHour"].getFloat(0.0) - 2.50) < 0.05

    let tac = matchTacticalOcrLines(@[
      OcrLineBox(text: "Hare Foot", x: 10, y: 10, w: 80, h: 20),
      OcrLineBox(text: "Glass Shard", x: 100, y: 10, w: 80, h: 20),
      OcrLineBox(text: "Monsters are Immune to Fire", x: 200, y: 10, w: 180, h: 20),
      OcrLineBox(text: "Stalking Shade", x: 10, y: 40, w: 100, h: 20),
    ])
    check tac.len == 4
    check tac[0].tone == "good" and tac[0].category == "sekhemas"
    check tac[1].tone == "danger" and tac[1].category == "sekhemas"
    check tac[2].tone == "danger" and tac[2].category == "expedition"
    check tac[3].tone == "danger" and tac[3].category == "chaos"

    # PT-BR quest matching via quests.json aliases
    let dataDir = repoRoot / "renderer" / "public" / "data"
    let camp = loadCampaignData(dataDir, repoRoot / "content" / "builds", "en")
    var enTitles = initTable[string, string]()
    for k, v in parseJson(readFile(dataDir / "en" / "guide.json")):
      let t = v{"title"}.getStr("")
      if t.len > 0: enTitles[k] = t
    var ptAliases = initTable[string, string]()
    for q in parseJson(readFile(dataDir / "quests.json"))["quests"]:
      let en = q{"name"}.getStr("").strip()
      let pt = q{"namePt"}.getStr("").strip().toLowerAscii()
      if en.len > 0 and pt.len >= 5: ptAliases[pt] = en
    let qPt = matchQuestLinesToSteps(@["Chegando em Clearfell"], camp.steps, enTitles, 0, camp.areas, ptAliases)
    check qPt.ok and qPt.matchedStepId == "a1-02"

  test "applies ilvl.min filter for white bases and Wombgifts and supports online status":
    let whiteBase = ParsedItem(
      valid: true, lang: "en", rarity: irNormal,
      itemClass: "Rings", name: "Breach Ring", baseType: "Breach Ring", itemLevel: 82
    )
    let wombgift = ParsedItem(
      valid: true, lang: "en", rarity: irRare,
      itemClass: "Wombgift", name: "Ancient Wombgift", baseType: "Ancient Wombgift", itemLevel: 79
    )
    let normalRare = ParsedItem(
      valid: true, lang: "en", rarity: irRare,
      itemClass: "Rings", name: "Blight Band", baseType: "Amethyst Ring", itemLevel: 82
    )
    let whiteCurrency = ParsedItem(
      valid: true, lang: "en", rarity: irNormal,
      itemClass: "Stackable Currency", name: "Exalted Orb", baseType: "Exalted Orb", itemLevel: 82
    )
    check needsIlvlMinFilter(whiteBase)
    check needsIlvlMinFilter(wombgift)
    check not needsIlvlMinFilter(normalRare)
    check not needsIlvlMinFilter(whiteCurrency)

    let qWhite = buildTradeQuery(whiteBase, statusOption = "securable")
    check qWhite["query"]["status"]["option"].getStr("") == "securable"
    check qWhite["query"]["filters"]["misc_filters"]["filters"]["ilvl"]["min"].getInt(0) == 82

    let qWombOnline = buildTradeQuery(wombgift, statusOption = "online")
    check qWombOnline["query"]["status"]["option"].getStr("") == "online"
    check qWombOnline["query"]["filters"]["misc_filters"]["filters"]["ilvl"]["min"].getInt(0) == 79

    let qRare = buildCustomTradeQuery(normalRare, @[], 80, statusOption = "online")
    check qRare["query"]["status"]["option"].getStr("") == "online"
    check not (qRare["query"].hasKey("filters") and qRare["query"]["filters"].hasKey("misc_filters"))

  test "auto-dismisses overlay on cursor travel or timeout, respecting grace, pin and hover":
    # Inside grace window -> never dismiss
    check not shouldAutoDismissOverlay(1000'u64, 1500'u64, 500, 500, 900, 900, false, false)
    # Pinned -> never dismiss even past timeout & far cursor
    check not shouldAutoDismissOverlay(1000'u64, 20000'u64, 500, 500, 1200, 900, true, false)
    # Cursor hovering interactive UI -> never dismiss
    check not shouldAutoDismissOverlay(1000'u64, 20000'u64, 500, 500, 1200, 900, false, true)
    # Small jitter past grace window -> keep open
    check not shouldAutoDismissOverlay(1000'u64, 3000'u64, 500, 500, 560, 540, false, false)
    # Large cursor movement past grace window -> dismiss
    check shouldAutoDismissOverlay(1000'u64, 3000'u64, 500, 500, 680, 520, false, false)
    # Idle timeout reached -> dismiss
    check shouldAutoDismissOverlay(1000'u64, 10500'u64, 500, 500, 500, 500, false, false)

  test "executes securable -> online fallback with RateGate and estimatePrice in checkItemPrice and searchCustomTrade":
    var calls: seq[string] = @[]
    var statusesSeen: seq[string] = @[]
    tradeGate = RateGate(rules: @[RateRule(maxHits: 10, periodSec: 10)])
    tradeHttpOverride = proc(meth, host, path, headers, body: string, timeoutMs: int32): HttpResponse =
      calls.add(meth & " " & path)
      if meth == "POST":
        let j = parseJson(body)
        let stOpt = j["query"]["status"]["option"].getStr("")
        statusesSeen.add(stOpt)
        if stOpt == "securable":
          return HttpResponse(statusCode: 200, body: """{"id":"sec0","total":0,"result":[]}""")
        return HttpResponse(statusCode: 200, body: """{"id":"onl1","total":6,"result":["a1","a2","a3","a4","a5","a6"]}""")
      # GET fetch: include 1 bait listing (5 ex) + 5 cluster listings (40-45 ex)
      return HttpResponse(statusCode: 200, body: """{"result":[
        {"listing":{"price":{"amount":5,"currency":"exalted"},"account":{"name":"bait"}}},
        {"listing":{"price":{"amount":40,"currency":"exalted"},"account":{"name":"s1"}}},
        {"listing":{"price":{"amount":41,"currency":"exalted"},"account":{"name":"s2"}}},
        {"listing":{"price":{"amount":42,"currency":"exalted"},"account":{"name":"s3"}}},
        {"listing":{"price":{"amount":43,"currency":"exalted"},"account":{"name":"s4"}}},
        {"listing":{"price":{"amount":44,"currency":"exalted"},"account":{"name":"s5"}}}
      ]}""")
    defer:
      tradeHttpOverride = nil

    let item = ParsedItem(
      valid: true, lang: "en", rarity: irNormal,
      itemClass: "Rings", name: "Breach Ring", baseType: "Breach Ring", itemLevel: 84
    )
    let pr = checkItemPrice(item, "Standard", "en")
    check pr.ok
    check pr.usedFallbackOnline
    check statusesSeen == @["securable", "online"]
    check pr.totalHits == 6
    check pr.estimate.ok
    check pr.estimate.medianEx >= 40.0 and pr.estimate.medianEx <= 44.0
    check "venda presencial" in pr.summary
    check tradeGate.rules[0].hitsMs.len == 3 # securable + online + fetch

    # Now test searchCustomTrade fallback + estimatePrice
    calls.setLen(0)
    statusesSeen.setLen(0)
    let sr = searchCustomTrade(item, @[], 80, "Standard", "")
    check sr.ok
    check sr.usedFallbackOnline
    check statusesSeen == @["securable", "online"]
    check sr.estimate.ok
    check sr.estimate.medianEx >= 40.0 and sr.estimate.medianEx <= 44.0
    check "venda presencial" in sr.summary
    check "mediana" in sr.summary
    check tradeGate.rules[0].hitsMs.len == 6

  test "runs real Windows.Media.Ocr.OcrEngine one-shot on synthetic GDI text and handles blank gracefully":
    proc testTextOutW(hdc: HDC, x, y: int32, lpString: WideCString, c: int32): int32 {.importc: "TextOutW", stdcall, dynlib: "gdi32".}
    const W = 640
    const H = 120
    var bmi: BITMAPINFO
    bmi.bmiHeader.biSize = DWORD(sizeof(BITMAPINFOHEADER))
    bmi.bmiHeader.biWidth = W
    bmi.bmiHeader.biHeight = -H # top-down
    bmi.bmiHeader.biPlanes = 1
    bmi.bmiHeader.biBitCount = 32
    bmi.bmiHeader.biCompression = BI_RGB
    let scrDc = GetDC(nil)
    check scrDc != nil
    let memDc = CreateCompatibleDC(scrDc)
    let dib = CreateCompatibleBitmap(scrDc, W, H)
    check memDc != nil and dib != nil
    let oldBmp = SelectObject(memDc, dib)
    let font = CreateFontW(-36, 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 4, 0, newWideCString("Segoe UI"))
    let oldFont = SelectObject(memDc, font)
    discard SetBkMode(memDc, TRANSPARENT_BK)
    discard SetTextColor(memDc, rgb(255'u8, 255'u8, 255'u8))
    var rc = RECT(left: 0, top: 0, right: W, bottom: H)
    let bgBrush = CreateSolidBrush(rgb(0'u8, 0'u8, 0'u8))
    discard FillRect(memDc, addr rc, bgBrush)
    let txt = newWideCString("Destroy the 3 obelisks")
    discard testTextOutW(memDc, 24, 38, txt, 22)
    var bgra = newSeq[uint8](W * H * 4)
    let gotLines = GetDIBits(memDc, dib, 0'u32, UINT(H), addr bgra[0], addr bmi, DIB_RGB_COLORS)
    discard SelectObject(memDc, oldFont)
    discard DeleteObject(font)
    discard DeleteObject(bgBrush)
    discard SelectObject(memDc, oldBmp)
    discard DeleteObject(dib)
    discard DeleteDC(memDc)
    discard ReleaseDC(nil, scrDc)
    check gotLines == H

    # Ensure alpha channel is opaque (255) for WinRT SoftwareBitmap decoder
    for i in 0 ..< W * H:
      bgra[i * 4 + 3] = 255'u8

    let t0 = epochTime()
    let lines = runWindowsOcrLines(bgra, W, H, 10, 20)
    let ocrMs = (epochTime() - t0) * 1000.0
    var joined = ""
    for ln in lines:
      joined.add(ln.text.toLowerAscii() & " ")
    echo "    [METRIC] real_winrt_ocr_ms=", formatFloat(ocrMs, ffDecimal, 1), " lines=", lines.len, " text=", joined.strip()
    check lines.len >= 1
    check "obelisks" in joined or "destroy" in joined
    check lines[0].x >= 10 and lines[0].y >= 20

    # Blank image must return empty cleanly (no crash) + verify temp files removed
    let blank = newSeq[uint8](W * H * 4)
    let blankLines = runWindowsOcrLines(blank, W, H, 0, 0)
    check blankLines.len == 0
    check not fileExists(getTempDir() / "gde_ocr_crop.bmp")
    check not fileExists(getTempDir() / "gde_ocr_run.ps1")

    # Translucent dark-gray HUD simulation through preprocessBgraForOcr(scale=2)
    let scrDc3 = GetDC(nil)
    let memDc3 = CreateCompatibleDC(scrDc3)
    let dib3 = CreateCompatibleBitmap(scrDc3, 420, 72)
    let oldBmp3 = SelectObject(memDc3, dib3)
    let font3 = CreateFontW(-20, 0, 0, 0, 600, 0, 0, 0, 1, 0, 0, 4, 0, newWideCString("Segoe UI"))
    let oldFont3 = SelectObject(memDc3, font3)
    discard SetBkMode(memDc3, TRANSPARENT_BK)
    discard SetTextColor(memDc3, rgb(225'u8, 200'u8, 140'u8)) # muted gold HUD text
    let bgBrush3 = CreateSolidBrush(rgb(42'u8, 40'u8, 38'u8))   # translucent dark HUD bg
    var rc3 = RECT(left: 0, top: 0, right: 420, bottom: 72)
    discard FillRect(memDc3, addr rc3, bgBrush3)
    let hudTxt = newWideCString("Travel to Ogham Village")
    discard testTextOutW(memDc3, 18, 24, hudTxt, 23)
    var bmi3 = bmi
    bmi3.bmiHeader.biWidth = 420
    bmi3.bmiHeader.biHeight = -72
    var bgraHud = newSeq[uint8](420 * 72 * 4)
    discard GetDIBits(memDc3, dib3, 0'u32, 72'u32, addr bgraHud[0], addr bmi3, DIB_RGB_COLORS)
    discard SelectObject(memDc3, oldFont3)
    discard DeleteObject(font3)
    discard DeleteObject(bgBrush3)
    discard SelectObject(memDc3, oldBmp3)
    discard DeleteObject(dib3)
    discard DeleteDC(memDc3)
    discard ReleaseDC(nil, scrDc3)
    let prepHud = preprocessBgraForOcr(bgraHud, 420, 72, scale = 2)
    check prepHud.w == 840 and prepHud.h == 144
    let tHud0 = epochTime()
    let hudLines = runWindowsOcrLines(prepHud.bgra, prepHud.w, prepHud.h, 0, 0)
    let hudMs = (epochTime() - tHud0) * 1000.0
    var hudJoined = ""
    for ln in hudLines: hudJoined.add(ln.text.toLowerAscii() & " ")
    echo "    [METRIC] real_winrt_ocr_hud2x_ms=", formatFloat(hudMs, ffDecimal, 1), " lines=", hudLines.len, " text=", hudJoined.strip()
    check hudLines.len >= 1
    check "ogham" in hudJoined or "village" in hudJoined

    # PT-BR accented text UTF-8 round-trip via Windows.Media.Ocr.OcrEngine
    let scrDc2 = GetDC(nil)
    let memDc2 = CreateCompatibleDC(scrDc2)
    let dib2 = CreateCompatibleBitmap(scrDc2, W, H)
    let oldBmp2 = SelectObject(memDc2, dib2)
    let font2 = CreateFontW(-36, 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 4, 0, newWideCString("Segoe UI"))
    let oldFont2 = SelectObject(memDc2, font2)
    discard SetBkMode(memDc2, TRANSPARENT_BK)
    discard SetTextColor(memDc2, rgb(255'u8, 255'u8, 255'u8))
    let bgBrush2 = CreateSolidBrush(rgb(0'u8, 0'u8, 0'u8))
    var rc2 = RECT(left: 0, top: 0, right: W, bottom: H)
    discard FillRect(memDc2, addr rc2, bgBrush2)
    let ptStr = "Resistência ao Caos"
    let ptWide = newWideCString(ptStr)
    var ptLen = 0
    while uint16(ptWide[ptLen]) != 0'u16: inc ptLen
    discard testTextOutW(memDc2, 24, 38, ptWide, int32(ptLen))
    var bgraPt = newSeq[uint8](W * H * 4)
    discard GetDIBits(memDc2, dib2, 0'u32, UINT(H), addr bgraPt[0], addr bmi, DIB_RGB_COLORS)
    discard SelectObject(memDc2, oldFont2)
    discard DeleteObject(font2)
    discard DeleteObject(bgBrush2)
    discard SelectObject(memDc2, oldBmp2)
    discard DeleteObject(dib2)
    discard DeleteDC(memDc2)
    discard ReleaseDC(nil, scrDc2)
    let tPt0 = epochTime()
    let ptLines = runWindowsOcrLines(bgraPt, W, H, 0, 0)
    let ptMs = (epochTime() - tPt0) * 1000.0
    var ptJoined = ""
    for ln in ptLines:
      ptJoined.add(ln.text & " ")
    echo "    [METRIC] real_winrt_ocr_pt_ms=", formatFloat(ptMs, ffDecimal, 1), " lines=", ptLines.len, " text=", ptJoined.strip()
    check ptLines.len >= 1
    check "Resist" in ptJoined and "Caos" in ptJoined

    # Micro-benchmark (N=20) on pure-Nim scanners (no GPU, no external process)
    var benchScreen = newSeq[uint8](1920 * 1080 * 4)
    let grInv = inventoryGridRect(1920, 1080)
    let grRit = ritualGridRect(1920, 1080)
    let bcs = int(round(grInv.cellSize))
    var bIcon = newSeq[uint8](bcs * bcs * 4)
    paintIconBox(bIcon, bcs, bcs, 0, 0, bcs, bcs, 210, 165, 65, isBgra = false)
    paintIconBox(benchScreen, 1920, 1080, int(round(grInv.x)), int(round(grInv.y)), bcs, bcs, 210, 165, 65, isBgra = true)
    paintIconBox(benchScreen, 1920, 1080, int(round(grRit.x)), int(round(grRit.y)), bcs, bcs, 210, 165, 65, isBgra = true)
    let benchSigs = @[IconSig(name: "Exalted Orb", id: "exalted", thumb: computeThumb16(bIcon, bcs, bcs, 0, 0, bcs, bcs, isBgra = false))]
    var benchPrices = initTable[string, float]()
    benchPrices["exalted orb"] = 1.0
    var tsInv, tsRit: seq[float] = @[]
    for _ in 0 ..< 20:
      let t1 = epochTime()
      discard scanInventoryBgra(benchScreen, 1920, 1080, benchSigs, benchPrices, 120.0)
      tsInv.add((epochTime() - t1) * 1000.0)
      let t2 = epochTime()
      discard scanRitualBgra(benchScreen, 1920, 1080, benchSigs, benchPrices, 120.0)
      tsRit.add((epochTime() - t2) * 1000.0)
    tsInv.sort(); tsRit.sort()
    var sumInv = 0.0; var sumRit = 0.0
    for v in tsInv: sumInv += v
    for v in tsRit: sumRit += v
    echo "    [METRIC] scan_inv_ms mean=", formatFloat(sumInv / 20.0, ffDecimal, 3),
         " p99=", formatFloat(tsInv[19], ffDecimal, 3),
         " max=", formatFloat(tsInv[19], ffDecimal, 3),
         " scan_rit_ms mean=", formatFloat(sumRit / 20.0, ffDecimal, 3),
         " p99=", formatFloat(tsRit[19], ffDecimal, 3),
         " max=", formatFloat(tsRit[19], ffDecimal, 3)

  test "ecosystem best practices: stashCellScreenRect, Weapon DPS + Pseudo EleRes, Sekhemas rooms and CSV export":
    # 1. Stash cell locator (12x12 vs 24x24 Quad, 1080p/1440p/ultrawide 3440x1440, clamp/invalid)
    check not stashCellScreenRect(1920, 1080, 0, 1).ok
    let s1440 = stashCellScreenRect(2560, 1440, 1, 1, quad = false)
    let q1440 = stashCellScreenRect(2560, 1440, 1, 1, quad = true)
    check s1440.ok and q1440.ok
    check abs(s1440.w - q1440.w * 2.0) < 0.01
    check abs(s1440.x - 21.0) < 0.01 and abs(s1440.y - 170.0) < 0.01
    let sUw = stashCellScreenRect(3440, 1440, 12, 12, quad = false)
    check sUw.ok and sUw.x > 440.0 # ultrawide pillarbox offset (3440 - 2560)/2 = 440
    let sClamp = stashCellScreenRect(1920, 1080, 99, 99, quad = false)
    check sClamp.ok and sClamp.x > 0.0

    # 2. Weapon DPS + Pseudo Ele Res + equipment_filters query (EN & PT-BR)
    let bowRaw = """
Item Class: Bows
Rarity: Rare
Storm Bite
Dualstring Bow
--------
Physical Damage: 100-200 (augmented)
Elemental Damage: 30-70 (augmented)
Attacks per Second: 1.50 (augmented)
--------
Item Level: 78
--------
+40% to Fire Resistance
+35% to Cold Resistance
+12% to all Elemental Resistances
+22% to Chaos Resistance
+95 to maximum Life
+35 to Spirit
"""
    let bow = parseItemText(bowRaw)
    let qs = summarizeItemQuickStats(bow)
    check abs(qs.physDps - 225.0) < 0.5
    check abs(qs.eleDps - 75.0) < 0.5
    check abs(qs.totalDps - 300.0) < 0.5
    check qs.totalEleRes == 111 # 40 + 35 + 12*3
    check qs.chaosRes == 22 and qs.maxLife == 95 and qs.spirit == 35
    check "DPS 300" in qs.label and "EleRes 111%" in qs.label

    let ptRing = parseItemText("""
Classe do Item: Anéis
Raridade: Raro
Anel do Vento
Anel de Ametista
--------
Nível do Item: 75
--------
+30% de Resistência a Fogo
+25% de Resistência a Raio
+10% a todas as Resistências Elementais
""")
    let ptQs = summarizeItemQuickStats(ptRing)
    check ptQs.totalEleRes == 85 # 30 + 25 + 10*3

    var emptyStats = initTable[string, string]()
    var synMods = parseItemModsForCustomSearch(bow, emptyStats, emptyStats)
    var foundDps = false; var foundPseudo = false
    for i in 0 ..< synMods.len:
      if synMods[i].statId == "__equip_dps":
        synMods[i].enabled = true
        foundDps = true
      elif synMods[i].statId == "pseudo.pseudo_total_elemental_resistance":
        synMods[i].enabled = true
        foundPseudo = true
    check foundDps and foundPseudo
    let qDps = buildCustomTradeQuery(bow, synMods, 80)
    check qDps["query"]["filters"]["equipment_filters"]["filters"]["dps"]["min"].getInt() == 240
    var hasPseudoId = false
    for f in qDps["query"]["stats"][0]["filters"]:
      if f["id"].getStr("") == "pseudo.pseudo_total_elemental_resistance":
        hasPseudoId = true
        check f["value"]["min"].getInt() == 88 # floor(111 * 0.8)
    check hasPseudoId

    # 3. Sekhemas room planner OCR rules
    let rooms = matchTacticalOcrLines(@[
      OcrLineBox(text: "Merchant", x: 10, y: 10, w: 60, h: 16),
      OcrLineBox(text: "Sacred Water Fountain", x: 80, y: 10, w: 120, h: 16),
      OcrLineBox(text: "Gauntlet", x: 10, y: 40, w: 60, h: 16),
      OcrLineBox(text: "Pledge to Balbala", x: 80, y: 40, w: 100, h: 16),
    ])
    check rooms.len == 4
    check rooms[0].category == "sekhemas-room" and rooms[0].tone == "good"
    check rooms[1].category == "sekhemas-room" and rooms[1].tone == "good"
    check rooms[2].category == "sekhemas-room" and rooms[2].tone == "warn"
    check rooms[3].category == "sekhemas-room" and rooms[3].tone == "warn"

    # 4. CSV export escaping
    var tel = initTelemetry(1_000'u64)
    tel.onArea("g_map1", "Ridge, \"North\"", 79, false, 1_000'u64)
    tel.onArea("g_town", "Hideout", 79, true, 61_000'u64)
    let csv = telemetryHistoryCsv(tel)
    check csv.startsWith("area_id,name,level,duration_sec,deaths,is_town,loot_ex\n")
    check "\"Ridge, \"\"North\"\"\"" in csv
    check ",60.0,0,false" in csv
