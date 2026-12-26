## Pure Nim COM host for Microsoft Edge WebView2 (zero external libraries).
## Loads WebView2Loader.dll (local or Windows Kits) or EmbeddedBrowserWebView.dll dynamically.

import std/[os, strutils, algorithm]
import win32

type
  HRESULT* = int32

  ComGuid* {.pure.} = object
    d1*: uint32
    d2*: uint16
    d3*: uint16
    d4*: array[8, uint8]

  ComObj* {.pure.} = object
    lpVtbl*: ptr pointer

  WebView2Color* {.pure.} = object
    a*, r*, g*, b*: uint8

  CreateEnvWithOptionsFn = proc(browserExe, userData: WideCString, opts, handler: pointer): HRESULT {.stdcall.}
  CreateEnvInternalFn = proc(checkEdge: BOOL, runtimeType: int32, userData: WideCString, opts, handler: pointer): HRESULT {.stdcall.}

  EnvCompletedHandlerObj {.pure.} = object
    lpVtbl: pointer
    host: pointer

  CtrlCompletedHandlerObj {.pure.} = object
    lpVtbl: pointer
    host: pointer

  CookiePair* = tuple[name, value: string]
  CookieCallback* = proc(hr: HRESULT, cookies: seq[CookiePair])

  CookiesCompletedHandlerObj {.pure.} = object
    lpVtbl: pointer
    host: pointer

  ScriptCallback* = proc(hr: HRESULT, jsonResult: string)

  ScriptCompletedHandlerObj {.pure.} = object
    lpVtbl: pointer
    host: pointer

  WebView2Host* = object
    dllHandle*: HINSTANCE
    comInited*: bool
    ready*: bool
    failed*: bool
    transparentBg*: bool
    status*: string
    hwnd*: HWND
    targetUrl*: string
    env*: pointer
    controller*: pointer
    webview*: pointer
    envHandler*: EnvCompletedHandlerObj
    ctrlHandler*: CtrlCompletedHandlerObj
    cookieHandler*: CookiesCompletedHandlerObj
    cookieCb*: CookieCallback
    scriptHandler*: ScriptCompletedHandlerObj
    scriptCb*: ScriptCallback

var
  gEnvHandlerVtbl: array[4, pointer]
  gCtrlHandlerVtbl: array[4, pointer]
  gCookieHandlerVtbl: array[4, pointer]
  gScriptHandlerVtbl: array[4, pointer]
  gVtblsInited = false

