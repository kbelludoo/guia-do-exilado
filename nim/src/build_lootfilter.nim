## Filtro Dinâmico por Build em Tempo Real (GuiaDoExilado_Build.filter).
## Gera e mantém um .filter PoE 2 válido adaptado ao estágio/nível da build ativa
## no Seguir Build (etapa atual + próximas etapas), atributos de defesa (ES/EV/AR)
## e preços reais da liga (poe.ninja + price.history).
## Zero dependências externas, zero std/re/nre, 0% GPU.
## GGG ToS: nunca envia /itemfilter automaticamente sem ação explícita do usuário (Alt+F ou botão).

import std/[os, strutils, json, tables, times, algorithm]
import poe2_ai_advisor, tree_overlay, lootfilter

const
  BuildFilterBaseName* = "GuiaDoExilado_Build"
  BuildFilterFileName* = BuildFilterBaseName & ".filter"
  BuildFilterReloadCmd* = "/itemfilter " & BuildFilterBaseName
  BuildFilterReloadHotkey* = "Alt+Shift+F"
  BuildFilterConfigFile = "build-filter-config.json"

  SafeEconomyCategories = [
    "Currency", "Fragments", "Fragment", "Runes", "Rune", "Essences", "Essence",
    "SoulCores", "Soul Core", "Soul Cores", "Idols", "Idol", "Expedition",
    "Ritual", "Delirium", "Breach", "Abyss", "Omens", "Omen", "Tablets", "Tablet",
    "Talismans", "Verisium", "Forgemarks", "LineageSupportGems"
  ]

  InvalidGenericBases = [
    "ring", "amulet", "belt", "jewel", "charm", "flask", "weapon", "offhand",
    "shield", "helmet", "helm", "body", "body armour", "gloves", "boots",
    "quiver", "sceptre", "wand", "staff", "bow", "crossbow", "mace", "spear",
    "buckler", "focus", "budget", "early", "mid", "late", "starter", "endgame",
    "rare", "magic", "normal", "unique"
  ]

  EssentialCurrencyBases = [
    "Mirror of Kalandra", "Divine Orb", "Perfect Jeweller's Orb",
    "Hinekora's Lock", "Fracturing Orb", "Exalted Orb", "Chaos Orb",
    "Orb of Annulment", "Orb of Chance", "Greater Jeweller's Orb",
    "Vaal Orb", "Gemcutter's Prism", "Regal Orb", "Orb of Alchemy",
    "Glassblower's Bauble", "Armourer's Scrap", "Blacksmith's Whetstone",
    "Artificer's Orb", "Lesser Jeweller's Orb"
  ]

type
  BuildFilterConfig* = object
    enabled*: bool
    strictMode*: bool
    minExalted*: float
    lastHash*: string
    lastSyncAt*: int64
    lastBuildName*: string
    lastLevel*: int

  BuildFollowExtras* = object
    found*: bool
    nextUniqueBases*: seq[string]
    nextUniqueNames*: seq[string]
    currentItemBases*: seq[string]
    currentModsText*: string
    hasPendingSkillGems*: bool
    hasPendingSpiritGems*: bool
    hasPendingSupportGems*: bool

  BuildFilterProfile* = object
    buildName*: string
    className*: string
    charLevel*: int
    stageName*: string
    weaponClasses*: seq[string]
    armourClasses*: seq[string]
    jewelleryBases*: seq[string]
    uniqueNames*: seq[string]
    uniqueBases*: seq[string]
    nextUniqueBases*: seq[string]
    minWaystoneTier*: int
    minGemLevel*: int
    preferEs*: bool
    preferEv*: bool
    preferAr*: bool
    hasPendingGems*: bool
    livePricesCount*: int

var
  gBuildFilterDirOverride*: string = ""
  gBuildFilterDataDirOverride*: string = ""
  gBuildFilterFollowDirOverride*: string = ""

proc defaultBuildFilterConfig*(): BuildFilterConfig =
  BuildFilterConfig(
    enabled: true,
    strictMode: true,
    minExalted: 1.0,
    lastHash: "",
    lastSyncAt: 0,
    lastBuildName: "",
    lastLevel: 0
  )

proc fnv1a64Hex(s: string): string =
  var h = 0xcbf29ce484222325'u64
  for ch in s:
    h = h xor uint64(ord(ch))
    h = h * 0x100000001b3'u64
  h.toHex(16).toLowerAscii()

proc addUnique(list: var seq[string], val: string) =
  let s = val.strip()
  if s.len == 0: return
  for x in list:
    if x.toLowerAscii() == s.toLowerAscii(): return
  list.add(s)

proc isValidUniqueBase*(baseName: string): bool =
  let s = baseName.strip()
  if s.len < 3 or s.len > 60: return false
  let low = s.toLowerAscii()
  if " (level " in low or " (nv." in low: return false
  if low in InvalidGenericBases: return false
  true

