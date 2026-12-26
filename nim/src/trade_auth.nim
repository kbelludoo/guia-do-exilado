## Isolated WebView2 GGG Trade login/Cloudflare check window with Win32 DPAPI cookie storage.
## Never sees passwords; persists only POESESSID / cf_clearance encrypted with CryptProtectData.

import std/[os, strutils, json]
import win32, webview2_host, trade_site

const
  TradeAuthClassName = "GuiaDoExiladoNimTradeAuth"
  TradeSiteUrl = TradeSiteOrigin
  TradeLoginUrl = TradeSiteOrigin & "/login"
  TradeCheckUrl = TradeSiteOrigin & "/api/trade/data/static"

var
  gAuthHwnd*: HWND = nil
  gAuthWv*: WebView2Host
  gAuthClassReg = false
  gAuthOpen* = false
  gAuthModeCheck = false
  gAuthCookieHeader*: string = ""
  gAuthLoggedIn*: bool = false
  gAuthAccount*: string = ""
  gAuthLastPollMs*: uint64 = 0
  gAuthLastCookieCount*: int = -1
  gAuthLastHr*: HRESULT = -1
  gAuthLastVerifyStatus*: string = ""
  gAuthProbePending = false
  gAuthOnStateChanged*: proc(loggedIn: bool, account: string) = nil
  authHttpOverride*: proc(meth, host, path, headers, body: string, timeoutMs: int32): HttpResponse = nil

const
  AuthProbeJs = """(() => {
  const host = (location.hostname || '').toLowerCase();
  const path = location.pathname || '/';
  let account = '';
  const prof = document.querySelector('a[href*="/account/view-profile/"]');
  if (prof) {
    const m = (prof.getAttribute('href') || '').match(/\/account\/view-profile\/([^/?#"'<>\s]+)/);
    if (m && m[1]) account = decodeURIComponent(m[1]);
  }
  const onSite = host === 'pathofexile2.com' || host.endsWith('.pathofexile2.com');
  const onLogin = /^\/login(\/|$)/i.test(path);
  if (onSite && !onLogin && window.__gdeAuthState !== 'pending' && window.__gdeAuthState !== 'ok') {
    window.__gdeAuthState = 'pending';
    fetch('/api/trade/ignore', {
      credentials: 'include',
      redirect: 'manual',
      headers: { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }
    }).then((r) => {
      window.__gdeAuthState = (r.status === 200) ? 'ok' : ((r.status === 401 || r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400)) ? 'unauth' : ('http_' + r.status));
    }).catch(() => {
      window.__gdeAuthState = 'err';
    });
  }
  return { host, path, state: window.__gdeAuthState || '', account };
})()"""

proc buildAuthCookieHeader*(cookies: seq[CookiePair]): tuple[header, sess, cf: string] =
  var seen: seq[string] = @[]
  var parts: seq[string] = @[]
  for c in cookies:
    let low = c.name.toLowerAscii()
    if low in seen: continue
    if low == "poesessid" and c.value.len > 4:
      result.sess = c.value
      seen.add(low)
      parts.add(c.name & "=" & c.value)
    elif low == "cf_clearance" and c.value.len > 0:
      result.cf = c.value
      seen.add(low)
      parts.add(c.name & "=" & c.value)
    elif low == "__cf_bm" and c.value.len > 0:
      seen.add(low)
      parts.add(c.name & "=" & c.value)
  result.header = parts.join("; ")

proc parseWebViewAuthProbe*(rawJson: string): tuple[ok, onSite, onLogin, verified, onMyAccount: bool, state, account: string] =
  if rawJson.len == 0 or rawJson == "null": return
  try:
    var j = parseJson(rawJson)
    if j.kind == JString:
      let inner = j.getStr("").strip()
      if inner.len == 0 or inner[0] != '{': return
      j = parseJson(inner)
    if j.kind != JObject: return
    let host = j{"host"}.getStr("").strip().toLowerAscii()
    let path = j{"path"}.getStr("").strip().toLowerAscii()
    result.state = j{"state"}.getStr("").strip()
    result.account = j{"account"}.getStr("").strip()
    result.onSite = (host == "pathofexile2.com" or host.endsWith(".pathofexile2.com"))
    result.onLogin = (path == "/login" or path.startsWith("/login/"))
    result.onMyAccount = (path == "/my-account" or path.startsWith("/my-account/"))
    result.verified = result.onSite and not result.onLogin and result.state == "ok"
    result.ok = true
  except CatchableError:
    discard

