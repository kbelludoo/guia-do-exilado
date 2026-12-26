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
    lootEx*: float
    divPerHr*: float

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
    zoneStartLootEx*: float
    lastMapLootEx*: float
    autoSnapshotEnabled*: bool
    lastAutoSnapshotMs*: uint64

  ModRule = object
    needle: string
    label: string
    severity: string ## "brick", "high", "medium", "reward"
    profiles: string ## comma-separated affected build profiles or "all"
    note: string

const
  WaystoneRules = [
    ModRule(needle: "reflect", label: "Reflexão de Dano", severity: "brick", profiles: "all",
      note: "Risco de morte instantânea ao atacar."),
    ModRule(needle: "cannot regenerate", label: "Sem Regeneração (Vida/Mana)", severity: "brick", profiles: "all,life,es",
      note: "Desliga a regeneração de Vida/Escudo de Energia/Mana — exige roubo ou frascos."),
    ModRule(needle: "no regeneration", label: "Sem Regeneração", severity: "brick", profiles: "all,life,es",
      note: "Sem recuperação passiva."),
    ModRule(needle: "maximum resistances", label: "-Resistência Máxima", severity: "brick", profiles: "all",
      note: "Aumenta drasticamente o dano elemental recebido."),
    ModRule(needle: "elemental weakness", label: "Fraqueza Elemental", severity: "high", profiles: "all",
      note: "Verifique se suas resistências estão com folga acima de 75%."),
    ModRule(needle: "penetrate", label: "Penetração Elemental", severity: "high", profiles: "all",
      note: "Ignora parte do limite de resistência — letal contra chefes."),
    ModRule(needle: "critical strike", label: "Crítico + Dano Crítico", severity: "high", profiles: "all",
      note: "Risco alto de morte em um golpe contra grupos raros."),
    ModRule(needle: "extra damage as", label: "Dano Extra Elemental/Caos", severity: "high", profiles: "all",
      note: "Multiplica dano de projéteis e golpes pesados."),
    ModRule(needle: "temporal chains", label: "Correntes Temporais", severity: "high", profiles: "all",
      note: "Reduz muito a velocidade de ação e movimento."),
    ModRule(needle: "enfeeble", label: "Enfraquecimento", severity: "medium", profiles: "all",
      note: "Reduz dano e precisão."),
    ModRule(needle: "vulnerability", label: "Vulnerabilidade", severity: "high", profiles: "all,evasion,es",
      note: "Aumenta dano físico recebido e sangramento."),
    ModRule(needle: "less recovery", label: "Menos Recuperação", severity: "high", profiles: "life,es,minion",
      note: "Reduz regeneração, roubo de vida e frascos."),
    ModRule(needle: "less armour", label: "Menos Armadura", severity: "medium", profiles: "armour",
      note: "Enfraquece a mitigação física."),
    ModRule(needle: "less evasion", label: "Menos Evasão", severity: "medium", profiles: "evasion",
      note: "Aumenta a chance de ser atingido."),
    ModRule(needle: "less energy shield", label: "Menos Escudo de Energia", severity: "high", profiles: "es",
      note: "Reduz o total efetivo de Escudo de Energia."),
    ModRule(needle: "poison on hit", label: "Veneno ao Acertar", severity: "medium", profiles: "all,es",
      note: "Cuidado se a Resistência ao Caos estiver baixa."),
    ModRule(needle: "bleed on hit", label: "Sangramento ao Acertar", severity: "medium", profiles: "all,evasion",
      note: "Tenha patuá ou frasco contra sangramento."),
    ModRule(needle: "stun", label: "Chance de Atordoamento", severity: "medium", profiles: "es,evasion",
      note: "Pode travar o personagem em grupos rápidos."),
    ModRule(needle: "burning ground", label: "Chão em Chamas", severity: "medium", profiles: "es",
      note: "Impede a recarga do Escudo de Energia."),
    ModRule(needle: "chilled ground", label: "Chão Congelado", severity: "medium", profiles: "all",
      note: "Reduz a velocidade de movimento."),
    ModRule(needle: "monsters are faster", label: "Monstros Rápidos", severity: "medium", profiles: "all",
      note: "Aumenta a pressão em combates corpo a corpo."),
    ModRule(needle: "projectiles", label: "Projéteis Extras", severity: "high", profiles: "all",
      note: "Muito perigoso em corredores (múltiplos impactos)."),
    ModRule(needle: "waystone drop", label: "Bônus de Pedras de Caminho", severity: "reward", profiles: "all",
      note: "Bom para sustentar a progressão no Atlas."),
    ModRule(needle: "rarity of items", label: "Raridade de Itens", severity: "reward", profiles: "all",
      note: "Aumenta a qualidade das quedas."),
    ModRule(needle: "quantity of items", label: "Quantidade de Itens", severity: "reward", profiles: "all",
      note: "Aumenta o volume de quedas."),
    ModRule(needle: "pack size", label: "Tamanho dos Grupos", severity: "reward", profiles: "all",
      note: "Mais monstros = mais XP e moedas."),
    # PT-BR equivalents & Abyssal / Desecrated modifiers (0.2-0.4 / 1.0)
    ModRule(needle: "reflet", label: "Reflexão de Dano", severity: "brick", profiles: "all",
      note: "Risco de morte instantânea ao atacar."),
    ModRule(needle: "não podem regenerar", label: "Sem Regeneração (Vida/Mana)", severity: "brick", profiles: "all,life,es",
      note: "Desliga a regeneração de Vida/Escudo de Energia/Mana — exige roubo ou frascos."),
    ModRule(needle: "nao podem regenerar", label: "Sem Regeneração (Vida/Mana)", severity: "brick", profiles: "all,life,es",
      note: "Desliga a regeneração de Vida/Escudo de Energia/Mana — exige roubo ou frascos."),
    ModRule(needle: "sem regeneração", label: "Sem Regeneração", severity: "brick", profiles: "all,life,es",
      note: "Sem recuperação passiva."),
    ModRule(needle: "resistências máximas", label: "-Resistência Máxima", severity: "brick", profiles: "all",
      note: "Aumenta drasticamente o dano elemental recebido."),
    ModRule(needle: "fraqueza elemental", label: "Fraqueza Elemental", severity: "high", profiles: "all",
      note: "Verifique se suas resistências estão com folga acima de 75%."),
    ModRule(needle: "penetram", label: "Penetração Elemental", severity: "high", profiles: "all",
      note: "Ignora parte do limite de resistência — letal contra chefes."),
    ModRule(needle: "golpe crítico", label: "Crítico + Dano Crítico", severity: "high", profiles: "all",
      note: "Risco alto de morte em um golpe contra grupos raros."),
    ModRule(needle: "dano extra como", label: "Dano Extra Elemental/Caos", severity: "high", profiles: "all",
      note: "Multiplica dano de projéteis e golpes pesados."),
    ModRule(needle: "projéteis adicionais", label: "Projéteis Extras", severity: "high", profiles: "all",
      note: "Muito perigoso em corredores (múltiplos impactos)."),
    ModRule(needle: "menos recuperação", label: "Menos Recuperação", severity: "high", profiles: "life,es,minion",
      note: "Reduz regeneração, roubo de vida e frascos."),
    ModRule(needle: "menos armadura", label: "Menos Armadura", severity: "medium", profiles: "armour",
      note: "Enfraquece a mitigação física."),
    ModRule(needle: "menos evasão", label: "Menos Evasão", severity: "medium", profiles: "evasion",
      note: "Aumenta a chance de ser atingido."),
    ModRule(needle: "menos escudo de energia", label: "Menos Escudo de Energia", severity: "high", profiles: "es",
      note: "Reduz o total efetivo de Escudo de Energia."),
    ModRule(needle: "envenenar ao acertar", label: "Veneno ao Acertar", severity: "medium", profiles: "all,es",
      note: "Cuidado se a Resistência ao Caos estiver baixa."),
    ModRule(needle: "sangramento ao acertar", label: "Sangramento ao Acertar", severity: "medium", profiles: "all,evasion",
      note: "Tenha patuá ou frasco contra sangramento."),
    ModRule(needle: "chão em chamas", label: "Chão em Chamas", severity: "medium", profiles: "es",
      note: "Impede a recarga do Escudo de Energia."),
    ModRule(needle: "chão congelado", label: "Chão Congelado", severity: "medium", profiles: "all",
      note: "Reduz a velocidade de movimento."),
    ModRule(needle: "desecrated", label: "Mod Profanado (Abismo)", severity: "high", profiles: "all",
      note: "Inimigos fortalecidos pelo Abismo — maior risco e melhores quedas."),
    ModRule(needle: "abyssal", label: "Abissal (Ascensão dos Abissais)", severity: "reward", profiles: "all",
      note: "Adiciona fissuras e recompensas de Joias Abissais e mods Profanados."),
    ModRule(needle: "tamanho dos grupos", label: "Tamanho dos Grupos", severity: "reward", profiles: "all",
      note: "Mais monstros = mais XP e moedas."),
    ModRule(needle: "raridade de itens", label: "Raridade de Itens", severity: "reward", profiles: "all",
      note: "Aumenta a qualidade das quedas."),
    ModRule(needle: "quantidade de itens", label: "Quantidade de Itens", severity: "reward", profiles: "all",
      note: "Aumenta o volume de quedas."),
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
    "name": if itemName.len > 0: itemName else: "Pedra de Caminho",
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
      modsArr.add(%*{"text": ln, "label": "Tamanho dos Grupos", "severity": "reward", "affectsProfile": true, "note": "Mais monstros e experiência."})
    elif "additional" in low or "extra" in low or "adicional" in low or "adicionais" in low or "omen" in low or "defer" in low or "logbook" in low:
      score += 18
      modsArr.add(%*{"text": ln, "label": "Bônus " & tabletType, "severity": "reward", "affectsProfile": true, "note": "Escala a recompensa da mecânica."})

  if uses >= 8: score += 15
  elif uses >= 4: score += 8
  let tip = case tabletType
    of "Ritual": "Priorize Presságios de artesanato (Whittling/Erasure) e Audiência com o Rei; use Adiar se faltar Tributo."
    of "Abyss": "Foque em mods Profanados/Abissais e Joias Abissais de alto nível."
    of "Breach": "Otimize o tamanho dos grupos e a velocidade de limpeza para obter Fragmentos e Xesht."
    of "Expedition": "Use com Diários de Bordo e priorize Dannig (troca) e Tujen (moedas); evite Remanescentes inviáveis."
    of "Delirium": "Combina com alto tamanho de grupos para maximizar Fragmentos do Simulacro."
    of "Overseer": "Excelente em mapas de chefe para sustentar Pedras de Caminho T15/T16."
    of "Irradiated": "+1 nível de área — ótimo para bases de nível 82+ e experiência no endgame."
    else: "Encaixe junto de Pedras de Caminho com 3/6 mods para liberar até 3 espaços de Tabuleta."

  let verdict = if score >= 55: "PREMIUM"
                elif score >= 25: "GOOD"
                else: "NORMAL"
  %*{
    "ok": true,
    "isWaystone": false,
    "isTablet": true,
    "name": if name.len > 0: name else: "Tabuleta Precursora (" & tabletType & ")",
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
        "Resistência à Honra (meta: limite de 75% o mais cedo possível)",
        "Honra Máxima (multiplica sua margem de erro)",
        "Defesas / Dano contra Chefes (encurta as lutas de andar)",
        "Ofertas do Mercador / Água Sagrada (permite comprar mais Bênçãos)"
      ],
      "boons": [
        {"name": "Pé de Lebre (Hare Foot)", "tier": "S", "effect": "+40% de Velocidade de Movimento — facilita desviar de tudo."},
        {"name": "Língua de Prata (Silver Tongue)", "tier": "S", "effect": "50% de desconto no Mercador."},
        {"name": "Momento de Paz (Moment of Peace)", "tier": "S", "effect": "Imune a dano após receber golpe (janela de segurança)."},
        {"name": "Lâmina Afiada (Honed Blade)", "tier": "A", "effect": "+50% de dano contra monstros."},
        {"name": "Martelo Enferrujado (Rusted Mallet)", "tier": "A", "effect": "Inimigos ficam com menos vida e mais lentos."},
        {"name": "Brisa (Breeze)", "tier": "A", "effect": "Reduz recargas e melhora a mobilidade."},
        {"name": "Cristal de Vidência (Scrying Crystal)", "tier": "B", "effect": "Revela as salas à frente no mapa."},
      ],
      "afflictions": [
        {"name": "Espelho Enganoso (Deceptive Mirror)", "tier": "RUN-ENDER", "effect": "Pode enviar você para uma sala aleatória e forçar outra aflição fatal."},
        {"name": "Salas Desconhecidas / Véu", "tier": "AVOID", "effect": "Esconde salas e aflições futuras."},
        {"name": "Presas Famintas (Hungry Fangs)", "tier": "AVOID", "effect": "Inimigos drenam mais Honra e atacam mais rápido."},
        {"name": "Golpe Invisível (Unseen Strike)", "tier": "CAUTION", "effect": "Dano de golpes fica mais alto se a Resistência à Honra for menor que 75%."},
        {"name": "Estilhaço de Vidro (Glass Shard)", "tier": "RUN-ENDER", "effect": "O próximo golpe causa dano severo de Honra."},
        {"name": "Mistura Corrosiva (Corrosive Concoction)", "tier": "CAUTION", "effect": "Reduz a efetividade da recuperação."},
        {"name": "Escudo Despedaçado (Shattered Shield)", "tier": "AVOID", "effect": "Remove defesas (Armadura/Escudo/Evasão) — brutal nos andares 3 e 4."},
        {"name": "Bolsos Vazios (Empty Pockets)", "tier": "FREE", "effect": "Perde Água Sagrada (aceitável perto do chefe final)."},
      ],
    },
    "chaos": {
      "mods": [
        {"name": "Ruína / Sombra Perseguidora", "tier": "LETHAL", "effect": "Sombra imortal aplica Ruína (7 acúmulos = derrota imediata)."},
        {"name": "Glóbulos de Sangue", "tier": "HIGH", "effect": "Esferas perseguem e explodem causando dano físico pesado."},
        {"name": "Perdição Iminente", "tier": "LETHAL", "effect": "Anéis gigantes de explosão que limitam toda a arena."},
        {"name": "Demônios Voláteis", "tier": "HIGH", "effect": "Monstros explodem após morrer — letal para corpo a corpo."},
        {"name": "Monstros Resistentes", "tier": "MEDIUM", "effect": "Prolonga bastante a rodada."},
        {"name": "Chefe Enfurecido", "tier": "HIGH", "effect": "O chefe final fica muito mais agressivo."},
        {"name": "Menos Recuperação", "tier": "MEDIUM", "effect": "Cuidado em builds sem roubo de vida ou frascos rápidos."},
        {"name": "Escudo / Acelerados", "tier": "FREE", "effect": "Gerenciável na maioria das builds de campanha e endgame."},
      ]
    }
  }

