## Stockfish do PoE 2 — Módulo Nativo Embutido (Nim 2.4+, --mm:orc, 0% GPU, 0 MB VRAM)
## Inclui NNUE int8 (P2NN v2: ItemScorer + Intent/KB + PriceEstimator), orçamento do banco,
## Radar Seguro de Compras (poe.ninja, 0 chamadas GGG), query de Trade sob orçamento
## (cooldown rígido 300 s), e gerador de regras de Loot Filter por valor.

import std/[os, json, strutils, algorithm, tables, streams, times, math]

const
  AdvFeatDim* = 32
  AdvH1 = 64
  AdvH2 = 32
  AdvOutDim = 5
  AdvHashDim = 2048
  AdvIH1 = 128
  AdvEmbDim = 64
  AdvNIntents = 8
  AdvPH1 = 64
  AdvPH2 = 32
  AdvPriceOutDim = 6
  TradeRadarCooldownMs* = 300_000'i64 ## 5 min rígido no backend (anti-flag GGG)
  MinAutoTradeIntervalMin* = 10

  SlotNames = ["boots", "gloves", "helmet", "body", "belt", "ring", "amulet", "weapon", "offhand"]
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
  PriceTierLabels = [
    "Vendor (<1 Ex)",
    "Barato (1-5 Ex)",
    "Bom (5-25 Ex)",
    "Valioso (25-100 Ex)",
    "Jackpot (1+ Div)"
  ]

type
  QuantLayer = object
    rows, cols: int
    scale: float32
    weights: seq[int8]
    bias: seq[float32]

  AdvisorNnue* = object
    loaded*: bool
    modelPath*: string
    version*: uint32
    bytes*: int64
    itemL1, itemL2, itemL3: QuantLayer
    intL1, intL2, intL3: QuantLayer
    priceL1, priceL2, priceL3: QuantLayer

  AdvisorKbEntry* = object
    source*: string
    title*: string
    text*: string
    intent*: int
    emb*: array[AdvEmbDim, float32]

  AdvisorAugment* = object
    name*: string
    kind*: string
    summary*: string

  AiBudgetConfig* = object
    exalted*: float
    chaos*: float
    divine*: float
    autoTradeRadar*: bool
    tradeIntervalMin*: int
    lastTradeScanMs*: int64

  AdvisorParsedItem* = object
    valid*: bool
    name*: string
    baseType*: string
    rarity*: string
    slot*: string
    itemLevel*: int
    life*: int
    energyShield*: int
    armour*: int
    evasion*: int
    fireRes*: int
    coldRes*: int
    lightRes*: int
    chaosRes*: int
    allEleRes*: int
    totalEleRes*: int
    spirit*: int
    moveSpeed*: int
    minionLvl*: int
    spellLvl*: int
    attackDps*: float
    minionDmg*: int
    charmSlots*: int
    attrs*: int
    sockets*: int

  AdvisorBuildItem* = object
    slot*: string
    name*: string
    base*: string
    rarity*: string
    mods*: seq[string]

  AdvisorBuildState* = object
    found*: bool
    buildName*: string
    className*: string
    stageId*: string
    stageTitle*: string
    stageLevel*: int
    items*: seq[AdvisorBuildItem]

  AdvisorEngine* = object
    initialized*: bool
    repoRoot*: string
    nnue*: AdvisorNnue
    kb*: seq[AdvisorKbEntry]
    augments*: seq[AdvisorAugment]
    dfTable*: Table[string, int]

var
  gAdvisor*: AdvisorEngine
  gLastTradeRadarScanMs*: int64 = 0

proc nowMsAdv(): int64 =
  int64(epochTime() * 1000.0)

proc advisorAppDataDir(): string =
  let a = getEnv("APPDATA")
  if a.len > 0: a / "guia-do-exilado" else: getHomeDir() / "AppData" / "Roaming" / "guia-do-exilado"

proc normalizePt*(s: string): string =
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

proc fnv1a32(s: string): uint32 =
  result = 2166136261'u32
  for ch in s:
    result = (result xor uint32(uint8(ch))) * 16777619'u32

proc hashTextVec(text: string): array[AdvHashDim, float32] =
  let norm = normalizePt(text)
  if norm.len == 0: return
  let words = norm.split(' ')
  for w in words:
    if w.len < 2: continue
    result[int(fnv1a32(w) mod uint32(AdvHashDim))] += 1.0'f32
    if w.len >= 3:
      for i in 0 .. (w.len - 3):
        result[int(fnv1a32("c:" & w[i .. i + 2]) mod uint32(AdvHashDim))] += 0.35'f32
  for i in 0 ..< max(0, words.len - 1):
    result[int(fnv1a32(words[i] & "_" & words[i + 1]) mod uint32(AdvHashDim))] += 0.7'f32
  var sq = 0.0'f32
  for i in 0 ..< AdvHashDim: sq += result[i] * result[i]
  let nrm = sqrt(sq)
  if nrm > 1e-6'f32:
    let inv = 1.0'f32 / nrm
    for i in 0 ..< AdvHashDim: result[i] *= inv

proc encComp(s: string): string =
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

proc truncStr(s: string, maxLen: int): string =
  if s.len <= maxLen: return s
  if maxLen <= 3: return s[0 ..< max(0, maxLen)]
  s[0 ..< maxLen - 3].strip() & "..."

proc readJsonSafeAdv(path: string): JsonNode =
  if path.len == 0 or not fileExists(path): return nil
  try: parseJson(readFile(path))
  except CatchableError: nil

# ==============================================================================
# Leitor binário P2NN v1/v2 (hot-swap pós-Colab sem recompilar o .exe)
# ==============================================================================
proc readQuantLayer(s: Stream, rows, cols: int): QuantLayer =
  result.rows = rows
  result.cols = cols
  result.scale = s.readFloat32()
  let n = rows * cols
  result.weights = newSeq[int8](n)
  if n > 0:
    let br = s.readData(addr result.weights[0], n)
    if br != n:
      raise newException(IOError, "Leitura parcial de pesos P2NN")
  result.bias = newSeq[float32](rows)
  if rows > 0:
    let bb = rows * 4
    let br = s.readData(addr result.bias[0], bb)
    if br != bb:
      raise newException(IOError, "Leitura parcial de bias P2NN")

