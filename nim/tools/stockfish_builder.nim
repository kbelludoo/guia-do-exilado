## PoE 2 Stockfish Build Optimizer (Nim 2.4+ puro, --mm:orc, zero deps externas, 0% GPU).
## Usa dados reais do Path of Building Community (PoE2) local + motor exato CalcOffence/CalcDefence
## headless + precos poe.ninja (0 chamadas GGG) + PriceEstimatorNNUE (P2NN v2).
##
## Gera os 5 campeoes auditaveis (.xml + .pob.txt + champions_report.json):
##   1. best_damage  — Melhor base de dano
##   2. best_defense — Melhor defesa (EHP + Max Hit + Chaos Res)
##   3. easiest_play — Mais facil de jogar (1-botao/automatico + mobilidade + folga)
##   4. best_budget  — Melhor custo-beneficio (<= --budget-ex)
##   5. best_overall — Melhor geral (score composto normalizado)

import std/[os, json, strutils, strformat, math, random, tables, sets, algorithm, times, deques, parseopt]
import ../src/[pob_bridge, pob_lua_host, pob_build_xml, poe2_ai_advisor, win32]

type
  BuilderConfig = object
    outDir: string
    repoRoot: string
    exportDbPath: string
    league: string
    budgetEx: float
    level: int
    maxTreePoints: int
    iters: int
    offline: bool
    seed: int64
    showHelp: bool

  AscendInfo = object
    id: int
    name: string
    startNodeId: int

  ClassInfo = object
    id: int
    name: string
    startNodeId: int
    ascendancies: seq[AscendInfo]

  TreeNode = object
    id: int
    name: string
    nodeType: string
    ascendancyName: string
    isKeystone: bool
    isNotable: bool
    isJewelSocket: bool
    isAttribute: bool
    sd: seq[string]
    linked: seq[int]

  SkillInfo = object
    name: string
    gemId: string
    skillId: string
    gemType: string
    tagString: string
    tags: HashSet[string]
    reqStr, reqDex, reqInt: int
    maxLevel: int
    isMinion, isSpell, isAttack, isChannel, isTotem, isTrigger, isPersistent: bool
    weaponTypes: seq[string]

  SupportInfo = object
    name: string
    gemId: string
    skillId: string
    tagString: string
    tags: HashSet[string]
    reqStr, reqDex, reqInt: int
    maxLevel: int
    gemFamily: string

  BaseInfo = object
    name: string
    itemType: string
    subType: string
    reqLevel: int
    reqStr, reqDex, reqInt: int
    armour, evasion, es, blockVal, spirit, physDps: float
    implicit: string

  UniqueInfo = object
    name: string
    base: string
    itemType: string
    slot: string
    reqLevel: int
    raw: string

  Catalog = object
    treeVersion: string
    classes: seq[ClassInfo]
    nodesById: Table[int, TreeNode]
    activeSkills: seq[SkillInfo]
    supportGems: seq[SupportInfo]
    bases: seq[BaseInfo]
    uniques: seq[UniqueInfo]

  ItemSpec = object
    slot: string
    name: string
    base: string
    isUnique: bool
    rawText: string
    costEx: float
    costSource: string

  BuildCandidate = object
    id: string
    archetype: string
    profile: string
    classId: int
    className: string
    ascId: int
    ascName: string
    level: int
    mainSkill: SkillInfo
    supports: seq[SupportInfo]
    nodes: seq[int]
    items: seq[ItemSpec]
    gearTier: string
    # Metricas reais medidas no PoB2
    evaluated: bool
    effectiveDps: float
    dpsSource: string
    playerDps: float
    minionDps: float
    activeMinions: int
    totalEhp: float
    life: float
    es: float
    armour: float
    evasion: float
    blockChance: float
    maxHitPhys: float
    maxHitFire: float
    maxHitCold: float
    maxHitLight: float
    maxHitChaos: float
    fireRes: float
    coldRes: float
    lightRes: float
    chaosRes: float
    spirit: float
    spiritUnreserved: float
    mana: float
    manaUnreserved: float
    strVal, dexVal, intVal: float
    moveSpeedMod: float
    averageDamage: float
    speed: float
    critChance: float
    critMultiplier: float
    physDmgReduction: float
    evadeChance: float
    lifeRegen: float
    esRecharge: float
    activeSupports: seq[string]
    totalCostEx: float
    easeScore: float
    treeConnected: bool
    valid: bool
    xml: string
    exportCode: string

  ArchetypeDef = object
    key: string
    className: string
    prefAscs: seq[string]
    prefSkills: seq[string]
    weaponType: string
    offhandType: string
    primaryKind: string # "minion", "spell", "bow", "crossbow", "melee", "monk"
    prefAttr: string    # "int", "dex", "str"

  AnointOil = object
    id, en, pt: string

  AnointDb = object
    oils: seq[AnointOil]
    recipes: Table[string, seq[int]] # "notable_lower" -> 3 oil indices

  AugmentRec = object
    name, kind, summary: string

  EvalBench = object
    count: int
    timesMs: seq[float]

var
  gNnue: AdvisorNnue
  gNinjaPrices: Table[string, float]
  gNinjaLoaded = false
  gNinjaErr = ""
  gBench: EvalBench

proc escXml(s: string): string =
  result = newStringOfCap(s.len)
  for ch in s:
    case ch
    of '&': result.add("&amp;")
    of '<': result.add("&lt;")
    of '>': result.add("&gt;")
    of '"': result.add("&quot;")
    of '\'': result.add("&apos;")
    else: result.add(ch)

proc encodeCompUrl(s: string): string =
  for ch in s:
    if ch == ' ': result.add("%20")
    else: result.add(ch)

# ==============================================================================
# Precos poe.ninja (0 chamadas GGG)
# ==============================================================================
proc fetchNinjaPrices(league: string, offline: bool) =
  gNinjaPrices = initTable[string, float]()
  if offline:
    gNinjaErr = "offline mode"
    return
  let paths = [
    "/poe2/api/economy/exchange/current/overview?league=" & encodeCompUrl(league) & "&type=Currency",
    "/poe2/api/economy/stash/current/item/overview?league=" & encodeCompUrl(league) & "&type=UniqueArmour"
  ]
  var anyOk = false
  for path in paths:
    try:
      let resp = httpRequest("GET", "poe.ninja", path, "Accept: application/json\r\n", "", 2500)
      if resp.error.len == 0 and resp.statusCode == 200 and resp.body.len > 2:
        let j = parseJson(resp.body)
        if j.hasKey("items") and j["items"].kind == JArray and j.hasKey("lines") and j["lines"].kind == JArray:
          var names = initTable[string, string]()
          for it in j["items"]:
            let id = it.getOrDefault("id").getStr("")
            let nm = it.getOrDefault("name").getStr(id)
            if id.len > 0: names[id] = nm
          for ln in j["lines"]:
            let id = ln.getOrDefault("id").getStr("")
            let nm = names.getOrDefault(id, ln.getOrDefault("name").getStr(id))
            let val = ln.getOrDefault("primaryValue").getFloat(0.0)
            if nm.len > 0 and val > 0.0:
              gNinjaPrices[nm.toLowerAscii()] = val
              anyOk = true
        elif j.hasKey("lines") and j["lines"].kind == JArray:
          for ln in j["lines"]:
            let nm = ln.getOrDefault("name").getStr("")
            let val = ln.getOrDefault("exaltedValue").getFloat(ln.getOrDefault("chaosValue").getFloat(0.0))
            if nm.len > 0 and val > 0.0:
              gNinjaPrices[nm.toLowerAscii()] = val
              anyOk = true
    except CatchableError:
      discard
  gNinjaLoaded = anyOk
  if not anyOk:
    gNinjaErr = "poe.ninja indisponivel; usando precos estimados NNUE/fallback"

# ==============================================================================
# Catalogo PoB2 -> Estruturas Nim
# ==============================================================================
proc parseTagSet(arr: JsonNode): HashSet[string] =
  if arr != nil and arr.kind == JArray:
    for it in arr:
      result.incl(it.getStr("").toLowerAscii())

proc loadCatalog(host: var PobLuaHost): Catalog =
  let rpc = host.dispatchCustomLuaRpc("sf_dispatch", "sf_dump_catalog", "{}")
  if not rpc.ok:
    raise newException(IOError, "sf_dump_catalog falhou: " & rpc.error)
  let j = parseJson(rpc.rawJson)
  if not j.getOrDefault("ok").getBool(false):
    raise newException(IOError, "sf_dump_catalog erro: " & j.getOrDefault("error").getStr("unknown"))

  result.treeVersion = j.getOrDefault("treeVersion").getStr("1_0")
  result.nodesById = initTable[int, TreeNode](8192)

  for c in j.getOrDefault("classes"):
    var ci = ClassInfo(
      id: c.getOrDefault("id").getInt(0),
      name: c.getOrDefault("name").getStr(""),
      startNodeId: c.getOrDefault("startNodeId").getInt(0)
    )
    for a in c.getOrDefault("ascendancies"):
      ci.ascendancies.add(AscendInfo(
        id: a.getOrDefault("id").getInt(0),
        name: a.getOrDefault("name").getStr(""),
        startNodeId: a.getOrDefault("startNodeId").getInt(0)
      ))
    result.classes.add(ci)

  for n in j.getOrDefault("nodes"):
    var tn = TreeNode(
      id: n.getOrDefault("id").getInt(0),
      name: n.getOrDefault("name").getStr(""),
      nodeType: n.getOrDefault("type").getStr("Normal"),
      ascendancyName: n.getOrDefault("ascendancyName").getStr(""),
      isKeystone: n.getOrDefault("isKeystone").getBool(false),
      isNotable: n.getOrDefault("isNotable").getBool(false),
      isJewelSocket: n.getOrDefault("isJewelSocket").getBool(false),
      isAttribute: n.getOrDefault("isAttribute").getBool(false)
    )
    for line in n.getOrDefault("sd"):
      tn.sd.add(line.getStr(""))
    for lid in n.getOrDefault("linked"):
      tn.linked.add(lid.getInt(0))
    if tn.id > 0:
      result.nodesById[tn.id] = tn

  for s in j.getOrDefault("activeSkills"):
    var si = SkillInfo(
      name: s.getOrDefault("name").getStr(""),
      gemId: s.getOrDefault("gemId").getStr(""),
      skillId: s.getOrDefault("skillId").getStr(""),
      gemType: s.getOrDefault("gemType").getStr(""),
      tagString: s.getOrDefault("tagString").getStr(""),
      tags: parseTagSet(s.getOrDefault("tags")),
      reqStr: s.getOrDefault("reqStr").getInt(0),
      reqDex: s.getOrDefault("reqDex").getInt(0),
      reqInt: s.getOrDefault("reqInt").getInt(0),
      maxLevel: max(1, s.getOrDefault("maxLevel").getInt(20)),
      isMinion: s.getOrDefault("isMinion").getBool(false),
      isSpell: s.getOrDefault("isSpell").getBool(false),
      isAttack: s.getOrDefault("isAttack").getBool(false),
      isChannel: s.getOrDefault("isChannel").getBool(false),
      isTotem: s.getOrDefault("isTotem").getBool(false),
      isTrigger: s.getOrDefault("isTrigger").getBool(false),
      isPersistent: s.getOrDefault("isPersistent").getBool(false)
    )
    for wt in s.getOrDefault("weaponTypes"):
      si.weaponTypes.add(wt.getStr(""))
    result.activeSkills.add(si)

  for sg in j.getOrDefault("supportGems"):
    result.supportGems.add(SupportInfo(
      name: sg.getOrDefault("name").getStr(""),
      gemId: sg.getOrDefault("gemId").getStr(""),
      skillId: sg.getOrDefault("skillId").getStr(""),
      tagString: sg.getOrDefault("tagString").getStr(""),
      tags: parseTagSet(sg.getOrDefault("tags")),
      reqStr: sg.getOrDefault("reqStr").getInt(0),
      reqDex: sg.getOrDefault("reqDex").getInt(0),
      reqInt: sg.getOrDefault("reqInt").getInt(0),
      maxLevel: max(1, sg.getOrDefault("maxLevel").getInt(20)),
      gemFamily: sg.getOrDefault("gemFamily").getStr("")
    ))

  for b in j.getOrDefault("bases"):
    result.bases.add(BaseInfo(
      name: b.getOrDefault("name").getStr(""),
      itemType: b.getOrDefault("type").getStr(""),
      subType: b.getOrDefault("subType").getStr(""),
      reqLevel: b.getOrDefault("reqLevel").getInt(0),
      reqStr: b.getOrDefault("reqStr").getInt(0),
      reqDex: b.getOrDefault("reqDex").getInt(0),
      reqInt: b.getOrDefault("reqInt").getInt(0),
      armour: b.getOrDefault("armour").getFloat(0.0),
      evasion: b.getOrDefault("evasion").getFloat(0.0),
      es: b.getOrDefault("es").getFloat(0.0),
      blockVal: b.getOrDefault("block").getFloat(0.0),
      spirit: b.getOrDefault("spirit").getFloat(0.0),
      physDps: b.getOrDefault("physDps").getFloat(0.0),
      implicit: b.getOrDefault("implicit").getStr("")
    ))

  for u in j.getOrDefault("uniques"):
    result.uniques.add(UniqueInfo(
      name: u.getOrDefault("name").getStr(""),
      base: u.getOrDefault("base").getStr(""),
      itemType: u.getOrDefault("itemType").getStr(""),
      slot: u.getOrDefault("slot").getStr(""),
      reqLevel: u.getOrDefault("reqLevel").getInt(0),
      raw: u.getOrDefault("raw").getStr("")
    ))

