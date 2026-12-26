## Clipboard item text parser for Path of Exile 2 (PT-BR and English).
## Mirrors the block structure of renderer/src/parser/item-parser.ts.

import std/[strutils]

type
  ItemRarity* = enum
    irUnknown = "Unknown"
    irNormal = "Normal"
    irMagic = "Magic"
    irRare = "Rare"
    irUnique = "Unique"
    irCurrency = "Currency"
    irGem = "Gem"
    irDivination = "Divination Card"
    irQuest = "Quest"

  ParsedItem* = object
    valid*: bool
    lang*: string
    itemClass*: string
    rarity*: ItemRarity
    name*: string
    baseType*: string
    itemLevel*: int
    quality*: int
    sockets*: int
    waystoneTier*: int
    stackSize*: int
    corrupted*: bool
    unidentified*: bool
    mirrored*: bool
    physDps*: float
    eleDps*: float
    totalDps*: float
    implicits*: seq[string]
    explicits*: seq[string]
    rawText*: string

proc parseRarity(val: string, lang: var string): ItemRarity =
  let low = val.strip().toLowerAscii()
  case low
  of "normal": irNormal
  of "magic":
    lang = "en"; irMagic
  of "mágico", "magico", "mágica", "magica":
    lang = "pt"; irMagic
  of "rare":
    lang = "en"; irRare
  of "raro", "rara":
    lang = "pt"; irRare
  of "unique":
    lang = "en"; irUnique
  of "único", "unico", "única", "unica":
    lang = "pt"; irUnique
  of "currency":
    lang = "en"; irCurrency
  of "moeda":
    lang = "pt"; irCurrency
  of "gem":
    lang = "en"; irGem
  of "gema":
    lang = "pt"; irGem
  of "divination card":
    lang = "en"; irDivination
  of "carta de adivinhação":
    lang = "pt"; irDivination
  of "quest":
    irQuest
  else:
    irUnknown

proc parseFirstInt(s: string): int =
  var i = 0
  while i < s.len and not s[i].isDigit:
    inc i
  var j = i
  while j < s.len and s[j].isDigit:
    inc j
  if j > i:
    try: return parseInt(s[i ..< j])
    except CatchableError: return 0
  0

proc parseRangeAvg(s: string): float =
  ## Parses "10-20" or "10–20" and returns average.
  let clean = s.replace("–", "-").replace("(augmented)", "").replace("(aumentado)", "").strip()
  let dash = clean.find('-')
  if dash < 0:
    try: return parseFloat(clean.splitWhitespace()[0])
    except CatchableError: return 0.0
  try:
    let a = parseFloat(clean[0 ..< dash].strip())
    let bStr = clean[dash + 1 .. ^1].strip().splitWhitespace()[0]
    let b = parseFloat(bStr)
    return (a + b) * 0.5
  except CatchableError:
    return 0.0

proc countSockets(val: string): int =
  for ch in val:
    if ch in {'S', 'R', 'G', 'B', 'W', 'O'}:
      inc result

