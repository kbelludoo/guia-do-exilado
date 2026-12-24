## Sell Valuation Engine ("Quanto vale para vender") for Path of Exile 2 (PT-BR & EN).
## Translates PT-BR clipboard items to EN via MBVM-DB (`poe2_knowledge.mbvm8k2`),
## queries cached `poe.ninja` across all PoE 2 categories with real primary/rates conversion
## to Exalted / Chaos / Divine, falls back optionally to Trade API median, and scores
## Rare items via NNUE + PoE 2 1.0 affix heuristics.

import std/[json, strutils, tables, algorithm, math, sequtils]
import item_parser, mbvm_poe2_store, pob_trader_pipeline, poe2_ai_advisor, trade_client, economy_stash

type
  NinjaSellHit* = object
    found*: bool
    category*: string
    matchedName*: string
    exalted*: float
    chaos*: float
    divine*: float
    listings*: int
    change7d*: float
    hasChange*: bool
    detailsId*: string

proc encUrlPart(s: string): string =
  const Hex = "0123456789ABCDEF"
  for ch in s:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '-', '_', '.', '~'}:
      result.add(ch)
    elif ch == ' ':
      result.add("%20")
    else:
      let b = uint8(ord(ch))
      result.add('%')
      result.add(Hex[int(b shr 4)])
      result.add(Hex[int(b and 0xF)])

proc isValidPos(v: float): bool {.inline.} =
  v > 0.0 and v < 1.0e9 and classify(v) notin {fcNaN, fcInf, fcNegInf}

proc round2(v: float): float {.inline.} =
  if not isValidPos(v) and v != 0.0: return 0.0
  round(v * 100.0) / 100.0

proc resolveCurrencyRates*(league: string, eco: EconomyState): tuple[divInEx, chaosInEx: float, live: bool] =
  var divInEx = if isValidPos(eco.divineInExalted): eco.divineInExalted else: 120.0
  var chaosInEx = eco.priceByName.getOrDefault("chaos orb", 0.0)
  if not isValidPos(chaosInEx): chaosInEx = 10.0
  var live = false

  if league.len > 0:
    let ov = fetchNinjaOverview(league, "Currency")
    if ov.ok and ov.data != nil and ov.data.kind == JObject:
      let primary = ov.data{"primary"}.getStr("divine").toLowerAscii()
      let rates = ov.data{"rates"}
      let lines = ov.data{"lines"}
      if primary == "divine":
        if rates != nil and rates.hasKey("exalted"):
          let rEx = rates["exalted"].getFloat(0.0)
          if isValidPos(rEx):
            divInEx = rEx
            live = true
        elif lines != nil and lines.hasKey("exalted"):
          # primaryValue of exalted in divine
          let exInDiv = lines["exalted"]{"value"}.getFloat(0.0)
          if isValidPos(exInDiv):
            divInEx = 1.0 / exInDiv
            live = true
        if rates != nil and rates.hasKey("chaos"):
          let rCh = rates["chaos"].getFloat(0.0)
          if isValidPos(rCh):
            chaosInEx = divInEx / rCh
            live = true
        elif lines != nil and lines.hasKey("chaos"):
          let chInDiv = lines["chaos"]{"value"}.getFloat(0.0)
          if isValidPos(chInDiv):
            chaosInEx = chInDiv * divInEx
            live = true
      elif primary == "exalted":
        if lines != nil and lines.hasKey("divine"):
          let d = lines["divine"]{"value"}.getFloat(0.0)
          if isValidPos(d):
            divInEx = d
            live = true
        if lines != nil and lines.hasKey("chaos"):
          let c = lines["chaos"]{"value"}.getFloat(0.0)
          if isValidPos(c):
            chaosInEx = c
            live = true
      elif primary == "chaos":
        if rates != nil and rates.hasKey("exalted"):
          let rEx = rates["exalted"].getFloat(0.0)
          if isValidPos(rEx):
            chaosInEx = rEx
            live = true
        if rates != nil and rates.hasKey("divine"):
          let rDiv = rates["divine"].getFloat(0.0)
          if isValidPos(rDiv):
            divInEx = chaosInEx / rDiv
            live = true
  (divInEx, chaosInEx, live)

