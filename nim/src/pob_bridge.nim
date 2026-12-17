## Path of Building 2 local detection, Lua worker bridge (std/osproc),
## and native item upgrade comparator (Ctrl+Shift+C).

import std/[os, osproc, streams, json, strutils]
import item_parser

type
  PobStatus* = object
    installed*: bool
    pobDir*: string
    luaExe*: string
    buildsFound*: seq[string]

  ItemCompareVerdict* = object
    scoreDelta*: float
    verdict*: string     ## "Upgrade", "Sidegrade", "Downgrade"
    reasons*: seq[string]

proc findPob2Installation*(): PobStatus =
  var dirs: seq[string]
  for envK in ["APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"]:
    let v = getEnv(envK)
    if v.len > 0:
      dirs.add(v / "Path of Building Community (PoE2)")
      dirs.add(v / "Programs" / "Path of Building Community (PoE2)")
  for d in dirs:
    if dirExists(d):
      result.installed = true
      result.pobDir = d
      for cand in ["luajit.exe", "lua.exe", "Path of Building.exe"]:
        if fileExists(d / cand):
          result.luaExe = d / cand
          break
      break

  let docBuilds = getEnv("USERPROFILE") / "Documents" / "Path of Building (PoE2)" / "Builds"
  if dirExists(docBuilds):
    for kind, path in walkDir(docBuilds):
      if kind == pcFile and path.endsWith(".xml"):
        result.buildsFound.add(path)

proc callPobLuaWorker*(luaExe, bridgeScript, reqJson: string): string =
  ## Invokes PoB2 headless Lua worker cleanly via std/osproc (closes stdin immediately, streams stdout).
  if luaExe.len == 0 or not fileExists(luaExe) or not fileExists(bridgeScript):
    return ""
  try:
    var p = startProcess(luaExe, args = [bridgeScript], options = {poUsePath})
    defer: p.close()
    p.inputStream.writeLine(reqJson)
    p.inputStream.close()
    var outLines: seq[string]
    while not p.outputStream.atEnd():
      outLines.add(p.outputStream.readLine())
    discard p.waitForExit()
    return outLines.join("\n")
  except CatchableError:
    return ""

proc scoreModLine(line: string): float =
  let low = line.toLowerAscii()
  var val = 0.0
  # extract first number
  var i = 0
  while i < low.len and not low[i].isDigit: inc i
  var j = i
  while j < low.len and (low[j].isDigit or low[j] == '.'): inc j
  if j > i:
    try: val = parseFloat(low[i ..< j])
    except CatchableError: val = 1.0

  if "movement speed" in low or "velocidade de movimento" in low:
    return val * 3.0
  if "maximum life" in low or "vida máxima" in low:
    return val * 0.8
  if "to spirit" in low or "ao espírito" in low:
    return val * 2.2
  if "resistance" in low or "resistência" in low:
    if "all elemental" in low or "todas as resistências" in low:
      return val * 2.5
    return val * 0.9
  if "level of all" in low or "nível de todas" in low:
    return val * 28.0
  if "critical strike" in low or "crítico" in low:
    return val * 1.1
  if "attack speed" in low or "cast speed" in low or "velocidade de ataque" in low or "velocidade de conjuração" in low:
    return val * 1.8
  if "energy shield" in low or "escudo de energia" in low:
    return val * 0.35
  1.0

proc scoreItem*(it: ParsedItem): float =
  if not it.valid: return 0.0
  result += it.totalDps * 0.45
  result += float(it.sockets) * 8.0
  result += float(it.quality) * 0.3
  for m in it.implicits:
    result += scoreModLine(m) * 0.8
  for m in it.explicits:
    result += scoreModLine(m)

proc compareItems*(equipped, candidate: ParsedItem): ItemCompareVerdict =
  let sEq = scoreItem(equipped)
  let sCand = scoreItem(candidate)
  result.scoreDelta = sCand - sEq

  if candidate.totalDps > 0.0 or equipped.totalDps > 0.0:
    let dDps = candidate.totalDps - equipped.totalDps
    let sign = if dDps >= 0: "+" else: ""
    result.reasons.add("DPS Total: " & sign & formatFloat(dDps, ffDecimal, 1))

  if candidate.sockets != equipped.sockets:
    let ds = candidate.sockets - equipped.sockets
    result.reasons.add("Sockets: " & (if ds >= 0: "+" else: "") & $ds)

  if candidate.explicits.len != equipped.explicits.len:
    result.reasons.add("Mods explícitos: " & $equipped.explicits.len & " -> " & $candidate.explicits.len)

  if result.scoreDelta > 5.0:
    result.verdict = "UPGRADE (+" & formatFloat(result.scoreDelta, ffDecimal, 1) & " pts)"
  elif result.scoreDelta < -5.0:
    result.verdict = "PIORA (" & formatFloat(result.scoreDelta, ffDecimal, 1) & " pts)"
  else:
    result.verdict = "EQUIVALENTE (" & formatFloat(result.scoreDelta, ffDecimal, 1) & " pts)"
