## Pure-Nim Item Tier, Prefix/Suffix & `Omen of Whittling` Inspector.
## Reads the real PoE 2 craft JSON pools in `renderer/public/data/craft/*.json`
## with lazy per-slug caching (zero external deps, 0% GPU).

import std/[os, json, strutils, tables, algorithm, math]
import item_parser

type
  CraftModDef = object
    fam: string
    gen: int ## 1 = Prefix, 2 = Suffix
    lvl: int
    normEn: string
    normPt: string
    minVal: float
    maxVal: float
    tier: int
    totalTiers: int

  CraftClassPool = object
    slug: string
    bases: seq[string]
    mods: seq[CraftModDef]

  CraftIndexEntry = object
    slug: string
    titleEn: string
    titlePt: string

  CraftModMatch* = object
    text*: string
    fam*: string
    kind*: string ## "P" or "S"
    tier*: int
    totalTiers*: int
    lvl*: int
    minVal*: float
    maxVal*: float
    itemVal*: float
    rollPct*: int

  CraftInspectResult* = object
    ok*: bool
    slug*: string
    prefixes*: int
    suffixes*: int
    openPrefixes*: int
    openSuffixes*: int
    mods*: seq[CraftModMatch]
    whittlingIdx*: int
    whittlingTie*: bool
    whittlingNote*: string
    craftTip*: string

var
  gCraftIndexLoaded = false
  gCraftIndex: seq[CraftIndexEntry] = @[]
  gCraftPools = initTable[string, CraftClassPool]()
  gCraftBaseToSlug = initTable[string, string]()

proc craftDir(repoRoot: string): string =
  for cand in [
    repoRoot / "renderer" / "public" / "data" / "craft",
    repoRoot / "dist" / "guia-do-exilado" / "browser" / "data" / "craft",
  ]:
    if dirExists(cand):
      return cand
  ""

proc stripAccentsLow(s: string): string =
  var i = 0
  let low = s.toLowerAscii()
  result = newStringOfCap(low.len)
  while i < low.len:
    let b = uint8(low[i])
    if b == 0xC3'u8 and i + 1 < low.len:
      let b2 = uint8(low[i + 1])
      case b2
      of 0xA0..0xA5, 0x80..0x85: result.add('a')
      of 0xA7, 0x87: result.add('c')
      of 0xA8..0xAB, 0x88..0x8B: result.add('e')
      of 0xAC..0xAF, 0x8C..0x8F: result.add('i')
      of 0xB2..0xB6, 0x92..0x96: result.add('o')
      of 0xB9..0xBC, 0x99..0x9C: result.add('u')
      else: result.add(' ')
      i += 2
    elif b == 0xE2'u8 and i + 2 < low.len and uint8(low[i + 1]) == 0x80'u8 and
         (uint8(low[i + 2]) == 0x93'u8 or uint8(low[i + 2]) == 0x94'u8):
      result.add('-')
      i += 3
    else:
      result.add(low[i])
      inc i

proc normalizeCraftModPattern*(s: string): string =
  ## Substitui números e faixas `(a—b)` por `#`, remove tags de qualidade/prefixo
  ## e normaliza acentos e pontuação para casar textos de item com `craft/*.json`.
  var t = stripAccentsLow(s)
  for junk in ["(implicit)", "(implicito)", "(fractured)", "(fraturado)",
               "(augmented)", "(aumentado)", "(rune)", "(runa)", "(enchant)",
               "(encantamento)", "(desecrated)", "(crafted)"]:
    t = t.replace(junk, " ")
  var outS = newStringOfCap(t.len)
  var i = 0
  while i < t.len:
    if t[i] == '(':
      let cl = t.find(')', i + 1)
      if cl > i and ('-' in t[i + 1 ..< cl]):
        outS.add('#')
        i = cl + 1
        continue
    if t[i].isDigit:
      outS.add('#')
      while i < t.len and (t[i].isDigit or t[i] == '.'):
        inc i
      continue
    if t[i] in {'a'..'z', '#', '%', '+'}:
      outS.add(t[i])
    else:
      outS.add(' ')
    inc i
  var res = newStringOfCap(outS.len)
  var prevSp = true
  for ch in outS:
    if ch == ' ':
      if not prevSp:
        res.add(' ')
        prevSp = true
    else:
      res.add(ch)
      prevSp = false
  res.strip().replace("+ ", "+").replace("# %", "#%")