const
  S_OK = 0'i32
  E_POINTER = cast[HRESULT](0x80004003'u32)
  E_NOINTERFACE = cast[HRESULT](0x80004002'u32)
  IID_IUnknown = ComGuid(
    d1: 0x00000000'u32, d2: 0x0000'u16, d3: 0x0000'u16,
    d4: [0xC0'u8, 0x00'u8, 0x00'u8, 0x00'u8, 0x00'u8, 0x00'u8, 0x00'u8, 0x46'u8]
  )
  IID_EnvCompletedHandler = ComGuid(
    d1: 0x4e8a3389'u32, d2: 0xc9d8'u16, d3: 0x4bd2'u16,
    d4: [0xb6'u8, 0xb5'u8, 0x12'u8, 0x4f'u8, 0xee'u8, 0x6c'u8, 0xc1'u8, 0x4d'u8]
  )
  IID_CtrlCompletedHandler = ComGuid(
    d1: 0x6c4819f3'u32, d2: 0xc9b7'u16, d3: 0x4260'u16,
    d4: [0x81'u8, 0x27'u8, 0xc9'u8, 0xf5'u8, 0xbd'u8, 0xe7'u8, 0xf6'u8, 0x8c'u8]
  )
  IID_Controller2 = ComGuid(
    d1: 0xc979903e'u32, d2: 0xd4ca'u16, d3: 0x4228'u16,
    d4: [0x92'u8, 0xeb'u8, 0x47'u8, 0xee'u8, 0x3f'u8, 0xa9'u8, 0x6e'u8, 0xab'u8]
  )
  IID_CoreWebView2_2 = ComGuid(
    d1: 0x9e8f0cf8'u32, d2: 0xe670'u16, d3: 0x4b5e'u16,
    d4: [0xb2'u8, 0xbc'u8, 0x73'u8, 0xe0'u8, 0x61'u8, 0xe3'u8, 0x18'u8, 0x4c'u8]
  )
  IID_GetCookiesCompletedHandler = ComGuid(
    d1: 0x5a4f5069'u32, d2: 0x5c15'u16, d3: 0x47c3'u16,
    d4: [0x86'u8, 0x46'u8, 0xf4'u8, 0xde'u8, 0x1c'u8, 0x11'u8, 0x66'u8, 0x70'u8]
  )
  IID_ExecuteScriptCompletedHandler = ComGuid(
    d1: 0x49511172'u32, d2: 0xcc67'u16, d3: 0x4bca'u16,
    d4: [0x99'u8, 0x23'u8, 0x13'u8, 0x71'u8, 0x12'u8, 0xf4'u8, 0xc4'u8, 0xcc'u8]
  )

template vtblCall(obj: pointer, idx: int, FnType: typedesc): untyped =
  cast[FnType](cast[ptr UncheckedArray[pointer]](cast[ptr ptr pointer](obj)[])[idx])

proc guidEq(a: ptr ComGuid, b: ComGuid): bool {.inline.} =
  a != nil and a.d1 == b.d1 and a.d2 == b.d2 and a.d3 == b.d3 and a.d4 == b.d4

proc comQueryInterface(this: pointer, riid: ptr ComGuid, ppv: ptr pointer): HRESULT {.stdcall.} =
  if ppv == nil: return E_POINTER
  if guidEq(riid, IID_IUnknown) or guidEq(riid, IID_EnvCompletedHandler) or guidEq(riid, IID_CtrlCompletedHandler):
    ppv[] = this
    return S_OK
  ppv[] = nil
  E_NOINTERFACE

proc comAddRef(this: pointer): uint32 {.stdcall.} = 1'u32
proc comRelease(this: pointer): uint32 {.stdcall.} = 1'u32

proc cookieQueryInterface(this: pointer, riid: ptr ComGuid, ppv: ptr pointer): HRESULT {.stdcall.} =
  if ppv == nil: return E_POINTER
  if guidEq(riid, IID_IUnknown) or guidEq(riid, IID_GetCookiesCompletedHandler):
    ppv[] = this
    return S_OK
  ppv[] = nil
  E_NOINTERFACE

proc scriptQueryInterface(this: pointer, riid: ptr ComGuid, ppv: ptr pointer): HRESULT {.stdcall.} =
  if ppv == nil: return E_POINTER
  if guidEq(riid, IID_IUnknown) or guidEq(riid, IID_ExecuteScriptCompletedHandler):
    ppv[] = this
    return S_OK
  ppv[] = nil
  E_NOINTERFACE

proc onScriptCompleted(this: pointer, errCode: HRESULT, resultObjectAsJson: WideCString): HRESULT {.stdcall.} =
  let hObj = cast[ptr ScriptCompletedHandlerObj](this)
  if hObj == nil or hObj.host == nil: return S_OK
  let host = cast[ptr WebView2Host](hObj.host)
  let jsonRes = if resultObjectAsJson != nil: $resultObjectAsJson else: "null"
  let cb = host.scriptCb
  host.scriptCb = nil
  if cb != nil:
    cb(errCode, jsonRes)
  S_OK

proc onCookiesCompleted(this: pointer, errCode: HRESULT, list: pointer): HRESULT {.stdcall.} =
  let hObj = cast[ptr CookiesCompletedHandlerObj](this)
  if hObj == nil or hObj.host == nil: return S_OK
  let host = cast[ptr WebView2Host](hObj.host)
  var pairs: seq[CookiePair]
  if errCode == S_OK and list != nil:
    type GetCountFn = proc(this: pointer, count: ptr uint32): HRESULT {.stdcall.}
    type GetAtFn = proc(this: pointer, idx: uint32, ppv: ptr pointer): HRESULT {.stdcall.}
    type GetStrFn = proc(this: pointer, pStr: ptr WideCString): HRESULT {.stdcall.}
    type ReleaseFn = proc(this: pointer): uint32 {.stdcall.}
    var count: uint32 = 0
    if vtblCall(list, 3, GetCountFn)(list, addr count) == S_OK:
      for i in 0'u32 ..< min(count, 256'u32):
        var ck: pointer = nil
        if vtblCall(list, 4, GetAtFn)(list, i, addr ck) == S_OK and ck != nil:
          var wName: WideCString = nil
          var wVal: WideCString = nil
          discard vtblCall(ck, 3, GetStrFn)(ck, addr wName)
          discard vtblCall(ck, 4, GetStrFn)(ck, addr wVal)
          let nm = if wName != nil: $wName else: ""
          let vl = if wVal != nil: $wVal else: ""
          if wName != nil: CoTaskMemFree(cast[pointer](wName))
          if wVal != nil: CoTaskMemFree(cast[pointer](wVal))
          discard vtblCall(ck, 2, ReleaseFn)(ck)
          if nm.len > 0:
            pairs.add((nm, vl))
  let cb = host.cookieCb
  host.cookieCb = nil
  if cb != nil:
    cb(errCode, pairs)
  S_OK

proc applyBoundsAndDarkBg(host: var WebView2Host) =
  if host.controller == nil or host.hwnd == nil: return
  var r: RECT
  discard GetClientRect(host.hwnd, addr r)
  type PutBoundsFn = proc(this: pointer, bounds: RECT): HRESULT {.stdcall.}
  type PutVisFn = proc(this: pointer, vis: BOOL): HRESULT {.stdcall.}
  discard vtblCall(host.controller, 6, PutBoundsFn)(host.controller, r)
  discard vtblCall(host.controller, 4, PutVisFn)(host.controller, 1)

  # Try ICoreWebView2Controller2::put_DefaultBackgroundColor
  type QiFn = proc(this: pointer, riid: ptr ComGuid, ppv: ptr pointer): HRESULT {.stdcall.}
  type ReleaseFn = proc(this: pointer): uint32 {.stdcall.}
  var ctrl2: pointer = nil
  var guid2 = IID_Controller2
  if vtblCall(host.controller, 0, QiFn)(host.controller, addr guid2, addr ctrl2) == S_OK and ctrl2 != nil:
    type PutBgFn = proc(this: pointer, col: WebView2Color): HRESULT {.stdcall.}
    let bg = if host.transparentBg: WebView2Color(a: 255'u8, r: 1'u8, g: 0'u8, b: 1'u8)
             else: WebView2Color(a: 255'u8, r: 24'u8, g: 22'u8, b: 19'u8)
    discard vtblCall(ctrl2, 27, PutBgFn)(ctrl2, bg)
    discard vtblCall(ctrl2, 2, ReleaseFn)(ctrl2)

proc onControllerCreated(this: pointer, errCode: HRESULT, ctrl: pointer): HRESULT {.stdcall.} =
  let hObj = cast[ptr CtrlCompletedHandlerObj](this)
  if hObj == nil or hObj.host == nil: return S_OK
  let host = cast[ptr WebView2Host](hObj.host)
  if errCode != S_OK or ctrl == nil:
    host.failed = true
    host.status = "Controller error: 0x" & toHex(errCode, 8)
    return S_OK

  type AddRefFn = proc(this: pointer): uint32 {.stdcall.}
  type GetWvFn = proc(this: pointer, ppv: ptr pointer): HRESULT {.stdcall.}
  type NavFn = proc(this: pointer, uri: WideCString): HRESULT {.stdcall.}
  type GetSettingsFn = proc(this: pointer, ppv: ptr pointer): HRESULT {.stdcall.}
  type PutBoolFn = proc(this: pointer, v: BOOL): HRESULT {.stdcall.}

  discard vtblCall(ctrl, 1, AddRefFn)(ctrl)
  host.controller = ctrl
  discard vtblCall(ctrl, 25, GetWvFn)(ctrl, addr host.webview)

  if host.webview != nil:
    var settings: pointer = nil
    if vtblCall(host.webview, 3, GetSettingsFn)(host.webview, addr settings) == S_OK and settings != nil:
      discard vtblCall(settings, 10, PutBoolFn)(settings, 0) # IsStatusBarEnabled = false
      discard vtblCall(settings, 14, PutBoolFn)(settings, 0) # AreDefaultContextMenusEnabled = false

    applyBoundsAndDarkBg(host[])
    discard vtblCall(host.webview, 5, NavFn)(host.webview, newWideCString(host.targetUrl))
    host.ready = true
    host.status = "WebView2 ativo"
  else:
    host.failed = true
    host.status = "get_CoreWebView2 falhou"
  S_OK

proc onEnvironmentCreated(this: pointer, errCode: HRESULT, env: pointer): HRESULT {.stdcall.} =
  let hObj = cast[ptr EnvCompletedHandlerObj](this)
  if hObj == nil or hObj.host == nil: return S_OK
  let host = cast[ptr WebView2Host](hObj.host)
  if errCode != S_OK or env == nil:
    host.failed = true
    host.status = "Env error: 0x" & toHex(errCode, 8)
    return S_OK

  type AddRefFn = proc(this: pointer): uint32 {.stdcall.}
  type CreateCtrlFn = proc(this: pointer, hwnd: HWND, handler: pointer): HRESULT {.stdcall.}
  discard vtblCall(env, 1, AddRefFn)(env)
  host.env = env
  let hr = vtblCall(env, 3, CreateCtrlFn)(env, host.hwnd, addr host.ctrlHandler)
  if hr != S_OK:
    host.failed = true
    host.status = "CreateController error: 0x" & toHex(hr, 8)
  S_OK

proc findWebView2Loader(): string =
  let cands = [
    getAppDir() / "WebView2Loader.dll",
    r"C:\Program Files (x86)\Windows Kits\10\Windows Performance Toolkit\WebView2Loader.dll",
  ]
  for c in cands:
    if fileExists(c): return c
  ""

proc findEmbeddedWebViewDll(): string =
  let root = r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application"
  if not dirExists(root): return ""
  var vers: seq[string]
  for kind, path in walkDir(root):
    if kind == pcDir:
      let candidate = path / "EBWebView" / "x64" / "EmbeddedBrowserWebView.dll"
      if fileExists(candidate): vers.add(candidate)
  if vers.len > 0:
    vers.sort(SortOrder.Descending)
    return vers[0]
  ""

proc initWebView2*(host: var WebView2Host, hwnd: HWND, url, userDataDir: string, transparentBg = false): bool =
  host.hwnd = hwnd
  host.targetUrl = url
  host.transparentBg = transparentBg
  host.ready = false
  host.failed = false

  discard CoInitializeEx(nil, COINIT_APARTMENTTHREADED)
  host.comInited = true

  if not gVtblsInited:
    gEnvHandlerVtbl = [cast[pointer](comQueryInterface), cast[pointer](comAddRef), cast[pointer](comRelease), cast[pointer](onEnvironmentCreated)]
    gCtrlHandlerVtbl = [cast[pointer](comQueryInterface), cast[pointer](comAddRef), cast[pointer](comRelease), cast[pointer](onControllerCreated)]
    gCookieHandlerVtbl = [cast[pointer](cookieQueryInterface), cast[pointer](comAddRef), cast[pointer](comRelease), cast[pointer](onCookiesCompleted)]
    gScriptHandlerVtbl = [cast[pointer](scriptQueryInterface), cast[pointer](comAddRef), cast[pointer](comRelease), cast[pointer](onScriptCompleted)]
    gVtblsInited = true

  host.envHandler = EnvCompletedHandlerObj(lpVtbl: addr gEnvHandlerVtbl[0], host: addr host)
  host.ctrlHandler = CtrlCompletedHandlerObj(lpVtbl: addr gCtrlHandlerVtbl[0], host: addr host)
  host.cookieHandler = CookiesCompletedHandlerObj(lpVtbl: addr gCookieHandlerVtbl[0], host: addr host)
  host.scriptHandler = ScriptCompletedHandlerObj(lpVtbl: addr gScriptHandlerVtbl[0], host: addr host)

  createDir(userDataDir)
  let wUserData = newWideCString(userDataDir)

  let loaderPath = findWebView2Loader()
  if loaderPath.len > 0:
    let hMod = LoadLibraryW(newWideCString(loaderPath))
    if hMod != nil:
      let fnPtr = GetProcAddress(hMod, "CreateCoreWebView2EnvironmentWithOptions")
      if fnPtr != nil:
        host.dllHandle = hMod
        let createEnv = cast[CreateEnvWithOptionsFn](fnPtr)
        let hr = createEnv(nil, wUserData, nil, addr host.envHandler)
        if hr == S_OK:
          host.status = "Iniciando WebView2 (Loader)..."
          return true
      discard FreeLibrary(hMod)

  let embPath = findEmbeddedWebViewDll()
  if embPath.len > 0:
    let hMod = LoadLibraryW(newWideCString(embPath))
    if hMod != nil:
      let fnPtr = GetProcAddress(hMod, "CreateWebViewEnvironmentWithOptionsInternal")
      if fnPtr != nil:
        host.dllHandle = hMod
        let createEnvInt = cast[CreateEnvInternalFn](fnPtr)
        let hr = createEnvInt(1, 0, wUserData, nil, addr host.envHandler)
        if hr == S_OK:
          host.status = "Iniciando WebView2 (Embedded)..."
          return true
      discard FreeLibrary(hMod)

  host.failed = true
  host.status = "WebView2 indisponível — usando fallback GDI"
  false

proc navigateWebView2*(host: var WebView2Host, url: string) =
  host.targetUrl = url
  if host.ready and host.webview != nil:
    type NavFn = proc(this: pointer, uri: WideCString): HRESULT {.stdcall.}
    discard vtblCall(host.webview, 5, NavFn)(host.webview, newWideCString(url))

proc resizeWebView2*(host: var WebView2Host) =
  if host.ready and host.controller != nil and host.hwnd != nil:
    var r: RECT
    discard GetClientRect(host.hwnd, addr r)
    type PutBoundsFn = proc(this: pointer, bounds: RECT): HRESULT {.stdcall.}
    type NotifyFn = proc(this: pointer): HRESULT {.stdcall.}
    discard vtblCall(host.controller, 6, PutBoundsFn)(host.controller, r)
    discard vtblCall(host.controller, 23, NotifyFn)(host.controller)

proc requestWebView2Cookies*(host: var WebView2Host, uri: string, cb: CookieCallback): bool =
  ## Queries cookies asynchronously via ICoreWebView2_2::get_CookieManager -> GetCookies.
  if not host.ready or host.webview == nil: return false
  type QiFn = proc(this: pointer, riid: ptr ComGuid, ppv: ptr pointer): HRESULT {.stdcall.}
  type GetCmFn = proc(this: pointer, ppv: ptr pointer): HRESULT {.stdcall.}
  type GetCookiesFn = proc(this: pointer, uri: WideCString, handler: pointer): HRESULT {.stdcall.}
  type ReleaseFn = proc(this: pointer): uint32 {.stdcall.}
  var wv2: pointer = nil
  var g2 = IID_CoreWebView2_2
  if vtblCall(host.webview, 0, QiFn)(host.webview, addr g2, addr wv2) != S_OK or wv2 == nil:
    return false
  defer: discard vtblCall(wv2, 2, ReleaseFn)(wv2)
  var cm: pointer = nil
  if vtblCall(wv2, 66, GetCmFn)(wv2, addr cm) != S_OK or cm == nil:
    return false
  defer: discard vtblCall(cm, 2, ReleaseFn)(cm)
  host.cookieCb = cb
  vtblCall(cm, 5, GetCookiesFn)(cm, newWideCString(uri), addr host.cookieHandler) == S_OK

proc clearWebView2Cookies*(host: var WebView2Host): bool =
  if not host.ready or host.webview == nil: return false
  type QiFn = proc(this: pointer, riid: ptr ComGuid, ppv: ptr pointer): HRESULT {.stdcall.}
  type GetCmFn = proc(this: pointer, ppv: ptr pointer): HRESULT {.stdcall.}
  type DelAllFn = proc(this: pointer): HRESULT {.stdcall.}
  type ReleaseFn = proc(this: pointer): uint32 {.stdcall.}
  var wv2: pointer = nil
  var g2 = IID_CoreWebView2_2
  if vtblCall(host.webview, 0, QiFn)(host.webview, addr g2, addr wv2) != S_OK or wv2 == nil:
    return false
  defer: discard vtblCall(wv2, 2, ReleaseFn)(wv2)
  var cm: pointer = nil
  if vtblCall(wv2, 66, GetCmFn)(wv2, addr cm) != S_OK or cm == nil:
    return false
  defer: discard vtblCall(cm, 2, ReleaseFn)(cm)
  vtblCall(cm, 10, DelAllFn)(cm) == S_OK

proc setWebView2Cookie*(
  host: var WebView2Host,
  name, value, domain, path: string,
  isSecure = true,
  isHttpOnly = true,
  sameSite = 1'i32, ## 0=None, 1=Lax, 2=Strict
  expiresSec = 0.0
): bool =
  ## Creates and inserts/updates a cookie via ICoreWebView2_2::get_CookieManager.
  if not host.ready or host.webview == nil: return false
  type QiFn = proc(this: pointer, riid: ptr ComGuid, ppv: ptr pointer): HRESULT {.stdcall.}
  type GetCmFn = proc(this: pointer, ppv: ptr pointer): HRESULT {.stdcall.}
  type CreateCkFn = proc(this: pointer, name, value, domain, path: WideCString, ppv: ptr pointer): HRESULT {.stdcall.}
  type PutDoubleFn = proc(this: pointer, v: float64): HRESULT {.stdcall.}
  type PutBoolFn = proc(this: pointer, v: BOOL): HRESULT {.stdcall.}
  type PutEnumFn = proc(this: pointer, v: int32): HRESULT {.stdcall.}
  type AddOrUpdateFn = proc(this: pointer, ck: pointer): HRESULT {.stdcall.}
  type ReleaseFn = proc(this: pointer): uint32 {.stdcall.}
  var wv2: pointer = nil
  var g2 = IID_CoreWebView2_2
  if vtblCall(host.webview, 0, QiFn)(host.webview, addr g2, addr wv2) != S_OK or wv2 == nil:
    return false
  defer: discard vtblCall(wv2, 2, ReleaseFn)(wv2)
  var cm: pointer = nil
  if vtblCall(wv2, 66, GetCmFn)(wv2, addr cm) != S_OK or cm == nil:
    return false
  defer: discard vtblCall(cm, 2, ReleaseFn)(cm)
  var ck: pointer = nil
  if vtblCall(cm, 3, CreateCkFn)(cm, newWideCString(name), newWideCString(value),
                                newWideCString(domain), newWideCString(path), addr ck) != S_OK or ck == nil:
    return false
  defer: discard vtblCall(ck, 2, ReleaseFn)(ck)
  if expiresSec > 0.0:
    discard vtblCall(ck, 9, PutDoubleFn)(ck, float64(expiresSec))
  discard vtblCall(ck, 11, PutBoolFn)(ck, if isHttpOnly: 1 else: 0)
  discard vtblCall(ck, 13, PutEnumFn)(ck, sameSite)
  discard vtblCall(ck, 15, PutBoolFn)(ck, if isSecure: 1 else: 0)
  vtblCall(cm, 6, AddOrUpdateFn)(cm, ck) == S_OK

proc executeWebView2Script*(host: var WebView2Host, js: string, cb: ScriptCallback): bool =
  ## Runs JS inside the WebView2 page via ICoreWebView2::ExecuteScript (vtable slot 29).
  if not host.ready or host.webview == nil: return false
  type ExecFn = proc(this: pointer, javaScript: WideCString, handler: pointer): HRESULT {.stdcall.}
  host.scriptCb = cb
  vtblCall(host.webview, 29, ExecFn)(host.webview, newWideCString(js), addr host.scriptHandler) == S_OK

proc closeWebView2*(host: var WebView2Host) =
  type CloseFn = proc(this: pointer): HRESULT {.stdcall.}
  type ReleaseFn = proc(this: pointer): uint32 {.stdcall.}
  if host.controller != nil:
    discard vtblCall(host.controller, 24, CloseFn)(host.controller)
    discard vtblCall(host.controller, 2, ReleaseFn)(host.controller)
    host.controller = nil
  if host.env != nil:
    discard vtblCall(host.env, 2, ReleaseFn)(host.env)
    host.env = nil
  host.webview = nil
  host.ready = false
  if host.dllHandle != nil:
    discard FreeLibrary(host.dllHandle)
    host.dllHandle = nil
  if host.comInited:
    CoUninitialize()
    host.comInited = false
