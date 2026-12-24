## Persistent PoB2 LuaJIT host loading the user's own lua51.dll via dynamic Win32 bindings.
## Matches main/src/pob/lua-host.cjs: preloads runtime DLLs, sets package.path/cpath,
## runs worker_init.lua & trader_bridge.lua inside programPath cwd, binds ConPrintf/Deflate/Inflate.

import std/[os, strutils, json]
import win32

const
  LUA_GLOBALSINDEX = -10002'i32
  LUA_MULTRET = -1'i32
  PobIdleShutdownMs* = 5'u64 * 60'u64 * 1000'u64

type
  LuaCFunction = proc(L: pointer): int32 {.cdecl.}
  LuaNewStateFn = proc(): pointer {.cdecl.}
  LuaCloseFn = proc(L: pointer) {.cdecl.}
  LuaOpenLibsFn = proc(L: pointer) {.cdecl.}
  LuaLoadBufferFn = proc(L: pointer, buff: cstring, sz: uint, name: cstring): int32 {.cdecl.}
  LuaLoadStringFn = proc(L: pointer, s: cstring): int32 {.cdecl.}
  LuaPCallFn = proc(L: pointer, nargs, nresults, errfunc: int32): int32 {.cdecl.}
  LuaGetFieldFn = proc(L: pointer, idx: int32, k: cstring) {.cdecl.}
  LuaSetFieldFn = proc(L: pointer, idx: int32, k: cstring) {.cdecl.}
  LuaPushLStringFn = proc(L: pointer, s: cstring, len: uint) {.cdecl.}
  LuaPushStringFn = proc(L: pointer, s: cstring) {.cdecl.}
  LuaPushNilFn = proc(L: pointer) {.cdecl.}
  LuaPushCClosureFn = proc(L: pointer, fn: LuaCFunction, n: int32) {.cdecl.}
  LuaToLStringFn = proc(L: pointer, idx: int32, len: ptr uint): cstring {.cdecl.}
  LuaGetTopFn = proc(L: pointer): int32 {.cdecl.}
  LuaSetTopFn = proc(L: pointer, idx: int32) {.cdecl.}

  ZlibCompress2Fn = proc(dest: ptr byte, destLen: ptr uint32, source: ptr byte, sourceLen: uint32, level: int32): int32 {.cdecl.}
  ZlibUncompressFn = proc(dest: ptr byte, destLen: ptr uint32, source: ptr byte, sourceLen: uint32): int32 {.cdecl.}

  PobLuaHost* = object
    loaded*: bool
    booted*: bool
    traderLoaded*: bool
    pobDir*: string
    programPath*: string
    runtimePath*: string
    luaModulesPath*: string
    luaDllPath*: string
    repoRoot*: string
    lastError*: string
    lastUsedMs*: uint64
    reqId*: int
    dllHandle*: HINSTANCE
    depHandles*: seq[HINSTANCE]
    L*: pointer
    fnNewState: LuaNewStateFn
    fnClose: LuaCloseFn
    fnOpenLibs: LuaOpenLibsFn
    fnLoadBuffer: LuaLoadBufferFn
    fnLoadString: LuaLoadStringFn
    fnPCall: LuaPCallFn
    fnGetField: LuaGetFieldFn
    fnSetField: LuaSetFieldFn
    fnPushLString: LuaPushLStringFn
    fnPushString: LuaPushStringFn
    fnPushNil: LuaPushNilFn
    fnPushCClosure: LuaPushCClosureFn
    fnToLString: LuaToLStringFn
    fnGetTop: LuaGetTopFn
    fnSetTop: LuaSetTopFn
    fnCompress2: ZlibCompress2Fn
    fnUncompress: ZlibUncompressFn

var
  gPobLuaHost*: PobLuaHost

proc findLua51Dll*(pobDir: string): string =
  if pobDir.len == 0: return ""
  let cands = [
    pobDir / "lua51.dll",
    pobDir / "runtime" / "lua51.dll",
    pobDir / "x64" / "lua51.dll",
  ]
  for c in cands:
    if fileExists(c): return c
  ""

proc toPosixPath(p: string): string =
  p.replace('\\', '/')

