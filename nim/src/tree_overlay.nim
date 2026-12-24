## Native GDI Passive Tree Overlay (Alt+T) with pan/zoom and Take/Keep/Remove nodes.

import std/[os, json, strutils, tables, math, sets]
import win32

type
  TreeNodeKind* = enum
    tkKeep = "Manter"
    tkTake = "Pegar"
    tkRemove = "Remover"

  TreeNode* = object
    id*: int
    nodeKey*: string
    x*, y*: float
    name*: string
    isNotable*: bool
    isKeystone*: bool
    minLevel*: int
    maxLevel*: int
    note*: string
    status*: TreeNodeKind
    neighbors*: seq[int]

  BuildSkill* = object
    id*: string
    name*: string
    minLevel*: int
    maxLevel*: int

  BuildSlot* = object
    inventoryId*: string
    minLevel*: int
    maxLevel*: int
    summary*: string

  TreeCamera* = object
    panX*, panY*: float
    zoom*: float

  TreePlan* = object
    title*: string
    author*: string
    link*: string
    ascendancy*: string
    sourceKind*: string
    nodes*: seq[TreeNode]
    byId*: Table[int, int]
    skills*: seq[BuildSkill]
    slots*: seq[BuildSlot]
    rawBuild*: string
    cam*: TreeCamera

proc defaultTreePlan*(): TreePlan =
  ## Builds a representative Monk/Invoker & Ranger starter cluster layout for demo/leveling
  ## when no external PoB node coordinate JSON is loaded yet.
  result.title = "Plano de Passivas (Alt+T · Setas movem, +/- zoom)"
  result.cam = TreeCamera(panX: 0.0, panY: 0.0, zoom: 1.0)
  result.byId = initTable[int, int]()
  let rawNodes = [
    (1, 0.0, 0.0, "Início da Classe", true, false, tkKeep, @[2, 3]),
    (2, -70.0, -45.0, "Velocidade de Ataque", false, false, tkTake, @[1, 4]),
    (3, 70.0, -45.0, "Dano Elemental", false, false, tkTake, @[1, 5]),
    (4, -120.0, -110.0, "Martial Artistry (+30% Crit Mult)", true, false, tkTake, @[2, 6]),
    (5, 120.0, -110.0, "Spectral Ward (+ES por EV)", true, false, tkTake, @[3, 6]),
    (6, 0.0, -170.0, "Resonance (Keystone)", false, true, tkTake, @[4, 5, 7]),
    (7, 0.0, -245.0, "Subterfuge Mask (+EV por ES)", true, false, tkTake, @[6]),
    (8, -135.0, 50.0, "Nó antigo de Mana (Respec)", false, false, tkRemove, @[1]),
  ]
  for i, item in rawNodes:
    result.nodes.add(TreeNode(
      id: item[0], x: item[1], y: item[2], name: item[3],
      isNotable: item[4], isKeystone: item[5], status: item[6], neighbors: item[7],
    ))
    result.byId[item[0]] = i

proc loadTreeFromJson*(path: string): TreePlan =
  result = defaultTreePlan()
  if not fileExists(path): return
  try:
    let j = parseFile(path)
    if j.kind != JObject or not j.hasKey("nodes") or j["nodes"].kind != JArray:
      return
    result.nodes.setLen(0)
    result.byId = initTable[int, int]()
    if j.hasKey("title"): result.title = j["title"].getStr(result.title)
    for n in j["nodes"]:
      let id = n{"id"}.getInt(0)
      let stStr = n{"status"}.getStr("take").toLowerAscii()
      let st = case stStr
               of "keep": tkKeep
               of "remove": tkRemove
               else: tkTake
      var nbrs: seq[int]
      if n.hasKey("neighbors") and n["neighbors"].kind == JArray:
        for nb in n["neighbors"]: nbrs.add(nb.getInt(0))
      let idx = result.nodes.len
      result.nodes.add(TreeNode(
        id: id,
        x: n{"x"}.getFloat(0.0),
        y: n{"y"}.getFloat(0.0),
        name: n{"name"}.getStr("#" & $id),
        isNotable: n{"notable"}.getBool(false),
        isKeystone: n{"keystone"}.getBool(false),
        status: st,
        neighbors: nbrs,
      ))
      result.byId[id] = idx
  except CatchableError:
    discard

