## Non-blocking Client.txt log parser and incremental tailer.
## Mirrors the parsing rules of main/src/host-files/log-watcher.cjs.

import std/[os, strutils, tables]

type
  LogEventKind* = enum
    leNone
    leArea
    leLevel
    leDeath
    leLogin

  LogEvent* = object
    kind*: LogEventKind
    timeStr*: string
    areaId*: string
    areaLevel*: int
    seed*: string
    character*: string
    className*: string
    level*: int
    initial*: bool

  LogWatcher* = object
    filePath*: string
    offset*: int64
    initialized*: bool
    partial*: string
    targetCharacter*: string

const
  BackscanBytes = 3 * 1024 * 1024
  BackscanStepBytes = 4 * 1024 * 1024
  MaxBackscanBytes = 32 * 1024 * 1024
  BuggedAreaIds = {
    "c_g2_9_2_": "c_g2_9_2",
    "c_g3_16_": "c_g3_16",
  }.toTable

  LevelTails = [
    " is now level ",
    " chegou ao nível ",
    " es ahora nivel ",
    " ist jetzt Stufe ",
    " vient de passer au niveau ",
    " достигает ",
    "は現在レベル",
    "의 레벨이 ",
    " 現在等級 ",
  ]

proc normalizeAreaId*(rawId: string): string =
  var id = rawId.toLowerAscii().strip()
  if id in BuggedAreaIds:
    id = BuggedAreaIds[id]
  # Strip leading "c_" when followed by g<digit> or p<digit>.
  if id.len >= 4 and id.startsWith("c_") and id[2] in {'g', 'p'} and id[3].isDigit:
    id = id[2 .. ^1]
  id

proc extractTimestamp(line: string): string =
  if line.len >= 19 and line[4] == '/' and line[7] == '/' and line[10] == ' ':
    return line[0 ..< 19]
  ""

proc parseDigitsPrefix(s: string): int =
  var i = 0
  while i < s.len and s[i].isDigit:
    inc i
  if i == 0: return -1
  try: parseInt(s[0 ..< i])
  except CatchableError: -1

proc parseLogLine*(line: string): LogEvent =
  result.kind = leNone
  result.timeStr = extractTimestamp(line)

  let bracket = line.find(']')
  if bracket < 0:
    if "LOG FILE OPENING" in line:
      result.kind = leLogin
    return

  let afterBracket = line[bracket + 1 .. ^1]

  # 1. Area generation: `] Generating level <N> area "<id>"`
  const areaPrefix = " Generating level "
  if afterBracket.startsWith(areaPrefix):
    let rest = afterBracket[areaPrefix.len .. ^1]
    let areaLv = parseDigitsPrefix(rest)
    let q1 = rest.find(" area \"")
    if areaLv > 0 and q1 >= 0:
      let idStart = q1 + " area \"".len
      let q2 = rest.find('"', idStart)
      if q2 > idStart:
        result.kind = leArea
        result.areaLevel = areaLv
        result.areaId = normalizeAreaId(rest[idStart ..< q2])
        let seedMarker = " with seed "
        let sm = rest.find(seedMarker, q2)
        if sm >= 0:
          result.seed = rest[sm + seedMarker.len .. ^1].strip()
        return

  # 2. System messages `] : <Name> ...`
  if afterBracket.startsWith(" : "):
    let msg = afterBracket[3 .. ^1]
    # Level up: `<Name> (<Class>) <tail><N>`
    let lp = msg.find(" (")
    if lp > 0:
      let rp = msg.find(")", lp + 2)
      if rp > lp + 2:
        let charName = msg[0 ..< lp].strip()
        let clsName = msg[lp + 2 ..< rp].strip()
        let tail = msg[rp + 1 .. ^1]
        for marker in LevelTails:
          let mp = tail.find(marker)
          if mp >= 0:
            let lv = parseDigitsPrefix(tail[mp + marker.len .. ^1])
            if lv > 0:
              result.kind = leLevel
              result.character = charName
              result.className = clsName
              result.level = lv
              return

    # Death: `<Name> has been slain.` / `morreu.`
    let sp = msg.find(' ')
    if sp > 0 and ':' notin msg[0 ..< sp]:
      let who = msg[0 ..< sp]
      let rest = msg[sp + 1 .. ^1].strip()
      if rest in ["has been slain.", "has been slain",
                  "has committed suicide.", "has committed suicide",
                  "morreu.", "morreu"]:
        result.kind = leDeath
        result.character = who
        return

  # 3. Login / connect
  if " connected to " in afterBracket and ".login." in afterBracket:
    result.kind = leLogin
    return