# ==============================================================================
# Solver de Arvore Conectada (BFS Guloso Guiado por Perfil)
# ==============================================================================
proc scorePassiveNode(tn: TreeNode, arch: ArchetypeDef, profile: string): float =
  if tn.isJewelSocket or tn.nodeType in ["ClassStart", "AscendClassStart", "Mastery", "OnlyImage"]:
    return 0.0
  # Evitar keystones de risco que podem zerar life/DPS sem build dedicada
  if tn.isKeystone:
    let nm = tn.name.toLowerAscii()
    if "chaos inoculation" in nm or "blood magic" in nm or "eldritch battery" in nm or "ancestral bond" in nm:
      return -50.0
  var dmg = 0.0
  var def = 0.0
  var util = 0.0
  for raw in tn.sd:
    let s = raw.toLowerAscii()
    if "maximum life" in s: def += 5.0
    if "energy shield" in s: def += (if arch.prefAttr == "int": 4.2 else: 1.5)
    if "armour" in s: def += (if arch.prefAttr == "str": 3.5 else: 1.0)
    if "evasion" in s: def += (if arch.prefAttr == "dex": 3.5 else: 1.0)
    if "elemental resistance" in s or "fire resistance" in s or "cold resistance" in s or "lightning resistance" in s:
      def += 4.2
    if "chaos resistance" in s: def += 5.0
    if "block chance" in s: def += 3.2
    if "life regeneration" in s or "recharge" in s: def += 2.2
    if "movement speed" in s: util += 5.0
    if "spirit" in s: util += (if arch.primaryKind == "minion": 9.0 else: 3.5)
    if "mana regeneration" in s or "reduced mana cost" in s or "maximum mana" in s: util += 2.0
    if "strength" in s or "dexterity" in s or "intelligence" in s or "all attributes" in s: util += 1.0
    if "critical" in s: dmg += 2.2
    if "attack speed" in s and arch.primaryKind in ["bow", "crossbow", "melee", "monk"]: dmg += 3.2
    if "cast speed" in s and arch.primaryKind in ["spell", "minion"]: dmg += 2.8
    if "damage" in s:
      case arch.primaryKind
      of "minion":
        if "minion" in s or "ally" in s or "allies" in s: dmg += 6.5
      of "spell":
        if "spell" in s or "elemental" in s or "lightning" in s or "cold" in s or "fire" in s: dmg += 5.5
      of "bow":
        if "bow" in s or "projectile" in s or "elemental" in s or "attack" in s or "lightning" in s or "cold" in s: dmg += 5.5
      of "crossbow":
        if "crossbow" in s or "projectile" in s or "grenade" in s or "area" in s or "fire" in s or "lightning" in s or "attack" in s: dmg += 5.5
      of "melee":
        if "melee" in s or "mace" in s or "two handed" in s or "physical" in s or "area" in s or "attack" in s or "totem" in s: dmg += 5.5
      of "monk":
        if "quarterstaff" in s or "melee" in s or "elemental" in s or "cold" in s or "lightning" in s or "attack" in s: dmg += 5.5
      else: discard
    if "minion" in s and arch.primaryKind == "minion": dmg += 4.5
    if "additional minion" in s or "maximum number" in s:
      if arch.primaryKind == "minion": dmg += 10.0

  if tn.isNotable:
    dmg *= 1.5
    def *= 1.5
    util *= 1.3
  elif tn.isKeystone:
    dmg *= 0.6
    def *= 0.6

  case profile
  of "damage": dmg * 2.1 + def * 0.45 + util * 0.6
  of "defense": def * 2.4 + dmg * 0.45 + util * 0.7
  of "easy": util * 1.8 + def * 1.45 + dmg * 0.9
  of "budget": def * 1.4 + dmg * 1.2 + util * 0.9
  else: dmg * 1.2 + def * 1.2 + util * 0.9

proc buildConnectedTree(
  cat: Catalog,
  cls: ClassInfo,
  asc: AscendInfo,
  maxPoints: int,
  arch: ArchetypeDef,
  profile: string,
  seed: int64
): seq[int] =
  var rng = initRand(seed)
  var alloc = initHashSet[int]()
  if cls.startNodeId > 0 and cat.nodesById.hasKey(cls.startNodeId):
    alloc.incl(cls.startNodeId)
  else:
    return @[]

  var mainCount = 0
  let targetMain = max(12, maxPoints)

  while mainCount < targetMain:
    # BFS multi-source a partir dos nos ja alocados
    var parent = initTable[int, int](256)
    var dist = initTable[int, int](256)
    var q = initDeque[int]()
    for nid in alloc:
      dist[nid] = 0
      q.addLast(nid)
    var cands: seq[tuple[nid: int, ratio: float]] = @[]
    while q.len > 0:
      let cur = q.popFirst()
      let cd = dist[cur]
      if cd >= 7: continue
      let tn = cat.nodesById.getOrDefault(cur)
      for nb in tn.linked:
        if nb in alloc or nb in dist: continue
        if not cat.nodesById.hasKey(nb): continue
        let nt = cat.nodesById[nb]
        if nt.ascendancyName.len > 0: continue
        if nt.nodeType in ["ClassStart", "AscendClassStart", "Mastery", "OnlyImage"]: continue
        dist[nb] = cd + 1
        parent[nb] = cur
        q.addLast(nb)
        if cd + 1 <= (targetMain - mainCount):
          let baseVal = scorePassiveNode(nt, arch, profile)
          if baseVal > 0.2:
            # Soma bonus de caminho
            var pathVal = baseVal
            var trace = parent.getOrDefault(nb, -1)
            while trace > 0 and trace notin alloc:
              pathVal += max(0.0, scorePassiveNode(cat.nodesById[trace], arch, profile)) * 0.45
              trace = parent.getOrDefault(trace, -1)
            let noise = float(rng.rand(0.18))
            let ratio = (pathVal / float(cd + 1)) * (1.0 + noise)
            if nt.isNotable or cd + 1 <= 2 or pathVal >= 6.0:
              cands.add((nb, ratio))
    if cands.len == 0:
      break
    cands.sort(proc(a, b: tuple[nid: int, ratio: float]): int = cmp(b.ratio, a.ratio))
    let pick = cands[0].nid
    var path: seq[int] = @[]
    var t = pick
    while t > 0 and t notin alloc:
      path.add(t)
      t = parent.getOrDefault(t, -1)
    if path.len == 0: break
    for p in path:
      if mainCount >= targetMain: break
      alloc.incl(p)
      inc mainCount

  # Ascendencia conectada (ate 8 pontos a partir de asc.startNodeId)
  if asc.startNodeId > 0 and cat.nodesById.hasKey(asc.startNodeId):
    var aAlloc = initHashSet[int]()
    aAlloc.incl(asc.startNodeId)
    var aCount = 0
    while aCount < 8:
      var bestId = 0
      var bestScore = -1e9
      for nid in aAlloc:
        for nb in cat.nodesById[nid].linked:
          if nb in aAlloc or not cat.nodesById.hasKey(nb): continue
          let nt = cat.nodesById[nb]
          if nt.ascendancyName != asc.name: continue
          let sc = scorePassiveNode(nt, arch, profile) + (if nt.isNotable: 8.0 else: 1.0)
          if sc > bestScore:
            bestScore = sc
            bestId = nb
      if bestId == 0: break
      aAlloc.incl(bestId)
      alloc.incl(bestId)
      inc aCount

  # Remover startNodes do XML? PoB2 ignora/aceita, mas e mais limpo nao incluir ClassStart/AscendClassStart
  for nid in alloc:
    let nt = cat.nodesById[nid]
    if nt.nodeType notin ["ClassStart", "AscendClassStart"]:
      result.add(nid)
  result.sort()

proc verifyTreeConnected*(cat: Catalog, cls: ClassInfo, asc: AscendInfo, nodes: seq[int]): bool =
  if nodes.len == 0: return false
  var nSet = initHashSet[int]()
  for id in nodes: nSet.incl(id)
  if cls.startNodeId <= 0 or not cat.nodesById.hasKey(cls.startNodeId): return false

  var visited = initHashSet[int]()
  var q = initDeque[int]()
  visited.incl(cls.startNodeId)
  q.addLast(cls.startNodeId)
  if asc.startNodeId > 0 and cat.nodesById.hasKey(asc.startNodeId):
    visited.incl(asc.startNodeId)
    q.addLast(asc.startNodeId)

  while q.len > 0:
    let cur = q.popFirst()
    for nb in cat.nodesById[cur].linked:
      if nb in nSet and nb notin visited:
        visited.incl(nb)
        q.addLast(nb)
  for id in nodes:
    if id notin visited:
      return false
  true

# ==============================================================================
# Selecao de Arquétipos, Suportes e Equipamentos Reais
# ==============================================================================
proc defaultArchetypes(): seq[ArchetypeDef] =
  @[
    ArchetypeDef(
      key: "minion_witch", className: "Witch",
      prefAscs: @["Infernalist", "Lich", "Blood Mage"],
      prefSkills: @["Skeletal Arsonist", "Skeletal Sniper", "Skeletal Frost Mage", "Skeletal Storm Mage", "Raging Spirits", "Raise Zombie"],
      weaponType: "Sceptre", offhandType: "Focus",
      primaryKind: "minion", prefAttr: "int"
    ),
    ArchetypeDef(
      key: "spell_sorc", className: "Sorceress",
      prefAscs: @["Stormweaver", "Chronomancer"],
      prefSkills: @["Spark", "Arc", "Ice Nova", "Comet", "Fireball"],
      weaponType: "Wand", offhandType: "Focus",
      primaryKind: "spell", prefAttr: "int"
    ),
    ArchetypeDef(
      key: "bow_ranger", className: "Ranger",
      prefAscs: @["Deadeye", "Pathfinder"],
      prefSkills: @["Lightning Arrow", "Ice Shot", "Poisonburst Arrow", "Gas Arrow"],
      weaponType: "Bow", offhandType: "Quiver",
      primaryKind: "bow", prefAttr: "dex"
    ),
    ArchetypeDef(
      key: "xbow_merc", className: "Mercenary",
      prefAscs: @["Witchhunter", "Gemling Legionnaire", "Tactician"],
      prefSkills: @["Galvanic Shards", "Explosive Grenade", "Gas Grenade", "Permafrost Bolts"],
      weaponType: "Crossbow", offhandType: "",
      primaryKind: "crossbow", prefAttr: "dex"
    ),
    ArchetypeDef(
      key: "melee_warrior", className: "Warrior",
      prefAscs: @["Titan", "Warbringer", "Smith of Kitava"],
      prefSkills: @["Sunder", "Rolling Slam", "Earthquake", "Molten Blast", "Shockwave Totem"],
      weaponType: "Two Hand Mace", offhandType: "",
      primaryKind: "melee", prefAttr: "str"
    ),
    ArchetypeDef(
      key: "monk_qstaff", className: "Monk",
      prefAscs: @["Invoker", "Acolyte of Chayula"],
      prefSkills: @["Ice Strike", "Tempest Flurry", "Falling Thunder", "Storm Wave"],
      weaponType: "Quarterstaff", offhandType: "",
      primaryKind: "monk", prefAttr: "dex"
    )
  ]