proc loadAdvisorNnue*(path: string): AdvisorNnue =
  if path.len == 0 or not fileExists(path): return
  var s = openFileStream(path, fmRead)
  if s == nil: return
  defer: s.close()
  let magic = s.readStr(4)
  if magic != "P2NN":
    raise newException(IOError, "Magic P2NN invalido: " & magic)
  let ver = s.readUint32()
  discard s.readUint32() # flags
  let fDim = int(s.readUint32())
  let h1 = int(s.readUint32())
  let h2 = int(s.readUint32())
  let oDim = int(s.readUint32())
  let hd = int(s.readUint32())
  let ih1 = int(s.readUint32())
  let ed = int(s.readUint32())
  let ni = int(s.readUint32())
  if ver notin [1'u32, 2'u32] or fDim != AdvFeatDim or h1 != AdvH1 or h2 != AdvH2 or oDim != AdvOutDim or
     hd != AdvHashDim or ih1 != AdvIH1 or ed != AdvEmbDim or ni != AdvNIntents:
    raise newException(IOError, "Cabecalho P2NN incompativel")
  if ver == 2'u32:
    let ph1 = int(s.readUint32())
    let ph2 = int(s.readUint32())
    let po = int(s.readUint32())
    if ph1 != AdvPH1 or ph2 != AdvPH2 or po != AdvPriceOutDim:
      raise newException(IOError, "Dimensoes PriceEstimator P2NN v2 invalidas")
  result.itemL1 = readQuantLayer(s, AdvH1, AdvFeatDim)
  result.itemL2 = readQuantLayer(s, AdvH2, AdvH1)
  result.itemL3 = readQuantLayer(s, AdvOutDim, AdvH2)
  result.intL1 = readQuantLayer(s, AdvIH1, AdvHashDim)
  result.intL2 = readQuantLayer(s, AdvEmbDim, AdvIH1)
  result.intL3 = readQuantLayer(s, AdvNIntents, AdvEmbDim)
  if ver == 2'u32:
    result.priceL1 = readQuantLayer(s, AdvPH1, AdvFeatDim)
    result.priceL2 = readQuantLayer(s, AdvPH2, AdvPH1)
    result.priceL3 = readQuantLayer(s, AdvPriceOutDim, AdvPH2)
  result.version = ver
  result.bytes = getFileSize(path)
  result.modelPath = path
  result.loaded = true

proc forwardLayer(L: QuantLayer, x: openArray[float32], dst: var openArray[float32], useRelu: bool) =
  let sc = L.scale
  for r in 0 ..< L.rows:
    let base = r * L.cols
    var acc = 0.0'f32
    for c in 0 ..< L.cols:
      let xv = x[c]
      if xv != 0.0'f32:
        acc += float32(L.weights[base + c]) * xv
    let v = acc * sc + L.bias[r]
    dst[r] = if useRelu and v < 0.0'f32: 0.0'f32 else: v

proc evalItemScore*(nnue: AdvisorNnue, feat: array[AdvFeatDim, float32]): tuple[score: float, verdict: string, cls: int] =
  const Labels = ["DESCARTE", "LATERAL", "BOM_UPGRADE", "UPGRADE_URGENTE"]
  if not nnue.loaded: return (50.0, "LATERAL", 1)
  var a1: array[AdvH1, float32]
  var a2: array[AdvH2, float32]
  var outv: array[AdvOutDim, float32]
  forwardLayer(nnue.itemL1, feat, a1, true)
  forwardLayer(nnue.itemL2, a1, a2, true)
  forwardLayer(nnue.itemL3, a2, outv, false)
  let sc = clamp(float(outv[0]), 0.0, 1.0) * 100.0
  var best = 0
  var bestV = outv[1]
  for i in 1 .. 3:
    if outv[1 + i] > bestV:
      bestV = outv[1 + i]
      best = i
  (sc, Labels[best], best)

proc evalItemPrice*(nnue: AdvisorNnue, feat: array[AdvFeatDim, float32]): tuple[estExalted: float, tier: int, label: string] =
  if not nnue.loaded or nnue.version < 2'u32:
    return (1.0, 1, PriceTierLabels[1])
  var a1: array[AdvPH1, float32]
  var a2: array[AdvPH2, float32]
  var outv: array[AdvPriceOutDim, float32]
  forwardLayer(nnue.priceL1, feat, a1, true)
  forwardLayer(nnue.priceL2, a1, a2, true)
  forwardLayer(nnue.priceL3, a2, outv, false)
  let logEx = clamp(float(outv[0]) * 6.0, 0.0, 6.2)
  let exVal = max(0.2, exp(logEx) - 1.0)
  var best = 0
  var bestV = outv[1]
  for i in 1 .. 4:
    if outv[1 + i] > bestV:
      bestV = outv[1 + i]
      best = i
  (round(exVal, 1), best, PriceTierLabels[best])

proc evalIntentAndEmb*(nnue: AdvisorNnue, text: string): tuple[intent: int, emb: array[AdvEmbDim, float32], conf: float] =
  let x = hashTextVec(text)
  if not nnue.loaded: return (7, result.emb, 0.0)
  var a1: array[AdvIH1, float32]
  var a2: array[AdvEmbDim, float32]
  var logits: array[AdvNIntents, float32]
  forwardLayer(nnue.intL1, x, a1, true)
  forwardLayer(nnue.intL2, a1, a2, true)
  forwardLayer(nnue.intL3, a2, logits, false)
  var sq = 0.0'f32
  for i in 0 ..< AdvEmbDim: sq += a2[i] * a2[i]
  let nrm = sqrt(sq)
  if nrm > 1e-6'f32:
    let inv = 1.0'f32 / nrm
    for i in 0 ..< AdvEmbDim: result.emb[i] = a2[i] * inv
  var maxL = logits[0]
  var best = 0
  for i in 1 ..< AdvNIntents:
    if logits[i] > maxL:
      maxL = logits[i]; best = i
  var sumE = 0.0'f32
  for i in 0 ..< AdvNIntents: sumE += exp(logits[i] - maxL)
  result.intent = best
  result.conf = if sumE > 0.0'f32: float(1.0'f32 / sumE) else: 0.0

proc resolveNnuePaths(repoRoot: string): tuple[nnuePath, kbPath: string] =
  let appDir = advisorAppDataDir()
  let exeDir = getAppDir()
  let cands = [
    appDir,
    exeDir / "data",
    repoRoot / "nim" / "data",
    repoRoot / "trabalho" / "poe2_stockfish",
    getCurrentDir() / "nim" / "data",
    getCurrentDir() / "trabalho" / "poe2_stockfish"
  ]
  for d in cands:
    let p = d / "poe2_nnue.poe2nn"
    if fileExists(p):
      let kp = d / "poe2_kb.json"
      return (p, if fileExists(kp): kp else: "")
  ("", "")

