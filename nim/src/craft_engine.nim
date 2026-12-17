## PoE 2 1.0 Craft Simulator Engine using official renderer/public/data/craft/*.json pools.

import std/[os, json, strutils, random, algorithm]
import item_parser

type
  CraftModDef* = object
    id*: string
    fam*: string
    gen*: int        ## 1 = prefix, 2 = suffix
    lvl*: int
    weight*: int
    textEn*: string
    textPt*: string
    nameEn*: string
    namePt*: string
    isDesecrated*: bool

  CraftCategory* = object
    slug*: string
    title*: string
    kind*: string
    filePath*: string

  CraftPool* = object
    slug*: string
    kind*: string
    title*: string
    bases*: seq[string]
    mods*: seq[CraftModDef]
    desecrated*: seq[CraftModDef]

  CraftedMod* = object
    def*: CraftModDef
    fractured*: bool
    desecrated*: bool

  CraftOmen* = enum
    omenNone = "Nenhum"
    omenSinistral = "Sinistral (Prefixo)"
    omenDextral = "Dextral (Sufixo)"

  CraftItemState* = object
    baseName*: string
    itemLevel*: int
    rarity*: ItemRarity
    mods*: seq[CraftedMod]
    omen*: CraftOmen
    lastAction*: string
    history*: seq[string]

proc jStr(n: JsonNode, k: string, def = ""): string =
  if n != nil and n.kind == JObject and n.hasKey(k) and n[k].kind == JString:
    return n[k].getStr(def)
  def

proc jInt(n: JsonNode, k: string, def = 0): int =
  if n != nil and n.kind == JObject and n.hasKey(k) and n[k].kind in {JInt, JFloat}:
    return n[k].getInt(def)
  def

proc listCraftCategories*(dataDir, lang: string): seq[CraftCategory] =
  let cdir = dataDir / "craft"
  if not dirExists(cdir): return @[]
  var files: seq[string]
  for kind, path in walkDir(cdir):
    if kind == pcFile and path.endsWith(".json"):
      files.add(path)
  files.sort()
  for fp in files:
    let slug = changeFileExt(extractFilename(fp), "")
    var title = slug.replace("_", " ")
    var kindStr = ""
    try:
      let node = parseFile(fp)
      kindStr = jStr(node, "kind")
      if node.hasKey("title") and node["title"].kind == JObject:
        title = jStr(node["title"], if lang == "en": "en" else: "pt", title)
    except CatchableError:
      discard
    result.add(CraftCategory(slug: slug, title: title, kind: kindStr, filePath: fp))

proc parseModNode(m: JsonNode, desec = false): CraftModDef =
  let nm = if m.hasKey("name") and m["name"].kind == JObject: m["name"] else: newJNull()
  CraftModDef(
    id: jStr(m, "id"),
    fam: jStr(m, "fam"),
    gen: jInt(m, "gen", 1),
    lvl: jInt(m, "lvl", 1),
    weight: max(1, jInt(m, "w", 100)),
    textEn: jStr(m, "en"),
    textPt: jStr(m, "pt"),
    nameEn: jStr(nm, "en"),
    namePt: jStr(nm, "pt"),
    isDesecrated: desec,
  )

proc loadCraftPool*(dataDir, slug, lang: string): CraftPool =
  let fp = dataDir / "craft" / (slug & ".json")
  if not fileExists(fp): return
  try:
    let node = parseFile(fp)
    result.slug = jStr(node, "slug", slug)
    result.kind = jStr(node, "kind")
    if node.hasKey("title") and node["title"].kind == JObject:
      result.title = jStr(node["title"], if lang == "en": "en" else: "pt", slug)
    if node.hasKey("bases") and node["bases"].kind == JArray:
      for b in node["bases"]:
        let bn = if lang == "en": jStr(b, "name") else: jStr(b, "pt", jStr(b, "name"))
        if bn.len > 0: result.bases.add(bn)
    if node.hasKey("mods") and node["mods"].kind == JArray:
      for m in node["mods"]:
        result.mods.add(parseModNode(m, false))
    if node.hasKey("desecrated") and node["desecrated"].kind == JArray:
      for m in node["desecrated"]:
        result.desecrated.add(parseModNode(m, true))
  except CatchableError:
    discard