proc findClass(cat: Catalog, name: string): tuple[ok: bool, cls: ClassInfo] =
  let low = name.toLowerAscii()
  for c in cat.classes:
    if c.name.toLowerAscii() == low:
      return (true, c)
  if cat.classes.len > 0:
    return (true, cat.classes[0])
  (false, ClassInfo())

proc pickAsc(cls: ClassInfo, prefs: seq[string]): AscendInfo =
  for p in prefs:
    let lp = p.toLowerAscii()
    for a in cls.ascendancies:
      if lp in a.name.toLowerAscii():
        return a
  if cls.ascendancies.len > 0: return cls.ascendancies[0]
  AscendInfo(id: 0, name: "None", startNodeId: 0)

proc pickMainSkill(cat: Catalog, arch: ArchetypeDef): tuple[ok: bool, skill: SkillInfo] =
  for pref in arch.prefSkills:
    let lp = pref.toLowerAscii()
    for s in cat.activeSkills:
      if s.name.toLowerAscii() == lp:
        return (true, s)
  for pref in arch.prefSkills:
    let lp = pref.toLowerAscii()
    for s in cat.activeSkills:
      if lp in s.name.toLowerAscii():
        return (true, s)
  # Fallback por tipo/tags
  for s in cat.activeSkills:
    if arch.primaryKind == "minion" and s.isMinion: return (true, s)
    if arch.primaryKind == "spell" and s.isSpell and not s.isMinion and not s.isTrigger: return (true, s)
    if arch.primaryKind == "bow" and s.isAttack and "bow" in s.tags: return (true, s)
    if arch.primaryKind == "crossbow" and s.isAttack and "crossbow" in s.tags: return (true, s)
    if arch.primaryKind == "melee" and s.isAttack and ("slam" in s.tags or "melee" in s.tags): return (true, s)
    if arch.primaryKind == "monk" and s.isAttack and ("quarterstaff" in s.tags or "cold" in s.tags): return (true, s)
  if cat.activeSkills.len > 0: return (true, cat.activeSkills[0])
  (false, SkillInfo())

proc scoreSupportForSkill(sup: SupportInfo, skill: SkillInfo): float =
  let nm = sup.name.toLowerAscii()
  var sc = 0.0
  # Sobreposicao de tags
  for t in skill.tags:
    if t in sup.tags: sc += 1.8
  # Nomes fortes conhecidos no PoE 2
  if skill.isMinion:
    for kw in ["minion", "muster", "martial tempo", "scattershot", "feeding frenzy", "fire infusion", "elemental focus", "concentrated", "heft", "rapid"]:
      if kw in nm: sc += 6.0
  elif skill.isSpell:
    for kw in ["considered casting", "arcane tempo", "controlled destruction", "inspiration", "lightning infusion", "cold infusion", "fire infusion", "concentrated", "elemental focus", "spell echo"]:
      if kw in nm: sc += 6.0
  else:
    for kw in ["martial tempo", "primal armament", "heft", "elemental focus", "concentrated", "scattershot", "fork", "lightning infusion", "cold infusion", "fire infusion", "close combat", "brutality", "rage"]:
      if kw in nm: sc += 6.0
  if "support" in sup.tags: sc += 0.2
  sc

proc supportRomanTier(s: SupportInfo): int =
  let nm = s.name.toLowerAscii().strip()
  if nm.endsWith(" iv"): return 4
  if nm.endsWith(" iii"): return 3
  if nm.endsWith(" ii"): return 2
  if nm.endsWith(" i"): return 1
  0

proc supportFamilyBase(s: SupportInfo): string =
  var nm = s.name.toLowerAscii().strip()
  for suf in [" iv", " iii", " ii", " i"]:
    if nm.endsWith(suf):
      nm = nm[0 ..< nm.len - suf.len].strip()
      break
  nm

proc isSupportTacticallyCompatible(sup: SupportInfo, skill: SkillInfo, primaryKind: string): bool =
  let nm = sup.name.toLowerAscii()
  if primaryKind in ["bow", "crossbow", "spell", "minion"] and "melee" notin skill.tags:
    for bad in ["close combat", "melee", "slam", "strike", "ancestral call", "shockwave", "fist of", "impaling blade", "jagged ground", "concussive runes", "aftershock"]:
      if bad in nm: return false
  if primaryKind in ["melee", "monk"] and "projectile" notin skill.tags:
    for bad in ["scattershot", "fork", "chain", "pierce", "ballista", "ricochet", "multishot"]:
      if bad in nm: return false
  if primaryKind in ["spell", "minion"] and ("attack" notin skill.tags):
    for bad in ["brutality", "close combat", "fist of", "impaling blade"]:
      if bad in nm: return false
  true

proc candidateSupports(cat: Catalog, skill: SkillInfo, primaryKind: string, limit = 24): seq[SupportInfo] =
  var scored: seq[tuple[s: SupportInfo, sc: float, tier: int]] = @[]
  for sg in cat.supportGems:
    if not isSupportTacticallyCompatible(sg, skill, primaryKind): continue
    let sc = scoreSupportForSkill(sg, skill)
    if sc > 0.5:
      scored.add((sg, sc, supportRomanTier(sg)))
  scored.sort(proc(a, b: tuple[s: SupportInfo, sc: float, tier: int]): int =
    let c = cmp(b.sc, a.sc)
    if c != 0: c else: cmp(b.tier, a.tier))
  var seenFam = initHashSet[string]()
  for item in scored:
    let fam = supportFamilyBase(item.s)
    if fam in seenFam: continue
    seenFam.incl(fam)
    result.add(item.s)
    if result.len >= limit: break

proc pickBestBase(cat: Catalog, itemType: string, prefAttr: string, maxReqLvl: int): string =
  var best: BaseInfo
  var bestScore = -1.0
  for b in cat.bases:
    if b.itemType != itemType or b.reqLevel > maxReqLvl: continue
    var sc = float(b.reqLevel) * 1.2 + b.physDps * 0.5 + b.spirit * 2.5 + b.blockVal * 0.8
    if prefAttr == "int": sc += b.es * 0.6
    elif prefAttr == "dex": sc += b.evasion * 0.2
    else: sc += b.armour * 0.2
    if sc > bestScore:
      bestScore = sc
      best = b
  if best.name.len > 0: best.name else: itemType

proc priceRareWithNnue(slotKey, baseName: string, life, es, arm, ev, fR, cR, lR, chR, spirit, ms, mLvl, sLvl, dps, attrs: float): float =
  if not gNnue.loaded: return 6.0
  const SlotList = ["boots", "gloves", "helmet", "body", "belt", "ring", "amulet", "weapon", "offhand"]
  var feat: array[AdvFeatDim, float32]
  feat[0] = 0.82'f32
  feat[1] = float32(clamp(life / 150.0, 0.0, 1.0))
  feat[2] = float32(clamp(es / 400.0, 0.0, 1.0))
  feat[3] = float32(clamp(arm / 1000.0, 0.0, 1.0))
  feat[4] = float32(clamp(ev / 1000.0, 0.0, 1.0))
  feat[5] = float32(clamp(fR / 50.0, 0.0, 1.0))
  feat[6] = float32(clamp(cR / 50.0, 0.0, 1.0))
  feat[7] = float32(clamp(lR / 50.0, 0.0, 1.0))
  feat[8] = float32(clamp(chR / 40.0, 0.0, 1.0))
  feat[10] = float32(clamp((fR + cR + lR) / 150.0, 0.0, 1.0))
  feat[11] = float32(clamp(spirit / 100.0, 0.0, 1.0))
  feat[12] = float32(clamp(ms / 35.0, 0.0, 1.0))
  feat[13] = float32(clamp(mLvl / 5.0, 0.0, 1.0))
  feat[14] = float32(clamp(sLvl / 5.0, 0.0, 1.0))
  feat[15] = float32(clamp(dps / 500.0, 0.0, 1.0))
  feat[18] = float32(clamp(attrs / 100.0, 0.0, 1.0))
  feat[20] = 0.66'f32
  var si = 7
  for i, sn in SlotList:
    if sn == slotKey: si = i; break
  feat[21 + si] = 1.0'f32
  feat[31] = 0.90'f32
  let pr = evalItemPrice(gNnue, feat)
  discard baseName
  max(0.5, round(pr.estExalted, 1))

proc makeRareItem(slot, itemName, baseName: string, mods: seq[string], costEx: float): ItemSpec =
  var lines: seq[string] = @[
    "Rarity: RARE",
    itemName,
    baseName,
    "Item Level: 82",
    "Quality: 20",
    "Implicits: 0"
  ]
  for m in mods: lines.add(m)
  ItemSpec(
    slot: slot,
    name: itemName,
    base: baseName,
    isUnique: false,
    rawText: lines.join("\n"),
    costEx: costEx,
    costSource: if gNnue.loaded: "P2NN-v2" else: "fallback"
  )