proc isSafeEconomyBaseType*(name: string, category = ""): bool =
  ## Garante que apenas nomes que são BaseTypes válidos no PoE 2 entrem em `BaseType ==`.
  ## Bloqueia nomes de Uniques, bases genéricas e sufixos `(Level N)`.
  let s = name.strip()
  if s.len < 3 or s.len > 52: return false
  if '"' in s or '\r' in s or '\n' in s: return false
  let low = s.toLowerAscii()
  if " (level " in low or " (nv." in low or "(tier " in low: return false
  if low in InvalidGenericBases: return false
  if category.len > 0:
    let catLow = category.toLowerAscii()
    if catLow.startsWith("unique"): return false
    var okCat = false
    for sc in SafeEconomyCategories:
      if catLow == sc.toLowerAscii():
        okCat = true; break
    if not okCat: return false
    return true
  # Sem categoria explícita: aceita padrões conhecidos de itens empilháveis/consumíveis PoE 2
  const SafeKeywords = [
    " orb", "orb of ", "omen of ", " rune", "soul core", "idol", "essence",
    "splinter", "tablet", "catalyst", "distilled ", "emotions", "prism",
    "shard", "scroll", "scrap", "whetstone", "bauble", "lock", "key",
    "logbook", "barya", "ultimatum", "inscribed", "fragment", "preserved ",
    "simula", "breachstone", "audience with", "crisis", "delirium", "mirror of"
  ]
  for kw in SafeKeywords:
    if kw in low: return true
  false

proc mergeEconomyHistoryPrices*(basePrices: Table[string, float], histNode: JsonNode): tuple[prices: Table[string, float], histCount: int] =
  ## Mescla preços em Exalted do cache local (`st.eco.priceByName`) e do `price.history`
  ## mantendo apenas BaseTypes válidos para uso seguro em `.filter` do PoE 2.
  result.prices = initTable[string, float]()
  for k, v in basePrices:
    if v > 0.0 and isSafeEconomyBaseType(k):
      result.prices[k] = v
  if histNode == nil or histNode.kind != JObject: return
  let items = histNode{"items"}
  if items == nil or items.kind != JArray: return
  for it in items:
    if it == nil or it.kind != JObject: continue
    let nm = it{"n"}.getStr("").strip()
    let cat = it{"c"}.getStr("").strip()
    let p = it{"p"}.getFloat(0.0)
    if p > 0.0 and isSafeEconomyBaseType(nm, cat):
      result.prices[nm] = p
      inc result.histCount

proc readActiveFollowExtras*(dataDir: string, charLevel: int): BuildFollowExtras =
  ## Lê o JSON ativo de `follow/` para coletar Uniques das próximas 2 etapas,
  ## bases/mods reais da etapa atual e gemas pendentes.
  let baseDir = if gBuildFilterFollowDirOverride.len > 0: gBuildFilterFollowDirOverride
                else: dataDir / "follow"
  if not dirExists(baseDir): return
  var activeId = ""
  let cfgPath = dataDir / "config.json"
  if fileExists(cfgPath):
    try:
      let cfg = parseFile(cfgPath)
      if cfg.kind == JObject and cfg.hasKey("follow"):
        activeId = cfg["follow"]{"activeId"}.getStr("")
    except CatchableError:
      discard
  var target = ""
  if activeId.len > 0 and fileExists(baseDir / (activeId & ".json")):
    target = baseDir / (activeId & ".json")
  else:
    var bestMt = 0'i64
    for kind, path in walkDir(baseDir):
      if kind == pcFile and path.toLowerAscii().endsWith(".json"):
        let mt = try: getLastModificationTime(path).toUnix() except CatchableError: 0'i64
        if mt >= bestMt:
          bestMt = mt
          target = path
  if target.len == 0: return
  try:
    let j = parseFile(target)
    if j.kind != JObject: return
    let stages = j{"stages"}
    if stages == nil or stages.kind != JArray or stages.len == 0: return
    let refLv = if charLevel > 0: charLevel else: 1
    var curIdx = 0
    var bestLv = -1
    for i in 0 ..< stages.len:
      let st = stages[i]
      if st.kind != JObject: continue
      if st{"skipped"}.getBool(false): continue
      let lv = st{"level"}.getInt(1)
      if lv <= refLv and lv >= bestLv:
        bestLv = lv
        curIdx = i
    result.found = true
    let endIdx = min(stages.len - 1, curIdx + 2)
    for idx in curIdx .. endIdx:
      let st = stages[idx]
      if st.kind != JObject: continue
      let items = st{"items"}
      if items != nil and items.kind == JArray:
        for it in items:
          if it.kind != JObject: continue
          let rar = it{"rarity"}.getStr("").toLowerAscii()
          let bs = it{"base"}.getStr("").strip()
          let nm = it{"name"}.getStr("").strip()
          if idx == curIdx:
            if bs.len > 0 and isValidUniqueBase(bs):
              result.currentItemBases.addUnique(bs)
            if nm.len > 0:
              result.currentModsText.add(" " & nm)
            if bs.len > 0:
              result.currentModsText.add(" " & bs)
            let mods = it{"mods"}
            if mods != nil and mods.kind == JArray:
              for m in mods:
                if m.kind == JString: result.currentModsText.add(" " & m.getStr(""))
          if rar == "unique":
            if nm.len > 0: result.nextUniqueNames.addUnique(nm)
            if isValidUniqueBase(bs):
              result.nextUniqueBases.addUnique(bs)
      let gems = st{"gems"}
      if gems != nil and gems.kind == JArray:
        for g in gems:
          if g.kind != JObject: continue
          let gList = g{"gems"}
          if gList != nil and gList.kind == JArray:
            for gm in gList:
              if gm.kind != JObject: continue
              if gm{"support"}.getBool(false):
                result.hasPendingSupportGems = true
              else:
                let gName = gm{"name"}.getStr("").toLowerAscii()
                if "spirit" in gName or "herald" in gName or "skeletal" in gName or "blasphemy" in gName or "blink" in gName or "archmage" in gName:
                  result.hasPendingSpiritGems = true
                else:
                  result.hasPendingSkillGems = true
  except CatchableError:
    discard

