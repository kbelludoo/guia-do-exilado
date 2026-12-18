## PoE 2 Tactical Kit — Exclusive Path of Exile 2 gameplay assistant modules:
## 1. Waystone & Atlas Danger Analyzer
## 2. Trial of the Sekhemas & Trial of Chaos Helper
## 3. Spirit Budget & Uncut Gem Breakpoints
## 4. Automatic Pre-Boss Readiness Alerts (verified areas.json IDs)
## 5. Craft 2.0 Guide (Omens, Soul Cores, Runes, Vaal Odds) & Alva Currency Spread
## 6. Passive Session Telemetry (Client.txt only, 100% ToS-safe)

import std/[json, strutils, math]

type
  ZoneSessionRecord* = object
    areaId*: string
    name*: string
    level*: int
    durationSec*: float
    deaths*: int
    isTown*: bool

  SessionTelemetry* = object
    sessionStartMs*: uint64
    currentZoneId*: string
    currentZoneName*: string
    currentZoneLevel*: int
    currentZoneStartMs*: uint64
    currentZoneIsTown*: bool
    currentZoneDeaths*: int
    combatMs*: uint64
    townMs*: uint64
    zonesEntered*: int
    mapsCompleted*: int
    deaths*: int
    levelsGained*: int
    startCharLevel*: int
    lastCharLevel*: int
    recentZones*: seq[ZoneSessionRecord]

  ModRule = object
    needle: string
    label: string
    severity: string ## "brick", "high", "medium", "reward"
    profiles: string ## comma-separated affected build profiles or "all"
    note: string

const
  WaystoneRules = [
    ModRule(needle: "reflect", label: "Reflect de Dano", severity: "brick", profiles: "all",
      note: "Risco de morte instantânea ao atacar."),
    ModRule(needle: "cannot regenerate", label: "Sem Regeneração (Vida/Mana)", severity: "brick", profiles: "all,life,es",
      note: "Desliga regen de Vida/ES/Mana — exige leech ou frascos."),
    ModRule(needle: "no regeneration", label: "Sem Regeneração", severity: "brick", profiles: "all,life,es",
      note: "Sem recuperação passiva."),
    ModRule(needle: "maximum resistances", label: "-Resistência Máxima", severity: "brick", profiles: "all",
      note: "Aumenta drasticamente o dano elemental recebido."),
    ModRule(needle: "elemental weakness", label: "Elemental Weakness", severity: "high", profiles: "all",
      note: "Verifique se suas resistências estão com folga acima de 75%."),
    ModRule(needle: "penetrate", label: "Penetração Elemental", severity: "high", profiles: "all",
      note: "Ignora parte do cap de resistência — letal em bosses."),
    ModRule(needle: "critical strike", label: "Crítico + Dano Crítico", severity: "high", profiles: "all",
      note: "Risco alto de one-shot com packs raros."),
    ModRule(needle: "extra damage as", label: "Dano Extra Elemental/Caos", severity: "high", profiles: "all",
      note: "Multiplica dano de projéteis e slams."),
    ModRule(needle: "temporal chains", label: "Temporal Chains", severity: "high", profiles: "all",
      note: "Reduz muito velocidade de ação/movimento."),
    ModRule(needle: "enfeeble", label: "Enfeeble", severity: "medium", profiles: "all",
      note: "Corta dano e precisão."),
    ModRule(needle: "vulnerability", label: "Vulnerability", severity: "high", profiles: "all,evasion,es",
      note: "Aumenta dano físico recebido e sangramento."),
    ModRule(needle: "less recovery", label: "Menos Recuperação", severity: "high", profiles: "life,es,minion",
      note: "Reduz regen, leech e frascos."),
    ModRule(needle: "less armour", label: "Menos Armour", severity: "medium", profiles: "armour",
      note: "Enfraquece mitigação física."),
    ModRule(needle: "less evasion", label: "Menos Evasion", severity: "medium", profiles: "evasion",
      note: "Aumenta chance de ser atingido."),
    ModRule(needle: "less energy shield", label: "Menos Energy Shield", severity: "high", profiles: "es",
      note: "Reduz pool efetivo de ES."),
    ModRule(needle: "poison on hit", label: "Veneno ao Acertar", severity: "medium", profiles: "all,es",
      note: "Cuidado com Chaos Res baixa."),
    ModRule(needle: "bleed on hit", label: "Sangramento ao Acertar", severity: "medium", profiles: "all,evasion",
      note: "Tenha charm/frasco contra bleed."),
    ModRule(needle: "stun", label: "Chance de Stun", severity: "medium", profiles: "es,evasion",
      note: "Pode travar em packs rápidos."),
    ModRule(needle: "burning ground", label: "Chão em Chamas", severity: "medium", profiles: "es",
      note: "Impede recarga de Energy Shield."),
    ModRule(needle: "chilled ground", label: "Chão Congelado", severity: "medium", profiles: "all",
      note: "Reduz velocidade de movimento."),
    ModRule(needle: "monsters are faster", label: "Monstros Rápidos", severity: "medium", profiles: "all",
      note: "Aumenta pressão em ataques corpo a corpo."),
    ModRule(needle: "projectiles", label: "Projéteis Extras", severity: "high", profiles: "all",
      note: "Muito perigoso em corredores (shotgun)."),
    ModRule(needle: "waystone drop", label: "Bônus de Waystones", severity: "reward", profiles: "all",
      note: "Bom para sustentar o Atlas."),
    ModRule(needle: "rarity of items", label: "Raridade de Itens", severity: "reward", profiles: "all",
      note: "Aumenta qualidade dos drops."),
    ModRule(needle: "quantity of items", label: "Quantidade de Itens", severity: "reward", profiles: "all",
      note: "Aumenta volume de drops."),
    ModRule(needle: "pack size", label: "Tamanho dos Packs", severity: "reward", profiles: "all",
      note: "Mais monstros = mais XP e currency."),
  ]