proc luaQuoteStr(s: string): string =
  s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\r", "\\r").replace("\n", "\\n")

proc readTopString(h: PobLuaHost, idx = -1'i32): string =
  var n: uint = 0
  let p = h.fnToLString(h.L, idx, addr n)
  if p != nil and n > 0:
    result = newString(int(n))
    copyMem(addr result[0], p, int(n))

proc readLuaBuf(fnToL: LuaToLStringFn, L: pointer, idx: int32): tuple[ok: bool, data: string] =
  var n: uint = 0
  let p = fnToL(L, idx, addr n)
  if p == nil: return (false, "")
  var s = newString(int(n))
  if n > 0: copyMem(addr s[0], p, int(n))
  (true, s)

proc cbConPrintf(L: pointer): int32 {.cdecl.} =
  discard L
  0'i32

proc cbConPrintTable(L: pointer): int32 {.cdecl.} =
  discard L
  0'i32

proc cbDeflate(L: pointer): int32 {.cdecl.} =
  if gPobLuaHost.fnGetTop == nil or gPobLuaHost.fnCompress2 == nil:
    return 0'i32
  if gPobLuaHost.fnGetTop(L) < 1:
    gPobLuaHost.fnPushNil(L)
    gPobLuaHost.fnPushString(L, "Deflate expects 1 argument")
    return 2'i32
  let got = readLuaBuf(gPobLuaHost.fnToLString, L, 1)
  if not got.ok:
    gPobLuaHost.fnPushNil(L)
    gPobLuaHost.fnPushString(L, "Deflate argument must be a string")
    return 2'i32
  var capLen = uint32(max(64, got.data.len + (got.data.len div 10) + 64))
  var outBuf = newString(int(capLen))
  let srcPtr = if got.data.len > 0: cast[ptr byte](unsafeAddr got.data[0]) else: nil
  let rc = gPobLuaHost.fnCompress2(cast[ptr byte](addr outBuf[0]), addr capLen, srcPtr, uint32(got.data.len), 6)
  if rc != 0:
    gPobLuaHost.fnPushNil(L)
    gPobLuaHost.fnPushString(L, "zlib compress2 failed")
    return 2'i32
  gPobLuaHost.fnPushLString(L, outBuf.cstring, uint(capLen))
  1'i32

proc cbInflate(L: pointer): int32 {.cdecl.} =
  if gPobLuaHost.fnGetTop == nil or gPobLuaHost.fnUncompress == nil:
    return 0'i32
  if gPobLuaHost.fnGetTop(L) < 1:
    gPobLuaHost.fnPushNil(L)
    gPobLuaHost.fnPushString(L, "Inflate expects 1 argument")
    return 2'i32
  let got = readLuaBuf(gPobLuaHost.fnToLString, L, 1)
  if not got.ok:
    gPobLuaHost.fnPushNil(L)
    gPobLuaHost.fnPushString(L, "Inflate argument must be a string")
    return 2'i32
  var capLen = uint32(max(4096, got.data.len * 8))
  for _ in 0 ..< 8:
    var outBuf = newString(int(capLen))
    var dstLen = capLen
    let srcPtr = if got.data.len > 0: cast[ptr byte](unsafeAddr got.data[0]) else: nil
    let rc = gPobLuaHost.fnUncompress(cast[ptr byte](addr outBuf[0]), addr dstLen, srcPtr, uint32(got.data.len))
    if rc == 0:
      gPobLuaHost.fnPushLString(L, outBuf.cstring, uint(dstLen))
      return 1'i32
    if rc == -5: # Z_BUF_ERROR
      capLen = capLen * 4
      continue
    break
  gPobLuaHost.fnPushNil(L)
  gPobLuaHost.fnPushString(L, "zlib uncompress failed")
  2'i32

proc bindCallbacks(h: var PobLuaHost) =
  h.fnPushCClosure(h.L, cbConPrintf, 0)
  h.fnSetField(h.L, LUA_GLOBALSINDEX, "ConPrintf")
  h.fnPushCClosure(h.L, cbConPrintTable, 0)
  h.fnSetField(h.L, LUA_GLOBALSINDEX, "ConPrintTable")
  if h.fnCompress2 != nil:
    h.fnPushCClosure(h.L, cbDeflate, 0)
    h.fnSetField(h.L, LUA_GLOBALSINDEX, "Deflate")
  if h.fnUncompress != nil:
    h.fnPushCClosure(h.L, cbInflate, 0)
    h.fnSetField(h.L, LUA_GLOBALSINDEX, "Inflate")

proc execFileInLua(h: var PobLuaHost, filePath: string): bool =
  let data = try: readFile(filePath) except CatchableError:
    h.lastError = "Falha ao ler " & filePath
    return false
  let chunkName = "@" & toPosixPath(filePath)
  let cptr = if data.len > 0: data.cstring else: "".cstring
  if h.fnLoadBuffer(h.L, cptr, uint(data.len), chunkName.cstring) != 0:
    h.lastError = "Lua load error (" & extractFilename(filePath) & "): " & h.readTopString()
    h.fnSetTop(h.L, 0)
    return false
  if h.fnPCall(h.L, 0, LUA_MULTRET, 0) != 0:
    h.lastError = "Lua runtime error (" & extractFilename(filePath) & "): " & h.readTopString()
    h.fnSetTop(h.L, 0)
    return false
  h.fnSetTop(h.L, 0)
  true

proc shutdownPobLuaHost*(h: var PobLuaHost) =
  if h.L != nil and h.fnClose != nil:
    h.fnClose(h.L)
    h.L = nil
  if h.dllHandle != nil:
    discard FreeLibrary(h.dllHandle)
    h.dllHandle = nil
  for dh in h.depHandles:
    if dh != nil: discard FreeLibrary(dh)
  h.depHandles.setLen(0)
  h.loaded = false
  h.booted = false
  h.traderLoaded = false
  h.lastUsedMs = 0'u64
  h.fnCompress2 = nil
  h.fnUncompress = nil

proc checkPobIdleShutdown*(h: var PobLuaHost, nowMs: uint64): bool =
  if h.booted and h.lastUsedMs > 0'u64 and nowMs >= h.lastUsedMs and (nowMs - h.lastUsedMs) >= PobIdleShutdownMs:
    shutdownPobLuaHost(h)
    return true
  false

proc unwrapLuaRpcResponse*(rawJson: string): tuple[ok: bool, data: JsonNode, errMsg, errCode, normalizedJson: string] =
  try:
    let j = parseJson(rawJson)
    if j.kind == JObject:
      let ok = j{"ok"}.getBool(false)
      if ok:
        let resNode = if j.hasKey("result"): j["result"]
                      elif j.hasKey("data"): j["data"]
                      else: newJObject()
        let outJ = %*{"ok": true, "data": resNode}
        return (true, resNode, "", "", $outJ)
      else:
        var msg = "Unknown error in PoB2 engine."
        var code = "SIDECAR_ERROR"
        if j.hasKey("error"):
          let eNode = j["error"]
          if eNode.kind == JObject:
            msg = eNode{"message"}.getStr(msg)
            code = eNode{"code"}.getStr(code)
          elif eNode.kind == JString:
            msg = eNode.getStr(msg)
        let outJ = %*{"ok": false, "error": msg, "code": code}
        return (false, newJNull(), msg, code, $outJ)
  except CatchableError as e:
    let outJ = %*{"ok": false, "error": e.msg, "code": "INVALID_JSON"}
    return (false, newJNull(), e.msg, "INVALID_JSON", $outJ)
  let outJ = %*{"ok": false, "error": "Invalid PoB2 RPC response", "code": "INVALID_RESPONSE"}
  (false, newJNull(), "Invalid PoB2 RPC response", "INVALID_RESPONSE", $outJ)

proc resolveLayout(pobDir: string): tuple[prog, runtime, luaMods, luaDll: string] =
  let dll = findLua51Dll(pobDir)
  if dll.len == 0: return ("", "", "", "")
  let rt = parentDir(dll)
  let prog = if fileExists(pobDir / "Launch.lua"): pobDir
             elif dirExists(pobDir / "src") and fileExists(pobDir / "src" / "Launch.lua"): pobDir / "src"
             else: pobDir
  let mods = if dirExists(rt / "lua"): rt / "lua"
             elif dirExists(prog / "lua"): prog / "lua"
             else: prog
  (prog, rt, mods, dll)

proc bootPobLuaHost*(h: var PobLuaHost, pobDir, repoRoot: string): bool =
  if h.booted and h.pobDir == pobDir and h.L != nil:
    return true
  shutdownPobLuaHost(h)
  h.pobDir = pobDir
  h.repoRoot = repoRoot
  let lay = resolveLayout(pobDir)
  if lay.luaDll.len == 0:
    h.lastError = "POB2_MISSING: lua51.dll não encontrado"
    return false
  h.programPath = lay.prog
  h.runtimePath = lay.runtime
  h.luaModulesPath = lay.luaMods
  h.luaDllPath = lay.luaDll

  discard SetDllDirectoryW(newWideCString(h.runtimePath))
  for dep in ["zlib1.dll", "libcurl.dll", "lcurl.dll"]:
    let dp = h.runtimePath / dep
    if fileExists(dp):
      let dh = LoadLibraryW(newWideCString(dp))
      if dh != nil:
        h.depHandles.add(dh)
        if dep == "zlib1.dll":
          h.fnCompress2 = cast[ZlibCompress2Fn](GetProcAddress(dh, "compress2"))
          h.fnUncompress = cast[ZlibUncompressFn](GetProcAddress(dh, "uncompress"))

  let modH = LoadLibraryW(newWideCString(h.luaDllPath))
  if modH == nil:
    h.lastError = "LoadLibraryW falhou: " & $GetLastError()
    return false
  h.dllHandle = modH
  h.fnNewState = cast[LuaNewStateFn](GetProcAddress(modH, "luaL_newstate"))
  h.fnClose = cast[LuaCloseFn](GetProcAddress(modH, "lua_close"))
  h.fnOpenLibs = cast[LuaOpenLibsFn](GetProcAddress(modH, "luaL_openlibs"))
  h.fnLoadBuffer = cast[LuaLoadBufferFn](GetProcAddress(modH, "luaL_loadbuffer"))
  h.fnLoadString = cast[LuaLoadStringFn](GetProcAddress(modH, "luaL_loadstring"))
  h.fnPCall = cast[LuaPCallFn](GetProcAddress(modH, "lua_pcall"))
  h.fnGetField = cast[LuaGetFieldFn](GetProcAddress(modH, "lua_getfield"))
  h.fnSetField = cast[LuaSetFieldFn](GetProcAddress(modH, "lua_setfield"))
  h.fnPushLString = cast[LuaPushLStringFn](GetProcAddress(modH, "lua_pushlstring"))
  h.fnPushString = cast[LuaPushStringFn](GetProcAddress(modH, "lua_pushstring"))
  h.fnPushNil = cast[LuaPushNilFn](GetProcAddress(modH, "lua_pushnil"))
  h.fnPushCClosure = cast[LuaPushCClosureFn](GetProcAddress(modH, "lua_pushcclosure"))
  h.fnToLString = cast[LuaToLStringFn](GetProcAddress(modH, "lua_tolstring"))
  h.fnGetTop = cast[LuaGetTopFn](GetProcAddress(modH, "lua_gettop"))
  h.fnSetTop = cast[LuaSetTopFn](GetProcAddress(modH, "lua_settop"))

  if h.fnNewState == nil or h.fnOpenLibs == nil or h.fnLoadBuffer == nil or
     h.fnLoadString == nil or h.fnPCall == nil or h.fnGetField == nil or
     h.fnSetField == nil or h.fnPushLString == nil or h.fnPushString == nil or
     h.fnPushNil == nil or h.fnPushCClosure == nil or h.fnToLString == nil or
     h.fnGetTop == nil or h.fnSetTop == nil or h.fnClose == nil:
    h.lastError = "Símbolos Lua 5.1 ausentes em lua51.dll"
    shutdownPobLuaHost(h)
    return false

  h.L = h.fnNewState()
  if h.L == nil:
    h.lastError = "luaL_newstate retornou nil"
    shutdownPobLuaHost(h)
    return false
  h.fnOpenLibs(h.L)
  h.loaded = true

  let luaDir = repoRoot / "main" / "src" / "pob" / "lua"
  let wrapperPath = luaDir / "pob_headless_wrapper.lua"
  let bridgePath = luaDir / "bridge.lua"
  let initPath = luaDir / "worker_init.lua"
  let defPath = luaDir / "pob_simplegraphic.def.lua"
  if not fileExists(initPath) or not fileExists(bridgePath) or not fileExists(wrapperPath):
    h.lastError = "Scripts PoB2 Lua não encontrados"
    shutdownPobLuaHost(h)
    return false

  let src = toPosixPath(h.programPath)
  let rt = toPosixPath(h.runtimePath)
  let mods = toPosixPath(h.luaModulesPath)
  let prelude =
    "POE2VALUE_POB_PROGRAM = \"" & luaQuoteStr(src) & "\"\n" &
    "POE2VALUE_HEADLESS_WRAPPER = \"" & luaQuoteStr(toPosixPath(wrapperPath)) & "\"\n" &
    "POE2VALUE_BRIDGE = \"" & luaQuoteStr(toPosixPath(bridgePath)) & "\"\n" &
    "POE2VALUE_SIMPLEGRAPHIC_DEF = \"" & luaQuoteStr(toPosixPath(defPath)) & "\"\n" &
    "package.path = table.concat({ \"" & luaQuoteStr(src) & "/?.lua\", \"" & luaQuoteStr(src) & "/?/init.lua\", \"" & luaQuoteStr(mods) & "/?.lua\", \"" & luaQuoteStr(mods) & "/?/init.lua\", package.path }, \";\")\n" &
    "package.cpath = table.concat({ \"" & luaQuoteStr(rt) & "/?.dll\", package.cpath }, \";\")\n" &
    "arg = { [0] = \"" & luaQuoteStr(toPosixPath(initPath)) & "\" }\n" &
    "io.stdout:setvbuf(\"no\")\n" &
    "io.stdout = io.stderr\n"

  if h.fnLoadString(h.L, prelude.cstring) != 0 or h.fnPCall(h.L, 0, 0, 0) != 0:
    h.lastError = "Prelude Lua falhou: " & h.readTopString()
    h.fnSetTop(h.L, 0)
    shutdownPobLuaHost(h)
    return false

  let prevCwd = getCurrentDir()
  try:
    setCurrentDir(h.programPath)
    if not h.execFileInLua(initPath):
      shutdownPobLuaHost(h)
      return false
  finally:
    try: setCurrentDir(prevCwd) except CatchableError: discard

  h.bindCallbacks()
  h.booted = true
  h.lastUsedMs = GetTickCount64()
  h.lastError = ""
  true

proc ensureTraderLoaded*(h: var PobLuaHost): bool =
  if not h.booted or h.L == nil: return false
  if h.traderLoaded: return true
  let traderPath = h.repoRoot / "main" / "src" / "pob" / "lua" / "trader_bridge.lua"
  if not fileExists(traderPath):
    h.lastError = "trader_bridge.lua não encontrado"
    return false
  let prevCwd = getCurrentDir()
  try:
    setCurrentDir(h.programPath)
    if not h.execFileInLua(traderPath): return false
  finally:
    try: setCurrentDir(prevCwd) except CatchableError: discard
  h.traderLoaded = true
  true

proc dispatchLuaRpc*(h: var PobLuaHost, methodName, paramsJson: string): tuple[ok: bool, rawJson, error: string] =
  if not h.booted or h.L == nil:
    return (false, "", if h.lastError.len > 0: h.lastError else: "POB2_MISSING")
  h.lastUsedMs = GetTickCount64()
  if methodName.startsWith("trader_"):
    if not h.ensureTraderLoaded():
      return (false, "", h.lastError)
  inc h.reqId
  var pNode: JsonNode
  try: pNode = parseJson(paramsJson)
  except CatchableError: pNode = newJObject()
  let reqStr = $(%*{"id": h.reqId, "method": methodName, "params": pNode})
  let prevCwd = getCurrentDir()
  try:
    setCurrentDir(h.programPath)
    h.fnSetTop(h.L, 0)
    h.fnGetField(h.L, LUA_GLOBALSINDEX, "poe2value_dispatch")
    h.fnPushLString(h.L, reqStr.cstring, uint(reqStr.len))
    if h.fnPCall(h.L, 1, 1, 0) != 0:
      let errMsg = h.readTopString()
      h.fnSetTop(h.L, 0)
      h.lastError = errMsg
      return (false, "", errMsg)
    let outStr = h.readTopString()
    h.fnSetTop(h.L, 0)
    h.lastUsedMs = GetTickCount64()
    return (true, outStr, "")
  finally:
    try: setCurrentDir(prevCwd) except CatchableError: discard

proc dispatchTraderRpc*(h: var PobLuaHost, methodName, paramsJson: string): tuple[ok: bool, rawJson, error: string] =
  ## Dispatches directly into trader_bridge.lua's global `gde_trader_dispatch`.
  if not h.booted or h.L == nil:
    return (false, "", if h.lastError.len > 0: h.lastError else: "POB2_MISSING")
  h.lastUsedMs = GetTickCount64()
  if not h.ensureTraderLoaded():
    return (false, "", h.lastError)
  inc h.reqId
  var pNode: JsonNode
  try: pNode = parseJson(paramsJson)
  except CatchableError: pNode = newJObject()
  let reqStr = $(%*{"id": h.reqId, "method": methodName, "params": pNode})
  let prevCwd = getCurrentDir()
  try:
    setCurrentDir(h.programPath)
    h.fnSetTop(h.L, 0)
    h.fnGetField(h.L, LUA_GLOBALSINDEX, "gde_trader_dispatch")
    h.fnPushLString(h.L, reqStr.cstring, uint(reqStr.len))
    if h.fnPCall(h.L, 1, 1, 0) != 0:
      let errMsg = h.readTopString()
      h.fnSetTop(h.L, 0)
      h.lastError = errMsg
      return (false, "", errMsg)
    let outStr = h.readTopString()
    h.fnSetTop(h.L, 0)
    h.lastUsedMs = GetTickCount64()
    return (true, outStr, "")
  finally:
    try: setCurrentDir(prevCwd) except CatchableError: discard

proc loadCustomLuaScript*(h: var PobLuaHost, scriptPath: string): bool =
  ## Loads an auxiliary Lua script inside the booted PoB2 VM (programPath cwd).
  if not h.booted or h.L == nil:
    h.lastError = "POB2_MISSING"
    return false
  if not fileExists(scriptPath):
    h.lastError = "Script Lua nao encontrado: " & scriptPath
    return false
  let prevCwd = getCurrentDir()
  try:
    setCurrentDir(h.programPath)
    if not h.execFileInLua(scriptPath): return false
  finally:
    try: setCurrentDir(prevCwd) except CatchableError: discard
  h.lastUsedMs = GetTickCount64()
  true

proc dispatchCustomLuaRpc*(h: var PobLuaHost, globalFn, methodName, paramsJson: string): tuple[ok: bool, rawJson, error: string] =
  ## Dispatches JSON RPC directly to a custom global Lua function (e.g. `sf_dispatch`).
  if not h.booted or h.L == nil:
    return (false, "", if h.lastError.len > 0: h.lastError else: "POB2_MISSING")
  h.lastUsedMs = GetTickCount64()
  inc h.reqId
  var pNode: JsonNode
  try: pNode = parseJson(paramsJson)
  except CatchableError: pNode = newJObject()
  let reqStr = $(%*{"id": h.reqId, "method": methodName, "params": pNode})
  let prevCwd = getCurrentDir()
  try:
    setCurrentDir(h.programPath)
    h.fnSetTop(h.L, 0)
    h.fnGetField(h.L, LUA_GLOBALSINDEX, globalFn.cstring)
    h.fnPushLString(h.L, reqStr.cstring, uint(reqStr.len))
    if h.fnPCall(h.L, 1, 1, 0) != 0:
      let errMsg = h.readTopString()
      h.fnSetTop(h.L, 0)
      h.lastError = errMsg
      return (false, "", errMsg)
    let outStr = h.readTopString()
    h.fnSetTop(h.L, 0)
    h.lastUsedMs = GetTickCount64()
    return (true, outStr, "")
  finally:
    try: setCurrentDir(prevCwd) except CatchableError: discard
