## PoB2 1:1 presentation & verdict engine over bridge.lua outputs.
## Mirrors main/src/pob/pob-evaluator.cjs and main/src/pob/pob-verdict.cjs.

import std/[algorithm, json, strutils, math, times]
import pob_lua_host

const
  DirEps = 1e-9
  AtCapEps = 0.05
  SidegradeCeiling = 52.9
  NotViableCeiling = 25.0

proc verdictOrder(v: string): int =
  case v
  of "MEANINGFUL_UPGRADE": 0
  of "MINOR_UPGRADE": 1
  of "SIDEGRADE": 2
  of "UNCERTAIN": 3
  of "MINOR_DOWNGRADE": 4
  of "MEANINGFUL_DOWNGRADE": 5
  of "NOT_VIABLE": 6
  else: 7

proc verdictLabel(v: string): string =
  case v
  of "MEANINGFUL_UPGRADE": "Meaningful upgrade"
  of "MINOR_UPGRADE": "Minor upgrade"
  of "SIDEGRADE": "Sidegrade"
  of "UNCERTAIN": "Uncertain"
  of "MINOR_DOWNGRADE": "Minor downgrade"
  of "MEANINGFUL_DOWNGRADE": "Meaningful downgrade"
  of "NOT_VIABLE": "Not viable"
  else: "Couldn't evaluate"

proc numOpt(obj: JsonNode, key: string): tuple[ok: bool, val: float] =
  if obj == nil or obj.kind != JObject or not obj.hasKey(key):
    return (false, 0.0)
  let n = obj[key]
  if n.kind in {JInt, JFloat}:
    let v = n.getFloat(0.0)
    if v.classify notin {fcNaN, fcInf, fcNegInf}:
      return (true, v)
  (false, 0.0)

proc worstMaxHitOpt(raw: JsonNode): tuple[ok: bool, val: float] =
  var found = false
  var worst = 0.0
  for f in ["PhysicalMaximumHitTaken", "FireMaximumHitTaken", "ColdMaximumHitTaken", "LightningMaximumHitTaken", "ChaosMaximumHitTaken"]:
    let x = numOpt(raw, f)
    if x.ok and x.val > 0.0:
      if not found or x.val < worst:
        worst = x.val
        found = true
  (found, worst)

proc pickPrimaryOffense(raw: JsonNode): string =
  let comb = numOpt(raw, "CombinedDPS")
  if comb.ok and comb.val > 0.0: return "CombinedDPS"
  let full = numOpt(raw, "FullDPS")
  if full.ok and full.val > 0.0: return "FullDPS"
  let tot = numOpt(raw, "TotalDPS")
  if tot.ok and tot.val > 0.0: return "TotalDPS"
  if comb.ok: return "CombinedDPS"
  "TotalDPS"

proc mapProductSlot(pobSlot, itemType: string): string =
  if pobSlot.startsWith("Jewel "): return pobSlot
  if pobSlot == "Weapon 2" and itemType in ["Shield", "Focus", "Quiver"]: return "OFFHAND_1"
  case pobSlot
  of "Helmet": "HELMET"
  of "Body Armour": "BODY_ARMOUR"
  of "Gloves": "GLOVES"
  of "Boots": "BOOTS"
  of "Belt": "BELT"
  of "Amulet": "AMULET"
  of "Ring 1": "RING_1"
  of "Ring 2": "RING_2"
  of "Weapon 1": "WEAPON_1"
  of "Weapon 2": "WEAPON_2"
  else: pobSlot

proc makeDeltaRow(key, label: string, cur, cand: float, isPctPt = false,
                  capState = "", lowerIsBetter = false): JsonNode =
  let absD = cand - cur
  var dir = "neutral"
  if abs(absD) >= DirEps:
    dir = if (absD > 0.0) != lowerIsBetter: "positive" else: "negative"
  let pctNode = if (not isPctPt) and abs(cur) > DirEps: %((absD / cur) * 100.0) else: newJNull()
  %*{
    "key": key,
    "label": label,
    "absolute_delta": absD,
    "percent_delta": pctNode,
    "cur": cur,
    "cand": cand,
    "direction": dir,
    "cap_state": if capState.len > 0: %capState else: newJNull(),
  }