proc extractPct(line, key: string): int =
  let low = line.toLowerAscii()
  let k = key.toLowerAscii()
  if k notin low: return 0
  let p = line.find('%')
  if p > 0:
    var i = p - 1
    while i >= 0 and line[i] in {'0'..'9', ' ', '+'}: dec i
    let numStr = line[i + 1 ..< p].strip().replace("+", "")
    try: return parseInt(numStr)
    except ValueError: discard
  0

proc analyzeWaystoneText*(rawText: string, profile = "all"): JsonNode =
  let prof = if profile.strip().len > 0: profile.strip().toLowerAscii() else: "all"
  let lines = rawText.splitLines()
  var isWaystone = false
  var tier = 0
  var wsDrop = 0
  var rarity = 0
  var qty = 0
  var packSize = 0
  var delirious = 0
  var corrupted = false
  var mirrored = false
  var itemName = ""
  var modsArr = newJArray()
  var seenNeedles: seq[string] = @[]
  var dangerScore = 0
  var rewardScore = 0
  var hasBrick = false
  var highCount = 0

  for rawLine in lines:
    let ln = rawLine.strip()
    if ln.len == 0 or ln == "--------": continue
    let low = ln.toLowerAscii()
    if itemName.len == 0 and not low.startsWith("item class:") and not low.startsWith("rarity:"):
      itemName = ln
    if "item class: waystone" in low or low.startsWith("waystone tier:") or "waystone drop chance:" in low:
      isWaystone = true
    if low.startsWith("waystone tier:"):
      let val = ln.split(':')[^1].strip().split(' ')[0]
      try: tier = parseInt(val) except ValueError: discard
    elif "waystone drop chance:" in low:
      wsDrop = extractPct(ln, "waystone drop chance")
    elif "item rarity:" in low:
      rarity = extractPct(ln, "item rarity")
    elif "item quantity:" in low:
      qty = extractPct(ln, "item quantity")
    elif "monster pack size:" in low:
      packSize = extractPct(ln, "monster pack size")
    elif "delirious" in low and "%" in ln:
      delirious = extractPct(ln, "delirious")
    elif low == "corrupted":
      corrupted = true
    elif low == "mirrored":
      mirrored = true

    for rule in WaystoneRules:
      if rule.needle in low and rule.needle notin seenNeedles:
        seenNeedles.add(rule.needle)
        let profMatch = (prof == "all") or ("all" in rule.profiles) or (prof in rule.profiles)
        if rule.severity == "reward":
          rewardScore += 15
        elif profMatch:
          case rule.severity
          of "brick":
            hasBrick = true
            dangerScore += 50
          of "high":
            inc highCount
            dangerScore += 22
          of "medium":
            dangerScore += 10
          else: discard
        modsArr.add(%*{
          "text": ln,
          "label": rule.label,
          "severity": if (rule.severity != "reward" and not profMatch): "medium" else: rule.severity,
          "affectsProfile": profMatch,
          "note": rule.note,
        })
        break

  rewardScore += (rarity div 3) + (qty div 2) + packSize + (wsDrop div 5)
  let verdict = if hasBrick: "BRICK"
                elif highCount >= 2 or dangerScore >= 40: "DANGER"
                elif dangerScore >= 18: "CAUTION"
                else: "SAFE"

  %*{
    "ok": true,
    "isWaystone": isWaystone,
    "name": if itemName.len > 0: itemName else: "Waystone",
    "profile": prof,
    "tier": tier,
    "waystoneDrop": wsDrop,
    "rarity": rarity,
    "quantity": qty,
    "packSize": packSize,
    "delirious": delirious,
    "corrupted": corrupted,
    "mirrored": mirrored,
    "dangerScore": dangerScore,
    "rewardScore": rewardScore,
    "verdict": verdict,
    "mods": modsArr,
  }

