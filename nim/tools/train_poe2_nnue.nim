## Treinador NNUE PoE 2 ("Stockfish do PoE 2") em Nim 2.4+ puro (--mm:orc, zero deps, 0% GPU).
## Gera os arquivos P2NN v2 compativeis 1:1 com nim/src/poe2_ai_advisor.nim:
##   - poe2_nnue.poe2nn (281.096 bytes: ItemScorer + Intent/KB + PriceEstimator)
##   - poe2_kb.json     (embeddings 64D int8 pre-computados)
##   - nnue_stats.json  (metricas medidas de treino/validacao quantizada)
##
## Uso:
##   nim c -d:release --opt:speed --mm:orc -o:nim/tools/train_poe2_nnue.exe nim/tools/train_poe2_nnue.nim
##   .\nim\tools\train_poe2_nnue.exe --repo-root . --out nim\data

import std/[os, json, strutils, strformat, math, random, streams, times, algorithm, parseopt, tables, typedthreads]

const
  P2nnVersion = 2'u32
  ExpectedNnueBytes = 281_096

  FeatDim = 32
  H1 = 64
  H2 = 32
  OutDim = 5 # [score_0_1, DESCARTE, LATERAL, BOM_UPGRADE, UPGRADE_URGENTE]

  HashDim = 2048
  IH1 = 128
  EmbDim = 64
  NIntents = 8

  PH1 = 64
  PH2 = 32
  PriceOutDim = 6 # [log1p_exalted / 6.0, Vendor, Barato, Bom, Valioso, Jackpot]

  Slots = ["boots", "gloves", "helmet", "body", "belt", "ring", "amulet", "weapon", "offhand"]
  IntentNames = [
    "prioridade_build",
    "avaliar_item",
    "comparar_item",
    "resistencias_defesa",
    "trade_filtro",
    "ascendencia",
    "runas_soulcores",
    "mecanica_guia"
  ]

type
  SparseVec = seq[tuple[idx: uint16, val: float32]]

  ItemDataset = object
    n: int
    x: seq[array[FeatDim, float32]]
    yScore: seq[float32]
    yCls: seq[int]
    yLogEx: seq[float32]
    yTier: seq[int]

  KbRawEntry = object
    source: string
    title: string
    text: string
    intent: int

  DenseLayer = object
    rows, cols: int
    w: seq[float32]
    b: seq[float32]
    mW, vW: seq[float32]
    mB, vB: seq[float32]
    gW, gB: seq[float32]

  QuantizedLayer = object
    rows, cols: int
    scale: float32
    q: seq[int8]
    b: seq[float32]

  TrainerConfig = object
    outDir: string
    repoRoot: string
    samples: int
    seed: int64
    itemEpochs: int
    priceEpochs: int
    intentEpochs: int
    showHelp: bool

  HeadResult = object
    q1, q2, q3: QuantizedLayer
    acc: float
    mae: float
    elapsedS: float

  ItemThreadArg = object
    dsPtr: ptr ItemDataset
    epochs: int
    seed: int64
    resPtr: ptr HeadResult

  IntentThreadArg = object
    textsPtr: ptr seq[string]
    labelsPtr: ptr seq[int]
    epochs: int
    seed: int64
    resPtr: ptr HeadResult

# ==============================================================================
# Utilitarios de texto UTF-8 e hash FNV-1a (paridade exata com poe2_ai_advisor.nim)
# ==============================================================================
proc normalizePt(s: string): string =
  result = newStringOfCap(s.len)
  var i = 0
  var lastSpace = true
  while i < s.len:
    let c = uint8(s[i])
    var mapped = ' '
    if c < 128'u8:
      let ch = chr(c).toLowerAscii()
      if ch.isAlphaNumeric() or ch == '+':
        mapped = ch
      inc i
    elif c == 0xC3'u8 and i + 1 < s.len:
      let d = uint8(s[i + 1])
      case d
      of 0x80..0x85, 0xA0..0xA5: mapped = 'a'
      of 0x87, 0xA7: mapped = 'c'
      of 0x88..0x8B, 0xA8..0xAB: mapped = 'e'
      of 0x8C..0x8F, 0xAC..0xAF: mapped = 'i'
      of 0x91, 0xB1: mapped = 'n'
      of 0x92..0x96, 0xB2..0xB6: mapped = 'o'
      of 0x99..0x9C, 0xB9..0xBC: mapped = 'u'
      else: mapped = ' '
      i += 2
    else:
      inc i
    if mapped == ' ':
      if not lastSpace:
        result.add(' ')
        lastSpace = true
    else:
      result.add(mapped)
      lastSpace = false
  if result.len > 0 and result[^1] == ' ':
    result.setLen(result.len - 1)

proc fnv1a32(s: string): uint32 {.inline.} =
  result = 2166136261'u32
  for ch in s:
    result = (result xor uint32(uint8(ch))) * 16777619'u32