proc ninjaRatesToExalted*(overview: JsonNode, divInEx, chaosInEx: float): float =
  ## Converts one unit of `overview.primary` into Exalted Orbs.
  let safeDiv = if isValidPos(divInEx): divInEx else: 120.0
  let safeChaos = if isValidPos(chaosInEx): chaosInEx else: 10.0
  if overview == nil or overview.kind != JObject:
    return safeDiv
  let primary = overview{"primary"}.getStr("divine").toLowerAscii()
  let rates = overview{"rates"}
  if primary == "exalted":
    return 1.0
  elif primary == "divine":
    if rates != nil and rates.hasKey("exalted"):
      let rEx = rates["exalted"].getFloat(0.0)
      if isValidPos(rEx): return rEx
    return safeDiv
  elif primary == "chaos":
    if rates != nil and rates.hasKey("exalted"):
      let rEx = rates["exalted"].getFloat(0.0)
      if isValidPos(rEx): return rEx
    return safeChaos
  safeDiv

proc inferNinjaCategories*(item: ParsedItem, enName, enBase, enClass: string): seq[string] =
  let nm = normalizePtKey(enName)
  let bt = normalizePtKey(enBase)
  let cls = normalizePtKey(enClass)
  let combo = nm & " " & bt & " " & cls

  if item.rarity == irUnique:
    if anyIt(["ring", "rings", "amulet", "amulets", "belt", "belts", "anel", "amuleto", "cinto"], it in cls):
      return @["UniqueAccessories", "UniqueArmours", "UniqueWeapons"]
    if anyIt(["helmet", "helmets", "body armour", "body armours", "gloves", "boots", "shield", "shields", "buckler", "bucklers", "focus", "foci", "quiver", "quivers", "elmo", "peitoral", "luvas", "botas", "escudo"], it in cls):
      return @["UniqueArmours", "UniqueAccessories", "UniqueWeapons"]
    if "flask" in combo or "frasco" in combo:
      return @["UniqueFlasks"]
    if "charm" in combo or "patua" in combo:
      return @["UniqueCharms"]
    if "jewel" in combo or "joia" in combo:
      return @["UniqueJewels"]
    if "relic" in combo or "reliquia" in combo:
      return @["UniqueRelics"]
    if "tablet" in combo or "tabua" in combo:
      return @["UniqueTablets"]
    if anyIt(["sword", "axe", "mace", "sceptre", "spear", "flail", "bow", "staff", "staves", "wand", "dagger", "claw", "crossbow", "quarterstaff", "talisman", "weapon", "cetro", "talisma", "maca", "arco", "besta", "cajado", "varinha"], it in cls):
      return @["UniqueWeapons", "UniqueArmours", "UniqueAccessories"]
    return @["UniqueAccessories", "UniqueArmours", "UniqueWeapons"]

  if item.rarity == irGem:
    return @["UncutGems", "LineageSupportGems"]

  # Currency / Socketables / Consumables
  if "idol" in combo or "idolo" in combo:
    return @["Idols", "Ritual", "Currency"]
  if "soul core" in combo or "nucleo dalma" in combo or "nucleo da alma" in combo:
    return @["SoulCores", "Currency"]
  if "rune" in combo or "runa" in combo:
    return @["Runes", "Currency"]
  if "essence" in combo or "essencia" in combo:
    return @["Essences", "Currency"]
  if "omen" in combo or "pressagio" in combo:
    return @["Ritual", "Currency"]
  if anyIt(["waystone", "tablet", "splinter", "breachstone", "fragment", "pedra-guia", "tabua", "fragmento"], it in combo):
    return @["Fragments", "Breach", "Delirium", "Expedition", "Currency"]
  if "forgemark" in combo or "marca da forja" in combo:
    return @["Forgemarks", "Currency"]
  if item.rarity == irCurrency:
    return @["Currency", "Idols", "Runes", "SoulCores", "Essences", "Ritual", "Fragments", "Expedition", "Delirium", "Breach", "Abyss", "Verisium", "Forgemarks"]
  @[]