proc getTrialsGuideJson*(): JsonNode =
  %*{
    "sekhemas": {
      "honourResCap": 75,
      "relicPriority": [
        "Honour Resistance (meta: 75% cap o mais cedo possível)",
        "Maximum Honour (multiplica sua margem de erro)",
        "Defences / Boss damage (encurta lutas de piso)",
        "Merchant offers / Sacred Water (compra mais Boons)"
      ],
      "boons": [
        {"name": "Hare Foot", "tier": "S", "effect": "+40% Movement Speed — facilita desviar de tudo."},
        {"name": "Silver Tongue", "tier": "S", "effect": "50% de desconto no Merchant."},
        {"name": "Moment of Peace", "tier": "S", "effect": "Imune a dano após receber hit (janela de segurança)."},
        {"name": "Honed Blade", "tier": "A", "effect": "+50% de dano contra monstros."},
        {"name": "Rusted Mallet", "tier": "A", "effect": "Inimigos ficam com menos vida/mais lentos."},
        {"name": "Breeze", "tier": "A", "effect": "Reduz cooldowns e melhora mobilidade."},
        {"name": "Scrying Crystal", "tier": "B", "effect": "Revela salas à frente no mapa."},
      ],
      "afflictions": [
        {"name": "Deceptive Mirror", "tier": "RUN-ENDER", "effect": "Você pode ser mandado para sala aleatória (pode forçar outro debuff mortal)."},
        {"name": "Unknown Rooms / Veil", "tier": "AVOID", "effect": "Esconde salas e aflições futuras."},
        {"name": "Hungry Fangs", "tier": "AVOID", "effect": "Inimigos drenam mais Honour e atacam rápido."},
        {"name": "Unseen Strike", "tier": "CAUTION", "effect": "Dano de hits fica mais alto se Honour Res < 75%."},
        {"name": "Glass Shard", "tier": "RUN-ENDER", "effect": "Próximo hit causa dano severo de Honour."},
        {"name": "Corrosive Concoction", "tier": "CAUTION", "effect": "Reduz efetividade de recuperação."},
        {"name": "Shattered Shield", "tier": "AVOID", "effect": "Sem defesas (Armour/ES/Evasion) — brutal em pisos 3/4."},
        {"name": "Empty Pockets", "tier": "FREE", "effect": "Perde Sacred Water (aceitável perto do boss final)."},
      ],
    },
    "chaos": {
      "mods": [
        {"name": "Ruin / Stalking Shade", "tier": "LETHAL", "effect": "Sombra imortal aplica Ruin (7 stacks = derrota imediata)."},
        {"name": "Blood Globules", "tier": "HIGH", "effect": "Esferas perseguem e explodem causando dano físico pesado."},
        {"name": "Impending Doom", "tier": "LETHAL", "effect": "Anéis gigantes de explosão que limitam toda a arena."},
        {"name": "Volatile Fiends", "tier": "HIGH", "effect": "Monstros explodem após morrer — letal para melee."},
        {"name": "Resistant Monsters", "tier": "MEDIUM", "effect": "Prolonga muito a rodada."},
        {"name": "Enraged Boss", "tier": "HIGH", "effect": "Boss final fica bem mais agressivo."},
        {"name": "Less Recovery", "tier": "MEDIUM", "effect": "Cuidado em builds sem leech ou frascos rápidos."},
        {"name": "Shielding / Hasted", "tier": "FREE", "effect": "Gerenciável na maioria das builds de campanha/endgame."},
      ]
    }
  }

