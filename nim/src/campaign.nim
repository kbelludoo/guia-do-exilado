## Campaign guide loader, area lookup, permanent bonuses, layouts, and official builds.

import std/[os, json, strutils, tables, algorithm]

type
  CampaignReward* = object
    quest*: string
    items*: string
    giver*: string

  CampaignOptional* = object
    text*: string
    items*: string
    areaId*: string

  CampaignStep* = object
    id*: string
    act*: int
    areaId*: string
    targetAreaId*: string
    kind*: string
    title*: string
    notes*: seq[string]
    rewards*: seq[CampaignReward]
    optionals*: seq[CampaignOptional]

  AreaInfo* = object
    id*: string
    act*: int
    name*: string
    town*: bool
    levelMin*: int
    levelMax*: int

  CampaignBonus* = object
    act*: int
    cat*: string
    title*: string
    where*: string
    areaId*: string
    how*: string
    value*: int

  LayoutLabel* = object
    text*: string
    tone*: string

  AreaLayout* = object
    areaId*: string
    variants*: seq[string]
    labels*: seq[LayoutLabel]

  BuildGuide* = object
    id*: string
    name*: string
    className*: string
    ascendancy*: string
    skill*: string
    summary*: string
    creator*: string
    difficulty*: string
    playstyle*: string
    damage*: string
    purposes*: seq[string]
    linkUrl*: string

  CampaignData* = object
    steps*: seq[CampaignStep]
    areas*: Table[string, AreaInfo]
    bonuses*: seq[CampaignBonus]
    layouts*: Table[string, AreaLayout]
    builds*: seq[BuildGuide]

  CampaignProgress* = object
    currentStepIdx*: int
    currentAreaId*: string
    currentAreaLevel*: int
    characterName*: string
    className*: string
    characterLevel*: int
    deaths*: int
    inLoginScreen*: bool
    campaignStartMs*: uint64
    actStartMs*: uint64

proc readJsonSafe(path: string): JsonNode =
  if not fileExists(path):
    return newJNull()
  try:
    var content = readFile(path)
    if content.startsWith("\xEF\xBB\xBF"):
      content = content[3 .. ^1]
    return parseJson(content)
  except CatchableError:
    return newJNull()

proc jStr(n: JsonNode, key: string, def = ""): string =
  if n != nil and n.kind == JObject and n.hasKey(key) and n[key].kind == JString:
    return n[key].getStr(def)
  def

proc jInt(n: JsonNode, key: string, def = 0): int =
  if n != nil and n.kind == JObject and n.hasKey(key) and n[key].kind in {JInt, JFloat}:
    return n[key].getInt(def)
  def

proc jBool(n: JsonNode, key: string, def = false): bool =
  if n != nil and n.kind == JObject and n.hasKey(key) and n[key].kind == JBool:
    return n[key].getBool(def)
  def

proc jArr(n: JsonNode, key: string): seq[JsonNode] =
  if n != nil and n.kind == JObject and n.hasKey(key) and n[key].kind == JArray:
    return n[key].getElems()
  @[]