proc buildGearSet(cat: Catalog, arch: ArchetypeDef, tier: string, maxLvl: int): seq[ItemSpec] =
  # Escalas realistas por faixa economica
  let (lifeV, resV, chaosV, msV, spV, lvlBonus, physPct, flatMin, flatMax, attrV, capPrice) =
    case tier
    of "budget": (65, 24, 0, 20, 30, 1, 65, 16, 30, 18, 4.5)
    of "mid": (92, 34, 18, 25, 45, 2, 115, 28, 52, 26, 22.0)
    else: (118, 42, 28, 30, 58, 4, 165, 42, 78, 34, 140.0)

  let wepBase = pickBestBase(cat, arch.weaponType, arch.prefAttr, maxLvl)
  var wepMods: seq[string] = @[]
  var wDps = 180.0
  var wMLvl = 0.0
  var wSLvl = 0.0
  var wSp = 0.0
  case arch.primaryKind
  of "minion":
    wMLvl = float(min(4, lvlBonus))
    wSp = float(spV)
    wepMods = @[
      "+" & $int(wSp) & " to Spirit",
      "+" & $int(wMLvl) & " to Level of all Minion Skills",
      "Allies in your Presence deal " & $(30 + lvlBonus * 12) & "% increased Damage"
    ]
  of "spell":
    wSLvl = float(min(4, lvlBonus))
    wepMods = @[
      "+" & $int(wSLvl) & " to Level of all Spell Skills",
      $(40 + lvlBonus * 18) & "% increased Spell Damage",
      $(12 + lvlBonus * 4) & "% increased Cast Speed"
    ]
  else:
    wDps = if tier == "budget": 210.0 elif tier == "mid": 330.0 else: 460.0
    wepMods = @[
      $physPct & "% increased Physical Damage",
      "Adds " & $flatMin & " to " & $flatMax & " Physical Damage",
      $(12 + lvlBonus * 3) & "% increased Attack Speed"
    ]
  let wCost = min(capPrice, priceRareWithNnue("weapon", wepBase, 0, 0, 0, 0, 0, 0, 0, 0, wSp, 0, wMLvl, wSLvl, wDps, 0))
  result.add(makeRareItem("Weapon 1", "Stockfish " & arch.weaponType, wepBase, wepMods, wCost))

  if arch.offhandType.len > 0:
    let offBase = pickBestBase(cat, arch.offhandType, arch.prefAttr, maxLvl)
    var offMods: seq[string] = @[]
    var oEs = 0.0
    var oSLvl = 0.0
    case arch.offhandType
    of "Focus":
      oEs = float(lifeV * 2)
      oSLvl = float(min(2, lvlBonus))
      offMods = @[
        "+" & $int(lifeV) & " to maximum Energy Shield",
        "+" & $resV & "% to Fire Resistance",
        "+" & $resV & "% to Cold Resistance"
      ]
      if arch.primaryKind == "spell":
        offMods.add("+" & $int(oSLvl) & " to Level of all Spell Skills")
    of "Quiver":
      offMods = @[
        "+" & $lifeV & " to maximum Life",
        $(20 + lvlBonus * 8) & "% increased Damage with Bow Skills",
        "+" & $attrV & " to Dexterity"
      ]
    else:
      offMods = @[
        "+" & $lifeV & " to maximum Life",
        "+" & $resV & "% to Fire Resistance",
        "+" & $resV & "% to Lightning Resistance"
      ]
    let oCost = min(capPrice, priceRareWithNnue("offhand", offBase, float(lifeV), oEs, 0, 0, float(resV), float(resV), 0, 0, 0, 0, 0, oSLvl, 0, float(attrV)))
    result.add(makeRareItem("Weapon 2", "Stockfish " & arch.offhandType, offBase, offMods, oCost))

  let helmBase = pickBestBase(cat, "Helmet", arch.prefAttr, maxLvl)
  var helmMods = @[
    "+" & $lifeV & " to maximum Life",
    "+" & $resV & "% to Fire Resistance",
    "+" & $resV & "% to Cold Resistance",
    "+" & $attrV & " to Strength"
  ]
  var hMLvl = 0.0
  if arch.primaryKind == "minion":
    hMLvl = float(min(2, lvlBonus))
    helmMods.add("+" & $int(hMLvl) & " to Level of all Minion Skills")
  if chaosV > 0: helmMods.add("+" & $chaosV & "% to Chaos Resistance")
  result.add(makeRareItem("Helmet", "Stockfish Crown", helmBase, helmMods, min(capPrice, priceRareWithNnue("helmet", helmBase, float(lifeV), 80, 0, 0, float(resV), float(resV), 0, float(chaosV), 0, 0, hMLvl, 0, 0, float(attrV)))))

  let bodyBase = pickBestBase(cat, "Body Armour", arch.prefAttr, maxLvl)
  var bodyMods = @[
    "+" & $lifeV & " to maximum Life",
    "+" & $spV & " to Spirit",
    "+" & $resV & "% to Fire Resistance",
    "+" & $resV & "% to Lightning Resistance"
  ]
  if arch.prefAttr == "int": bodyMods.add($(40 + lvlBonus * 15) & "% increased Energy Shield")
  elif arch.prefAttr == "str": bodyMods.add($(40 + lvlBonus * 15) & "% increased Armour")
  else: bodyMods.add($(40 + lvlBonus * 15) & "% increased Evasion Rating")
  if chaosV > 0: bodyMods.add("+" & $chaosV & "% to Chaos Resistance")
  result.add(makeRareItem("Body Armour", "Stockfish Plate", bodyBase, bodyMods, min(capPrice, priceRareWithNnue("body", bodyBase, float(lifeV), 150, 200, 200, float(resV), 0, float(resV), float(chaosV), float(spV), 0, 0, 0, 0, 0))))

  let gloveBase = pickBestBase(cat, "Gloves", arch.prefAttr, maxLvl)
  let gloveMods = @[
    "+" & $lifeV & " to maximum Life",
    "+" & $resV & "% to Cold Resistance",
    "+" & $resV & "% to Lightning Resistance",
    "+" & $attrV & " to Dexterity"
  ]
  result.add(makeRareItem("Gloves", "Stockfish Grips", gloveBase, gloveMods, min(capPrice, priceRareWithNnue("gloves", gloveBase, float(lifeV), 40, 0, 0, 0, float(resV), float(resV), 0, 0, 0, 0, 0, 0, float(attrV)))))

  let bootBase = pickBestBase(cat, "Boots", arch.prefAttr, maxLvl)
  let bootMods = @[
    $msV & "% increased Movement Speed",
    "+" & $lifeV & " to maximum Life",
    "+" & $resV & "% to Fire Resistance",
    "+" & $resV & "% to Cold Resistance"
  ]
  result.add(makeRareItem("Boots", "Stockfish Striders", bootBase, bootMods, min(capPrice, priceRareWithNnue("boots", bootBase, float(lifeV), 40, 0, 0, float(resV), float(resV), 0, 0, 0, float(msV), 0, 0, 0, 0))))

  let amuBase = pickBestBase(cat, "Amulet", arch.prefAttr, maxLvl)
  var amuMods = @[
    "+" & $lifeV & " to maximum Life",
    "+" & $spV & " to Spirit",
    "+" & $attrV & " to all Attributes"
  ]
  var aMLvl = 0.0
  var aSLvl = 0.0
  if arch.primaryKind == "minion":
    aMLvl = float(min(3, lvlBonus))
    amuMods.add("+" & $int(aMLvl) & " to Level of all Minion Skills")
  elif arch.primaryKind == "spell":
    aSLvl = float(min(3, lvlBonus))
    amuMods.add("+" & $int(aSLvl) & " to Level of all Spell Skills")
  result.add(makeRareItem("Amulet", "Stockfish Talisman", amuBase, amuMods, min(capPrice, priceRareWithNnue("amulet", amuBase, float(lifeV), 0, 0, 0, 0, 0, 0, 0, float(spV), 0, aMLvl, aSLvl, 0, float(attrV * 3)))))

  let ringBase = pickBestBase(cat, "Ring", arch.prefAttr, maxLvl)
  var r1Mods = @[
    "+" & $lifeV & " to maximum Life",
    "+" & $resV & "% to Fire Resistance",
    "+" & $resV & "% to Lightning Resistance",
    "+" & $attrV & " to Intelligence"
  ]
  var r2Mods = @[
    "+" & $lifeV & " to maximum Life",
    "+" & $resV & "% to Cold Resistance",
    "+" & $resV & "% to Lightning Resistance",
    "+" & $attrV & " to Strength"
  ]
  if chaosV > 0:
    r1Mods.add("+" & $chaosV & "% to Chaos Resistance")
    r2Mods.add("+" & $chaosV & "% to Chaos Resistance")
  elif tier == "budget":
    r1Mods.add("+15% to Chaos Resistance")
  let rCost = min(capPrice, priceRareWithNnue("ring", ringBase, float(lifeV), 0, 0, 0, float(resV), 0, float(resV), float(chaosV), 0, 0, 0, 0, 0, float(attrV)))
  result.add(makeRareItem("Ring 1", "Stockfish Band I", ringBase, r1Mods, rCost))
  result.add(makeRareItem("Ring 2", "Stockfish Band II", ringBase, r2Mods, rCost))

  let beltBase = pickBestBase(cat, "Belt", arch.prefAttr, maxLvl)
  var beltMods = @[
    "+" & $lifeV & " to maximum Life",
    "+" & $resV & "% to Fire Resistance",
    "+" & $resV & "% to Cold Resistance",
    "+" & $resV & "% to Lightning Resistance"
  ]
  if chaosV > 0: beltMods.add("+" & $chaosV & "% to Chaos Resistance")
  elif tier == "budget": beltMods.add("+15% to Chaos Resistance")
  result.add(makeRareItem("Belt", "Stockfish Cord", beltBase, beltMods, min(capPrice, priceRareWithNnue("belt", beltBase, float(lifeV), 0, 0, 0, float(resV), float(resV), float(resV), float(chaosV), 0, 0, 0, 0, 0, 0))))

proc sumCost(items: seq[ItemSpec]): float =
  for it in items: result += it.costEx
  result = round(result, 1)

proc lookupUniquePrice(u: UniqueInfo): tuple[cost: float, src: string] =
  let p = gNinjaPrices.getOrDefault(u.name.toLowerAscii(), 0.0)
  if p > 0.0:
    return (round(p, 1), "poe.ninja")
  # Fallback conservador baseado no nivel minimo (nao infla nem subestima demais)
  let est = if u.reqLevel >= 65: 45.0 elif u.reqLevel >= 40: 15.0 else: 6.0
  (est, "fallback")

# ==============================================================================
# Geracao de XML PoB2 + Avaliacao Headless Real
# ==============================================================================
proc buildPobXml(c: BuildCandidate, treeVersion: string): string =
  var nodeStrs: seq[string] = @[]
  for id in c.nodes: nodeStrs.add($id)

  var xml = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
  xml.add("<PathOfBuilding2>\n")
  xml.add("\t<Build level=\"" & $c.level & "\" targetVersion=\"0_1\" className=\"" & escXml(c.className) & "\" ascendClassName=\"" & escXml(c.ascName) & "\" mainSocketGroup=\"1\" viewMode=\"TREE\"/>\n")
  xml.add("\t<Tree activeSpec=\"1\">\n")
  xml.add("\t\t<Spec title=\"Stockfish\" treeVersion=\"" & escXml(treeVersion) & "\" classId=\"" & $c.classId & "\" ascendClassId=\"" & $c.ascId & "\" nodes=\"" & nodeStrs.join(",") & "\" masteryEffects=\"\">\n")
  xml.add("\t\t\t<Sockets/>\n")
  xml.add("\t\t</Spec>\n")
  xml.add("\t</Tree>\n")
  xml.add("\t<Skills activeSkillSet=\"1\" defaultGemLevel=\"normalMaximum\" showLegacyGems=\"false\" sortGemsByDPS=\"true\">\n")
  xml.add("\t\t<SkillSet id=\"1\" title=\"Main\">\n")
  xml.add("\t\t\t<Skill enabled=\"true\" mainActiveSkill=\"1\" label=\"Stockfish Main\">\n")
  let ml = min(20, c.mainSkill.maxLevel)
  xml.add("\t\t\t\t<Gem gemId=\"" & escXml(c.mainSkill.gemId) & "\" skillId=\"" & escXml(c.mainSkill.skillId) & "\" nameSpec=\"" & escXml(c.mainSkill.name) & "\" level=\"" & $ml & "\" quality=\"20\" enabled=\"true\" count=\"1\"/>\n")
  for sup in c.supports:
    let sl = min(20, sup.maxLevel)
    xml.add("\t\t\t\t<Gem gemId=\"" & escXml(sup.gemId) & "\" skillId=\"" & escXml(sup.skillId) & "\" nameSpec=\"" & escXml(sup.name) & "\" level=\"" & $sl & "\" quality=\"20\" enabled=\"true\" count=\"1\"/>\n")
  xml.add("\t\t\t</Skill>\n")
  xml.add("\t\t</SkillSet>\n")
  xml.add("\t</Skills>\n")
  xml.add("\t<Items activeItemSet=\"1\">\n")
  for i, it in c.items:
    xml.add("\t\t<Item id=\"" & $(i + 1) & "\">\n")
    xml.add(escXml(it.rawText) & "\n")
    xml.add("\t\t</Item>\n")
  xml.add("\t\t<ItemSet id=\"1\">\n")
  for i, it in c.items:
    xml.add("\t\t\t<Slot name=\"" & escXml(it.slot) & "\" itemId=\"" & $(i + 1) & "\"/>\n")
  xml.add("\t\t</ItemSet>\n")
  xml.add("\t</Items>\n")
  xml.add("\t<Config activeConfigSet=\"1\"><ConfigSet id=\"1\" title=\"Default\"/></Config>\n")
  xml.add("</PathOfBuilding2>\n")
  xml