proc getSpiritCatalogJson*(): JsonNode =
  %*{
    "questSources": [
      {"id": "freythorn", "label": "King in the Mists (Ato 1 - Freythorn)", "spirit": 30},
      {"id": "azak_bog", "label": "Ignagduk (Ato 3 - Azak Bog)", "spirit": 30},
      {"id": "cruel_end", "label": "Cruel / Campanha completa (+40)", "spirit": 40},
    ],
    "skills": [
      {"id": "herald_ash", "name": "Herald of Ash / Ice / Thunder", "cost": 30, "kind": "buff"},
      {"id": "wind_dancer", "name": "Wind Dancer / Ghost Dance", "cost": 30, "kind": "defense"},
      {"id": "grim_feast", "name": "Grim Feast", "cost": 30, "kind": "defense"},
      {"id": "raging_spirits", "name": "Raging Spirits", "cost": 30, "kind": "minion"},
      {"id": "blasphemy", "name": "Blasphemy", "cost": 60, "kind": "aura"},
      {"id": "blink", "name": "Blink", "cost": 60, "kind": "utility"},
      {"id": "cast_on", "name": "Cast on Freeze / Shock / Crit", "cost": 60, "kind": "trigger"},
      {"id": "archmage", "name": "Archmage", "cost": 100, "kind": "buff"},
      {"id": "skel_arsonist", "name": "Skeletal Arsonist (por unidade)", "cost": 39, "kind": "minion"},
      {"id": "skel_sniper", "name": "Skeletal Sniper (por unidade)", "cost": 36, "kind": "minion"},
      {"id": "skel_reaver", "name": "Skeletal Reaver (por unidade)", "cost": 34, "kind": "minion"},
      {"id": "skel_cleric", "name": "Skeletal Cleric (por unidade)", "cost": 32, "kind": "minion"},
      {"id": "skel_frost", "name": "Skeletal Frost Mage (por unidade)", "cost": 38, "kind": "minion"},
      {"id": "skel_brute", "name": "Skeletal Brute (por unidade)", "cost": 48, "kind": "minion"},
    ],
    "uncutBreakpoints": [
      {"gemLv": 1, "charLv": 1, "where": "Ato 1 - Riverbank / Clearfell"},
      {"gemLv": 3, "charLv": 6, "where": "Ato 1 - Cemetery / Hunting Grounds"},
      {"gemLv": 5, "charLv": 14, "where": "Ato 1 fim / Ato 2 início"},
      {"gemLv": 7, "charLv": 22, "where": "Ato 2 - Titan / Deshar"},
      {"gemLv": 9, "charLv": 31, "where": "Ato 3 - Venom Crypts / Ruins"},
      {"gemLv": 11, "charLv": 41, "where": "Ato 3 fim / Ato 4 início"},
      {"gemLv": 13, "charLv": 52, "where": "Endgame - Waystones T1–T3"},
      {"gemLv": 15, "charLv": 64, "where": "Endgame - Waystones T5–T8"},
      {"gemLv": 17, "charLv": 72, "where": "Endgame - Waystones T10–T12"},
      {"gemLv": 19, "charLv": 84, "where": "Endgame - Waystones T15+"},
      {"gemLv": 20, "charLv": 90, "where": "Endgame - Pinnacles / T16+"},
    ]
  }