proc extractFirstRangeAvg(s: string): tuple[minV, maxV: float] =
  ## Extrai faixa numérica `(a—b)` ou número simples `n` do texto do mod no pool craft.
  let t = stripAccentsLow(s)
  var i = 0
  while i < t.len:
    if t[i] == '(':
      let cl = t.find(')', i + 1)
      if cl > i:
        let inner = t[i + 1 ..< cl]
        let dash = inner.find('-')
        if dash > 0:
          try:
            let a = parseFloat(inner[0 ..< dash].strip())
            let b = parseFloat(inner[dash + 1 .. ^1].strip())
            return (min(a, b), max(a, b))
          except CatchableError:
            discard
    if t[i].isDigit:
      var j = i
      while j < t.len and (t[j].isDigit or t[j] == '.'):
        inc j
      try:
        let v = parseFloat(t[i ..< j])
        return (v, v)
      except CatchableError:
        discard
      i = j
      continue
    inc i
  (0.0, 0.0)

proc extractItemModValue(s: string): float =
  let t = stripAccentsLow(s)
  var vals: seq[float] = @[]
  var i = 0
  while i < t.len:
    if t[i].isDigit:
      var j = i
      while j < t.len and (t[j].isDigit or t[j] == '.'):
        inc j
      try:
        vals.add(parseFloat(t[i ..< j]))
      except CatchableError:
        discard
      i = j
      continue
    inc i
  if vals.len == 0: 0.0
  elif vals.len >= 2 and ("adds " in t or "adiciona " in t):
    (vals[0] + vals[1]) * 0.5
  else:
    vals[0]

proc ensureCraftIndex(repoRoot: string) =
  if gCraftIndexLoaded: return
  gCraftIndexLoaded = true
  let dir = craftDir(repoRoot)
  if dir.len == 0: return
  let idxPath = dir / "index.json"
  if not fileExists(idxPath): return
  try:
    let j = parseJson(readFile(idxPath))
    let cls = j{"classes"}
    if cls == nil or cls.kind != JArray: return
    for c in cls:
      let slug = c{"slug"}.getStr("")
      if slug.len == 0: continue
      gCraftIndex.add(CraftIndexEntry(
        slug: slug,
        titleEn: stripAccentsLow(c{"title"}{"en"}.getStr("")),
        titlePt: stripAccentsLow(c{"title"}{"pt"}.getStr(""))
      ))
  except CatchableError:
    discard

proc loadCraftPool(repoRoot, slug: string): bool =
  if gCraftPools.hasKey(slug): return true
  let dir = craftDir(repoRoot)
  if dir.len == 0: return false
  let fp = dir / (slug & ".json")
  if not fileExists(fp): return false
  try:
    let j = parseJson(readFile(fp))
    var pool = CraftClassPool(slug: slug)
    let bs = j{"bases"}
    if bs != nil and bs.kind == JArray:
      for b in bs:
        let nm = stripAccentsLow(b{"name"}.getStr("")).strip()
        let pt = stripAccentsLow(b{"pt"}.getStr("")).strip()
        if nm.len > 0:
          pool.bases.add(nm)
          gCraftBaseToSlug[nm] = slug
        if pt.len > 0 and pt != nm:
          pool.bases.add(pt)
          gCraftBaseToSlug[pt] = slug

    var rawMods: seq[CraftModDef] = @[]
    var famLvls = initTable[string, seq[int]]()
    let ms = j{"mods"}
    if ms != nil and ms.kind == JArray:
      for m in ms:
        let gen = m{"gen"}.getInt(0)
        if gen notin [1, 2]: continue
        let fam = m{"fam"}.getStr("")
        let lvl = m{"lvl"}.getInt(0)
        let enTxt = m{"en"}.getStr("")
        let ptTxt = m{"pt"}.getStr("")
        let rng = extractFirstRangeAvg(enTxt)
        rawMods.add(CraftModDef(
          fam: fam,
          gen: gen,
          lvl: lvl,
          normEn: normalizeCraftModPattern(enTxt),
          normPt: normalizeCraftModPattern(ptTxt),
          minVal: rng.minV,
          maxVal: rng.maxV
        ))
        let fKey = $gen & "|" & fam
        if not famLvls.hasKey(fKey):
          famLvls[fKey] = @[]
        if lvl notin famLvls[fKey]:
          famLvls[fKey].add(lvl)

    # Sort descending by lvl so highest lvl is Tier 1
    for fKey in famLvls.keys:
      famLvls[fKey].sort(SortOrder.Descending)
    for i in 0 ..< rawMods.len:
      let fKey = $rawMods[i].gen & "|" & rawMods[i].fam
      let lvls = famLvls.getOrDefault(fKey, @[])
      rawMods[i].totalTiers = max(1, lvls.len)
      let pos = lvls.find(rawMods[i].lvl)
      rawMods[i].tier = if pos >= 0: pos + 1 else: 1
    pool.mods = rawMods
    gCraftPools[slug] = pool
    true
  except CatchableError:
    false