proc computeEaseScore(c: BuildCandidate): float =
  var e = 42.0
  if c.mainSkill.isMinion: e += 30.0
  elif c.mainSkill.isTotem: e += 22.0
  elif c.mainSkill.isSpell and "aoe" in c.mainSkill.tags: e += 12.0
  elif c.mainSkill.isAttack and "projectile" in c.mainSkill.tags: e += 10.0
  if c.mainSkill.isChannel: e -= 14.0
  if c.mainSkill.isTrigger: e -= 6.0
  e += clamp((c.moveSpeedMod - 1.0) * 45.0, -6.0, 16.0)
  if c.chaosRes >= 20.0: e += 6.0
  if c.blockChance >= 20.0: e += 5.0
  if c.manaUnreserved >= 120.0: e += 5.0
  if c.spiritUnreserved >= 0.0: e += 4.0
  clamp(e, 5.0, 100.0)

proc evaluateInPob(host: var PobLuaHost, cat: Catalog, c: var BuildCandidate, cls: ClassInfo, asc: AscendInfo) =
  c.totalCostEx = sumCost(c.items)
  c.treeConnected = verifyTreeConnected(cat, cls, asc, c.nodes)
  c.xml = buildPobXml(c, cat.treeVersion)
  let t0 = epochTime()
  let req = $(%*{"xml": c.xml, "name": c.id})
  let rpc = host.dispatchCustomLuaRpc("sf_dispatch", "sf_eval_build", req)
  let ms = (epochTime() - t0) * 1000.0
  inc gBench.count
  gBench.timesMs.add(ms)
  if not rpc.ok:
    stderr.writeLine("EVAL_RPC_ERR " & c.id & ": " & rpc.error)
    c.evaluated = false
    c.valid = false
    return
  let j = parseJson(rpc.rawJson)
  if not j.getOrDefault("ok").getBool(false):
    stderr.writeLine("EVAL_LUA_ERR " & c.id & ": " & j.getOrDefault("error").getStr("?"))
    c.evaluated = false
    c.valid = false
    return

  c.evaluated = true
  c.effectiveDps = j.getOrDefault("effectiveDps").getFloat(0.0)
  c.dpsSource = j.getOrDefault("dpsSource").getStr("player")
  c.playerDps = j.getOrDefault("playerDps").getFloat(0.0)
  c.minionDps = j.getOrDefault("minionDps").getFloat(0.0)
  c.activeMinions = int(j.getOrDefault("activeMinions").getFloat(0.0))
  c.totalEhp = j.getOrDefault("totalEhp").getFloat(0.0)
  c.life = j.getOrDefault("life").getFloat(0.0)
  c.es = j.getOrDefault("es").getFloat(0.0)
  c.armour = j.getOrDefault("armour").getFloat(0.0)
  c.evasion = j.getOrDefault("evasion").getFloat(0.0)
  c.blockChance = j.getOrDefault("blockChance").getFloat(0.0)
  c.maxHitPhys = j.getOrDefault("maxHitPhys").getFloat(0.0)
  c.maxHitFire = j.getOrDefault("maxHitFire").getFloat(0.0)
  c.maxHitCold = j.getOrDefault("maxHitCold").getFloat(0.0)
  c.maxHitLight = j.getOrDefault("maxHitLight").getFloat(0.0)
  c.maxHitChaos = j.getOrDefault("maxHitChaos").getFloat(0.0)
  c.fireRes = j.getOrDefault("fireRes").getFloat(0.0)
  c.coldRes = j.getOrDefault("coldRes").getFloat(0.0)
  c.lightRes = j.getOrDefault("lightRes").getFloat(0.0)
  c.chaosRes = j.getOrDefault("chaosRes").getFloat(0.0)
  c.spirit = j.getOrDefault("spirit").getFloat(0.0)
  c.spiritUnreserved = j.getOrDefault("spiritUnreserved").getFloat(0.0)
  c.mana = j.getOrDefault("mana").getFloat(0.0)
  c.manaUnreserved = j.getOrDefault("manaUnreserved").getFloat(0.0)
  c.strVal = j.getOrDefault("str").getFloat(0.0)
  c.dexVal = j.getOrDefault("dex").getFloat(0.0)
  c.intVal = j.getOrDefault("int").getFloat(0.0)
  c.moveSpeedMod = j.getOrDefault("moveSpeedMod").getFloat(1.0)
  c.averageDamage = j.getOrDefault("averageDamage").getFloat(0.0)
  c.speed = j.getOrDefault("speed").getFloat(0.0)
  c.critChance = j.getOrDefault("critChance").getFloat(0.0)
  c.critMultiplier = j.getOrDefault("critMultiplier").getFloat(0.0)
  c.physDmgReduction = j.getOrDefault("physDmgReduction").getFloat(0.0)
  c.evadeChance = j.getOrDefault("evadeChance").getFloat(0.0)
  c.lifeRegen = j.getOrDefault("lifeRegen").getFloat(0.0)
  c.esRecharge = j.getOrDefault("esRecharge").getFloat(0.0)
  c.exportCode = j.getOrDefault("exportCode").getStr("")
  c.activeSupports.setLen(0)
  let asArr = j.getOrDefault("activeSupports")
  if asArr != nil and asArr.kind == JArray:
    for it in asArr:
      c.activeSupports.add(it.getStr(""))
  c.easeScore = computeEaseScore(c)
  c.valid = c.treeConnected and c.effectiveDps > 0.0 and c.totalEhp > 0.0 and
            c.fireRes >= 75.0 and c.coldRes >= 75.0 and c.lightRes >= 75.0 and
            c.spiritUnreserved >= 0.0

# ==============================================================================
# Funcoes Objetivo dos 5 Campeoes
# ==============================================================================
proc scoreDamage(c: BuildCandidate): float =
  if not c.valid: return -1.0
  let floorOk = if c.totalEhp >= 5500.0 and (c.life + c.es) >= 1800.0: 1.0 else: 0.35
  c.effectiveDps * floorOk

proc scoreDefense(c: BuildCandidate, minDpsFloor: float): float =
  if not c.valid: return -1.0
  let minEleHit = min(c.maxHitPhys, min(c.maxHitFire, min(c.maxHitCold, c.maxHitLight)))
  let raw = c.totalEhp + 2.5 * minEleHit + c.maxHitChaos + max(0.0, c.chaosRes) * 80.0 + float(c.activeSupports.len) * 20.0
  if c.effectiveDps < minDpsFloor:
    return raw * 0.15
  raw

proc scoreEasy(c: BuildCandidate): float =
  if not c.valid: return -1.0
  let viableBonus = if c.effectiveDps >= 2000.0 and c.totalEhp >= 5000.0: 1.0 else: 0.25
  (c.easeScore * 1000.0 + float(c.activeSupports.len) * 50.0 + ln(1.0 + max(0.0, c.effectiveDps)) * 35.0 + ln(1.0 + max(0.0, c.totalEhp)) * 55.0) * viableBonus

proc scoreBudget(c: BuildCandidate, budgetEx: float): float =
  if not c.valid or c.totalCostEx > budgetEx: return -1.0
  sqrt(max(1.0, c.effectiveDps) * max(1.0, c.totalEhp)) / (1.0 + c.totalCostEx * 0.05)

proc pickChampions(allCands: seq[BuildCandidate], budgetEx: float): array[5, tuple[label, key: string, c: BuildCandidate]] =
  var validList: seq[BuildCandidate] = @[]
  for c in allCands:
    if c.valid: validList.add(c)
  if validList.len == 0:
    # Fallback defensivo: pegar ao menos avaliados com DPS > 0
    for c in allCands:
      if c.evaluated and c.effectiveDps > 0.0: validList.add(c)
  if validList.len == 0:
    for i in 0 ..< min(6, allCands.len):
      let d = allCands[i]
      stderr.writeLine(fmt"DIAG {d.id}: eval={d.evaluated} dps={d.effectiveDps:.1f} ehp={d.totalEhp:.1f} res={d.fireRes:.0f}/{d.coldRes:.0f}/{d.lightRes:.0f} nodes={d.nodes.len} conn={d.treeConnected} skill={d.mainSkill.name}")
    raise newException(IOError, "Nenhum candidato valido foi produzido pelo PoB2")

  var maxDps = 0.0
  for c in validList:
    if c.effectiveDps > maxDps: maxDps = c.effectiveDps
  let dpsFloor = max(1500.0, maxDps * 0.12)

  var bestDmg = validList[0]
  var bestDef = validList[0]
  var bestEasy = validList[0]
  var bestBud = validList[0]
  var hasBud = false

  for c in validList:
    if scoreDamage(c) > scoreDamage(bestDmg): bestDmg = c
    if scoreDefense(c, dpsFloor) > scoreDefense(bestDef, dpsFloor): bestDef = c
    if scoreEasy(c) > scoreEasy(bestEasy): bestEasy = c
    if c.totalCostEx <= budgetEx:
      if not hasBud or scoreBudget(c, budgetEx) > scoreBudget(bestBud, budgetEx):
        bestBud = c
        hasBud = true
  if not hasBud:
    # Pega o mais barato valido
    for c in validList:
      if c.totalCostEx < bestBud.totalCostEx:
        bestBud = c

  # Overall: normalizado em log(DPS), log(DEF), ease, budgetEff
  var minLD = 1e9; var maxLD = -1e9
  var minLF = 1e9; var maxLF = -1e9
  var minE = 1e9; var maxE = -1e9
  var minB = 1e9; var maxB = -1e9
  for c in validList:
    let ld = ln(1.0 + max(0.0, c.effectiveDps))
    let lf = ln(1.0 + max(0.0, c.totalEhp + 2.0 * c.maxHitPhys))
    let be = sqrt(max(1.0, c.effectiveDps) * max(1.0, c.totalEhp)) / (1.0 + c.totalCostEx * 0.05)
    minLD = min(minLD, ld); maxLD = max(maxLD, ld)
    minLF = min(minLF, lf); maxLF = max(maxLF, lf)
    minE = min(minE, c.easeScore); maxE = max(maxE, c.easeScore)
    minB = min(minB, be); maxB = max(maxB, be)
  let rLD = max(1e-6, maxLD - minLD)
  let rLF = max(1e-6, maxLF - minLF)
  let rE = max(1e-6, maxE - minE)
  let rB = max(1e-6, maxB - minB)

  var bestOverall = validList[0]
  var bestOvSc = -1e9
  let overallDpsFloor = maxDps * 0.22
  var hasBalanced = false
  for c in validList:
    if c.effectiveDps >= overallDpsFloor:
      hasBalanced = true
      break
  for c in validList:
    if hasBalanced and c.effectiveDps < overallDpsFloor: continue
    let ld = (ln(1.0 + max(0.0, c.effectiveDps)) - minLD) / rLD
    let lf = (ln(1.0 + max(0.0, c.totalEhp + 2.0 * c.maxHitPhys)) - minLF) / rLF
    let es = (c.easeScore - minE) / rE
    let be = ((sqrt(max(1.0, c.effectiveDps) * max(1.0, c.totalEhp)) / (1.0 + c.totalCostEx * 0.05)) - minB) / rB
    let sc = 0.44 * ld + 0.28 * lf + 0.14 * es + 0.14 * be + 0.005 * float(c.activeSupports.len)
    if sc > bestOvSc:
      bestOvSc = sc
      bestOverall = c

  [
    ("Melhor Base de Dano", "best_damage", bestDmg),
    ("Melhor Defesa", "best_defense", bestDef),
    ("Mais Facil de Jogar", "easiest_play", bestEasy),
    ("Melhor Preco (Custo-Beneficio)", "best_budget", bestBud),
    ("Melhor Geral", "best_overall", bestOverall)
  ]