proc calcSpiritBudget*(req: JsonNode): JsonNode =
  let baseQuest = req{"questSpirit"}.getInt(100)
  let gearSpirit = req{"gearSpirit"}.getInt(0)
  let effPct = clamp(req{"efficiencyPct"}.getFloat(0.0), 0.0, 60.0)
  let totalSpirit = max(0, baseQuest + gearSpirit)
  var usedRaw = 0
  if req.hasKey("items") and req["items"].kind == JArray:
    for it in req["items"]:
      let cost = max(0, it{"cost"}.getInt(0))
      let count = max(0, it{"count"}.getInt(1))
      usedRaw += cost * count
  let mult = 100.0 / (100.0 + effPct)
  let usedSpirit = int(round(float(usedRaw) * mult))
  let freeSpirit = totalSpirit - usedSpirit
  %*{
    "ok": true,
    "questSpirit": baseQuest,
    "gearSpirit": gearSpirit,
    "efficiencyPct": effPct,
    "totalSpirit": totalSpirit,
    "usedRaw": usedRaw,
    "usedSpirit": usedSpirit,
    "freeSpirit": freeSpirit,
    "overBudget": freeSpirit < 0,
  }

proc bossAlertForArea*(areaId: string): JsonNode =
  let a = areaId.strip().toLowerAscii()
  if a == "g1_12":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "King in the Mists (Freythorn)",
      "threatLevel": "MEDIUM", "recommendedRes": "Chaos / Cold 25%+",
      "mechanics": ["Totens de debuff roxo — destrua/saia do raio", "Evite ficar parado nas poças"],
      "rewards": ["Gembloom Skull (+30 Spirit permanente)"]
    }
  if a == "g1_13_2":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "The Executioner (Ogham Village)",
      "threatLevel": "MEDIUM", "recommendedRes": "Fire 25%+",
      "mechanics": ["Guilhotina no chão — dodge roll para as costas", "Onda de fogo circular"],
      "rewards": ["Acesso à Mansão de Ogham"]
    }
  if a == "g1_15":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Candlemass & Count Geonor",
      "threatLevel": "HIGH", "recommendedRes": "Cold 50%+ (obrigatório na fase 2)",
      "mechanics": ["Candlemass dá +20 Max Life permanente", "Geonor Fase 2: névoa + lobos e estocada — rode em círculo"],
      "rewards": ["+20 Max Life permanente", "Fechamento do Ato 1"]
    }
  if a == "g2_2":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Balbala, the Traitor",
      "threatLevel": "HIGH", "recommendedRes": "Chaos / Poison 25%+",
      "mechanics": ["Fase invisível: procure a moeda/sombra no chão para interromper", "Evite o gás verde acumulado"],
      "rewards": ["Djinn Barya (desbloqueia Trial of the Sekhemas)"]
    }
  if a == "g2_7":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Zalmarath, the Colossus",
      "threatLevel": "HIGH", "recommendedRes": "Fire / Phys 40%+",
      "mechanics": ["Laser frontal — esconda-se atrás da adaga cravada no chão", "Golpes de braço nas bordas da arena"],
      "rewards": ["Relic da campanha Ato 2"]
    }
  if a == "g2_12":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Jamanra, the Abomination",
      "threatLevel": "HIGH", "recommendedRes": "Lightning 50%+",
      "mechanics": ["Tempestade de areia: fique atrás do escudo da Asala", "Lanças e pilares elétricos no chão"],
      "rewards": ["Fechamento do Ato 2"]
    }
  if a == "g2_13":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Trial of the Sekhemas",
      "threatLevel": "HIGH", "recommendedRes": "Honour Res 75% (Relics)",
      "mechanics": ["Priorize Boons de velocidade/desconto", "Evite Glass Shard, Shattered Shield e Deceptive Mirror"],
      "rewards": ["Pontos de Ascendancy"]
    }
  if a == "g3_7":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Ignagduk, the Bog Witch",
      "threatLevel": "MEDIUM", "recommendedRes": "Fire 50%+",
      "mechanics": ["Vassoura em linha reta com rastro de fogo", "Totens explosivos"],
      "rewards": ["Gemrot Skull (+30 Spirit permanente)"]
    }
  if a == "g3_10_airlock":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Temple of Chaos (Ultimatum)",
      "threatLevel": "HIGH", "recommendedRes": "Chaos / Phys 50%+",
      "mechanics": ["Evite Ruin / Stalking Shade e Impending Doom", "Prefira mods de vida/velocidade controláveis"],
      "rewards": ["Pontos de Ascendancy / Soul Cores"]
    }
  if a == "g3_14":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Viper Napuatzi",
      "threatLevel": "HIGH", "recommendedRes": "Chaos / Poison 40%+",
      "mechanics": ["Fila de soldados com lanças verdes — dodge na fresta", "Chuva de veneno no centro da arena"],
      "rewards": ["Progresso crítico Ato 3"]
    }
  if a == "g3_17":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Doryani, Royal Thaumaturge",
      "threatLevel": "HIGH", "recommendedRes": "Tri-Elemental 60%+",
      "mechanics": ["Laser giratório no centro", "Fase meca com esferas elétricas e slam de fogo"],
      "rewards": ["Fechamento do Ato 3"]
    }
  if a == "g4_11_2":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Heart of the Tribe (Ato 4)",
      "threatLevel": "HIGH", "recommendedRes": "Tri-Elemental 70%+ / Chaos 30%+",
      "mechanics": ["Ataques de área amplos — mantenha mobilidade", "Verifique frascos de bleed/freeze"],
      "rewards": ["Progresso Ato 4"]
    }
  if a == "g_endgame_town":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Ziggurat Refuge (Endgame Atlas)",
      "threatLevel": "LOW", "recommendedRes": "Cap Elemental 75% / Chaos positiva",
      "mechanics": ["Use Alt+W em cima de Waystones para checar mods perigosos", "Acompanhe mapas/h na aba Sessão"],
      "rewards": ["Sustento de Waystones & Pinnacles"]
    }
  if "arbiter" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "The Arbiter of Ash (Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Fire 75%+ (max res ideal)",
      "mechanics": ["Corredores de fogo em sequência — mova-se antes da explosão", "Série de círculos seguros consecutivos"],
      "rewards": ["Drops Pinnacle / Atlas Boss points"]
    }
  if "xesht" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Xesht, We That Are One (Breach Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Chaos / Lightning 75%+",
      "mechanics": ["Mãos caindo do céu com telegraph no chão", "Esferas roxas em espiral"],
      "rewards": ["Breach Atlas points / Uniques"]
    }
  if "olroth" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Olroth, Origin of the Fall (Expedition Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Cold / Phys 75%+",
      "mechanics": ["Slam com ondas de gelo", "Fase de invulnerabilidade — limpe adds"],
      "rewards": ["Expedition Atlas points / Uniques"]
    }
  if "simulacrum" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Simulacrum (Delirium Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Tri-Elemental 75%+ / Chaos 75%",
      "mechanics": ["Ondas crescentes com Kosis/Omniphobia", "Cuidado com sobreposição de mods"],
      "rewards": ["Delirium Atlas points"]
    }
  %*{"hasAlert": false, "areaId": a}

