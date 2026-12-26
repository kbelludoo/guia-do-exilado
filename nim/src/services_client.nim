## Services Worker HTTP client + Discord OAuth WebView2 login window.
## Port of main/src/services/services-client.cjs + services-login.cjs.
## Clean-room Nim 2.4+ (--mm:orc), zero external deps, zero std/re, pure-Nim SHA-256.

import std/[base64, json, os, strutils, sysrand, times]
import win32, webview2_host

const
  ServicesBaseHost* = "guia-servicos.zahduk.workers.dev"
  ServicesBaseUrl* = "https://" & ServicesBaseHost
  ServicesAuthClassName = "GuiaDoExiladoNimServicesAuth"
  ServicesMaxReplyBytes* = 512 * 1024
  ServicesVerifierCookie = "gde_v"
  ServicesVerifierTtlS = 900.0
  ServicesListTtlMs* = 60_000'i64
  Sha256K: array[64, uint32] = [
    0x428a2f98'u32, 0x71374491'u32, 0xb5c0fbcf'u32, 0xe9b5dba5'u32,
    0x3956c25b'u32, 0x59f111f1'u32, 0x923f82a4'u32, 0xab1c5ed5'u32,
    0xd807aa98'u32, 0x12835b01'u32, 0x243185be'u32, 0x550c7dc3'u32,
    0x72be5d74'u32, 0x80deb1fe'u32, 0x9bdc06a7'u32, 0xc19bf174'u32,
    0xe49b69c1'u32, 0xefbe4786'u32, 0x0fc19dc6'u32, 0x240ca1cc'u32,
    0x2de92c6f'u32, 0x4a7484aa'u32, 0x5cb0a9dc'u32, 0x76f988da'u32,
    0x983e5152'u32, 0xa831c66d'u32, 0xb00327c8'u32, 0xbf597fc7'u32,
    0xc6e00bf3'u32, 0xd5a79147'u32, 0x06ca6351'u32, 0x14292967'u32,
    0x27b70a85'u32, 0x2e1b2138'u32, 0x4d2c6dfc'u32, 0x53380d13'u32,
    0x650a7354'u32, 0x766a0abb'u32, 0x81c2c92e'u32, 0x92722c85'u32,
    0xa2bfe8a1'u32, 0xa81a664b'u32, 0xc24b8b70'u32, 0xc76c51a3'u32,
    0xd192e819'u32, 0xd6990624'u32, 0xf40e3585'u32, 0x106aa070'u32,
    0x19a4c116'u32, 0x1e376c08'u32, 0x2748774c'u32, 0x34b0bcb5'u32,
    0x391c0cb3'u32, 0x4ed8aa4a'u32, 0x5b9cca4f'u32, 0x682e6ff3'u32,
    0x748f82ee'u32, 0x78a5636f'u32, 0x84c87814'u32, 0x8cc70208'u32,
    0x90befffa'u32, 0xa4506ceb'u32, 0xbef9a3f7'u32, 0xc67178f2'u32,
  ]

  KnownSvcErrCodes = [
    "bad_input", "login", "banned", "not_found", "taken", "limit",
    "full_service", "full_sell", "too_soon", "young", "not_verified",
    "self", "already", "server", "offline", "logout", "focus", "busy",
    "failed", "cancelled"
  ]

var
  gServicesHttpOverride*: proc(meth, path, body, bearer: string): HttpResponse = nil
  gServicesOnAuthDone*: proc(userId: string) = nil

  gSvcHwnd*: HWND = nil
  gSvcWv*: WebView2Host
  gSvcClassReg = false
  gSvcLoginOpen* = false
  gSvcCookieInjected = false
  gSvcPollPending = false
  gSvcLastPollMs: uint64 = 0
  gSvcVerifier = ""
  gSvcChallenge = ""
  gSvcBaseDir = ""
  gSvcLastError* = ""
  gSvcLoggedIn* = false

