## Local vouch reminders and rating integration (port of main/src/services/vouch-reminders.cjs
## + vouch validation from services-model.cjs). Clean-room Nim 2.4+ (--mm:orc), no std/re.

import std/[json, os, strutils, times]
import win32

const
  VouchDayMs* = 86_400_000'i64
  VouchKeepMs* = 14'i64 * VouchDayMs
  VouchRatedMs* = 30'i64 * VouchDayMs
  VouchMaxKept* = 200
  VouchSkewMinMs* = 10_000'i64
  VouchFinalCodes* = ["already", "not_found", "self", "banned"]
  ServicesHost* = "guia-servicos.zahduk.workers.dev"

type
  VouchReminderItem* = object
    id*: int64
    owner*: string
    character*: string
    title*: string
    itemType*: string
    createdAt*: int64
    askedAt*: int64
    gone*: bool

  VouchRatedEntry* = object
    owner*: string
    character*: string
    at*: int64

  VouchReminderState* = object
    owner*: string
    items*: seq[VouchReminderItem]
    rated*: seq[VouchRatedEntry]
    skew*: int64

var
  gServicesVouchHttpOverride*: proc(bodyJson, bearerToken: string): HttpResponse = nil

proc clipStr(s: string, maxLen: int): string =
  if s.len <= maxLen: s else: s[0 ..< maxLen]

proc cleanServiceId*(n: JsonNode): int64 =
  if n == nil: return 0'i64
  case n.kind
  of JInt:
    let v = n.getBiggestInt(0)
    if v > 0 and v <= 9_999_999_999_999'i64: v else: 0'i64
  of JFloat:
    let f = n.getFloat(0.0)
    if f > 0.0 and f <= 9_999_999_999_999.0 and f == float(int64(f)): int64(f) else: 0'i64
  of JString:
    let s = n.getStr("")
    if s.len == 0 or s.len > 15: return 0'i64
    for ch in s:
      if ch notin {'0'..'9'}: return 0'i64
    try:
      let v = parseBiggestInt(s)
      if v > 0 and v <= 9_999_999_999_999'i64: v else: 0'i64
    except CatchableError:
      0'i64
  else:
    0'i64

