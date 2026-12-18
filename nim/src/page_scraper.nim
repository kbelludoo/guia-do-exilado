## Hidden WebView2 DOM scraper for JS-rendered build sites
## (Maxroll, Mobalytics, poe.ninja, PoE-Vault, pobb.in).
## Never shown to the user; isolated userDataDir under %APPDATA%\guia-do-exilado\scraper_wv2.

import std/[os, strutils, json, sets]
import win32, webview2_host, tree_overlay

const
  ScraperClassName = "GuiaDoExiladoNimScraper"
  PmRemove = 1'u32
  AllowedScrapeDomains = [
    "maxroll.gg",
    "mobalytics.gg",
    "poe.ninja",
    "poe-vault.com",
    "pobb.in",
  ]
  ScrapeExtractorJs = """
(() => {
  try {
    const title = String(document.title || '');
    const cf = /just a moment|um momento|attention required|checking your browser/i.test(title) ||
      typeof window._cf_chl_opt !== 'undefined' ||
      !!document.querySelector('#challenge-form, #challenge-running, #challenge-stage, #cf-challenge-running');
    const nd = document.getElementById('__NEXT_DATA__');
    const next = nd ? String(nd.textContent || '').slice(0, 350000) : '';
    const html = String(document.documentElement ? document.documentElement.outerHTML : '').slice(0, 450000);
    const text = String(document.body ? document.body.innerText : '').slice(0, 120000);
    const hasBuildHint = next.length > 50 || html.includes('node-') || html.includes('data-poe2-profile') || text.length > 300;
    const ready = !cf && document.readyState === 'complete' && hasBuildHint;
    return JSON.stringify({ ready, cf, url: location.href, title, next, html, text });
  } catch (e) {
    return JSON.stringify({ ready: false, cf: false, error: String(e) });
  }
})()
"""

var
  gScraperClassRegistered = false

type
  ScrapedPage* = object
    ok*: bool
    html*: string
    nextData*: string
    text*: string
    finalUrl*: string
    title*: string
    error*: string

proc isAllowedBuildScrapeUrl*(rawUrl: string, allowLocalTest = false): bool =
  let u = rawUrl.strip()
  if allowLocalTest and u.startsWith("http://127.0.0.1:"):
    return true
  if not u.startsWith("https://"):
    return false
  let rest = u[8 .. ^1]
  let slash = rest.find('/')
  var host = if slash >= 0: rest[0 ..< slash] else: rest
  let colon = host.find(':')
  if colon >= 0: host = host[0 ..< colon]
  let h = host.toLowerAscii()
  for d in AllowedScrapeDomains:
    if h == d or h.endsWith("." & d):
      return true
  false

proc scraperWndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  DefWindowProcW(hwnd, msg, wp, lp)

