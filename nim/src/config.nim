## Configuration and PoE2 path / asset root auto-detection.

import std/[os, json, strutils, times, algorithm]

type
  AppConfig* = object
    lang*: string              ## "pt" or "en"
    clientLogPath*: string
    league*: string
    character*: string
    hudX*: int32
    hudY*: int32
    hudLocked*: bool
    restoreClipboard*: bool
    ctrlWheelStash*: bool
    opacity*: uint8            ## 140..255
    selectedBuildId*: string
    tradeCookie*: string       ## Optional POESESSID=... (stored locally, sent only to pathofexile2.com)

  HotkeyCombo* = object
    valid*: bool
    vk*: int32
    ctrl*, alt*, shift*: bool

proc parseHotkeyAccelerator*(accel: string): HotkeyCombo =
  let raw = accel.strip()
  if raw.len == 0: return HotkeyCombo()
  var ctrl = false
  var alt = false
  var shift = false
  var keyTok = ""
  for part in raw.split('+'):
    let tok = part.strip()
    if tok.len == 0: continue
    let low = tok.toLowerAscii()
    case low
    of "ctrl", "control", "commandorcontrol": ctrl = true
    of "alt", "option": alt = true
    of "shift": shift = true
    else: keyTok = low
  if keyTok.len == 0: return HotkeyCombo()
  var vk = 0'i32
  if keyTok.len == 1 and keyTok[0] in {'a'..'z'}:
    vk = int32(ord(keyTok[0].toUpperAscii()))
  elif keyTok.len == 1 and keyTok[0] in {'0'..'9'}:
    vk = int32(ord(keyTok[0]))
  elif keyTok.startsWith("f") and keyTok.len in 2..3:
    try:
      let fn = parseInt(keyTok[1 .. ^1])
      if fn in 1..12: vk = int32(0x70 + fn - 1)
    except CatchableError: discard
  else:
    case keyTok
    of "tab": vk = 0x09
    of "space": vk = 0x20
    of "insert", "ins": vk = 0x2D
    of "delete", "del": vk = 0x2E
    of "home": vk = 0x24
    of "end": vk = 0x23
    of "pageup", "pgup": vk = 0x21
    of "pagedown", "pgdn": vk = 0x22
    of "capslock", "caps": vk = 0x14
    of "escape", "esc": vk = 0x1B
    else: vk = 0
  if vk == 0: return HotkeyCombo()
  HotkeyCombo(valid: true, vk: vk, ctrl: ctrl, alt: alt, shift: shift)

const
  DefaultConfigFile* = "guia-nim-config.json"
  LogFileNames* = ["Client.txt", "KakaoClient.txt", "LatestClient.txt"]

proc defaultConfig*(): AppConfig =
  AppConfig(
    lang: "pt",
    clientLogPath: "",
    league: "Standard",
    character: "",
    hudX: 24,
    hudY: 24,
    hudLocked: true,
    restoreClipboard: true,
    ctrlWheelStash: true,
    opacity: 235,
    selectedBuildId: "gemling-grenades",
  )

proc findRepoRoot*(): string =
  ## Finds the repository root containing `renderer/public/data/guide.json`.
  var candidates = @[
    getCurrentDir(),
    parentDir(getCurrentDir()),
    getAppDir(),
    parentDir(getAppDir()),
    parentDir(parentDir(getAppDir())),
  ]
  for base in candidates:
    if base.len == 0: continue
    if fileExists(base / "renderer" / "public" / "data" / "guide.json"):
      return base
  getCurrentDir()

proc dataDir*(repoRoot: string): string =
  repoRoot / "renderer" / "public" / "data"

proc buildsDir*(repoRoot: string): string =
  repoRoot / "content" / "builds"

proc parseSteamLibraries(vdfPath: string): seq[string] =
  if not fileExists(vdfPath): return @[]
  try:
    for line in lines(vdfPath):
      let low = line.strip()
      if low.startsWith("\"path\""):
        let parts = low.split('"')
        if parts.len >= 4:
          result.add(parts[3].replace("\\\\", "\\"))
  except CatchableError:
    discard