proc skewOfHttpDate*(dateHdr: string, pcNowMs: int64): tuple[ok: bool, skew: int64] =
  let s = dateHdr.strip()
  if s.len < 20: return (false, 0'i64)
  var cleaned = s
  if cleaned.endsWith(" GMT"):
    cleaned = cleaned[0 ..< cleaned.len - 4]
  const fmts = ["ddd, dd MMM yyyy HH:mm:ss", "dddd, dd-MMM-yy HH:mm:ss", "ddd MMM d HH:mm:ss yyyy"]
  for f in fmts:
    try:
      let dt = parse(cleaned, f, utc())
      let srvMs = dt.toTime().toUnix() * 1000'i64
      let diff = srvMs - pcNowMs
      if abs(diff) < VouchSkewMinMs: return (true, 0'i64)
      return (true, diff)
    except CatchableError:
      continue
  (false, 0'i64)

proc withReminderSkew*(st: VouchReminderState, hasSkew: bool, skew: int64): VouchReminderState =
  if not hasSkew: return st
  if skew != 0'i64 and abs(skew - st.skew) < VouchSkewMinMs: return st
  if skew == st.skew: return st
  result = st
  result.skew = skew

proc pastMs(n: JsonNode, latestMs: int64): int64 =
  if n == nil or n.kind notin {JInt, JFloat}: return 0'i64
  let v = n.getFloat(0.0)
  if v != v or v <= 0.0: return 0'i64
  min(int64(v), latestMs)

proc cleanItemNode(raw: JsonNode, latestMs: int64): tuple[ok: bool, item: VouchReminderItem] =
  if raw == nil or raw.kind != JObject: return (false, VouchReminderItem())
  let id = cleanServiceId(raw{"id"})
  let createdAt = pastMs(raw{"createdAt"}, latestMs)
  let ch = clipStr(raw{"character"}.getStr(""), 40)
  if id == 0'i64 or createdAt == 0'i64 or ch.len == 0:
    return (false, VouchReminderItem())
  let askedRaw = pastMs(raw{"askedAt"}, latestMs)
  (true, VouchReminderItem(
    id: id,
    owner: clipStr(raw{"owner"}.getStr(""), 40),
    character: ch,
    title: clipStr(raw{"title"}.getStr(""), 80),
    itemType: clipStr(raw{"type"}.getStr(""), 20),
    createdAt: createdAt,
    askedAt: max(askedRaw, createdAt),
    gone: (raw{"gone"} != nil and raw{"gone"}.kind == JBool and raw{"gone"}.getBool(false)),
  ))

proc cleanRemindersFromState(st: VouchReminderState, nowMs, latestMs: int64): VouchReminderState =
  result.owner = clipStr(st.owner, 40)
  result.skew = st.skew
  for it in st.items:
    if result.items.len >= VouchMaxKept: break
    let cAt = if it.createdAt > 0: min(it.createdAt, latestMs) else: 0'i64
    if it.id == 0'i64 or cAt == 0'i64 or it.character.len == 0: continue
    if nowMs - cAt >= VouchKeepMs: continue
    let aAt = max(if it.askedAt > 0: min(it.askedAt, latestMs) else: 0'i64, cAt)
    result.items.add(VouchReminderItem(
      id: it.id,
      owner: clipStr(it.owner, 40),
      character: clipStr(it.character, 40),
      title: clipStr(it.title, 80),
      itemType: clipStr(it.itemType, 20),
      createdAt: cAt,
      askedAt: aAt,
      gone: it.gone,
    ))
  for r in st.rated:
    if result.rated.len >= VouchMaxKept: break
    let atMs = if r.at > 0: min(r.at, latestMs) else: 0'i64
    if r.character.len == 0 or nowMs - atMs >= VouchRatedMs: continue
    result.rated.add(VouchRatedEntry(
      owner: clipStr(r.owner, 40),
      character: clipStr(r.character, 40),
      at: atMs,
    ))

proc cleanRemindersState*(raw: JsonNode, nowMs, latestMs: int64): VouchReminderState =
  if raw == nil or raw.kind != JObject:
    return VouchReminderState()
  result.owner = clipStr(raw{"owner"}.getStr(""), 40)
  let skNode = raw{"skew"}
  if skNode != nil and skNode.kind in {JInt, JFloat}:
    let sv = skNode.getFloat(0.0)
    if sv == sv and sv > -1e15 and sv < 1e15:
      result.skew = int64(sv)
  let itemsNode = raw{"items"}
  if itemsNode != nil and itemsNode.kind == JArray:
    for el in itemsNode:
      if result.items.len >= VouchMaxKept: break
      let c = cleanItemNode(el, latestMs)
      if c.ok and nowMs - c.item.createdAt < VouchKeepMs:
        result.items.add(c.item)
  let ratedNode = raw{"rated"}
  if ratedNode != nil and ratedNode.kind == JArray:
    for el in ratedNode:
      if result.rated.len >= VouchMaxKept: break
      if el == nil or el.kind != JObject: continue
      let ch = clipStr(el{"character"}.getStr(""), 40)
      let atMs = pastMs(el{"at"}, latestMs)
      if ch.len > 0 and nowMs - atMs < VouchRatedMs:
        result.rated.add(VouchRatedEntry(
          owner: clipStr(el{"owner"}.getStr(""), 40),
          character: ch,
          at: atMs,
        ))

proc loadRemindersState*(raw: JsonNode, pcNowMs: int64): VouchReminderState =
  var skewVal = 0'i64
  if raw != nil and raw.kind == JObject:
    let sn = raw{"skew"}
    if sn != nil and sn.kind in {JInt, JFloat}:
      let sv = sn.getFloat(0.0)
      if sv == sv and sv > -1e15 and sv < 1e15:
        skewVal = int64(sv)
  let server = pcNowMs + skewVal
  cleanRemindersState(raw, min(pcNowMs, server), max(pcNowMs, server))

proc wasRated(st: VouchReminderState, character: string): bool =
  for r in st.rated:
    if r.owner == st.owner and r.character == character:
      return true
  false

proc finishReminder*(st: VouchReminderState, id: int64, character: string, atMs: int64): VouchReminderState =
  var who = character
  if who.len == 0:
    for it in st.items:
      if it.id == id:
        who = it.character
        break
  result.owner = st.owner
  result.skew = st.skew
  for it in st.items:
    var cp = it
    if cp.id == id or (who.len > 0 and cp.owner == st.owner and cp.character == who):
      cp.gone = true
    result.items.add(cp)
  if who.len == 0:
    result.rated = st.rated
    return
  var knownIdx = -1
  for i, r in st.rated:
    if r.owner == st.owner and r.character == who:
      knownIdx = i
      break
  if knownIdx >= 0 and st.rated[knownIdx].at >= atMs:
    result.rated = st.rated
    return
  result.rated.add(VouchRatedEntry(owner: st.owner, character: who, at: atMs))
  for i, r in st.rated:
    if i != knownIdx:
      result.rated.add(r)

proc addReminder*(
  st: VouchReminderState,
  req: VouchReminderItem,
  vouched: bool,
  itemType: string,
  nowMs: int64
): VouchReminderState =
  if req.id == 0'i64: return st
  if vouched:
    let cAt = if req.createdAt > 0: min(req.createdAt, nowMs) else: nowMs
    return finishReminder(st, req.id, req.character, cAt)
  for it in st.items:
    if it.id == req.id: return st
  if wasRated(st, req.character): return st
  var next = st
  var added = req
  added.owner = st.owner
  added.itemType = clipStr(itemType, 20)
  next.items = @[added] & st.items
  cleanRemindersFromState(next, nowMs, nowMs)

proc askReminder*(
  st: VouchReminderState,
  req: VouchReminderItem,
  vouched: bool,
  itemType: string,
  nowMs: int64
): VouchReminderState =
  if req.id != 0'i64 and not vouched:
    var oldIdx = -1
    for i, it in st.items:
      if it.id == req.id:
        oldIdx = i
        break
    if oldIdx >= 0 and st.items[oldIdx].gone and not wasRated(st, st.items[oldIdx].character):
      result = st
      result.items[oldIdx].askedAt = nowMs
      result.items[oldIdx].gone = false
      return
  addReminder(st, req, vouched, itemType, nowMs)

proc syncReminders*(st: VouchReminderState, reqs: seq[tuple[item: VouchReminderItem, vouched: bool]], nowMs: int64): VouchReminderState =
  result = st
  for entry in reqs:
    result = addReminder(result, entry.item, entry.vouched, "", nowMs)

proc dismissReminder*(st: VouchReminderState, id: int64): VouchReminderState =
  result = st
  if id <= 0'i64: return
  for i in 0 ..< result.items.len:
    if result.items[i].id == id:
      result.items[i].gone = true

proc signInReminders*(st: VouchReminderState, owner: string): VouchReminderState =
  if owner.len == 0 or st.owner == owner: return st
  result.owner = clipStr(owner, 40)
  result.skew = st.skew
  for it in st.items:
    var cp = it
    if cp.owner.len == 0: cp.owner = result.owner
    result.items.add(cp)
  for r in st.rated:
    var cp = r
    if cp.owner.len == 0: cp.owner = result.owner
    result.rated.add(cp)

proc signOutReminders*(st: VouchReminderState): VouchReminderState =
  if st.owner.len == 0: return st
  result = st
  result.owner = ""

proc remindersForPc*(st: VouchReminderState, pcNowMs: int64): JsonNode =
  result = newJArray()
  let nowServer = pcNowMs + st.skew
  for it in st.items:
    if it.gone or it.owner != st.owner: continue
    if nowServer - it.createdAt >= VouchKeepMs: continue
    result.add(%*{
      "id": it.id,
      "character": it.character,
      "title": it.title,
      "type": it.itemType,
      "askedAt": it.askedAt - st.skew,
      "until": (it.createdAt + VouchKeepMs) - st.skew,
    })

proc toJsonNode*(st: VouchReminderState): JsonNode =
  var items = newJArray()
  for it in st.items:
    items.add(%*{
      "id": it.id,
      "owner": it.owner,
      "character": it.character,
      "title": it.title,
      "type": it.itemType,
      "createdAt": it.createdAt,
      "askedAt": it.askedAt,
      "gone": it.gone,
    })
  var rated = newJArray()
  for r in st.rated:
    rated.add(%*{"owner": r.owner, "character": r.character, "at": r.at})
  %*{
    "owner": st.owner,
    "items": items,
    "rated": rated,
    "skew": st.skew,
  }

proc remindersFilePath*(baseDir: string): string =
  baseDir / "vouch-reminders.json"

proc loadRemindersFromDisk*(baseDir: string, pcNowMs: int64): VouchReminderState =
  let fp = remindersFilePath(baseDir)
  if not fileExists(fp):
    return VouchReminderState()
  try:
    let j = parseFile(fp)
    loadRemindersState(j, pcNowMs)
  except CatchableError:
    VouchReminderState()

proc saveRemindersToDisk*(baseDir: string, st: VouchReminderState) =
  try:
    createDir(baseDir)
    writeFile(remindersFilePath(baseDir), $st.toJsonNode())
  except CatchableError:
    discard

proc hasBlockedLink(s: string): bool =
  let low = s.toLowerAscii()
  if "http:" in low or "https:" in low or "www." in low or "discord.gg" in low or
     "discord.com" in low or "discord.io" in low or "bit.ly" in low or "t.me" in low or
     "@everyone" in low or "@here" in low:
    return true
  const tlds = [".com", ".net", ".org", ".gg", ".io", ".ly", ".br", ".xyz", ".app", ".shop", ".store", ".site", ".link", ".ru", ".cn", ".dev"]
  for tld in tlds:
    var idx = low.find(tld)
    while idx >= 0:
      if idx > 0 and low[idx - 1] in {'a'..'z', '0'..'9', '_', '-'}:
        let afterIdx = idx + tld.len
        if afterIdx >= low.len or low[afterIdx] notin {'a'..'z', '0'..'9'}:
          return true
      idx = low.find(tld, idx + 1)
  false

proc validateVouchPayload*(requestId: int64, stars: int, text: string): tuple[ok: bool, cleanText: string, code: string] =
  if requestId <= 0'i64 or stars < 1 or stars > 5:
    return (false, "", "bad_input")
  var norm = newStringOfCap(text.len)
  var lastSpace = true
  for ch in text:
    let b = ord(ch)
    if b < 0x20 or b == 0x7f:
      if not lastSpace:
        norm.add(' ')
        lastSpace = true
    elif ch == ' ':
      if not lastSpace:
        norm.add(' ')
        lastSpace = true
    else:
      norm.add(ch)
      lastSpace = false
  let trimmed = norm.strip()
  if trimmed.len > 300:
    return (false, "", "bad_input")
  if trimmed.len > 0 and (trimmed[0] == '/' or trimmed[0] == '@' or hasBlockedLink(trimmed)):
    return (false, "", "bad_input")
  (true, trimmed, "")

proc vouchErrorText(code, lang: string): string =
  let pt = lang.toLowerAscii().startsWith("pt")
  case code
  of "bad_input":
    if pt: "Avaliação inválida (use 1 a 5 estrelas e sem links)." else: "Invalid rating (use 1 to 5 stars and no links)."
  of "login":
    if pt: "Entre com sua conta de Serviços para avaliar." else: "Sign in to your Services account to rate."
  of "already":
    if pt: "Este pedido já foi avaliado." else: "This request was already rated."
  of "not_found":
    if pt: "Pedido não encontrado no servidor." else: "Request not found on server."
  of "self":
    if pt: "Você não pode avaliar seu próprio serviço." else: "You cannot rate your own service."
  of "banned":
    if pt: "Conta suspensa para avaliações." else: "Account suspended from rating."
  of "offline":
    if pt: "Sem conexão com o servidor de Serviços." else: "No connection to Services server."
  else:
    if pt: "Não foi possível enviar a avaliação." else: "Could not send rating."

proc readServicesBearerToken(baseDir: string): string =
  let fp = baseDir / "services-session.dpapi"
  if not fileExists(fp): return ""
  try:
    let dec = dpapiDecrypt(readFile(fp)).strip()
    if dec.len >= 20 and dec.len <= 128:
      return dec
  except CatchableError:
    discard
  ""

proc rateServiceReminder*(
  st: var VouchReminderState,
  baseDir: string,
  requestId: int64,
  stars: int,
  text: string,
  pcNowMs: int64,
  lang = "pt-BR",
  tokenOverride = ""
): tuple[ok: bool, changed: bool, code, error: string] =
  let val = validateVouchPayload(requestId, stars, text)
  if not val.ok:
    return (false, false, val.code, vouchErrorText(val.code, lang))
  let tok = if tokenOverride.len > 0: tokenOverride else: readServicesBearerToken(baseDir)
  if tok.len == 0 and gServicesVouchHttpOverride == nil:
    return (false, false, "login", vouchErrorText("login", lang))
  let bodyJson = $(%*{"requestId": requestId, "stars": stars, "text": val.cleanText})
  let resp = if gServicesVouchHttpOverride != nil:
    gServicesVouchHttpOverride(bodyJson, tok)
  else:
    let hdrs = "Accept: application/json\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nAuthorization: Bearer " & tok & "\r\n"
    httpRequest("POST", ServicesHost, "/v1/vouches", hdrs, bodyJson, 10000'i32)

  # Try updating clock skew from Date header when present
  if resp.headersRaw.len > 0:
    for line in resp.headersRaw.splitLines():
      if line.toLowerAscii().startsWith("date:"):
        let sk = skewOfHttpDate(line[5 .. ^1], pcNowMs)
        if sk.ok:
          st = withReminderSkew(st, true, sk.skew)
        break

  if resp.statusCode == 200 or resp.statusCode == 201:
    st = finishReminder(st, requestId, "", pcNowMs + st.skew)
    saveRemindersToDisk(baseDir, st)
    return (true, true, "", "")

  var errCode = if resp.statusCode == 0: "offline"
                elif resp.statusCode == 401: "login"
                else: "server"
  if resp.body.len > 0:
    try:
      let ej = parseJson(resp.body)
      if ej.kind == JObject:
        let rc = ej{"code"}.getStr(ej{"error"}.getStr(""))
        if rc.len > 0 and rc.len <= 32:
          errCode = rc
    except CatchableError:
      discard

  var changed = false
  if errCode in VouchFinalCodes:
    st = dismissReminder(st, requestId)
    saveRemindersToDisk(baseDir, st)
    changed = true
  (false, changed, errCode, vouchErrorText(errCode, lang))
