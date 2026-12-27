## MBVM-DB PoE 2 1.0 Knowledge Base Store (Pure Nim, --mm:orc, zero external deps).
## Compiles and memory-maps `data/poe2_knowledge.mbvm8k2` containing:
## - PT-BR <-> EN dictionary from poe2db.tw/pt/ (names-pt.json + gem-names-pt.json)
## - Augments (Idols, Runes, Soul Cores) & Anoints
## - PoE 2 1.0 database audit reports & champion builds (Lv 25 & Lv 100)
## Provides O(1) PT-BR->EN translation, poe2db.tw/pt/ URL generation, and CSR slicing.

import std/[os, json, strutils, tables, sets, algorithm]
import csr, mbvm8k2, slice

export slice.SlicerEngine

type
  Poe2KnowledgeEntry* = object
    enName*: string
    ptName*: string
    category*: string
    baseType*: string
    reqLevel*: int
    poe2dbSlug*: string
    summary*: string
    tags*: seq[string]

  Poe2KnowledgeIndex* = object
    loaded*: bool
    fromMbvm*: bool
    dbPath*: string
    fileBytes*: int64
    symbolCount*: int
    edgeCount*: int
    ptToEn*: Table[string, string]
    enToPt*: Table[string, string]
    entriesByEn*: Table[string, Poe2KnowledgeEntry]
    engine*: SlicerEngine
    hasEngine*: bool

proc stripDiacriticsPt(s: string): string =
  result = newStringOfCap(s.len)
  var i = 0
  while i < s.len:
    let b = uint8(s[i])
    if b < 0x80'u8:
      let ch = char(b)
      if ch in {'\'', '`', '"'}:
        inc i
        continue
      result.add(ch.toLowerAscii())
      inc i
    elif b == 0xC3'u8 and i + 1 < s.len:
      let b2 = uint8(s[i + 1])
      case b2
      of 0x80..0x85, 0xA0..0xA5: result.add('a') # À-Å, à-å
      of 0x87, 0xA7: result.add('c')             # Ç, ç
      of 0x88..0x8B, 0xA8..0xAB: result.add('e') # È-Ë, è-ë
      of 0x8C..0x8F, 0xAC..0xAF: result.add('i') # Ì-Ï, ì-ï
      of 0x91, 0xB1: result.add('n')             # Ñ, ñ
      of 0x92..0x96, 0xB2..0xB6: result.add('o') # Ò-Ö, ò-ö
      of 0x99..0x9C, 0xB9..0xBC: result.add('u') # Ù-Ü, ù-ü
      of 0x9D, 0xBD, 0xBF: result.add('y')
      else: discard
      i += 2
    elif b == 0xE2'u8 and i + 2 < s.len:
      # Curly quotes / en-dash / em-dash
      let b2 = uint8(s[i + 1])
      let b3 = uint8(s[i + 2])
      if b2 == 0x80'u8 and b3 in {0x98'u8, 0x99'u8, 0x9C'u8, 0x9D'u8}:
        discard # skip smart quotes/apostrophes
      elif b2 == 0x80'u8 and b3 in {0x93'u8, 0x94'u8}:
        result.add('-')
      else:
        result.add(' ')
      i += 3
    else:
      inc i

proc normalizePtKey*(s: string): string =
  var clean = s.strip()
  if clean.toLowerAscii().startsWith("/pt/"):
    clean = clean[4 .. ^1]
  elif clean.toLowerAscii().startsWith("/us/"):
    clean = clean[4 .. ^1]
  let raw = stripDiacriticsPt(clean)
  result = newStringOfCap(raw.len)
  var prevSpace = true
  for ch in raw:
    if ch in {' ', '\t', '\r', '\n'}:
      if not prevSpace:
        result.add(' ')
        prevSpace = true
    elif ch == '_':
      if not prevSpace:
        result.add(' ')
        prevSpace = true
    else:
      result.add(ch)
      prevSpace = false
  if result.len > 0 and result[^1] == ' ':
    result.setLen(result.len - 1)

proc toPoe2DbSlug*(enName: string): string =
  var clean = enName.strip()
  if clean.startsWith("/pt/"): clean = clean[4 .. ^1]
  if clean.startsWith("/us/"): clean = clean[4 .. ^1]
  result = newStringOfCap(clean.len)
  var prevUnderscore = true
  for ch in clean:
    if ch in {'\'', '"', ',', ':', ';', '(', ')', '!'}:
      continue
    elif ch in {' ', '\t', '/'}:
      if not prevUnderscore:
        result.add('_')
        prevUnderscore = true
    else:
      result.add(ch)
      prevUnderscore = false
  if result.len > 0 and result[^1] == '_':
    result.setLen(result.len - 1)