# ==============================================================================
# Mutacoes Fase 2 (Suportes + Uniques reais do PoB2)
# ==============================================================================
proc refineCandidate(
  host: var PobLuaHost,
  cat: Catalog,
  arch: ArchetypeDef,
  cls: ClassInfo,
  asc: AscendInfo,
  baseCand: BuildCandidate,
  profileKey: string,
  budgetEx: float,
  dpsFloor: float,
  maxMut: int
): seq[BuildCandidate] =
  var cur = baseCand
  let supPool = candidateSupports(cat, cur.mainSkill, arch.primaryKind, 24)
  var evals = 0

  proc evalScore(c: BuildCandidate): float =
    case profileKey
    of "best_damage": scoreDamage(c)
    of "best_defense": scoreDefense(c, dpsFloor)
    of "easiest_play": scoreEasy(c)
    of "best_budget": scoreBudget(c, budgetEx)
    else:
      if not c.valid: -1.0
      else:
        0.55 * ln(1.0 + c.effectiveDps) + 0.45 * ln(1.0 + c.totalEhp)

  var curSc = evalScore(cur)

  # 0. Garantir 5/5 suportes realmente ATIVOS no PoB2 antes das mutacoes de DPS/Uniques
  let fullSupPool = candidateSupports(cat, cur.mainSkill, arch.primaryKind, 60)
  proc isSupActiveInPob(c: BuildCandidate, supName: string): bool =
    let low = supName.toLowerAscii().strip()
    for a in c.activeSupports:
      let al = a.toLowerAscii().strip()
      if al == low or low in al or al in low:
        return true
    false

  for slotIdx in 0 ..< min(5, cur.supports.len):
    if isSupActiveInPob(cur, cur.supports[slotIdx].name): continue
    var replaced = false
    for candSup in fullSupPool:
      if evals >= maxMut + 12: break
      var dup = false
      let cFam = supportFamilyBase(candSup)
      for es in cur.supports:
        if es.skillId == candSup.skillId or supportFamilyBase(es) == cFam: dup = true; break
      if dup: continue
      var trial = cur
      trial.id = profileKey & "_act_" & $evals
      trial.supports[slotIdx] = candSup
      evaluateInPob(host, cat, trial, cls, asc)
      inc evals
      result.add(trial)
      if trial.valid and trial.activeSupports.len > cur.activeSupports.len and isSupActiveInPob(trial, candSup.name):
        cur = trial
        curSc = evalScore(trial)
        replaced = true
        break
    discard replaced

  # 1. Troca gulosa de suportes reais (somente aceita se continuar ativo no PoB2)
  for slotIdx in 0 ..< min(5, cur.supports.len):
    if evals >= maxMut + 12: break
    for candSup in supPool:
      if evals >= maxMut + 12: break
      var dup = false
      let cFam = supportFamilyBase(candSup)
      for es in cur.supports:
        if es.skillId == candSup.skillId or supportFamilyBase(es) == cFam: dup = true; break
      if dup: continue
      var trial = cur
      trial.id = profileKey & "_sup_" & $evals
      trial.supports[slotIdx] = candSup
      evaluateInPob(host, cat, trial, cls, asc)
      inc evals
      result.add(trial)
      let tsc = evalScore(trial)
      if trial.activeSupports.len >= cur.activeSupports.len and tsc > curSc * 1.005:
        cur = trial
        curSc = tsc
        break

  # 2. Teste de Uniques reais do PoB2 (com preco poe.ninja / fallback)
  for u in cat.uniques:
    if evals >= maxMut: break
    let isMatch = (u.slot == "Amulet") or (u.slot == "Belt") or (u.slot == "Ring 1") or
                  (u.slot == "Helmet") or (u.slot == "Body Armour") or
                  (u.itemType == arch.weaponType) or (u.itemType == arch.offhandType)
    if not isMatch or u.reqLevel > cur.level: continue
    let (uCost, uSrc) = lookupUniquePrice(u)
    if profileKey == "best_budget" and uCost > budgetEx * 0.55: continue
    var slotPos = -1
    for i, it in cur.items:
      if it.slot == u.slot and not it.isUnique:
        slotPos = i
        break
    if slotPos < 0: continue
    var trial = cur
    trial.id = profileKey & "_uni_" & $evals
    trial.items[slotPos] = ItemSpec(
      slot: u.slot,
      name: u.name,
      base: u.base,
      isUnique: true,
      rawText: u.raw,
      costEx: uCost,
      costSource: uSrc
    )
    evaluateInPob(host, cat, trial, cls, asc)
    inc evals
    result.add(trial)
    let tsc = evalScore(trial)
    if tsc > curSc * 1.01:
      cur = trial
      curSc = tsc

# ==============================================================================
# CLI e Main
# ==============================================================================
proc loadAnointDb(repoRoot: string): AnointDb =
  result.recipes = initTable[string, seq[int]]()
  let fp = repoRoot / "renderer" / "public" / "data" / "anoints.json"
  if not fileExists(fp): return
  try:
    let j = parseJson(readFile(fp))
    let oils = j.getOrDefault("oils")
    if oils != nil and oils.kind == JArray:
      for o in oils:
        result.oils.add(AnointOil(
          id: o.getOrDefault("id").getStr(""),
          en: o.getOrDefault("en").getStr(""),
          pt: o.getOrDefault("pt").getStr(o.getOrDefault("en").getStr(""))
        ))
    let mp = j.getOrDefault("map")
    if mp != nil and mp.kind == JObject:
      for k, v in mp:
        if v.kind == JArray:
          var idxs: seq[int] = @[]
          for el in v: idxs.add(el.getInt(0))
          result.recipes[k.toLowerAscii().strip()] = idxs
  except CatchableError:
    discard

proc loadAugmentsDb(repoRoot: string): seq[AugmentRec] =
  let fp = repoRoot / "renderer" / "public" / "data" / "augments.json"
  if not fileExists(fp): return
  try:
    let j = parseJson(readFile(fp))
    if j.kind != JArray: return
    for a in j:
      let nm = a.getOrDefault("name").getStr("").strip()
      let kd = a.getOrDefault("kind").getStr("").strip()
      if nm.len == 0: continue
      var effs: seq[string] = @[]
      let efArr = a.getOrDefault("effects")
      if efArr != nil and efArr.kind == JArray:
        for ef in efArr:
          var cats: seq[string] = @[]
          let cArr = ef.getOrDefault("cats")
          if cArr != nil and cArr.kind == JArray:
            for ci in 0 ..< min(3, cArr.len): cats.add(cArr[ci].getStr(""))
          let tx = ef.getOrDefault("text").getStr("").replace("\n", " ").strip()
          if tx.len > 0: effs.add("[" & cats.join("/") & "] " & tx)
      if effs.len > 0:
        result.add(AugmentRec(name: nm, kind: kd, summary: effs.join("; ")))
  except CatchableError:
    discard

proc exportFullGameDb(cat: Catalog, anoints: AnointDb, augs: seq[AugmentRec], repoRoot, outPath: string) =
  let parent = parentDir(outPath)
  if parent.len > 0: createDir(parent)

  var notableArr = newJArray()
  var ascArr = newJArray()
  var keystonesArr = newJArray()
  for _, tn in cat.nodesById:
    if tn.nodeType in ["ClassStart", "AscendClassStart", "Mastery", "OnlyImage"]: continue
    if tn.name.len == 0 or tn.sd.len == 0: continue
    var sdArr = newJArray()
    for s in tn.sd: sdArr.add(%s)
    if tn.ascendancyName.len > 0:
      ascArr.add(%*{"id": tn.id, "name": tn.name, "ascendancy": tn.ascendancyName, "isNotable": tn.isNotable, "sd": sdArr})
    elif tn.isKeystone:
      keystonesArr.add(%*{"id": tn.id, "name": tn.name, "sd": sdArr})
    elif tn.isNotable:
      let rKey = "allocates " & tn.name.toLowerAscii().strip()
      var oilsPt = newJArray()
      if anoints.recipes.hasKey(rKey):
        for oi in anoints.recipes[rKey]:
          if oi >= 0 and oi < anoints.oils.len:
            oilsPt.add(%anoints.oils[oi].pt)
      notableArr.add(%*{"id": tn.id, "name": tn.name, "sd": sdArr, "anointOilsPt": oilsPt})

  var skillsArr = newJArray()
  for s in cat.activeSkills:
    skillsArr.add(%*{
      "name": s.name, "gemId": s.gemId, "skillId": s.skillId,
      "gemType": s.gemType, "tagString": s.tagString,
      "reqStr": s.reqStr, "reqDex": s.reqDex, "reqInt": s.reqInt,
      "isMinion": s.isMinion, "isSpell": s.isSpell, "isAttack": s.isAttack,
      "isTotem": s.isTotem, "isChannel": s.isChannel
    })

  var supsArr = newJArray()
  for sg in cat.supportGems:
    supsArr.add(%*{"name": sg.name, "gemId": sg.gemId, "skillId": sg.skillId, "tagString": sg.tagString})

  var uniquesArr = newJArray()
  for u in cat.uniques:
    uniquesArr.add(%*{"name": u.name, "base": u.base, "type": u.itemType, "slot": u.slot, "reqLevel": u.reqLevel})

  var basesSummary = newJArray()
  var seenBase = initHashSet[string]()
  for b in cat.bases:
    let k = b.itemType & "|" & b.name
    if k in seenBase: continue
    seenBase.incl(k)
    basesSummary.add(%*{"name": b.name, "type": b.itemType, "reqLevel": b.reqLevel, "armour": b.armour, "evasion": b.evasion, "es": b.es, "spirit": b.spirit, "physDps": b.physDps})

  var craftFilesCount = 0
  let craftDir = repoRoot / "renderer" / "public" / "data" / "craft"
  if dirExists(craftDir):
    for kind, path in walkDir(craftDir):
      if kind == pcFile and path.endsWith(".json"): inc craftFilesCount

  var itemCatUniques = 0
  var itemCatMods = 0
  let icPath = repoRoot / "renderer" / "public" / "data" / "item-catalog.json"
  if fileExists(icPath):
    try:
      let ic = parseJson(readFile(icPath))
      if ic.hasKey("uniques") and ic["uniques"].kind == JObject: itemCatUniques = ic["uniques"].len
      if ic.hasKey("mods") and ic["mods"].kind == JObject: itemCatMods = ic["mods"].len
    except CatchableError: discard

  var gemCatCount = 0
  let gcPath = repoRoot / "renderer" / "public" / "data" / "gem-catalog.json"
  if fileExists(gcPath):
    try:
      let gc = parseJson(readFile(gcPath))
      if gc.hasKey("gems") and gc["gems"].kind == JObject: gemCatCount = gc["gems"].len
    except CatchableError: discard

  let db = %*{
    "schemaVersion": 1,
    "treeVersion": cat.treeVersion,
    "counts": {
      "classes": cat.classes.len,
      "treeNodesTotal": cat.nodesById.len,
      "notables": notableArr.len,
      "keystones": keystonesArr.len,
      "ascendancyNodes": ascArr.len,
      "activeSkills": skillsArr.len,
      "supportGems": supsArr.len,
      "bases": basesSummary.len,
      "pobUniques": uniquesArr.len,
      "anointOils": anoints.oils.len,
      "anointRecipes": anoints.recipes.len,
      "augments": augs.len,
      "itemCatalogUniques": itemCatUniques,
      "itemCatalogMods": itemCatMods,
      "gemCatalogEntries": gemCatCount,
      "craftFiles": craftFilesCount
    },
    "notables": notableArr,
    "keystones": keystonesArr,
    "ascendancyNodes": ascArr,
    "activeSkills": skillsArr,
    "supportGems": supsArr,
    "bases": basesSummary,
    "uniques": uniquesArr
  }
  writeFile(outPath, $db)

