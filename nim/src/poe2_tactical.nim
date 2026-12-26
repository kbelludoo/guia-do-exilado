## PoE 2 Tactical Kit — Exclusive Path of Exile 2 gameplay assistant modules:
## 1. Waystone & Atlas Danger Analyzer
## 2. Trial of the Sekhemas & Trial of Chaos Helper
## 3. Spirit Budget & Uncut Gem Breakpoints
## 4. Automatic Pre-Boss Readiness Alerts (verified areas.json IDs)
## 5. Craft 2.0 Guide (Omens, Soul Cores, Runes, Vaal Odds) & Alva Currency Spread
## 6. Passive Session Telemetry (Client.txt only, 100% ToS-safe)

import std/[json, strutils, math, os, tables]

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
    totalLootEx*: float
    lastInvEx*: float
    snapshotsCount*: int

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
    # PT-BR equivalents & Abyssal / Desecrated modifiers (0.2-0.4 / 1.0)
    ModRule(needle: "reflet", label: "Reflect de Dano", severity: "brick", profiles: "all",
      note: "Risco de morte instantânea ao atacar."),
    ModRule(needle: "não podem regenerar", label: "Sem Regeneração (Vida/Mana)", severity: "brick", profiles: "all,life,es",
      note: "Desliga regen de Vida/ES/Mana — exige leech ou frascos."),
    ModRule(needle: "nao podem regenerar", label: "Sem Regeneração (Vida/Mana)", severity: "brick", profiles: "all,life,es",
      note: "Desliga regen de Vida/ES/Mana — exige leech ou frascos."),
    ModRule(needle: "sem regeneração", label: "Sem Regeneração", severity: "brick", profiles: "all,life,es",
      note: "Sem recuperação passiva."),
    ModRule(needle: "resistências máximas", label: "-Resistência Máxima", severity: "brick", profiles: "all",
      note: "Aumenta drasticamente o dano elemental recebido."),
    ModRule(needle: "fraqueza elemental", label: "Elemental Weakness", severity: "high", profiles: "all",
      note: "Verifique se suas resistências estão com folga acima de 75%."),
    ModRule(needle: "penetram", label: "Penetração Elemental", severity: "high", profiles: "all",
      note: "Ignora parte do cap de resistência — letal em bosses."),
    ModRule(needle: "golpe crítico", label: "Crítico + Dano Crítico", severity: "high", profiles: "all",
      note: "Risco alto de one-shot com packs raros."),
    ModRule(needle: "dano extra como", label: "Dano Extra Elemental/Caos", severity: "high", profiles: "all",
      note: "Multiplica dano de projéteis e slams."),
    ModRule(needle: "projéteis adicionais", label: "Projéteis Extras", severity: "high", profiles: "all",
      note: "Muito perigoso em corredores (shotgun)."),
    ModRule(needle: "menos recuperação", label: "Menos Recuperação", severity: "high", profiles: "life,es,minion",
      note: "Reduz regen, leech e frascos."),
    ModRule(needle: "menos armadura", label: "Menos Armour", severity: "medium", profiles: "armour",
      note: "Enfraquece mitigação física."),
    ModRule(needle: "menos evasão", label: "Menos Evasion", severity: "medium", profiles: "evasion",
      note: "Aumenta chance de ser atingido."),
    ModRule(needle: "menos escudo de energia", label: "Menos Energy Shield", severity: "high", profiles: "es",
      note: "Reduz pool efetivo de ES."),
    ModRule(needle: "envenenar ao acertar", label: "Veneno ao Acertar", severity: "medium", profiles: "all,es",
      note: "Cuidado com Chaos Res baixa."),
    ModRule(needle: "sangramento ao acertar", label: "Sangramento ao Acertar", severity: "medium", profiles: "all,evasion",
      note: "Tenha charm/frasco contra bleed."),
    ModRule(needle: "chão em chamas", label: "Chão em Chamas", severity: "medium", profiles: "es",
      note: "Impede recarga de Energy Shield."),
    ModRule(needle: "chão congelado", label: "Chão Congelado", severity: "medium", profiles: "all",
      note: "Reduz velocidade de movimento."),
    ModRule(needle: "desecrated", label: "Mod Desecrated (Abyss)", severity: "high", profiles: "all",
      note: "Inimigos fortalecidos por Abyss — maior risco e drops melhores."),
    ModRule(needle: "abyssal", label: "Abyssal (Rise of the Abyssals)", severity: "reward", profiles: "all",
      note: "Adiciona fissuras e recompensas de Abyssal Jewels/Desecrated."),
    ModRule(needle: "tamanho dos grupos", label: "Tamanho dos Packs", severity: "reward", profiles: "all",
      note: "Mais monstros = mais XP e currency."),
    ModRule(needle: "raridade de itens", label: "Raridade de Itens", severity: "reward", profiles: "all",
      note: "Aumenta qualidade dos drops."),
    ModRule(needle: "quantidade de itens", label: "Quantidade de Itens", severity: "reward", profiles: "all",
      note: "Aumenta volume de drops."),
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
  var sectionIdx = 0
  var explicitModCount = 0

  for rawLine in lines:
    let ln = rawLine.strip()
    if ln.len == 0: continue
    if ln == "--------":
      inc sectionIdx
      continue
    let low = ln.toLowerAscii()
    if itemName.len == 0 and not low.startsWith("item class:") and not low.startsWith("classe do item:") and
       not low.startsWith("rarity:") and not low.startsWith("raridade:"):
      itemName = ln
    if "item class: waystone" in low or "classe do item: pedras de caminho" in low or
       low.startsWith("waystone tier:") or low.startsWith("nível da pedra de caminho:") or
       "waystone drop chance:" in low or "chance de queda de pedra" in low:
      isWaystone = true
    if low.startsWith("waystone tier:") or low.startsWith("nível da pedra de caminho:") or low.startsWith("nivel da pedra de caminho:"):
      let val = ln.split(':')[^1].strip().split(' ')[0]
      try: tier = parseInt(val) except ValueError: discard
    elif "waystone drop chance:" in low or "chance de queda" in low:
      wsDrop = extractPct(ln, if "waystone drop chance" in low: "waystone drop chance" else: "chance de queda")
    elif "item rarity:" in low or "raridade de itens:" in low:
      rarity = extractPct(ln, if "item rarity" in low: "item rarity" else: "raridade de itens")
    elif "item quantity:" in low or "quantidade de itens:" in low:
      qty = extractPct(ln, if "item quantity" in low: "item quantity" else: "quantidade de itens")
    elif "monster pack size:" in low or "tamanho dos grupos:" in low:
      packSize = extractPct(ln, if "monster pack size" in low: "monster pack size" else: "tamanho dos grupos")
    elif ("delirious" in low or "delirante" in low) and "%" in ln:
      delirious = extractPct(ln, if "delirious" in low: "delirious" else: "delirante")
    elif low == "corrupted" or low == "corrompido" or low == "corrompida":
      corrupted = true
    elif low == "mirrored" or low == "espelhado" or low == "espelhada":
      mirrored = true
    elif sectionIdx >= 2 and not low.startsWith("item level:") and not low.startsWith("nível do item:") and
         not low.startsWith("nivel do item:") and not low.startsWith("requires:") and
         not low.startsWith("requisitos:") and not low.startsWith("map tier:") and
         not low.startsWith("note:") and not low.startsWith("nota:") and
         not low.contains("right click") and not low.contains("clique direito"):
      inc explicitModCount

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
  let tabletSlots = if explicitModCount >= 6: 3
                    elif explicitModCount >= 3: 2
                    else: 1
  let verdict = if hasBrick: "BRICK"
                elif highCount >= 2 or dangerScore >= 40: "DANGER"
                elif dangerScore >= 18: "CAUTION"
                else: "SAFE"

  %*{
    "ok": true,
    "isWaystone": isWaystone,
    "isTablet": false,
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
    "explicitModCount": explicitModCount,
    "tabletSlotsUnlocked": tabletSlots,
    "dangerScore": dangerScore,
    "rewardScore": rewardScore,
    "verdict": verdict,
    "mods": modsArr,
  }