proc modText*(m: CraftModDef, lang: string): string =
  if lang == "pt" and m.textPt.len > 0: m.textPt
  elif m.textEn.len > 0: m.textEn
  else: m.textPt

proc prefixCount*(st: CraftItemState): int =
  for m in st.mods:
    if m.def.gen == 1: inc result

proc suffixCount*(st: CraftItemState): int =
  for m in st.mods:
    if m.def.gen == 2: inc result

proc maxAffixesPerSide(rarity: ItemRarity): int =
  case rarity
  of irMagic: 1
  of irRare: 3
  else: 0

proc hasFamily(st: CraftItemState, fam: string): bool =
  if fam.len == 0: return false
  for m in st.mods:
    if m.def.fam == fam: return true
  false

proc rollWeightedMod(st: CraftItemState, candidates: seq[CraftModDef], targetGen: int, rng: var Rand): tuple[ok: bool, m: CraftModDef] =
  let sideCap = maxAffixesPerSide(st.rarity)
  var valid: seq[CraftModDef]
  var totalW = 0
  for c in candidates:
    if c.lvl > st.itemLevel: continue
    if targetGen != 0 and c.gen != targetGen: continue
    if c.gen == 1 and st.prefixCount >= sideCap: continue
    if c.gen == 2 and st.suffixCount >= sideCap: continue
    if st.hasFamily(c.fam): continue
    valid.add(c)
    totalW += c.weight
  if valid.len == 0 or totalW <= 0:
    return (false, CraftModDef())
  var roll = rng.rand(1 .. totalW)
  for c in valid:
    roll -= c.weight
    if roll <= 0:
      return (true, c)
  (true, valid[^1])

proc forcedGen(st: CraftItemState): int =
  case st.omen
  of omenSinistral: 1
  of omenDextral: 2
  of omenNone: 0

proc addRolledMod(st: var CraftItemState, pool: CraftPool, rng: var Rand, genOverride = 0): bool =
  let g = if genOverride != 0: genOverride else: st.forcedGen()
  let (ok, m) = st.rollWeightedMod(pool.mods, g, rng)
  if ok:
    st.mods.add(CraftedMod(def: m, fractured: false, desecrated: false))
    return true
  if g != 0:
    let (ok2, m2) = st.rollWeightedMod(pool.mods, 0, rng)
    if ok2:
      st.mods.add(CraftedMod(def: m2, fractured: false, desecrated: false))
      return true
  false

proc initCraftItem*(pool: CraftPool, ilvl = 82): CraftItemState =
  let base = if pool.bases.len > 0: pool.bases[0] else: pool.title
  CraftItemState(
    baseName: base,
    itemLevel: ilvl,
    rarity: irNormal,
    mods: @[],
    omen: omenNone,
    lastAction: "Item base pronto",
  )

proc applyTransmute*(st: var CraftItemState, pool: CraftPool, rng: var Rand): bool =
  if st.rarity != irNormal: return false
  st.rarity = irMagic
  let count = if rng.rand(0 .. 1) == 0: 1 else: 2
  for _ in 0 ..< count:
    discard st.addRolledMod(pool, rng)
  st.lastAction = "Orb of Transmutation aplicado"
  st.history.add(st.lastAction)
  true

proc applyAugment*(st: var CraftItemState, pool: CraftPool, rng: var Rand): bool =
  if st.rarity != irMagic or st.mods.len >= 2: return false
  if not st.addRolledMod(pool, rng): return false
  st.lastAction = "Orb of Augmentation aplicado"
  st.history.add(st.lastAction)
  true

proc applyRegal*(st: var CraftItemState, pool: CraftPool, rng: var Rand): bool =
  if st.rarity != irMagic: return false
  st.rarity = irRare
  discard st.addRolledMod(pool, rng)
  st.lastAction = "Regal Orb aplicado"
  st.history.add(st.lastAction)
  true

proc applyAlchemy*(st: var CraftItemState, pool: CraftPool, rng: var Rand): bool =
  ## In PoE2 1.0, Orb of Alchemy works on Normal AND Magic items (preserves fractured).
  if st.rarity notin [irNormal, irMagic]: return false
  var kept: seq[CraftedMod]
  for m in st.mods:
    if m.fractured: kept.add(m)
  st.mods = kept
  st.rarity = irRare
  let targetMods = 4
  while st.mods.len < targetMods:
    if not st.addRolledMod(pool, rng): break
  st.lastAction = "Orb of Alchemy aplicado (1.0)"
  st.history.add(st.lastAction)
  true