proc resolveCraftSlug*(item: ParsedItem, repoRoot: string): string =
  ensureCraftIndex(repoRoot)
  let baseLow = stripAccentsLow(item.baseType).strip()
  if baseLow.len > 0 and gCraftBaseToSlug.hasKey(baseLow):
    return gCraftBaseToSlug[baseLow]

  let clsLow = stripAccentsLow(item.itemClass).strip()
  var candidates: seq[string] = @[]
  for e in gCraftIndex:
    let sLow = e.slug.toLowerAscii().replace("_", " ")
    if (clsLow.len > 0) and (clsLow == e.titleEn or clsLow == e.titlePt or
       clsLow == sLow or e.titleEn in clsLow or clsLow in e.titleEn or
       (e.titlePt.len > 0 and (e.titlePt in clsLow or clsLow in e.titlePt))):
      candidates.add(e.slug)
  # Fallback mappings for singular/plural or shorthand names
  if candidates.len == 0:
    if "ring" in clsLow or "anel" in clsLow or "aneis" in clsLow: candidates.add("Rings")
    elif "amulet" in clsLow or "amuleto" in clsLow: candidates.add("Amulets")
    elif "belt" in clsLow or "cinto" in clsLow: candidates.add("Belts")
    elif "wand" in clsLow or "varinha" in clsLow: candidates.add("Wands")
    elif "sceptre" in clsLow or "cetro" in clsLow: candidates.add("Sceptres")
    elif "quiver" in clsLow or "aljava" in clsLow: candidates.add("Quivers")
    elif "bow" in clsLow or "arco" in clsLow: candidates.add("Bows")
    elif "crossbow" in clsLow or "besta" in clsLow: candidates.add("Crossbows")
    elif "quarterst" in clsLow or "bast" in clsLow: candidates.add("Quarterstaves")
    elif "body" in clsLow or "armadura" in clsLow or "peitor" in clsLow:
      for e in gCraftIndex:
        if e.slug.startsWith("Body_Armours_"): candidates.add(e.slug)
    elif "boot" in clsLow or "bota" in clsLow:
      for e in gCraftIndex:
        if e.slug.startsWith("Boots_"): candidates.add(e.slug)
    elif "glove" in clsLow or "luva" in clsLow:
      for e in gCraftIndex:
        if e.slug.startsWith("Gloves_"): candidates.add(e.slug)
    elif "helmet" in clsLow or "elmo" in clsLow or "capacete" in clsLow:
      for e in gCraftIndex:
        if e.slug.startsWith("Helmets_"): candidates.add(e.slug)

  if candidates.len == 1:
    if loadCraftPool(repoRoot, candidates[0]):
      return candidates[0]
  elif candidates.len > 1:
    for sl in candidates:
      if loadCraftPool(repoRoot, sl):
        if baseLow.len > 0 and baseLow in gCraftPools[sl].bases:
          return sl
    return candidates[0]
  ""