proc isTabletText*(rawText: string): bool =
  let low = rawText.toLowerAscii()
  ("precursor tablet" in low) or ("tabuleta precursora" in low) or
    ("item class: tablet" in low) or ("classe do item: tabuleta" in low)

proc analyzeTabletText*(rawText: string): JsonNode =
  ## Analisador tático de Precursor Tablets (0.2-0.4 / 1.0): Breach, Ritual, Expedition,
  ## Delirium, Abyss, Overseer e Irradiated. Retorna formato compatível com o painel `Alt+W`.
  let lines = rawText.splitLines()
  var name = ""
  var tabletType = "Generic"
  var uses = 0
  var qty = 0
  var rarity = 0
  var packSize = 0
  var score = 0
  var modsArr = newJArray()

  let lowAll = rawText.toLowerAscii()
  if "breach" in lowAll or "fenda" in lowAll: tabletType = "Breach"
  elif "ritual" in lowAll: tabletType = "Ritual"
  elif "expedition" in lowAll or "expedição" in lowAll or "expedicao" in lowAll: tabletType = "Expedition"
  elif "delirium" in lowAll or "delírio" in lowAll or "delirio" in lowAll: tabletType = "Delirium"
  elif "abyss" in lowAll or "abismo" in lowAll: tabletType = "Abyss"
  elif "overseer" in lowAll: tabletType = "Overseer"
  elif "irradiated" in lowAll or "irradiad" in lowAll: tabletType = "Irradiated"

  for rawLine in lines:
    let ln = rawLine.strip()
    if ln.len == 0 or ln == "--------": continue
    let low = ln.toLowerAscii()
    if name.len == 0 and not low.startsWith("item class:") and not low.startsWith("classe do item:") and
       not low.startsWith("rarity:") and not low.startsWith("raridade:"):
      name = ln
    if "uses remaining:" in low or "usos restantes:" in low:
      let p = ln.split(':')[^1].strip().split(' ')[0]
      try: uses = parseInt(p) except ValueError: discard
    elif "quantity of items" in low or "quantidade de itens" in low:
      let v = extractPct(ln, if "quantity" in low: "quantity" else: "quantidade")
      qty += v; score += v * 2
      modsArr.add(%*{"text": ln, "label": "Quantidade", "severity": "reward", "affectsProfile": true, "note": "Escala drops do mapa."})
    elif "rarity of items" in low or "raridade de itens" in low:
      let v = extractPct(ln, if "rarity" in low: "rarity" else: "raridade")
      rarity += v; score += v
      modsArr.add(%*{"text": ln, "label": "Raridade", "severity": "reward", "affectsProfile": true, "note": "Escala qualidade de drops."})
    elif "pack size" in low or "tamanho dos grupos" in low:
      let v = extractPct(ln, if "pack size" in low: "pack size" else: "tamanho dos grupos")
      packSize += v; score += v * 2
      modsArr.add(%*{"text": ln, "label": "Pack Size", "severity": "reward", "affectsProfile": true, "note": "Mais monstros e XP."})
    elif "additional" in low or "extra" in low or "adicional" in low or "adicionais" in low or "omen" in low or "defer" in low or "logbook" in low:
      score += 18
      modsArr.add(%*{"text": ln, "label": "Bônus " & tabletType, "severity": "reward", "affectsProfile": true, "note": "Escala recompensa da mecânica."})

  if uses >= 8: score += 15
  elif uses >= 4: score += 8
  let tip = case tabletType
    of "Ritual": "Priorize Omens de craft (Whittling/Erasure) e Audience with the King; use Defer se faltar Tribute."
    of "Abyss": "Foque em mods Desecrated/Abyssal e Abyssal Jewels de alto tier."
    of "Breach": "Otimize Pack Size e velocidade de clear para farmar Splinters e Xesht."
    of "Expedition": "Use com Logbooks e priorize Dannig (troca) e Tujen (currency); evite Remnants brick."
    of "Delirium": "Combina com Pack Size alto para maximizar Simulacrum Splinters."
    of "Overseer": "Excelente em mapas de boss para sustento de Waystones T15/T16."
    of "Irradiated": "+1 nível de área — ótimo para bases ilvl 82+ e XP endgame."
    else: "Slot junto de Waystones com 3/6 mods para desbloquear até 3 slots de Tablet."

  let verdict = if score >= 55: "PREMIUM"
                elif score >= 25: "GOOD"
                else: "NORMAL"
  %*{
    "ok": true,
    "isWaystone": false,
    "isTablet": true,
    "name": if name.len > 0: name else: tabletType & " Precursor Tablet",
    "tabletType": tabletType,
    "usesRemaining": uses,
    "quantity": qty,
    "rarity": rarity,
    "packSize": packSize,
    "tabletScore": score,
    "rewardScore": score,
    "dangerScore": 0,
    "verdict": verdict,
    "tip": tip,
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

var
  gAtlasMapsLoaded = false
  gAtlasMapsById = initTable[string, tuple[name, boss: string]]()

proc loadAtlasMaps*(repoRoot: string) =
  if gAtlasMapsLoaded: return
  if repoRoot.len == 0: return
  for cand in [
    repoRoot / "renderer" / "public" / "data" / "atlas-maps.json",
    repoRoot / "dist" / "guia-do-exilado" / "browser" / "data" / "atlas-maps.json",
  ]:
    if fileExists(cand):
      try:
        let j = parseJson(readFile(cand))
        let arr = j{"maps"}
        if arr != nil and arr.kind == JArray:
          for m in arr:
            let id = m{"id"}.getStr("").strip().toLowerAscii()
            let nm = m{"name"}.getStr(id).strip()
            let bs = m{"boss"}.getStr("").strip()
            if id.len > 0:
              gAtlasMapsById[id] = (nm, bs)
        gAtlasMapsLoaded = true
        return
      except CatchableError:
        discard
  gAtlasMapsLoaded = true

proc atlasMapCount*(): int =
  gAtlasMapsById.len

proc bossAlertForArea*(areaId: string, repoRoot = ""): JsonNode =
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
  if "king_ritual" in a or "audience" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "The King in the Mists (Ritual Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Chaos 75% / Cold 75%+",
      "mechanics": ["Debuff vermelho: pare de se mover; debuff roxo: continue se movendo", "Fase de labirinto com wisps — siga o caminho iluminado"],
      "rewards": ["Ritual Atlas points", "Ingenuity / Omens raros"]
    }
  if "vaal_temple" in a or "atziri" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Atziri / Temple of Vaal (Fate of the Vaal)",
      "threatLevel": "PINNACLE", "recommendedRes": "Fire / Lightning 75%+ / Chaos 75%",
      "mechanics": ["Flameblasts duplos no chão — nunca fique no centro", "Fase de espelho/clones — não acerte o clone com espelho (reflect)"],
      "rewards": ["Drops do Templo Vaal", "Salas corrompidas / Double Corrupt"]
    }
  if "abyss_pinnacle" in a or "abyssal_depths" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Abyssal Depths (Rise of the Abyssals)",
      "threatLevel": "PINNACLE", "recommendedRes": "Chaos 75% / Phys mitigação alta",
      "mechanics": ["Fissuras com ondas necromânticas — saia das linhas verdes no chão", "Priorize fechar as fissuras rapidamente"],
      "rewards": ["Abyssal Atlas points", "Preserved Bones / Desecrated mods"]
    }
  if "stone_citadel" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Stone Citadel — Doryani (Uber)",
      "threatLevel": "PINNACLE", "recommendedRes": "Tri-Elemental 75%+ / Chaos 75%",
      "mechanics": ["Laser giratório central", "Fase meca com esferas elétricas e slam de fogo"],
      "rewards": ["Ancient Crisis Fragment (Arbiter)"]
    }
  if "copper_citadel" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Copper Citadel — Jamanra (Uber)",
      "threatLevel": "PINNACLE", "recommendedRes": "Lightning 75%+ / Phys alto",
      "mechanics": ["Tempestade de areia: esconda-se atrás do escudo da Asala", "Pilares e lanças elétricas"],
      "rewards": ["Faded Crisis Fragment (Arbiter)"]
    }
  if "iron_citadel" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Iron Citadel — Count Geonor (Uber)",
      "threatLevel": "PINNACLE", "recommendedRes": "Cold 75%+ (max res ideal)",
      "mechanics": ["Névoa com lobos e estocadas — circule sem parar"],
      "rewards": ["Weathered Crisis Fragment (Arbiter)"]
    }
  if "tangmazu" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Tangmazu, the Raven Trickster (Delirium Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Tri-Elemental 75%+ / Chaos 75%",
      "mechanics": ["Ilusões e clones com dano explosivo", "Mantenha mobilidade constante no espelho"],
      "rewards": ["Delirium Pinnacle drops / Raven's Reflection"]
    }
  if "kulemak" in a or "well_of_souls" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Vessel of Kulemak (Abyss Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Chaos 75% / Phys alto",
      "mechanics": ["Fissuras necromânticas e ondas de área amplas", "Priorize fechar os totens/fissuras"],
      "rewards": ["Abyss Atlas points / Desecrated high-tier"]
    }
  if "zarokh" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Zarokh, the Temporal (Sekhemas Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Honour Res 75% (Relics) / Cold-Lightning 75%",
      "mechanics": ["Ampulhetas no chão — colete todas antes do fim do tempo", "Ataques temporais com telegraph longo"],
      "rewards": ["4ª Ascendancy / Temporalis / Relíquias raras"]
    }
  if "trialmaster" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "The Trialmaster (Trial of Chaos Pinnacle)",
      "threatLevel": "PINNACLE", "recommendedRes": "Tri-Elemental 75%+ / Chaos 75%",
      "mechanics": ["Pausa de tempo — saia da linha dos ataques", "Cuidado com mods acumulados de Ruin e Impending Doom"],
      "rewards": ["4ª Ascendancy / Adorned / Soul Cores raros"]
    }

  # Lookup dinâmico em atlas-maps.json (97 mapas do Atlas PoE 2)
  if repoRoot.len > 0:
    loadAtlasMaps(repoRoot)
  if gAtlasMapsById.len > 0:
    var normId = a.replace("_", "").replace("map", "").strip()
    var hitKey = ""
    if gAtlasMapsById.hasKey(a):
      hitKey = a
    elif gAtlasMapsById.hasKey(normId):
      hitKey = normId
    else:
      for k, _ in gAtlasMapsById:
        if k.len >= 5 and k in normId:
          hitKey = k
          break
    if hitKey.len > 0:
      let entry = gAtlasMapsById[hitKey]
      let bLabel = if entry.boss.len > 0: entry.boss else: "Boss do Mapa"
      return %*{
        "hasAlert": true,
        "areaId": a,
        "bossName": entry.name & " — " & bLabel,
        "threatLevel": "MEDIUM",
        "recommendedRes": "Cap Elemental 75% / Chaos positiva",
        "mechanics": ["Derrotar o boss conclui o mapa no Atlas 1.0", "Use Alt+W na Waystone antes de abrir"],
        "rewards": ["Conclusão do mapa", "Drops de Waystone / Precursor Tablet"]
      }

  %*{"hasAlert": false, "areaId": a}