proc authDpapiPath*(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0: ad / "guia-do-exilado" / "trade-session.dpapi"
  else: getAppDir() / "trade-session.dpapi"

proc authProfileDir*(): string =
  getAppDir() / "webview2_data" / "trade_auth"

proc extractAccountFromHtml(html: string): string =
  const Marker = "/account/view-profile/"
  let p = html.find(Marker)
  if p < 0: return ""
  var i = p + Marker.len
  while i < html.len and html[i] notin {'"', '\'', '/', '?', '#', '<', ' ', '\t', '\r', '\n'}:
    result.add(html[i])
    inc i
    if result.len >= 64: break

proc verifySessionWithGgg*(cookieHdr: string): tuple[valid: bool, status: int, account: string] =
  if cookieHdr.len == 0 or "POESESSID=" notin cookieHdr:
    return (false, 401, "")
  # The new trade site checks the session through the ignore list: 200 = signed in, 401 = refused.
  let hdrs = "Accept: application/json\r\nX-Requested-With: XMLHttpRequest\r\nAccept-Language: en-US,en;q=0.9\r\nOrigin: " & TradeSiteOrigin & "\r\nReferer: " & TradeSiteOrigin & "/trade\r\nCookie: " & cookieHdr & "\r\n"
  let resp = if authHttpOverride != nil:
               authHttpOverride("GET", TradeSiteHost, TradeApiPrefix & "/ignore", hdrs, "", 8000)
             else:
               httpRequest("GET", TradeSiteHost, TradeApiPrefix & "/ignore", hdrs, "", 8000)
  if resp.statusCode == 200:
    return (true, 200, "")
  if resp.statusCode == 401 or (resp.statusCode >= 300 and resp.statusCode < 400):
    return (false, (if resp.statusCode == 401: 401 else: resp.statusCode), "")
  (false, resp.statusCode, "")

proc applyLoadedTradeAuth*(ck, acc: string) =
  ## Aplica sessão DPAPI carregada do disco preservando-a em 403/5xx/timeout (paridade Electron trade-auth.cjs).
  if "POESESSID=" notin ck:
    gAuthLoggedIn = false
    gAuthCookieHeader = ""
    gAuthAccount = ""
    gAuthLastVerifyStatus = "no_cookie"
    return
  gAuthCookieHeader = ck
  gAuthAccount = acc
  let v = verifySessionWithGgg(ck)
  if v.valid:
    gAuthLoggedIn = true
    gAuthLastVerifyStatus = "verified_http"
    if v.account.len > 0: gAuthAccount = v.account
  elif v.status == 401 or (v.status >= 300 and v.status < 400):
    gAuthLoggedIn = false
    gAuthCookieHeader = ""
    gAuthAccount = ""
    gAuthLastVerifyStatus = "expired_" & $v.status
  else:
    # Cloudflare 403 / timeout / 5xx must not invalidate a saved DPAPI session (matches Electron trade-auth.cjs)
    gAuthLoggedIn = true
    gAuthLastVerifyStatus = "kept_http_" & $v.status

proc loadTradeAuthFromDisk*() =
  let fp = authDpapiPath()
  if not fileExists(fp): return
  try:
    let cipher = readFile(fp)
    let plain = dpapiDecrypt(cipher)
    if plain.len == 0: return
    let j = parseJson(plain)
    let ck = j{"cookie"}.getStr("")
    let acc = j{"account"}.getStr("")
    applyLoadedTradeAuth(ck, acc)
  except CatchableError:
    discard

proc saveTradeAuthToDisk(cookieHdr, account: string) =
  let fp = authDpapiPath()
  try:
    createDir(parentDir(fp))
    let plain = $(%*{"cookie": cookieHdr, "account": account})
    let cipher = dpapiEncrypt(plain)
    if cipher.len > 0:
      writeFile(fp, cipher)
  except CatchableError:
    discard

proc authWndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  case msg
  of WM_ERASEBKGND:
    return 1
  of WM_SIZE:
    resizeWebView2(gAuthWv)
    return 0
  of WM_CLOSE:
    gAuthOpen = false
    discard ShowWindow(hwnd, SW_HIDE)
    return 0
  of WM_DESTROY:
    closeWebView2(gAuthWv)
    gAuthHwnd = nil
    gAuthOpen = false
    return 0
  else:
    return DefWindowProcW(hwnd, msg, wp, lp)

proc ensureAuthWindow(url, title: string) =
  if gAuthHwnd == nil:
    let hInst = GetModuleHandleW(nil)
    if not gAuthClassReg:
      var wc: WNDCLASSEXW
      wc.cbSize = UINT(sizeof(WNDCLASSEXW))
      wc.lpfnWndProc = authWndProc
      wc.hInstance = hInst
      wc.hbrBackground = CreateSolidBrush(0x00131618'u32)
      wc.lpszClassName = newWideCString(TradeAuthClassName)
      wc.hCursor = LoadCursorW(nil, cast[pointer](32512))
      discard RegisterClassExW(addr wc)
      gAuthClassReg = true
    let sw = max(800'i32, GetSystemMetrics(0))
    let sh = max(600'i32, GetSystemMetrics(1))
    let w = 980'i32
    let h = 720'i32
    gAuthHwnd = CreateWindowExW(
      0'u32,
      newWideCString(TradeAuthClassName),
      newWideCString(title),
      WS_OVERLAPPEDWINDOW or WS_VISIBLE,
      max(0'i32, (sw - w) div 2), max(0'i32, (sh - h) div 2), w, h,
      nil, nil, hInst, nil
    )
    if gAuthHwnd != nil:
      discard SetForegroundWindow(gAuthHwnd)
      discard initWebView2(gAuthWv, gAuthHwnd, url, authProfileDir(), transparentBg = false)
  else:
    discard ShowWindow(gAuthHwnd, SW_SHOWNORMAL)
    discard SetForegroundWindow(gAuthHwnd)
    resizeWebView2(gAuthWv)
    navigateWebView2(gAuthWv, url)
  gAuthLastVerifyStatus = "waiting"
  gAuthProbePending = false
  gAuthOpen = gAuthHwnd != nil

proc openTradeLogin*() =
  gAuthModeCheck = false
  ensureAuthWindow(TradeLoginUrl, "Guia do Exilado - Login Path of Exile")

proc openTradeCheck*() =
  gAuthModeCheck = true
  ensureAuthWindow(TradeCheckUrl, "Guia do Exilado - Verificação Trade")

proc pollTradeAuthCookies*() =
  if not gAuthOpen or not gAuthWv.ready or gAuthProbePending: return
  let nowMs = GetTickCount64()
  if nowMs - gAuthLastPollMs < 1500'u64: return
  gAuthLastPollMs = nowMs
  gAuthProbePending = true
  let started = executeWebView2Script(gAuthWv, AuthProbeJs, proc(hr: HRESULT, jsonRes: string) =
    gAuthLastHr = hr
    if hr != 0:
      gAuthProbePending = false
      return
    let probe = parseWebViewAuthProbe(jsonRes)
    if not probe.ok:
      gAuthProbePending = false
      return
    if probe.account.len > 0:
      gAuthAccount = probe.account
    let shouldCapture = probe.verified or (probe.onSite and probe.onMyAccount) or
                        (gAuthModeCheck and probe.onSite and not probe.onLogin and probe.state == "ok")
    if shouldCapture:
      let okReq = requestWebView2Cookies(gAuthWv, TradeSiteUrl, proc(ckHr: HRESULT, cookies: seq[CookiePair]) =
        gAuthLastHr = ckHr
        gAuthLastCookieCount = cookies.len
        gAuthProbePending = false
        if ckHr != 0: return
        let ck = buildAuthCookieHeader(cookies)
        if ck.sess.len > 0 and (not gAuthModeCheck or ck.cf.len > 0):
          gAuthCookieHeader = ck.header
          if probe.account.len > 0:
            gAuthAccount = probe.account
          gAuthLoggedIn = true
          gAuthLastVerifyStatus = "verified_webview"
          saveTradeAuthToDisk(ck.header, gAuthAccount)
          gAuthOpen = false
          if gAuthHwnd != nil:
            discard ShowWindow(gAuthHwnd, SW_HIDE)
          if gAuthOnStateChanged != nil:
            gAuthOnStateChanged(true, gAuthAccount)
      )
      if not okReq:
        gAuthProbePending = false
    else:
      if probe.onSite and not probe.onLogin and probe.state == "unauth":
        gAuthLastVerifyStatus = "unauth"
      elif probe.onSite and probe.onLogin:
        gAuthLastVerifyStatus = "waiting_login"
      elif probe.state.len > 0:
        gAuthLastVerifyStatus = probe.state
      gAuthProbePending = false
  )
  if not started:
    gAuthProbePending = false

proc logoutTradeAuth*() =
  gAuthCookieHeader = ""
  gAuthAccount = ""
  gAuthLoggedIn = false
  gAuthLastVerifyStatus = "logged_out"
  gAuthProbePending = false
  if gAuthWv.ready:
    discard clearWebView2Cookies(gAuthWv)
  let fp = authDpapiPath()
  if fileExists(fp):
    try: removeFile(fp) except CatchableError: discard

proc closeTradeAuth*() =
  if gAuthHwnd != nil:
    closeWebView2(gAuthWv)
    discard DestroyWindow(gAuthHwnd)
    gAuthHwnd = nil
  gAuthOpen = false

proc markTradeAuthExpired*() =
  gAuthLoggedIn = false
  gAuthCookieHeader = ""
  gAuthAccount = ""

proc activeTradeCookie*(fallbackCookie: string): string =
  if gAuthLoggedIn and gAuthCookieHeader.len > 0: gAuthCookieHeader
  else: fallbackCookie