proc allBossAlertsJson*(): JsonNode =
  result = newJArray()
  for id in ["g1_12", "g1_13_2", "g1_15", "g2_2", "g2_7", "g2_12", "g2_13", "g3_7", "g3_10_airlock", "g3_14", "g3_17", "g4_11_2", "g_endgame_town", "arbiter", "xesht", "olroth", "simulacrum"]:
    result.add(bossAlertForArea(id))

proc getCraft2GuideJson*(): JsonNode =
  %*{
    "omens": [
      {"name": "Omen of Whittling", "use": "Chaos Orb remove o mod de menor nível (tier mais baixo)."},
      {"name": "Omen of Sinistral Erasure", "use": "Chaos Orb remove apenas um Prefixo."},
      {"name": "Omen of Dextral Erasure", "use": "Chaos Orb remove apenas um Sufixo."},
      {"name": "Omen of Sinistral Exaltation", "use": "Exalted Orb adiciona apenas um Prefixo."},
      {"name": "Omen of Dextral Exaltation", "use": "Exalted Orb adiciona apenas um Sufixo."},
      {"name": "Omen of Sinistral Annulment", "use": "Orb of Annulment remove apenas um Prefixo."},
      {"name": "Omen of Dextral Annulment", "use": "Orb of Annulment remove apenas um Sufixo."},
      {"name": "Omen of Greater Exaltation", "use": "Exalted Orb adiciona 2 modificadores."},
      {"name": "Omen of Coronation", "use": "Regal Orb garante o mod de maior peso (ou combinação alta)."},
    ],
    "runes": [
      {"name": "Iron Rune", "weapon": "+20% Physical Damage", "armour": "+20% Armour/Evasion/ES"},
      {"name": "Glacial Rune", "weapon": "Adds Cold Damage", "armour": "+12% Cold Resistance"},
      {"name": "Desert Rune", "weapon": "Adds Fire Damage", "armour": "+12% Fire Resistance"},
      {"name": "Storm Rune", "weapon": "Adds Lightning Damage", "armour": "+12% Lightning Resistance"},
      {"name": "Soul Core of Azcapa", "weapon": "+15 Spirit", "armour": "+10% IIR (Raridade)"},
      {"name": "Soul Core of Tacati", "weapon": "Chance to Poison", "armour": "+7% Chaos Resistance"},
      {"name": "Soul Core of Jiquani", "weapon": "Leech Life on Hit", "armour": "+2% Max Life"},
    ],
    "vaalOutcomes": [
      {"outcome": "Sem alteração visual", "chance": "~25%", "note": "Item fica Corrupted sem mudar mods."},
      {"outcome": "Implicit Corrupted (Enchant)", "chance": "~25%", "note": "Pode dar socket extra, +1 level ou resistência."},
      {"outcome": "Reroll de magnitude (Sanctified/Overroll)", "chance": "~25%", "note": "Pode escalar até ~1.22x ou reduzir valores."},
      {"outcome": "Brick (re-roll raro aleatório)", "chance": "~25%", "note": "Perde os mods originais em um raro aleatório."},
    ]
  }