proc lookupNinjaSellPrice*(
  league, enName, enBase: string,
  categories: seq[string],
  divInEx, chaosInEx: float
): NinjaSellHit =
  if league.len == 0 or categories.len == 0:
    return
  let targetName = normalizePtKey(enName)
  let targetBase = normalizePtKey(enBase)
  if targetName.len == 0 and targetBase.len == 0:
    return

  for cat in categories:
    let ov = fetchNinjaOverview(league, cat)
    if not ov.ok or ov.data == nil or ov.data.kind != JObject:
      continue
    let lines = ov.data{"lines"}
    if lines == nil or lines.kind != JObject:
      continue
    let unitToEx = ninjaRatesToExalted(ov.data, divInEx, chaosInEx)
    var bestVal = 0.0
    var bestName = ""
    var bestListings = 0
    var bestChange = 0.0
    var bestHasChange = false
    var bestDetailsId = ""
    var bestScore = 0

    for id, row in lines:
      if row == nil or row.kind != JObject: continue
      let rn = normalizePtKey(row{"name"}.getStr(id))
      let rb = normalizePtKey(row{"base"}.getStr(""))
      let v = row{"value"}.getFloat(0.0)
      if not isValidPos(v): continue
      var score = 0
      if targetName.len > 0 and rn == targetName:
        score = 10
        if targetBase.len > 0 and rb == targetBase:
          score = 20
      elif targetBase.len > 0 and rn == targetBase and rb.len == 0:
        score = 5
      if score > bestScore:
        bestScore = score
        bestVal = v
        bestName = row{"name"}.getStr(id)
        bestListings = if row.hasKey("listings") and row["listings"].kind in {JInt, JFloat}: row["listings"].getInt(0)
                       elif row.hasKey("volume") and row["volume"].kind in {JInt, JFloat}: int(row["volume"].getFloat(0.0))
                       else: 0
        if row.hasKey("change") and row["change"].kind in {JInt, JFloat}:
          bestChange = row["change"].getFloat(0.0)
          bestHasChange = true
        else:
          bestChange = 0.0
          bestHasChange = false
        bestDetailsId = row{"detailsId"}.getStr(id)

    if bestScore > 0 and isValidPos(bestVal):
      let exVal = bestVal * unitToEx
      let chVal = if isValidPos(chaosInEx): exVal / chaosInEx else: 0.0
      let dvVal = if isValidPos(divInEx): exVal / divInEx else: 0.0
      return NinjaSellHit(
        found: true,
        category: cat,
        matchedName: bestName,
        exalted: exVal,
        chaos: chVal,
        divine: dvVal,
        listings: bestListings,
        change7d: bestChange,
        hasChange: bestHasChange,
        detailsId: bestDetailsId,
      )

proc listingToExalted(amt: float, cur: string, divInEx, chaosInEx: float): float =
  if not isValidPos(amt): return 0.0
  let c = cur.strip().toLowerAscii()
  if "div" in c: amt * (if isValidPos(divInEx): divInEx else: 120.0)
  elif "chaos" in c or c == "c": amt * (if isValidPos(chaosInEx): chaosInEx else: 10.0)
  elif "ex" in c: amt
  elif "alch" in c: amt * 0.25
  elif "vaal" in c: amt * 0.5
  elif "aug" in c: amt * 0.21
  else: 0.0

proc medianFloat(vals: seq[float]): float =
  if vals.len == 0: return 0.0
  var s = vals
  s.sort(system.cmp[float])
  let n = s.len
  if n mod 2 == 1: s[n div 2]
  else: (s[n div 2 - 1] + s[n div 2]) * 0.5

proc buildSellTradeUrl(league: string, item: ParsedItem, enName, enBase: string): string =
  let lg = if league.len > 0: league else: "Standard"
  var q = %*{
    "status": {"option": "securable"},
    "stats": [{"type": "and", "filters": []}],
  }
  if item.rarity == irUnique and enName.len > 0:
    q["name"] = %enName
    if enBase.len > 0 and normalizePtKey(enBase) != normalizePtKey(enName):
      q["type"] = %enBase
  elif enBase.len > 0 and item.rarity in [irNormal, irMagic, irRare, irCurrency]:
    q["type"] = %enBase
  elif enName.len > 0:
    q["term"] = %enName
  let payload = %*{"query": q, "sort": {"price": "asc"}}
  "https://www.pathofexile.com/trade2/search/poe2/" & encUrlPart(lg) & "?q=" & encUrlPart($payload)