proc parseItemText*(raw: string): ParsedItem =
  result.rawText = raw
  result.lang = "en"
  let normalized = raw.replace("\r\n", "\n").replace("\r", "\n").strip()
  if normalized.len == 0:
    return

  let sections = normalized.split("--------")
  if sections.len == 0:
    return

  # Section 0: Item Class, Rarity, Name, BaseType
  let headLines = sections[0].strip().splitLines()
  var nameLines: seq[string]
  for ln in headLines:
    let line = ln.strip()
    if line.len == 0: continue
    if line.startsWith("Item Class:"):
      result.itemClass = line["Item Class:".len .. ^1].strip()
      result.lang = "en"
    elif line.startsWith("Classe do Item:"):
      result.itemClass = line["Classe do Item:".len .. ^1].strip()
      result.lang = "pt"
    elif line.startsWith("Rarity:"):
      result.rarity = parseRarity(line["Rarity:".len .. ^1], result.lang)
    elif line.startsWith("Raridade:"):
      result.rarity = parseRarity(line["Raridade:".len .. ^1], result.lang)
    else:
      nameLines.add(line)

  if result.rarity == irUnknown and result.itemClass.len == 0:
    return

  if nameLines.len >= 2:
    result.name = nameLines[0]
    result.baseType = nameLines[1]
  elif nameLines.len == 1:
    result.name = nameLines[0]
    result.baseType = nameLines[0]

  var physAvg = 0.0
  var eleAvg = 0.0
  var aps = 0.0

  # Remaining sections: stats, ilvl, sockets, implicits, explicits, flags
  for sIdx in 1 ..< sections.len:
    let sec = sections[sIdx].strip()
    if sec.len == 0: continue
    let lines = sec.splitLines()

    # Check if this whole section is an implicit block
    var isImplicitSec = false
    var isMetadataSec = false
    for ln in lines:
      let t = ln.strip()
      if "(implicit)" in t or "(implícito)" in t:
        isImplicitSec = true
      if t.startsWith("Item Level:") or t.startsWith("Nível do Item:") or
         t.startsWith("Quality:") or t.startsWith("Qualidade:") or
         t.startsWith("Sockets:") or t.startsWith("Encaixes:") or
         t.startsWith("Requires:") or t.startsWith("Requer:") or
         t.startsWith("Requirements:") or t.startsWith("Requisitos:") or
         t.startsWith("Waystone Tier:") or t.startsWith("Tier da Pedra Guia:") or
         t.startsWith("Stack Size:") or t.startsWith("Tamanho da Pilha:") or
         t.startsWith("Physical Damage:") or t.startsWith("Dano Físico:") or
         t.startsWith("Elemental Damage:") or t.startsWith("Dano Elemental:") or
         t.startsWith("Energy Shield:") or t.startsWith("Escudo de Energia:") or
         t.startsWith("Armour:") or t.startsWith("Armadura:") or
         t.startsWith("Evasion Rating:") or t.startsWith("Evasão:") or
         t.startsWith("Attacks per Second:") or t.startsWith("Ataques por Segundo:"):
        isMetadataSec = true

    for ln in lines:
      let t = ln.strip()
      if t.len == 0: continue
      if t in ["Corrupted", "Corrompido", "Corrompida"]:
        result.corrupted = true
      elif t in ["Unidentified", "Não Identificado", "Não Identificada"]:
        result.unidentified = true
      elif t in ["Mirrored", "Espelhado", "Espelhada"]:
        result.mirrored = true
      elif t.startsWith("Item Level:") or t.startsWith("Nível do Item:"):
        result.itemLevel = parseFirstInt(t)
      elif t.startsWith("Quality:") or t.startsWith("Qualidade:"):
        result.quality = parseFirstInt(t)
      elif t.startsWith("Sockets:") or t.startsWith("Encaixes:"):
        let colon = t.find(':')
        if colon >= 0: result.sockets = countSockets(t[colon + 1 .. ^1])
      elif t.startsWith("Waystone Tier:") or t.startsWith("Tier da Pedra Guia:"):
        result.waystoneTier = parseFirstInt(t)
      elif t.startsWith("Stack Size:") or t.startsWith("Tamanho da Pilha:"):
        result.stackSize = parseFirstInt(t)
      elif t.startsWith("Physical Damage:") or t.startsWith("Dano Físico:"):
        let colon = t.find(':')
        if colon >= 0: physAvg = parseRangeAvg(t[colon + 1 .. ^1])
      elif t.startsWith("Elemental Damage:") or t.startsWith("Dano Elemental:"):
        let colon = t.find(':')
        if colon >= 0:
          for part in t[colon + 1 .. ^1].split(','):
            eleAvg += parseRangeAvg(part)
      elif t.startsWith("Attacks per Second:") or t.startsWith("Ataques por Segundo:"):
        let colon = t.find(':')
        if colon >= 0:
          try:
            let val = t[colon + 1 .. ^1].replace("(augmented)", "").replace("(aumentado)", "").strip()
            aps = parseFloat(val)
          except CatchableError:
            discard
      elif not isMetadataSec:
        if "(implicit)" in t or "(implícito)" in t:
          result.implicits.add(t)
        elif not isImplicitSec and not t.startsWith("Level:") and not t.startsWith("Nível:") and
             not t.startsWith("Place into") and not t.startsWith("Coloque em") and
             not t.startsWith("Right click") and not t.startsWith("Clique com") and
             not t.startsWith("Note:"):
          # Heuristic: explicit mods occur after item level in PoE2 clipboard format
          if result.itemLevel > 0 or result.rarity in [irMagic, irRare, irUnique]:
            if sIdx >= 2:
              result.explicits.add(t)

  if aps > 0.0:
    result.physDps = physAvg * aps
    result.eleDps = eleAvg * aps
    result.totalDps = (physAvg + eleAvg) * aps

  result.valid = result.name.len > 0 or result.itemClass.len > 0