proc inferWeaponClasses(itemBlob, fallbackBlob: string): seq[string] =
  proc scan(text: string, dst: var seq[string]) =
    let low = text.toLowerAscii()
    if "sceptre" in low or "cetro" in low or "minion" in low or "spirit walker" in low or "lacaio" in low:
      dst.addUnique("Sceptres")
    if "wand" in low or "varinha" in low:
      dst.addUnique("Wands")
    if "staff" in low or "staves" in low or "cajado" in low:
      if "quarterstaff" in low or "quarterstaves" in low:
        dst.addUnique("Quarterstaves")
      else:
        dst.addUnique("Staves")
    if "quarterstaff" in low or "quarterstaves" in low or "monk" in low:
      dst.addUnique("Quarterstaves")
    if "bow" in low or "arco" in low or "quiver" in low or "aljava" in low or
       "arrow" in low or "deadeye" in low or "ranger" in low or "gas arrow" in low or "poisonburst" in low:
      dst.addUnique("Bows")
      dst.addUnique("Quivers")
    if "crossbow" in low or "besta" in low or "mercenary" in low:
      dst.addUnique("Crossbows")
    if "two hand mace" in low or "maul" in low or "hammer" in low or "marreta" in low:
      dst.addUnique("Two Hand Maces")
    if "one hand mace" in low or "spiked club" in low or ("mace" in low and "two hand" notin low):
      dst.addUnique("One Hand Maces")
    if "spear" in low or "lança" in low or "lanca" in low or "huntress" in low:
      dst.addUnique("Spears")
    if "buckler" in low or "broquel" in low:
      dst.addUnique("Bucklers")
    if "focus" in low or "foco" in low:
      dst.addUnique("Focuses")
    if "shield" in low or "escudo" in low or "targe" in low or "tower shield" in low:
      dst.addUnique("Shields")
  scan(itemBlob, result)
  if result.len == 0:
    scan(fallbackBlob, result)
  else:
    # Mantém compatibilidade com nomes explícitos de arma na build/título
    let lowFb = fallbackBlob.toLowerAscii()
    if "bow" in lowFb or "arrow" in lowFb or "deadeye" in lowFb:
      result.addUnique("Bows"); result.addUnique("Quivers")
    if "sceptre" in lowFb or "minion" in lowFb or "spirit walker" in lowFb:
      result.addUnique("Sceptres")
  if result.len == 0:
    result = @["Sceptres", "Wands", "Focuses", "Shields"]

proc defenseLabel*(prof: BuildFilterProfile): string =
  var parts: seq[string] = @[]
  if prof.preferEs: parts.add("Escudo de Energia")
  if prof.preferEv: parts.add("Evasão")
  if prof.preferAr: parts.add("Armadura")
  if parts.len == 0: return "Equilibrada"
  parts.join(" / ")