proc inspectItemCraft*(item: ParsedItem, repoRoot: string): CraftInspectResult =
  ## Analisa os modificadores explícitos do item contra os JSONs reais de `craft/*.json`:
  ## identifica Prefixos/Sufixos abertos, Tier real (T1..Tn) e o alvo exato de `Omen of Whittling`.
  result.whittlingIdx = -1
  if not item.valid or item.explicits.len == 0:
    return
  if item.rarity in [irCurrency, irGem, irDivination, irQuest]:
    return
  let slug = resolveCraftSlug(item, repoRoot)
  if slug.len == 0 or not loadCraftPool(repoRoot, slug):
    return
  result.slug = slug
  let pool = gCraftPools[slug]
  if pool.mods.len == 0:
    return

  for ln in item.explicits:
    let clean = ln.strip()
    if clean.len < 4: continue
    let norm = normalizeCraftModPattern(clean)
    if norm.len < 4: continue
    let itemVal = extractItemModValue(clean)

    var bestIdx = -1
    var bestScore = -1.0
    for mi in 0 ..< pool.mods.len:
      let md = pool.mods[mi]
      let eqPat = (norm == md.normEn) or (md.normPt.len > 0 and norm == md.normPt)
      if not eqPat: continue
      var sc = 10.0
      if item.itemLevel > 0 and md.lvl > item.itemLevel:
        sc -= 5.0
      if itemVal > 0.0 and md.maxVal > 0.0:
        if itemVal >= md.minVal and itemVal <= md.maxVal:
          sc += 6.0
        else:
          let dist = min(abs(itemVal - md.minVal), abs(itemVal - md.maxVal))
          sc -= dist * 0.05
      if sc > bestScore:
        bestScore = sc
        bestIdx = mi

    if bestIdx >= 0:
      let md = pool.mods[bestIdx]
      let kindStr = if md.gen == 1: "P" else: "S"
      if md.gen == 1: inc result.prefixes else: inc result.suffixes
      let span = max(0.0, md.maxVal - md.minVal)
      let pct = if span > 0.001: clamp(int(round(((itemVal - md.minVal) / span) * 100.0)), 0, 100)
                else: 100
      result.mods.add(CraftModMatch(
        text: clean,
        fam: md.fam,
        kind: kindStr,
        tier: md.tier,
        totalTiers: md.totalTiers,
        lvl: md.lvl,
        minVal: md.minVal,
        maxVal: md.maxVal,
        itemVal: itemVal,
        rollPct: pct
      ))

  if result.mods.len == 0:
    return
  result.ok = true
  result.openPrefixes = max(0, 3 - result.prefixes)
  result.openSuffixes = max(0, 3 - result.suffixes)

  # Identify Omen of Whittling target (lowest required mod level)
  var minLvl = int.high
  var ties = 0
  for i, m in result.mods:
    if m.lvl < minLvl:
      minLvl = m.lvl
      result.whittlingIdx = i
      ties = 1
    elif m.lvl == minLvl:
      inc ties
  result.whittlingTie = ties > 1
  if result.whittlingIdx >= 0:
    let w = result.mods[result.whittlingIdx]
    let tieMsg = if result.whittlingTie: " (empate)" else: ""
    result.whittlingNote = "T" & $w.tier & " " & w.fam & " (iLvl " & $w.lvl & ")" & tieMsg
  if result.openPrefixes > 0 and result.openSuffixes > 0:
    result.craftTip = $result.openPrefixes & "P / " & $result.openSuffixes & "S abertos — bom para Exalt / Omen."
  elif result.openPrefixes > 0:
    result.craftTip = $result.openPrefixes & "P aberto — Omen of Sinistral Exaltation."
  elif result.openSuffixes > 0:
    result.craftTip = $result.openSuffixes & "S aberto — Omen of Dextral Exaltation."
  else:
    result.craftTip = "Item cheio (3P/3S) — use Omen of Whittling."

proc craftInspectToJson*(r: CraftInspectResult): JsonNode =
  if not r.ok:
    return newJNull()
  var modsArr = newJArray()
  for i, m in r.mods:
    modsArr.add(%*{
      "text": m.text,
      "fam": m.fam,
      "kind": m.kind,
      "tier": m.tier,
      "totalTiers": m.totalTiers,
      "lvl": m.lvl,
      "rollPct": m.rollPct,
      "isWhittling": (i == r.whittlingIdx)
    })
  %*{
    "ok": true,
    "slug": r.slug,
    "prefixes": r.prefixes,
    "suffixes": r.suffixes,
    "openPrefixes": r.openPrefixes,
    "openSuffixes": r.openSuffixes,
    "whittlingIdx": r.whittlingIdx,
    "whittlingTie": r.whittlingTie,
    "whittlingNote": r.whittlingNote,
    "craftTip": r.craftTip,
    "mods": modsArr
  }

proc loadAllCraftPools*(repoRoot: string): tuple[indexed, loaded, totalMods: int] =
  ## Carrega todos os pools declarados em `craft/index.json` para validação e cache.
  ensureCraftIndex(repoRoot)
  result.indexed = gCraftIndex.len
  for e in gCraftIndex:
    if loadCraftPool(repoRoot, e.slug):
      inc result.loaded
      result.totalMods += gCraftPools[e.slug].mods.len