proc computeAlvaSpread*(ninjaData: JsonNode): JsonNode =
  result = newJArray()
  if ninjaData == nil or ninjaData.kind != JObject or not ninjaData.hasKey("lines"):
    return
  let lines = ninjaData["lines"]
  if lines.kind != JObject: return
  let tracked = ["divine", "exalted", "chaos", "vaal", "regal", "alch", "chance", "annul", "mirror"]
  var divVal = 1.0
  var exPerDiv = 0.0
  if lines.hasKey("exalted"):
    let ev = lines["exalted"]{"value"}.getFloat(0.0)
    if ev > 0.0: exPerDiv = 1.0 / ev
  for id, node in lines:
    let low = id.toLowerAscii()
    var keep = false
    for t in tracked:
      if t in low: keep = true; break
    if not keep: continue
    let valInDiv = node{"value"}.getFloat(0.0)
    if valInDiv <= 0.0: continue
    let valInEx = if exPerDiv > 0.0: valInDiv * exPerDiv else: 0.0
    result.add(%*{
      "id": id,
      "name": node{"name"}.getStr(id),
      "inDivine": round(valInDiv * 10000.0) / 10000.0,
      "inExalted": round(valInEx * 100.0) / 100.0,
      "perDivine": round((divVal / valInDiv) * 100.0) / 100.0,
      "change": node{"change"}.getFloat(0.0),
    })