proc rotr(x: uint32, n: uint32): uint32 {.inline.} =
  (x shr n) or (x shl (32'u32 - n))

proc sha256Bytes*(data: string): array[32, uint8] =
  var h0 = 0x6a09e667'u32
  var h1 = 0xbb67ae85'u32
  var h2 = 0x3c6ef372'u32
  var h3 = 0xa54ff53a'u32
  var h4 = 0x510e527f'u32
  var h5 = 0x9b05688c'u32
  var h6 = 0x1f83d9ab'u32
  var h7 = 0x5be0cd19'u32

  let bitLen = uint64(data.len) * 8'u64
  var msg = newSeq[uint8](data.len)
  if data.len > 0:
    copyMem(addr msg[0], unsafeAddr data[0], data.len)
  msg.add(0x80'u8)
  while (msg.len mod 64) != 56:
    msg.add(0'u8)
  for i in countdown(7, 0):
    msg.add(uint8((bitLen shr (uint64(i) * 8'u64)) and 0xFF'u64))

  var w: array[64, uint32]
  var off = 0
  while off < msg.len:
    for i in 0 ..< 16:
      let j = off + i * 4
      w[i] = (uint32(msg[j]) shl 24) or (uint32(msg[j + 1]) shl 16) or
             (uint32(msg[j + 2]) shl 8) or uint32(msg[j + 3])
    for i in 16 ..< 64:
      let s0 = rotr(w[i - 15], 7) xor rotr(w[i - 15], 18) xor (w[i - 15] shr 3)
      let s1 = rotr(w[i - 2], 17) xor rotr(w[i - 2], 19) xor (w[i - 2] shr 10)
      w[i] = w[i - 16] + s0 + w[i - 7] + s1

    var a = h0; var b = h1; var c = h2; var d = h3
    var e = h4; var f = h5; var g = h6; var h = h7
    for i in 0 ..< 64:
      let s1 = rotr(e, 6) xor rotr(e, 11) xor rotr(e, 25)
      let ch = (e and f) xor ((not e) and g)
      let t1 = h + s1 + ch + Sha256K[i] + w[i]
      let s0 = rotr(a, 2) xor rotr(a, 13) xor rotr(a, 22)
      let maj = (a and b) xor (a and c) xor (b and c)
      let t2 = s0 + maj
      h = g; g = f; f = e; e = d + t1
      d = c; c = b; b = a; a = t1 + t2

    h0 += a; h1 += b; h2 += c; h3 += d
    h4 += e; h5 += f; h6 += g; h7 += h
    off += 64

  let hs = [h0, h1, h2, h3, h4, h5, h6, h7]
  for i in 0 ..< 8:
    result[i * 4] = uint8((hs[i] shr 24) and 0xFF'u32)
    result[i * 4 + 1] = uint8((hs[i] shr 16) and 0xFF'u32)
    result[i * 4 + 2] = uint8((hs[i] shr 8) and 0xFF'u32)
    result[i * 4 + 3] = uint8(hs[i] and 0xFF'u32)

proc sha256Hex*(data: string): string =
  const HexChars = "0123456789abcdef"
  let digest = sha256Bytes(data)
  result = newStringOfCap(64)
  for b in digest:
    result.add(HexChars[int(b shr 4)])
    result.add(HexChars[int(b and 0x0F'u8)])

proc toBase64Url(raw: openArray[uint8]): string =
  var s = newString(raw.len)
  if raw.len > 0:
    copyMem(addr s[0], unsafeAddr raw[0], raw.len)
  result = encode(s).replace('+', '-').replace('/', '_')
  while result.len > 0 and result[^1] == '=':
    result.setLen(result.len - 1)

proc sha256Base64Url*(data: string): string =
  toBase64Url(sha256Bytes(data))

proc makeOAuthVerifier*(): string =
  var buf: array[32, uint8]
  if not urandom(buf):
    let ts = $int64(epochTime() * 1_000_000.0)
    return sha256Base64Url("fallback-" & ts)
  toBase64Url(buf)

proc oauthChallengeOf*(verifier: string): string =
  sha256Base64Url(verifier)

proc validSvcToken*(tok: string): bool =
  if tok.len < 20 or tok.len > 128: return false
  for ch in tok:
    if ch notin {'A'..'Z', 'a'..'z', '0'..'9', '_', '-'}:
      return false
  true

proc validOAuthState*(state: string): bool =
  if state.len < 8 or state.len > 128: return false
  for ch in state:
    if ch notin {'A'..'Z', 'a'..'z', '0'..'9', '_', '-'}:
      return false
  true

proc parseOAuthDoneState*(url: string, baseUrl = ServicesBaseUrl): string =
  if not url.startsWith("https://"): return ""
  let baseRest = if baseUrl.startsWith("https://"): baseUrl[8 .. ^1] else: baseUrl
  let baseSlash = baseRest.find('/')
  let baseHost = (if baseSlash >= 0: baseRest[0 ..< baseSlash] else: baseRest).toLowerAscii()
  let rest = url[8 .. ^1]
  let slash = rest.find('/')
  if slash < 0: return ""
  let host = rest[0 ..< slash].toLowerAscii()
  if host != baseHost: return ""
  let pathAndQ = rest[slash .. ^1]
  let qPos = pathAndQ.find('?')
  let p = if qPos >= 0: pathAndQ[0 ..< qPos] else: pathAndQ
  if p != "/oauth/done" or qPos < 0: return ""
  var query = pathAndQ[qPos + 1 .. ^1]
  let hashPos = query.find('#')
  if hashPos >= 0: query = query[0 ..< hashPos]
  for pair in query.split('&'):
    let eq = pair.find('=')
    if eq > 0 and pair[0 ..< eq] == "state":
      let val = pair[eq + 1 .. ^1].strip()
      if validOAuthState(val):
        return val
  ""

proc servicesTokenPath*(baseDir: string): string =
  baseDir / "services-session.dpapi"

proc loadServicesToken*(baseDir: string): string =
  let fp = servicesTokenPath(baseDir)
  if not fileExists(fp): return ""
  try:
    let plain = dpapiDecrypt(readFile(fp)).strip()
    if validSvcToken(plain): return plain
  except CatchableError:
    discard
  ""

proc saveServicesToken*(baseDir, token: string): bool =
  if not validSvcToken(token): return false
  let fp = servicesTokenPath(baseDir)
  try:
    createDir(baseDir)
    let enc = dpapiEncrypt(token)
    if enc.len == 0: return false
    writeFile(fp, enc)
    gSvcLoggedIn = true
    true
  except CatchableError:
    false

proc clearServicesToken*(baseDir: string) =
  gSvcLoggedIn = false
  let fp = servicesTokenPath(baseDir)
  if fileExists(fp):
    try: removeFile(fp) except CatchableError: discard

proc servicesErrorText*(code: string, lang = "pt-BR"): string =
  let pt = lang.toLowerAscii().startsWith("pt")
  case code
  of "bad_input": (if pt: "Confira os campos e tente de novo." else: "Check the fields and try again.")
  of "login": (if pt: "Entre com o Discord para fazer isso." else: "Sign in with Discord to do this.")
  of "banned": (if pt: "Sua conta está bloqueada nos serviços." else: "Your account is blocked from services.")
  of "not_found": (if pt: "Não encontrado. Atualize a lista." else: "Not found. Refresh the list.")
  of "taken": (if pt: "Esse personagem já está ligado a outra conta." else: "That character is already linked to another account.")
  of "limit": (if pt: "Você chegou ao limite. Tente de novo mais tarde." else: "You reached the limit. Try again later.")
  of "full_service": (if pt: "Você já tem 2 serviços no ar." else: "You already have 2 services up.")
  of "full_sell": (if pt: "Você já tem 4 vendas no ar." else: "You already have 4 sales up.")
  of "too_soon": (if pt: "Ainda é cedo. Avalie 15 minutos depois do pedido." else: "Too soon. Rate 15 minutes after the request.")
  of "young": (if pt: "Sua conta do Discord é muito nova para avaliar." else: "Your Discord account is too new to rate.")
  of "not_verified": (if pt: "Confira o personagem no Discord antes de anunciar." else: "Verify the character on Discord before posting.")
  of "self": (if pt: "Esse serviço é seu." else: "This service is yours.")
  of "already": (if pt: "Isso já foi feito." else: "That was already done.")
  of "offline": (if pt: "Os serviços estão fora do ar agora." else: "Services are offline right now.")
  of "logout": (if pt: "O servidor não respondeu ao sair." else: "Server did not answer when signing out.")
  of "cancelled": (if pt: "O login foi cancelado." else: "Sign-in was cancelled.")
  else: (if pt: "Os serviços tiveram um problema." else: "Services had a problem.")

proc servicesCodeOf(status: int, reply: JsonNode): string =
  if reply != nil and reply.kind == JObject:
    let c = reply{"error"}.getStr(reply{"code"}.getStr(""))
    if c in KnownSvcErrCodes: return c
  case status
  of 401: "login"
  of 403: "banned"
  of 404: "not_found"
  of 409: "already"
  of 429: "limit"
  else: "server"

proc extractDateHeader(rawHdrs: string): string =
  if rawHdrs.len == 0: return ""
  for line in rawHdrs.splitLines():
    if line.toLowerAscii().startsWith("date:"):
      return line[5 .. ^1].strip()
  ""

proc servicesApiCall*(
  meth, path: string,
  body = "",
  auth = false,
  baseDir = "",
  lang = "pt-BR"
): tuple[ok: bool, data: JsonNode, code, error, dateHdr: string] =
  var tok = ""
  if auth:
    tok = loadServicesToken(baseDir)
    if tok.len == 0 and gServicesHttpOverride == nil:
      return (false, newJNull(), "login", servicesErrorText("login", lang), "")
  let resp = if gServicesHttpOverride != nil:
    gServicesHttpOverride(meth, path, body, tok)
  else:
    var hdrs = "Accept: application/json\r\nCache-Control: no-store\r\n"
    if tok.len > 0: hdrs &= "Authorization: Bearer " & tok & "\r\n"
    if body.len > 0: hdrs &= "Content-Type: application/json\r\n"
    httpRequest(meth, ServicesBaseHost, path, hdrs, body, 10000'i32)

  let dateHdr = extractDateHeader(resp.headersRaw)
  if resp.statusCode == 0:
    return (false, newJNull(), "offline", servicesErrorText("offline", lang), dateHdr)
  if resp.body.len > ServicesMaxReplyBytes:
    return (false, newJNull(), "server", servicesErrorText("server", lang), dateHdr)
  var parsed: JsonNode = nil
  if resp.body.len > 0:
    try: parsed = parseJson(resp.body)
    except CatchableError: parsed = nil
  if resp.statusCode >= 200 and resp.statusCode < 300:
    if parsed == nil:
      return (false, newJNull(), "server", servicesErrorText("server", lang), dateHdr)
    return (true, parsed, "", "", dateHdr)
  let code = servicesCodeOf(resp.statusCode, parsed)
  if auth and code == "login" and tok.len > 0:
    clearServicesToken(baseDir)
  (false, newJNull(), code, servicesErrorText(code, lang), dateHdr)

proc servicesAuthProfileDir(): string =
  getAppDir() / "webview2_data" / "services_auth"

proc svcWndProc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.} =
  case msg
  of WM_ERASEBKGND:
    return 1
  of WM_SIZE:
    resizeWebView2(gSvcWv)
    return 0
  of WM_CLOSE:
    gSvcLoginOpen = false
    if gSvcLastError.len == 0 and not gSvcLoggedIn:
      gSvcLastError = "cancelled"
    discard ShowWindow(hwnd, SW_HIDE)
    return 0
  of WM_DESTROY:
    closeWebView2(gSvcWv)
    gSvcHwnd = nil
    gSvcLoginOpen = false
    return 0
  else:
    return DefWindowProcW(hwnd, msg, wp, lp)

proc openServicesLogin*(baseDir: string) =
  gSvcBaseDir = baseDir
  gSvcVerifier = makeOAuthVerifier()
  gSvcChallenge = oauthChallengeOf(gSvcVerifier)
  gSvcCookieInjected = false
  gSvcPollPending = false
  gSvcLastError = ""
  if gSvcHwnd == nil:
    let hInst = GetModuleHandleW(nil)
    if not gSvcClassReg:
      var wc: WNDCLASSEXW
      wc.cbSize = UINT(sizeof(WNDCLASSEXW))
      wc.lpfnWndProc = svcWndProc
      wc.hInstance = hInst
      wc.hbrBackground = CreateSolidBrush(0x00131618'u32)
      wc.lpszClassName = newWideCString(ServicesAuthClassName)
      wc.hCursor = LoadCursorW(nil, cast[pointer](32512))
      discard RegisterClassExW(addr wc)
      gSvcClassReg = true
    let sw = max(800'i32, GetSystemMetrics(0))
    let sh = max(600'i32, GetSystemMetrics(1))
    let w = 560'i32
    let h = 820'i32
    gSvcHwnd = CreateWindowExW(
      0'u32,
      newWideCString(ServicesAuthClassName),
      newWideCString("Entrar com o Discord — Guia do Exilado"),
      WS_OVERLAPPEDWINDOW or WS_VISIBLE,
      max(0'i32, (sw - w) div 2), max(0'i32, (sh - h) div 2), w, h,
      nil, nil, hInst, nil
    )
    if gSvcHwnd != nil:
      discard SetForegroundWindow(gSvcHwnd)
      discard initWebView2(gSvcWv, gSvcHwnd, "about:blank", servicesAuthProfileDir(), transparentBg = false)
  else:
    discard ShowWindow(gSvcHwnd, SW_SHOWNORMAL)
    discard SetForegroundWindow(gSvcHwnd)
    resizeWebView2(gSvcWv)
    navigateWebView2(gSvcWv, "about:blank")
  gSvcLoginOpen = gSvcHwnd != nil

proc pollServicesLogin*(baseDir: string) =
  if not gSvcLoginOpen or not gSvcWv.ready: return
  if not gSvcCookieInjected:
    let expSec = epochTime() + ServicesVerifierTtlS
    discard setWebView2Cookie(
      gSvcWv, ServicesVerifierCookie, gSvcVerifier,
      ServicesBaseHost, "/oauth",
      isSecure = true, isHttpOnly = true, sameSite = 1'i32, expiresSec = expSec
    )
    gSvcCookieInjected = true
    navigateWebView2(gSvcWv, ServicesBaseUrl & "/oauth/start?challenge=" & gSvcChallenge)
    return
  if gSvcPollPending: return
  let nowMs = GetTickCount64()
  if nowMs - gSvcLastPollMs < 1000'u64: return
  gSvcLastPollMs = nowMs
  gSvcPollPending = true
  let okExec = executeWebView2Script(gSvcWv, "location.href", proc(hr: HRESULT, jsonRes: string) =
    gSvcPollPending = false
    if hr != 0: return
    var curUrl = ""
    try:
      let j = parseJson(jsonRes)
      if j.kind == JString: curUrl = j.getStr("")
    except CatchableError:
      return
    let state = parseOAuthDoneState(curUrl)
    if state.len == 0: return
    gSvcLoginOpen = false
    if gSvcHwnd != nil: discard ShowWindow(gSvcHwnd, SW_HIDE)
    let targetDir = if gSvcBaseDir.len > 0: gSvcBaseDir else: baseDir
    let claimBody = $(%*{"state": state, "verifier": gSvcVerifier})
    let res = servicesApiCall("POST", "/oauth/claim", claimBody, auth = false, baseDir = targetDir)
    discard clearWebView2Cookies(gSvcWv)
    if res.ok:
      let tok = res.data{"token"}.getStr("")
      if saveServicesToken(targetDir, tok):
        gSvcLastError = ""
        let uid = res.data{"user"}{"id"}.getStr("")
        if gServicesOnAuthDone != nil:
          gServicesOnAuthDone(uid)
      else:
        gSvcLastError = "server"
    else:
      gSvcLastError = res.code
  )
  if not okExec:
    gSvcPollPending = false

proc logoutServices*(baseDir: string, anyway = false, lang = "pt-BR"): tuple[ok: bool, code, error: string] =
  if gSvcHwnd != nil:
    gSvcLoginOpen = false
    discard ShowWindow(gSvcHwnd, SW_HIDE)
  let tok = loadServicesToken(baseDir)
  if tok.len > 0:
    let res = servicesApiCall("POST", "/v1/logout", "{}", auth = true, baseDir = baseDir, lang = lang)
    if not res.ok and res.code != "login" and not anyway:
      return (false, "logout", servicesErrorText("logout", lang))
  clearServicesToken(baseDir)
  if gSvcWv.ready:
    discard clearWebView2Cookies(gSvcWv)
  (true, "", "")

proc closeServicesAuth*() =
  if gSvcHwnd != nil:
    closeWebView2(gSvcWv)
    discard DestroyWindow(gSvcHwnd)
    gSvcHwnd = nil
  gSvcLoginOpen = false
