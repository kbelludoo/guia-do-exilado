## Trade Site Live Search URL parser and WinHTTP WebSocket client.
## Supports both www.pathofexile.com and br.pathofexile.com search links (up to 10 active).

import std/[strutils, json]
import win32

type
  LiveLinkInfo* = object
    valid*: bool
    host*: string
    league*: string
    searchId*: string
    queryJson*: string

  LiveSearchEntry* = object
    info*: LiveLinkInfo
    active*: bool
    status*: string
    wsSession*: HINTERNET
    wsConn*: HINTERNET
    wsHandle*: HINTERNET
    hitsReceived*: int
    lastItemIds*: seq[string]

proc parseTradeLiveLink*(rawUrl: string): LiveLinkInfo =
  let u = rawUrl.strip()
  if not u.startsWith("https://"): return
  let rest = u[8 .. ^1]
  let slash = rest.find('/')
  if slash < 0: return
  let host = rest[0 ..< slash].toLowerAscii()
  if host notin ["www.pathofexile.com", "br.pathofexile.com"]: return

  let path = rest[slash .. ^1]
  const prefix = "/trade2/search/poe2/"
  if not path.startsWith(prefix): return

  var sub = path[prefix.len .. ^1]
  let hashPos = sub.find('#')
  if hashPos >= 0: sub = sub[0 ..< hashPos]
  var queryPart = ""
  let qPos = sub.find('?')
  if qPos >= 0:
    queryPart = sub[qPos + 1 .. ^1]
    sub = sub[0 ..< qPos]

  let parts = sub.strip(chars = {'/'}).split('/')
  if parts.len == 0 or parts[0].len == 0: return
  result.host = host
  result.league = parts[0]
  if parts.len >= 2 and parts[1].toLowerAscii() != "live":
    result.searchId = parts[1]
  elif queryPart.startsWith("q="):
    result.queryJson = queryPart[2 .. ^1]

  result.valid = result.searchId.len >= 4 or result.queryJson.len > 0

proc connectLiveSocket*(entry: var LiveSearchEntry, tradeCookie = ""): bool =
  if not entry.info.valid or entry.info.searchId.len == 0:
    entry.status = "URL inválida ou sem searchId"
    return false

  let hSess = WinHttpOpen(newWideCString("GuiaDoExiladoNim/1.0"),
                          WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, nil, nil, 0)
  if hSess == nil:
    entry.status = "WinHttpOpen falhou"
    return false

  let hConn = WinHttpConnect(hSess, newWideCString(entry.info.host), 443'u16, 0)
  if hConn == nil:
    discard WinHttpCloseHandle(hSess)
    entry.status = "WinHttpConnect falhou"
    return false

  let wsPath = "/api/trade2/live/poe2/" & entry.info.league & "/" & entry.info.searchId
  let hReq = WinHttpOpenRequest(hConn, newWideCString("GET"), newWideCString(wsPath),
                                nil, nil, nil, WINHTTP_FLAG_SECURE)
  if hReq == nil:
    discard WinHttpCloseHandle(hConn)
    discard WinHttpCloseHandle(hSess)
    entry.status = "WinHttpOpenRequest falhou"
    return false

  discard WinHttpSetOption(hReq, WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET, nil, 0)
  var hdrs = "Origin: https://" & entry.info.host & "\r\n"
  if tradeCookie.len > 0:
    hdrs &= "Cookie: " & tradeCookie & "\r\n"
  discard WinHttpAddRequestHeaders(hReq, newWideCString(hdrs), DWORD(hdrs.len),
                                   WINHTTP_ADDREQ_FLAG_ADD or WINHTTP_ADDREQ_FLAG_REPLACE)

  if WinHttpSendRequest(hReq, nil, 0, nil, 0, 0, 0) == 0 or WinHttpReceiveResponse(hReq, nil) == 0:
    discard WinHttpCloseHandle(hReq)
    discard WinHttpCloseHandle(hConn)
    discard WinHttpCloseHandle(hSess)
    entry.status = "Handshake Live falhou (verifique cookie/login)"
    return false

  let hWs = WinHttpWebSocketCompleteUpgrade(hReq, 0)
  discard WinHttpCloseHandle(hReq)
  if hWs == nil:
    discard WinHttpCloseHandle(hConn)
    discard WinHttpCloseHandle(hSess)
    entry.status = "Upgrade WebSocket recusado"
    return false

  entry.wsSession = hSess
  entry.wsConn = hConn
  entry.wsHandle = hWs
  entry.active = true
  entry.status = "Conectado (" & entry.info.host & ")"
  true

proc closeLiveSocket*(entry: var LiveSearchEntry) =
  if entry.wsHandle != nil:
    discard WinHttpWebSocketClose(entry.wsHandle, WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS, nil, 0)
    discard WinHttpCloseHandle(entry.wsHandle)
    entry.wsHandle = nil
  if entry.wsConn != nil:
    discard WinHttpCloseHandle(entry.wsConn)
    entry.wsConn = nil
  if entry.wsSession != nil:
    discard WinHttpCloseHandle(entry.wsSession)
    entry.wsSession = nil
  entry.active = false

proc parseLiveMessage*(entry: var LiveSearchEntry, jsonText: string): seq[string] =
  try:
    let j = parseJson(jsonText)
    if j.hasKey("new") and j["new"].kind == JArray:
      for el in j["new"]:
        let id = el.getStr("")
        if id.len > 0:
          result.add(id)
          entry.lastItemIds.add(id)
          inc entry.hitsReceived
      if entry.lastItemIds.len > 30:
        entry.lastItemIds = entry.lastItemIds[^30 .. ^1]
  except CatchableError:
    discard