proc effectiveCap(raw: JsonNode, prefix: string): tuple[ok: bool, val: float] =
  let explicit = numOpt(raw, prefix & "ResistMax")
  if explicit.ok and explicit.val > 0.0:
    return explicit
  let res = numOpt(raw, prefix & "Resist")
  if not res.ok: return (false, 0.0)
  let miss1 = numOpt(raw, prefix & "Missing")
  let miss2 = numOpt(raw, "Missing" & prefix & "Resist")
  let miss = if miss1.ok: miss1.val elif miss2.ok: miss2.val else: 0.0
  (true, res.val + miss)

proc resistOvercap(raw: JsonNode, prefix: string, curVal, capVal: float): float =
  let over = numOpt(raw, prefix & "ResistOverCap")
  if over.ok: return max(0.0, over.val)
  let tot = numOpt(raw, prefix & "ResistTotal")
  if tot.ok: return max(0.0, tot.val - capVal)
  max(0.0, curVal - capVal)

proc resistState(cur, cand, capCur, capCand, overCur, overCand: float): string =
  let was = cur >= capCur - AtCapEps
  let now = cand >= capCand - AtCapEps
  if was and now:
    if overCur - overCand > AtCapEps: "OVER_CAP_REDUCED_BUT_STILL_CAPPED"
    else: "CAPPED_STAYS_CAPPED"
  elif was: "CAP_LOST"
  elif now: "CAP_REACHED"
  elif cand > cur + AtCapEps: "BELOW_CAP_IMPROVED"
  elif cand < cur - AtCapEps: "BELOW_CAP_WORSENED"
  else: "BELOW_CAP_UNCHANGED"

proc clampUnit(v: float): float =
  clamp(v, -1.0, 1.0)

