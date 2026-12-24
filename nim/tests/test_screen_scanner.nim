import std/[unittest, json, tables, math]
import ../src/[screen_scanner, trade_client, item_parser, sell_valuator]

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