proc loadAugmentsAdv(repoRoot: string): seq[AdvisorAugment] =
  let fp = repoRoot / "renderer" / "public" / "data" / "augments.json"
  let j = readJsonSafeAdv(fp)
  if j == nil or j.kind != JArray: return
  for entry in j:
    if entry.kind != JObject: continue
    let nm = entry.getOrDefault("name").getStr("")
    let kind = entry.getOrDefault("kind").getStr("")
    if nm.len == 0: continue
    var parts: seq[string] = @[]
    let effs = entry.getOrDefault("effects")
    if effs != nil and effs.kind == JArray:
      for ef in effs:
        if ef.kind != JObject: continue
        let tx = ef.getOrDefault("text").getStr("").replace("\n", " ").strip()
        var cats: seq[string] = @[]
        let cn = ef.getOrDefault("cats")
        if cn != nil and cn.kind == JArray:
          for c in cn:
            if c.kind == JString and cats.len < 4: cats.add(c.getStr(""))
        if tx.len > 0: parts.add("[" & cats.join("/") & "] " & tx)
    if parts.len > 0:
      result.add(AdvisorAugment(name: nm, kind: kind, summary: parts.join("; ")))

proc ensureAdvisorInit*(eng: var AdvisorEngine, repoRoot: string = "") =
  if eng.initialized: return
  eng.repoRoot = if repoRoot.len > 0: repoRoot else: getCurrentDir()
  let (np, kp) = resolveNnuePaths(eng.repoRoot)
  if np.len > 0:
    try: eng.nnue = loadAdvisorNnue(np)
    except CatchableError: eng.nnue.loaded = false
  if kp.len > 0:
    let j = readJsonSafeAdv(kp)
    if j != nil and j.kind == JArray:
      for e in j:
        if e.kind != JObject: continue
        var ke = AdvisorKbEntry(
          source: e.getOrDefault("source").getStr(""),
          title: e.getOrDefault("title").getStr(""),
          text: e.getOrDefault("text").getStr(""),
          intent: e.getOrDefault("intent").getInt(7)
        )
        let em = e.getOrDefault("emb")
        if em != nil and em.kind == JArray and em.len == AdvEmbDim:
          for i in 0 ..< AdvEmbDim:
            ke.emb[i] = float32(em[i].getInt(0)) / 127.0'f32
        eng.kb.add(ke)
  eng.augments = loadAugmentsAdv(eng.repoRoot)
  eng.dfTable = initTable[string, int]()
  for ke in eng.kb:
    var seen = initTable[string, bool]()
    for w in normalizePt(ke.title & " " & ke.text).split(' '):
      if w.len >= 3 and not seen.hasKey(w):
        seen[w] = true
        eng.dfTable[w] = eng.dfTable.getOrDefault(w, 0) + 1
  eng.initialized = true

# ==============================================================================
# Banco do jogador (Orçamento persistente) + Build ativa
# ==============================================================================
proc budgetFilePath(): string =
  advisorAppDataDir() / "poe2-ai-budget.json"

proc loadAiBudget*(): AiBudgetConfig =
  result = AiBudgetConfig(exalted: 0.0, chaos: 0.0, divine: 0.0, autoTradeRadar: false, tradeIntervalMin: 15, lastTradeScanMs: gLastTradeRadarScanMs)
  let j = readJsonSafeAdv(budgetFilePath())
  if j != nil and j.kind == JObject:
    result.exalted = max(0.0, j.getOrDefault("exalted").getFloat(0.0))
    result.chaos = max(0.0, j.getOrDefault("chaos").getFloat(0.0))
    result.divine = max(0.0, j.getOrDefault("divine").getFloat(0.0))
    result.autoTradeRadar = j.getOrDefault("autoTradeRadar").getBool(false)
    result.tradeIntervalMin = max(MinAutoTradeIntervalMin, j.getOrDefault("tradeIntervalMin").getInt(15))
    result.lastTradeScanMs = max(result.lastTradeScanMs, j.getOrDefault("lastTradeScanMs").getBiggestInt(0).int64)

proc saveAiBudget*(b: AiBudgetConfig): bool =
  let fp = budgetFilePath()
  try:
    createDir(parentDir(fp))
    let clean = %*{
      "exalted": max(0.0, b.exalted),
      "chaos": max(0.0, b.chaos),
      "divine": max(0.0, b.divine),
      "autoTradeRadar": b.autoTradeRadar,
      "tradeIntervalMin": max(MinAutoTradeIntervalMin, b.tradeIntervalMin),
      "lastTradeScanMs": b.lastTradeScanMs
    }
    writeFile(fp, $clean)
    true
  except CatchableError:
    false

proc budgetTotalExalted*(b: AiBudgetConfig, divineInEx, chaosInEx: float): float =
  let dr = if divineInEx > 0.0: divineInEx else: 100.0
  let cr = if chaosInEx > 0.0: chaosInEx else: 2.5
  round(b.exalted + b.chaos * cr + b.divine * dr, 2)

proc checkTradeRadarCooldown*(lastScanMs, nowMs: int64, cooldownMs = TradeRadarCooldownMs): tuple[allowed: bool, retryAfterSec: int] =
  if lastScanMs <= 0 or nowMs - lastScanMs >= cooldownMs:
    return (true, 0)
  let rem = cooldownMs - (nowMs - lastScanMs)
  (false, max(1, int((rem + 999) div 1000)))

var
  gCachedFollowPath = ""
  gCachedFollowMtime = -1'i64
  gCachedFollowLv = -1
  gCachedFollowBuild: AdvisorBuildState