proc extractBuildFilterProfile*(build: AdvisorBuildState, treePlan: TreePlan, charLevel: int,
                                extras: BuildFollowExtras = BuildFollowExtras()): BuildFilterProfile =
  let lv = if charLevel > 0: charLevel else: 1
  result.charLevel = lv
  result.buildName = if build.found and build.buildName.len > 0: build.buildName
                     elif treePlan.title.len > 0: treePlan.title
                     else: "Build Ativa"
  result.className = if build.className.len > 0: build.className else: treePlan.ascendancy
  result.stageName = if build.stageTitle.len > 0: build.stageTitle else: ("Nível " & $lv)
  result.armourClasses = @["Body Armours", "Helmets", "Gloves", "Boots"]

  var itemBlob = extras.currentModsText
  for it in build.items:
    itemBlob.add(" " & it.slot & " " & it.name & " " & it.base)
    for m in it.mods: itemBlob.add(" " & m)
    if it.rarity.toLowerAscii() == "unique":
      if it.name.len > 0: result.uniqueNames.addUnique(it.name)
      if isValidUniqueBase(it.base):
        result.uniqueBases.addUnique(it.base)

  for nb in extras.nextUniqueBases:
    if isValidUniqueBase(nb):
      result.nextUniqueBases.addUnique(nb)
      result.uniqueBases.addUnique(nb)
  for nn in extras.nextUniqueNames:
    result.uniqueNames.addUnique(nn)

  let fbBlob = result.buildName & " " & result.className & " " & result.stageName
  result.weaponClasses = inferWeaponClasses(itemBlob, fbBlob)
  let lowAll = (fbBlob & " " & itemBlob).toLowerAscii()

  let isBowPure = ("Bows" in result.weaponClasses) and ("Sceptres" notin result.weaponClasses)
  if isMinionBuildAdv(build) or "focus" in lowAll or "energy shield" in lowAll or
     "witch" in lowAll or "sorceress" in lowAll or "spirit walker" in lowAll or " mid ci" in lowAll:
    result.preferEs = true
    if not isBowPure:
      result.weaponClasses.addUnique("Focuses")
      result.weaponClasses.addUnique("Shields")
  if "evasion" in lowAll or "bow" in lowAll or "ranger" in lowAll or "deadeye" in lowAll or
     "monk" in lowAll or "huntress" in lowAll or "spirit walker" in lowAll:
    result.preferEv = true
  if "armour" in lowAll or "mace" in lowAll or "warrior" in lowAll or "titan" in lowAll:
    result.preferAr = true

  # Joias/anéis/amuletos recomendados para a build
  if result.preferEs or isMinionBuildAdv(build) or "spirit" in lowAll:
    for jb in ["Prismatic Ring", "Amethyst Ring", "Pearl Ring", "Solar Amulet"]:
      result.jewelleryBases.addUnique(jb)
  elif result.preferEv:
    for jb in ["Prismatic Ring", "Amethyst Ring", "Ruby Ring", "Sapphire Ring", "Topaz Ring"]:
      result.jewelleryBases.addUnique(jb)
  for cb in extras.currentItemBases:
    let cl = cb.toLowerAscii()
    if "ring" in cl or "amulet" in cl or "belt" in cl:
      result.jewelleryBases.addUnique(cb)

  result.hasPendingGems = extras.hasPendingSkillGems or extras.hasPendingSpiritGems or extras.hasPendingSupportGems
  result.minWaystoneTier =
    if lv >= 90: 13
    elif lv >= 82: 9
    elif lv >= 74: 5
    elif lv >= 65: 1
    else: 1
  result.minGemLevel =
    if lv >= 90: 19
    elif lv >= 82: 17
    elif lv >= 72: 14
    elif lv >= 55: 10
    else: max(1, lv div 5)

proc qStr(s: string): string =
  "\"" & s.replace("\"", "") & "\""

proc qList(items: seq[string]): string =
  var parts: seq[string] = @[]
  for it in items:
    parts.add(qStr(it))
  parts.join(" ")

proc normalizeBaseTypeCase(s: string): string =
  const SmallWords = ["of", "the", "and", "to", "in", "with", "for", "a", "an"]
  var parts = s.strip().split(' ')
  var outParts: seq[string] = @[]
  for i, p in parts:
    if p.len == 0: continue
    let low = p.toLowerAscii()
    if i > 0 and low in SmallWords:
      outParts.add(low)
    else:
      var w = low
      w[0] = w[0].toUpperAscii()
      outParts.add(w)
  outParts.join(" ")

proc isEssentialCurrency(s: string): bool =
  let low = s.toLowerAscii()
  for e in EssentialCurrencyBases:
    if e.toLowerAscii() == low: return true
  false