proc evaluateMetricsPresentation*(parsedItem, baselineRaw, candidateRaw, slotItem: JsonNode,
                                  pobSlot, displayLabel: string): JsonNode =
  let primaryField = pickPrimaryOffense(baselineRaw)
  var rows = newJArray()
  var warns = newJArray()
  var resistsOut = newJArray()

  # Headline rows
  let baseOff = numOpt(baselineRaw, primaryField)
  let candOff = numOpt(candidateRaw, primaryField)
  var dpsDelta = 0.0
  var offScore = 0.0
  if baseOff.ok and candOff.ok:
    dpsDelta = candOff.val - baseOff.val
    if abs(dpsDelta) > DirEps or baseOff.val > 0.0:
      rows.add(makeDeltaRow("primary_offense", "Damage (DPS)", baseOff.val, candOff.val))
    if baseOff.val > 0.0:
      let pct = (dpsDelta / baseOff.val) * 100.0
      if abs(pct) >= 1.0:
        offScore = clampUnit(pct / 12.0)

  let baseEhp = numOpt(baselineRaw, "TotalEHP")
  let candEhp = numOpt(candidateRaw, "TotalEHP")
  var ehpDelta = 0.0
  var ehpScore = 0.0
  if baseEhp.ok and candEhp.ok:
    ehpDelta = candEhp.val - baseEhp.val
    if abs(ehpDelta) > DirEps or baseEhp.val > 0.0:
      rows.add(makeDeltaRow("ehp", "Effective HP", baseEhp.val, candEhp.val))
    if baseEhp.val > 0.0:
      ehpScore = clampUnit(((ehpDelta / baseEhp.val) * 100.0) / 10.0)

  let baseMh = worstMaxHitOpt(baselineRaw)
  let candMh = worstMaxHitOpt(candidateRaw)
  var mhScore = 0.0
  if baseMh.ok and candMh.ok:
    if abs(candMh.val - baseMh.val) >= 1.0:
      rows.add(makeDeltaRow("worst_max_hit", "Max Hit", baseMh.val, candMh.val))
    if baseMh.val > 0.0:
      mhScore = clampUnit((((candMh.val - baseMh.val) / baseMh.val) * 100.0) / 10.0)

  # Core rows
  const coreSpecs = [
    ("life", "Life", "Life"),
    ("energy_shield", "Energy Shield", "EnergyShield"),
    ("spirit", "Unreserved Spirit", "SpiritUnreserved"),
    ("mana", "Mana", "Mana"),
    ("armour", "Armour", "Armour"),
    ("evasion", "Evasion", "Evasion"),
  ]
  for (key, lbl, field) in coreSpecs:
    let b = numOpt(baselineRaw, field)
    let c = numOpt(candidateRaw, field)
    if b.ok and c.ok and abs(c.val - b.val) >= 1.0:
      rows.add(makeDeltaRow(key, lbl, b.val, c.val))

  # Detail rows
  var moveScore = 0.0
  let bMs = numOpt(baselineRaw, "MovementSpeedMod")
  let cMs = numOpt(candidateRaw, "MovementSpeedMod")
  if bMs.ok and cMs.ok:
    let bs = bMs.val * 100.0
    let cs = cMs.val * 100.0
    if abs(cs - bs) >= 0.5:
      rows.add(makeDeltaRow("movement_speed", "Move Speed", bs, cs, isPctPt = true))
    moveScore = clampUnit((cs - bs) / 8.0)

  for (key, lbl, field, scale, minAbs, isPct, lowerBetter) in [
    ("speed", "Speed", "Speed", 1.0, 0.5, false, false),
    ("crit_chance", "Crit Chance", "CritChance", 1.0, 0.1, true, false),
    ("crit_multi", "Crit Bonus", "CritMultiplier", 100.0, 1.0, true, false),
    ("block", "Block Chance", "BlockChance", 1.0, 0.5, true, false),
    ("mana_cost", "Mana Cost", "ManaCost", 1.0, 0.5, false, true),
  ]:
    let b = numOpt(baselineRaw, field)
    let c = numOpt(candidateRaw, field)
    if b.ok and c.ok:
      let bs = b.val * scale
      let cs = c.val * scale
      let show = if isPct: abs(cs - bs) >= minAbs
                 else: (abs(bs) > DirEps and abs(((cs - bs) / bs) * 100.0) >= minAbs)
      if show:
        rows.add(makeDeltaRow(key, lbl, bs, cs, isPctPt = isPct, lowerIsBetter = lowerBetter))

  # Resistance rows & cap guardrails
  var capLost = false
  var resCapScore = 0.0
  var chaosScore = 0.0
  for (key, pref, isEle) in [("fire", "Fire", true), ("cold", "Cold", true), ("lightning", "Lightning", true), ("chaos", "Chaos", false)]:
    let b = numOpt(baselineRaw, pref & "Resist")
    let c = numOpt(candidateRaw, pref & "Resist")
    let bCap = effectiveCap(baselineRaw, pref)
    let cCap = effectiveCap(candidateRaw, pref)
    if b.ok and c.ok:
      let capB = if bCap.ok: bCap.val else: 75.0
      let capC = if cCap.ok: cCap.val else: 75.0
      let overB = resistOvercap(baselineRaw, pref, b.val, capB)
      let overC = resistOvercap(candidateRaw, pref, c.val, capC)
      let st = resistState(b.val, c.val, capB, capC, overB, overC)
      if isEle and st == "CAP_LOST":
        capLost = true
        warns.add(%*{"code": "RES_CAP_LOST", "severity": "warning", "element": key,
                     "message": pref & " Resistance cap lost (" & $int(round(b.val)) & "% -> " & $int(round(c.val)) & "%)"})
      if isEle:
        if st == "CAP_REACHED": resCapScore += 0.35
        elif st == "CAP_LOST": resCapScore -= 0.65
        elif st == "BELOW_CAP_IMPROVED": resCapScore += clampUnit((c.val - b.val) / 25.0) * 0.25
        elif st == "BELOW_CAP_WORSENED": resCapScore += clampUnit((c.val - b.val) / 25.0) * 0.25
      else:
        chaosScore = clampUnit((c.val - b.val) / 25.0)
      if abs(c.val - b.val) >= 0.5 or st in ["CAP_LOST", "CAP_REACHED"]:
        rows.add(makeDeltaRow(key & "_res", pref & " Res", b.val, c.val, isPctPt = true, capState = st))
      resistsOut.add(%*{"key": key, "cur": b.val, "cand": c.val, "cap": capC})

  # Resource viability guardrails
  var notViable = false
  let candSpirit = numOpt(candidateRaw, "SpiritUnreserved")
  if candSpirit.ok and candSpirit.val < -0.5:
    notViable = true
    warns.add(%*{"code": "RESOURCE_FAILURE", "severity": "error", "message": "Unreserved Spirit drops below 0 (" & $int(round(candSpirit.val)) & ")"})
  let candLife = numOpt(candidateRaw, "Life")
  let baseLife = numOpt(baselineRaw, "Life")
  if baseLife.ok and baseLife.val > 1.0 and candLife.ok and candLife.val <= 1.0:
    notViable = true
    warns.add(%*{"code": "BUILD_INVALID", "severity": "error", "message": "Life drops to 0 or below"})

  var score = 50.0 + (
    offScore * 0.35 +
    ehpScore * 0.25 +
    mhScore * 0.10 +
    clampUnit(resCapScore) * 0.20 +
    moveScore * 0.05 +
    chaosScore * 0.05
  ) * 35.0
  score = clamp(score, 0.0, 100.0)
  if capLost:
    score = min(score, SidegradeCeiling)
  if notViable:
    score = min(score, NotViableCeiling)
  score = round(score * 10.0) / 10.0

  let verdict = if notViable: "NOT_VIABLE"
                elif score >= 60.0: "MEANINGFUL_UPGRADE"
                elif score >= 53.0: "MINOR_UPGRADE"
                elif score >= 47.0: "SIDEGRADE"
                elif score >= 40.0: "MINOR_DOWNGRADE"
                else: "MEANINGFUL_DOWNGRADE"

  let itemName = block:
    let nm = parsedItem{"name"}.getStr("")
    if nm.len > 0 and nm != "?": nm
    else: parsedItem{"base_name"}.getStr("Item")
  let baseType = parsedItem{"base_name"}.getStr("")
  let eqTitle = if slotItem != nil: slotItem{"title"}.getStr(slotItem{"name"}.getStr("")) else: ""
  let eqBase = if slotItem != nil: slotItem{"base_name"}.getStr("") else: ""
  let itemType = parsedItem{"type"}.getStr("")

  %*{
    "pob_slot": pobSlot,
    "product_slot": mapProductSlot(pobSlot, itemType),
    "label": displayLabel,
    "is_recommended": false,
    "presentation": {
      "item_name": itemName,
      "base_type": baseType,
      "rarity": parsedItem{"rarity"}.getStr("RARE"),
      "baseline_line": if eqTitle.len > 0: eqTitle else: "Empty slot",
      "compared_against": {"name": eqTitle, "base_type": eqBase, "slot": pobSlot},
      "rows": rows,
      "resists": resistsOut,
      "warnings": warns,
      "verdict": verdict,
      "verdict_label": verdictLabel(verdict),
      "score": score,
    },
    "_order": verdictOrder(verdict),
    "_score": score,
    "_tie": dpsDelta + ehpDelta * 0.001,
  }

