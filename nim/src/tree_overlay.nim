## Native GDI Passive Tree Overlay (Alt+T) with pan/zoom and Take/Keep/Remove nodes.

import std/[os, json, strutils, tables]
import win32

type
  TreeNodeKind* = enum
    tkKeep = "Manter"
    tkTake = "Pegar"
    tkRemove = "Remover"

  TreeNode* = object
    id*: int
    x*, y*: float
    name*: string
    isNotable*: bool
    isKeystone*: bool
    status*: TreeNodeKind
    neighbors*: seq[int]

  TreeCamera* = object
    panX*, panY*: float
    zoom*: float

  TreePlan* = object
    title*: string
    nodes*: seq[TreeNode]
    byId*: Table[int, int]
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