proc generateBuildLootFilter*(prof: BuildFilterProfile, priceByName: Table[string, float], cfg: BuildFilterConfig): string =
  let floorEx = max(0.0, cfg.minExalted)
  var lines: seq[string] = @[]
  lines.add("#name: " & BuildFilterBaseName)
  lines.add("#version: dynamic-nim-v2")
  lines.add("#build: " & prof.buildName.replace("\r", " ").replace("\n", " "))
  lines.add("#stage: " & prof.stageName.replace("\r", " ").replace("\n", " "))
  lines.add("#level: " & $prof.charLevel)
  lines.add("#defense: " & defenseLabel(prof))
  lines.add("#min_exalted: " & formatFloat(floorEx, ffDecimal, 1))
  lines.add("#reload_hotkey: " & BuildFilterReloadHotkey & " -> " & BuildFilterReloadCmd)
  lines.add("# Gerado automaticamente pelo Guia do Exilado Nim (zero memoria do jogo, 100% ToS-safe)")
  lines.add("")

  # 1) Tier S Currency / Drops sempre visíveis
  lines.add("Show # Moedas Tier S")
  lines.add("    Class == \"Currency\"")
  lines.add("    BaseType == \"Mirror of Kalandra\" \"Divine Orb\" \"Perfect Jeweller's Orb\" \"Hinekora's Lock\" \"Fracturing Orb\"")
  lines.add("    SetFontSize 45")
  lines.add("    SetTextColor 255 0 0 255")
  lines.add("    SetBorderColor 255 0 0 255")
  lines.add("    SetBackgroundColor 255 255 255 255")
  lines.add("    PlayAlertSound 6 300")
  lines.add("    PlayEffect Red")
  lines.add("    MinimapIcon 0 Red Star")
  lines.add("")

  # 2) Preços reais da liga (somente BaseTypes válidos!)
  var tierS: seq[string] = @[]
  var tierA: seq[string] = @[]
  var tierB: seq[string] = @[]
  var belowFloor: seq[string] = @[]
  var seenHigh: seq[string] = @[]
  for nm in ["Mirror of Kalandra", "Divine Orb", "Perfect Jeweller's Orb", "Hinekora's Lock", "Fracturing Orb"]:
    seenHigh.addUnique(nm.toLowerAscii())
  for nm in ["Exalted Orb", "Chaos Orb", "Orb of Annulment", "Orb of Chance", "Greater Jeweller's Orb", "Vaal Orb", "Gemcutter's Prism"]:
    tierA.addUnique(nm)
    seenHigh.addUnique(nm.toLowerAscii())
  for k, exVal in priceByName:
    if not isSafeEconomyBaseType(k): continue
    let norm = normalizeBaseTypeCase(k)
    let low = norm.toLowerAscii()
    if low in seenHigh: continue
    if exVal >= 50.0 and tierS.len < 40:
      tierS.addUnique(norm)
      seenHigh.addUnique(low)
    elif exVal >= 5.0 and tierA.len < 60:
      tierA.addUnique(norm)
      seenHigh.addUnique(low)
    elif exVal >= floorEx and tierB.len < 90:
      tierB.addUnique(norm)
      seenHigh.addUnique(low)
    elif exVal > 0.0 and exVal < floorEx and (not isEssentialCurrency(norm)) and belowFloor.len < 80:
      belowFloor.addUnique(norm)
  tierS.sort(); tierA.sort(); tierB.sort(); belowFloor.sort()

  if tierS.len > 0:
    lines.add("Show # Economia da liga >= 50 Ex")
    lines.add("    BaseType == " & qList(tierS))
    lines.add("    SetFontSize 44")
    lines.add("    SetTextColor 255 220 90 255")
    lines.add("    SetBorderColor 255 180 0 255")
    lines.add("    SetBackgroundColor 60 15 10 245")
    lines.add("    PlayAlertSound 6 280")
    lines.add("    PlayEffect Orange")
    lines.add("    MinimapIcon 0 Orange Star")
    lines.add("")

  if tierA.len > 0:
    lines.add("Show # Economia da liga >= 5 Ex")
    lines.add("    BaseType == " & qList(tierA))
    lines.add("    SetFontSize 40")
    lines.add("    SetTextColor 255 235 160 255")
    lines.add("    SetBorderColor 245 195 65 255")
    lines.add("    SetBackgroundColor 42 30 12 240")
    lines.add("    PlayAlertSound 2 220")
    lines.add("    PlayEffect Yellow")
    lines.add("    MinimapIcon 1 Yellow Circle")
    lines.add("")

  if tierB.len > 0:
    lines.add("Show # Economia da liga >= " & formatFloat(floorEx, ffDecimal, 1) & " Ex")
    lines.add("    BaseType == " & qList(tierB))
    lines.add("    SetFontSize 34")
    lines.add("    SetTextColor 225 225 200 255")
    lines.add("    SetBorderColor 165 150 95 255")
    lines.add("    SetBackgroundColor 24 26 30 225")
    lines.add("    MinimapIcon 2 White Circle")
    lines.add("")

  # 3) Uniques da etapa atual e próximas etapas
  if prof.uniqueBases.len > 0:
    lines.add("Show # Bases Unicas da build (etapa atual + proximas)")
    lines.add("    Rarity Unique")
    lines.add("    BaseType == " & qList(prof.uniqueBases))
    lines.add("    SetFontSize 44")
    lines.add("    SetTextColor 255 180 60 255")
    lines.add("    SetBorderColor 255 215 80 255")
    lines.add("    SetBackgroundColor 58 24 8 248")
    lines.add("    PlayAlertSound 6 300")
    lines.add("    PlayEffect Yellow")
    lines.add("    MinimapIcon 0 Yellow Star")
    lines.add("")

  # Segurança: nunca esconder nenhum Unique
  lines.add("Show # Outros Uniques (seguranca)")
  lines.add("    Rarity Unique")
  lines.add("    SetFontSize 38")
  lines.add("    SetTextColor 195 110 40 255")
  lines.add("    SetBorderColor 195 110 40 255")
  lines.add("    SetBackgroundColor 35 18 8 235")
  lines.add("    PlayEffect Brown")
  lines.add("    MinimapIcon 1 Brown Star")
  lines.add("")

  # 4) Raros Tiered (T2-T5) e bases reais da build
  let targetClasses = prof.weaponClasses & prof.armourClasses
  let minIlvl = max(1, prof.charLevel - 10)
  lines.add("Show # Raros Tiered (T2-T5) da build")
  lines.add("    Class == " & qList(targetClasses))
  lines.add("    Rarity Rare")
  lines.add("    UnidentifiedItemTier >= 2")
  lines.add("    SetFontSize 40")
  lines.add("    SetTextColor 255 240 120 255")
  lines.add("    SetBorderColor 90 220 140 255")
  lines.add("    SetBackgroundColor 18 42 28 240")
  lines.add("    PlayEffect Green")
  lines.add("    MinimapIcon 1 Green Diamond")
  lines.add("")

  lines.add("Show # Armas/Offhands da build (ilvl >= " & $minIlvl & ")")
  lines.add("    Class == " & qList(prof.weaponClasses))
  lines.add("    Rarity <= Rare")
  lines.add("    ItemLevel >= " & $minIlvl)
  lines.add("    SetFontSize 36")
  lines.add("    SetTextColor 245 225 140 255")
  lines.add("    SetBorderColor 120 200 255 255")
  lines.add("    SetBackgroundColor 16 28 38 230")
  lines.add("")

  # Bases de Armadura alinhadas com a defesa da build (ES / EV / AR)
  if prof.preferEs:
    lines.add("Show # Armaduras com Energy Shield da build (ilvl >= " & $minIlvl & ")")
    lines.add("    Class == \"Body Armours\" \"Helmets\" \"Gloves\" \"Boots\"")
    lines.add("    Rarity <= Rare")
    lines.add("    ItemLevel >= " & $minIlvl)
    lines.add("    BaseEnergyShield > 0")
    lines.add("    SetFontSize 36")
    lines.add("    SetTextColor 185 235 255 255")
    lines.add("    SetBorderColor 95 190 245 255")
    lines.add("    SetBackgroundColor 14 26 40 230")
    lines.add("")
  if prof.preferEv:
    lines.add("Show # Armaduras com Evasion da build (ilvl >= " & $minIlvl & ")")
    lines.add("    Class == \"Body Armours\" \"Helmets\" \"Gloves\" \"Boots\"")
    lines.add("    Rarity <= Rare")
    lines.add("    ItemLevel >= " & $minIlvl)
    lines.add("    BaseEvasion > 0")
    lines.add("    SetFontSize 35")
    lines.add("    SetTextColor 195 245 205 255")
    lines.add("    SetBorderColor 95 215 135 255")
    lines.add("    SetBackgroundColor 14 32 22 225")
    lines.add("")
  if prof.preferAr:
    lines.add("Show # Armaduras com Armour da build (ilvl >= " & $minIlvl & ")")
    lines.add("    Class == \"Body Armours\" \"Helmets\" \"Gloves\" \"Boots\"")
    lines.add("    Rarity <= Rare")
    lines.add("    ItemLevel >= " & $minIlvl)
    lines.add("    BaseArmour > 0")
    lines.add("    SetFontSize 35")
    lines.add("    SetTextColor 245 210 175 255")
    lines.add("    SetBorderColor 215 140 85 255")
    lines.add("    SetBackgroundColor 34 22 14 225")
    lines.add("")

  # Anéis/Amuletos prioritários da build
  if prof.jewelleryBases.len > 0:
    lines.add("Show # Aneis e Amuletos prioritarios da build")
    lines.add("    BaseType == " & qList(prof.jewelleryBases))
    lines.add("    Rarity <= Rare")
    lines.add("    ItemLevel >= " & $minIlvl)
    lines.add("    SetFontSize 38")
    lines.add("    SetTextColor 255 230 130 255")
    lines.add("    SetBorderColor 240 190 75 255")
    lines.add("    SetBackgroundColor 36 28 14 235")
    lines.add("    MinimapIcon 2 Yellow Triangle")
    lines.add("")

  lines.add("Show # Joias, Acessorios e Charms")
  lines.add("    Class == \"Rings\" \"Amulets\" \"Belts\" \"Jewels\" \"Charms\"")
  lines.add("    Rarity <= Rare")
  lines.add("    ItemLevel >= " & $minIlvl)
  lines.add("    SetFontSize 35")
  lines.add("    SetTextColor 245 230 155 255")
  lines.add("    SetBorderColor 205 170 95 255")
  lines.add("    SetBackgroundColor 26 22 18 225")
  lines.add("")

  # 5) Gemas Brutas & Pedras de Caminho da etapa
  lines.add("Show # Uncut Gems da etapa (ilvl >= " & $prof.minGemLevel & ")")
  lines.add("    BaseType \"Uncut Skill Gem\" \"Uncut Spirit Gem\" \"Uncut Support Gem\"")
  lines.add("    ItemLevel >= " & $prof.minGemLevel)
  lines.add("    SetFontSize 38")
  lines.add("    SetTextColor 120 245 220 255")
  lines.add("    SetBorderColor 70 215 190 255")
  lines.add("    SetBackgroundColor 12 34 32 235")
  lines.add("    MinimapIcon 2 Cyan Triangle")
  lines.add("")

  lines.add("Show # Waystones da etapa (T" & $prof.minWaystoneTier & "+)")
  lines.add("    Class == \"Waystones\"")
  lines.add("    WaystoneTier >= " & $prof.minWaystoneTier)
  lines.add("    SetFontSize 40")
  lines.add("    SetTextColor 255 255 255 255")
  lines.add("    SetBorderColor 220 130 255 255")
  lines.add("    SetBackgroundColor 38 18 52 240")
  lines.add("    PlayEffect Pink")
  lines.add("    MinimapIcon 1 Pink Square")
  lines.add("")

  # 6) Ocultar itens fora da build e abaixo do piso (modo estrito)
  if cfg.strictMode:
    if belowFloor.len > 0:
      lines.add("Hide # Currency / itens abaixo do piso (" & formatFloat(floorEx, ffDecimal, 1) & " Ex)")
      lines.add("    BaseType == " & qList(belowFloor))
      lines.add("")
    const AllWeapons = [
      "Sceptres", "Wands", "Staves", "Quarterstaves", "Bows", "Quivers",
      "Crossbows", "One Hand Maces", "Two Hand Maces", "Spears", "Bucklers",
      "Focuses", "Shields"
    ]
    var offWeapons: seq[string] = @[]
    for wc in AllWeapons:
      var keep = false
      for bw in prof.weaponClasses:
        if bw.toLowerAscii() == wc.toLowerAscii():
          keep = true; break
      if not keep: offWeapons.add(wc)
    if offWeapons.len > 0:
      lines.add("Hide # Armas fora da build (T1-T2)")
      lines.add("    Class == " & qList(offWeapons))
      lines.add("    Rarity <= Rare")
      lines.add("    UnidentifiedItemTier < 3")
      lines.add("")
    if (prof.preferEs or prof.preferEv) and not prof.preferAr:
      lines.add("Hide # Armadura pura fora da build (ES/EV)")
      lines.add("    Class == \"Body Armours\" \"Helmets\" \"Gloves\" \"Boots\"")
      lines.add("    Rarity <= Rare")
      lines.add("    UnidentifiedItemTier < 3")
      lines.add("    BaseArmour > 0")
      lines.add("    BaseEnergyShield == 0")
      lines.add("    BaseEvasion == 0")
      lines.add("")
    elif prof.preferAr and not prof.preferEs and not prof.preferEv:
      lines.add("Hide # ES/EV puro fora da build (Armour)")
      lines.add("    Class == \"Body Armours\" \"Helmets\" \"Gloves\" \"Boots\"")
      lines.add("    Rarity <= Rare")
      lines.add("    UnidentifiedItemTier < 3")
      lines.add("    BaseArmour == 0")
      lines.add("")
    if prof.charLevel >= 65:
      lines.add("Hide # Equipamentos normais/magicos de baixo valor no endgame")
      lines.add("    Class == \"Body Armours\" \"Helmets\" \"Gloves\" \"Boots\"")
      lines.add("    Rarity <= Magic")
      lines.add("    UnidentifiedItemTier < 2")
      lines.add("")

  # Fallback seguro: currency não listada continua visível compacta
  lines.add("Show # Demais Currency")
  lines.add("    Class == \"Currency\"")
  lines.add("    SetFontSize 30")
  lines.add("")

  result = lines.join("\n")