proc evaluateItemWithLua*(h: var PobLuaHost, itemRaw, context, buildPath: string): tuple[ok: bool, errCode, body: string] =
  let t0 = epochTime() * 1000.0
  let pRaw = h.dispatchLuaRpc("parse_item", $(%*{"item_raw": itemRaw}))
  if not pRaw.ok:
    return (false, "LUA_ERROR", $(%*{"ok": false, "error": pRaw.error, "code": "LUA_ERROR"}))
  let pUnw = unwrapLuaRpcResponse(pRaw.rawJson)
  if not pUnw.ok:
    return (false, pUnw.errCode, pUnw.normalizedJson)
  let parseMs = int(round(epochTime() * 1000.0 - t0))

  let parsed = pUnw.data
  var compSlots: seq[string] = @[]
  if parsed.hasKey("compatible_slots") and parsed["compatible_slots"].kind == JArray:
    for s in parsed["compatible_slots"]:
      let nm = s.getStr("")
      if nm.len > 0: compSlots.add(nm)
  if compSlots.len == 0:
    let rRaw = h.dispatchLuaRpc("resolve_compatible_slots", $(%*{"item_raw": itemRaw}))
    if rRaw.ok:
      let rUnw = unwrapLuaRpcResponse(rRaw.rawJson)
      if rUnw.ok and rUnw.data.hasKey("compatible_slots") and rUnw.data["compatible_slots"].kind == JArray:
        for s in rUnw.data["compatible_slots"]:
          let nm = s.getStr("")
          if nm.len > 0: compSlots.add(nm)
  if compSlots.len == 0:
    return (false, "ITEM_UNSUPPORTED", $(%*{"ok": false, "code": "ITEM_UNSUPPORTED", "error": "Nenhum slot compatível encontrado no PoB2."}))

  var slotsArr = newJArray()
  for s in compSlots: slotsArr.add(%s)
  let ctx = if context.toUpperAscii() == "BOSS": "BOSS" else: "MAP"
  let evRaw = h.dispatchLuaRpc("evaluate_item_slots", $(%*{"slots": slotsArr, "item_raw": itemRaw, "context": ctx}))
  if not evRaw.ok:
    return (false, "LUA_ERROR", $(%*{"ok": false, "error": evRaw.error, "code": "LUA_ERROR"}))
  let evUnw = unwrapLuaRpcResponse(evRaw.rawJson)
  if not evUnw.ok:
    return (false, evUnw.errCode, evUnw.normalizedJson)

  let evData = evUnw.data
  let baselineRaw = if evData.hasKey("baseline") and evData["baseline"].kind == JObject:
                      evData["baseline"]{"metrics"} else: newJObject()
  let itemSummary = if parsed.hasKey("item") and parsed["item"].kind == JObject: parsed["item"] else: newJObject()

  var ranked: seq[JsonNode] = @[]
  var jewelIdx = 0
  if evData.hasKey("slots") and evData["slots"].kind == JArray:
    for rawEntry in evData["slots"]:
      let pobSlot = rawEntry{"slot"}.getStr("")
      var label = pobSlot
      if pobSlot.startsWith("Jewel "):
        inc jewelIdx
        label = "Socket " & $jewelIdx
      if rawEntry.hasKey("error") or not rawEntry.hasKey("candidate") or rawEntry["candidate"].kind != JObject:
        ranked.add(%*{
          "pob_slot": pobSlot,
          "product_slot": mapProductSlot(pobSlot, itemSummary{"type"}.getStr("")),
          "label": label,
          "is_recommended": false,
          "presentation": {
            "item_name": itemSummary{"name"}.getStr(itemSummary{"base_name"}.getStr("Item")),
            "base_type": itemSummary{"base_name"}.getStr(""),
            "rarity": itemSummary{"rarity"}.getStr("RARE"),
            "baseline_line": rawEntry{"slot_item"}{"title"}.getStr(""),
            "rows": newJArray(),
            "warnings": newJArray(),
            "verdict": "NOT_EVALUATED",
            "verdict_label": "Couldn't evaluate",
          },
          "_order": 99,
          "_score": -1.0,
          "_tie": -1e18,
        })
      else:
        ranked.add(evaluateMetricsPresentation(
          itemSummary, baselineRaw, rawEntry["candidate"]{"metrics"},
          rawEntry{"slot_item"}, pobSlot, label
        ))

  if ranked.len == 0:
    return (false, "EVAL_EMPTY", $(%*{"ok": false, "code": "EVAL_EMPTY", "error": "Nenhum slot avaliado pelo PoB2."}))

  var bestIdx = 0
  for i in 1 ..< ranked.len:
    let a = ranked[i]
    let b = ranked[bestIdx]
    let oa = a{"_order"}.getInt(99)
    let ob = b{"_order"}.getInt(99)
    let sa = a{"_score"}.getFloat(-1.0)
    let sb = b{"_score"}.getFloat(-1.0)
    let ta = a{"_tie"}.getFloat(-1e18)
    let tb = b{"_tie"}.getFloat(-1e18)
    if oa < ob or (oa == ob and sa > sb) or (oa == ob and sa == sb and ta > tb):
      bestIdx = i

  var cleanSlots = newJArray()
  var recPres = newJObject()
  var recSlot = ""
  for i, entry in ranked:
    entry.delete("_order")
    entry.delete("_score")
    entry.delete("_tie")
    entry["is_recommended"] = %(i == bestIdx)
    if i == bestIdx:
      recPres = entry["presentation"]
      recSlot = entry["pob_slot"].getStr("")
    cleanSlots.add(entry)

  let totalMs = int(round(epochTime() * 1000.0 - t0))
  let outBody = $(%*{
    "ok": true,
    "data": {
      "presentation": recPres,
      "recommended_slot": recSlot,
      "slots": cleanSlots,
      "timings": {"total_ms": totalMs, "parse_ms": parseMs},
      "build": {"path": buildPath, "context": ctx, "reloaded": false},
    }
  })
  (true, "", outBody)

