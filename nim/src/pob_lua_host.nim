## Persistent PoB2 LuaJIT host loading the user's own lua51.dll via dynamic Win32 bindings.
## Keeps lua_State alive across JSON-RPC calls (load_build, list_presets, set_preset, evaluate_item,
## trader_get_meta, trader_detect_slot, trader_list_slot_mods, trader_generate_query, trader_evaluate_results, trader_parse_url).

import std/[os, strutils, json]
import win32

const
  LUA_GLOBALSINDEX = -10002'i32

type
  LuaNewStateFn = proc(): pointer {.cdecl.}
  LuaCloseFn = proc(L: pointer) {.cdecl.}
  LuaOpenLibsFn = proc(L: pointer) {.cdecl.}
  LuaLoadStringFn = proc(L: pointer, s: cstring): int32 {.cdecl.}
  LuaPCallFn = proc(L: pointer, nargs, nresults, errfunc: int32): int32 {.cdecl.}
  LuaGetFieldFn = proc(L: pointer, idx: int32, k: cstring) {.cdecl.}
  LuaPushLStringFn = proc(L: pointer, s: cstring, len: uint) {.cdecl.}
  LuaToLStringFn = proc(L: pointer, idx: int32, len: ptr uint): cstring {.cdecl.}
  LuaSetTopFn = proc(L: pointer, idx: int32) {.cdecl.}

  PobLuaHost* = object
    loaded*: bool
    booted*: bool
    pobDir*: string
    luaDllPath*: string
    lastError*: string
    reqId*: int
    dllHandle*: HINSTANCE
    L*: pointer
    fnNewState: LuaNewStateFn
    fnClose: LuaCloseFn
    fnOpenLibs: LuaOpenLibsFn
    fnLoadString: LuaLoadStringFn
    fnPCall: LuaPCallFn
    fnGetField: LuaGetFieldFn
    fnPushLString: LuaPushLStringFn
    fnToLString: LuaToLStringFn
    fnSetTop: LuaSetTopFn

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

proc readTopString(h: PobLuaHost): string =
  var n: uint = 0
  let p = h.fnToLString(h.L, -1, addr n)
  if p != nil and n > 0:
    result = newString(int(n))
    copyMem(addr result[0], p, int(n))

proc shutdownPobLuaHost*(h: var PobLuaHost) =
  if h.L != nil and h.fnClose != nil:
    h.fnClose(h.L)
    h.L = nil
  if h.dllHandle != nil:
    discard FreeLibrary(h.dllHandle)
    h.dllHandle = nil
  h.loaded = false
  h.booted = false

proc bootPobLuaHost*(h: var PobLuaHost, pobDir, repoRoot: string): bool =
  if h.booted and h.pobDir == pobDir and h.L != nil:
    return true
  shutdownPobLuaHost(h)
  h.pobDir = pobDir
  let dllPath = findLua51Dll(pobDir)
  if dllPath.len == 0:
    h.lastError = "POB2_MISSING: lua51.dll não encontrado"
    return false
  h.luaDllPath = dllPath
  let runtimeDir = parentDir(dllPath)
  discard SetDllDirectoryW(newWideCString(runtimeDir))
  let modH = LoadLibraryW(newWideCString(dllPath))
  if modH == nil:
    h.lastError = "LoadLibraryW falhou: " & $GetLastError()
    return false
  h.dllHandle = modH
  h.fnNewState = cast[LuaNewStateFn](GetProcAddress(modH, "luaL_newstate"))
  h.fnClose = cast[LuaCloseFn](GetProcAddress(modH, "lua_close"))
  h.fnOpenLibs = cast[LuaOpenLibsFn](GetProcAddress(modH, "luaL_openlibs"))
  h.fnLoadString = cast[LuaLoadStringFn](GetProcAddress(modH, "luaL_loadstring"))
  h.fnPCall = cast[LuaPCallFn](GetProcAddress(modH, "lua_pcall"))
  h.fnGetField = cast[LuaGetFieldFn](GetProcAddress(modH, "lua_getfield"))
  h.fnPushLString = cast[LuaPushLStringFn](GetProcAddress(modH, "lua_pushlstring"))
  h.fnToLString = cast[LuaToLStringFn](GetProcAddress(modH, "lua_tolstring"))
  h.fnSetTop = cast[LuaSetTopFn](GetProcAddress(modH, "lua_settop"))

  if h.fnNewState == nil or h.fnOpenLibs == nil or h.fnLoadString == nil or
     h.fnPCall == nil or h.fnGetField == nil or h.fnPushLString == nil or
     h.fnToLString == nil or h.fnSetTop == nil or h.fnClose == nil:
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

  let bootCode =
    "POE2VALUE_POB_PROGRAM=\"" & luaQuoteStr(toPosixPath(pobDir)) & "\"\n" &
    "POE2VALUE_HEADLESS_WRAPPER=\"" & luaQuoteStr(toPosixPath(wrapperPath)) & "\"\n" &
    "POE2VALUE_BRIDGE=\"" & luaQuoteStr(toPosixPath(bridgePath)) & "\"\n" &
    "POE2VALUE_SIMPLEGRAPHIC_DEF=\"" & luaQuoteStr(toPosixPath(defPath)) & "\"\n" &
    "dofile(\"" & luaQuoteStr(toPosixPath(initPath)) & "\")\n"

  if h.fnLoadString(h.L, bootCode.cstring) != 0 or h.fnPCall(h.L, 0, 0, 0) != 0:
    h.lastError = "Boot Lua falhou: " & h.readTopString()
    h.fnSetTop(h.L, 0)
    shutdownPobLuaHost(h)
    return false

  h.booted = true
  h.lastError = ""
  true

proc dispatchLuaRpc*(h: var PobLuaHost, methodName, paramsJson: string): tuple[ok: bool, rawJson, error: string] =
  if not h.booted or h.L == nil:
    return (false, "", if h.lastError.len > 0: h.lastError else: "POB2_MISSING")
  inc h.reqId
  var pNode: JsonNode
  try: pNode = parseJson(paramsJson)
  except CatchableError: pNode = newJObject()
  let reqStr = $(%*{"id": h.reqId, "method": methodName, "params": pNode})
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
  (true, outStr, "")