proc resolveBuildFilterDir(): string =
  if gBuildFilterDirOverride.len > 0: return gBuildFilterDirOverride
  let dirs = gameFilterDirs()
  if dirs.len > 0: return dirs[0]
  getEnv("USERPROFILE") / "Documents" / "My Games" / "Path of Exile 2"

proc loadBuildFilterConfig*(dataDir: string): BuildFilterConfig =
  result = defaultBuildFilterConfig()
  let base = if gBuildFilterDataDirOverride.len > 0: gBuildFilterDataDirOverride else: dataDir
  let fp = base / BuildFilterConfigFile
  if not fileExists(fp): return
  try:
    let j = parseFile(fp)
    if j.kind != JObject: return
    result.enabled = j{"enabled"}.getBool(true)
    result.strictMode = j{"strictMode"}.getBool(true)
    result.minExalted = max(0.0, j{"minExalted"}.getFloat(1.0))
    result.lastHash = j{"lastHash"}.getStr("")
    result.lastSyncAt = int64(j{"lastSyncAt"}.getFloat(0.0))
    result.lastBuildName = j{"lastBuildName"}.getStr("")
    result.lastLevel = j{"lastLevel"}.getInt(0)
  except CatchableError:
    discard

proc saveBuildFilterConfig*(dataDir: string, cfg: BuildFilterConfig): bool =
  let base = if gBuildFilterDataDirOverride.len > 0: gBuildFilterDataDirOverride else: dataDir
  try:
    createDir(base)
    let fp = base / BuildFilterConfigFile
    let tmp = fp & ".tmp"
    let j = %*{
      "enabled": cfg.enabled,
      "strictMode": cfg.strictMode,
      "minExalted": max(0.0, cfg.minExalted),
      "lastHash": cfg.lastHash,
      "lastSyncAt": cfg.lastSyncAt,
      "lastBuildName": cfg.lastBuildName,
      "lastLevel": cfg.lastLevel
    }
    writeFile(tmp, $j)
    if fileExists(fp): removeFile(fp)
    moveFile(tmp, fp)
    true
  except CatchableError:
    false