proc poe2dbUrlFromSlug*(slug: string): string =
  if slug.len == 0:
    return "https://poe2db.tw/pt/"
  "https://poe2db.tw/pt/" & slug

proc encodeField*(k, v: string): string {.inline.} =
  k & ":" & v

proc extractField*(fields: openArray[string], prefix: string): string =
  let p = prefix & ":"
  for f in fields:
    if f.startsWith(p):
      return f[p.len .. ^1]
  ""

proc registerEntry(idx: var Poe2KnowledgeIndex, e: Poe2KnowledgeEntry) =
  if e.enName.len == 0: return
  let enKey = normalizePtKey(e.enName)
  if enKey.len == 0: return
  let ptKey = normalizePtKey(e.ptName)
  if enKey notin idx.entriesByEn:
    idx.entriesByEn[enKey] = e
  else:
    var cur = idx.entriesByEn[enKey]
    if cur.ptName.len == 0 and e.ptName.len > 0: cur.ptName = e.ptName
    if cur.baseType.len == 0 and e.baseType.len > 0: cur.baseType = e.baseType
    if cur.summary.len == 0 and e.summary.len > 0: cur.summary = e.summary
    if cur.reqLevel == 0 and e.reqLevel > 0: cur.reqLevel = e.reqLevel
    if cur.poe2dbSlug.len == 0 and e.poe2dbSlug.len > 0: cur.poe2dbSlug = e.poe2dbSlug
    idx.entriesByEn[enKey] = cur
  if ptKey.len > 0:
    if ptKey notin idx.ptToEn:
      idx.ptToEn[ptKey] = e.enName
    elif idx.entriesByEn.getOrDefault(normalizePtKey(idx.ptToEn[ptKey])).category != "unique" and e.category == "unique":
      # Prefer unique match on collision
      idx.ptToEn[ptKey] = e.enName
  if e.ptName.len > 0 and enKey notin idx.enToPt:
    idx.enToPt[enKey] = e.ptName

proc parseUniqueNamesFromTxt(path: string, outInfo: var Table[string, tuple[baseType: string, reqLv: int, summary: string]]) =
  if not fileExists(path): return
  var curName = ""
  var curBase = ""
  var curLv = 0
  var mods: seq[string] = @[]
  template flush() =
    if curName.len > 0:
      let k = normalizePtKey(curName)
      if k.len > 0:
        let sm = if mods.len > 0: mods[0 ..< min(3, mods.len)].join(" | ") else: ""
        outInfo[k] = (curBase, curLv, sm)
    curName = ""; curBase = ""; curLv = 0; mods.setLen(0)
  for rawLine in lines(path):
    let line = rawLine.strip()
    if line.len == 0 or line.startsWith("==="):
      flush()
      continue
    if line.startsWith("[") and "]" in line:
      flush()
      # Format like: [ring.lua] Ming's Heart (Amethyst Ring) [Lv 20]
      let closeBr = line.find(']')
      let rest = line[closeBr + 1 .. ^1].strip()
      let paren = rest.find('(')
      if paren > 0:
        curName = rest[0 ..< paren].strip()
        let endP = rest.find(')', paren)
        if endP > paren:
          curBase = rest[paren + 1 ..< endP].strip()
      else:
        curName = rest
      let lvIdx = rest.find("Req Lv ")
      if lvIdx >= 0:
        var j = lvIdx + 7
        var num = ""
        while j < rest.len and rest[j].isDigit:
          num.add(rest[j]); inc j
        if num.len > 0:
          try: curLv = parseInt(num) except ValueError: discard
    elif line.startsWith("-") or line.startsWith("•"):
      mods.add(line.strip(chars = {' ', '-', '\t'}))
    elif curName.len > 0 and line.startsWith("Requires Level"):
      let parts = line.splitWhitespace()
      if parts.len >= 3:
        try: curLv = parseInt(parts[2].strip(chars = {',', ':'})) except ValueError: discard
    elif curName.len > 0 and mods.len < 4 and line.len <= 140:
      mods.add(line)
  flush()

