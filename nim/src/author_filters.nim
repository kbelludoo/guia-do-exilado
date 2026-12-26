## Filtros de Autor nativos em Nim — porta 1:1 de
## main/src/lootfilter/{author-filters,author-window}.cjs e lootfilter-ipc.cjs:229-303.
## Zero dependências externas, zero std/re/nre. Compartilha perfil WebView2 de trade_auth.

import std/[os, strutils, json, tables, times, algorithm]
import win32, webview2_host, trade_auth, lootfilter

const
  AuthorSiteOrigin* = "https://www.pathofexile.com"
  AuthorSiteHost = "www.pathofexile.com"
  AuthorProfilePath = "/account/view-profile/Zahduk-0615/item-filters"
  AuthorProfileUrl* = AuthorSiteOrigin & AuthorProfilePath
  AuthorFilterUrlPrefix* = AuthorSiteOrigin & "/item-filter/"
  AuthorMaxHtml* = 1024 * 1024
  AuthorMaxFilters* = 30
  AuthorFreshMs* = 30'i64 * 60'i64 * 1000'i64
  AuthorRetryMs* = 2'i64 * 60'i64 * 1000'i64
  AuthorWinClassName = "GuiaDoExiladoNimAuthorFilter"

  AuthorMonths = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
  AuthorTagOrder = ["campaign", "early", "late", "uber", "endgame"]

var
  gAuthorDataDirOverride*: string = ""
  gAuthorFetchHook*: proc(cookie: string): tuple[ok: bool, html, error: string] = nil
  gAuthorWindowHook*: proc(action, urlOrId: string): tuple[ok: bool, error: string] = nil

  gAuthorLoaded = false
  gAuthorLoadedDir = ""
  gAuthorFilters: seq[JsonNode] = @[]
  gAuthorFetchedAt: int64 = 0
  gAuthorProblem: string = ""
  gAuthorTriedAt: int64 = 0

  gAuthorHwnd: HWND = nil
  gAuthorWv: WebView2Host
  gAuthorClassReg = false
  gAuthorWinOpen* = false
  gAuthorWinCheckMode = false
  gAuthorLastPollMs: uint64 = 0
  gAuthorProbePending = false
  gAuthorOnUpdated*: proc() = nil

proc authorNowMs*(): int64 =
  int64(epochTime() * 1000.0)

proc isAuthorFilterId*(id: string): bool =
  if id.len < 4 or id.len > 16: return false
  for ch in id:
    if ch notin {'A'..'Z', 'a'..'z', '0'..'9'}: return false
  true

proc authorFilterUrl*(id: string): string =
  if isAuthorFilterId(id): AuthorFilterUrlPrefix & id else: ""

proc decodeHtmlEntities*(s: string): string =
  result = newStringOfCap(s.len)
  var i = 0
  while i < s.len:
    if s[i] == '&':
      let semi = s.find(';', i + 1)
      if semi > i and semi - i <= 12:
        let code = s[i + 1 ..< semi]
        var decoded = ""
        if code.len >= 2 and code[0] == '#':
          var cp = -1
          if code[1] in {'x', 'X'} and code.len >= 3:
            try: cp = parseHexInt(code[2 .. ^1])
            except CatchableError: cp = -1
          else:
            try: cp = parseInt(code[1 .. ^1])
            except CatchableError: cp = -1
          if cp > 0 and cp <= 0x10FFFF:
            if cp < 0x80:
              decoded = $chr(cp)
            elif cp < 0x800:
              decoded = $chr(0xC0 or (cp shr 6)) & $chr(0x80 or (cp and 0x3F))
            elif cp < 0x10000:
              decoded = $chr(0xE0 or (cp shr 12)) & $chr(0x80 or ((cp shr 6) and 0x3F)) & $chr(0x80 or (cp and 0x3F))
            else:
              decoded = $chr(0xF0 or (cp shr 18)) & $chr(0x80 or ((cp shr 12) and 0x3F)) &
                        $chr(0x80 or ((cp shr 6) and 0x3F)) & $chr(0x80 or (cp and 0x3F))
          else:
            decoded = ""
          result.add(decoded)
          i = semi + 1
          continue
        else:
          case code.toLowerAscii()
          of "amp": result.add('&'); i = semi + 1; continue
          of "lt": result.add('<'); i = semi + 1; continue
          of "gt": result.add('>'); i = semi + 1; continue
          of "quot": result.add('"'); i = semi + 1; continue
          of "apos": result.add('\''); i = semi + 1; continue
          of "nbsp": result.add(' '); i = semi + 1; continue
          else: discard
    result.add(s[i])
    inc i