proc findClientLogs*(): seq[tuple[path: string, mtime: Time]] =
  var steamRoots: seq[string] = @[
    r"C:\Program Files (x86)\Steam",
    r"C:\Program Files\Steam",
  ]
  for c in 'C' .. 'Z':
    let drv = $c & ":\\"
    if dirExists(drv):
      steamRoots.add(drv & "Steam")
      steamRoots.add(drv & "SteamLibrary")

  var expandedLibs: seq[string]
  for sr in steamRoots:
    if dirExists(sr / "steamapps"):
      expandedLibs.add(sr)
      for lib in parseSteamLibraries(sr / "steamapps" / "libraryfolders.vdf"):
        if lib notin expandedLibs:
          expandedLibs.add(lib)

  var gameFolders: seq[string]
  for lib in expandedLibs:
    gameFolders.add(lib / "steamapps" / "common" / "Path of Exile 2")

  for c in 'C' .. 'Z':
    let drv = $c & ":\\"
    if not dirExists(drv): continue
    for sub in [
      r"Program Files (x86)\Grinding Gear Games\Path of Exile 2",
      r"Program Files\Grinding Gear Games\Path of Exile 2",
      r"Grinding Gear Games\Path of Exile 2",
      r"Games\Path of Exile 2",
      r"Jogos\Path of Exile 2",
      r"Jogos\Grinding Gear Games\Path of Exile 2",
      r"Program Files\Epic Games\PathOfExile2",
      r"Epic Games\PathOfExile2",
    ]:
      gameFolders.add(drv & sub)

  var seen: seq[string]
  for gf in gameFolders:
    for fname in LogFileNames:
      let p = gf / "logs" / fname
      let low = p.toLowerAscii()
      if low notin seen and fileExists(p):
        seen.add(low)
        try:
          let info = getFileInfo(p)
          result.add((p, info.lastWriteTime))
        except CatchableError:
          result.add((p, fromUnix(0)))

  result.sort(proc(a, b: tuple[path: string, mtime: Time]): int =
    cmp(b.mtime.toUnix, a.mtime.toUnix)
  )

proc detectBestClientLog*(): string =
  let found = findClientLogs()
  if found.len > 0: found[0].path else: ""

proc configFilePath*(repoRoot: string): string =
  let appCfg = getAppDir() / DefaultConfigFile
  if fileExists(appCfg): return appCfg
  let repoCfg = repoRoot / "nim" / DefaultConfigFile
  if fileExists(repoCfg): return repoCfg
  appCfg

proc loadConfig*(repoRoot: string): AppConfig =
  result = defaultConfig()
  let p = configFilePath(repoRoot)
  if fileExists(p):
    try:
      let node = parseFile(p)
      if node.hasKey("lang"): result.lang = node["lang"].getStr("pt")
      if node.hasKey("clientLogPath"): result.clientLogPath = node["clientLogPath"].getStr("")
      if node.hasKey("league"): result.league = node["league"].getStr("Standard")
      if node.hasKey("character"): result.character = node["character"].getStr("")
      if node.hasKey("hudX"): result.hudX = int32(node["hudX"].getInt(24))
      if node.hasKey("hudY"): result.hudY = int32(node["hudY"].getInt(24))
      if node.hasKey("hudLocked"): result.hudLocked = node["hudLocked"].getBool(true)
      if node.hasKey("restoreClipboard"): result.restoreClipboard = node["restoreClipboard"].getBool(true)
      if node.hasKey("ctrlWheelStash"): result.ctrlWheelStash = node["ctrlWheelStash"].getBool(true)
      if node.hasKey("opacity"): result.opacity = uint8(clamp(node["opacity"].getInt(235), 120, 255))
      if node.hasKey("selectedBuildId"): result.selectedBuildId = node["selectedBuildId"].getStr("gemling-grenades")
      if node.hasKey("tradeCookie"): result.tradeCookie = node["tradeCookie"].getStr("")
    except CatchableError:
      discard
  if result.tradeCookie.len == 0:
    result.tradeCookie = getEnv("POE_TRADE_COOKIE")
  if result.clientLogPath.len == 0 or not fileExists(result.clientLogPath):
    let detected = detectBestClientLog()
    if detected.len > 0:
      result.clientLogPath = detected

proc saveConfig*(cfg: AppConfig, repoRoot: string) =
  let p = configFilePath(repoRoot)
  let obj = %*{
    "lang": cfg.lang,
    "clientLogPath": cfg.clientLogPath,
    "league": cfg.league,
    "character": cfg.character,
    "hudX": cfg.hudX,
    "hudY": cfg.hudY,
    "hudLocked": cfg.hudLocked,
    "restoreClipboard": cfg.restoreClipboard,
    "ctrlWheelStash": cfg.ctrlWheelStash,
    "opacity": int(cfg.opacity),
    "selectedBuildId": cfg.selectedBuildId,
  }
  try:
    writeFile(p, pretty(obj))
  except CatchableError:
    discard