proc initTelemetry*(nowMs: uint64): SessionTelemetry =
  SessionTelemetry(sessionStartMs: nowMs)

proc flushZoneTime(t: var SessionTelemetry, nowMs: uint64) =
  if t.currentZoneId.len == 0 or nowMs < t.currentZoneStartMs: return
  let elapsed = nowMs - t.currentZoneStartMs
  if t.currentZoneIsTown:
    t.townMs += elapsed
  else:
    t.combatMs += elapsed
    if elapsed >= 5000'u64:
      inc t.mapsCompleted
  var rec = ZoneSessionRecord(
    areaId: t.currentZoneId,
    name: if t.currentZoneName.len > 0: t.currentZoneName else: t.currentZoneId,
    level: t.currentZoneLevel,
    durationSec: float(elapsed) / 1000.0,
    deaths: t.currentZoneDeaths,
    isTown: t.currentZoneIsTown,
  )
  t.recentZones.insert(rec, 0)
  if t.recentZones.len > 20:
    t.recentZones.setLen(20)

proc onArea*(t: var SessionTelemetry, areaId, areaName: string, level: int, isTown: bool, nowMs: uint64) =
  if t.sessionStartMs == 0'u64:
    t.sessionStartMs = nowMs
  if t.currentZoneId.len > 0:
    t.flushZoneTime(nowMs)
  t.currentZoneId = areaId
  t.currentZoneName = areaName
  t.currentZoneLevel = level
  t.currentZoneStartMs = nowMs
  t.currentZoneIsTown = isTown
  t.currentZoneDeaths = 0
  inc t.zonesEntered

proc onLevel*(t: var SessionTelemetry, level: int) =
  if level <= 0: return
  if t.startCharLevel == 0:
    t.startCharLevel = level
  t.lastCharLevel = level
  t.levelsGained = max(0, t.lastCharLevel - t.startCharLevel)

proc onDeath*(t: var SessionTelemetry) =
  inc t.deaths
  inc t.currentZoneDeaths

proc toJson*(t: SessionTelemetry, nowMs: uint64): JsonNode =
  let liveElapsed = if t.currentZoneId.len > 0 and nowMs >= t.currentZoneStartMs: nowMs - t.currentZoneStartMs else: 0'u64
  let totalCombatMs = t.combatMs + (if not t.currentZoneIsTown: liveElapsed else: 0'u64)
  let totalTownMs = t.townMs + (if t.currentZoneIsTown: liveElapsed else: 0'u64)
  let sessionMs = if t.sessionStartMs > 0'u64 and nowMs >= t.sessionStartMs: nowMs - t.sessionStartMs else: 0'u64
  let sessionHrs = float(sessionMs) / 3_600_000.0
  let mapsPerHr = if sessionHrs > 0.01: float(t.mapsCompleted) / sessionHrs else: 0.0
  let avgMapSec = if t.mapsCompleted > 0: (float(t.combatMs) / 1000.0) / float(t.mapsCompleted) else: 0.0

  var recArr = newJArray()
  for r in t.recentZones:
    recArr.add(%*{
      "areaId": r.areaId,
      "name": r.name,
      "level": r.level,
      "durationSec": round(r.durationSec * 10.0) / 10.0,
      "deaths": r.deaths,
      "isTown": r.isTown,
    })

  %*{
    "sessionSec": sessionMs div 1000'u64,
    "combatSec": totalCombatMs div 1000'u64,
    "townSec": totalTownMs div 1000'u64,
    "currentZone": t.currentZoneName,
    "currentZoneId": t.currentZoneId,
    "currentZoneLevel": t.currentZoneLevel,
    "zonesEntered": t.zonesEntered,
    "mapsCompleted": t.mapsCompleted,
    "mapsPerHour": round(mapsPerHr * 10.0) / 10.0,
    "avgMapSec": round(avgMapSec * 10.0) / 10.0,
    "deaths": t.deaths,
    "levelsGained": t.levelsGained,
    "recentZones": recArr,
  }