proc buildPoe2KnowledgeMbvm*(repoRoot, scratchReportsDir, outPath: string): tuple[ok: bool, symbols, edges: int, bytes: int64, error: string] =
  let parentDir = outPath.parentDir()
  if parentDir.len > 0 and not dirExists(parentDir):
    createDir(parentDir)

  var symbols: seq[SymbolEntry] = @[]
  var keyToId = initTable[string, int32]()
  var adj: seq[seq[GraphEdge]] = @[]
  var edgeSeen = initHashSet[int64]()

  proc ensureNode(key, name, pkg, kind, sig: string, fields: seq[string] = @[], preferName = false): int32 =
    let k = normalizePtKey(key)
    if k in keyToId:
      let id = keyToId[k]
      if preferName and name.len > 0:
        symbols[id].name = name
        # Move canonical en: to front so extractField finds it first
        var newFields: seq[string] = @[]
        for f in fields:
          if f.startsWith("en:"): newFields.add(f)
        for f in symbols[id].fields:
          if f.len > 0 and f notin newFields:
            newFields.add(f)
        for f in fields:
          if f.len > 0 and f notin newFields:
            newFields.add(f)
        symbols[id].fields = newFields
      else:
        for f in fields:
          if f.len > 0 and f notin symbols[id].fields:
            symbols[id].fields.add(f)
      if symbols[id].signature.len == 0 and sig.len > 0:
        symbols[id].signature = sig
      return id
    let id = int32(symbols.len)
    keyToId[k] = id
    symbols.add(SymbolEntry(id: id, name: name, pkg: pkg, kind: kind, signature: sig, fields: fields))
    adj.add(@[])
    id

  proc addBidir(a, b: int32, rel: RelationType) =
    if a < 0 or b < 0 or a == b: return
    let lo = min(a, b).int64
    let hi = max(a, b).int64
    let code = (lo shl 32) or hi
    if code in edgeSeen: return
    edgeSeen.incl(code)
    adj[a].add(GraphEdge(target: b, rel: rel))
    adj[b].add(GraphEdge(target: a, rel: rel))

  # Optional extra metadata from scratch/reports
  var uniqueMeta = initTable[string, tuple[baseType: string, reqLv: int, summary: string]]()
  if scratchReportsDir.len > 0 and dirExists(scratchReportsDir):
    parseUniqueNamesFromTxt(scratchReportsDir / "lvl25_uniques.txt", uniqueMeta)

  # Concept hub nodes for CSR slicing
  let hubAllies = ensureNode("concept:allies in your presence", "Allies in your Presence", "concept", "type",
    "Allies in your Presence (buffs Skeletons + Companions + Party)", @["cat:concept", "meta:Allies > Minions > Companions"])
  let hubCompanions = ensureNode("concept:companions", "Companions", "concept", "type",
    "Companions (Wild Protector, Wolf Pack, Tame Beast)", @["cat:concept", "meta:Subset of Minions; scaled by The Morrigan's Balance 60%"])
  let hubSceptre = ensureNode("concept:sceptre", "Sceptre", "concept", "type",
    "Sceptre (Spirit + Minion Skills + Idols + Allies Presence)", @["cat:concept", "meta:Primary offhand/support weapon for minion armies"])
  let hubBuilds = ensureNode("concept:champion builds", "Champion Builds PoE 2 1.0", "concept", "type",
    "Champion builds benchmarked with PoB2 lua51.dll", @["cat:concept"])
  addBidir(hubAllies, hubCompanions, RelGeneralizes)
  addBidir(hubAllies, hubSceptre, RelDependency)

  # 1. names-pt.json (classes, bases, uniques, items, areas, monsters)
  let namesPath = repoRoot / "renderer" / "public" / "data" / "names-pt.json"
  if fileExists(namesPath):
    let j = parseFile(namesPath)
    let sections = [
      ("classes", "class", "classes"),
      ("bases", "base", "bases"),
      ("uniques", "unique", "uniques"),
      ("items", "item", "items"),
      ("areas", "area", "areas"),
      ("monsters", "monster", "monsters"),
    ]
    var catHubs = initTable[string, int32]()
    for (_, cat, _) in sections:
      catHubs[cat] = ensureNode("cat:" & cat, "Category: " & cat, "category", "type", "PoE 2 " & cat, @["cat:hub"])

    for (jsonKey, cat, pkg) in sections:
      if j.hasKey(jsonKey) and j[jsonKey].kind == JObject:
        for rawEn, vNode in j[jsonKey]:
          if vNode.kind != JString: continue
          var en = rawEn.strip()
          if en.startsWith("/pt/"): en = en[4 .. ^1]
          let pt = vNode.getStr("").strip()
          if en.len == 0 or pt.len == 0: continue
          let slug = toPoe2DbSlug(en)
          var flds = @[
            encodeField("en", en),
            encodeField("pt", pt),
            encodeField("cat", cat),
            encodeField("slug", slug),
          ]
          var sig = en & " <=> " & pt
          let normEn = normalizePtKey(en)
          if cat == "unique" and normEn in uniqueMeta:
            let um = uniqueMeta[normEn]
            if um.baseType.len > 0: flds.add(encodeField("base", um.baseType))
            if um.reqLv > 0: flds.add(encodeField("lvl", $um.reqLv))
            if um.summary.len > 0:
              flds.add(encodeField("meta", um.summary))
              sig = en & " <=> " & pt & " | " & um.summary
          let id = ensureNode(cat & ":" & en, en, pkg, (if cat == "unique": "type" else: "proc"), sig, flds)
          addBidir(id, catHubs[cat], RelGeneralizes)
          # Connect key "Allies in your Presence" uniques
          if normEn in ["leer cast", "fixation of yix", "evergrasping ring", "sacred flame", "palm of the dreamer", "guiding palm", "alphas howl", "lochtonial caress", "sylvans effigy"]:
            addBidir(id, hubAllies, RelDependency)
          if normEn in ["sylvans effigy", "hyssegs claw", "sacred flame", "palm of the dreamer"]:
            addBidir(id, hubSceptre, RelComposition)

  # Manual canonical aliases for common apostrophe/translation variants in PoE 2 PT-BR
  let extraPairs = [
    ("Ming's Heart", "Coração de Ming", "unique", "Amethyst Ring", "Gain (30-40)% as Extra Chaos; -20% max Life; -30% Global Defences (player only, NOT minions)"),
    ("Hysseg's Claw", "Garra de Hysseg", "unique", "Familial Talisman", "Lv 16 2H Talisman; 6% inc Damage per Minion (player only); Cackling Companions capped Lv 10-11"),
    ("Alpha's Howl", "Uivo do Alfa", "unique", "Plumed Cap", "+60 Spirit; +(50-75)% Cold Res; Presence Radius is doubled"),
    ("Alpha's Howl", "Uivo de Alfa", "unique", "Plumed Cap", "+60 Spirit; +(50-75)% Cold Res; Presence Radius is doubled"),
    ("Enfolding Dawn", "Alvorada Envolvente", "unique", "Pilgrim Vestments", "+100 Spirit; +15% all Elemental Resistances; no inherent Int bonus"),
    ("Fixation of Yix", "Fissura de Yix", "unique", "Stellar Amulet", "Allies Crit/CritMulti/AS/CS; 50% reduced Presence AoE"),
    ("Fixation of Yix", "Fixação de Yix", "unique", "Stellar Amulet", "Allies Crit/CritMulti/AS/CS; 50% reduced Presence AoE"),
    ("Leer Cast", "Conjuração Estrábica", "unique", "Hooded Mask", "Allies in your Presence deal 50% increased Damage; -25% your Damage"),
    ("Evergrasping Ring", "Anel Eterno", "unique", "Pearl Ring", "Allies Gain (15-25)% Extra Chaos; Enemies Gain (6-12)% Extra Chaos"),
    ("Bones of Ullr", "Ossos de Ullr", "unique", "Lattice Sandals", "Undead Minion Reservation Efficiency; MS; ES"),
    ("Sacred Flame", "Chama Sagrada", "unique", "Shrine Sceptre", "Lv 55; Allies Gain (20-30)% Extra Fire; Enemies Resist based on Lowest Res"),
    ("Sylvan's Effigy", "Efígie Silvana", "unique", "Stoic Sceptre", "Lv 62; (50-75)% inc Spirit; any number of Companions of different types"),
    ("Prism Guardian", "Guardião de Prisma", "unique", "Intricate Crest Shield", "Req Lv 65 in live league (NOT Lv 33)"),
    ("Fox Idol", "Ídolo da Raposa", "idol", "Idol", "Sceptre: 50% increased Presence Area of Effect (Limited to 1)"),
    ("Stag Idol", "Ídolo do Cervo", "idol", "Idol", "Sceptre: Allies in your Presence deal 1 to 40 added Attack Lightning Damage"),
    ("Bear Idol", "Ídolo do Urso", "idol", "Idol", "Sceptre: Allies in your Presence deal 12 to 18 added Attack Physical Damage"),
    ("Primate Idol", "Ídolo do Primata", "idol", "Idol", "Sceptre: Allies in your Presence deal 40% increased Damage"),
    ("Snake Idol", "Ídolo da Serpente", "idol", "Idol", "Sceptre: Allies in your Presence have 10% increased Attack Speed"),
    ("Wolf Idol", "Ídolo do Lobo", "idol", "Idol", "Sceptre: Allies in your Presence have 20% increased Critical Damage Bonus"),
    ("Cat Idol", "Ídolo do Gato", "idol", "Idol", "Sceptre: Allies in your Presence have 14% increased Critical Hit Chance"),
    ("Ox Idol", "Ídolo do Boi", "idol", "Idol", "Sceptre: Allies in your Presence have +12% to all Elemental Resistances"),
    ("Boar Idol", "Ídolo do Javali", "idol", "Idol", "Sceptre: Allies in your Presence Regenerate 0.5% of your Max Life/s"),
    ("Idol of the Sycophant", "Ídolo do Adulador", "idol", "Idol", "Lv 50 Sceptre: Companions Gain 20% Extra random Element (-20% Ele Res)"),
  ]
  for (en, pt, cat, baseT, meta) in extraPairs:
    let slug = toPoe2DbSlug(en)
    let id = ensureNode(cat & ":" & en, en, cat, "type", en & " <=> " & pt & " | " & meta,
      @[encodeField("en", en), encodeField("pt", pt), encodeField("cat", cat),
        encodeField("base", baseT), encodeField("slug", slug), encodeField("meta", meta)],
      preferName = true)
    if cat == "idol":
      addBidir(id, hubSceptre, RelDependency)
      addBidir(id, hubAllies, RelDependency)

  # 2. gem-names-pt.json
  let gemsPath = repoRoot / "renderer" / "public" / "data" / "gem-names-pt.json"
  if fileExists(gemsPath):
    let gj = parseFile(gemsPath)
    let gemHub = ensureNode("cat:gem", "Category: gem", "category", "type", "PoE 2 skill & support gems", @["cat:hub"])
    if gj.hasKey("gems") and gj["gems"].kind == JObject:
      for en, vNode in gj["gems"]:
        if vNode.kind != JString: continue
        let pt = vNode.getStr("").strip()
        if en.len == 0 or pt.len == 0: continue
        let id = ensureNode("gem:" & en, en, "gems", "proc", en & " <=> " & pt,
          @[encodeField("en", en), encodeField("pt", pt), encodeField("cat", "gem"), encodeField("slug", toPoe2DbSlug(en))])
        addBidir(id, gemHub, RelGeneralizes)

  # 3. augments.json (Idols, Runes, Soul Cores)
  let augPath = repoRoot / "renderer" / "public" / "data" / "augments.json"
  if fileExists(augPath):
    let aj = parseFile(augPath)
    if aj.kind == JArray:
      let augHub = ensureNode("cat:augment", "Category: augment", "category", "type", "Runes, Idols & Soul Cores", @["cat:hub"])
      for el in aj:
        if el.kind != JObject: continue
        let nm = el{"name"}.getStr("").strip()
        let kind = el{"kind"}.getStr("rune").strip()
        if nm.len == 0: continue
        var effs: seq[string] = @[]
        if el.hasKey("effects") and el["effects"].kind == JArray:
          for ef in el["effects"]:
            let tx = ef{"text"}.getStr("").replace("\n", " ").strip()
            if tx.len > 0: effs.add(tx)
        let summary = if effs.len > 0: effs[0 ..< min(2, effs.len)].join(" ; ") else: ""
        let id = ensureNode(kind & ":" & nm, nm, "augments", "proc", nm & " [" & kind & "] " & summary,
          @[encodeField("en", nm), encodeField("cat", kind), encodeField("slug", toPoe2DbSlug(nm)), encodeField("meta", summary)])
        addBidir(id, augHub, RelGeneralizes)
        if "allies in your presence" in summary.toLowerAscii() or "presence area" in summary.toLowerAscii():
          addBidir(id, hubAllies, RelDependency)
        if kind == "idol":
          addBidir(id, hubSceptre, RelDependency)

  # 4. Champion Builds & Analysis Nodes (PoE 2 1.0 audit + PoB2 lua51.dll)
  let bLv25 = ensureNode("build:ultimate_lvl25_amazon", "Champion Lv 25: Huntress Amazon", "builds", "type",
    "Lv 25 #1 DPS: Huntress/Amazon | Widowhail 250% + Lightning Arrow | 9,783.7 DPS | 75/75/75 Res | EHP 1,472",
    @[encodeField("en", "Champion Lv 25: Huntress Amazon"), encodeField("cat", "build"),
      encodeField("meta", "Widowhail 250% + Lightning Arrow | 9,783.7 DPS | 75/75/75 Res | EHP 1,472")])
  let bFlask = ensureNode("build:best_flask_geyser_lvl25", "Champion Lv 25 Flask: Monk Invoker", "builds", "type",
    "Lv 25 Flask/Geyser: Monk/Invoker | Avg 84.9 x 6.67 hits/s x 15 geysers = 8,490 DPS cap",
    @[encodeField("en", "Champion Lv 25 Flask: Monk Invoker"), encodeField("cat", "build"),
      encodeField("meta", "Geyser Flask cap 8,490 DPS | docs/builds/best_flask_geyser_lvl25.xml")])
  let bEndgame = ensureNode("build:strongest_endgame_lich", "Champion Lv 100: Witch Lich", "builds", "type",
    "Lv 100 #1 Overall (DPS + Tank): Witch/Lich | Eternal Life + Eldritch Empowerment + Comet | 460,892 DPS | 25,459 EHP | 75/75/75/75 Res",
    @[encodeField("en", "Champion Lv 100: Witch Lich"), encodeField("cat", "build"),
      encodeField("meta", "460,892 DPS | 25,459 EHP | MaxHit 10,852 Phys / 43,212 Ele / 26,704 Chaos")])
  let bSpiritWalker = ensureNode("build:spirit_walker_minion_army", "Spirit Walker Minion Army", "builds", "type",
    "Huntress/Spirit Walker | Wild Protector (Bear 4.50 mult, 0.80s) + The Morrigan's Balance (60% MH Weapon Dmg) + Idolatry",
    @[encodeField("en", "Spirit Walker Minion Army"), encodeField("cat", "build"),
      encodeField("meta", "6 pts: Wild Protector + Morrigan 60% (4) + Natural Order (2) for Mighty Silverfist")])
  addBidir(bLv25, hubBuilds, RelComposition)
  addBidir(bFlask, hubBuilds, RelComposition)
  addBidir(bEndgame, hubBuilds, RelComposition)
  addBidir(bSpiritWalker, hubBuilds, RelComposition)
  addBidir(bSpiritWalker, hubAllies, RelDependency)
  addBidir(bSpiritWalker, hubCompanions, RelComposition)
  addBidir(bSpiritWalker, hubSceptre, RelDependency)

  let nMorrigan = ensureNode("asc:the morrigans balance", "The Mórrigan's Balance", "ascendancy", "proc",
    "Spirit Walker: Companions gain added Attack damage equal to 60% of main hand Weapon's hit damage (Phys+Ele)",
    @[encodeField("en", "The Mórrigan's Balance"), encodeField("cat", "ascendancy"),
      encodeField("meta", "Copies MH hit damage (ignores APS); Companions only; best with 1H Mace + Sceptre (or 2H w/ Giant's Blood)")])
  let nNatOrder = ensureNode("asc:the natural order", "The Natural Order", "ascendancy", "proc",
    "Spirit Walker: Tame Beast can capture Unique Beasts (max 1 summoned); +30% MS; random Azmeri Spirits every 20s",
    @[encodeField("en", "The Natural Order"), encodeField("cat", "ascendancy"),
      encodeField("meta", "Required to capture Mighty Silverfist (47.4% Spirit, 4.63 dmg mult, 15% crit, 2.5 life)")])
  let nIdolatry = ensureNode("asc:idolatry", "Idolatry", "ascendancy", "proc",
    "Spirit Walker: +10% Companion dmg & +2% Reservation Efficiency per Idol equipped; -4% all Ele Res per non-Idol augment",
    @[encodeField("en", "Idolatry"), encodeField("cat", "ascendancy")])
  let nTactician = ensureNode("asc:watch how i do it", "Watch How I Do It", "ascendancy", "proc",
    "Tactician (Mercenary): Allies in your Presence gain added Attack Damage equal to 25% of MH Weapon's damage",
    @[encodeField("en", "Watch How I Do It"), encodeField("cat", "ascendancy")])
  let nSilverfist = ensureNode("monster:mighty silverfist", "Mighty Silverfist", "monsters", "type",
    "Unique Beast (Tameable w/ Natural Order): life 2.5, dmg 4.63, atkTime 1.995s, crit 15%, resv 47.4% Spirit",
    @[encodeField("en", "Mighty Silverfist"), encodeField("pt", "Punho de Prata"), encodeField("cat", "monster"),
      encodeField("meta", "Requires empty Tame Beast gem + The Natural Order node")])
  addBidir(nMorrigan, bSpiritWalker, RelComposition)
  addBidir(nMorrigan, hubCompanions, RelDependency)
  addBidir(nNatOrder, bSpiritWalker, RelComposition)
  addBidir(nNatOrder, nSilverfist, RelDependency)
  addBidir(nIdolatry, bSpiritWalker, RelComposition)
  addBidir(nIdolatry, hubSceptre, RelDependency)
  addBidir(nTactician, hubAllies, RelDependency)

  # 5. Ingest compact keylines from scratch JSON benchmarks when present
  if scratchReportsDir.len > 0 and dirExists(scratchReportsDir):
    let showdownPath = scratchReportsDir / "all_class_showdown.json"
    if fileExists(showdownPath):
      try:
        let sj = parseFile(showdownPath)
        if sj.kind == JArray:
          for el in sj:
            if el.kind != JObject: continue
            let cls = el{"class"}.getStr(el{"asc"}.getStr(""))
            let dps = el{"dps"}.getFloat(0.0)
            let ehp = el{"ehp"}.getFloat(0.0)
            if cls.len > 0 and dps > 0.0:
              let id = ensureNode("bench:" & cls, "Benchmark: " & cls, "benchmark", "proc",
                cls & " | DPS=" & formatFloat(dps, ffDecimal, 1) & " | EHP=" & formatFloat(ehp, ffDecimal, 0),
                @[encodeField("en", cls), encodeField("cat", "benchmark"),
                  encodeField("meta", "DPS=" & formatFloat(dps, ffDecimal, 1) & " EHP=" & formatFloat(ehp, ffDecimal, 0))])
              addBidir(id, hubBuilds, RelDependency)
      except CatchableError:
        discard

  try:
    let graph = initCSRGraph(symbols.len, adj)
    saveMbvm8k2(outPath, symbols, graph)
    let sz = getFileSize(outPath)
    return (true, symbols.len, graph.edgeCount, sz, "")
  except CatchableError as e:
    return (false, 0, 0, 0'i64, e.msg)

proc findMbvmDbPath*(repoRoot: string): string =
  let candidates = [
    repoRoot / "data" / "poe2_knowledge.mbvm8k2",
    getAppDir() / ".." / "data" / "poe2_knowledge.mbvm8k2",
    getAppDir() / "data" / "poe2_knowledge.mbvm8k2",
    getCurrentDir() / "data" / "poe2_knowledge.mbvm8k2",
  ]
  for c in candidates:
    if fileExists(c):
      return c
  ""

proc loadPoe2Knowledge*(repoRoot: string): Poe2KnowledgeIndex =
  result.ptToEn = initTable[string, string]()
  result.enToPt = initTable[string, string]()
  result.entriesByEn = initTable[string, Poe2KnowledgeEntry]()

  var dbFp = findMbvmDbPath(repoRoot)
  if dbFp.len == 0 and
     fileExists(repoRoot / "renderer" / "public" / "data" / "names-pt.json"):
    # Clone limpo: gera o dado das fontes versionadas na primeira carga.
    let destino = repoRoot / "data" / "poe2_knowledge.mbvm8k2"
    try:
      createDir(parentDir(destino))
      let gerado = buildPoe2KnowledgeMbvm(repoRoot, "", destino)
      if gerado.ok and gerado.symbols > 2500:
        dbFp = destino
    except CatchableError:
      discard
  if dbFp.len > 0:
    try:
      let loaded = loadMbvm8k2(dbFp)
      result.engine = buildEngineFromLoaded(loaded)
      result.hasEngine = true
      result.fromMbvm = true
      result.dbPath = dbFp
      result.fileBytes = getFileSize(dbFp)
      result.symbolCount = loaded.symbols.len
      result.edgeCount = loaded.graph.edgeCount
      for sym in loaded.symbols:
        let cat = extractField(sym.fields, "cat")
        if cat == "hub" or cat == "concept": continue
        let en = extractField(sym.fields, "en")
        let pt = extractField(sym.fields, "pt")
        let baseT = extractField(sym.fields, "base")
        let slug = extractField(sym.fields, "slug")
        let meta = extractField(sym.fields, "meta")
        let lvStr = extractField(sym.fields, "lvl")
        var lv = 0
        if lvStr.len > 0:
          try: lv = parseInt(lvStr) except ValueError: discard
        if en.len > 0:
          result.registerEntry(Poe2KnowledgeEntry(
            enName: en,
            ptName: pt,
            category: cat,
            baseType: baseT,
            reqLevel: lv,
            poe2dbSlug: (if slug.len > 0: slug else: toPoe2DbSlug(en)),
            summary: (if meta.len > 0: meta else: sym.signature),
          ))
          # Register ALL pt: alias fields (e.g. "Fissura de Yix" & "Fixação de Yix")
          for f in sym.fields:
            if f.startsWith("pt:"):
              let aliasPt = f[3 .. ^1].strip()
              let ak = normalizePtKey(aliasPt)
              if ak.len > 0 and ak notin result.ptToEn:
                result.ptToEn[ak] = en
      result.loaded = result.symbolCount > 0
      if result.loaded:
        return
    except CatchableError:
      discard

  # Graceful fallback to names-pt.json if .mbvm8k2 hasn't been built yet
  let namesPath = repoRoot / "renderer" / "public" / "data" / "names-pt.json"
  if fileExists(namesPath):
    try:
      let j = parseFile(namesPath)
      for (jk, cat) in [("classes", "class"), ("bases", "base"), ("uniques", "unique"), ("items", "item"), ("areas", "area"), ("monsters", "monster")]:
        if j.hasKey(jk) and j[jk].kind == JObject:
          for rawEn, vNode in j[jk]:
            if vNode.kind != JString: continue
            var en = rawEn.strip()
            if en.startsWith("/pt/"): en = en[4 .. ^1]
            let pt = vNode.getStr("").strip()
            if en.len > 0 and pt.len > 0:
              result.registerEntry(Poe2KnowledgeEntry(
                enName: en, ptName: pt, category: cat,
                poe2dbSlug: toPoe2DbSlug(en), summary: en & " <=> " & pt
              ))
      result.loaded = result.entriesByEn.len > 0
      result.symbolCount = result.entriesByEn.len
    except CatchableError:
      discard

proc translatePtToEn*(idx: Poe2KnowledgeIndex, text: string): string =
  let clean = text.strip()
  if clean.len == 0: return ""
  let k = normalizePtKey(clean)
  if k in idx.ptToEn:
    return idx.ptToEn[k]
  if k in idx.entriesByEn:
    return idx.entriesByEn[k].enName
  clean

proc translateEnToPt*(idx: Poe2KnowledgeIndex, text: string): string =
  let clean = text.strip()
  if clean.len == 0: return ""
  let k = normalizePtKey(clean)
  if k in idx.enToPt:
    return idx.enToPt[k]
  clean

proc lookupPoe2Entry*(idx: Poe2KnowledgeIndex, nameOrPt: string): tuple[found: bool, entry: Poe2KnowledgeEntry] =
  let k = normalizePtKey(nameOrPt)
  if k.len == 0:
    return (false, Poe2KnowledgeEntry())
  if k in idx.entriesByEn:
    return (true, idx.entriesByEn[k])
  if k in idx.ptToEn:
    let enKey = normalizePtKey(idx.ptToEn[k])
    if enKey in idx.entriesByEn:
      return (true, idx.entriesByEn[enKey])
  (false, Poe2KnowledgeEntry())

proc poe2dbPtUrl*(idx: Poe2KnowledgeIndex, nameOrPt: string): string =
  let lk = idx.lookupPoe2Entry(nameOrPt)
  if lk.found and lk.entry.poe2dbSlug.len > 0:
    return poe2dbUrlFromSlug(lk.entry.poe2dbSlug)
  let en = idx.translatePtToEn(nameOrPt)
  poe2dbUrlFromSlug(toPoe2DbSlug(en))

proc sliceKnowledge*(idx: Poe2KnowledgeIndex, query: string, maxDepth = 2, limit = 24): JsonNode =
  let qRaw = query.strip()
  let qNorm = normalizePtKey(qRaw)
  let qEn = idx.translatePtToEn(qRaw)
  var seen = initHashSet[string]()
  var items = newJArray()

  if idx.hasEngine and qRaw.len > 0:
    let targets = if normalizePtKey(qEn) != qNorm: @[qEn, qRaw] else: @[qRaw]
    for tgt in targets:
      let syms = idx.engine.slice(tgt, maxDepth = max(1, min(3, maxDepth)))
      for s in syms:
        if s.name in seen: continue
        let cat = extractField(s.fields, "cat")
        if cat == "hub": continue
        seen.incl(s.name)
        let en = extractField(s.fields, "en")
        let pt = extractField(s.fields, "pt")
        let slug = extractField(s.fields, "slug")
        let meta = extractField(s.fields, "meta")
        let baseT = extractField(s.fields, "base")
        items.add(%*{
          "name": s.name,
          "en": (if en.len > 0: en else: s.name),
          "pt": pt,
          "category": (if cat.len > 0: cat else: s.pkg),
          "base": baseT,
          "summary": (if meta.len > 0: meta else: s.signature),
          "poe2db_url": (if slug.len > 0: poe2dbUrlFromSlug(slug) else: poe2dbUrlFromSlug(toPoe2DbSlug(s.name)))
        })
        if items.len >= limit: break
      if items.len >= limit: break

  # Substring fallback across indexed entries if CSR exact lookup was sparse
  if items.len < limit and qNorm.len >= 2:
    var matched: seq[Poe2KnowledgeEntry] = @[]
    for _, e in idx.entriesByEn:
      if e.enName in seen: continue
      if qNorm in normalizePtKey(e.enName) or qNorm in normalizePtKey(e.ptName) or qNorm in normalizePtKey(e.summary):
        matched.add(e)
    matched.sort(proc(a, b: Poe2KnowledgeEntry): int =
      let aExact = (normalizePtKey(a.enName) == qNorm or normalizePtKey(a.ptName) == qNorm)
      let bExact = (normalizePtKey(b.enName) == qNorm or normalizePtKey(b.ptName) == qNorm)
      if aExact != bExact: (if aExact: -1 else: 1)
      elif a.category == "unique" and b.category != "unique": -1
      elif b.category == "unique" and a.category != "unique": 1
      else: cmp(a.enName.len, b.enName.len)
    )
    for e in matched:
      if items.len >= limit: break
      seen.incl(e.enName)
      items.add(%*{
        "name": e.enName,
        "en": e.enName,
        "pt": e.ptName,
        "category": e.category,
        "base": e.baseType,
        "summary": e.summary,
        "poe2db_url": poe2dbUrlFromSlug(if e.poe2dbSlug.len > 0: e.poe2dbSlug else: toPoe2DbSlug(e.enName))
      })

  %*{
    "ok": true,
    "from_mbvm": idx.fromMbvm,
    "db_path": idx.dbPath,
    "query": qRaw,
    "translated_en": qEn,
    "symbol_count": idx.symbolCount,
    "edge_count": idx.edgeCount,
    "count": items.len,
    "items": items
  }
