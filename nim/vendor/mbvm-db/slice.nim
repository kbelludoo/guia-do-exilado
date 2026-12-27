## Slice and Query Engine in Pure Nim
## Extends src/csr.nim and src/mbvm8k2.nim to perform zero-allocation symbol lookups,
## type closure expansions, and budgeted context slicing without any external dependencies.

import std/[strutils, tables]
import csr, mbvm8k2
export mbvm8k2

type
  SlicerEngine* = object
    graph*: CSRGraph
    symbols*: seq[SymbolEntry]
    nameToId*: Table[string, int32]

proc initSlicerEngine*(nodeCount: int): SlicerEngine =
  result.symbols = @[]
  result.nameToId = initTable[string, int32]()

proc addSymbol*(eng: var SlicerEngine, sym: SymbolEntry) =
  eng.symbols.add(sym)
  eng.nameToId[sym.name.toLowerAscii] = sym.id
  if sym.pkg.len > 0:
    eng.nameToId[(sym.pkg & "." & sym.name).toLowerAscii] = sym.id

proc buildEngineFromLoaded*(loaded: tuple[symbols: seq[SymbolEntry], graph: CSRGraph]): SlicerEngine =
  result = initSlicerEngine(loaded.symbols.len)
  result.graph = loaded.graph
  for sym in loaded.symbols:
    result.addSymbol(sym)

proc findSymbolId*(eng: SlicerEngine, targetSymbol: string): int32 =
  let key = targetSymbol.toLowerAscii
  if eng.nameToId.hasKey(key):
    return eng.nameToId[key]
  
  # Fuzzy prefix or substring match
  for k, id in eng.nameToId:
    if key in k or k in key:
      return id
  return -1'i32

proc slice*(eng: SlicerEngine, targetSymbol: string, maxDepth: int = 2): seq[SymbolEntry] =
  let rootId = eng.findSymbolId(targetSymbol)
  if rootId == -1:
    return @[]

  var scratch = initScratch(eng.graph.nodeCount)
  let reachable = eng.graph.traverseBFS(rootId, scratch, maxDepth = maxDepth)
  result = @[]
  for r in reachable:
    if r >= 0 and r < eng.symbols.len:
      result.add(eng.symbols[r])

proc estimateTokens*(sym: SymbolEntry): int =
  var chars = sym.name.len + sym.signature.len + sym.pkg.len + 20
  for f in sym.fields:
    chars += f.len + 4
  return max(5, chars div 4)

proc sliceBudget*(eng: SlicerEngine, targetSymbol: string, tokenBudget: int = 400): seq[SymbolEntry] =
  let rootId = eng.findSymbolId(targetSymbol)
  if rootId == -1:
    return @[]

  var scratch = initScratch(eng.graph.nodeCount)
  let reachable = eng.graph.traverseBFS(rootId, scratch, maxDepth = 3)
  
  result = @[]
  var currentTokens = 0
  for r in reachable:
    if r >= 0 and r < eng.symbols.len:
      let sym = eng.symbols[r]
      let cost = estimateTokens(sym)
      if result.len > 0 and (currentTokens + cost) > tokenBudget:
        break
      result.add(sym)
      currentTokens += cost

proc formatSlice*(symbols: seq[SymbolEntry]): string =
  if symbols.len == 0:
    return "@MBVM:slice:empty\n"
  
  var lines: seq[string] = @["@MBVM:slice:target%mode=dynamic_slice\n"]
  var byPkg = initTable[string, seq[SymbolEntry]]()
  for s in symbols:
    let p = if s.pkg.len > 0: s.pkg else: "main"
    if not byPkg.hasKey(p):
      byPkg[p] = @[]
    byPkg[p].add(s)

  for pkgName, symList in byPkg:
    lines.add("📦 pkg " & pkgName)
    for s in symList:
      if s.kind == "type":
        lines.add("  type " & s.name & " struct { " & s.fields.join(", ") & " }")
      else:
        lines.add("  " & (if s.signature.len > 0: s.signature else: "proc " & s.name & "()"))
    lines.add("")
  return lines.join("\n")