proc stripTags(s: string): string =
  result = newStringOfCap(s.len)
  var inTag = false
  for ch in s:
    if ch == '<':
      inTag = true
      result.add(' ')
    elif ch == '>':
      inTag = false
    elif not inTag:
      result.add(ch)

proc cleanAuthorText(raw: string, maxLen: int): string =
  let decoded = decodeHtmlEntities(stripTags(raw))
  var folded = newStringOfCap(decoded.len)
  var prevSpace = true
  for ch in decoded:
    let o = ord(ch)
    let isSp = (o <= 0x20 or o == 0x7F)
    if isSp:
      if not prevSpace:
        folded.add(' ')
        prevSpace = true
    else:
      folded.add(ch)
      prevSpace = false
  result = folded.strip()
  if result.len > maxLen:
    result.setLen(maxLen)

proc parseAuthorDay*(text: string): string =
  ## "Dec 17, 2026" -> "2026-12-17" sem std/re.
  let toks = text.replace(",", " ").replace(".", " ").splitWhitespace()
  if toks.len < 3: return ""
  for i in 0 .. toks.len - 3:
    if toks[i].len < 3: continue
    let mPrefix = toks[i][0 .. 2].toLowerAscii()
    let mIdx = AuthorMonths.find(mPrefix)
    if mIdx < 0: continue
    var allDigDay = toks[i + 1].len in 1..2
    for ch in toks[i + 1]:
      if ch notin {'0'..'9'}: allDigDay = false
    var allDigYr = toks[i + 2].len == 4
    for ch in toks[i + 2]:
      if ch notin {'0'..'9'}: allDigYr = false
    if not allDigDay or not allDigYr: continue
    let day = try: parseInt(toks[i + 1]) except CatchableError: 0
    if day < 1 or day > 31: continue
    return toks[i + 2] & "-" & align($(mIdx + 1), 2, '0') & "-" & align($day, 2, '0')
  ""

proc hasWord(text, word: string): bool =
  var start = 0
  while start < text.len:
    let p = text.find(word, start)
    if p < 0: return false
    let leftOk = (p == 0) or (text[p - 1] notin {'a'..'z', '0'..'9'})
    let rightPos = p + word.len
    let rightOk = (rightPos >= text.len) or (text[rightPos] notin {'a'..'z', '0'..'9'})
    if leftOk and rightOk: return true
    start = p + 1
  false

proc authorTagsFor*(name: string): seq[string] =
  let n = name.toLowerAscii()
  if "campanha" in n or "campaign" in n: result.add("campaign")
  if hasWord(n, "early"): result.add("early")
  if hasWord(n, "late"): result.add("late")
  if hasWord(n, "uber"): result.add("uber")
  if "endgame" in n or hasWord(n, "map") or hasWord(n, "maps") or hasWord(n, "mapa") or hasWord(n, "mapas"):
    result.add("endgame")

proc tagRank(tags: JsonNode): int =
  if tags != nil and tags.kind == JArray:
    for i, t in AuthorTagOrder:
      for el in tags:
        if el.getStr("") == t: return i
  AuthorTagOrder.len

proc extractInnerByClass(html, classMarker, closeTag: string): string =
  let low = html.toLowerAscii()
  let idx = low.find(classMarker.toLowerAscii())
  if idx < 0: return ""
  let gt = html.find('>', idx)
  if gt < 0: return ""
  let en = low.find(closeTag.toLowerAscii(), gt + 1)
  if en < 0: return ""
  html[gt + 1 ..< en]