proc pickRecommendedAnoint(cat: Catalog, anoints: AnointDb, arch: ArchetypeDef, profileKey: string, allocNodes: seq[int]): JsonNode =
  var allocSet = initHashSet[int]()
  for id in allocNodes: allocSet.incl(id)
  let prof = case profileKey
    of "best_damage": "damage"
    of "best_defense": "defense"
    of "easiest_play": "easy"
    of "best_budget": "budget"
    else: "overall"
  var bestScore = -1e9
  var bestNode: TreeNode
  var bestOils: seq[string] = @[]
  for _, tn in cat.nodesById:
    if not tn.isNotable or tn.ascendancyName.len > 0 or tn.id in allocSet: continue
    let rKey = "allocates " & tn.name.toLowerAscii().strip()
    if not anoints.recipes.hasKey(rKey): continue
    let sc = scorePassiveNode(tn, arch, prof)
    if sc > bestScore:
      bestScore = sc
      bestNode = tn
      bestOils.setLen(0)
      for oi in anoints.recipes[rKey]:
        if oi >= 0 and oi < anoints.oils.len:
          bestOils.add(anoints.oils[oi].pt)
  if bestNode.name.len == 0:
    return newJNull()
  var sdArr = newJArray()
  for s in bestNode.sd: sdArr.add(%s)
  var oilsArr = newJArray()
  for o in bestOils: oilsArr.add(%o)
  %*{"notable": bestNode.name, "sd": sdArr, "oilsPt": oilsArr}

proc pickRecommendedAugments(augs: seq[AugmentRec], c: BuildCandidate, arch: ArchetypeDef): JsonNode =
  result = newJArray()
  var targets: seq[string] = @[]
  if c.chaosRes < 60.0: targets.add("tacati")
  if arch.primaryKind in ["melee", "monk", "bow", "crossbow"]: targets.add("iron rune")
  else: targets.add("body rune")
  if c.fireRes < 90.0: targets.add("desert rune")
  targets.add("glacial rune")
  targets.add("storm rune")
  targets.add("mind rune")
  var added = initHashSet[string]()
  for t in targets:
    if result.len >= 3: break
    for a in augs:
      if a.name in added: continue
      if t in a.name.toLowerAscii():
        added.incl(a.name)
        result.add(%*{"name": a.name, "kind": a.kind, "summary": a.summary})
        break

proc topAllocatedNotables(cat: Catalog, arch: ArchetypeDef, profileKey: string, nodes: seq[int]): JsonNode =
  result = newJArray()
  let prof = case profileKey
    of "best_damage": "damage"
    of "best_defense": "defense"
    of "easiest_play": "easy"
    of "best_budget": "budget"
    else: "overall"
  var list: seq[tuple[tn: TreeNode, sc: float]] = @[]
  for id in nodes:
    if not cat.nodesById.hasKey(id): continue
    let tn = cat.nodesById[id]
    if tn.isNotable or tn.isKeystone or tn.ascendancyName.len > 0:
      if tn.name.len > 0 and tn.sd.len > 0:
        let bonus = if tn.ascendancyName.len > 0: 6.0 else: 0.0
        list.add((tn, scorePassiveNode(tn, arch, prof) + bonus))
  list.sort(proc(a, b: tuple[tn: TreeNode, sc: float]): int = cmp(b.sc, a.sc))
  for i in 0 ..< min(6, list.len):
    var sdArr = newJArray()
    for s in list[i].tn.sd: sdArr.add(%s)
    result.add(%*{"name": list[i].tn.name, "ascendancy": list[i].tn.ascendancyName, "sd": sdArr})

proc explainChampionPt(
  label, key: string,
  c: BuildCandidate,
  arch: ArchetypeDef,
  topNotables, recAnoint, recAugs: JsonNode
): string =
  let whyWin = case key
    of "best_damage": "Venceu em **Base de Dano** por atingir o maior DPS real validado no PoB2 (" & $int(round(c.effectiveDps)) & " DPS) mantendo piso de sobrevivência e resistências elementais travadas em 75%."
    of "best_defense": "Venceu em **Defesa** por maximizar EHP (" & $int(round(c.totalEhp)) & "), Max Hit físico (" & $int(round(c.maxHitPhys)) & ") e elemental (" & $int(round(min(c.maxHitFire, min(c.maxHitCold, c.maxHitLight)))) & ") com resistências fechadas."
    of "easiest_play": "Venceu em **Facilidade de Jogo** (Ease " & fmt"{c.easeScore:.1f}" & "/100) combinando gameplay à distância/limpa, mobilidade, folga de mana/spirit e sobrevivência consistente."
    of "best_budget": "Venceu em **Melhor Preço** entregando " & $int(round(c.effectiveDps)) & " DPS e " & $int(round(c.totalEhp)) & " EHP por **" & fmt"{c.totalCostEx:.1f}" & " Ex** (dentro do teto configurado)."
    else: "Venceu em **Melhor Geral** pelo melhor equilíbrio normalizado entre DPS (" & $int(round(c.effectiveDps)) & "), EHP (" & $int(round(c.totalEhp)) & "), facilidade (" & fmt"{c.easeScore:.1f}" & ") e eficiência por Exalted."

  var s = "### " & label & " — " & c.className & " / " & c.ascName & " (`" & c.mainSkill.name & "`)\n\n"
  s.add("- **Por que venceu:** " & whyWin & "\n")
  s.add("- **Motor de Dano (PoB2 `1.0`):** Hit médio `" & $int(round(c.averageDamage)) & "` · Velocidade `" & fmt"{c.speed:.2f}/s`" &
        " · Crítico `" & fmt"{c.critChance:.1f}%" & "` (`" & $int(round(c.critMultiplier * 100.0)) & "%` multi)" &
        " · **DPS efetivo `" & fmt"{c.effectiveDps:.1f}" & "`** (fonte: `" & c.dpsSource & "`).\n")
  s.add("- **Suportes ativos (" & $c.activeSupports.len & "/" & $c.supports.len & " validados pelo PoB2 e taticamente coerentes):** " & c.activeSupports.join(", ") & ".\n")
  var nbStrs: seq[string] = @[]
  for nb in topNotables:
    let nm = nb["name"].getStr("")
    let asc = nb["ascendancy"].getStr("")
    let sd0 = if nb["sd"].len > 0: nb["sd"][0].getStr("") else: ""
    nbStrs.add(nm & (if asc.len > 0: " [" & asc & "]" else: "") & (if sd0.len > 0: " (" & sd0 & ")" else: ""))
  if nbStrs.len > 0:
    s.add("- **Principais Nótaveis/Ascendência na árvore (`" & $c.nodes.len & "` pts conectados):** " & nbStrs.join("; ") & ".\n")
  s.add("- **Arquitetura Defensiva:** Vida `" & $int(round(c.life)) & "` · ES `" & $int(round(c.es)) & "` · Armour `" & $int(round(c.armour)) & "` (DR Fís. `" & $int(round(c.physDmgReduction)) & "%`)" &
        " · Evasion `" & $int(round(c.evasion)) & "` (`" & $int(round(c.evadeChance)) & "%` evade) · Block `" & $int(round(c.blockChance)) & "%`" &
        " · Regen `" & $int(round(c.lifeRegen)) & "/s`" &
        " · Res `" & $int(round(c.fireRes)) & "/" & $int(round(c.coldRes)) & "/" & $int(round(c.lightRes)) & "/" & $int(round(c.chaosRes)) & "`" &
        " · Max Hit P/F/C/L/Ch: `" & $int(round(c.maxHitPhys)) & "/" & $int(round(c.maxHitFire)) & "/" & $int(round(c.maxHitCold)) & "/" & $int(round(c.maxHitLight)) & "/" & $int(round(c.maxHitChaos)) & "`.\n")
  if recAnoint != nil and recAnoint.kind == JObject:
    var oList: seq[string] = @[]
    for o in recAnoint["oilsPt"]: oList.add(o.getStr(""))
    s.add("- **Anoint recomendado no Amuleto:** **" & recAnoint["notable"].getStr("") & "** (" & oList.join(" + ") & ").\n")
  if recAugs != nil and recAugs.kind == JArray and recAugs.len > 0:
    var aList: seq[string] = @[]
    for a in recAugs: aList.add(a["name"].getStr(""))
    s.add("- **Runas / Soul Cores sugeridos:** " & aList.join(", ") & ".\n")
  let playstyle = case arch.primaryKind
    of "minion": "estilo invocador: deixe os lacaios atacarem enquanto posiciona e desvia."
    of "spell": "caster à distância: foque em posicionamento e área de efeito."
    of "bow": "ataque à distância com boa mobilidade para kiting seguro."
    of "crossbow": "controle de área à distância com explosões de granada/munição."
    of "melee": "combate corpo a corpo de alto impacto exigindo leitura de telegraphs."
    else: "híbrido ágil de médio/curto alcance."
  s.add("- **Como jogar & Custo:** " & playstyle & " Custo estimado: **`" & fmt"{c.totalCostEx:.1f} Ex`**" & ".\n")
  s

proc parseArgs(): BuilderConfig =
  result.outDir = getCurrentDir() / "trabalho" / "stockfish_builds"
  result.repoRoot = getCurrentDir()
  result.exportDbPath = getCurrentDir() / "nim" / "data" / "poe2_full_game_db.json"
  result.league = "Standard"
  result.budgetEx = 50.0
  result.level = 90
  result.maxTreePoints = 95
  result.iters = 25
  result.offline = false
  result.seed = 20261221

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
      of "offline": result.offline = true
      of "out": (if p.val.len > 0: result.outDir = p.val else: pending = "out")
      of "repo-root": (if p.val.len > 0: result.repoRoot = p.val else: pending = "repo-root")
      of "export-db": (if p.val.len > 0: result.exportDbPath = p.val else: pending = "export-db")
      of "league": (if p.val.len > 0: result.league = p.val else: pending = "league")
      of "budget-ex": (if p.val.len > 0: result.budgetEx = parseFloat(p.val) else: pending = "budget-ex")
      of "level": (if p.val.len > 0: result.level = parseInt(p.val) else: pending = "level")
      of "points": (if p.val.len > 0: result.maxTreePoints = parseInt(p.val) else: pending = "points")
      of "iters": (if p.val.len > 0: result.iters = parseInt(p.val) else: pending = "iters")
      of "seed": (if p.val.len > 0: result.seed = parseBiggestInt(p.val).int64 else: pending = "seed")
      else: discard
    of cmdArgument:
      case pending
      of "out": result.outDir = p.key
      of "repo-root": result.repoRoot = p.key
      of "export-db": result.exportDbPath = p.key
      of "league": result.league = p.key
      of "budget-ex": result.budgetEx = parseFloat(p.key)
      of "level": result.level = parseInt(p.key)
      of "points": result.maxTreePoints = parseInt(p.key)
      of "iters": result.iters = parseInt(p.key)
      of "seed": result.seed = parseBiggestInt(p.key).int64
      else: discard
      pending = ""