proc allBossAlertsJson*(): JsonNode =
  result = newJArray()
  for id in ["g1_12", "g1_13_2", "g1_15", "g2_2", "g2_7", "g2_12", "g2_13", "g3_7", "g3_10_airlock", "g3_14", "g3_17", "g4_11_2", "g_endgame_town", "arbiter", "xesht", "olroth", "simulacrum", "king_ritual", "vaal_temple", "abyss_pinnacle", "stone_citadel", "copper_citadel", "iron_citadel", "tangmazu", "kulemak", "zarokh", "trialmaster"]:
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
    ],
    "desecrated": [
      {"name": "Omen of Abyssal Echoes", "use": "Permite re-rolar as opções de revelação de um mod Desecrated."},
      {"name": "Preserved Rib / Collarbone / Jawbone", "use": "Aplica mod Desecrated de Abyss em armadura/acessório/arma."},
      {"name": "Bloodmarked Mods", "use": "Mods especiais de alto tier vindos de encontros endgame (use com cautela em craft)."},
    ],
    "expeditionVendors": [
      {"name": "Gwennen", "focus": "Armas e Quivers (Broken Circle Artifacts)", "tip": "Procure Phys% alto, flat phys ou +5/+6 spell skill levels."},
      {"name": "Rog", "focus": "Armaduras e Shields (Order Artifacts)", "tip": "Excelente para bases ES/Armour altas e upgrades progressivos."},
      {"name": "Tujen", "focus": "Joias e Currency (Black Scythe Artifacts)", "tip": "Melhor fonte de currency e anéis/amuletos com espírito/resistências."},
      {"name": "Dannig", "focus": "Troca de artefatos e Logbooks (Sun Artifacts)", "tip": "Troque excedentes por Black Scythe e compre Expedition Logbooks."},
    ],
    "expeditionBrickRemnants": [
      "Monsters are Immune to <seu elemento/tipo de dano>",
      "Monsters Cull players below 20% Life",
      "Hits cannot be Evaded / Crits bypass Resistances",
      "Monsters steal Frenzy/Power/Endurance Charges & regenerate huge Life",
      "All Damage from Hits inflicts Poison/Bleed + extra Chaos Damage",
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

proc recordLootSnapshot*(t: var SessionTelemetry, invTotalEx: float) =
  ## Registra o valor total do inventário (12x5) usando o primeiro snapshot como baseline
  ## e somando apenas deltas positivos nos snapshots seguintes (0.0 zera após stash).
  if invTotalEx < 0.0:
    return
  if t.snapshotsCount > 0 and invTotalEx > t.lastInvEx:
    t.totalLootEx += (invTotalEx - t.lastInvEx)
  t.lastInvEx = invTotalEx
  inc t.snapshotsCount

proc toJson*(t: SessionTelemetry, nowMs: uint64, divRate = 120.0): JsonNode =
  let liveElapsed = if t.currentZoneId.len > 0 and nowMs >= t.currentZoneStartMs: nowMs - t.currentZoneStartMs else: 0'u64
  let totalCombatMs = t.combatMs + (if not t.currentZoneIsTown: liveElapsed else: 0'u64)
  let totalTownMs = t.townMs + (if t.currentZoneIsTown: liveElapsed else: 0'u64)
  let sessionMs = if t.sessionStartMs > 0'u64 and nowMs >= t.sessionStartMs: nowMs - t.sessionStartMs else: 0'u64
  let sessionHrs = float(sessionMs) / 3_600_000.0
  let mapsPerHr = if sessionHrs > 0.01: float(t.mapsCompleted) / sessionHrs else: 0.0
  let avgMapSec = if t.mapsCompleted > 0: (float(t.combatMs) / 1000.0) / float(t.mapsCompleted) else: 0.0
  let effDiv = if divRate > 1.0: divRate else: 120.0
  let exPerHr = if sessionHrs > 0.001: t.totalLootEx / sessionHrs else: 0.0
  let divPerHr = exPerHr / effDiv
  let exPerMap = if t.mapsCompleted > 0: t.totalLootEx / float(t.mapsCompleted) else: t.totalLootEx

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
    "totalLootEx": round(t.totalLootEx * 100.0) / 100.0,
    "lastInvEx": round(t.lastInvEx * 100.0) / 100.0,
    "snapshotsCount": t.snapshotsCount,
    "exPerMap": round(exPerMap * 10.0) / 10.0,
    "exPerHour": round(exPerHr * 10.0) / 10.0,
    "divPerHour": round(divPerHr * 100.0) / 100.0,
    "recentZones": recArr,
  }

proc csvEsc(s: string): string =
  if ',' in s or '"' in s or '\n' in s or '\r' in s:
    return "\"" & s.replace("\"", "\"\"") & "\""
  s

proc telemetryHistoryCsv*(t: SessionTelemetry): string =
  ## Exporta o histórico recente de mapas/zonas em CSV UTF-8 (estilo PoE2MT / Juice Tools).
  result = "area_id,name,level,duration_sec,deaths,is_town\n"
  for r in t.recentZones:
    result.add(csvEsc(r.areaId) & "," & csvEsc(r.name) & "," & $r.level & "," &
               $(round(r.durationSec * 10.0) / 10.0) & "," & $r.deaths & "," &
               (if r.isTown: "true" else: "false") & "\n")