proc pickFiniteMetric(metrics: JsonNode, keys: openArray[string]): tuple[ok: bool, val: float] =
  if metrics == nil or metrics.kind != JObject: return (false, 0.0)
  for k in keys:
    if metrics.hasKey(k):
      let n = metrics[k]
      if n != nil and n.kind in {JInt, JFloat}:
        let v = n.getFloat(0.0)
        if v == v and v > -1e300 and v < 1e300:
          return (true, v)
  (false, 0.0)

proc extractDamageSkillsFromMeasured*(measuredNode: JsonNode): JsonNode =
  ## Extracts and sorts damaging skills from bridge.lua `measure_skills` output.
  result = newJArray()
  if measuredNode == nil or measuredNode.kind != JObject: return
  var skillsNode = measuredNode{"skills"}
  if (skillsNode == nil or skillsNode.kind != JArray) and measuredNode.hasKey("result"):
    skillsNode = measuredNode["result"]{"skills"}
  if (skillsNode == nil or skillsNode.kind != JArray) and measuredNode.hasKey("data"):
    skillsNode = measuredNode["data"]{"skills"}
  if skillsNode == nil or skillsNode.kind != JArray: return

  type SkillRow = object
    id: string
    name: string
    dps: float

  var rows: seq[SkillRow] = @[]
  for entry in skillsNode:
    if entry == nil or entry.kind != JObject: continue
    let id = entry{"id"}.getStr("")
    if id.len == 0: continue
    let ident = entry{"identity"}
    let name = if ident != nil and ident.kind == JObject: ident{"skill_name"}.getStr("") else: ""
    let isMinion = ident != nil and ident.kind == JObject and
                   ident{"is_minion"} != nil and ident{"is_minion"}.kind == JBool and
                   ident{"is_minion"}.getBool(false)
    let metrics = entry{"metrics"}
    var dpsVal = 0.0
    if isMinion:
      let mp = pickFiniteMetric(metrics, ["Minion.CombinedDPS", "Minion.TotalDPS", "Minion.TotalDotDPS", "CombinedDPS", "TotalDPS", "TotalDotDPS", "FullDPS"])
      if mp.ok: dpsVal = mp.val
    else:
      let pp = pickFiniteMetric(metrics, ["CombinedDPS", "TotalDPS", "TotalDotDPS", "FullDPS"])
      if pp.ok: dpsVal = pp.val
    if dpsVal >= 1.0:
      rows.add(SkillRow(id: id, name: name, dps: dpsVal))

  rows.sort(proc(a, b: SkillRow): int =
    if a.dps > b.dps: -1
    elif a.dps < b.dps: 1
    else: cmp(a.name, b.name)
  )
  for r in rows:
    result.add(%*{"id": r.id, "name": r.name, "dps": r.dps})