proc scoreRareAffixBonus(item: ParsedItem, advItem: AdvisorParsedItem): tuple[minEx, maxEx: float, reasons: seq[string]] =
  var minEx = 0.0
  var maxEx = 0.0
  var reasons: seq[string] = @[]

  if advItem.minionLvl >= 3:
    minEx += 15.0; maxEx += 50.0
    reasons.add("+" & $advItem.minionLvl & " Níveis de Lacaio (muito procurado)")
  elif advItem.minionLvl == 2:
    minEx += 3.0; maxEx += 14.0
    reasons.add("+2 Níveis de Lacaio")
  elif advItem.minionLvl == 1 and advItem.spirit >= 30:
    minEx += 1.0; maxEx += 5.0
    reasons.add("+1 Lacaio + Spirit alto")

  if advItem.spellLvl >= 4:
    minEx += 12.0; maxEx += 45.0
    reasons.add("+" & $advItem.spellLvl & " Níveis de Magia")
  elif advItem.spellLvl >= 2:
    minEx += 2.0; maxEx += 8.0
    reasons.add("+" & $advItem.spellLvl & " Níveis de Magia")

  if advItem.spirit >= 45:
    minEx += 5.0; maxEx += 20.0
    reasons.add("+" & $advItem.spirit & " Spirit alto")
  elif advItem.spirit >= 30:
    minEx += 1.5; maxEx += 6.0
    reasons.add("+" & $advItem.spirit & " Spirit")

  if advItem.slot == "boots" and advItem.moveSpeed >= 30:
    minEx += 4.0; maxEx += 18.0
    reasons.add("Bota 30%+ MS")
  elif advItem.slot == "boots" and advItem.moveSpeed >= 25:
    minEx += 1.5; maxEx += 6.0
    reasons.add("Bota " & $advItem.moveSpeed & "% MS")

  if advItem.totalEleRes >= 85 and advItem.life >= 70:
    minEx += 8.0; maxEx += 30.0
    reasons.add("Vida +" & $advItem.life & " & EleRes " & $advItem.totalEleRes & "%")
  elif advItem.totalEleRes >= 60 and advItem.life >= 50:
    minEx += 2.0; maxEx += 8.0
    reasons.add("Vida +" & $advItem.life & " & EleRes " & $advItem.totalEleRes & "%")
  elif advItem.totalEleRes >= 65:
    minEx += 1.0; maxEx += 4.0
    reasons.add("EleRes " & $advItem.totalEleRes & "%")

  if advItem.chaosRes >= 20:
    minEx += 2.0; maxEx += 8.0
    reasons.add("ChaosRes +" & $advItem.chaosRes & "%")

  if advItem.energyShield >= 220:
    minEx += 4.0; maxEx += 16.0
    reasons.add("ES alto (" & $advItem.energyShield & ")")

  if item.totalDps >= 400.0:
    minEx += 15.0; maxEx += 60.0
    reasons.add("DPS arma muito alto (" & formatFloat(item.totalDps, ffDecimal, 0) & ")")
  elif item.totalDps >= 220.0:
    minEx += 3.0; maxEx += 12.0
    reasons.add("DPS arma bom (" & formatFloat(item.totalDps, ffDecimal, 0) & ")")

  for line in item.explicits:
    let ln = normalizePtKey(line)
    if "allies in your presence" in ln or "aliados em sua presenca" in ln:
      minEx += 1.0; maxEx += 4.0
      reasons.add("Buff de Aliados em sua Presença")
      break

  if item.itemLevel >= 81 and advItem.rarity == "rare":
    reasons.add("iLvl " & $item.itemLevel & " (base endgame)")

  (minEx, maxEx, reasons)

proc fmtPricePt(exVal, chaosVal, divVal: float): string =
  if divVal >= 1.0:
    result = formatFloat(divVal, ffDecimal, 2) & " Div (~" & formatFloat(exVal, ffDecimal, 1) & " Ex)"
  elif exVal >= 1.0:
    result = formatFloat(exVal, ffDecimal, 1) & " Ex (~" & formatFloat(chaosVal, ffDecimal, 2) & " c)"
  elif exVal > 0.0:
    result = formatFloat(exVal, ffDecimal, 2) & " Ex"
  else:
    result = "< 1 Ex"

proc verdictForValue(exVal: float, highLiquidity: bool, isConsumable: bool): string =
  if exVal >= 25.0:
    if isConsumable or highLiquidity: "VENDER NA ANGE (Alta liquidez)" else: "VENDER NO TRADE (Valioso)"
  elif exVal >= 2.0:
    if isConsumable: "VENDER NA ANGE" else: "VENDER NO TRADE"
  elif exVal >= 0.8:
    "VENDER BARATO (1 Ex)"
  else:
    "VENDOR / DESENCANTAR"