proc parseCard(part: string): JsonNode =
  let low = part.toLowerAscii()
  let h3 = low.find("<h3")
  if h3 < 0: return nil
  let hrefPos = low.find("href=\"/item-filter/", h3)
  if hrefPos < 0: return nil
  let idStart = hrefPos + len("href=\"/item-filter/")
  var idEnd = idStart
  while idEnd < part.len and part[idEnd] notin {'"', '/', '?', '#'}:
    inc idEnd
  let id = part[idStart ..< idEnd]
  if not isAuthorFilterId(id): return nil
  let nameStart = part.find('>', idEnd)
  if nameStart < 0: return nil
  let nameEnd = low.find("</a>", nameStart + 1)
  if nameEnd < 0: return nil
  let name = cleanAuthorText(part[nameStart + 1 ..< nameEnd], 120)
  if name.len == 0: return nil

  let ribbon = cleanAuthorText(extractInnerByClass(part, "class=\"corner-ribbon\"", "</div>"), 40).toLowerAscii()
  let platform = cleanAuthorText(extractInnerByClass(part, "class=\"item-filter-platform\"", "</div>"), 120).toLowerAscii()
  if "private" in ribbon: return nil
  let isPoe2 = ("poe 2" in platform) or ("poe2" in platform) or ("path of exile 2" in platform)
  if not isPoe2: return nil

  var followersNode: JsonNode = newJNull()
  let fIdx = low.find("followers\"")
  if fIdx >= 0:
    let numIdx = low.find("class=\"number\"", fIdx)
    if numIdx >= 0:
      let gt = part.find('>', numIdx)
      let lt = if gt >= 0: part.find('<', gt + 1) else: -1
      if gt >= 0 and lt > gt:
        var digits = ""
        for ch in part[gt + 1 ..< lt]:
          if ch in {'0'..'9'}: digits.add(ch)
        if digits.len > 0:
          try: followersNode = %parseInt(digits)
          except CatchableError: followersNode = newJNull()

  var version = cleanAuthorText(extractInnerByClass(part, "class=\"item-filter-custom-version\"", "</div>"), 60)
  if version.toLowerAscii().startsWith("version"):
    var vi = 7
    while vi < version.len and version[vi] in {' ', ':'}: inc vi
    version = version[vi .. ^1].strip()

  let updatedRaw = cleanAuthorText(extractInnerByClass(part, "class=\"item-filter-last-update\"", "</div>"), 80)
  let updatedAt = parseAuthorDay(updatedRaw)
  let desc = cleanAuthorText(extractInnerByClass(part, "<p class=\"item-filter-description\"", "</p>"), 300)
  let tags = authorTagsFor(name)

  %*{
    "id": id,
    "name": name,
    "version": version,
    "updatedAt": updatedAt,
    "followers": followersNode,
    "description": desc,
    "tags": tags
  }

proc splitFilterCards(html: string): seq[string] =
  let low = html.toLowerAscii()
  const Prefix = "<div class=\"item-filter"
  var pos = 0
  var starts: seq[int] = @[]
  while pos < low.len:
    let p = low.find(Prefix, pos)
    if p < 0: break
    let after = p + Prefix.len
    if after < low.len and low[after] in {'"', ' ', '\t', '\r', '\n'}:
      let gt = html.find('>', after)
      if gt >= 0:
        starts.add(gt + 1)
        pos = gt + 1
        continue
    pos = after
  for i in 0 ..< starts.len:
    let stop = if i + 1 < starts.len: starts[i + 1] else: html.len
    result.add(html[starts[i] ..< stop])

proc parseAuthorProfileHtml*(html: string): tuple[ok: bool, error: string, filters: seq[JsonNode]] =
  if html.len == 0 or html.len > AuthorMaxHtml:
    return (false, "shape", @[])
  let at = html.find("item-filters-list-view")
  if at < 0:
    let low = html.toLowerAscii()
    let titleLow = extractInnerByClass(html, "<title", "</title>").toLowerAscii()
    if ("just a moment" in titleLow) or ("um momento" in titleLow) or ("attention required" in titleLow) or
       ("_cf_chl_opt" in html) or ("challenge-platform" in html):
      return (false, "blocked", @[])
    if ("you must log in" in low) or ("action=\"/login\"" in low):
      return (false, "login", @[])
    return (false, "shape", @[])
  var seen = initTable[string, bool]()
  var filters: seq[JsonNode] = @[]
  for part in splitFilterCards(html[at .. ^1]):
    let card = parseCard(part)
    if card == nil: continue
    let id = card{"id"}.getStr("")
    if seen.hasKey(id): continue
    seen[id] = true
    filters.add(card)
    if filters.len >= AuthorMaxFilters: break
  filters.sort(proc(a, b: JsonNode): int =
    let ra = tagRank(a{"tags"})
    let rb = tagRank(b{"tags"})
    if ra != rb: return cmp(ra, rb)
    cmp(a{"name"}.getStr("").toLowerAscii(), b{"name"}.getStr("").toLowerAscii())
  )
  (true, "", filters)