proc projectPoint*(cam: TreeCamera, wx, wy: float, viewCenterX, viewCenterY: int32): tuple[x, y: int32] =
  let sx = viewCenterX + int32((wx + cam.panX) * cam.zoom)
  let sy = viewCenterY + int32((wy + cam.panY) * cam.zoom)
  (sx, sy)

proc drawTreeGraph*(plan: TreePlan, hdc: HDC, bounds: RECT, fontSmall: HFONT) =
  let cx = (bounds.left + bounds.right) div 2
  let cy = (bounds.top + bounds.bottom) div 2 + 55

  # Edges
  let edgePen = CreatePen(PS_SOLID, 1, rgb(70'u8, 82'u8, 108'u8))
  let oldPen = SelectObject(hdc, edgePen)
  for n in plan.nodes:
    let p1 = projectPoint(plan.cam, n.x, n.y, cx, cy)
    for nbId in n.neighbors:
      if nbId > n.id and nbId in plan.byId:
        let nb = plan.nodes[plan.byId[nbId]]
        let p2 = projectPoint(plan.cam, nb.x, nb.y, cx, cy)
        discard MoveToEx(hdc, p1.x, p1.y, nil)
        discard LineTo(hdc, p2.x, p2.y)
  discard SelectObject(hdc, oldPen)
  discard DeleteObject(edgePen)

  # Nodes
  for n in plan.nodes:
    let p = projectPoint(plan.cam, n.x, n.y, cx, cy)
    if p.x < bounds.left + 8 or p.x > bounds.right - 8 or p.y < bounds.top + 8 or p.y > bounds.bottom - 8:
      continue
    let rad = if n.isKeystone: int32(13.0 * clamp(plan.cam.zoom, 0.5, 1.8))
              elif n.isNotable: int32(10.0 * clamp(plan.cam.zoom, 0.5, 1.8))
              else: int32(7.0 * clamp(plan.cam.zoom, 0.5, 1.8))
    let col = case n.status
              of tkTake: rgb(104'u8, 206'u8, 142'u8)
              of tkKeep: rgb(108'u8, 196'u8, 228'u8)
              of tkRemove: rgb(228'u8, 110'u8, 120'u8)
    let br = CreateSolidBrush(rgb(20'u8, 24'u8, 34'u8))
    let pen = CreatePen(PS_SOLID, 2, col)
    let oldB = SelectObject(hdc, br)
    let oldP = SelectObject(hdc, pen)
    discard Ellipse(hdc, p.x - rad, p.y - rad, p.x + rad, p.y + rad)
    discard SelectObject(hdc, oldB)
    discard SelectObject(hdc, oldP)
    discard DeleteObject(br)
    discard DeleteObject(pen)

    if n.isNotable or n.isKeystone:
      drawText(hdc, n.name, RECT(left: p.x + rad + 4, top: p.y - 8, right: p.x + rad + 185, bottom: p.y + 12),
               col, fontSmall)

proc extractXmlAttr(chunk, attr: string): string =
  let k = attr & "=\""
  let p = chunk.find(k)
  if p < 0: return ""
  let q = chunk.find('"', p + k.len)
  if q < 0: return ""
  chunk[p + k.len ..< q]

proc buildRadialTree*(title: string, nodeIds: seq[int]): TreePlan =
  result.title = title
  result.cam = TreeCamera(panX: 0.0, panY: 0.0, zoom: 1.0)
  result.byId = initTable[int, int]()
  let count = min(64, nodeIds.len)
  for i in 0 ..< count:
    let nid = nodeIds[i]
    let ring = 1 + (i div 12)
    let angle = float(i mod 12) * (2.0 * PI / 12.0) + float(ring) * 0.25
    let radius = float(ring) * 48.0
    let x = cos(angle) * radius
    let y = sin(angle) * radius
    var nbrs: seq[int]
    if i > 0:
      nbrs.add(nodeIds[i - 1])
    let isKey = (i == 0 or i == count - 1)
    let notableFlag = (i mod 5 == 0)
    result.nodes.add(TreeNode(
      id: nid, x: x, y: y, name: "Nó #" & $nid,
      isNotable: notableFlag, isKeystone: isKey,
      status: if i < count div 3: tkKeep else: tkTake,
      neighbors: nbrs,
    ))
    result.byId[nid] = i

proc importPobXml*(xmlText: string): TreePlan =
  ## Parses Path of Building 2 XML (`<Build ...>` and `<Spec nodes="..."/>`) into TreePlan.
  var className = "Exile"
  var ascName = ""
  let bPos = xmlText.find("<Build ")
  if bPos >= 0:
    let bEnd = xmlText.find('>', bPos)
    if bEnd > bPos:
      let tag = xmlText[bPos .. bEnd]
      let cn = extractXmlAttr(tag, "className")
      if cn.len > 0: className = cn
      ascName = extractXmlAttr(tag, "ascendClassName")

  var nodeIds: seq[int]
  var specPos = xmlText.find("<Spec ")
  while specPos >= 0:
    let sEnd = xmlText.find('>', specPos)
    if sEnd < 0: break
    let tag = xmlText[specPos .. sEnd]
    let nodesStr = extractXmlAttr(tag, "nodes")
    if nodesStr.len > 0:
      for part in nodesStr.split(','):
        let t = part.strip()
        if t.len > 0:
          try: nodeIds.add(parseInt(t))
          except CatchableError: discard
      if nodeIds.len > 0: break
    specPos = xmlText.find("<Spec ", sEnd)

  if nodeIds.len == 0:
    return defaultTreePlan()
  let title = "PoB2: " & className & (if ascName.len > 0: " (" & ascName & ")" else: "") & " · " & $nodeIds.len & " nós"
  buildRadialTree(title, nodeIds)

proc parseMaxrollPlannerJson*(jsonText: string): TreePlan =
  ## Parses Maxroll planner JSON (`planners.maxroll.gg/profiles/poe2/<id>`) into TreePlan.
  try:
    let root = parseJson(jsonText)
    if root.kind != JObject: return defaultTreePlan()
    var title = if root.hasKey("name") and root["name"].kind == JString: root["name"].getStr("") else: ""
    var dataNode = root{"data"}
    if dataNode != nil and dataNode.kind == JString:
      dataNode = parseJson(dataNode.getStr("{}"))
    if dataNode == nil or dataNode.kind != JObject:
      dataNode = root
    if not dataNode.hasKey("profiles") or dataNode["profiles"].kind != JArray or dataNode["profiles"].len == 0:
      return defaultTreePlan()

    let prof = dataNode["profiles"][0]
    let profName = if prof.hasKey("name") and prof["name"].kind == JString: prof["name"].getStr("") else: ""
    let ascCode = if prof.hasKey("ascendancy") and prof["ascendancy"].kind == JString: prof["ascendancy"].getStr("") else: ""
    var orderedIds: seq[int]
    var activeSet = initHashSet[int]()

    let variants = prof{"passives", "variants"}
    if variants != nil and variants.kind == JArray and variants.len > 0:
      let hist = variants[0]{"history"}
      if hist != nil and hist.kind == JArray:
        for h in hist.elems:
          if h.kind == JInt:
            let nid = h.getInt(0)
            if nid > 0 and nid notin activeSet:
              activeSet.incl(nid); orderedIds.add(nid)
          elif h.kind == JObject:
            if h.hasKey("id") and h["id"].kind in {JInt, JFloat}:
              let nid = h["id"].getInt(0)
              if nid > 0 and nid notin activeSet:
                activeSet.incl(nid); orderedIds.add(nid)
            if h.hasKey("add") and h["add"].kind == JArray:
              for a in h["add"].elems:
                let nid = if a.kind == JInt: a.getInt(0)
                          elif a.kind == JObject and a.hasKey("id"): a["id"].getInt(0)
                          else: 0
                if nid > 0 and nid notin activeSet:
                  activeSet.incl(nid); orderedIds.add(nid)
            if h.hasKey("remove") and h["remove"].kind == JArray:
              for r in h["remove"].elems:
                let nid = if r.kind == JInt: r.getInt(0)
                          elif r.kind == JObject and r.hasKey("id"): r["id"].getInt(0)
                          else: 0
                if nid > 0 and nid in activeSet:
                  activeSet.excl(nid)

    var finalIds: seq[int]
    for nid in orderedIds:
      if nid in activeSet: finalIds.add(nid)
    if finalIds.len == 0:
      return defaultTreePlan()

    let label = if title.len > 0: title elif profName.len > 0: profName else: "Maxroll Planner"
    result = buildRadialTree("Maxroll: " & label & " · " & $finalIds.len & " nós", finalIds)
    result.ascendancy = ascCode
    result.sourceKind = "Maxroll"
  except CatchableError:
    result = defaultTreePlan()

proc parseMobalyticsNodeSlugs*(htmlOrJson: string): seq[int] =
  ## Extracts unique passive IDs (`node-12345`) from Mobalytics SSR HTML or GraphQL JSON.
  var seen = initHashSet[int]()
  var pos = 0
  while pos < htmlOrJson.len:
    let idx = htmlOrJson.find("node-", pos)
    if idx < 0: break
    var j = idx + 5
    var digits = ""
    while j < htmlOrJson.len and htmlOrJson[j].isDigit and digits.len < 7:
      digits.add(htmlOrJson[j])
      inc j
    if digits.len >= 2:
      try:
        let nid = parseInt(digits)
        if nid > 0 and nid notin seen:
          seen.incl(nid)
          result.add(nid)
      except CatchableError: discard
    pos = idx + 5

proc extractMaxrollProfileId(html: string): string =
  const key = "data-poe2-profile=\""
  let p = html.find(key)
  if p >= 0:
    let q = html.find('"', p + key.len)
    if q > p: return html[p + key.len ..< q]
  ""

proc splitHttpsUrl(url: string): tuple[ok: bool, host, path: string] =
  if not url.startsWith("https://"): return
  let rest = url[8 .. ^1]
  let slash = rest.find('/')
  if slash < 0: return (true, rest, "/")
  (true, rest[0 ..< slash], rest[slash .. ^1])

proc importBuildUrl*(url: string): TreePlan =
  ## Fetches and parses Maxroll Planner/Guide, Mobalytics, or pobb.in URLs into TreePlan.
  let u = url.strip()
  if u.len == 0: return defaultTreePlan()
  var src = "Web"
  if "maxroll.gg" in u: src = "Maxroll"
  elif "mobalytics.gg" in u: src = "Mobalytics"
  elif "pobb.in" in u: src = "pobb.in"
  elif "poe.ninja" in u: src = "poe.ninja"

  let parts = splitHttpsUrl(u)
  if parts.ok:
    if src == "Maxroll":
      var profileId = ""
      let planTag = "/poe2/planner/"
      let pp = parts.path.find(planTag)
      if pp >= 0:
        profileId = parts.path[pp + planTag.len .. ^1].split({'?', '#', '/'})[0]
      else:
        let gResp = httpRequest("GET", parts.host, parts.path, "Accept: text/html\r\n", "", 8000)
        if gResp.statusCode == 200:
          profileId = extractMaxrollProfileId(gResp.body)
      if profileId.len > 0:
        let pResp = httpRequest("GET", "planners.maxroll.gg", "/profiles/poe2/" & profileId, "Accept: application/json\r\n", "", 8000)
        if pResp.statusCode == 200 and pResp.body.len > 0:
          let parsed = parseMaxrollPlannerJson(pResp.body)
          if parsed.nodes.len > 0 and parsed.sourceKind == "Maxroll":
            result = parsed
            result.link = u
            return
    elif src == "Mobalytics":
      let mResp = httpRequest("GET", parts.host, parts.path, "Accept: text/html\r\n", "", 8000)
      if mResp.statusCode == 200:
        let ids = parseMobalyticsNodeSlugs(mResp.body)
        if ids.len > 0:
          result = buildRadialTree("Mobalytics · " & $ids.len & " nós", ids)
          result.sourceKind = "Mobalytics"
          result.link = u
          return
    elif src == "pobb.in":
      let slug = parts.path.strip(chars = {'/'}).split({'?', '#', '/'})[0]
      if slug.len > 0:
        let rawResp = httpRequest("GET", "pobb.in", "/" & slug & "/raw", "Accept: text/plain\r\n", "", 8000)
        if rawResp.statusCode == 200 and "<Spec " in rawResp.body:
          result = importPobXml(rawResp.body)
          result.sourceKind = "pobb.in"
          result.link = u
          return

  result = defaultTreePlan()
  result.sourceKind = src
  result.link = u
  result.title = src & ": " & u[max(0, u.rfind('/') + 1) .. ^1]

proc stripBuildMarkup*(s: string): string =
  ## Removes PoE 2 rich-text markup tags (`<b>`, `<m>`, `<s>`, `<i>`, `<rgb(...)>`, `{`, `}`).
  var outStr = newStringOfCap(s.len)
  var i = 0
  while i < s.len:
    let ch = s[i]
    if ch == '<':
      let closePos = s.find('>', i + 1)
      if closePos > i:
        i = closePos + 1
        continue
    elif ch == '{' or ch == '}':
      inc i
      continue
    elif ch == '\r':
      inc i
      continue
    outStr.add(ch)
    inc i
  outStr.strip()

proc jStrSafe(obj: JsonNode, key: string, def = ""): string =
  if obj != nil and obj.kind == JObject and obj.hasKey(key) and obj[key].kind == JString:
    return obj[key].getStr(def)
  def

proc parseInterval(obj: JsonNode): tuple[minL, maxL: int] =
  result = (1, 100)
  if obj != nil and obj.kind == JObject and obj.hasKey("level_interval") and obj["level_interval"].kind == JArray:
    let arr = obj["level_interval"]
    if arr.len >= 1 and arr[0].kind in {JInt, JFloat}:
      result.minL = arr[0].getInt(1)
    if arr.len >= 2 and arr[1].kind in {JInt, JFloat}:
      result.maxL = arr[1].getInt(100)

proc cleanSkillName(rawId: string): string =
  var s = rawId
  for prefix in ["Metadata/Items/Gems/SkillGem", "Metadata/Items/Gems/SupportGem", "Metadata/Items/Gems/"]:
    if s.startsWith(prefix):
      s = s[prefix.len .. ^1]
      break
  result = ""
  for i, ch in s:
    if i > 0 and ch in {'A'..'Z'} and s[i - 1] in {'a'..'z'}:
      result.add(' ')
    result.add(ch)
  if result.len == 0: result = rawId

proc extractPassiveLabel(nodeId, additionalText: string): string =
  let clean = stripBuildMarkup(additionalText)
  if clean.len > 0:
    for rawLine in clean.splitLines():
      let ln = rawLine.strip()
      if ln.len == 0: continue
      if ln.startsWith("Next node:"):
        let v = ln["Next node:".len .. ^1].strip()
        if v.len > 0: return v
      elif ln.startsWith("- Next node:"):
        let v = ln["- Next node:".len .. ^1].strip()
        if v.len > 0: return v
    for rawLine in clean.splitLines():
      let ln = rawLine.strip()
      if ln.len > 0 and not ln.startsWith("Allocation Step"):
        return ln
  nodeId

proc importPoe2BuildJson*(jsonText: string, charLevel = 1): TreePlan =
  ## Parses PoE 2 / Maxroll `.build` JSON files (`passives`, `skills`, `inventory_slots`).
  result.cam = TreeCamera(panX: 0.0, panY: 0.0, zoom: 1.0)
  result.byId = initTable[int, int]()
  result.sourceKind = ".build"
  let lv = max(1, charLevel)
  try:
    let root = parseJson(jsonText)
    if root.kind != JObject:
      return defaultTreePlan()

    let bName = jStrSafe(root, "name", "Build .build")
    result.author = jStrSafe(root, "author")
    result.link = jStrSafe(root, "link")
    result.ascendancy = jStrSafe(root, "ascendancy")

    if root.hasKey("passives") and root["passives"].kind == JArray:
      let pArr = root["passives"]
      for i, p in pArr.elems:
        if p.kind != JObject: continue
        let keyId = jStrSafe(p, "id", "node_" & $(i + 1))
        let iv = parseInterval(p)
        let addText = jStrSafe(p, "additional_text")
        let label = extractPassiveLabel(keyId, addText)
        let lowKey = keyId.toLowerAscii()
        let isKey = ("keystone" in lowKey) or (i == 0)
        let notableFlag = ("notable" in lowKey) or ("ascendancy" in lowKey) or (label != keyId)
        let st = if lv >= iv.minL and lv <= iv.maxL: tkTake
                 elif lv > iv.maxL and iv.maxL < 100: tkRemove
                 else: tkKeep

        let ring = 1 + (i div 10)
        let angle = float(i mod 10) * (2.0 * PI / 10.0) + float(ring) * 0.28
        let radius = 36.0 + float(ring) * 44.0
        var nbrs: seq[int]
        if i > 0:
          nbrs.add(i)
        let nid = i + 1
        result.nodes.add(TreeNode(
          id: nid,
          nodeKey: keyId,
          x: cos(angle) * radius,
          y: sin(angle) * radius,
          name: label,
          isNotable: notableFlag,
          isKeystone: isKey,
          minLevel: iv.minL,
          maxLevel: iv.maxL,
          note: stripBuildMarkup(addText),
          status: st,
          neighbors: nbrs,
        ))
        result.byId[nid] = i

    if root.hasKey("skills") and root["skills"].kind == JArray:
      for sk in root["skills"]:
        if sk.kind != JObject: continue
        let sid = jStrSafe(sk, "id")
        if sid.len == 0: continue
        let iv = parseInterval(sk)
        result.skills.add(BuildSkill(
          id: sid,
          name: cleanSkillName(sid),
          minLevel: iv.minL,
          maxLevel: iv.maxL,
        ))

    if root.hasKey("inventory_slots") and root["inventory_slots"].kind == JArray:
      for sl in root["inventory_slots"]:
        if sl.kind != JObject: continue
        let invId = jStrSafe(sl, "inventory_id")
        if invId.len == 0: continue
        let iv = parseInterval(sl)
        let clean = stripBuildMarkup(jStrSafe(sl, "additional_text"))
        var summary = ""
        for ln in clean.splitLines():
          let t = ln.strip()
          if t.len > 0:
            summary = t
            break
        result.slots.add(BuildSlot(
          inventoryId: invId,
          minLevel: iv.minL,
          maxLevel: iv.maxL,
          summary: summary,
        ))

    if result.nodes.len == 0:
      return defaultTreePlan()
    result.title = bName & " · " & $result.nodes.len & " nós"
    result.rawBuild = jsonText
  except CatchableError:
    return defaultTreePlan()

proc loadPoe2BuildFile*(path: string, charLevel = 1): TreePlan =
  if not fileExists(path):
    return defaultTreePlan()
  try:
    result = importPoe2BuildJson(readFile(path), charLevel)
  except CatchableError:
    result = defaultTreePlan()