proc readActiveFollowBuild*(charLevel: int): AdvisorBuildState =
  let baseDir = advisorAppDataDir()
  let followDir = baseDir / "follow"
  if not dirExists(followDir): return
  var activeId = ""
  let cfg = readJsonSafeAdv(baseDir / "config.json")
  if cfg != nil and cfg.kind == JObject and cfg.hasKey("follow"):
    activeId = cfg["follow"].getOrDefault("activeId").getStr("")
  var target = ""
  if activeId.len > 0 and fileExists(followDir / (activeId & ".json")):
    target = followDir / (activeId & ".json")
  else:
    var bestMt = 0'i64
    for kind, path in walkDir(followDir):
      if kind == pcFile and path.endsWith(".json"):
        let mt = getLastModificationTime(path).toUnix()
        if mt >= bestMt: bestMt = mt; target = path
  if target.len == 0: return
  let refLv = if charLevel > 0: charLevel else: 1
  let mtNow = try: getLastModificationTime(target).toUnix() except CatchableError: -1'i64
  if target == gCachedFollowPath and mtNow == gCachedFollowMtime and refLv == gCachedFollowLv:
    return gCachedFollowBuild
  let j = readJsonSafeAdv(target)
  if j == nil or j.kind != JObject: return
  result.buildName = j.getOrDefault("name").getStr("")
  result.className = j.getOrDefault("className").getStr("")
  let stages = j.getOrDefault("stages")
  if stages != nil and stages.kind == JArray and stages.len > 0:
    var bestStage = stages[0]
    var bestLv = -1
    for st in stages:
      if st.kind != JObject: continue
      if st.getOrDefault("skipped").getBool(false): continue
      let lv = st.getOrDefault("level").getInt(1)
      if lv <= refLv and lv >= bestLv:
        bestLv = lv; bestStage = st
    result.stageId = bestStage.getOrDefault("id").getStr("")
    result.stageTitle = bestStage.getOrDefault("title").getStr("")
    result.stageLevel = bestStage.getOrDefault("level").getInt(0)
    let items = bestStage.getOrDefault("items")
    if items != nil and items.kind == JArray:
      for it in items:
        if it.kind != JObject: continue
        var mods: seq[string] = @[]
        let mn = it.getOrDefault("mods")
        if mn != nil and mn.kind == JArray:
          for m in mn:
            if m.kind == JString: mods.add(m.getStr(""))
        result.items.add(AdvisorBuildItem(
          slot: it.getOrDefault("slot").getStr(""),
          name: it.getOrDefault("name").getStr(""),
          base: it.getOrDefault("base").getStr(""),
          rarity: it.getOrDefault("rarity").getStr("rare"),
          mods: mods
        ))
  result.found = result.buildName.len > 0
  gCachedFollowPath = target
  gCachedFollowMtime = mtNow
  gCachedFollowLv = refLv
  gCachedFollowBuild = result

proc isMinionBuildAdv*(b: AdvisorBuildState): bool =
  let s = normalizePt(b.buildName & " " & b.stageTitle)
  "minion" in s or "spirit walker" in s or "lacaio" in s or "summon" in s

# ==============================================================================
# Parser de item PoE 2 + vetor de 32 features
# ==============================================================================
proc parseIntFirstAdv(s: string): int =
  var i = 0
  while i < s.len and s[i] notin {'0'..'9'}: inc i
  let neg = (i > 0 and s[i - 1] == '-')
  let st = i
  var v = 0
  while i < s.len and s[i] in {'0'..'9'}:
    v = v * 10 + (ord(s[i]) - ord('0'))
    inc i
  if i == st: return 0
  if neg: -v else: v

proc parseRangeAvgAdv(s: string): float =
  let clean = s.replace("–", "-").replace("(augmented)", "").replace("(aumentado)", "").strip()
  var nums: seq[float] = @[]
  var i = 0
  while i < clean.len:
    if clean[i] in {'0'..'9'}:
      let st = i
      while i < clean.len and (clean[i] in {'0'..'9'} or clean[i] == '.'): inc i
      try: nums.add(parseFloat(clean[st ..< i]))
      except CatchableError: discard
    else: inc i
  if nums.len >= 2: (nums[0] + nums[1]) * 0.5
  elif nums.len == 1: nums[0]
  else: 0.0

proc inferSlotAdv(itemClass, baseType: string): string =
  let s = normalizePt(itemClass & " " & baseType)
  if "boot" in s or "bota" in s or "sabaton" in s or "greave" in s or "sandal" in s: "boots"
  elif "glove" in s or "luva" in s or "mitt" in s or "gauntlet" in s or "wrap" in s: "gloves"
  elif "helmet" in s or "capacete" in s or "elmo" in s or "crown" in s or "tiara" in s or "helm" in s: "helmet"
  elif "body" in s or "armadura corporal" in s or "peitoral" in s or "vestment" in s or "mantle" in s or "robe" in s or "plate" in s or "jacket" in s: "body"
  elif "belt" in s or "cinto" in s: "belt"
  elif "ring" in s or "anel" in s: "ring"
  elif "amulet" in s or "amuleto" in s: "amulet"
  elif "shield" in s or "escudo" in s or "focus" in s or "foco" in s or "buckler" in s or "quiver" in s or "aljava" in s: "offhand"
  elif "sceptre" in s or "cetro" in s or "wand" in s or "varinha" in s or "staff" in s or "cajado" in s or "crossbow" in s or "bow" in s or "sword" in s or "mace" in s or "axe" in s or "spear" in s or "arma" in s: "weapon"
  else: "ring"