proc foldName(s: string): string =
  cleanAuthorText(s, 200).toLowerAscii()

proc withFollowingAuthorFilters*(filters: seq[JsonNode], online: seq[LootFilterInfo]): JsonNode =
  var byName = initTable[string, string]()
  for f in online:
    if f.isOnline:
      byName[foldName(f.name)] = extractFilename(f.path)
  result = newJArray()
  for f in filters:
    let c = f.copy()
    let id = c{"id"}.getStr("")
    c["url"] = %authorFilterUrl(id)
    let fk = foldName(c{"name"}.getStr(""))
    c["file"] = if byName.hasKey(fk): %byName[fk] else: newJNull()
    result.add(c)

proc isIsoDay(s: string): bool =
  if s.len != 10: return false
  s[4] == '-' and s[7] == '-' and
  s[0] in {'0'..'9'} and s[1] in {'0'..'9'} and s[2] in {'0'..'9'} and s[3] in {'0'..'9'} and
  s[5] in {'0'..'9'} and s[6] in {'0'..'9'} and s[8] in {'0'..'9'} and s[9] in {'0'..'9'}

proc loadAuthorSaved*(dataDir: string) =
  let base = if gAuthorDataDirOverride.len > 0: gAuthorDataDirOverride else: dataDir
  if gAuthorLoaded and gAuthorLoadedDir == base: return
  gAuthorLoaded = true
  gAuthorLoadedDir = base
  gAuthorFilters = @[]
  gAuthorFetchedAt = 0
  let fp = base / "author-filters.json"
  if not fileExists(fp): return
  try:
    let raw = parseFile(fp)
    if raw.kind != JObject: return
    let arr = raw{"filters"}
    if arr != nil and arr.kind == JArray:
      for i in 0 ..< min(arr.len, AuthorMaxFilters):
        let f = arr[i]
        if f.kind != JObject: continue
        let id = f{"id"}.getStr("")
        let name = cleanAuthorText(f{"name"}.getStr(""), 120)
        if not isAuthorFilterId(id) or name.len == 0: continue
        let upd = f{"updatedAt"}.getStr("")
        let fol = f{"followers"}
        let folNode = if fol != nil and fol.kind == JInt and fol.getInt(-1) >= 0: fol else: newJNull()
        gAuthorFilters.add(%*{
          "id": id,
          "name": name,
          "version": cleanAuthorText(f{"version"}.getStr(""), 60),
          "updatedAt": (if isIsoDay(upd): upd else: ""),
          "followers": folNode,
          "description": cleanAuthorText(f{"description"}.getStr(""), 300),
          "tags": authorTagsFor(name)
        })
    let atVal = int64(raw{"fetchedAt"}.getFloat(0.0))
    if atVal > 0: gAuthorFetchedAt = atVal
  except CatchableError:
    discard

proc saveAuthorSaved*(dataDir: string): bool =
  let base = if gAuthorDataDirOverride.len > 0: gAuthorDataDirOverride else: dataDir
  try:
    createDir(base)
    let fp = base / "author-filters.json"
    let tmp = fp & ".tmp"
    var arr = newJArray()
    for f in gAuthorFilters: arr.add(f)
    let doc = %*{
      "filters": arr,
      "fetchedAt": (if gAuthorFetchedAt > 0: %gAuthorFetchedAt else: newJNull())
    }
    writeFile(tmp, $doc)
    if fileExists(fp): removeFile(fp)
    moveFile(tmp, fp)
    true
  except CatchableError:
    false

