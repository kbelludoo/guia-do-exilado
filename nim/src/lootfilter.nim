## PoE 2 Item Filter discovery, header parsing, backup-safe injection, and /itemfilter reload.

import std/[os, strutils, algorithm]

type
  FilterHeader* = object
    name*: string
    realm*: string
    version*: string
    strictness*: string
    style*: string

  LootFilterInfo* = object
    name*: string
    path*: string
    isOnline*: bool
    hasCustomBlock*: bool
    header*: FilterHeader

const
  BlockBegin = "# === GUIA DO EXILADO BEGIN ==="
  BlockEnd   = "# === GUIA DO EXILADO END ==="

proc gameFilterDirs*(): seq[string] =
  var roots: seq[string]
  for envKey in ["USERPROFILE", "OneDrive", "OneDriveConsumer", "OneDriveCommercial"]:
    let v = getEnv(envKey)
    if v.len > 0:
      roots.add(v / "Documents")
      roots.add(v / "Documentos")
  var seen: seq[string]
  for r in roots:
    let candidate = r / "My Games" / "Path of Exile 2"
    let low = candidate.toLowerAscii()
    if low notin seen and dirExists(candidate):
      seen.add(low)
      result.add(candidate)

proc parseFilterHeader*(text: string): FilterHeader =
  var count = 0
  for raw in text.splitLines():
    inc count
    if count > 30: break
    let line = raw.strip()
    if line.startsWith("#name:") and result.name.len == 0:
      result.name = line[6 .. ^1].strip()
    elif line.startsWith("#realm:") and result.realm.len == 0:
      result.realm = line[7 .. ^1].strip()
    elif line.startsWith("#version:") and result.version.len == 0:
      result.version = line[9 .. ^1].strip()
    elif line.startsWith("# TYPE:") and result.strictness.len == 0:
      let val = line[7 .. ^1].strip().toUpperAscii()
      if val.len >= 2 and val[0].isDigit and val[1] == '-':
        result.strictness = val
    elif line.startsWith("# STYLE:") and result.style.len == 0:
      result.style = line[8 .. ^1].strip().toUpperAscii()

proc discoverFilters*(): seq[LootFilterInfo] =
  for dir in gameFilterDirs():
    for kind, path in walkDir(dir):
      if kind == pcFile and path.toLowerAscii().endsWith(".filter"):
        var hdr: FilterHeader
        var hasBlk = false
        try:
          let txt = readFile(path)
          hdr = parseFilterHeader(txt)
          hasBlk = BlockBegin in txt
        except CatchableError:
          discard
        result.add(LootFilterInfo(
          name: changeFileExt(extractFilename(path), ""),
          path: path,
          isOnline: false,
          hasCustomBlock: hasBlk,
          header: hdr,
        ))
    let onlineDir = dir / "OnlineFilters"
    if dirExists(onlineDir):
      for kind, path in walkDir(onlineDir):
        if kind == pcFile:
          var hdr: FilterHeader
          try:
            hdr = parseFilterHeader(readFile(path))
          except CatchableError:
            discard
          let nm = if hdr.name.len > 0: hdr.name else: extractFilename(path)
          result.add(LootFilterInfo(
            name: nm,
            path: path,
            isOnline: true,
            hasCustomBlock: false,
            header: hdr,
          ))
  result.sort(proc(a, b: LootFilterInfo): int = cmp(a.name.toLowerAscii(), b.name.toLowerAscii()))

proc injectCustomBlock*(filterPath, customRules: string): bool =
  ## Safely replaces or prepends the Guia do Exilado block, keeping a `.bak` copy.
  if not fileExists(filterPath): return false
  try:
    let original = readFile(filterPath)
    writeFile(filterPath & ".bak", original)
    let bStart = original.find(BlockBegin)
    let bEnd = original.find(BlockEnd)
    var cleaned = original
    if bStart >= 0 and bEnd > bStart:
      cleaned = (original[0 ..< bStart] & original[bEnd + BlockEnd.len .. ^1]).strip(leading = true, trailing = false)
    let blockTxt = BlockBegin & "\n" & customRules.strip() & "\n" & BlockEnd & "\n\n"
    writeFile(filterPath, blockTxt & cleaned)
    true
  except CatchableError:
    false

proc buildCampaignHighlightRules*(highlightBootsMs = true, highlightCurrency = true): string =
  var lines: seq[string]
  if highlightBootsMs:
    lines.add("""Show
    Class == "Boots"
    Rarity <= Rare
    SetBorderColor 104 206 142
    SetFontSize 36""")
  if highlightCurrency:
    lines.add("""Show
    Class == "Stackable Currency"
    BaseType == "Exalted Orb" "Divine Orb" "Orb of Alchemy" "Regal Orb"
    SetBorderColor 228 192 118
    SetFontSize 40""")
  lines.join("\n\n")