proc loadCampaignData*(dataDir, buildsDir, lang: string): CampaignData =
  result.areas = initTable[string, AreaInfo]()
  result.layouts = initTable[string, AreaLayout]()

  # 1. Areas
  let areasJson = readJsonSafe(dataDir / "areas.json")
  for a in jArr(areasJson, "areas"):
    let id = jStr(a, "id")
    if id.len == 0: continue
    result.areas[id] = AreaInfo(
      id: id,
      act: jInt(a, "act", 1),
      name: jStr(a, "name", id),
      town: jBool(a, "town", false),
      levelMin: jInt(a, "levelMin", 0),
      levelMax: jInt(a, "levelMax", 0),
    )

  # 2. English overlay for guide steps when lang == "en"
  var enSteps = newJObject()
  if lang == "en":
    let enNode = readJsonSafe(dataDir / "en" / "guide.json")
    if enNode.kind == JObject:
      enSteps = enNode

  # 3. Main guide.json
  let guideJson = readJsonSafe(dataDir / "guide.json")
  for actObj in jArr(guideJson, "acts"):
    let actNum = jInt(actObj, "act", 1)
    for st in jArr(actObj, "steps"):
      let sid = jStr(st, "id")
      var title = jStr(st, "title")
      var notes: seq[string]
      for n in jArr(st, "notes"):
        if n.kind == JString: notes.add(n.getStr(""))

      if lang == "en" and enSteps.hasKey(sid):
        let ov = enSteps[sid]
        title = jStr(ov, "title", title)
        let enNotes = jArr(ov, "notes")
        if enNotes.len > 0:
          notes.setLen(0)
          for n in enNotes:
            if n.kind == JString: notes.add(n.getStr(""))

      var rewards: seq[CampaignReward]
      for rw in jArr(st, "rewards"):
        rewards.add(CampaignReward(
          quest: jStr(rw, "quest"),
          items: jStr(rw, "items"),
          giver: jStr(rw, "from"),
        ))

      var opts: seq[CampaignOptional]
      for op in jArr(st, "optionals"):
        let txt = if lang == "en": jStr(op, "en", jStr(op, "text")) else: jStr(op, "text")
        var itemTxt = jStr(op, "items")
        if itemTxt.len == 0 and op.hasKey("reward") and op["reward"].kind == JObject:
          itemTxt = jStr(op["reward"], "items")
        opts.add(CampaignOptional(
          text: txt,
          items: itemTxt,
          areaId: jStr(op, "area"),
        ))

      result.steps.add(CampaignStep(
        id: sid,
        act: actNum,
        areaId: jStr(st, "area"),
        targetAreaId: jStr(st, "target"),
        kind: jStr(st, "kind", "quest"),
        title: title,
        notes: notes,
        rewards: rewards,
        optionals: opts,
      ))

  # 4. Campaign permanent bonuses
  let bonusPath = if lang == "en" and fileExists(dataDir / "en" / "campaign-bonuses.json"):
                    dataDir / "en" / "campaign-bonuses.json"
                  else:
                    dataDir / "campaign-bonuses.json"
  let bonusJson = readJsonSafe(bonusPath)
  for b in jArr(bonusJson, "bonuses"):
    result.bonuses.add(CampaignBonus(
      act: jInt(b, "act", 1),
      cat: jStr(b, "cat"),
      title: jStr(b, "title"),
      where: jStr(b, "where"),
      areaId: jStr(b, "area"),
      how: jStr(b, "how"),
      value: jInt(b, "value"),
    ))

  # 5. Zone layouts metadata
  let layJson = readJsonSafe(dataDir / "zone-layouts.json")
  if layJson.kind == JObject and layJson.hasKey("areas") and layJson["areas"].kind == JObject:
    for areaId, val in layJson["areas"]:
      var vars: seq[string]
      for v in jArr(val, "variants"):
        if v.kind == JString: vars.add(v.getStr(""))
      var labels: seq[LayoutLabel]
      if val.kind == JObject and val.hasKey("labels") and val["labels"].kind == JObject:
        for _, arr in val["labels"]:
          if arr.kind != JArray: continue
          for lb in arr:
            let t = if lang == "en": jStr(lb, "en") else: jStr(lb, "pt")
            if t.len > 0:
              labels.add(LayoutLabel(text: t, tone: jStr(lb, "tone", "white")))
      result.layouts[areaId] = AreaLayout(areaId: areaId, variants: vars, labels: labels)

  # 6. Official community builds from content/builds/
  if dirExists(buildsDir):
    var folders: seq[string]
    for kind, path in walkDir(buildsDir):
      if kind == pcDir:
        folders.add(path)
    folders.sort()
    for folder in folders:
      let bJson = readJsonSafe(folder / "build.json")
      if bJson.kind != JObject: continue
      let summary = if lang == "en": jStr(bJson, "summaryEn", jStr(bJson, "summary"))
                    else: jStr(bJson, "summary")
      let diff = if lang == "en": jStr(bJson, "difficultyEn", jStr(bJson, "difficulty"))
                 else: jStr(bJson, "difficulty")
      var purp: seq[string]
      for p in jArr(bJson, "purposes"):
        if p.kind == JString: purp.add(p.getStr(""))
      var linkUrl = ""
      for lk in jArr(bJson, "links"):
        linkUrl = jStr(lk, "url")
        if linkUrl.len > 0: break
      result.builds.add(BuildGuide(
        id: jStr(bJson, "id"),
        name: jStr(bJson, "name"),
        className: jStr(bJson, "class"),
        ascendancy: jStr(bJson, "ascendancy"),
        skill: jStr(bJson, "skill"),
        summary: summary,
        creator: jStr(bJson, "creator"),
        difficulty: diff,
        playstyle: jStr(bJson, "playstyle"),
        damage: jStr(bJson, "damage"),
        purposes: purp,
        linkUrl: linkUrl,
      ))

proc areaName*(data: CampaignData, areaId: string): string =
  if areaId in data.areas:
    return data.areas[areaId].name
  areaId

proc areaAct*(data: CampaignData, areaId: string): int =
  if areaId in data.areas:
    return data.areas[areaId].act
  0

proc onEnterArea*(prog: var CampaignProgress, data: CampaignData, areaId: string, areaLv: int, nowMs: uint64) =
  prog.inLoginScreen = false
  prog.currentAreaId = areaId
  prog.currentAreaLevel = areaLv
  if prog.campaignStartMs == 0:
    prog.campaignStartMs = nowMs
    prog.actStartMs = nowMs

  if data.steps.len == 0:
    return

  let prevAct = data.steps[clamp(prog.currentStepIdx, 0, data.steps.high)].act
  let startIdx = clamp(prog.currentStepIdx, 0, data.steps.high)

  # 1. Search forward from current step (standard progression)
  for i in startIdx .. data.steps.high:
    if data.steps[i].areaId == areaId:
      prog.currentStepIdx = i
      if data.steps[i].act != prevAct:
        prog.actStartMs = nowMs
      return

  # 2. Check if player entered a step's target zone (means previous step finished)
  for i in startIdx .. data.steps.high:
    if data.steps[i].targetAreaId == areaId and i + 1 <= data.steps.high:
      prog.currentStepIdx = i + 1
      if data.steps[i + 1].act != prevAct:
        prog.actStartMs = nowMs
      return

  # 3. Fallback: search from beginning (useful on initial recovery or backtracking)
  for i in 0 ..< startIdx:
    if data.steps[i].areaId == areaId:
      prog.currentStepIdx = i
      return

proc bonusesForArea*(data: CampaignData, areaId: string): seq[CampaignBonus] =
  for b in data.bonuses:
    if b.areaId == areaId:
      result.add(b)

proc bonusesForAct*(data: CampaignData, act: int): seq[CampaignBonus] =
  for b in data.bonuses:
    if b.act == act:
      result.add(b)

proc formatDuration*(ms: uint64): string =
  let totalSec = int(ms div 1000'u64)
  let h = totalSec div 3600
  let m = (totalSec mod 3600) div 60
  let s = totalSec mod 60
  if h > 0:
    $h & ":" & align($m, 2, '0') & ":" & align($s, 2, '0')
  else:
    align($m, 2, '0') & ":" & align($s, 2, '0')