proc parseAdvisorItem*(raw: string): AdvisorParsedItem =
  if raw.strip().len < 10: return
  result.valid = true
  result.rarity = "rare"
  var headerLines: seq[string] = @[]
  var inHeader = true
  var itemClass = ""
  for lnRaw in raw.replace("\r\n", "\n").split('\n'):
    let ln = lnRaw.strip()
    if ln.len == 0: continue
    if ln == "--------": inHeader = false; continue
    let low = normalizePt(ln)
    if inHeader:
      if low.startsWith("item class ") or low.startsWith("classe do item "):
        itemClass = ln.split(':', 1)[^1].strip()
      elif low.startsWith("rarity ") or low.startsWith("raridade "):
        let rv = normalizePt(ln.split(':', 1)[^1])
        if "uniq" in rv or "unic" in rv: result.rarity = "unique"
        elif "rar" in rv: result.rarity = "rare"
        elif "mag" in rv: result.rarity = "magic"
        elif "curr" in rv or "moed" in rv: result.rarity = "currency"
        else: result.rarity = "normal"
      else:
        headerLines.add(ln)
      continue
    if low.startsWith("item level"): result.itemLevel = parseIntFirstAdv(ln)
    elif low.startsWith("armour ") or low.startsWith("armadura "): result.armour = max(result.armour, parseIntFirstAdv(ln))
    elif low.startsWith("evasion rating") or low.startsWith("esquiva "): result.evasion = max(result.evasion, parseIntFirstAdv(ln))
    elif low.startsWith("energy shield ") or low.startsWith("escudo de energia "): result.energyShield = max(result.energyShield, parseIntFirstAdv(ln))
    elif low.startsWith("sockets ") or low.startsWith("engastes "):
      result.sockets = ln.count('S') + ln.count('s')
      if result.sockets == 0: result.sockets = parseIntFirstAdv(ln)
    elif ("physical damage" in low or "elemental damage" in low) and ":" in ln:
      result.attackDps += parseRangeAvgAdv(ln.split(':', 1)[1])
    elif "to maximum life" in low or "de vida maxima" in low: result.life += parseIntFirstAdv(ln)
    elif "to maximum energy shield" in low or "de escudo de energia maximo" in low: result.energyShield += parseIntFirstAdv(ln)
    elif "to fire resistance" in low or "resistencia a fogo" in low: result.fireRes += parseIntFirstAdv(ln)
    elif "to cold resistance" in low or "resistencia a gelo" in low or "resistencia ao frio" in low: result.coldRes += parseIntFirstAdv(ln)
    elif "to lightning resistance" in low or "resistencia a raio" in low: result.lightRes += parseIntFirstAdv(ln)
    elif "to chaos resistance" in low or "resistencia a caos" in low: result.chaosRes += parseIntFirstAdv(ln)
    elif "to all elemental resistances" in low or "a todas as resistencias elementais" in low: result.allEleRes += parseIntFirstAdv(ln)
    elif "to spirit" in low or "de espirito" in low: result.spirit += parseIntFirstAdv(ln)
    elif "movement speed" in low or "velocidade de movimento" in low: result.moveSpeed += parseIntFirstAdv(ln)
    elif "level of all minion skills" in low or "nivel de todas as habilidades de lacaio" in low or "minion skills" in low: result.minionLvl += parseIntFirstAdv(ln)
    elif "level of all spell skills" in low or "nivel de todas as habilidades de feitico" in low: result.spellLvl += parseIntFirstAdv(ln)
    elif ("minions deal" in low and "damage" in low) or ("allies in your presence deal" in low and "increased damage" in low): result.minionDmg += parseIntFirstAdv(ln)
    elif "charm slot" in low or "espacos de patua" in low: result.charmSlots += parseIntFirstAdv(ln)
    elif "to strength" in low or "to dexterity" in low or "to intelligence" in low or "to all attributes" in low:
      let v = parseIntFirstAdv(ln)
      result.attrs += (if "all attributes" in low: v * 3 else: v)
  if headerLines.len >= 2:
    result.name = headerLines[0]; result.baseType = headerLines[1]
  elif headerLines.len == 1:
    result.name = headerLines[0]; result.baseType = headerLines[0]
  result.slot = inferSlotAdv(itemClass, result.baseType)
  result.totalEleRes = result.fireRes + result.coldRes + result.lightRes + result.allEleRes * 3

