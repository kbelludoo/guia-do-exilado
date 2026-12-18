## Isolated WebView2 GGG Trade login/Cloudflare check window with Win32 DPAPI cookie storage.
## Never sees passwords; persists only POESESSID / cf_clearance encrypted with CryptProtectData.

import std/[os, strutils, json]
import win32, webview2_host

const
  TradeAuthClassName = "GuiaDoExiladoNimTradeAuth"
  TradeSiteUrl = "https://www.pathofexile.com"
  TradeLoginUrl = "https://www.pathofexile.com/login"
  TradeCheckUrl = "https://www.pathofexile.com/trade2"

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

proc authDpapiPath*(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0: ad / "guia-do-exilado" / "trade-session.dpapi"
  else: getAppDir() / "trade-session.dpapi"

proc authProfileDir*(): string =
  getAppDir() / "webview2_data" / "trade_auth"

proc loadTradeAuthFromDisk*() =
  let fp = authDpapiPath()
  if not fileExists(fp): return
  try:
    let cipher = readFile(fp)
    let plain = dpapiDecrypt(cipher)
    if plain.len == 0: return
    let j = parseJson(plain)
    let ck = j{"cookie"}.getStr("")
    if "POESESSID=" in ck:
      gAuthCookieHeader = ck
      gAuthAccount = j{"account"}.getStr("")
      gAuthLoggedIn = true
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
      discard initWebView2(gAuthWv, gAuthHwnd, url, authProfileDir(), transparentBg = false)
  else:
    discard ShowWindow(gAuthHwnd, SW_SHOWNORMAL)
    discard SetForegroundWindow(gAuthHwnd)
    navigateWebView2(gAuthWv, url)
  gAuthOpen = gAuthHwnd != nil

proc openTradeLogin*() =
  gAuthModeCheck = false
  ensureAuthWindow(TradeLoginUrl, "Guia do Exilado - Login Path of Exile")

proc openTradeCheck*() =
  gAuthModeCheck = true
  ensureAuthWindow(TradeCheckUrl, "Guia do Exilado - Verificação Trade")

proc pollTradeAuthCookies*() =
  if not gAuthOpen or not gAuthWv.ready: return
  let nowMs = GetTickCount64()
  if nowMs - gAuthLastPollMs < 1500'u64: return
  gAuthLastPollMs = nowMs
  discard requestWebView2Cookies(gAuthWv, TradeSiteUrl, proc(hr: HRESULT, cookies: seq[CookiePair]) =
    gAuthLastHr = hr
    gAuthLastCookieCount = cookies.len
    if hr != 0: return
    var sess = ""
    var cf = ""
    var parts: seq[string]
    for c in cookies:
      let low = c.name.toLowerAscii()
      if low == "poesessid" and c.value.len > 8:
        sess = c.value
        parts.add(c.name & "=" & c.value)
      elif low == "cf_clearance" and c.value.len > 0:
        cf = c.value
        parts.add(c.name & "=" & c.value)
    if sess.len > 0 and not gAuthModeCheck:
      let hdr = parts.join("; ")
      gAuthCookieHeader = hdr
      gAuthLoggedIn = true
      saveTradeAuthToDisk(hdr, gAuthAccount)
      gAuthOpen = false
      if gAuthHwnd != nil:
        discard ShowWindow(gAuthHwnd, SW_HIDE)
    elif cf.len > 0 and gAuthModeCheck and sess.len > 0:
      let hdr = parts.join("; ")
      gAuthCookieHeader = hdr
      gAuthLoggedIn = true
      saveTradeAuthToDisk(hdr, gAuthAccount)
  )

proc logoutTradeAuth*() =
  gAuthCookieHeader = ""
  gAuthAccount = ""
  gAuthLoggedIn = false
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

proc activeTradeCookie*(fallbackCookie: string): string =
  if gAuthCookieHeader.len > 0: gAuthCookieHeader
  else: fallbackCookie