proc hashTextSparse(text: string): SparseVec =
  let norm = normalizePt(text)
  if norm.len == 0: return
  let words = norm.split(' ')
  var acc = initTable[uint16, float32](64)
  template addFeat(key: string, weight: float32) =
    let bucket = uint16(fnv1a32(key) mod uint32(HashDim))
    acc[bucket] = acc.getOrDefault(bucket, 0.0'f32) + weight
  for w in words:
    if w.len < 2: continue
    addFeat(w, 1.0'f32)
    if w.len >= 3:
      for i in 0 .. (w.len - 3):
        addFeat("c:" & w[i .. i + 2], 0.35'f32)
  for i in 0 ..< max(0, words.len - 1):
    addFeat(words[i] & "_" & words[i + 1], 0.7'f32)
  if acc.len == 0: return
  var sq = 0.0'f32
  for _, v in acc:
    sq += v * v
  let nrm = sqrt(sq)
  if nrm <= 1e-6'f32: return
  let inv = 1.0'f32 / nrm
  result = newSeqOfCap[tuple[idx: uint16, val: float32]](acc.len)
  for k, v in acc:
    if v != 0.0'f32:
      result.add((k, v * inv))

proc utf8CharLen(s: string): int =
  var i = 0
  while i < s.len:
    let b = uint8(s[i])
    if (b and 0xC0'u8) != 0x80'u8:
      inc result
    inc i

proc truncUtf8Chars(s: string, maxChars: int): string =
  if maxChars <= 0: return ""
  var count = 0
  var i = 0
  while i < s.len:
    let b = uint8(s[i])
    if (b and 0xC0'u8) != 0x80'u8:
      if count == maxChars:
        return s[0 ..< i]
      inc count
    inc i
  s

proc stripMarkdownMarkers(s: string): string =
  result = newStringOfCap(s.len)
  for ch in s:
    if ch != '*' and ch != '`':
      result.add(ch)
  result = result.strip()

# ==============================================================================
# Helpers RNG
# ==============================================================================
proc randUniform(rng: var Rand, lo, hi: float32): float32 {.inline.} =
  lo + (hi - lo) * float32(rng.rand(1.0))

proc randIntRange(rng: var Rand, lo, hiInclusive: int): int {.inline.} =
  lo + rng.rand(hiInclusive - lo)

proc randChoiceFloat(rng: var Rand, vals: openArray[float32], probs: openArray[float32]): float32 =
  let u = float32(rng.rand(1.0))
  var acc = 0.0'f32
  for i in 0 ..< vals.len:
    acc += probs[i]
    if u <= acc:
      return vals[i]
  vals[^1]

proc randGauss(rng: var Rand): float32 {.inline.} =
  var u1 = rng.rand(1.0)
  if u1 < 1e-12: u1 = 1e-12
  let u2 = rng.rand(1.0)
  float32(sqrt(-2.0 * ln(u1)) * cos(2.0 * PI * u2))

proc randPerm(rng: var Rand, n: int): seq[int] =
  result = newSeq[int](n)
  for i in 0 ..< n: result[i] = i
  for i in countdown(n - 1, 1):
    let j = rng.rand(i)
    swap(result[i], result[j])

# ==============================================================================
# Oraculos deterministicos PoE 2 (paridade com train_poe2_nnue_colab.py)
# ==============================================================================
proc argmaxSlot(x: array[FeatDim, float32]): int {.inline.} =
  var best = 0
  var bestV = x[21]
  for i in 1 .. 8:
    if x[21 + i] > bestV:
      bestV = x[21 + i]
      best = i
  best

proc scoreItemOracle(x: array[FeatDim, float32]): tuple[score: float32, cls: int] =
  let ilvl = float(x[0]) * 100.0
  let life = float(x[1]) * 150.0
  let es = float(x[2]) * 400.0
  let armour = float(x[3]) * 1000.0
  let evasion = float(x[4]) * 1000.0
  let fireR = float(x[5]) * 50.0
  let coldR = float(x[6]) * 50.0
  let lightR = float(x[7]) * 50.0
  let chaosR = float(x[8]) * 40.0
  let allR = float(x[9]) * 25.0
  let totEle = float(x[10]) * 150.0
  let spirit = float(x[11]) * 100.0
  let ms = float(x[12]) * 35.0
  let minionLvl = float(x[13]) * 5.0
  let spellLvl = float(x[14]) * 5.0
  let dps = float(x[15]) * 500.0
  let minionDmg = float(x[16]) * 100.0
  let charms = float(x[17]) * 3.0
  let attrs = float(x[18]) * 100.0
  let sockets = float(x[19]) * 3.0
  let isMinion = x[30] > 0.5'f32
  let charLvl = float(x[31]) * 100.0
  let slot = Slots[argmaxSlot(x)]

  let ehp = life * 0.34 + es * 0.16 + armour * 0.015 + evasion * 0.015
  let resPts = min(totEle, 120.0) * 0.36 + min(chaosR, 35.0) * 0.65 + min(allR, 20.0) * 0.70
  var score = 12.0 + ehp * 0.58 + resPts * 0.68 + attrs * 0.14 + sockets * 2.5

  case slot
  of "boots":
    score += ms * 1.45 - (if ms < 15.0: 14.0 else: 0.0)
  of "gloves":
    score += (fireR + coldR + lightR) * 0.12 + (if isMinion: minionDmg * 0.18 else: 0.0)
  of "helmet":
    score += (if isMinion: minionLvl * 15.0 else: spellLvl * 8.0) + spirit * 0.25
  of "body":
    score += spirit * 0.52 + (es * 0.08 + armour * 0.012)
  of "belt":
    score += charms * 7.5 + life * 0.14
  of "ring":
    score += min(totEle, 110.0) * 0.20 + chaosR * 0.35 + (if isMinion: minionDmg * 0.25 else: 0.0)
  of "amulet":
    score += spirit * 0.55 + (if isMinion: minionLvl * 16.0 else: spellLvl * 10.0)
  of "weapon":
    if isMinion:
      score += minionLvl * 16.0 + spirit * 0.38 + minionDmg * 0.34
    else:
      score += dps * 0.14 + spellLvl * 14.0
  of "offhand":
    score += (if isMinion: minionLvl * 12.0 else: spellLvl * 10.0) + spirit * 0.30 + es * 0.08
  else: discard

  let lvlGap = max(0.0, charLvl - ilvl - 20.0)
  score = clamp(score - lvlGap * 0.22, 0.0, 100.0)
  let cls =
    if score < 35.0: 0
    elif score < 58.0: 1
    elif score < 78.0: 2
    else: 3
  (float32(score), cls)

proc priceItemOracle(x: array[FeatDim, float32]): tuple[logEx: float32, tier: int] =
  let ilvl = float(x[0]) * 100.0
  let life = float(x[1]) * 150.0
  let es = float(x[2]) * 400.0
  let armour = float(x[3]) * 1000.0
  let evasion = float(x[4]) * 1000.0
  let chaosR = float(x[8]) * 40.0
  let allR = float(x[9]) * 25.0
  let totEle = float(x[10]) * 150.0
  let spirit = float(x[11]) * 100.0
  let ms = float(x[12]) * 35.0
  let minionLvl = float(x[13]) * 5.0
  let spellLvl = float(x[14]) * 5.0
  let dps = float(x[15]) * 500.0
  let minionDmg = float(x[16]) * 100.0
  let charms = float(x[17]) * 3.0
  let attrs = float(x[18]) * 100.0
  let sockets = float(x[19]) * 3.0
  let slot = Slots[argmaxSlot(x)]

  var ex = 0.35
  if ilvl >= 75.0: ex += 1.2
  elif ilvl >= 65.0: ex += 0.4

  if life >= 85.0 and totEle >= 75.0: ex += 10.0
  elif life >= 65.0 and totEle >= 50.0: ex += 2.5
  if es >= 180.0 and totEle >= 60.0: ex += 18.0
  elif es >= 120.0: ex += 3.0
  if chaosR >= 22.0:
    ex += (if life >= 65.0 or es >= 100.0: 14.0 else: 5.0)
  elif chaosR >= 12.0:
    ex += 2.5
  if allR >= 12.0: ex += 4.5
  if attrs >= 35.0: ex += 3.0
  if sockets >= 2.0: ex += 3.5

  case slot
  of "boots":
    if ms >= 35.0 and life >= 75.0 and totEle >= 60.0: ex += 130.0
    elif ms >= 30.0 and (life >= 65.0 or es >= 100.0) and totEle >= 45.0: ex += 32.0
    elif ms >= 25.0 and totEle >= 40.0: ex += 9.0
    elif ms >= 20.0: ex += 2.2
  of "weapon":
    if minionLvl >= 4.0 and spirit >= 40.0: ex += 160.0
    elif minionLvl >= 3.0 and (spirit >= 30.0 or minionDmg >= 35.0): ex += 48.0
    elif minionLvl >= 2.0 and spirit >= 25.0: ex += 14.0
    elif spellLvl >= 4.0: ex += 95.0
    elif spellLvl >= 3.0: ex += 26.0
    elif dps >= 320.0: ex += 55.0
    elif dps >= 220.0: ex += 12.0
  of "amulet":
    if minionLvl >= 3.0 and spirit >= 40.0: ex += 155.0
    elif (minionLvl >= 2.0 or spellLvl >= 2.0) and spirit >= 30.0: ex += 36.0
    elif spirit >= 40.0 and life >= 60.0: ex += 12.0
  of "helmet":
    if minionLvl >= 2.0 and (life >= 70.0 or es >= 130.0) and totEle >= 45.0: ex += 28.0
    elif minionLvl >= 2.0: ex += 8.0
    elif minionLvl >= 1.0 and totEle >= 40.0: ex += 2.2
  of "body":
    if spirit >= 50.0 and (es >= 180.0 or armour >= 450.0 or evasion >= 450.0): ex += 65.0
    elif spirit >= 35.0 and totEle >= 50.0: ex += 18.0
  of "belt":
    if charms >= 3.0 and life >= 80.0 and totEle >= 45.0: ex += 40.0
    elif charms >= 2.0 and life >= 75.0 and (totEle >= 45.0 or chaosR >= 15.0): ex += 9.5
  of "ring":
    if totEle >= 85.0 and life >= 65.0 and chaosR >= 15.0: ex += 55.0
    elif totEle >= 70.0 and life >= 55.0: ex += 14.0
    elif totEle >= 50.0 and (life >= 45.0 or minionDmg >= 25.0): ex += 4.5
  of "offhand":
    if (minionLvl >= 2.0 or spellLvl >= 2.0) and (es >= 120.0 or spirit >= 25.0): ex += 28.0
    elif totEle >= 60.0 and (life >= 60.0 or es >= 120.0): ex += 10.0
  else: discard

  if (armour + evasion) >= 900.0 and life >= 60.0:
    ex += 4.0

  ex = clamp(ex, 0.2, 400.0)
  let tier =
    if ex < 1.0: 0
    elif ex < 5.0: 1
    elif ex < 25.0: 2
    elif ex < 100.0: 3
    else: 4
  (float32(ln(1.0 + ex)), tier)

proc generateItemDataset(n: int, seed: int64): ItemDataset =
  var rng = initRand(seed)
  result.n = n
  result.x = newSeq[array[FeatDim, float32]](n)
  result.yScore = newSeq[float32](n)
  result.yCls = newSeq[int](n)
  result.yLogEx = newSeq[float32](n)
  result.yTier = newSeq[int](n)

  const TierVals = [0.25'f32, 0.55'f32, 0.85'f32, 1.05'f32]
  const TierProbs = [0.22'f32, 0.32'f32, 0.28'f32, 0.18'f32]
  const MsVals = [0.0'f32, 10.0, 15.0, 20.0, 25.0, 30.0, 35.0]
  const MsProbs = [0.18'f32, 0.12, 0.12, 0.16, 0.18, 0.18, 0.06]
  const MinionLvlVals = [0.0'f32, 1.0, 2.0, 3.0, 4.0]
  const MinionLvlProbs = [0.35'f32, 0.25, 0.22, 0.13, 0.05]
  const SpellLvlVals = [0.0'f32, 1.0, 2.0, 3.0, 4.0]
  const SpellLvlProbs = [0.45'f32, 0.25, 0.16, 0.10, 0.04]
  const CharmVals = [1.0'f32, 2.0, 3.0]
  const CharmProbs = [0.30'f32, 0.50, 0.20]
  const SocketVals = [0.0'f32, 1.0, 2.0]
  const SocketProbs = [0.35'f32, 0.45, 0.20]
  const RarityVals = [0.0'f32, 0.33, 0.66, 1.0]
  const RarityProbs = [0.08'f32, 0.22, 0.56, 0.14]

  for i in 0 ..< n:
    let slotIdx = rng.rand(Slots.len - 1)
    let slot = Slots[slotIdx]
    let isMinion = if rng.rand(1.0) < 0.55: 1.0'f32 else: 0.0'f32
    let charLvl = float32(randIntRange(rng, 15, 95))
    let ilvl = clamp(charLvl + float32(randIntRange(rng, -35, 11)), 1.0'f32, 86.0'f32)
    let tier = randChoiceFloat(rng, TierVals, TierProbs)

    let life = clamp(randUniform(rng, 0.0, 125.0) * tier, 0.0'f32, 150.0'f32)
    let esRaw = if slot in ["body", "helmet", "offhand", "boots", "gloves"]:
                  randUniform(rng, 0.0, 260.0) * tier
                else:
                  randUniform(rng, 0.0, 55.0)
    let es = clamp(esRaw, 0.0'f32, 400.0'f32)
    let isArmSlot = slot in ["body", "helmet", "boots", "gloves", "offhand"]
    let armour = if isArmSlot: clamp(randUniform(rng, 0.0, 650.0) * tier, 0.0'f32, 1000.0'f32) else: 0.0'f32
    let evasion = if isArmSlot: clamp(randUniform(rng, 0.0, 650.0) * tier, 0.0'f32, 1000.0'f32) else: 0.0'f32

    let fireR = if rng.rand(1.0) < 0.65: clamp(randUniform(rng, 0.0, 42.0) * tier, 0.0'f32, 50.0'f32) else: 0.0'f32
    let coldR = if rng.rand(1.0) < 0.65: clamp(randUniform(rng, 0.0, 42.0) * tier, 0.0'f32, 50.0'f32) else: 0.0'f32
    let lightR = if rng.rand(1.0) < 0.65: clamp(randUniform(rng, 0.0, 42.0) * tier, 0.0'f32, 50.0'f32) else: 0.0'f32
    let chaosR = if rng.rand(1.0) < 0.38: clamp(randUniform(rng, 0.0, 32.0) * tier, 0.0'f32, 40.0'f32) else: 0.0'f32
    let allR = if slot in ["ring", "amulet", "body", "offhand"] and rng.rand(1.0) < 0.35:
                 clamp(randUniform(rng, 4.0, 16.0) * tier, 0.0'f32, 25.0'f32)
               else: 0.0'f32
    let totEle = fireR + coldR + lightR + 3.0'f32 * allR

    let spirit = if slot in ["body", "amulet", "weapon", "offhand", "helmet"] and rng.rand(1.0) < 0.5:
                   clamp(randUniform(rng, 15.0, 70.0) * tier, 0.0'f32, 100.0'f32)
                 else: 0.0'f32
    let ms = if slot == "boots": randChoiceFloat(rng, MsVals, MsProbs) else: 0.0'f32
    let minionLvl = if slot in ["helmet", "amulet", "weapon", "offhand"]: randChoiceFloat(rng, MinionLvlVals, MinionLvlProbs) else: 0.0'f32
    let spellLvl = if slot in ["weapon", "offhand", "amulet"]: randChoiceFloat(rng, SpellLvlVals, SpellLvlProbs) else: 0.0'f32
    let dps = if slot == "weapon": clamp(randUniform(rng, 40.0, 420.0) * tier, 0.0'f32, 500.0'f32) else: 0.0'f32
    let minionDmg = if slot in ["weapon", "offhand", "ring", "gloves", "amulet"]:
                      clamp(randUniform(rng, 0.0, 65.0) * tier, 0.0'f32, 100.0'f32)
                    else: 0.0'f32
    let charms = if slot == "belt": randChoiceFloat(rng, CharmVals, CharmProbs) else: 0.0'f32
    let attrs = clamp(randUniform(rng, 0.0, 45.0) * tier, 0.0'f32, 100.0'f32)
    let sockets = if slot in ["helmet", "body", "gloves", "boots", "weapon", "offhand"]:
                    randChoiceFloat(rng, SocketVals, SocketProbs)
                  else: 0.0'f32
    let rarity = randChoiceFloat(rng, RarityVals, RarityProbs)

    var x: array[FeatDim, float32]
    x[0] = ilvl / 100.0'f32
    x[1] = life / 150.0'f32
    x[2] = es / 400.0'f32
    x[3] = armour / 1000.0'f32
    x[4] = evasion / 1000.0'f32
    x[5] = fireR / 50.0'f32
    x[6] = coldR / 50.0'f32
    x[7] = lightR / 50.0'f32
    x[8] = chaosR / 40.0'f32
    x[9] = allR / 25.0'f32
    x[10] = totEle / 150.0'f32
    x[11] = spirit / 100.0'f32
    x[12] = ms / 35.0'f32
    x[13] = minionLvl / 5.0'f32
    x[14] = spellLvl / 5.0'f32
    x[15] = dps / 500.0'f32
    x[16] = minionDmg / 100.0'f32
    x[17] = charms / 3.0'f32
    x[18] = attrs / 100.0'f32
    x[19] = sockets / 3.0'f32
    x[20] = rarity
    x[21 + slotIdx] = 1.0'f32
    x[30] = isMinion
    x[31] = charLvl / 100.0'f32

    let (sc, cls) = scoreItemOracle(x)
    let (lg, tr) = priceItemOracle(x)
    result.x[i] = x
    result.yScore[i] = sc / 100.0'f32
    result.yCls[i] = cls
    result.yLogEx[i] = lg / 6.0'f32
    result.yTier[i] = tr

# ==============================================================================
# Dataset de Intencoes e Base de Conhecimento (KB)
# ==============================================================================
proc containsAny(s: string, keys: openArray[string]): bool {.inline.} =
  for k in keys:
    if k in s: return true
  false

proc inferIntentLabel(text: string): int =
  let s = normalizePt(text)
  if s.containsAny(["compar", "qual melhor", "troco", "entre ", "ou esse", "perder dano", "perco dano", "vs "]):
    return 2
  if s.containsAny(["ascend", "sekhema", "trial", "chaos trial", "provacao", "labirinto", "3 ascend", "terceira ascend"]):
    return 5
  if s.containsAny(["runa", "rune", "soul core", "tacati", "engaste", "socket", "augments", "talisma", "nucleo de alma", "idolo"]):
    return 6
  if s.containsAny(["trade", "market", "procur", "filtro", "comprar", "preco", "valor", "quanto custa", "exalted", "chaos orb", "divine"]):
    return 4
  if s.containsAny(["resist", "caos", "chaos", "cap ", "75", "armadura", "esquiva", "evasion", "energy shield", "escudo de energia", "morro", "defes", "vida"]):
    return 3
  if s.containsAny(["prioridad", "upgrade", "etapa", "estagio", "proximo", "proxima", "minha build", "meu nivel", "melhorar", "bota", "luva", "cinto", "anel", "amuleto", "capacete"]):
    return 0
  if s.containsAny(["esse item", "bom item", "e bom", "vale a pena", "avalia", "analisa", "raridade", "prefix", "sufix", "charm"]):
    return 1
  7

proc buildIntentAndKb(repoRoot: string, seed: int64): tuple[texts: seq[string], labels: seq[int], kb: seq[KbRawEntry]] =
  const Seeds: array[80, tuple[txt: string, lbl: int]] = [
    ("qual minha prioridade de upgrade agora", 0),
    ("o que melhorar primeiro na minha build", 0),
    ("qual slot devo trocar no meu nivel", 0),
    ("em qual etapa da build estou", 0),
    ("da para melhorar a luva e a bota", 0),
    ("qual proxima peca comprar para early mapping", 0),
    ("foco da minha build de minion", 0),
    ("minha bota esta muito atrasada", 0),
    ("qual capacete e amuleto para o meu nivel", 0),
    ("o que falta na minha build spirit walker", 0),
    ("esse item e bom para minha build", 1),
    ("vale a pena usar esse anel", 1),
    ("avalia essa bota para mim", 1),
    ("analisa esse equipamento raro", 1),
    ("esse cinto serve ou descarto", 1),
    ("o que significa charm charges no cinto", 1),
    ("esse capacete com +2 minion e bom", 1),
    ("anel com all resistance e bom", 1),
    ("essas luvas valem a pena", 1),
    ("esse amuleto de espirito e bom", 1),
    ("comparar dois aneis qual melhor", 2),
    ("troco minha arma ou vou perder dano", 2),
    ("entre esse anel com caos e o outro qual usar", 2),
    ("qual dos dois itens vale mais a pena", 2),
    ("perco muito dano trocando o cetro", 2),
    ("bota a vs bota b qual equipar", 2),
    ("essa luva e melhor que a atual", 2),
    ("devo trocar meu escudo pelo foco", 2),
    ("diferenca entre os dois aneis", 2),
    ("qual ganha em sobrevivencia e dano", 2),
    ("qual o cap de resistencia elemental", 3),
    ("resistencia em caos precisa chegar nos 75", 3),
    ("onde pegar resistencia a caos", 3),
    ("por que estou morrendo tanto nos mapas", 3),
    ("como aumentar minha defesa e vida", 3),
    ("armadura esquiva ou escudo de energia", 3),
    ("como funciona total elemental resistance", 3),
    ("estou com caos negativo o que fazer", 3),
    ("quanto de resistencia preciso no endgame", 3),
    ("o que e chaos inoculation", 3),
    ("como procuro anel com spirit e resistencia no trade", 4),
    ("qual filtro usar no market", 4),
    ("nao tenho essa opcao de filtro no trade", 4),
    ("onde comprar cinto barato com exalted", 4),
    ("quanto custa uma bota com 25 movement speed", 4),
    ("link de trade para capacete de minion", 4),
    ("como buscar resistencia elemental total no trade", 4),
    ("estou com 0 chaos o que comprar barato", 4),
    ("como filtrar nivel maximo no trade", 4),
    ("qual preco justo para esse anel", 4),
    ("onde pega a terceira ascendencia", 5),
    ("como desbloquear a 3 ascendencia", 5),
    ("onde fazer trial of the sekhemas", 5),
    ("trial of chaos para ascendencia", 5),
    ("como conseguir pontos de ascendencia", 5),
    ("djinn barya ou inscribed ultimatum", 5),
    ("qual nivel para a 4 ascendencia", 5),
    ("onde fica a provacao dos sekhemas", 5),
    ("nao sei onde pega ascendencia", 5),
    ("quantos pontos de ascendencia existem", 5),
    ("qual runa colocar na bota", 6),
    ("melhor soul core para resistencia a caos", 6),
    ("soul core of tacati o que faz", 6),
    ("desert rune ou glacial rune no capacete", 6),
    ("qual augment colocar no cetro de minion", 6),
    ("body rune da vida no peitoral", 6),
    ("como usar runas para fechar resistencia", 6),
    ("tem soul core de spirit", 6),
    ("quais runas ajudam em defesa", 6),
    ("idolo ou runa no equipamento", 6),
    ("como funciona o crafting basico no poe 2", 7),
    ("tem minions level no escudo", 7),
    ("como farmar divines no comeco da liga", 7),
    ("o que fazer nos primeiros passos do endgame", 7),
    ("como funciona atlas de mapas", 7),
    ("como pegar mais spirit na personagem", 7),
    ("qual skill gem usar na campanha", 7),
    ("como usar orb of alchemy e exalted", 7),
    ("explicacao sobre status e atributos", 7),
    ("como melhorar meu dano de lacaio", 7),
  ]

  const Prefixes = ["", "me diz ", "duvida: ", "no poe 2 ", "ajuda ", "rapidinho "]
  const Suffixes = ["", "?", " agora", " na liga", " por favor", " pra mim"]

  var rng = initRand(seed)
  for s in Seeds:
    result.texts.add(s.txt)
    result.labels.add(s.lbl)
    for _ in 0 .. 3:
      let p = Prefixes[rng.rand(Prefixes.len - 1)]
      let sf = Suffixes[rng.rand(Suffixes.len - 1)]
      result.texts.add((p & s.txt & sf).strip())
      result.labels.add(s.lbl)

  let trainJsonl = repoRoot / "trabalho" / "ai_poe2" / "poe2_ptbr_train.jsonl"
  if fileExists(trainJsonl):
    for rawLine in lines(trainJsonl):
      let line = rawLine.strip()
      if line.len == 0: continue
      try:
        let row = parseJson(line)
        let prompt = row.getOrDefault("prompt").getStr("").strip()
        let resp = row.getOrDefault("response").getStr("").strip()
        if prompt.len == 0 or resp.len == 0: continue
        let qLine = prompt.splitLines()[^1].strip()
        let lbl = inferIntentLabel(qLine)
        result.texts.add(qLine)
        result.labels.add(lbl)
        let rLen = utf8CharLen(resp)
        if result.kb.len < 420 and rLen >= 20 and rLen <= 320:
          result.kb.add(KbRawEntry(
            source: "qa",
            title: truncUtf8Chars(qLine, 90),
            text: truncUtf8Chars(resp, 240),
            intent: lbl
          ))
      except CatchableError:
        discard

  let guidesDir = repoRoot / "content" / "guides"
  if dirExists(guidesDir):
    var ptFiles: seq[string] = @[]
    for kind, path in walkDir(guidesDir):
      if kind == pcDir:
        let ptFile = path / "pt.json"
        if fileExists(ptFile):
          ptFiles.add(ptFile)
    ptFiles.sort()
    for ptFile in ptFiles:
      try:
        let g = parseJson(readFile(ptFile))
        let parentName = splitPath(parentDir(ptFile)).tail
        let gtitle = g.getOrDefault("title").getStr(parentName)
        let gid = g.getOrDefault("id").getStr(parentName)
        let chapters = g.getOrDefault("chapters")
        if chapters == nil or chapters.kind != JArray: continue
        for ch in chapters:
          let ctitle = ch.getOrDefault("title").getStr("")
          var parts: seq[string] = @[]
          let intro = ch.getOrDefault("intro").getStr("").strip()
          if intro.len > 0: parts.add(intro)
          let blocks = ch.getOrDefault("blocks")
          if blocks != nil and blocks.kind == JArray:
            for blk in blocks:
              let bt = blk.getOrDefault("t").getStr("")
              if bt == "p" or bt == "callout":
                let tx = blk.getOrDefault("text").getStr("").strip()
                if tx.len > 0: parts.add(tx)
          let joined = stripMarkdownMarkers(parts.join(" "))
          if utf8CharLen(joined) >= 25:
            let fullTitle = gtitle & " / " & ctitle
            let lbl = inferIntentLabel(fullTitle & " " & truncUtf8Chars(joined, 120))
            result.texts.add(fullTitle)
            result.labels.add(lbl)
            result.kb.add(KbRawEntry(
              source: "guia:" & gid,
              title: truncUtf8Chars(fullTitle, 100),
              text: truncUtf8Chars(joined, 240),
              intent: lbl
            ))
      except CatchableError:
        discard

  let augPath = repoRoot / "renderer" / "public" / "data" / "augments.json"
  if fileExists(augPath):
    try:
      let augs = parseJson(readFile(augPath))
      if augs.kind == JArray:
        for a in augs:
          let name = a.getOrDefault("name").getStr("").strip()
          let kind = a.getOrDefault("kind").getStr("").strip()
          if name.len == 0: continue
          var effs: seq[string] = @[]
          let efArr = a.getOrDefault("effects")
          if efArr != nil and efArr.kind == JArray:
            for ef in efArr:
              var catsList: seq[string] = @[]
              let cArr = ef.getOrDefault("cats")
              if cArr != nil and cArr.kind == JArray:
                for ci in 0 ..< min(4, cArr.len):
                  catsList.add(cArr[ci].getStr(""))
              let tx = ef.getOrDefault("text").getStr("").replace("\n", " ").strip()
              if tx.len > 0:
                effs.add("[" & catsList.join("/") & "] " & tx)
          if effs.len > 0:
            let joined = truncUtf8Chars(effs.join("; "), 240)
            result.kb.add(KbRawEntry(
              source: "augment:" & kind,
              title: name & " (" & kind & ")",
              text: joined,
              intent: 6
            ))
            if kind == "rune" or kind == "soulcore":
              var rc = 0
              for lb in result.labels:
                if lb == 6: inc rc
              if rc < 160:
                result.texts.add(name & " " & kind & " " & truncUtf8Chars(joined, 80))
                result.labels.add(6)
    except CatchableError:
      discard

  # Carrega banco completo real do PoE 2 (poe2_full_game_db.json) + campeoes Stockfish
  let fullDbPath = repoRoot / "nim" / "data" / "poe2_full_game_db.json"
  if fileExists(fullDbPath):
    try:
      let db = parseJson(readFile(fullDbPath))
      # 1. Keystones e ascendencias reais
      let kArr = db.getOrDefault("keystones")
      if kArr != nil and kArr.kind == JArray:
        var kAdded = 0
        for kn in kArr:
          if kAdded >= 40 or result.kb.len >= 1350: break
          let nm = kn.getOrDefault("name").getStr("").strip()
          if nm.len == 0: continue
          var sds: seq[string] = @[]
          for s in kn.getOrDefault("sd"): sds.add(s.getStr(""))
          let txt = truncUtf8Chars(sds.join("; "), 220)
          result.kb.add(KbRawEntry(source: "pob2:keystone", title: nm & " (Keystone)", text: txt, intent: 7))
          result.texts.add("keystone " & nm & " " & truncUtf8Chars(txt, 70))
          result.labels.add(7)
          inc kAdded

      let aArr = db.getOrDefault("ascendancyNodes")
      if aArr != nil and aArr.kind == JArray:
        var aAdded = 0
        for an in aArr:
          if aAdded >= 120 or result.kb.len >= 1350: break
          if not an.getOrDefault("isNotable").getBool(false): continue
          let nm = an.getOrDefault("name").getStr("").strip()
          let asc = an.getOrDefault("ascendancy").getStr("").strip()
          if nm.len == 0: continue
          var sds: seq[string] = @[]
          for s in an.getOrDefault("sd"): sds.add(s.getStr(""))
          let txt = truncUtf8Chars(sds.join("; "), 220)
          result.kb.add(KbRawEntry(source: "pob2:ascendancy", title: nm & " (" & asc & ")", text: txt, intent: 5))
          result.texts.add("ascendencia " & asc & " " & nm)
          result.labels.add(5)
          inc aAdded

      # 2. Notaveis reais com receita de Anoint PT-BR (prioriza os com anoint)
      let nArr = db.getOrDefault("notables")
      if nArr != nil and nArr.kind == JArray:
        var nAdded = 0
        for nn in nArr:
          if nAdded >= 260 or result.kb.len >= 1350: break
          let nm = nn.getOrDefault("name").getStr("").strip()
          if nm.len == 0: continue
          var sds: seq[string] = @[]
          for s in nn.getOrDefault("sd"): sds.add(s.getStr(""))
          var oils: seq[string] = @[]
          let oArr = nn.getOrDefault("anointOilsPt")
          if oArr != nil and oArr.kind == JArray:
            for o in oArr: oils.add(o.getStr(""))
          if oils.len == 0: continue
          let anointTxt = " | Anoint: " & oils.join(" + ")
          let txt = truncUtf8Chars(sds.join("; ") & anointTxt, 235)
          let lbl = inferIntentLabel(nm & " " & txt)
          result.kb.add(KbRawEntry(source: "pob2:notable", title: nm & " (Notável)", text: txt, intent: lbl))
          if nAdded < 90:
            result.texts.add("notavel anoint " & nm & " " & oils.join(" "))
            result.labels.add(lbl)
          inc nAdded

      # 3. Skills ativas e suportes reais
      let sArr = db.getOrDefault("activeSkills")
      if sArr != nil and sArr.kind == JArray:
        var sAdded = 0
        for sk in sArr:
          if sAdded >= 180 or result.kb.len >= 1350: break
          let nm = sk.getOrDefault("name").getStr("").strip()
          let ts = sk.getOrDefault("tagString").getStr("").strip()
          if nm.len == 0: continue
          result.kb.add(KbRawEntry(source: "pob2:skill", title: nm & " (Skill)", text: "Tags: " & ts, intent: 0))
          if sAdded < 60:
            result.texts.add("skill build " & nm & " " & ts)
            result.labels.add(0)
          inc sAdded

      # 4. Uniques reais
      let uArr = db.getOrDefault("uniques")
      if uArr != nil and uArr.kind == JArray:
        var uAdded = 0
        for u in uArr:
          if uAdded >= 220 or result.kb.len >= 1420: break
          let nm = u.getOrDefault("name").getStr("").strip()
          let bs = u.getOrDefault("base").getStr("").strip()
          let sl = u.getOrDefault("slot").getStr("").strip()
          if nm.len == 0: continue
          let txt = bs & " · Slot: " & sl & " · Lv " & $u.getOrDefault("reqLevel").getInt(0)
          result.kb.add(KbRawEntry(source: "pob2:unique", title: nm & " (Unique)", text: txt, intent: 1))
          if uAdded < 80:
            result.texts.add("unico avaliar " & nm & " " & sl)
            result.labels.add(1)
          inc uAdded
    except CatchableError:
      discard

  # 5. Campeoes reais gerados pelo Stockfish (para responder sobre as builds!)
  let champPath = repoRoot / "trabalho" / "stockfish_builds" / "champions_report.json"
  if fileExists(champPath):
    try:
      let rep = parseJson(readFile(champPath))
      let chs = rep.getOrDefault("champions")
      if chs != nil and chs.kind == JArray:
        for ch in chs:
          let lbl = ch.getOrDefault("label").getStr("")
          let cls = ch.getOrDefault("className").getStr("")
          let asc = ch.getOrDefault("ascendClassName").getStr("")
          let sk = ch.getOrDefault("mainSkill").getStr("")
          let dps = ch.getOrDefault("effectiveDps").getFloat(0.0)
          let ehp = ch.getOrDefault("totalEhp").getFloat(0.0)
          let cost = ch.getOrDefault("totalCostEx").getFloat(0.0)
          let tx = fmt"{cls}/{asc} ({sk}) | DPS={dps:.0f} | EHP={ehp:.0f} | Custo={cost:.1f} Ex"
          result.kb.add(KbRawEntry(source: "stockfish:build", title: "Build Campeã: " & lbl, text: truncUtf8Chars(tx, 235), intent: 0))
          result.texts.add("build campea " & lbl & " " & cls & " " & sk)
          result.labels.add(0)
          result.texts.add("comparar build " & sk & " vs outra")
          result.labels.add(2)
    except CatchableError:
      discard

  # 6. Balanceamento final de exemplos de treino para que nenhuma intencao passe de ~25%
  var buckets: array[NIntents, seq[string]]
  for i in 0 ..< result.texts.len:
    let l = result.labels[i]
    if l >= 0 and l < NIntents:
      buckets[l].add(result.texts[i])
  var capPerClass = 160
  var minNonZero = high(int)
  for l in 0 ..< NIntents:
    if buckets[l].len > 0 and buckets[l].len < minNonZero:
      minNonZero = buckets[l].len
  if minNonZero < high(int):
    capPerClass = max(140, min(180, minNonZero * 3))
  result.texts.setLen(0)
  result.labels.setLen(0)
  for l in 0 ..< NIntents:
    let takeN = min(buckets[l].len, capPerClass)
    for i in 0 ..< takeN:
      result.texts.add(buckets[l][i])
      result.labels.add(l)

proc augmentDatasetFromRealCatalog(ds: var ItemDataset, repoRoot: string, seed: int64) =
  ## Mistura ~25% de amostras guiadas pelas faixas reais de craft/*.json e poe2_full_game_db.json.
  var rng = initRand(seed + 777)
  var maxLifeMod = 120.0'f32
  var maxResMod = 42.0'f32
  var maxSpiritMod = 65.0'f32
  var realBasesCount = 0
  let craftDir = repoRoot / "renderer" / "public" / "data" / "craft"
  if dirExists(craftDir):
    for kind, path in walkDir(craftDir):
      if kind == pcFile and path.endsWith(".json"):
        inc realBasesCount
  let fullDbPath = repoRoot / "nim" / "data" / "poe2_full_game_db.json"
  var baseLevels: seq[float32] = @[]
  if fileExists(fullDbPath):
    try:
      let db = parseJson(readFile(fullDbPath))
      let bArr = db.getOrDefault("bases")
      if bArr != nil and bArr.kind == JArray:
        for b in bArr:
          let rl = float32(b.getOrDefault("reqLevel").getInt(0))
          if rl > 0.0'f32: baseLevels.add(rl)
    except CatchableError:
      discard
  if baseLevels.len == 0 and realBasesCount == 0:
    return
  let startIdx = int(float(ds.n) * 0.75)
  for i in startIdx ..< ds.n:
    var x = ds.x[i]
    if baseLevels.len > 0:
      let realLvl = baseLevels[rng.rand(baseLevels.len - 1)]
      x[0] = clamp((realLvl + float32(rng.rand(12))) / 100.0'f32, 0.05'f32, 0.86'f32)
    # Reajusta vida/resistencia/spirit em faixas reais de tier PoE 2
    let lifeScale = float32(rng.rand(0.45..1.0)) * (maxLifeMod / 150.0'f32)
    if x[1] > 0.05'f32: x[1] = clamp(lifeScale, 0.0'f32, 1.0'f32)
    for rIdx in 5 .. 7:
      if x[rIdx] > 0.05'f32:
        x[rIdx] = clamp(float32(rng.rand(0.3..1.0)) * (maxResMod / 50.0'f32), 0.0'f32, 1.0'f32)
    x[10] = clamp(x[5] * 0.333'f32 + x[6] * 0.333'f32 + x[7] * 0.333'f32 + x[9] * 0.5'f32, 0.0'f32, 1.0'f32)
    if x[11] > 0.05'f32:
      x[11] = clamp(float32(rng.rand(0.3..1.0)) * (maxSpiritMod / 100.0'f32), 0.0'f32, 1.0'f32)
    let (sc, cls) = scoreItemOracle(x)
    let (lg, tr) = priceItemOracle(x)
    ds.x[i] = x
    ds.yScore[i] = sc / 100.0'f32
    ds.yCls[i] = cls
    ds.yLogEx[i] = lg / 6.0'f32
    ds.yTier[i] = tr

# ==============================================================================
# Motor Neural Float32 + AdamW + Quantizacao Int8 (zero alocacao por batch)
# ==============================================================================
proc initDenseLayer(rows, cols: int, rng: var Rand): DenseLayer =
  result.rows = rows
  result.cols = cols
  let n = rows * cols
  result.w = newSeq[float32](n)
  result.b = newSeq[float32](rows)
  result.mW = newSeq[float32](n)
  result.vW = newSeq[float32](n)
  result.mB = newSeq[float32](rows)
  result.vB = newSeq[float32](rows)
  result.gW = newSeq[float32](n)
  result.gB = newSeq[float32](rows)
  let std = float32(sqrt(2.0 / float(cols)))
  for i in 0 ..< n:
    result.w[i] = randGauss(rng) * std

proc zeroGrads(L: var DenseLayer) =
  for i in 0 ..< L.gW.len: L.gW[i] = 0.0'f32
  for i in 0 ..< L.gB.len: L.gB[i] = 0.0'f32

proc adamStep(L: var DenseLayer, bc1, bc2: float32, lr, wd: float32) =
  const B1 = 0.9'f32
  const B2 = 0.999'f32
  const OneMinusB1 = 0.1'f32
  const OneMinusB2 = 0.001'f32
  const Eps = 1e-8'f32
  let invBc1 = 1.0'f32 / bc1
  let invBc2 = 1.0'f32 / bc2
  let w = cast[ptr UncheckedArray[float32]](addr L.w[0])
  let gW = cast[ptr UncheckedArray[float32]](addr L.gW[0])
  let mW = cast[ptr UncheckedArray[float32]](addr L.mW[0])
  let vW = cast[ptr UncheckedArray[float32]](addr L.vW[0])
  for i in 0 ..< L.w.len:
    let wi = w[i]
    let g = gW[i] + wd * wi
    let m = B1 * mW[i] + OneMinusB1 * g
    let v = B2 * vW[i] + OneMinusB2 * (g * g)
    mW[i] = m
    vW[i] = v
    w[i] = wi - lr * (m * invBc1) / (sqrt(v * invBc2) + Eps)
  for r in 0 ..< L.rows:
    let g = L.gB[r]
    let m = B1 * L.mB[r] + OneMinusB1 * g
    let v = B2 * L.vB[r] + OneMinusB2 * (g * g)
    L.mB[r] = m
    L.vB[r] = v
    L.b[r] -= lr * (m * invBc1) / (sqrt(v * invBc2) + Eps)

proc quantizeLayer(L: DenseLayer): QuantizedLayer =
  result.rows = L.rows
  result.cols = L.cols
  var amax = 0.0'f32
  for v in L.w:
    let av = abs(v)
    if av > amax: amax = av
  let sc = max(amax / 127.0'f32, 1e-8'f32)
  let invSc = 1.0'f32 / sc
  result.scale = sc
  result.q = newSeq[int8](L.w.len)
  for i in 0 ..< L.w.len:
    let qi = int(round(L.w[i] * invSc))
    result.q[i] = int8(clamp(qi, -127, 127))
  result.b = L.b

proc forwardDense(L: DenseLayer, x: openArray[float32], z: var openArray[float32], a: var openArray[float32], useRelu: bool) {.inline.} =
  let cols = L.cols
  for r in 0 ..< L.rows:
    let base = r * cols
    var acc = L.b[r]
    for c in 0 ..< cols:
      acc += L.w[base + c] * x[c]
    z[r] = acc
    a[r] = if useRelu and acc < 0.0'f32: 0.0'f32 else: acc

proc forwardQuant(Q: QuantizedLayer, x: openArray[float32], dst: var openArray[float32], useRelu: bool) {.inline.} =
  let cols = Q.cols
  let sc = Q.scale
  for r in 0 ..< Q.rows:
    let base = r * cols
    var acc = 0.0'f32
    for c in 0 ..< cols:
      let xv = x[c]
      if xv != 0.0'f32:
        acc += float32(Q.q[base + c]) * xv
    let v = acc * sc + Q.b[r]
    dst[r] = if useRelu and v < 0.0'f32: 0.0'f32 else: v

proc forwardQuantSparse(Q: QuantizedLayer, x: SparseVec, dst: var openArray[float32], useRelu: bool) {.inline.} =
  let cols = Q.cols
  let sc = Q.scale
  for r in 0 ..< Q.rows:
    let base = r * cols
    var acc = 0.0'f32
    for item in x:
      acc += float32(Q.q[base + int(item.idx)]) * item.val
    let v = acc * sc + Q.b[r]
    dst[r] = if useRelu and v < 0.0'f32: 0.0'f32 else: v

proc softmaxGrad(logits: openArray[float32], start, nCls, target: int, invM: float32, dOut: var openArray[float32]) {.inline.} =
  var mx = logits[start]
  for i in 1 ..< nCls:
    let v = logits[start + i]
    if v > mx: mx = v
  var sumExp = 0.0'f32
  for i in 0 ..< nCls:
    let e = exp(logits[start + i] - mx)
    dOut[start + i] = e
    sumExp += e
  let invSum = 1.0'f32 / max(sumExp, 1e-12'f32)
  for i in 0 ..< nCls:
    var p = dOut[start + i] * invSum
    if i == target: p -= 1.0'f32
    dOut[start + i] = p * invM

proc argmaxSlice(v: openArray[float32], start, len: int): int {.inline.} =
  var best = 0
  var bestV = v[start]
  for i in 1 ..< len:
    if v[start + i] > bestV:
      bestV = v[start + i]
      best = i
  best

# ==============================================================================
# Treinamento das 3 Sub-redes NNUE
# ==============================================================================
proc trainItemNnue(ds: ItemDataset, epochs: int, seed: int64): tuple[q1, q2, q3: QuantizedLayer, acc: float, mae: float] =
  var rng = initRand(seed)
  let perm = randPerm(rng, ds.n)
  let split = int(float(ds.n) * 0.85)
  let trIdx = perm[0 ..< split]
  let vaIdx = perm[split ..< ds.n]

  var L1 = initDenseLayer(H1, FeatDim, rng)
  var L2 = initDenseLayer(H2, H1, rng)
  var L3 = initDenseLayer(OutDim, H2, rng)

  const Bs = 128
  var stepT = 0
  var z1, a1, da1: array[H1, float32]
  var z2, a2, da2: array[H2, float32]
  var outV, dOut: array[OutDim, float32]

  let w1 = cast[ptr UncheckedArray[float32]](addr L1.w[0])
  let gW1 = cast[ptr UncheckedArray[float32]](addr L1.gW[0])
  let w2 = cast[ptr UncheckedArray[float32]](addr L2.w[0])
  let gW2 = cast[ptr UncheckedArray[float32]](addr L2.gW[0])
  let w3 = cast[ptr UncheckedArray[float32]](addr L3.w[0])
  let gW3 = cast[ptr UncheckedArray[float32]](addr L3.gW[0])
  let b1 = cast[ptr UncheckedArray[float32]](addr L1.b[0])
  let gB1 = cast[ptr UncheckedArray[float32]](addr L1.gB[0])
  let b2 = cast[ptr UncheckedArray[float32]](addr L2.b[0])
  let gB2 = cast[ptr UncheckedArray[float32]](addr L2.gB[0])
  let b3 = cast[ptr UncheckedArray[float32]](addr L3.b[0])
  let gB3 = cast[ptr UncheckedArray[float32]](addr L3.gB[0])

  for ep in 0 ..< epochs:
    let idx = randPerm(rng, trIdx.len)
    let lr = float32(0.008 * (0.5 * (1.0 + cos(PI * float(ep) / float(max(1, epochs))))) + 0.0004)
    var s = 0
    while s < idx.len:
      let e = min(s + Bs, idx.len)
      let invM = 1.0'f32 / float32(e - s)
      L1.zeroGrads(); L2.zeroGrads(); L3.zeroGrads()
      for k in s ..< e:
        let gi = trIdx[idx[k]]
        let xb = cast[ptr UncheckedArray[float32]](unsafeAddr ds.x[gi][0])

        for r in 0 ..< H1:
          let base = r * FeatDim
          var acc = b1[r]
          for c in 0 ..< FeatDim:
            acc += w1[base + c] * xb[c]
          z1[r] = acc
          a1[r] = if acc > 0.0'f32: acc else: 0.0'f32

        for r in 0 ..< H2:
          let base = r * H1
          var acc = b2[r]
          for c in 0 ..< H1:
            acc += w2[base + c] * a1[c]
          z2[r] = acc
          a2[r] = if acc > 0.0'f32: acc else: 0.0'f32

        for r in 0 ..< OutDim:
          let base = r * H2
          var acc = b3[r]
          for c in 0 ..< H2:
            acc += w3[base + c] * a2[c]
          outV[r] = acc

        dOut[0] = (2.0'f32 * (outV[0] - ds.yScore[gi])) * 2.5'f32 * invM
        softmaxGrad(outV, 1, 4, ds.yCls[gi], invM, dOut)

        for c in 0 ..< H2: da2[c] = 0.0'f32
        for r in 0 ..< OutDim:
          let dr = dOut[r]
          gB3[r] += dr
          let base = r * H2
          for c in 0 ..< H2:
            da2[c] += dr * w3[base + c]
          for c in 0 ..< H2:
            gW3[base + c] += dr * a2[c]

        for c in 0 ..< H1: da1[c] = 0.0'f32
        for r in 0 ..< H2:
          if z2[r] <= 0.0'f32: continue
          let dr = da2[r]
          gB2[r] += dr
          let base = r * H1
          for c in 0 ..< H1:
            da1[c] += dr * w2[base + c]
          for c in 0 ..< H1:
            gW2[base + c] += dr * a1[c]

        for r in 0 ..< H1:
          if z1[r] <= 0.0'f32: continue
          let dr = da1[r]
          gB1[r] += dr
          let base = r * FeatDim
          for c in 0 ..< FeatDim:
            gW1[base + c] += dr * xb[c]

      inc stepT
      let bc1 = float32(1.0 - pow(0.9, float(stepT)))
      let bc2 = float32(1.0 - pow(0.999, float(stepT)))
      L1.adamStep(bc1, bc2, lr, 5e-5'f32)
      L2.adamStep(bc1, bc2, lr, 5e-5'f32)
      L3.adamStep(bc1, bc2, lr, 5e-5'f32)
      s = e

  let q1 = quantizeLayer(L1)
  let q2 = quantizeLayer(L2)
  let q3 = quantizeLayer(L3)

  var okCls = 0
  var errSum = 0.0
  for gi in vaIdx:
    forwardQuant(q1, ds.x[gi], a1, true)
    forwardQuant(q2, a1, a2, true)
    forwardQuant(q3, a2, outV, false)
    let predSc = clamp(float(outV[0]), 0.0, 1.0) * 100.0
    errSum += abs(predSc - float(ds.yScore[gi]) * 100.0)
    if argmaxSlice(outV, 1, 4) == ds.yCls[gi]:
      inc okCls
  let invV = if vaIdx.len > 0: 1.0 / float(vaIdx.len) else: 0.0
  (q1, q2, q3, float(okCls) * 100.0 * invV, errSum * invV)

proc trainPriceNnue(ds: ItemDataset, epochs: int, seed: int64): tuple[q1, q2, q3: QuantizedLayer, acc: float, maeLog: float] =
  var rng = initRand(seed + 19)
  let perm = randPerm(rng, ds.n)
  let split = int(float(ds.n) * 0.85)
  let trIdx = perm[0 ..< split]
  let vaIdx = perm[split ..< ds.n]

  var L1 = initDenseLayer(PH1, FeatDim, rng)
  var L2 = initDenseLayer(PH2, PH1, rng)
  var L3 = initDenseLayer(PriceOutDim, PH2, rng)

  const Bs = 128
  var stepT = 0
  var z1, a1, da1: array[PH1, float32]
  var z2, a2, da2: array[PH2, float32]
  var outV, dOut: array[PriceOutDim, float32]

  let w1 = cast[ptr UncheckedArray[float32]](addr L1.w[0])
  let gW1 = cast[ptr UncheckedArray[float32]](addr L1.gW[0])
  let w2 = cast[ptr UncheckedArray[float32]](addr L2.w[0])
  let gW2 = cast[ptr UncheckedArray[float32]](addr L2.gW[0])
  let w3 = cast[ptr UncheckedArray[float32]](addr L3.w[0])
  let gW3 = cast[ptr UncheckedArray[float32]](addr L3.gW[0])
  let b1 = cast[ptr UncheckedArray[float32]](addr L1.b[0])
  let gB1 = cast[ptr UncheckedArray[float32]](addr L1.gB[0])
  let b2 = cast[ptr UncheckedArray[float32]](addr L2.b[0])
  let gB2 = cast[ptr UncheckedArray[float32]](addr L2.gB[0])
  let b3 = cast[ptr UncheckedArray[float32]](addr L3.b[0])
  let gB3 = cast[ptr UncheckedArray[float32]](addr L3.gB[0])

  for ep in 0 ..< epochs:
    let idx = randPerm(rng, trIdx.len)
    let lr = float32(0.008 * (0.5 * (1.0 + cos(PI * float(ep) / float(max(1, epochs))))) + 0.0004)
    var s = 0
    while s < idx.len:
      let e = min(s + Bs, idx.len)
      let invM = 1.0'f32 / float32(e - s)
      L1.zeroGrads(); L2.zeroGrads(); L3.zeroGrads()
      for k in s ..< e:
        let gi = trIdx[idx[k]]
        let xb = cast[ptr UncheckedArray[float32]](unsafeAddr ds.x[gi][0])

        for r in 0 ..< PH1:
          let base = r * FeatDim
          var acc = b1[r]
          for c in 0 ..< FeatDim:
            acc += w1[base + c] * xb[c]
          z1[r] = acc
          a1[r] = if acc > 0.0'f32: acc else: 0.0'f32

        for r in 0 ..< PH2:
          let base = r * PH1
          var acc = b2[r]
          for c in 0 ..< PH1:
            acc += w2[base + c] * a1[c]
          z2[r] = acc
          a2[r] = if acc > 0.0'f32: acc else: 0.0'f32

        for r in 0 ..< PriceOutDim:
          let base = r * PH2
          var acc = b3[r]
          for c in 0 ..< PH2:
            acc += w3[base + c] * a2[c]
          outV[r] = acc

        dOut[0] = (2.0'f32 * (outV[0] - ds.yLogEx[gi])) * 2.0'f32 * invM
        softmaxGrad(outV, 1, 5, ds.yTier[gi], invM, dOut)

        for c in 0 ..< PH2: da2[c] = 0.0'f32
        for r in 0 ..< PriceOutDim:
          let dr = dOut[r]
          gB3[r] += dr
          let base = r * PH2
          for c in 0 ..< PH2:
            da2[c] += dr * w3[base + c]
          for c in 0 ..< PH2:
            gW3[base + c] += dr * a2[c]

        for c in 0 ..< PH1: da1[c] = 0.0'f32
        for r in 0 ..< PH2:
          if z2[r] <= 0.0'f32: continue
          let dr = da2[r]
          gB2[r] += dr
          let base = r * PH1
          for c in 0 ..< PH1:
            da1[c] += dr * w2[base + c]
          for c in 0 ..< PH1:
            gW2[base + c] += dr * a1[c]

        for r in 0 ..< PH1:
          if z1[r] <= 0.0'f32: continue
          let dr = da1[r]
          gB1[r] += dr
          let base = r * FeatDim
          for c in 0 ..< FeatDim:
            gW1[base + c] += dr * xb[c]

      inc stepT
      let bc1 = float32(1.0 - pow(0.9, float(stepT)))
      let bc2 = float32(1.0 - pow(0.999, float(stepT)))
      L1.adamStep(bc1, bc2, lr, 5e-5'f32)
      L2.adamStep(bc1, bc2, lr, 5e-5'f32)
      L3.adamStep(bc1, bc2, lr, 5e-5'f32)
      s = e

  let q1 = quantizeLayer(L1)
  let q2 = quantizeLayer(L2)
  let q3 = quantizeLayer(L3)

  var okTier = 0
  var errLogSum = 0.0
  for gi in vaIdx:
    forwardQuant(q1, ds.x[gi], a1, true)
    forwardQuant(q2, a1, a2, true)
    forwardQuant(q3, a2, outV, false)
    errLogSum += abs(clamp(float(outV[0]), 0.0, 1.2) - float(ds.yLogEx[gi])) * 6.0
    if argmaxSlice(outV, 1, 5) == ds.yTier[gi]:
      inc okTier
  let invV = if vaIdx.len > 0: 1.0 / float(vaIdx.len) else: 0.0
  (q1, q2, q3, float(okTier) * 100.0 * invV, errLogSum * invV)

proc trainIntentNnue(texts: seq[string], labels: seq[int], epochs: int, seed: int64): tuple[q1, q2, q3: QuantizedLayer, acc: float] =
  var rng = initRand(seed + 7)
  let n = texts.len
  var xSparse = newSeq[SparseVec](n)
  for i in 0 ..< n:
    xSparse[i] = hashTextSparse(texts[i])

  let perm = randPerm(rng, n)
  let split = int(float(n) * 0.85)
  let trIdx = perm[0 ..< split]
  let vaIdx = perm[split ..< n]

  var L1 = initDenseLayer(IH1, HashDim, rng)
  var L2 = initDenseLayer(EmbDim, IH1, rng)
  var L3 = initDenseLayer(NIntents, EmbDim, rng)

  const Bs = 64
  var stepT = 0
  var z1, a1, da1: array[IH1, float32]
  var z2, a2, da2: array[EmbDim, float32]
  var logits, dLogits: array[NIntents, float32]

  for ep in 0 ..< epochs:
    let idx = randPerm(rng, trIdx.len)
    let lr = float32(0.008 * (0.5 * (1.0 + cos(PI * float(ep) / float(max(1, epochs))))) + 0.0005)
    var s = 0
    while s < idx.len:
      let e = min(s + Bs, idx.len)
      let invM = 1.0'f32 / float32(e - s)
      L1.zeroGrads(); L2.zeroGrads(); L3.zeroGrads()
      for k in s ..< e:
        let gi = trIdx[idx[k]]
        let xb = xSparse[gi]

        # Forward esparso na camada 1 (IH1 x 2048)
        for r in 0 ..< IH1:
          let base = r * HashDim
          var acc = L1.b[r]
          for item in xb:
            acc += L1.w[base + int(item.idx)] * item.val
          z1[r] = acc
          a1[r] = if acc < 0.0'f32: 0.0'f32 else: acc
        forwardDense(L2, a1, z2, a2, true)
        forwardDense(L3, a2, logits, logits, false)
        softmaxGrad(logits, 0, NIntents, labels[gi], invM, dLogits)

        for c in 0 ..< EmbDim: da2[c] = 0.0'f32
        for r in 0 ..< NIntents:
          let dr = dLogits[r]
          L3.gB[r] += dr
          let base = r * EmbDim
          for c in 0 ..< EmbDim:
            L3.gW[base + c] += dr * a2[c]
            da2[c] += dr * L3.w[base + c]

        for c in 0 ..< IH1: da1[c] = 0.0'f32
        for r in 0 ..< EmbDim:
          if z2[r] <= 0.0'f32: continue
          let dr = da2[r]
          L2.gB[r] += dr
          let base = r * IH1
          for c in 0 ..< IH1:
            L2.gW[base + c] += dr * a1[c]
            da1[c] += dr * L2.w[base + c]

        # Backward esparso na camada 1
        for r in 0 ..< IH1:
          if z1[r] <= 0.0'f32: continue
          let dr = da1[r]
          L1.gB[r] += dr
          let base = r * HashDim
          for item in xb:
            L1.gW[base + int(item.idx)] += dr * item.val

      inc stepT
      let bc1 = float32(1.0 - pow(0.9, float(stepT)))
      let bc2 = float32(1.0 - pow(0.999, float(stepT)))
      L1.adamStep(bc1, bc2, lr, 1e-4'f32)
      L2.adamStep(bc1, bc2, lr, 1e-4'f32)
      L3.adamStep(bc1, bc2, lr, 1e-4'f32)
      s = e

  let q1 = quantizeLayer(L1)
  let q2 = quantizeLayer(L2)
  let q3 = quantizeLayer(L3)

  var okInt = 0
  for gi in vaIdx:
    forwardQuantSparse(q1, xSparse[gi], a1, true)
    forwardQuant(q2, a1, a2, true)
    forwardQuant(q3, a2, logits, false)
    if argmaxSlice(logits, 0, NIntents) == labels[gi]:
      inc okInt
  let invV = if vaIdx.len > 0: 1.0 / float(vaIdx.len) else: 0.0
  (q1, q2, q3, float(okInt) * 100.0 * invV)

# ==============================================================================
# Exportacao binaria P2NN v2 + KB quantizada int8 + metricas JSON
# ==============================================================================
proc writeQuantLayer(s: Stream, q: QuantizedLayer) =
  s.write(q.scale)
  if q.q.len > 0:
    s.writeData(unsafeAddr q.q[0], q.q.len)
  if q.b.len > 0:
    s.writeData(unsafeAddr q.b[0], q.b.len * 4)

proc exportP2nn(
  outDir: string,
  itemQ: tuple[q1, q2, q3: QuantizedLayer],
  intQ: tuple[q1, q2, q3: QuantizedLayer],
  priceQ: tuple[q1, q2, q3: QuantizedLayer],
  kbEntries: seq[KbRawEntry]
): tuple[nnuePath, kbPath: string] =
  createDir(outDir)
  let nnuePath = outDir / "poe2_nnue.poe2nn"
  let kbPath = outDir / "poe2_kb.json"

  var s = openFileStream(nnuePath, fmWrite)
  if s == nil:
    raise newException(IOError, "Nao foi possivel criar " & nnuePath)
  defer: s.close()

  s.write("P2NN")
  const HeaderVals: array[13, uint32] = [
    P2nnVersion, 0'u32,
    uint32(FeatDim), uint32(H1), uint32(H2), uint32(OutDim),
    uint32(HashDim), uint32(IH1), uint32(EmbDim), uint32(NIntents),
    uint32(PH1), uint32(PH2), uint32(PriceOutDim)
  ]
  for v in HeaderVals:
    s.write(v)

  writeQuantLayer(s, itemQ.q1)
  writeQuantLayer(s, itemQ.q2)
  writeQuantLayer(s, itemQ.q3)
  writeQuantLayer(s, intQ.q1)
  writeQuantLayer(s, intQ.q2)
  writeQuantLayer(s, intQ.q3)
  writeQuantLayer(s, priceQ.q1)
  writeQuantLayer(s, priceQ.q2)
  writeQuantLayer(s, priceQ.q3)
  s.flush()

  var h1: array[IH1, float32]
  var emb: array[EmbDim, float32]
  var outKb = newJArray()
  for entry in kbEntries:
    let xs = hashTextSparse(entry.title & " " & entry.text)
    forwardQuantSparse(intQ.q1, xs, h1, true)
    forwardQuant(intQ.q2, h1, emb, true)
    var sq = 0.0'f32
    for i in 0 ..< EmbDim: sq += emb[i] * emb[i]
    let nrm = sqrt(sq)
    let inv = if nrm > 1e-6'f32: 1.0'f32 / nrm else: 0.0'f32
    var embArr = newJArray()
    for i in 0 ..< EmbDim:
      let v = if nrm > 1e-6'f32: emb[i] * inv else: emb[i]
      embArr.add(newJInt(clamp(int(round(v * 127.0'f32)), -127, 127)))
    outKb.add(%*{
      "source": entry.source,
      "title": entry.title,
      "text": entry.text,
      "intent": entry.intent,
      "emb": embArr
    })
  writeFile(kbPath, $outKb)
  (nnuePath, kbPath)

# ==============================================================================
# CLI
# ==============================================================================
proc parseArgs(): TrainerConfig =
  result.outDir = getCurrentDir() / "nim" / "data"
  result.repoRoot = getCurrentDir()
  result.samples = 14000
  result.seed = 20261221
  result.itemEpochs = 45
  result.priceEpochs = 65
  result.intentEpochs = 36

  var pending = ""
  var p = initOptParser(commandLineParams())
  while true:
    p.next()
    case p.kind
    of cmdEnd: break
    of cmdLongOption, cmdShortOption:
      let k = p.key.toLowerAscii()
      case k
      of "help", "h": result.showHelp = true
      of "out":
        if p.val.len > 0: result.outDir = p.val else: pending = "out"
      of "repo-root":
        if p.val.len > 0: result.repoRoot = p.val else: pending = "repo-root"
      of "samples":
        if p.val.len > 0: result.samples = parseInt(p.val) else: pending = "samples"
      of "seed":
        if p.val.len > 0: result.seed = parseBiggestInt(p.val).int64 else: pending = "seed"
      of "item-epochs":
        if p.val.len > 0: result.itemEpochs = parseInt(p.val) else: pending = "item-epochs"
      of "price-epochs":
        if p.val.len > 0: result.priceEpochs = parseInt(p.val) else: pending = "price-epochs"
      of "intent-epochs":
        if p.val.len > 0: result.intentEpochs = parseInt(p.val) else: pending = "intent-epochs"
      else: discard
    of cmdArgument:
      case pending
      of "out": result.outDir = p.key
      of "repo-root": result.repoRoot = p.key
      of "samples": result.samples = parseInt(p.key)
      of "seed": result.seed = parseBiggestInt(p.key).int64
      of "item-epochs": result.itemEpochs = parseInt(p.key)
      of "price-epochs": result.priceEpochs = parseInt(p.key)
      of "intent-epochs": result.intentEpochs = parseInt(p.key)
      else: discard
      pending = ""

proc printHelp() =
  echo """train_poe2_nnue (Nim 2.4+ puro, --mm:orc, zero deps, 0% GPU)

Uso:
  train_poe2_nnue.exe [--repo-root DIR] [--out DIR] [--samples N] [--seed S]
                      [--item-epochs E] [--price-epochs E] [--intent-epochs E]

Gera poe2_nnue.poe2nn (P2NN v2, 281.096 bytes), poe2_kb.json e nnue_stats.json.
Padroes: --samples 14000 --seed 20261221 --item-epochs 45 --price-epochs 65 --intent-epochs 28"""

proc itemThreadWorker(arg: ItemThreadArg) {.thread.} =
  let t0 = epochTime()
  let (q1, q2, q3, acc, mae) = trainItemNnue(arg.dsPtr[], arg.epochs, arg.seed)
  arg.resPtr[] = HeadResult(q1: q1, q2: q2, q3: q3, acc: acc, mae: mae, elapsedS: epochTime() - t0)

proc priceThreadWorker(arg: ItemThreadArg) {.thread.} =
  let t0 = epochTime()
  let (q1, q2, q3, acc, mae) = trainPriceNnue(arg.dsPtr[], arg.epochs, arg.seed)
  arg.resPtr[] = HeadResult(q1: q1, q2: q2, q3: q3, acc: acc, mae: mae, elapsedS: epochTime() - t0)

proc intentThreadWorker(arg: IntentThreadArg) {.thread.} =
  let t0 = epochTime()
  let (q1, q2, q3, acc) = trainIntentNnue(arg.textsPtr[], arg.labelsPtr[], arg.epochs, arg.seed)
  arg.resPtr[] = HeadResult(q1: q1, q2: q2, q3: q3, acc: acc, mae: 0.0, elapsedS: epochTime() - t0)

proc main() =
  let cfg = parseArgs()
  if cfg.showHelp:
    printHelp()
    quit(0)
  if cfg.samples < 100:
    stderr.writeLine("Erro: --samples deve ser >= 100")
    quit(1)

  let t0 = epochTime()
  var ds = generateItemDataset(cfg.samples, cfg.seed)
  augmentDatasetFromRealCatalog(ds, cfg.repoRoot, cfg.seed)
  var (texts, yInt, kbEntries) = buildIntentAndKb(cfg.repoRoot, cfg.seed)

  var itemRes, intentRes, priceRes: HeadResult
  var tItemTh: Thread[ItemThreadArg]
  var tIntTh: Thread[IntentThreadArg]
  var tPriceTh: Thread[ItemThreadArg]

  createThread(tItemTh, itemThreadWorker, ItemThreadArg(dsPtr: addr ds, epochs: cfg.itemEpochs, seed: cfg.seed, resPtr: addr itemRes))
  createThread(tIntTh, intentThreadWorker, IntentThreadArg(textsPtr: addr texts, labelsPtr: addr yInt, epochs: cfg.intentEpochs, seed: cfg.seed, resPtr: addr intentRes))
  createThread(tPriceTh, priceThreadWorker, ItemThreadArg(dsPtr: addr ds, epochs: cfg.priceEpochs, seed: cfg.seed, resPtr: addr priceRes))
  joinThread(tItemTh)
  joinThread(tIntTh)
  joinThread(tPriceTh)

  let tItem = itemRes.elapsedS
  let tInt = intentRes.elapsedS
  let tPrice = priceRes.elapsedS
  let itemAcc = itemRes.acc
  let itemMae = itemRes.mae
  let intAcc = intentRes.acc
  let priceAcc = priceRes.acc
  let priceMae = priceRes.mae

  let (nnuePath, kbPath) = exportP2nn(
    cfg.outDir,
    (itemRes.q1, itemRes.q2, itemRes.q3),
    (intentRes.q1, intentRes.q2, intentRes.q3),
    (priceRes.q1, priceRes.q2, priceRes.q3),
    kbEntries
  )
  let dt = epochTime() - t0
  let nnueBytes = getFileSize(nnuePath)
  let kbBytes = getFileSize(kbPath)

  var intentDist = newJObject()
  var counts: array[NIntents, int]
  for lbl in yInt:
    if lbl >= 0 and lbl < NIntents: inc counts[lbl]
  for i in 0 ..< NIntents:
    intentDist[IntentNames[i]] = newJInt(counts[i])

  let stats = %*{
    "p2nn_version": 2,
    "engine": "nim-pure-cpu",
    "device_used": "cpu",
    "elapsed_s": round(dt, 3),
    "item_elapsed_s": round(tItem, 3),
    "intent_elapsed_s": round(tInt, 3),
    "price_elapsed_s": round(tPrice, 3),
    "item_samples": cfg.samples,
    "item_val_acc_pct": round(itemAcc, 2),
    "item_val_mae": round(itemMae, 2),
    "price_val_acc_pct": round(priceAcc, 2),
    "price_val_mae_log": round(priceMae, 3),
    "intent_samples": texts.len,
    "intent_val_acc_pct": round(intAcc, 2),
    "intent_distribution": intentDist,
    "nnue_bytes": nnueBytes,
    "kb_entries": kbEntries.len,
    "kb_bytes": kbBytes
  }
  writeFile(cfg.outDir / "nnue_stats.json", pretty(stats))

  echo fmt"ENGINE=nim-pure-cpu DEVICE_USED=cpu elapsed_s={dt:.3f} (item={tItem:.3f}s intent={tInt:.3f}s price={tPrice:.3f}s)"
  echo fmt"TRAIN_ITEM_VAL_ACC={itemAcc:.2f}% TRAIN_ITEM_VAL_MAE={itemMae:.2f}"
  echo fmt"TRAIN_PRICE_VAL_ACC={priceAcc:.2f}% TRAIN_PRICE_MAE_LOG={priceMae:.3f}"
  echo fmt"TRAIN_INTENT_VAL_ACC={intAcc:.2f}% intent_samples={texts.len}"
  echo fmt"NNUE_BYTES={nnueBytes} KB_ENTRIES={kbEntries.len} KB_BYTES={kbBytes}"
  echo "OUT_NNUE=" & nnuePath
  echo "OUT_KB=" & kbPath

  let ok = itemAcc >= 88.0 and priceAcc >= 85.0 and intAcc >= 85.0 and nnueBytes == ExpectedNnueBytes
  if not ok:
    stderr.writeLine("FALHA: metricas ou tamanho abaixo do alvo exigido.")
    quit(1)

when isMainModule:
  main()