proc advisorItemToFeat(item: AdvisorParsedItem, isMinion: bool, charLevel: int): array[AdvFeatDim, float32] =
  let rarCode = case item.rarity
    of "normal": 0.0'f32
    of "magic": 0.33'f32
    of "rare": 0.66'f32
    of "unique": 1.0'f32
    else: 0.66'f32
  result[0] = clamp(float32(item.itemLevel) / 100.0'f32, 0.0'f32, 1.0'f32)
  result[1] = clamp(float32(item.life) / 150.0'f32, 0.0'f32, 1.0'f32)
  result[2] = clamp(float32(item.energyShield) / 400.0'f32, 0.0'f32, 1.0'f32)
  result[3] = clamp(float32(item.armour) / 1000.0'f32, 0.0'f32, 1.0'f32)
  result[4] = clamp(float32(item.evasion) / 1000.0'f32, 0.0'f32, 1.0'f32)
  result[5] = clamp(float32(item.fireRes) / 50.0'f32, 0.0'f32, 1.0'f32)
  result[6] = clamp(float32(item.coldRes) / 50.0'f32, 0.0'f32, 1.0'f32)
  result[7] = clamp(float32(item.lightRes) / 50.0'f32, 0.0'f32, 1.0'f32)
  result[8] = clamp(float32(item.chaosRes) / 40.0'f32, 0.0'f32, 1.0'f32)
  result[9] = clamp(float32(item.allEleRes) / 25.0'f32, 0.0'f32, 1.0'f32)
  result[10] = clamp(float32(item.totalEleRes) / 150.0'f32, 0.0'f32, 1.0'f32)
  result[11] = clamp(float32(item.spirit) / 100.0'f32, 0.0'f32, 1.0'f32)
  result[12] = clamp(float32(item.moveSpeed) / 35.0'f32, 0.0'f32, 1.0'f32)
  result[13] = clamp(float32(item.minionLvl) / 5.0'f32, 0.0'f32, 1.0'f32)
  result[14] = clamp(float32(item.spellLvl) / 5.0'f32, 0.0'f32, 1.0'f32)
  result[15] = clamp(float32(item.attackDps) / 500.0'f32, 0.0'f32, 1.0'f32)
  result[16] = clamp(float32(item.minionDmg) / 100.0'f32, 0.0'f32, 1.0'f32)
  result[17] = clamp(float32(item.charmSlots) / 3.0'f32, 0.0'f32, 1.0'f32)
  result[18] = clamp(float32(item.attrs) / 100.0'f32, 0.0'f32, 1.0'f32)
  result[19] = clamp(float32(item.sockets) / 3.0'f32, 0.0'f32, 1.0'f32)
  result[20] = rarCode
  var slotIdx = 5
  for i, sn in SlotNames:
    if sn == item.slot: slotIdx = i; break
  result[21 + slotIdx] = 1.0'f32
  result[30] = if isMinion: 1.0'f32 else: 0.0'f32
  result[31] = clamp(float32(if charLevel > 0: charLevel else: 60) / 100.0'f32, 0.0'f32, 1.0'f32)

# ==============================================================================
# Links locais de Trade + Query sob orçamento + Loot Filter por Valor
# ==============================================================================
proc slotToCatAdv(slot: string, isMinion: bool): string =
  case slot
  of "boots": "armour.boots"
  of "gloves": "armour.gloves"
  of "helmet": "armour.helmet"
  of "body": "armour.chest"
  of "belt": "accessory.belt"
  of "ring", "ring1", "ring2": "accessory.ring"
  of "amulet": "accessory.amulet"
  of "weapon": (if isMinion: "weapon.sceptre" else: "weapon")
  of "offhand": (if isMinion: "weapon.sceptre" else: "armour.shield")
  else: "accessory.ring"

proc buildBudgetTradeQueryForSlot*(slot: string, isMinion: bool, maxLevel: int, maxBudgetEx: float, uniqueName = ""): JsonNode =
  var tf = %*{"category": {"option": slotToCatAdv(slot, isMinion)}}
  if uniqueName.len > 0:
    tf["rarity"] = %*{"option": "unique"}
  else:
    tf["rarity"] = %*{"option": "rare"}
  var filters = %*{"type_filters": {"filters": tf}}
  if maxLevel > 0 and maxLevel < 80:
    filters["req_filters"] = %*{"filters": {"lvl": {"max": maxLevel}}}
  if maxBudgetEx >= 1.0:
    filters["trade_filters"] = %*{"filters": {"price": {"option": "exalted", "max": max(1, int(floor(maxBudgetEx)))}}}
  var q = %*{
    "status": {"option": "securable"},
    "filters": filters,
    "stats": [{"type": "and", "filters": []}]
  }
  if uniqueName.len > 0:
    q["name"] = %uniqueName
  %*{"query": q, "sort": {"price": "asc"}}

proc buildLocalTradeUrl*(league, slot: string, isMinion: bool, maxLevel: int, maxBudgetEx = 0.0, uniqueName = ""): string =
  let lg = if league.len > 0: league else: "Standard"
  let q = buildBudgetTradeQueryForSlot(slot, isMinion, maxLevel, maxBudgetEx, uniqueName)
  "https://pathofexile2.com/trade/search/poe2/" & encComp(lg) & "?q=" & encComp($q)

proc suggestAugmentAdv(eng: AdvisorEngine, query: string, topK = 1): seq[AdvisorAugment] =
  let qn = normalizePt(query)
  var scored: seq[tuple[s: int, i: int]] = @[]
  for i, a in eng.augments:
    let tx = normalizePt(a.name & " " & a.kind & " " & a.summary)
    var s = 0
    if ("chaos" in qn or "caos" in qn) and "chaos resistance" in tx: s += 10
    if ("fire" in qn or "fogo" in qn) and "fire resistance" in tx: s += 8
    if ("spirit" in qn or "espirito" in qn) and "spirit" in tx: s += 9
    if ("life" in qn or "vida" in qn) and "maximum life" in tx: s += 7
    if s > 0:
      if a.kind == "soulcore" or a.kind == "rune": s += 2
      scored.add((s, i))
  scored.sort(proc(a, b: tuple[s: int, i: int]): int =
    if a.s > b.s: -1 elif a.s < b.s: 1 else: cmp(a.i, b.i)
  )
  for k in 0 ..< min(topK, scored.len):
    result.add(eng.augments[scored[k].i])

proc evalItemAdvisor*(
  eng: AdvisorEngine,
  rawText: string,
  league: string,
  charLevel: int,
  ninjaPriceByName: Table[string, float],
  translatedEnName = ""
): JsonNode =
  let item = parseAdvisorItem(rawText)
  if not item.valid:
    return %*{"ok": false, "error": "texto de item invalido"}
  let bld = readActiveFollowBuild(charLevel)
  let isMin = isMinionBuildAdv(bld)
  let feat = advisorItemToFeat(item, isMin, charLevel)
  let (nnScore, nnVerdict, nnCls) = evalItemScore(eng.nnue, feat)
  let (estEx, pTier, pLabel) = evalItemPrice(eng.nnue, feat)

  var priceSource = "nnue"
  var finalEx = estEx
  var finalLabel = pLabel
  var ninjaExact = ninjaPriceByName.getOrDefault(item.name.strip().toLowerAscii(), 0.0)
  if ninjaExact <= 0.0 and translatedEnName.len > 0:
    ninjaExact = ninjaPriceByName.getOrDefault(translatedEnName.strip().toLowerAscii(), 0.0)
  if ninjaExact > 0.0:
    priceSource = "poe.ninja"
    finalEx = round(ninjaExact, 2)
    finalLabel = $finalEx & " Ex (poe.ninja)"

  var pros: seq[string] = @[]
  var cons: seq[string] = @[]
  if item.life >= 70: pros.add("Vida +" & $item.life)
  elif item.life == 0 and item.energyShield < 80 and item.rarity != "currency": cons.add("Sem Vida maxima")
  if item.energyShield >= 100: pros.add("ES +" & $item.energyShield)
  if item.totalEleRes >= 55: pros.add("EleRes " & $item.totalEleRes & "%")
  if item.chaosRes >= 15: pros.add("ChaosRes +" & $item.chaosRes & "%")
  if item.moveSpeed >= 25: pros.add("MS " & $item.moveSpeed & "%")
  elif item.slot == "boots" and item.moveSpeed < 20: cons.add("Bota lenta (" & $item.moveSpeed & "% MS)")
  if item.minionLvl >= 2: pros.add("+" & $item.minionLvl & " Minion Skills")
  if item.spirit >= 30: pros.add("+" & $item.spirit & " Spirit")

  let aug = eng.suggestAugmentAdv(if item.chaosRes == 0: "chaos resistance" else: "life", 1)
  let budget = loadAiBudget()
  let maxLv = if charLevel > 0: charLevel else: 64
  %*{
    "ok": true,
    "gpu_used": false,
    "vram_mb": 0.0,
    "item": %*{
      "nome": item.name,
      "base": item.baseType,
      "slot": item.slot,
      "raridade": item.rarity,
      "life": item.life,
      "es": item.energyShield,
      "total_ele_res": item.totalEleRes,
      "chaos_res": item.chaosRes,
      "spirit": item.spirit,
      "move_speed": item.moveSpeed,
      "minion_lvl": item.minionLvl
    },
    "nnue_score": round(nnScore, 1),
    "veredito": nnVerdict,
    "classe": nnCls,
    "price_source": priceSource,
    "est_exalted": finalEx,
    "price_tier": pTier,
    "price_label": finalLabel,
    "upgrade_para_build": (nnCls >= 2),
    "pontos_fortes": pros,
    "pontos_fracos": cons,
    "sugestao_augment": (if aug.len > 0: aug[0].name & " — " & truncStr(aug[0].summary, 90) else: ""),
    "trade_url": buildLocalTradeUrl(league, item.slot, isMin, maxLv, budgetTotalExalted(budget, 100.0, 2.5))
  }

proc compareItemsAdvisor*(eng: AdvisorEngine, textA, textB: string, charLevel: int): JsonNode =
  let a = parseAdvisorItem(textA)
  let b = parseAdvisorItem(textB)
  if not a.valid or not b.valid:
    return %*{"ok": false, "error": "forneca itemA e itemB validos"}
  let isMin = isMinionBuildAdv(readActiveFollowBuild(charLevel))
  let (scA, verA, _) = evalItemScore(eng.nnue, advisorItemToFeat(a, isMin, charLevel))
  let (scB, verB, _) = evalItemScore(eng.nnue, advisorItemToFeat(b, isMin, charLevel))
  let dScore = scB - scA
  let winner = if abs(dScore) < 2.5: "EMPATE_TECNICO" elif dScore > 0.0: "ITEM_B" else: "ITEM_A"
  %*{
    "ok": true,
    "vencedor": winner,
    "score_a": round(scA, 1),
    "veredito_a": verA,
    "score_b": round(scB, 1),
    "veredito_b": verB,
    "delta_score": round(dScore, 1),
    "resumo": "Delta (B - A): Vida " & $(b.life - a.life) & ", ES " & $(b.energyShield - a.energyShield) &
              ", EleRes " & $(b.totalEleRes - a.totalEleRes) & "%, ChaosRes " & $(b.chaosRes - a.chaosRes) &
              "%, Spirit " & $(b.spirit - a.spirit) & ", MinionLvl " & $(b.minionLvl - a.minionLvl) &
              ", MS " & $(b.moveSpeed - a.moveSpeed) & "%, Score " & $round(dScore, 1)
  }

proc computeSafeBuyRadar*(
  eng: AdvisorEngine,
  league: string,
  charLevel: int,
  budget: AiBudgetConfig,
  ninjaPriceByName: Table[string, float],
  divineInEx, chaosInEx: float
): JsonNode =
  let bld = readActiveFollowBuild(charLevel)
  let isMin = isMinionBuildAdv(bld)
  let totalEx = budgetTotalExalted(budget, divineInEx, chaosInEx)
  let maxLv = if charLevel > 0: charLevel else: 64

  var recs = newJArray()
  # 1. Uniques exatos da etapa atual cruzados com poe.ninja (0 chamadas GGG!)
  for it in bld.items:
    if it.rarity.toLowerAscii() == "unique" and it.name.len > 0:
      let pEx = ninjaPriceByName.getOrDefault(it.name.toLowerAscii(), 0.0)
      let hasPrice = pEx > 0.0
      let fits = hasPrice and pEx <= totalEx
      recs.add(%*{
        "rank": 1,
        "slot": it.slot,
        "nome": it.name,
        "source": (if hasPrice: "poe.ninja" else: "build"),
        "custo_exalted": round(pEx, 1),
        "cabe_no_banco": fits,
        "faltam_exalted": (if hasPrice and pEx > totalEx: round(pEx - totalEx, 1) else: 0.0),
        "motivo": (if fits: "Unique da sua etapa e cabe no seu banco!" elif hasPrice: "Unique da sua etapa (junte mais " & $round(pEx - totalEx, 1) & " Ex)." else: "Unique recomendado na etapa (abra o Trade para checar)."),
        "trade_url": buildLocalTradeUrl(league, it.slot, isMin, maxLv, totalEx, it.name)
      })

  # 2. Prioridades raras por slot dentro do orçamento do banco
  let rarPlan = if isMin:
    @[
      ("weapon", "Sceptre +Minion Skills / Spirit / Allies Damage"),
      ("boots", "Boots 25%+ Movement Speed + Life + Resistencia"),
      ("amulet", "Amulet +Minion Skills + Spirit + Life"),
      ("helmet", "Helmet +Minion Skills + Life/ES + Resistencia"),
      ("ring", "Ring +70 Life + 65%+ EleRes ou Chaos Res"),
      ("belt", "Belt 2+ Charm Slots + 80+ Life + Resistencia")
    ]
  else:
    @[
      ("weapon", "Weapon alto DPS / Spell Level"),
      ("boots", "Boots 25%+ Movement Speed + Life + Resistencia"),
      ("ring", "Ring 65%+ EleRes + 70+ Life"),
      ("belt", "Belt 2+ Charm Slots + 80+ Life + Resistencia")
    ]
  var rk = 1
  for pair in rarPlan:
    recs.add(%*{
      "rank": rk,
      "slot": pair[0],
      "nome": pair[1],
      "source": "stockfish",
      "custo_exalted": 0.0,
      "cabe_no_banco": totalEx >= 1.0,
      "faltam_exalted": 0.0,
      "motivo": (if totalEx >= 1.0: "Filtrado ate " & $int(floor(totalEx)) & " Ex (seu banco)." else: "Informe seu banco acima para filtrar por preco."),
      "trade_url": buildLocalTradeUrl(league, pair[0], isMin, maxLv, totalEx)
    })
    inc rk

  let cd = checkTradeRadarCooldown(max(gLastTradeRadarScanMs, budget.lastTradeScanMs), nowMsAdv())
  %*{
    "ok": true,
    "build_nome": bld.buildName,
    "etapa": bld.stageTitle,
    "is_minion": isMin,
    "total_exalted": totalEx,
    "divine_in_ex": round(divineInEx, 2),
    "chaos_in_ex": round(chaosInEx, 2),
    "trade_cooldown_sec": cd.retryAfterSec,
    "ggg_auto_calls": 0,
    "sugestoes": recs
  }

proc buildValueLootFilterRules*(
  ninjaPriceByName: Table[string, float],
  divineInEx: float,
  isMinion: bool
): string =
  let divThreshold = max(20.0, divineInEx * 0.9)
  var t1: seq[string] = @[]
  var t2: seq[string] = @[]
  var t3: seq[string] = @[]
  for nameLower, exVal in ninjaPriceByName:
    if nameLower.len < 3 or nameLower.len > 48: continue
    # Escape aspas simples
    let clean = nameLower.replace("\"", "")
    if exVal >= divThreshold and t1.len < 20:
      t1.add("\"" & clean & "\"")
    elif exVal >= 10.0 and t2.len < 30:
      t2.add("\"" & clean & "\"")
    elif exVal >= 1.0 and t3.len < 40:
      t3.add("\"" & clean & "\"")
  var lines: seq[string] = @[
    "# Stockfish PoE 2 — Regras automaticas por valor (poe.ninja, 0% GPU)"
  ]
  if t1.len > 0:
    lines.add("Show # Tier 1 (1+ Divine)\n    BaseType ~= " & t1.join(" ") & "\n    SetFontSize 45\n    SetTextColor 255 0 0 255\n    SetBorderColor 255 0 0 255\n    SetBackgroundColor 255 255 255 255\n    PlayEffect Red\n    MinimapIcon 0 Red Star\n    PlayAlertSound 6 300")
  if t2.len > 0:
    lines.add("Show # Tier 2 (10+ Exalted)\n    BaseType ~= " & t2.join(" ") & "\n    SetFontSize 40\n    SetTextColor 255 180 0 255\n    SetBorderColor 255 180 0 255\n    PlayEffect Orange\n    MinimapIcon 1 Orange Circle\n    PlayAlertSound 2 220")
  if t3.len > 0:
    lines.add("Show # Tier 3 (1+ Exalted)\n    BaseType ~= " & t3.join(" ") & "\n    SetFontSize 34\n    SetBorderColor 104 206 142 255\n    PlayEffect Green\n    MinimapIcon 2 Green Diamond")
  lines.add("Show # Botas raras (sempre checar Movement Speed)\n    Class == \"Boots\"\n    Rarity == Rare\n    SetBorderColor 104 206 142 255\n    PlayEffect Blue")
  if isMinion:
    lines.add("Show # Sceptres raros (prioridade Minion)\n    Class == \"Sceptres\"\n    Rarity == Rare\n    SetBorderColor 220 175 75 255\n    PlayEffect Yellow\n    MinimapIcon 2 Yellow Triangle")
  lines.join("\n\n")

proc answerAdvisorQuestion*(
  eng: AdvisorEngine,
  question, itemText, equippedText, league, charName, charClass: string,
  charLevel: int,
  ninjaPriceByName: Table[string, float]
): JsonNode =
  let qn = normalizePt(question)
  let (intent, qEmb, conf) = evalIntentAndEmb(eng.nnue, question)
  let bld = readActiveFollowBuild(charLevel)
  let isMin = isMinionBuildAdv(bld)
  let maxLv = if charLevel > 0: charLevel else: 64
  let budget = loadAiBudget()
  let totalEx = budgetTotalExalted(budget, 100.0, 2.5)
  var lines: seq[string] = @[]
  var tradeUrl = ""

  if itemText.len > 10 and equippedText.len > 10:
    let cmpJ = eng.compareItemsAdvisor(equippedText, itemText, charLevel)
    if cmpJ["ok"].getBool(false):
      lines.add("Comparacao (" & cmpJ["vencedor"].getStr() & "): " & cmpJ["resumo"].getStr())
  elif itemText.len > 10:
    let ev = eng.evalItemAdvisor(itemText, league, charLevel, ninjaPriceByName)
    if ev["ok"].getBool(false):
      lines.add("Item (" & ev["veredito"].getStr() & ", " & $ev["nnue_score"].getFloat() & "/100, " & ev["price_label"].getStr() & ").")
      tradeUrl = ev["trade_url"].getStr()

  if "ascend" in qn or "sekhema" in qn:
    lines.add("3a ascendencia: Trial of the Sekhemas (3 andares, Djinn Barya nv >= 60) ou Trial of Chaos (10 salas, Inscribed Ultimatum nv >= 75).")
  elif "charm charge" in qn or "patua" in qn or "charm slot" in qn:
    lines.add("Charm Charges sao a municao dos patuas do cinto — disparam contra Freeze/Bleed/Stun/Chaos e recarregam matando monstros. Priorize 2-3 Charm Slots + Vida + Resistencias.")
  elif "minion" in qn and ("escudo" in qn or "shield" in qn):
    lines.add("+Level of all Minion Skills aparece em Sceptre, Helmet e Amulet — nao e mod padrao de escudo. Use escudo para Vida, Resistencia, Block ou ES.")
  elif "caos" in qn or "chaos" in qn or "cap" in qn or "resist" in qn:
    lines.add("Cap Elemental = 75%. Chaos Res tambem tem cap 75%, mas no Early Mapping 30-45% segura bem (se for migrar para Chaos Inoculation/ES no endgame, vira imune).")
    let augs = eng.suggestAugmentAdv("chaos resistance", 2)
    if augs.len > 0:
      var nm: seq[string] = @[]
      for a in augs: nm.add(a.name & " (" & truncStr(a.summary, 80) & ")")
      lines.add("Augments: " & nm.join(" | "))
    tradeUrl = buildLocalTradeUrl(league, "ring", isMin, maxLv, totalEx)
  elif "trade" in qn or "market" in qn or "procur" in qn or "filtro" in qn or "comprar" in qn:
    let slot = if "bota" in qn: "boots" elif "luva" in qn: "gloves" elif "cinto" in qn: "belt"
               elif "capacete" in qn: "helmet" elif "amuleto" in qn: "amulet" elif "cetro" in qn: "weapon" else: "ring"
    tradeUrl = buildLocalTradeUrl(league, slot, isMin, maxLv, totalEx)
    lines.add("Busque no Market sem '#' (ex.: 'to spirit', 'total elemental', 'maximum life', 'movement speed'). Link local filtrado ate " & $int(floor(totalEx)) & " Ex.")
  elif intent == 0:
    let radar = eng.computeSafeBuyRadar(league, charLevel, budget, ninjaPriceByName, 100.0, 2.5)
    var top: seq[string] = @[]
    for i in 0 ..< min(3, radar["sugestoes"].len):
      let s = radar["sugestoes"][i]
      top.add(s["slot"].getStr() & ": " & s["nome"].getStr())
    lines.add("Prioridades (" & bld.stageTitle & ", banco " & $totalEx & " Ex): " & top.join(" | "))
    if radar["sugestoes"].len > 0:
      tradeUrl = radar["sugestoes"][0]["trade_url"].getStr()

  if lines.len == 0:
    var bestIdx = -1
    var bestScore = 0.25
    let qWords = qn.split(' ')
    for i, ke in eng.kb:
      var dot = 0.0'f32
      for d in 0 ..< AdvEmbDim: dot += qEmb[d] * ke.emb[d]
      var lex = 0.0
      let dn = normalizePt(ke.title & " " & ke.text)
      for w in qWords:
        if w.len >= 3 and w in dn: lex += 0.35
      let sc = float(dot) * 0.7 + lex + (if ke.intent == intent: 0.3 else: 0.0)
      if sc > bestScore: bestScore = sc; bestIdx = i
    if bestIdx >= 0:
      lines.add(eng.kb[bestIdx].title & ": " & eng.kb[bestIdx].text)
    else:
      lines.add("Contexto pronto para " & charName & " (Nv " & $charLevel & ", " & bld.stageTitle & "). Pergunte sobre slot, resistencia, ascendencia ou cole um item.")

  %*{
    "ok": true,
    "intent": IntentNames[intent],
    "intent_conf": round(conf, 3),
    "gpu_used": false,
    "vram_mb": 0.0,
    "response": lines.join("\n"),
    "trade_url": tradeUrl
  }