proc evaluateSellValue*(
  rawText, league: string,
  charLevel: int,
  kb: Poe2KnowledgeIndex,
  adv: AdvisorEngine,
  eco: EconomyState,
  tradeCookie = "",
  allowTradeFallback = false,
  skipNetwork = false
): JsonNode =
  let item = parseItemText(rawText)
  if not item.valid:
    return %*{"ok": false, "error": "Nenhum item válido copiado (use Ctrl+C no PoE 2)."}

  let enName = kb.translatePtToEn(item.name)
  let enBase = kb.translatePtToEn(item.baseType)
  let enClass = kb.translatePtToEn(item.itemClass)
  let ptName = if item.lang == "pt": item.name else: kb.translateEnToPt(item.name)
  let ptBase = if item.lang == "pt": item.baseType else: kb.translateEnToPt(item.baseType)

  let lookupTarget = if item.rarity == irUnique or item.rarity == irCurrency or item.rarity == irGem:
    enName
  else:
    enBase
  let poe2dbUrl = kb.poe2dbPtUrl(lookupTarget)
  let kbEntry = kb.lookupPoe2Entry(lookupTarget)
  let tradeUrl = buildSellTradeUrl(league, item, enName, enBase)

  let rates = if skipNetwork:
    (
      divInEx: (if isValidPos(eco.divineInExalted): eco.divineInExalted else: 120.0),
      chaosInEx: (if isValidPos(eco.priceByName.getOrDefault("chaos orb", 0.0)): eco.priceByName.getOrDefault("chaos orb", 0.0) else: 10.0),
      live: false
    )
  else:
    resolveCurrencyRates(league, eco)

  let divInEx = rates.divInEx
  let chaosInEx = rates.chaosInEx
  let cats = inferNinjaCategories(item, enName, enBase, enClass)
  let isConsumable = item.rarity in [irCurrency, irGem] or ("Idols" in cats) or ("Runes" in cats) or ("SoulCores" in cats)

  # Priority 1: poe.ninja exact market price (Uniques, Currency, Idols, Runes, SoulCores, Essences, Gems)
  var ninjaHit = NinjaSellHit()
  if not skipNetwork and cats.len > 0:
    ninjaHit = lookupNinjaSellPrice(league, enName, enBase, cats, divInEx, chaosInEx)

  var source = ""
  var minEx = 0.0
  var maxEx = 0.0
  var estEx = 0.0
  var listings = 0
  var change7d = 0.0
  var hasChange = false
  var reasons: seq[string] = @[]
  var summaryPt = ""
  var sellVerdict = ""

  if ninjaHit.found:
    source = "poe.ninja (" & ninjaHit.category & ")"
    estEx = ninjaHit.exalted
    minEx = ninjaHit.exalted * 0.90
    maxEx = ninjaHit.exalted * 1.15
    listings = ninjaHit.listings
    change7d = ninjaHit.change7d
    hasChange = ninjaHit.hasChange
    sellVerdict = verdictForValue(estEx, listings >= 15, isConsumable)
    summaryPt = fmtPricePt(estEx, ninjaHit.chaos, ninjaHit.divine) & " · " & source
    if listings > 0:
      reasons.add($listings & " anúncios/volume na liga " & league)
    if hasChange:
      let sign = if change7d >= 0.0: "+" else: ""
      reasons.add("Tendência 7d: " & sign & formatFloat(change7d, ffDecimal, 1) & "%")
    if kbEntry.found and kbEntry.entry.summary.len > 0:
      reasons.add("MBVM: " & kbEntry.entry.summary)
  else:
    # Priority 2: Optional Trade API median (never bypasses Cloudflare)
    var usedTrade = false
    if allowTradeFallback and not skipNetwork:
      let tr = checkItemPrice(item, league, "en", tradeCookie, enName, enBase)
      if tr.ok and tr.listings.len > 0:
        var valsEx: seq[float] = @[]
        for lst in tr.listings:
          let vx = listingToExalted(lst.amount, lst.currency, divInEx, chaosInEx)
          if isValidPos(vx): valsEx.add(vx)
        if valsEx.len > 0:
          valsEx.sort(system.cmp[float])
          # Skip obvious single price-fixer when >= 3 listings
          let sliceStart = if valsEx.len >= 3: 1 else: 0
          let trimmed = valsEx[sliceStart .. ^1]
          estEx = medianFloat(trimmed)
          minEx = trimmed[0]
          maxEx = trimmed[^1]
          listings = tr.totalHits
          source = "Trade API (mediana)"
          usedTrade = true
          sellVerdict = verdictForValue(estEx, listings >= 20, isConsumable)
          summaryPt = fmtPricePt(estEx, estEx / chaosInEx, estEx / divInEx) & " · " & $listings & " anúncios"
          reasons.add("Mediana de " & $trimmed.len & " anúncios ao vivo (sem o 1º price-fixer)")

    # Priority 3: Offline / Rare estimation via NNUE + MBVM + PoE 2 1.0 affix rules
    if not usedTrade:
      var enriched = initTable[string, float]()
      for k, v in eco.priceByName:
        enriched[k] = v
      if enName.len > 0:
        let exactEco = eco.priceByName.getOrDefault(enName.toLowerAscii(), 0.0)
        if exactEco > 0.0:
          enriched[item.name.strip().toLowerAscii()] = exactEco
      let ev = adv.evalItemAdvisor(rawText, league, charLevel, enriched)
      let nnueEx = if ev{"ok"}.getBool(): ev{"est_exalted"}.getFloat(0.0) else: 0.0
      let advIt = parseAdvisorItem(rawText)
      let bonus = scoreRareAffixBonus(item, advIt)
      for r in bonus.reasons: reasons.add(r)

      if ev{"price_source"}.getStr("") == "poe.ninja" and nnueEx > 0.0:
        source = "poe.ninja (cache)"
        estEx = nnueEx
        minEx = nnueEx * 0.90
        maxEx = nnueEx * 1.15
      else:
        source = "MBVM+NNUE (estimativa)"
        minEx = max(0.0, max(bonus.minEx, nnueEx * 0.6))
        maxEx = max(minEx, max(bonus.maxEx, nnueEx * 1.4))
        estEx = if bonus.maxEx > 0.0: (minEx + maxEx) * 0.5 else: nnueEx
        if kbEntry.found and kbEntry.entry.summary.len > 0:
          reasons.add("MBVM: " & kbEntry.entry.summary)

      if item.rarity == irRare and estEx >= 1.0:
        sellVerdict = "VENDER NO TRADE (Conferir rolls)"
      elif item.rarity == irUnique and estEx < 1.0:
        sellVerdict = "GUARDAR / CHECAR NO TRADE"
      else:
        sellVerdict = verdictForValue(estEx, false, isConsumable)

      summaryPt = fmtPricePt(estEx, (if isValidPos(chaosInEx): estEx / chaosInEx else: 0.0),
                                   (if isValidPos(divInEx): estEx / divInEx else: 0.0)) & " · " & source

  let estChaos = if isValidPos(chaosInEx): estEx / chaosInEx else: 0.0
  let estDiv = if isValidPos(divInEx): estEx / divInEx else: 0.0

  %*{
    "ok": true,
    "lang": item.lang,
    "rarity": $item.rarity,
    "name_pt": ptName,
    "name_en": enName,
    "base_pt": ptBase,
    "base_en": enBase,
    "class_en": enClass,
    "item_level": item.itemLevel,
    "source": source,
    "est_exalted": round2(estEx),
    "min_exalted": round2(minEx),
    "max_exalted": round2(maxEx),
    "est_chaos": round2(estChaos),
    "est_divine": round2(estDiv),
    "price_display": fmtPricePt(estEx, estChaos, estDiv),
    "divine_in_ex": round2(divInEx),
    "chaos_in_ex": round2(chaosInEx),
    "listings": listings,
    "has_change_7d": hasChange,
    "change_7d": round2(change7d),
    "sell_verdict": sellVerdict,
    "summary_pt": summaryPt,
    "reasons": reasons,
    "poe2db_url": poe2dbUrl,
    "trade_search_url": tradeUrl,
    "kb_from_mbvm": kb.fromMbvm,
    "kb_summary": (if kbEntry.found: kbEntry.entry.summary else: ""),
    "is_consumable": isConsumable,
  }