proc resetAuthorCache*() =
  gAuthorLoaded = false
  gAuthorLoadedDir = ""
  gAuthorFilters = @[]
  gAuthorFetchedAt = 0
  gAuthorProblem = ""
  gAuthorTriedAt = 0

proc keepAuthorHtml*(dataDir, html: string, nowMs = authorNowMs()): bool =
  let parsed = parseAuthorProfileHtml(html)
  if not parsed.ok:
    gAuthorProblem = parsed.error
    return false
  if parsed.filters.len == 0 and gAuthorFilters.len > 0:
    gAuthorProblem = "shape"
    return false
  gAuthorFilters = parsed.filters
  gAuthorFetchedAt = nowMs
  gAuthorProblem = ""
  discard saveAuthorSaved(dataDir)
  true

proc fetchAuthorProfile*(cookie: string): tuple[ok: bool, html, error: string] =
  if gAuthorFetchHook != nil:
    return gAuthorFetchHook(cookie)
  var hdrs = "Accept: text/html,application/xhtml+xml\r\nAccept-Language: en-US,en;q=0.9\r\n"
  if cookie.len > 0:
    hdrs &= "Cookie: " & cookie & "\r\n"
  let resp = httpRequest("GET", AuthorSiteHost, AuthorProfilePath, hdrs, "", 12000'i32)
  if resp.error.len > 0:
    return (false, "", "error")
  if resp.statusCode == 403 or resp.statusCode == 503:
    return (false, "", "blocked")
  if resp.statusCode == 401 or (resp.statusCode >= 300 and resp.statusCode < 400):
    return (false, "", "login")
  if resp.statusCode != 200:
    return (false, "", "error")
  (true, resp.body, "")

proc authorStateJson*(dataDir: string, loggedIn: bool): JsonNode =
  loadAuthorSaved(dataDir)
  var online: seq[LootFilterInfo] = @[]
  try:
    online = discoverFilters()
  except CatchableError:
    online = @[]
  let prob = if loggedIn and gAuthorProblem == "login": newJNull()
             elif gAuthorProblem.len > 0: %gAuthorProblem
             else: newJNull()
  %*{
    "filters": withFollowingAuthorFilters(gAuthorFilters, online),
    "fetchedAt": (if gAuthorFetchedAt > 0: %gAuthorFetchedAt else: newJNull()),
    "problem": prob,
    "loggedIn": loggedIn,
    "profileUrl": AuthorProfileUrl
  }

proc authorListAction*(dataDir, mode, cookie: string, loggedIn: bool, nowMs = authorNowMs()): JsonNode =
  if mode notin ["cache", "auto", "force"]:
    return %*{"error": "invalid"}
  loadAuthorSaved(dataDir)
  let stale = (gAuthorFetchedAt <= 0) or (nowMs - gAuthorFetchedAt > AuthorFreshMs)
  let retryOk = (nowMs - gAuthorTriedAt > AuthorRetryMs)
  if mode == "force" or (mode == "auto" and loggedIn and stale and retryOk):
    gAuthorTriedAt = nowMs
    let got = fetchAuthorProfile(cookie)
    if got.ok:
      discard keepAuthorHtml(dataDir, got.html, nowMs)
    else:
      gAuthorProblem = if got.error.len > 0: got.error else: "error"
  authorStateJson(dataDir, loggedIn)

proc authorWndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  case msg
  of WM_ERASEBKGND:
    return 1
  of WM_SIZE:
    resizeWebView2(gAuthorWv)
    return 0
  of WM_CLOSE:
    gAuthorWinOpen = false
    gAuthorWinCheckMode = false
    discard ShowWindow(hwnd, SW_HIDE)
    return 0
  of WM_DESTROY:
    closeWebView2(gAuthorWv)
    gAuthorHwnd = nil
    gAuthorWinOpen = false
    gAuthorWinCheckMode = false
    return 0
  else:
    return DefWindowProcW(hwnd, msg, wp, lp)

proc ensureAuthorWindow(url, title: string, checkMode: bool) =
  gAuthorWinCheckMode = checkMode
  if gAuthorHwnd == nil:
    let hInst = GetModuleHandleW(nil)
    if not gAuthorClassReg:
      var wc: WNDCLASSEXW
      wc.cbSize = UINT(sizeof(WNDCLASSEXW))
      wc.lpfnWndProc = authorWndProc
      wc.hInstance = hInst
      wc.hbrBackground = CreateSolidBrush(0x00131618'u32)
      wc.lpszClassName = newWideCString(AuthorWinClassName)
      wc.hCursor = LoadCursorW(nil, cast[pointer](32512))
      discard RegisterClassExW(addr wc)
      gAuthorClassReg = true
    let sw = max(800'i32, GetSystemMetrics(0))
    let sh = max(600'i32, GetSystemMetrics(1))
    let w = 980'i32
    let h = 720'i32
    gAuthorHwnd = CreateWindowExW(
      0'u32,
      newWideCString(AuthorWinClassName),
      newWideCString(title),
      WS_OVERLAPPEDWINDOW or WS_VISIBLE,
      max(0'i32, (sw - w) div 2), max(0'i32, (sh - h) div 2), w, h,
      nil, nil, hInst, nil
    )
    if gAuthorHwnd != nil:
      discard SetForegroundWindow(gAuthorHwnd)
      discard initWebView2(gAuthorWv, gAuthorHwnd, url, authProfileDir(), transparentBg = false)
  else:
    discard ShowWindow(gAuthorHwnd, SW_SHOWNORMAL)
    discard SetForegroundWindow(gAuthorHwnd)
    resizeWebView2(gAuthorWv)
    navigateWebView2(gAuthorWv, url)
  gAuthorProbePending = false
  gAuthorWinOpen = (gAuthorHwnd != nil)

proc authorCheckAction*(dataDir, cookie: string, loggedIn: bool, nowMs = authorNowMs()): JsonNode =
  loadAuthorSaved(dataDir)
  let got = fetchAuthorProfile(cookie)
  if got.ok:
    discard keepAuthorHtml(dataDir, got.html, nowMs)
    return authorStateJson(dataDir, loggedIn)
  if gAuthorWindowHook != nil:
    discard gAuthorWindowHook("check", AuthorProfileUrl)
  else:
    ensureAuthorWindow(AuthorProfileUrl, "Guia do Exilado - Filtros do Autor (PoE)", checkMode = true)
  gAuthorProblem = if got.error.len > 0: got.error else: "blocked"
  authorStateJson(dataDir, loggedIn)

proc authorOpenAction*(dataDir, id: string, loggedIn: bool): JsonNode =
  loadAuthorSaved(dataDir)
  var found = false
  for f in gAuthorFilters:
    if f{"id"}.getStr("") == id:
      found = true
      break
  if not found:
    return %*{"error": "invalid"}
  let url = authorFilterUrl(id)
  if url.len == 0:
    return %*{"error": "invalid"}
  if gAuthorWindowHook != nil:
    discard gAuthorWindowHook("open", url)
  else:
    ensureAuthorWindow(url, "Guia do Exilado - Seguir Filtro", checkMode = false)
  authorStateJson(dataDir, loggedIn)

proc pollAuthorFilterWindow*(dataDir: string) =
  if not gAuthorWinOpen or not gAuthorWinCheckMode or not gAuthorWv.ready: return
  let nowTick = GetTickCount64()
  if nowTick - gAuthorLastPollMs < 1500'u64 or gAuthorProbePending: return
  gAuthorLastPollMs = nowTick
  gAuthorProbePending = true
  let capDir = dataDir
  let js = "(() => document.documentElement ? document.documentElement.outerHTML : '')()"
  let ok = executeWebView2Script(gAuthorWv, js, proc(hr: HRESULT, resJson: string) =
    gAuthorProbePending = false
    if hr != 0 or not gAuthorWinCheckMode or resJson.len < 40: return
    var html = ""
    try:
      let j = parseJson(resJson)
      if j.kind == JString: html = j.getStr("")
    except CatchableError:
      return
    if "item-filters-list-view" in html:
      if keepAuthorHtml(capDir, html):
        gAuthorWinCheckMode = false
        gAuthorWinOpen = false
        if gAuthorHwnd != nil:
          discard ShowWindow(gAuthorHwnd, SW_HIDE)
        if gAuthorOnUpdated != nil:
          gAuthorOnUpdated()
  )
  if not ok:
    gAuthorProbePending = false