proc summarizeItemQuickStats*(item: ParsedItem): tuple[
  totalDps, physDps, eleDps: float,
  totalEleRes, chaosRes, maxLife, maxEs, spirit: int,
  label: string
] =
  ## Calcula resumo compacto estilo Exiled-Exchange-2 / Sidekick:
  ## DPS total (pDPS/eDPS) para armas e soma elemental (incluindo 3× All Ele Res) + Vida/ES/Caos/Spirit.
  result.totalDps = item.totalDps
  result.physDps = item.physDps
  result.eleDps = item.eleDps
  for rawLn in item.implicits & item.explicits:
    let low = rawLn.strip().toLowerAscii()
    let v = parseFirstInt(low)
    if v <= 0: continue
    if "to all elemental resistances" in low or "a todas as resistências elementais" in low or
       "a todas as resistencias elementais" in low:
      result.totalEleRes += v * 3
    elif "to fire and cold resistances" in low or "to fire and lightning resistances" in low or
         "to cold and lightning resistances" in low or
         ("fogo e frio" in low) or ("fogo e raio" in low) or ("frio e raio" in low):
      result.totalEleRes += v * 2
    elif "to fire resistance" in low or "to cold resistance" in low or "to lightning resistance" in low or
         "resistência a fogo" in low or "resistencia a fogo" in low or
         "resistência a frio" in low or "resistencia a frio" in low or
         "resistência a raio" in low or "resistencia a raio" in low:
      result.totalEleRes += v
    elif "to chaos resistance" in low or "resistência ao caos" in low or "resistencia ao caos" in low:
      result.chaosRes += v
    elif "to maximum life" in low or "de vida máxima" in low or "de vida maxima" in low:
      result.maxLife += v
    elif "to maximum energy shield" in low or "de escudo de energia máximo" in low or "de escudo de energia maximo" in low:
      result.maxEs += v
    elif "to spirit" in low or "de espírito" in low or "de espirito" in low:
      result.spirit += v

  var parts: seq[string] = @[]
  if result.totalDps >= 1.0:
    parts.add("DPS " & $int(result.totalDps + 0.5) & " (p" & $int(result.physDps + 0.5) & " / e" & $int(result.eleDps + 0.5) & ")")
  if result.totalEleRes > 0:
    parts.add("EleRes " & $result.totalEleRes & "%")
  if result.chaosRes > 0:
    parts.add("Chaos " & $result.chaosRes & "%")
  if result.maxLife > 0:
    parts.add("Life +" & $result.maxLife)
  if result.maxEs > 0:
    parts.add("ES +" & $result.maxEs)
  if result.spirit > 0:
    parts.add("Spirit +" & $result.spirit)
  result.label = parts.join(" · ")