proc main() =
  let cfg = parseArgs()
  if cfg.showHelp:
    echo """stockfish_builder (Nim 2.4+ puro, --mm:orc, 0% GPU, 0 chamadas GGG)

Uso:
  stockfish_builder.exe [--repo-root DIR] [--out DIR] [--league NAME]
                        [--budget-ex 50] [--level 90] [--points 95]
                        [--iters 25] [--offline] [--seed S]"""
    quit(0)

  let tStart = epochTime()
  createDir(cfg.outDir)

  # 1. NNUE de preco (P2NN v2)
  let nnuePath = cfg.repoRoot / "nim" / "data" / "poe2_nnue.poe2nn"
  if fileExists(nnuePath):
    gNnue = loadAdvisorNnue(nnuePath)

  # 2. Precos poe.ninja (0 chamadas GGG)
  fetchNinjaPrices(cfg.league, cfg.offline)

  # 3. Boot PoB2 headless local (usa singleton gPobLuaHost para habilitar cbDeflate!)
  let pobInfo = findPob2Installation()
  if not pobInfo.installed:
    stderr.writeLine("ERRO: Path of Building Community (PoE2) nao encontrado nesta maquina.")
    quit(1)

  if not bootPobLuaHost(gPobLuaHost, pobInfo.pobDir, cfg.repoRoot):
    stderr.writeLine("ERRO bootPobLuaHost: " & gPobLuaHost.lastError)
    quit(1)
  defer: shutdownPobLuaHost(gPobLuaHost)

  let luaBridge = cfg.repoRoot / "nim" / "tools" / "stockfish_pob_bridge.lua"
  if not loadCustomLuaScript(gPobLuaHost, luaBridge):
    stderr.writeLine("ERRO loadCustomLuaScript: " & gPobLuaHost.lastError)
    quit(1)

  let tCat0 = epochTime()
  let cat = loadCatalog(gPobLuaHost)
  let anoints = loadAnointDb(cfg.repoRoot)
  let augs = loadAugmentsDb(cfg.repoRoot)
  if cfg.exportDbPath.len > 0:
    exportFullGameDb(cat, anoints, augs, cfg.repoRoot, cfg.exportDbPath)
  let tCat = epochTime() - tCat0
  let dbBytes = if cfg.exportDbPath.len > 0 and fileExists(cfg.exportDbPath): getFileSize(cfg.exportDbPath) else: 0'i64
  echo fmt"CATALOG_OK treeVersion={cat.treeVersion} classes={cat.classes.len} nodes={cat.nodesById.len} activeSkills={cat.activeSkills.len} supports={cat.supportGems.len} bases={cat.bases.len} uniques={cat.uniques.len} anoints={anoints.recipes.len} augs={augs.len} db_bytes={dbBytes} t_cat_s={tCat:.2f}"
  echo fmt"PRICES_OK ninja_loaded={gNinjaLoaded} ninja_entries={gNinjaPrices.len} nnue_loaded={gNnue.loaded} ggg_egress=0"

  # 4. Fase 1: Torneio de arquétipos x perfis
  let tP1_0 = epochTime()
  let archs = defaultArchetypes()
  var archMap = initTable[string, tuple[arch: ArchetypeDef, cls: ClassInfo, asc: AscendInfo]]()
  var allCands: seq[BuildCandidate] = @[]

  const Profiles = [
    ("damage", "endgame"),
    ("defense", "endgame"),
    ("easy", "mid"),
    ("budget", "budget")
  ]

  for ai, arch in archs:
    let (cok, cls) = findClass(cat, arch.className)
    if not cok: continue
    let asc = pickAsc(cls, arch.prefAscs)
    let (sok, skill) = pickMainSkill(cat, arch)
    if not sok: continue
    archMap[arch.key] = (arch, cls, asc)

    let supsAll = candidateSupports(cat, skill, arch.primaryKind, 14)
    var initSups: seq[SupportInfo] = @[]
    for i in 0 ..< min(5, supsAll.len):
      initSups.add(supsAll[i])

    for pi, (prof, gTier) in Profiles:
      let nodes = buildConnectedTree(cat, cls, asc, cfg.maxTreePoints, arch, prof, cfg.seed + int64(ai * 100 + pi))
      let items = buildGearSet(cat, arch, gTier, cfg.level)
      var c = BuildCandidate(
        id: arch.key & "_" & prof,
        archetype: arch.key,
        profile: prof,
        classId: cls.id,
        className: cls.name,
        ascId: asc.id,
        ascName: asc.name,
        level: cfg.level,
        mainSkill: skill,
        supports: initSups,
        nodes: nodes,
        items: items,
        gearTier: gTier
      )
      evaluateInPob(gPobLuaHost, cat, c, cls, asc)
      allCands.add(c)
  let tP1 = epochTime() - tP1_0

  # 5. Fase 2: Refinamento guiado pelo PoB2 real para cada campeao
  let tP2_0 = epochTime()
  let initChamps = pickChampions(allCands, cfg.budgetEx)
  var maxDpsNow = 0.0
  for c in allCands:
    if c.valid and c.effectiveDps > maxDpsNow: maxDpsNow = c.effectiveDps
  let dpsFloor = max(1500.0, maxDpsNow * 0.12)
  let mutPerChamp = max(2, cfg.iters div 5)

  for ch in initChamps:
    if archMap.hasKey(ch.c.archetype):
      let info = archMap[ch.c.archetype]
      let extra = refineCandidate(gPobLuaHost, cat, info.arch, info.cls, info.asc, ch.c, ch.key, cfg.budgetEx, dpsFloor, mutPerChamp)
      for ex in extra:
        allCands.add(ex)
  let tP2 = epochTime() - tP2_0
  echo fmt"PHASES_OK t_catalog={tCat:.2f}s t_phase1={tP1:.2f}s t_phase2={tP2:.2f}s"

  # 6. Selecao final dos 5 campeoes + auditoria XML + gravacao
  let finals = pickChampions(allCands, cfg.budgetEx)
  var champsJson = newJArray()
  var explMd = "# Explicação Técnica das 5 Builds Campeãs — PoE 2 (`" & cat.treeVersion & "`)\n\n"
  explMd.add("Gerado automaticamente pelo **Stockfish PoE 2 (Nim puro + PoB2 headless)** usando dados reais da árvore `" & cat.treeVersion & "`, `" & $cat.activeSkills.len & "` skills, `" & $cat.supportGems.len & "` suportes, `" & $cat.uniques.len & "` uniques, `" & $anoints.recipes.len & "` receitas de anoint e `" & $augs.len & "` runas/soul cores.\n\n")

  for ch in finals:
    let c = ch.c
    let xmlPath = cfg.outDir / (ch.key & ".xml")
    let codePath = cfg.outDir / (ch.key & ".pob.txt")
    writeFile(xmlPath, c.xml)
    writeFile(codePath, c.exportCode)
    let auditOk = isPobXml(c.xml)
    let meta = parseBuildMetaFromXml(c.xml)
    var codeOk = false
    if c.exportCode.len > 100:
      try:
        let decoded = decodePobExportCode(c.exportCode)
        codeOk = isPobXml(decoded)
      except CatchableError:
        codeOk = false
    if not auditOk or not codeOk:
      stderr.writeLine("FALHA auditoria XML/Code em " & ch.key & " xmlOk=" & $auditOk & " codeLen=" & $c.exportCode.len & " codeOk=" & $codeOk)
      quit(1)

    let archDef = archMap[c.archetype].arch
    let topNotables = topAllocatedNotables(cat, archDef, ch.key, c.nodes)
    let recAnoint = pickRecommendedAnoint(cat, anoints, archDef, ch.key, c.nodes)
    let recAugs = pickRecommendedAugments(augs, c, archDef)
    let explPt = explainChampionPt(ch.label, ch.key, c, archDef, topNotables, recAnoint, recAugs)
    explMd.add(explPt & "\n---\n\n")

    var itemArr = newJArray()
    for it in c.items:
      itemArr.add(%*{
        "slot": it.slot,
        "name": it.name,
        "base": it.base,
        "isUnique": it.isUnique,
        "costEx": it.costEx,
        "costSource": it.costSource
      })
    var supNames = newJArray()
    for sg in c.supports: supNames.add(%sg.name)
    var actSupNames = newJArray()
    for s in c.activeSupports: actSupNames.add(%s)

    champsJson.add(%*{
      "key": ch.key,
      "label": ch.label,
      "archetype": c.archetype,
      "className": meta{"className"}.getStr(c.className),
      "ascendClassName": meta{"ascendClassName"}.getStr(c.ascName),
      "level": c.level,
      "mainSkill": c.mainSkill.name,
      "supports": supNames,
      "activeSupportsPoB": actSupNames,
      "treePoints": c.nodes.len,
      "treeConnected": c.treeConnected,
      "gearTier": c.gearTier,
      "effectiveDps": round(c.effectiveDps, 1),
      "dpsSource": c.dpsSource,
      "playerDps": round(c.playerDps, 1),
      "minionDps": round(c.minionDps, 1),
      "activeMinions": c.activeMinions,
      "averageDamage": round(c.averageDamage, 1),
      "speed": round(c.speed, 2),
      "critChance": round(c.critChance, 1),
      "critMultiplier": round(c.critMultiplier, 2),
      "totalEhp": round(c.totalEhp, 1),
      "life": round(c.life, 0),
      "es": round(c.es, 0),
      "armour": round(c.armour, 0),
      "evasion": round(c.evasion, 0),
      "physDmgReduction": round(c.physDmgReduction, 1),
      "evadeChance": round(c.evadeChance, 1),
      "lifeRegen": round(c.lifeRegen, 1),
      "esRecharge": round(c.esRecharge, 1),
      "blockChance": round(c.blockChance, 1),
      "maxHitPhys": round(c.maxHitPhys, 0),
      "maxHitFire": round(c.maxHitFire, 0),
      "maxHitCold": round(c.maxHitCold, 0),
      "maxHitLight": round(c.maxHitLight, 0),
      "maxHitChaos": round(c.maxHitChaos, 0),
      "fireRes": round(c.fireRes, 0),
      "coldRes": round(c.coldRes, 0),
      "lightRes": round(c.lightRes, 0),
      "chaosRes": round(c.chaosRes, 0),
      "spirit": round(c.spirit, 0),
      "spiritUnreserved": round(c.spiritUnreserved, 0),
      "easeScore": round(c.easeScore, 1),
      "totalCostEx": round(c.totalCostEx, 1),
      "valid": c.valid,
      "xmlPath": xmlPath,
      "codePath": codePath,
      "exportCodeLen": c.exportCode.len,
      "topNotables": topNotables,
      "recommendedAnoint": recAnoint,
      "recommendedAugments": recAugs,
      "explanationPt": explPt,
      "items": itemArr
    })
    echo fmt"CHAMPION {ch.key}: {c.className}/{c.ascName} | {c.mainSkill.name} | DPS={c.effectiveDps:.0f} ({c.dpsSource}) | EHP={c.totalEhp:.0f} | MaxHitP={c.maxHitPhys:.0f} | Res={c.fireRes:.0f}/{c.coldRes:.0f}/{c.lightRes:.0f}/{c.chaosRes:.0f} | Ease={c.easeScore:.1f} | Cost={c.totalCostEx:.1f}Ex | Tree={c.nodes.len}(conn={c.treeConnected}) | Valid={c.valid}"
  writeFile(cfg.outDir / "EXPLICACAO_BUILDS.md", explMd)

  let elapsedS = epochTime() - tStart
  var sortedMs = gBench.timesMs
  sortedMs.sort()
  let meanMs = if sortedMs.len > 0:
                 var s = 0.0
                 for x in sortedMs: s += x
                 s / float(sortedMs.len)
               else: 0.0
  let p99Idx = if sortedMs.len > 0: min(sortedMs.len - 1, int(ceil(float(sortedMs.len) * 0.99)) - 1) else: 0
  let p99Ms = if sortedMs.len > 0: sortedMs[p99Idx] else: 0.0
  let maxMs = if sortedMs.len > 0: sortedMs[^1] else: 0.0

  let report = %*{
    "engine": "stockfish-poe2-nim",
    "treeVersion": cat.treeVersion,
    "league": cfg.league,
    "budgetEx": cfg.budgetEx,
    "offline": cfg.offline,
    "ninjaLoaded": gNinjaLoaded,
    "ninjaEntries": gNinjaPrices.len,
    "ninjaNote": gNinjaErr,
    "nnueLoaded": gNnue.loaded,
    "gggEgress": 0,
    "catalogCounts": {
      "classes": cat.classes.len,
      "nodes": cat.nodesById.len,
      "activeSkills": cat.activeSkills.len,
      "supportGems": cat.supportGems.len,
      "bases": cat.bases.len,
      "uniques": cat.uniques.len
    },
    "evalsTotal": gBench.count,
    "validCandidates": (block:
      var k = 0
      for x in allCands:
        if x.valid: inc k
      k),
    "elapsedS": round(elapsedS, 3),
    "evalMeanMs": round(meanMs, 2),
    "evalP99Ms": round(p99Ms, 2),
    "evalMaxMs": round(maxMs, 2),
    "champions": champsJson
  }
  writeFile(cfg.outDir / "champions_report.json", pretty(report))
  echo fmt"DONE elapsed_s={elapsedS:.3f} evals={gBench.count} eval_mean_ms={meanMs:.2f} eval_p99_ms={p99Ms:.2f} eval_max_ms={maxMs:.2f} ggg_egress=0"

when isMainModule:
  main()