proc getSpiritCatalogJson*(): JsonNode =
  %*{
    "questSources": [
      {"id": "freythorn", "label": "Rei nas Névoas (Ato 1 — Freythorn)", "spirit": 30},
      {"id": "azak_bog", "label": "Ignagduk, a Bruxa do Pântano (Ato 3 — Pântano de Azak)", "spirit": 30},
      {"id": "cruel_end", "label": "Campanha completa / Cruel (+40)", "spirit": 40},
    ],
    "skills": [
      {"id": "herald_ash", "name": "Arauto das Cinzas / Gelo / Trovão (Herald)", "cost": 30, "kind": "buff"},
      {"id": "wind_dancer", "name": "Dançarino do Vento / Dança Fantasma", "cost": 30, "kind": "defense"},
      {"id": "grim_feast", "name": "Banquete Sombrio (Grim Feast)", "cost": 30, "kind": "defense"},
      {"id": "raging_spirits", "name": "Espíritos Furiosos (Raging Spirits)", "cost": 30, "kind": "minion"},
      {"id": "blasphemy", "name": "Blasfêmia (Blasphemy)", "cost": 60, "kind": "aura"},
      {"id": "blink", "name": "Teleporte (Blink)", "cost": 60, "kind": "utility"},
      {"id": "cast_on", "name": "Conjurar ao Congelar / Chocar / Crítico", "cost": 60, "kind": "trigger"},
      {"id": "archmage", "name": "Arquimago (Archmage)", "cost": 100, "kind": "buff"},
      {"id": "skel_arsonist", "name": "Esqueleto Incendiário (por unidade)", "cost": 39, "kind": "minion"},
      {"id": "skel_sniper", "name": "Esqueleto Atirador (por unidade)", "cost": 36, "kind": "minion"},
      {"id": "skel_reaver", "name": "Esqueleto Ceifador (por unidade)", "cost": 34, "kind": "minion"},
      {"id": "skel_cleric", "name": "Esqueleto Clérigo (por unidade)", "cost": 32, "kind": "minion"},
      {"id": "skel_frost", "name": "Mago de Gelo Esqueleto (por unidade)", "cost": 38, "kind": "minion"},
      {"id": "skel_brute", "name": "Brutamontes Esqueleto (por unidade)", "cost": 48, "kind": "minion"},
    ],
    "uncutBreakpoints": [
      {"gemLv": 1, "charLv": 1, "where": "Ato 1 — Margem / Clearfell"},
      {"gemLv": 3, "charLv": 6, "where": "Ato 1 — Cemitério / Campos de Caça"},
      {"gemLv": 5, "charLv": 14, "where": "Fim do Ato 1 / Início do Ato 2"},
      {"gemLv": 7, "charLv": 22, "where": "Ato 2 — Titã / Deshar"},
      {"gemLv": 9, "charLv": 31, "where": "Ato 3 — Criptas do Veneno / Ruínas"},
      {"gemLv": 11, "charLv": 41, "where": "Fim do Ato 3 / Início do Ato 4"},
      {"gemLv": 13, "charLv": 52, "where": "Endgame — Pedras de Caminho T1–T3"},
      {"gemLv": 15, "charLv": 64, "where": "Endgame — Pedras de Caminho T5–T8"},
      {"gemLv": 17, "charLv": 72, "where": "Endgame — Pedras de Caminho T10–T12"},
      {"gemLv": 19, "charLv": 84, "where": "Endgame — Pedras de Caminho T15+"},
      {"gemLv": 20, "charLv": 90, "where": "Endgame — Chefes de Ápice / T16+"},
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
      "hasAlert": true, "areaId": a, "bossName": "Rei nas Névoas (Freythorn)",
      "threatLevel": "MEDIUM", "recommendedRes": "Caos / Gelo 25%+",
      "mechanics": ["Totens de penalidade roxos — destrua ou saia do raio", "Evite ficar parado nas poças"],
      "rewards": ["Crânio Gembloom (+30 de Espírito permanente)"]
    }
  if a == "g1_13_2":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "O Carrasco (Vila de Ogham)",
      "threatLevel": "MEDIUM", "recommendedRes": "Fogo 25%+",
      "mechanics": ["Guilhotina no chão — role para as costas do chefe", "Onda circular de fogo"],
      "rewards": ["Acesso à Mansão de Ogham"]
    }
  if a == "g1_15":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Candlemass e Conde Geonor",
      "threatLevel": "HIGH", "recommendedRes": "Gelo 50%+ (essencial na fase 2)",
      "mechanics": ["Candlemass concede +20 de Vida Máxima permanente", "Geonor Fase 2: névoa com lobos e estocada — circule sem parar"],
      "rewards": ["+20 de Vida Máxima permanente", "Conclusão do Ato 1"]
    }
  if a == "g2_2":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Balbala, a Traidora",
      "threatLevel": "HIGH", "recommendedRes": "Caos / Veneno 25%+",
      "mechanics": ["Fase invisível: procure a moeda ou sombra no chão para interromper", "Evite o gás verde acumulado"],
      "rewards": ["Djinn Barya (libera a Prova dos Sekhemas)"]
    }
  if a == "g2_7":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Zalmarath, o Colosso",
      "threatLevel": "HIGH", "recommendedRes": "Fogo / Físico 40%+",
      "mechanics": ["Laser frontal — proteja-se atrás da adaga cravada no chão", "Golpes de braço nas bordas da arena"],
      "rewards": ["Relíquia da campanha do Ato 2"]
    }
  if a == "g2_12":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Jamanra, a Abominação",
      "threatLevel": "HIGH", "recommendedRes": "Raio 50%+",
      "mechanics": ["Tempestade de areia: fique atrás do escudo da Asala", "Lanças e pilares elétricos no chão"],
      "rewards": ["Conclusão do Ato 2"]
    }
  if a == "g2_13":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Prova dos Sekhemas",
      "threatLevel": "HIGH", "recommendedRes": "Resistência à Honra 75% (Relíquias)",
      "mechanics": ["Priorize Bênçãos de velocidade e desconto", "Evite Estilhaço de Vidro, Escudo Despedaçado e Espelho Enganoso"],
      "rewards": ["Pontos de Ascendência"]
    }
  if a == "g3_7":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Ignagduk, a Bruxa do Pântano",
      "threatLevel": "MEDIUM", "recommendedRes": "Fogo 50%+",
      "mechanics": ["Investida em linha reta deixando rastro de fogo", "Totens explosivos"],
      "rewards": ["Crânio Gemrot (+30 de Espírito permanente)"]
    }
  if a == "g3_10_airlock":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Templo do Caos (Ultimato)",
      "threatLevel": "HIGH", "recommendedRes": "Caos / Físico 50%+",
      "mechanics": ["Evite Ruína / Sombra Perseguidora e Perdição Iminente", "Prefira modificadores de vida ou velocidade controláveis"],
      "rewards": ["Pontos de Ascendência / Núcleos de Alma"]
    }
  if a == "g3_14":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Viper Napuatzi",
      "threatLevel": "HIGH", "recommendedRes": "Caos / Veneno 40%+",
      "mechanics": ["Fileira de soldados com lanças verdes — desvie pelas frestas", "Chuva de veneno no centro da arena"],
      "rewards": ["Progresso crítico do Ato 3"]
    }
  if a == "g3_17":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Doryani, Taumaturgo Real",
      "threatLevel": "HIGH", "recommendedRes": "Tri-Elemental 60%+",
      "mechanics": ["Laser giratório no centro", "Fase mecânica com esferas elétricas e impacto de fogo"],
      "rewards": ["Conclusão do Ato 3"]
    }
  if a == "g4_11_2":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Coração da Tribo (Ato 4)",
      "threatLevel": "HIGH", "recommendedRes": "Tri-Elemental 70%+ / Caos 30%+",
      "mechanics": ["Ataques amplos em área — mantenha mobilidade constante", "Verifique frascos contra sangramento e congelamento"],
      "rewards": ["Progresso do Ato 4"]
    }
  if a == "g_endgame_town":
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Refúgio do Zigurate (Atlas Endgame)",
      "threatLevel": "LOW", "recommendedRes": "Limite Elemental 75% / Caos positiva",
      "mechanics": ["Use Alt+W sobre Pedras de Caminho para checar riscos", "Acompanhe mapas/h e lucro na aba Sessão e Lucro"],
      "rewards": ["Sustento de Pedras de Caminho e Chefes de Ápice"]
    }
  if "arbiter" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "O Árbitro das Cinzas (Ápice)",
      "threatLevel": "PINNACLE", "recommendedRes": "Fogo 75%+ (resistência máxima ideal)",
      "mechanics": ["Corredores de fogo em sequência — mova-se antes da explosão", "Série de círculos seguros consecutivos"],
      "rewards": ["Quedas de Ápice / Pontos de Chefe do Atlas"]
    }
  if "xesht" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Xesht, Nós Que Somos Um (Ápice da Fenda)",
      "threatLevel": "PINNACLE", "recommendedRes": "Caos / Raio 75%+",
      "mechanics": ["Mãos caindo do céu com aviso no chão", "Esferas roxas em espiral"],
      "rewards": ["Pontos de Atlas da Fenda / Itens Únicos"]
    }
  if "olroth" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Olroth, Origem da Queda (Ápice da Expedição)",
      "threatLevel": "PINNACLE", "recommendedRes": "Gelo / Físico 75%+",
      "mechanics": ["Impacto pesado com ondas de gelo", "Fase invulnerável — elimine os monstros auxiliares"],
      "rewards": ["Pontos de Atlas da Expedição / Itens Únicos"]
    }
  if "simulacrum" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Simulacro (Ápice do Delírio)",
      "threatLevel": "PINNACLE", "recommendedRes": "Tri-Elemental 75%+ / Caos 75%",
      "mechanics": ["Ondas crescentes com Kosis e Omniphobia", "Cuidado com sobreposição de modificadores"],
      "rewards": ["Pontos de Atlas do Delírio"]
    }
  if "king_ritual" in a or "audience" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Rei nas Névoas (Ápice do Ritual)",
      "threatLevel": "PINNACLE", "recommendedRes": "Caos 75% / Gelo 75%+",
      "mechanics": ["Marca vermelha: pare de se mover; marca roxa: continue andando", "Fase de labirinto com luzes — siga o caminho iluminado"],
      "rewards": ["Pontos de Atlas do Ritual", "Ingenuity / Presságios raros"]
    }
  if "vaal_temple" in a or "atziri" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Atziri / Templo Vaal (Destino dos Vaal)",
      "threatLevel": "PINNACLE", "recommendedRes": "Fogo / Raio 75%+ / Caos 75%",
      "mechanics": ["Explosões duplas de chama — nunca fique no centro", "Fase de clones — não acerte o clone com espelho (reflexão)"],
      "rewards": ["Quedas do Templo Vaal", "Salas corrompidas / Dupla Corrupção"]
    }
  if "abyss_pinnacle" in a or "abyssal_depths" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Profundezas Abissais (Ascensão dos Abissais)",
      "threatLevel": "PINNACLE", "recommendedRes": "Caos 75% / alta mitigação física",
      "mechanics": ["Fissuras com ondas necromânticas — saia das linhas verdes", "Priorize fechar as fissuras rapidamente"],
      "rewards": ["Pontos de Atlas do Abismo", "Ossos Preservados / Mods Profanados"]
    }
  if "stone_citadel" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Cidadela de Pedra — Doryani (Uber)",
      "threatLevel": "PINNACLE", "recommendedRes": "Tri-Elemental 75%+ / Caos 75%",
      "mechanics": ["Laser giratório central", "Fase mecânica com esferas elétricas e impacto de fogo"],
      "rewards": ["Fragmento da Crise Antiga (Árbitro)"]
    }
  if "copper_citadel" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Cidadela de Cobre — Jamanra (Uber)",
      "threatLevel": "PINNACLE", "recommendedRes": "Raio 75%+ / mitigação física alta",
      "mechanics": ["Tempestade de areia: proteja-se atrás do escudo da Asala", "Pilares e lanças elétricas"],
      "rewards": ["Fragmento da Crise Desbotada (Árbitro)"]
    }
  if "iron_citadel" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Cidadela de Ferro — Conde Geonor (Uber)",
      "threatLevel": "PINNACLE", "recommendedRes": "Gelo 75%+ (resistência máxima ideal)",
      "mechanics": ["Névoa com lobos e estocadas — circule sem parar"],
      "rewards": ["Fragmento da Crise Desgastada (Árbitro)"]
    }
  if "tangmazu" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Tangmazu, o Trapaceiro do Corvo (Ápice do Delírio)",
      "threatLevel": "PINNACLE", "recommendedRes": "Tri-Elemental 75%+ / Caos 75%",
      "mechanics": ["Ilusões e clones com dano explosivo", "Mantenha mobilidade constante no espelho"],
      "rewards": ["Quedas do Ápice do Delírio / Reflexo do Corvo"]
    }
  if "kulemak" in a or "well_of_souls" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Receptáculo de Kulemak (Ápice do Abismo)",
      "threatLevel": "PINNACLE", "recommendedRes": "Caos 75% / mitigação física alta",
      "mechanics": ["Fissuras necromânticas e ondas amplas em área", "Priorize fechar totens e fissuras"],
      "rewards": ["Pontos de Atlas do Abismo / Mods Profanados altos"]
    }
  if "zarokh" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Zarokh, o Temporal (Ápice dos Sekhemas)",
      "threatLevel": "PINNACLE", "recommendedRes": "Resistência à Honra 75% / Gelo-Raio 75%",
      "mechanics": ["Ampulhetas no chão — colete todas antes do tempo acabar", "Ataques temporais com longo aviso visual"],
      "rewards": ["4ª Ascendência / Temporalis / Relíquias raras"]
    }
  if "trialmaster" in a:
    return %*{
      "hasAlert": true, "areaId": a, "bossName": "Mestre das Provas — Trialmaster (Ápice do Caos)",
      "threatLevel": "PINNACLE", "recommendedRes": "Tri-Elemental 75%+ / Caos 75%",
      "mechanics": ["Pausa de tempo — saia da linha dos ataques", "Cuidado com acúmulos de Ruína e Perdição Iminente"],
      "rewards": ["4ª Ascendência / Adorned / Núcleos de Alma raros"]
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
      let bLabel = if entry.boss.len > 0: entry.boss else: "Chefe do Mapa"
      return %*{
        "hasAlert": true,
        "areaId": a,
        "bossName": entry.name & " — " & bLabel,
        "threatLevel": "MEDIUM",
        "recommendedRes": "Limite Elemental 75% / Caos positiva",
        "mechanics": ["Derrotar o chefe conclui o mapa no Atlas", "Use Alt+W na Pedra de Caminho antes de abrir"],
        "rewards": ["Conclusão do mapa", "Queda de Pedras de Caminho / Tabuleta Precursora"]
      }

  %*{"hasAlert": false, "areaId": a}

proc allBossAlertsJson*(): JsonNode =
  result = newJArray()
  for id in ["g1_12", "g1_13_2", "g1_15", "g2_2", "g2_7", "g2_12", "g2_13", "g3_7", "g3_10_airlock", "g3_14", "g3_17", "g4_11_2", "g_endgame_town", "arbiter", "xesht", "olroth", "simulacrum", "king_ritual", "vaal_temple", "abyss_pinnacle", "stone_citadel", "copper_citadel", "iron_citadel", "tangmazu", "kulemak", "zarokh", "trialmaster"]:
    result.add(bossAlertForArea(id))

proc getCraft2GuideJson*(): JsonNode =
  %*{
    "omens": [
      {"name": "Presságio do Desbaste (Omen of Whittling)", "use": "Orbe do Caos remove o modificador de menor nível (tier mais baixo)."},
      {"name": "Presságio da Rasura Sinistral", "use": "Orbe do Caos remove apenas um Prefixo."},
      {"name": "Presságio da Rasura Dextral", "use": "Orbe do Caos remove apenas um Sufixo."},
      {"name": "Presságio da Exaltação Sinistral", "use": "Orbe Exaltado adiciona apenas um Prefixo."},
      {"name": "Presságio da Exaltação Dextral", "use": "Orbe Exaltado adiciona apenas um Sufixo."},
      {"name": "Presságio da Anulação Sinistral", "use": "Orbe da Anulação remove apenas um Prefixo."},
      {"name": "Presságio da Anulação Dextral", "use": "Orbe da Anulação remove apenas um Sufixo."},
      {"name": "Presságio da Grande Exaltação", "use": "Orbe Exaltado adiciona 2 modificadores."},
      {"name": "Presságio da Coroação", "use": "Orbe Régio garante modificador de maior peso ou combinação forte."},
    ],
    "runes": [
      {"name": "Runa de Ferro", "weapon": "+20% de Dano Físico", "armour": "+20% de Armadura/Evasão/Escudo"},
      {"name": "Runa Glacial", "weapon": "Adiciona Dano de Gelo", "armour": "+12% Resistência a Gelo"},
      {"name": "Runa do Deserto", "weapon": "Adiciona Dano de Fogo", "armour": "+12% Resistência a Fogo"},
      {"name": "Runa da Tempestade", "weapon": "Adiciona Dano de Raio", "armour": "+12% Resistência a Raio"},
      {"name": "Núcleo de Alma de Azcapa", "weapon": "+15 de Espírito", "armour": "+10% Raridade de Itens"},
      {"name": "Núcleo de Alma de Tacati", "weapon": "Chance de Envenenar", "armour": "+7% Resistência ao Caos"},
      {"name": "Núcleo de Alma de Jiquani", "weapon": "Roubo de Vida ao Acertar", "armour": "+2% de Vida Máxima"},
    ],
    "vaalOutcomes": [
      {"outcome": "Sem alteração visual", "chance": "~25%", "note": "O item fica Corrompido sem mudar modificadores."},
      {"outcome": "Encantamento Implícito Corrompido", "chance": "~25%", "note": "Pode adicionar engaste extra, +1 nível ou resistência."},
      {"outcome": "Nova rolagem de magnitude", "chance": "~25%", "note": "Pode escalar até ~1,22x ou reduzir valores."},
      {"outcome": "Quebra (novo item raro aleatório)", "chance": "~25%", "note": "Substitui os modificadores originais por um raro aleatório."},
    ],
    "desecrated": [
      {"name": "Presságio dos Ecos Abissais", "use": "Permite rolar novamente as opções de revelação de um mod Profanado."},
      {"name": "Costela / Clavícula / Mandíbula Preservada", "use": "Aplica mod Profanado do Abismo em armadura, acessório ou arma."},
      {"name": "Mods Marcados por Sangue", "use": "Modificadores especiais de alto tier vindos de encontros do endgame."},
    ],
    "expeditionVendors": [
      {"name": "Gwennen", "focus": "Armas e Aljavas (Círculo Quebrado)", "tip": "Procure dano físico alto ou +5/+6 níveis de habilidades mágicas."},
      {"name": "Rog", "focus": "Armaduras e Escudos (Ordem)", "tip": "Excelente para bases altas de Armadura/Escudo e melhorias progressivas."},
      {"name": "Tujen", "focus": "Joias e Moedas (Foice Negra)", "tip": "Melhor fonte de moedas e anéis/amuletos com Espírito e resistências."},
      {"name": "Dannig", "focus": "Troca de artefatos e Diários (Sol)", "tip": "Troque excedentes por Foice Negra e compre Diários de Expedição."},
    ],
    "expeditionBrickRemnants": [
      "Monstros são imunes ao seu tipo de dano",
      "Monstros executam jogadores abaixo de 20% de Vida",
      "Golpes não podem ser evadidos / Críticos ignoram Resistências",
      "Monstros roubam Cargas e regeneram muita Vida",
      "Todo dano de golpes aplica Veneno/Sangramento + dano extra de Caos",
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
  SessionTelemetry(sessionStartMs: nowMs, autoSnapshotEnabled: true)

proc flushZoneTime(t: var SessionTelemetry, nowMs: uint64, divRate = 120.0) =
  if t.currentZoneId.len == 0 or nowMs < t.currentZoneStartMs: return
  let elapsed = nowMs - t.currentZoneStartMs
  let mapLoot = max(0.0, t.totalLootEx - t.zoneStartLootEx)
  let effDiv = if divRate > 1.0: divRate else: 120.0
  let hrs = float(elapsed) / 3_600_000.0
  let mapDivHr = if hrs > 0.001 and not t.currentZoneIsTown: (mapLoot / hrs) / effDiv else: 0.0
  if t.currentZoneIsTown:
    t.townMs += elapsed
  else:
    t.combatMs += elapsed
    if elapsed >= 5000'u64:
      inc t.mapsCompleted
      t.lastMapLootEx = mapLoot
  var rec = ZoneSessionRecord(
    areaId: t.currentZoneId,
    name: if t.currentZoneName.len > 0: t.currentZoneName else: t.currentZoneId,
    level: t.currentZoneLevel,
    durationSec: float(elapsed) / 1000.0,
    deaths: t.currentZoneDeaths,
    isTown: t.currentZoneIsTown,
    lootEx: mapLoot,
    divPerHr: mapDivHr,
  )
  t.recentZones.insert(rec, 0)
  if t.recentZones.len > 20:
    t.recentZones.setLen(20)

proc onArea*(t: var SessionTelemetry, areaId, areaName: string, level: int, isTown: bool, nowMs: uint64, divRate = 120.0) =
  if t.sessionStartMs == 0'u64:
    t.sessionStartMs = nowMs
  if t.currentZoneId.len > 0:
    t.flushZoneTime(nowMs, divRate)
  t.currentZoneId = areaId
  t.currentZoneName = areaName
  t.currentZoneLevel = level
  t.currentZoneStartMs = nowMs
  t.currentZoneIsTown = isTown
  t.currentZoneDeaths = 0
  t.zoneStartLootEx = t.totalLootEx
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

proc recordMapAutoSnapshot*(t: var SessionTelemetry, invTotalEx: float, nowMs: uint64): tuple[recorded: bool, deltaEx: float] =
  ## Snapshot automático antes/depois do mapa (debounce 8s, zero chamadas GGG).
  if invTotalEx < 0.0: return
  if t.lastAutoSnapshotMs > 0'u64 and nowMs >= t.lastAutoSnapshotMs and (nowMs - t.lastAutoSnapshotMs) < 8000'u64:
    return
  let beforeEx = t.totalLootEx
  t.recordLootSnapshot(invTotalEx)
  t.lastAutoSnapshotMs = nowMs
  (true, max(0.0, t.totalLootEx - beforeEx))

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
      "lootEx": round(r.lootEx * 100.0) / 100.0,
      "divPerHr": round(r.divPerHr * 100.0) / 100.0,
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
    "lastMapLootEx": round(t.lastMapLootEx * 100.0) / 100.0,
    "autoSnapshotEnabled": t.autoSnapshotEnabled,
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
  result = "area_id,name,level,duration_sec,deaths,is_town,loot_ex\n"
  for r in t.recentZones:
    result.add(csvEsc(r.areaId) & "," & csvEsc(r.name) & "," & $r.level & "," &
               $(round(r.durationSec * 10.0) / 10.0) & "," & $r.deaths & "," &
               (if r.isTown: "true" else: "false") & "," &
               $(round(r.lootEx * 100.0) / 100.0) & "\n")