proc applyExalt*(st: var CraftItemState, pool: CraftPool, rng: var Rand): bool =
  if st.rarity != irRare or st.mods.len >= 6: return false
  if not st.addRolledMod(pool, rng): return false
  st.lastAction = "Exalted Orb aplicado"
  st.history.add(st.lastAction)
  true

proc applyAnnul*(st: var CraftItemState, rng: var Rand): bool =
  let g = st.forcedGen()
  var idxs: seq[int]
  for i, m in st.mods:
    if not m.fractured and (g == 0 or m.def.gen == g):
      idxs.add(i)
  if idxs.len == 0 and g != 0:
    for i, m in st.mods:
      if not m.fractured: idxs.add(i)
  if idxs.len == 0: return false
  let pick = idxs[rng.rand(0 .. idxs.high)]
  let removed = st.mods[pick]
  st.mods.delete(pick)
  st.lastAction = "Orb of Annulment removeu: " & removed.def.textEn
  st.history.add(st.lastAction)
  true

proc applyChaos*(st: var CraftItemState, pool: CraftPool, rng: var Rand): bool =
  ## In PoE2, Chaos Orb removes 1 random non-fractured mod and adds 1 new mod.
  if st.rarity != irRare: return false
  if st.mods.len > 0:
    discard st.applyAnnul(rng)
  discard st.addRolledMod(pool, rng)
  st.lastAction = "Chaos Orb aplicado"
  st.history.add(st.lastAction)
  true

proc applyScour*(st: var CraftItemState): bool =
  var kept: seq[CraftedMod]
  for m in st.mods:
    if m.fractured: kept.add(m)
  st.mods = kept
  st.rarity = if kept.len > 0: irMagic else: irNormal
  st.lastAction = "Base limpa (fraturados preservados)"
  st.history.add(st.lastAction)
  true

proc applyDesecrate*(st: var CraftItemState, pool: CraftPool, rng: var Rand): bool =
  ## PoE2 1.0 rule: desecrated bone on full item removes 1 mod and adds desecrated;
  ## armour pieces only roll suffix desecrated mods.
  if pool.desecrated.len == 0: return false
  if st.rarity == irNormal: st.rarity = irRare
  if st.mods.len >= 6:
    discard st.applyAnnul(rng)
  let isArmour = pool.kind in ["boots", "gloves", "helmet", "body_armour", "shield", "buckler", "focus"]
  let g = if isArmour: 2 else: st.forcedGen()
  let (ok, m) = st.rollWeightedMod(pool.desecrated, g, rng)
  if not ok: return false
  st.mods.add(CraftedMod(def: m, fractured: false, desecrated: true))
  st.lastAction = "Mod Profanado adicionado"
  st.history.add(st.lastAction)
  true

proc toggleFractureMod*(st: var CraftItemState, idx: int): bool =
  if idx < 0 or idx >= st.mods.len: return false
  st.mods[idx].fractured = not st.mods[idx].fractured
  st.lastAction = "Fratura alternada"
  true

proc importFromParsedItem*(parsed: ParsedItem, pool: CraftPool): CraftItemState =
  result = initCraftItem(pool, max(1, parsed.itemLevel))
  if parsed.baseType.len > 0:
    result.baseName = parsed.baseType
  result.rarity = if parsed.rarity in [irNormal, irMagic, irRare]: parsed.rarity else: irRare
  for ex in parsed.explicits:
    var matched = false
    for m in pool.mods:
      if ex.toLowerAscii() in m.textEn.toLowerAscii() or ex.toLowerAscii() in m.textPt.toLowerAscii():
        result.mods.add(CraftedMod(def: m))
        matched = true
        break
    if not matched:
      result.mods.add(CraftedMod(def: CraftModDef(
        id: "imported", fam: "imported_" & $result.mods.len,
        gen: if result.prefixCount < 3: 1 else: 2,
        lvl: 1, weight: 100, textEn: ex, textPt: ex,
      )))
  result.lastAction = "Item importado do clipboard"