proc buildFilterProfileToJson*(prof: BuildFilterProfile): JsonNode =
  %*{
    "buildName": prof.buildName,
    "className": prof.className,
    "charLevel": prof.charLevel,
    "stageName": prof.stageName,
    "defenseLabel": defenseLabel(prof),
    "weaponClasses": prof.weaponClasses,
    "armourClasses": prof.armourClasses,
    "jewelleryBases": prof.jewelleryBases,
    "uniqueNames": prof.uniqueNames,
    "uniqueBases": prof.uniqueBases,
    "nextUniqueBases": prof.nextUniqueBases,
    "minWaystoneTier": prof.minWaystoneTier,
    "minGemLevel": prof.minGemLevel,
    "preferEs": prof.preferEs,
    "preferEv": prof.preferEv,
    "preferAr": prof.preferAr,
    "hasPendingGems": prof.hasPendingGems,
    "livePricesCount": prof.livePricesCount
  }

proc syncBuildLootFilter*(dataDir, filterDir: string, prof: BuildFilterProfile,
                          priceByName: Table[string, float], cfg: var BuildFilterConfig,
                          reason = "manual"): JsonNode =
  let effDir = if filterDir.len > 0: filterDir else: resolveBuildFilterDir()
  let targetPath = effDir / BuildFilterFileName
  let content = generateBuildLootFilter(prof, priceByName, cfg)
  let h = fnv1a64Hex(content)
  var changed = false
  if h != cfg.lastHash or not fileExists(targetPath):
    try:
      createDir(effDir)
      if fileExists(targetPath):
        copyFile(targetPath, targetPath & ".bak")
      let tmp = targetPath & ".tmp"
      writeFile(tmp, content)
      if fileExists(targetPath): removeFile(targetPath)
      moveFile(tmp, targetPath)
      changed = true
      cfg.lastHash = h
      cfg.lastSyncAt = int64(epochTime() * 1000.0)
      cfg.lastBuildName = prof.buildName
      cfg.lastLevel = prof.charLevel
      discard saveBuildFilterConfig(dataDir, cfg)
    except CatchableError as e:
      return %*{"ok": false, "error": e.msg, "path": targetPath}
  %*{
    "ok": true,
    "changed": changed,
    "hash": h,
    "path": targetPath,
    "file": BuildFilterFileName,
    "reloadCommand": BuildFilterReloadCmd,
    "reloadHotkey": BuildFilterReloadHotkey,
    "message": "Filtro da build atualizado (Nv. " & $prof.charLevel & ") — aperte " & BuildFilterReloadHotkey & " para recarregar",
    "buildName": prof.buildName,
    "stageName": prof.stageName,
    "defenseLabel": defenseLabel(prof),
    "level": prof.charLevel,
    "uniqueCount": prof.uniqueBases.len,
    "livePricesCount": prof.livePricesCount,
    "weaponClasses": prof.weaponClasses,
    "strictMode": cfg.strictMode,
    "minExalted": cfg.minExalted,
    "enabled": cfg.enabled,
    "reason": reason,
    "bytes": content.len
  }

proc buildFilterStatusJson*(dataDir: string, prof: BuildFilterProfile, cfg: BuildFilterConfig): JsonNode =
  let effDir = resolveBuildFilterDir()
  let targetPath = effDir / BuildFilterFileName
  %*{
    "ok": true,
    "enabled": cfg.enabled,
    "strictMode": cfg.strictMode,
    "minExalted": cfg.minExalted,
    "lastHash": cfg.lastHash,
    "lastSyncAt": cfg.lastSyncAt,
    "exists": fileExists(targetPath),
    "path": targetPath,
    "file": BuildFilterFileName,
    "reloadCommand": BuildFilterReloadCmd,
    "reloadHotkey": BuildFilterReloadHotkey,
    "profile": buildFilterProfileToJson(prof)
  }