proc readFileSlice(path: string, startPos: int64, length: int): string =
  if length <= 0: return ""
  var f: File
  if not open(f, path, fmRead):
    return ""
  defer: close(f)
  f.setFilePos(startPos)
  result = newString(length)
  let got = f.readBuffer(addr result[0], length)
  if got < length:
    result.setLen(got)

proc initWatcher*(path: string, targetChar = ""): LogWatcher =
  LogWatcher(
    filePath: path,
    offset: 0,
    initialized: false,
    partial: "",
    targetCharacter: targetChar.strip().toLowerAscii(),
  )

proc poll*(w: var LogWatcher): seq[LogEvent] =
  if w.filePath.len == 0 or not fileExists(w.filePath):
    return @[]

  var size: int64 = 0
  try:
    size = getFileSize(w.filePath)
  except CatchableError:
    return @[]

  if not w.initialized:
    w.initialized = true
    let startPos = max(0'i64, size - int64(BackscanBytes))
    let chunk = readFileSlice(w.filePath, startPos, int(size - startPos))
    w.offset = startPos + int64(chunk.len)
    let cut = chunk.rfind('\n')
    let completeRaw = if cut >= 0: chunk[0 .. cut] else: ""
    w.partial = if cut >= 0 and cut + 1 < chunk.len: chunk[cut + 1 .. ^1] else: chunk

    var complete = completeRaw
    var carryPrefix = ""
    if startPos > 0 and completeRaw.len > 0:
      let firstNl = completeRaw.find('\n')
      if firstNl >= 0:
        carryPrefix = completeRaw[0 ..< firstNl]
        complete = completeRaw[firstNl + 1 .. ^1]
      else:
        carryPrefix = completeRaw
        complete = ""

    var lastArea: LogEvent
    var lastLevel: LogEvent
    var loginAfterArea = false
    for line in complete.splitLines():
      let ev = parseLogLine(line)
      case ev.kind
      of leArea:
        lastArea = ev
        loginAfterArea = false
      of leLogin:
        loginAfterArea = true
      of leLevel:
        if w.targetCharacter.len == 0 or ev.character.toLowerAscii() == w.targetCharacter:
          lastLevel = ev
      else:
        discard

    if lastLevel.kind != leLevel and startPos > 0:
      let floorPos = max(0'i64, size - int64(MaxBackscanBytes))
      var curEnd = startPos
      while curEnd > floorPos and lastLevel.kind != leLevel:
        let chunkStart = max(floorPos, curEnd - int64(BackscanStepBytes))
        let chunkLen = int(curEnd - chunkStart)
        let rawChunk = readFileSlice(w.filePath, chunkStart, chunkLen)
        if rawChunk.len == 0:
          break
        let combined = rawChunk & carryPrefix
        var scanText = combined
        if chunkStart > 0:
          let firstNl = combined.find('\n')
          if firstNl >= 0:
            carryPrefix = combined[0 ..< firstNl]
            scanText = combined[firstNl + 1 .. ^1]
          else:
            carryPrefix = combined
            curEnd = chunkStart
            continue
        else:
          carryPrefix = ""
        for line in scanText.splitLines():
          let ev = parseLogLine(line)
          if ev.kind == leLevel:
            if w.targetCharacter.len == 0 or ev.character.toLowerAscii() == w.targetCharacter:
              lastLevel = ev
        curEnd = chunkStart

    if lastLevel.kind == leLevel:
      lastLevel.initial = true
      result.add(lastLevel)
    if lastArea.kind == leArea:
      lastArea.initial = true
      result.add(lastArea)
    if loginAfterArea:
      result.add(LogEvent(kind: leLogin, initial: true))
    return

  # File rotated/recreated
  if size < w.offset:
    w.offset = 0
    w.partial = ""

  if size == w.offset:
    return @[]

  let toRead = min(int(size - w.offset), 1024 * 1024)
  let chunk = readFileSlice(w.filePath, w.offset, toRead)
  if chunk.len == 0:
    return @[]
  w.offset += int64(chunk.len)

  let text = w.partial & chunk
  let cut = text.rfind('\n')
  if cut < 0:
    w.partial = text
    return @[]

  w.partial = if cut + 1 < text.len: text[cut + 1 .. ^1] else: ""
  for line in text[0 .. cut].splitLines():
    let ev = parseLogLine(line)
    if ev.kind != leNone:
      result.add(ev)