proc scraperDataDir(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0: ad / "guia-do-exilado" / "scraper_wv2"
  else: getAppDir() / "scraper_wv2"

proc scrapePageHiddenWebView2*(rawUrl: string, timeoutMs = 14000, allowLocalTest = false, interactiveCf = true): ScrapedPage =
  if not isAllowedBuildScrapeUrl(rawUrl, allowLocalTest):
    result.error = "Host não permitido para scraping: " & rawUrl
    return

  let hInst = GetModuleHandleW(nil)
  if not gScraperClassRegistered:
    var wc: WNDCLASSEXW
    wc.cbSize = UINT(sizeof(WNDCLASSEXW))
    wc.lpfnWndProc = scraperWndProc
    wc.hInstance = hInst
    wc.lpszClassName = newWideCString(ScraperClassName)
    discard RegisterClassExW(addr wc)
    gScraperClassRegistered = true

  let hwnd = CreateWindowExW(
    0'u32,
    newWideCString(ScraperClassName),
    newWideCString("Scraper"),
    WS_POPUP,
    -32000, -32000, 1000, 760,
    nil, nil, hInst, nil
  )
  if hwnd == nil:
    result.error = "Falha ao criar janela oculta do scraper"
    return
  defer: discard DestroyWindow(hwnd)

  let wv = new(WebView2Host)
  defer: closeWebView2(wv[])
  if not initWebView2(wv[], hwnd, rawUrl, scraperDataDir(), transparentBg = false):
    result.error = "WebView2 indisponível para scraping"
    return

  var done = false
  var inFlight = false
  var lastPollMs = 0'u64
  var bestHtml = ""
  var bestNext = ""
  var bestText = ""
  var bestUrl = rawUrl
  var bestTitle = ""
  var sawCf = false
  var shownForCf = false
  let startMs = GetTickCount64()
  var deadlineMs = startMs + uint64(max(2000, timeoutMs))

  while not done and GetTickCount64() < deadlineMs:
    var msg: MSG
    while PeekMessageW(addr msg, nil, 0, 0, PmRemove) != 0:
      discard TranslateMessage(addr msg)
      discard DispatchMessageW(addr msg)

    if wv.failed:
      result.error = wv.status
      return

    let nowMs = GetTickCount64()
    if wv.ready and not inFlight and (nowMs - lastPollMs >= 450'u64):
      inFlight = true
      lastPollMs = nowMs
      let okCall = executeWebView2Script(wv[], ScrapeExtractorJs, proc(hr: HRESULT, jsonResult: string) =
        inFlight = false
        if hr != 0 or jsonResult.len == 0: return
        try:
          var outer = parseJson(jsonResult)
          if outer.kind == JString:
            outer = parseJson(outer.getStr(""))
          if outer.kind != JObject: return
          let html = outer{"html"}.getStr("")
          let nextD = outer{"next"}.getStr("")
          let txt = outer{"text"}.getStr("")
          if html.len >= bestHtml.len: bestHtml = html
          if nextD.len >= bestNext.len: bestNext = nextD
          if txt.len >= bestText.len: bestText = txt
          let u = outer{"url"}.getStr("")
          if u.len > 0: bestUrl = u
          let t = outer{"title"}.getStr("")
          if t.len > 0: bestTitle = t
          if outer{"cf"}.getBool(false):
            sawCf = true
            if interactiveCf and not shownForCf:
              let sw = max(1000'i32, GetSystemMetrics(0))
              let sh = max(760'i32, GetSystemMetrics(1))
              let cx = max(0'i32, (sw - 1000'i32) div 2)
              let cy = max(0'i32, (sh - 760'i32) div 2)
              discard SetWindowPos(hwnd, HWND_TOPMOST, cx, cy, 1000, 760, SWP_SHOWWINDOW)
              discard ShowWindow(hwnd, SW_SHOWNORMAL)
              discard SetForegroundWindow(hwnd)
              resizeWebView2(wv[])
              shownForCf = true
              deadlineMs = GetTickCount64() + 90_000'u64
          elif shownForCf:
            discard ShowWindow(hwnd, SW_HIDE)
            shownForCf = false
          if outer{"ready"}.getBool(false):
            done = true
        except CatchableError:
          discard
      )
      if not okCall:
        inFlight = false

    Sleep(20)

  if bestHtml.len > 0 or bestNext.len > 0 or bestText.len > 0:
    result.ok = true
    result.html = bestHtml
    result.nextData = bestNext
    result.text = bestText
    result.finalUrl = bestUrl
    result.title = bestTitle
    if sawCf and not done:
      result.error = "Cloudflare challenge pendente"
  else:
    result.error = if sawCf: "Cloudflare challenge detectado" else: "Timeout ao extrair DOM da página"

proc extractIntArrayByKey(src, keyName: string, minCount = 5): seq[int] =
  let needle = "\"" & keyName & "\""
  var pos = 0
  var best: seq[int] = @[]
  while pos < src.len:
    let kIdx = src.find(needle, pos)
    if kIdx < 0: break
    let colon = src.find(':', kIdx + needle.len)
    if colon < 0: break
    var i = colon + 1
    while i < src.len and src[i] in {' ', '\t', '\r', '\n'}: inc i
    if i < src.len and src[i] == '[':
      let closeIdx = src.find(']', i + 1)
      if closeIdx > i and (closeIdx - i) < 60000:
        let slice = src[i + 1 ..< closeIdx]
        var seen = initHashSet[int]()
        var cur: seq[int] = @[]
        for part in slice.split(','):
          let s = part.strip(chars = {' ', '\t', '\r', '\n', '"'})
          if s.len > 0 and s.len <= 6:
            var allDigit = true
            for ch in s:
              if ch notin {'0'..'9'}: allDigit = false; break
            if allDigit:
              try:
                let v = parseInt(s)
                if v > 0 and v <= 65535 and v notin seen:
                  seen.incl(v)
                  cur.add(v)
              except ValueError: discard
        if cur.len > best.len:
          best = cur
    pos = kIdx + needle.len
  if best.len >= minCount: best else: @[]

proc extractMaxrollProfileFromHtml(html: string): string =
  const key = "data-poe2-profile=\""
  let p = html.find(key)
  if p >= 0:
    let q = html.find('"', p + key.len)
    if q > p: return html[p + key.len ..< q]
  ""

proc buildRadialFromIds(title, srcKind, url: string, ids: seq[int]): TreePlan =
  var tp = defaultTreePlan()
  tp.title = title
  tp.sourceKind = srcKind
  tp.link = url
  tp.nodes.setLen(0)
  for i, nid in ids:
    let rad = 50.0 + float(i) * 3.5
    tp.nodes.add(TreeNode(
      id: nid,
      x: rad * (if i mod 2 == 0: 1.0 else: -1.0) * (1.0 - float(i mod 3) * 0.15),
      y: float((i * 17) mod 260) - 130.0,
      name: "Passiva " & $nid,
      status: tkTake,
      minLevel: 1,
      maxLevel: 100,
    ))
  tp

proc extractBuildFromScrapedPage*(url, html, nextData, text: string): TreePlan =
  discard text
  let low = url.toLowerAscii()
  var src = "Web"
  if "maxroll.gg" in low: src = "Maxroll"
  elif "mobalytics.gg" in low: src = "Mobalytics"
  elif "poe.ninja" in low: src = "poe.ninja"
  elif "poe-vault.com" in low: src = "PoE-Vault"
  elif "pobb.in" in low: src = "pobb.in"

  let combined = nextData & "\n" & html

  # 1. Maxroll profile attribute -> planner API
  if src == "Maxroll":
    let pid = extractMaxrollProfileFromHtml(html)
    if pid.len > 0:
      let pResp = httpRequest("GET", "planners.maxroll.gg", "/profiles/poe2/" & pid, "Accept: application/json\r\n", "", 8000)
      if pResp.statusCode == 200 and pResp.body.len > 0:
        let parsed = parseMaxrollPlannerJson(pResp.body)
        if parsed.nodes.len > 0 and parsed.sourceKind == "Maxroll":
          result = parsed
          result.link = url
          return
    let mIds = extractIntArrayByKey(combined, "passives", 5)
    if mIds.len >= 5:
      return buildRadialFromIds("Maxroll · " & $mIds.len & " nós", "Maxroll", url, mIds)

  # 2. Mobalytics node-<id> slugs
  let mobIds = parseMobalyticsNodeSlugs(combined)
  if mobIds.len >= 5:
    let lbl = if src == "Web": "Mobalytics" else: src
    return buildRadialFromIds(lbl & " · " & $mobIds.len & " nós", lbl, url, mobIds)

  # 3. poe.ninja / PoE-Vault / generic JSON arrays
  for key in ["hashes", "passives", "nodes"]:
    let ids = extractIntArrayByKey(combined, key, 5)
    if ids.len >= 5:
      return buildRadialFromIds(src & " · " & $ids.len & " nós", src, url, ids)

  result = defaultTreePlan()
  result.sourceKind = src
  result.link = url
  result.title = src & ": " & url[max(0, url.rfind('/') + 1) .. ^1]
