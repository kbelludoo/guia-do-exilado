## Trade Site Live Search URL parser and WinHTTP WebSocket client.
## Supports pathofexile2.com links and old pathofexile.com/trade2 links (up to 10 active).

import std/[strutils, json, times]
import win32, inflate_pure, trade_site

const
  LiveRunMs* = 60'i64 * 60'i64 * 1000'i64
  LiveWarnMs* = 2'i64 * 60'i64 * 1000'i64
  LiveStableMs* = 2'i64 * 60'i64 * 1000'i64
  LiveMaxRetries* = 6
  LiveRetryDelaysMs* = [5000'i64, 15000'i64, 30000'i64, 60000'i64]

type
  LiveLinkInfo* = object
    valid*: bool
    host*: string
    league*: string
    searchId*: string
    queryJson*: string

  LiveHitItem* = object
    id*: string
    searchUid*: int
    searchName*: string
    name*: string
    typeLine*: string
    rarity*: string
    icon*: string
    ilvl*: int
    price*: string
    priceAmount*: float
    priceCurrency*: string
    online*: bool
    foundAtMs*: int64
    account*: string
    whisper*: string
    hideoutToken*: string ## kept only in Nim memory, never sent to renderer
    tokenExpMs*: int64

  LiveSearchEntry* = object
    uid*: int
    slotIdx*: int
    info*: LiveLinkInfo
    active*: bool
    status*: string
    wsSession*: HINTERNET
    wsConn*: HINTERNET
    wsHandle*: HINTERNET
    hitsReceived*: int
    expiresAtMs*: int64
    openedAtMs*: int64
    nextRetryAtMs*: int64
    retries*: int
    warnSent*: bool
    pausedReason*: string
    lastItemIds*: seq[string]
    recentHits*: seq[LiveHitItem]
    gen*: int ## bumped on stop/close/renew; stale worker results are dropped
    reconnecting*: bool ## reconnect job queued/running in the worker thread

  LiveChanKind = enum lckWsMsg, lckWsClosed, lckFetched, lckReconnect

  LiveChanMsg = object
    uid: int
    kind: LiveChanKind
    rawMsg: string
    gen: int
    hits: seq[LiveHitItem] ## lckFetched
    ok: bool ## lckReconnect
    status: string
    wsSession, wsConn, wsHandle: HINTERNET
    openedAtMs, expiresAtMs: int64

  LiveJobKind = enum ljFetch, ljReconnect

  LiveJob = object
    kind: LiveJobKind
    uid: int
    gen: int
    info: LiveLinkInfo
    ids: seq[string] ## ljFetch
    cookie: string

var
  gLiveChan: Channel[LiveChanMsg]
  gLiveChanReady = false
  gNextLiveUid = 1
  gLiveThreads: array[10, Thread[tuple[uid: int, gen: int, hWs: HINTERNET]]]
  gLiveJobChan: Channel[LiveJob]
  gLiveJobChanReady = false
  gLiveWorkerThread: Thread[void]
  gLiveWorkerStarted = false
  ## Test-only Nim hooks (never accepted from HTTP JSON); nil = real WinHTTP.
  gLiveFetchHook*: proc(host, league, searchId: string, ids: seq[string],
                        tradeCookie: string): seq[LiveHitItem] = nil
  gLiveConnectHook*: proc(entry: var LiveSearchEntry, tradeCookie: string): bool = nil

proc initLiveChannel*() =
  if not gLiveChanReady:
    gLiveChan.open()
    gLiveChanReady = true

proc pushLiveWsMessageForTest*(uid: int, rawMsg: string, gen = 0) =
  ## Test-only: injects a WebSocket message as if wsReaderLoop received it.
  initLiveChannel()
  gLiveChan.send(LiveChanMsg(uid: uid, kind: lckWsMsg, rawMsg: rawMsg, gen: gen))

proc parseTradeLiveLink*(rawUrl: string): LiveLinkInfo =
  let u = rawUrl.strip()
  if not u.startsWith("https://"): return
  let rest = u[8 .. ^1]
  let slash = rest.find('/')
  if slash < 0: return
  let host = rest[0 ..< slash].toLowerAscii()
  ## Old trade2 links (www/br) still work; both domains use the new pathofexile2.com API/socket.
  let oldHost = host in ["www.pathofexile.com", "br.pathofexile.com", "pathofexile.com"]
  let newHost = host == TradeSiteHost
  if not (oldHost or newHost): return

  var path = rest[slash .. ^1]
  if newHost and path.len >= 4 and path[0] == '/' and path[1] in {'a'..'z'} and path[2] in {'a'..'z'} and path[3] == '/':
    path = path[3 .. ^1] # /br/trade/search/...
  var prefix = ""
  if oldHost and path.startsWith("/trade2/search/poe2/"):
    prefix = "/trade2/search/poe2/"
  elif path.startsWith("/trade/search/poe2/"):
    prefix = "/trade/search/poe2/"
  else:
    return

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
  result.host = TradeSiteHost
  result.league = parts[0].replace("%20", " ")
  if parts.len >= 2 and parts[1].toLowerAscii() != "live":
    if parts[1].startsWith("H4sI"):
      try:
        let unpacked = inflateGzip(base64UrlDecode(parts[1]), 50_000)
        let j = parseJson(unpacked)
        if j.kind == JObject:
          let body = if j.hasKey("query") and j["query"].kind == JObject: j
                     else: %*{"query": j, "sort": {"price": "asc"}}
          result.queryJson = $body
      except CatchableError:
        return
    else:
      result.searchId = parts[1]
  elif queryPart.startsWith("q="):
    result.queryJson = queryPart[2 .. ^1]

  result.valid = result.searchId.len >= 4 or result.queryJson.len > 0

proc encLeague(s: string): string =
  const Hex = "0123456789ABCDEF"
  for ch in s:
    if ch in {'A'..'Z', 'a'..'z', '0'..'9', '-', '_', '.', '~'}:
      result.add(ch)
    elif ch == ' ':
      result.add("%20")
    else:
      let b = uint8(ord(ch))
      result.add('%'); result.add(Hex[int(b shr 4)]); result.add(Hex[int(b and 0xF)])

proc connectLiveSocket*(entry: var LiveSearchEntry, tradeCookie = ""): bool =
  if gLiveConnectHook != nil:
    return gLiveConnectHook(entry, tradeCookie)
  if not entry.info.valid or entry.info.searchId.len == 0:
    entry.status = "URL inválida ou sem searchId"
    return false

  let hSess = WinHttpOpen(newWideCString(getEdgeWebViewUserAgent()),
                          WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, nil, nil, 0)
  if hSess == nil:
    entry.status = "WinHttpOpen falhou"
    return false

  let hConn = WinHttpConnect(hSess, newWideCString(entry.info.host), 443'u16, 0)
  if hConn == nil:
    discard WinHttpCloseHandle(hSess)
    entry.status = "WinHttpConnect falhou"
    return false

  let wsPath = TradeApiPrefix & "/live/poe2/" & encLeague(entry.info.league) & "/" & entry.info.searchId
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

  var httpSt: DWORD = 0
  var httpStSz: DWORD = DWORD(sizeof(httpSt))
  discard WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE or WINHTTP_QUERY_FLAG_NUMBER,
                              nil, addr httpSt, addr httpStSz, nil)
  let hWs = WinHttpWebSocketCompleteUpgrade(hReq, 0)
  discard WinHttpCloseHandle(hReq)
  if hWs == nil:
    discard WinHttpCloseHandle(hConn)
    discard WinHttpCloseHandle(hSess)
    entry.status = "Upgrade WebSocket recusado (HTTP " & $httpSt & ")"
    return false

  entry.wsSession = hSess
  entry.wsConn = hConn
  entry.wsHandle = hWs
  if entry.uid == 0:
    entry.uid = gNextLiveUid
    inc gNextLiveUid
  let nowMs = int64(epochTime() * 1000.0)
  entry.active = true
  entry.openedAtMs = nowMs
  entry.expiresAtMs = nowMs + LiveRunMs
  entry.nextRetryAtMs = 0
  entry.warnSent = false
  entry.pausedReason = ""
  entry.status = "Conectado (" & entry.info.host & ")"
  true

proc wsReaderLoop(arg: tuple[uid: int, gen: int, hWs: HINTERNET]) {.thread.} =
  var buf = newString(4096)
  var acc = ""
  while true:
    var readBytes: DWORD = 0
    var bufType: int32 = 0
    let err = WinHttpWebSocketReceive(arg.hWs, addr buf[0], DWORD(buf.len), addr readBytes, addr bufType)
    if err != 0 or bufType == WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE:
      gLiveChan.send(LiveChanMsg(uid: arg.uid, kind: lckWsClosed, gen: arg.gen))
      break
    if readBytes > 0:
      acc.add(buf[0 ..< int(readBytes)])
    if bufType == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE:
      if acc.len > 0:
        gLiveChan.send(LiveChanMsg(uid: arg.uid, kind: lckWsMsg, rawMsg: acc, gen: arg.gen))
        acc.setLen(0)

proc startLiveReader*(entry: var LiveSearchEntry, slotIdx: int) =
  initLiveChannel()
  if not entry.active or entry.wsHandle == nil or slotIdx < 0 or slotIdx >= 10:
    return
  entry.slotIdx = slotIdx
  try:
    createThread(gLiveThreads[slotIdx], wsReaderLoop, (entry.uid, entry.gen, entry.wsHandle))
  except CatchableError:
    discard

proc fetchLiveItems*(host, league, searchId: string, ids: seq[string], tradeCookie = ""): seq[LiveHitItem] =
  if gLiveFetchHook != nil:
    return gLiveFetchHook(host, league, searchId, ids, tradeCookie)
  if ids.len == 0: return
  let batch = if ids.len > 10: ids[0 ..< 10] else: ids
  var hdrs = "Accept: application/json\r\n" & TradeEnHeaders
  if tradeCookie.len > 0: hdrs &= "Cookie: " & tradeCookie & "\r\n"
  let fetchHost = if host.len > 0: host else: TradeSiteHost
  let path = TradeApiPrefix & "/fetch/" & batch.join(",") & "?query=" & searchId & "&realm=poe2"
  let resp = httpRequest("GET", fetchHost, path, hdrs, "", 7000)
  if resp.statusCode != 200: return
  try:
    let fj = parseJson(resp.body)
    if fj.hasKey("result") and fj["result"].kind == JArray:
      for row in fj["result"].elems:
        let rid = if row.hasKey("id"): row["id"].getStr("") else: ""
        let it = row{"item"}
        let lst = row{"listing"}
        let pr = lst{"price"}
        let amt = if pr != nil and pr.hasKey("amount"): pr["amount"].getFloat(0.0) else: 0.0
        let cur = if pr != nil and pr.hasKey("currency"): pr["currency"].getStr("") else: ""
        let acc = if lst{"account"} != nil and lst{"account"}.hasKey("name"): lst["account"]["name"].getStr("") else: ""
        let wh = if lst != nil and lst.hasKey("whisper"): lst["whisper"].getStr("") else: ""
        let hTok = if lst != nil and lst.hasKey("hideout_token"): lst["hideout_token"].getStr("") else: ""
        let nm = if it != nil and it.hasKey("name"): it["name"].getStr("") else: ""
        let tl = if it != nil and it.hasKey("typeLine"): it["typeLine"].getStr("")
                 elif it != nil and it.hasKey("baseType"): it["baseType"].getStr("")
                 else: ""
        let dispName = if nm.len > 0: nm elif tl.len > 0: tl else: "Item"
        let iconUrl = if it != nil and it.hasKey("icon"): it["icon"].getStr("") else: ""
        let safeIcon = if iconUrl.startsWith("https://web.poecdn.com/"): iconUrl else: ""
        let isOnline = lst != nil and lst{"account"} != nil and lst{"account"}{"online"}.kind != JNull and lst{"account"}.hasKey("online")
        let nowMs = int64(epochTime() * 1000.0)
        result.add(LiveHitItem(
          id: rid,
          searchName: if searchId.len > 12: searchId[0 ..< 12] else: searchId,
          name: dispName,
          typeLine: tl,
          rarity: if it != nil and it.hasKey("rarity"): it["rarity"].getStr("Rare") else: "Rare",
          icon: safeIcon,
          ilvl: if it != nil and it.hasKey("ilvl"): it["ilvl"].getInt(0) else: 0,
          price: if cur.len > 0: formatFloat(amt, ffDecimal, 1) & " " & cur else: "s/ preço",
          priceAmount: amt,
          priceCurrency: cur,
          online: isOnline,
          foundAtMs: nowMs,
          account: acc,
          whisper: wh,
          hideoutToken: hTok,
        ))
  except CatchableError:
    discard

## Busca e reconexão rodam numa thread trabalhadora, nunca na thread da
## janela: a espera HTTP (busca com teto de 7 s) congelava mouse, tecla e
## desenho. Fila única e em ordem: não paraleliza pedido ao trade e o
## resultado volta pelo gLiveChan para o pollLiveChannel aplicar.
proc liveWorkerLoop() {.thread.} =
  {.cast(gcsafe).}:
    while true:
      let job = gLiveJobChan.recv()
      case job.kind
      of ljFetch:
        var hits: seq[LiveHitItem] = @[]
        try:
          hits = fetchLiveItems(job.info.host, job.info.league,
                                job.info.searchId, job.ids, job.cookie)
        except CatchableError:
          hits = @[]
        gLiveChan.send(LiveChanMsg(uid: job.uid, kind: lckFetched,
                                   gen: job.gen, hits: hits))
      of ljReconnect:
        var tmp = LiveSearchEntry(uid: job.uid, info: job.info)
        var ok = false
        try:
          ok = connectLiveSocket(tmp, job.cookie)
        except CatchableError:
          ok = false
        gLiveChan.send(LiveChanMsg(uid: job.uid, kind: lckReconnect,
          gen: job.gen, ok: ok, status: tmp.status,
          wsSession: tmp.wsSession, wsConn: tmp.wsConn, wsHandle: tmp.wsHandle,
          openedAtMs: tmp.openedAtMs, expiresAtMs: tmp.expiresAtMs))

proc ensureLiveWorker(): bool =
  initLiveChannel()
  if gLiveWorkerStarted: return true
  try:
    if not gLiveJobChanReady:
      gLiveJobChan.open()
      gLiveJobChanReady = true
    createThread(gLiveWorkerThread, liveWorkerLoop)
    gLiveWorkerStarted = true
    true
  except CatchableError:
    false

proc queueLiveFetch(entry: LiveSearchEntry, ids: seq[string],
                    tradeCookie: string): bool =
  if not ensureLiveWorker(): return false
  gLiveJobChan.send(LiveJob(kind: ljFetch, uid: entry.uid, gen: entry.gen,
                            info: entry.info, ids: ids, cookie: tradeCookie))
  true

proc queueLiveReconnect(entry: var LiveSearchEntry, tradeCookie: string): bool =
  if not ensureLiveWorker(): return false
  entry.reconnecting = true
  gLiveJobChan.send(LiveJob(kind: ljReconnect, uid: entry.uid, gen: entry.gen,
                            info: entry.info, cookie: tradeCookie))
  true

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

proc closeLiveSocket*(entry: var LiveSearchEntry)

proc pollLiveChannel*(entries: var seq[LiveSearchEntry], tradeCookie = ""): tuple[changed: bool, newHits: int] =
  ## Window thread: only drains the channel and applies results.
  ## Network waits happen in liveWorkerLoop; a fetch/reconnect result
  ## whose gen no longer matches (stopped/renewed meanwhile) is dropped.
  if not gLiveChanReady: return (false, 0)
  let nowMs = int64(epochTime() * 1000.0)
  while true:
    let got = gLiveChan.tryRecv()
    if not got.dataAvailable: break
    let msg = got.msg
    var applied = false
    for i in 0 ..< entries.len:
      if entries[i].uid == msg.uid:
        if msg.gen == entries[i].gen:
          applied = true
          case msg.kind
          of lckWsClosed:
            entries[i].active = false
            if entries[i].pausedReason.len == 0:
              if entries[i].openedAtMs > 0 and (nowMs - entries[i].openedAtMs) >= LiveStableMs:
                entries[i].retries = 0
              if entries[i].retries < LiveMaxRetries:
                let dIdx = min(entries[i].retries, LiveRetryDelaysMs.high)
                entries[i].nextRetryAtMs = nowMs + LiveRetryDelaysMs[dIdx]
                entries[i].status = "Reconectando..."
              else:
                entries[i].pausedReason = "failed"
                entries[i].status = "Pausada (erro de conexão)"
            else:
              entries[i].status = "Desconectado"
          of lckWsMsg:
            let newIds = parseLiveMessage(entries[i], msg.rawMsg)
            if newIds.len > 0:
              discard queueLiveFetch(entries[i], newIds, tradeCookie)
          of lckFetched:
            for hit in msg.hits:
              var h = hit
              h.searchUid = entries[i].uid
              h.searchName = if entries[i].info.searchId.len > 0: entries[i].info.searchId else: entries[i].info.league
              entries[i].recentHits.insert(h, 0)
              inc result.newHits
            if entries[i].recentHits.len > 12:
              entries[i].recentHits.setLen(12)
          of lckReconnect:
            if entries[i].reconnecting:
              entries[i].reconnecting = false
              if msg.ok:
                entries[i].wsSession = msg.wsSession
                entries[i].wsConn = msg.wsConn
                entries[i].wsHandle = msg.wsHandle
                entries[i].active = true
                entries[i].openedAtMs = msg.openedAtMs
                entries[i].expiresAtMs = msg.expiresAtMs
                entries[i].nextRetryAtMs = 0
                entries[i].warnSent = false
                entries[i].pausedReason = ""
                entries[i].status = msg.status
                startLiveReader(entries[i], i)
              elif entries[i].retries >= LiveMaxRetries:
                entries[i].pausedReason = "failed"
                entries[i].status = "Pausada (falha)"
              else:
                let dIdx = min(entries[i].retries, LiveRetryDelaysMs.high)
                entries[i].nextRetryAtMs = nowMs + LiveRetryDelaysMs[dIdx]
                entries[i].status = "Reconectando..."
            elif msg.ok:
              # Not waiting for this socket anymore: close it, do not leak.
              var stale = LiveSearchEntry(wsSession: msg.wsSession,
                wsConn: msg.wsConn, wsHandle: msg.wsHandle)
              closeLiveSocket(stale)
            else:
              applied = false
        break
    if not applied and msg.kind == lckReconnect and msg.ok:
      # Entry stopped/renewed/deleted while reconnecting: close the socket.
      var stale = LiveSearchEntry(wsSession: msg.wsSession,
        wsConn: msg.wsConn, wsHandle: msg.wsHandle)
      closeLiveSocket(stale)
    if applied:
      result.changed = true

proc liveStatus*(e: LiveSearchEntry): string =
  if e.active: "live"
  elif e.reconnecting: "retrying"
  elif e.pausedReason.len > 0: "paused"
  elif e.nextRetryAtMs > 0 or e.status.contains("Reconect"): "retrying"
  else: "connecting"

proc buildLiveCardPayloadJson*(entries: seq[LiveSearchEntry], dismissed: seq[string],
                               sound = true, volume = 0.6, ding = false): string =
  var searches = newJArray()
  var warnings = newJArray()
  var allRows: seq[JsonNode] = @[]
  let nowMs = int64(epochTime() * 1000.0)
  for e in entries:
    let nm = if e.info.searchId.len > 0: e.info.searchId else: e.info.league
    searches.add(%*{
      "id": $e.uid,
      "name": nm,
      "league": e.info.league,
      "searchId": e.info.searchId,
      "status": liveStatus(e),
      "reason": e.pausedReason,
      "found": e.hitsReceived,
      "expiresAt": e.expiresAtMs,
      "maxPrice": newJNull(),
    })
    let wKey = "warn:" & $e.uid & ":" & $e.expiresAtMs
    if e.active and e.expiresAtMs > 0 and (e.expiresAtMs - nowMs) <= LiveWarnMs + 5000 and wKey notin dismissed:
      warnings.add(%*{"id": $e.uid, "name": nm, "expiresAt": e.expiresAtMs})
    for h in e.recentHits:
      if h.id in dismissed: continue
      let pObj = if h.priceCurrency.len > 0:
        %*{"amount": h.priceAmount, "currency": h.priceCurrency, "text": h.priceCurrency, "image": ""}
      else: newJNull()
      allRows.add(%*{
        "key": h.id,
        "searchId": $h.searchUid,
        "searchName": h.searchName,
        "at": h.foundAtMs,
        "name": h.name,
        "typeLine": if h.typeLine.len > 0: h.typeLine else: h.name,
        "rarity": h.rarity,
        "icon": h.icon,
        "ilvl": h.ilvl,
        "price": pObj,
        "online": h.online,
        "tokenExp": h.tokenExpMs,
        "canTravel": h.hideoutToken.len > 0,
        "canWhisper": h.whisper.len > 0,
      })
  var topRows = newJArray()
  let maxCard = min(3, allRows.len)
  for i in 0 ..< maxCard:
    topRows.add(allRows[i])
  let moreCount = max(0, allRows.len - maxCard)
  $(%*{
    "searches": searches,
    "rows": topRows,
    "more": moreCount,
    "warnings": warnings,
    "sound": sound,
    "volume": clamp(volume, 0.0, 1.0),
    "ding": ding,
  })

proc closeLiveSocket*(entry: var LiveSearchEntry) =
  inc entry.gen # fetch/reconnect/reader results from before are now stale
  entry.reconnecting = false
  if entry.wsHandle != nil:
    entry.status = "Desconectado"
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

proc renewLiveEntry*(entry: var LiveSearchEntry, slotIdx: int, tradeCookie: string): bool =
  entry.retries = 0
  entry.warnSent = false
  entry.pausedReason = ""
  entry.nextRetryAtMs = 0
  if entry.active:
    entry.expiresAtMs = int64(epochTime() * 1000.0) + LiveRunMs
    return true
  inc entry.gen # a reconnect job in flight must not overwrite this one
  entry.reconnecting = false
  if connectLiveSocket(entry, tradeCookie):
    startLiveReader(entry, slotIdx)
    return true
  false

proc tickLiveTimers*(entries: var seq[LiveSearchEntry], tradeCookie: string,
                     nowMs: int64, allowReconnect = true): tuple[changed, warnFired: bool] =
  for i in 0 ..< entries.len:
    if entries[i].active:
      if entries[i].expiresAtMs > 0 and nowMs >= entries[i].expiresAtMs:
        closeLiveSocket(entries[i])
        entries[i].pausedReason = "time"
        entries[i].status = "Pausada (60 min)"
        result.changed = true
      elif (not entries[i].warnSent) and entries[i].expiresAtMs > 0 and
           (entries[i].expiresAtMs - nowMs) <= LiveWarnMs:
        entries[i].warnSent = true
        result.warnFired = true
        result.changed = true
    elif entries[i].pausedReason.len == 0 and entries[i].nextRetryAtMs > 0 and
         nowMs >= entries[i].nextRetryAtMs:
      entries[i].nextRetryAtMs = 0
      inc entries[i].retries
      result.changed = true
      if allowReconnect and not entries[i].reconnecting:
        # Handshake in the worker thread; pollLiveChannel applies the
        # result (success, backoff or pause) when it arrives.
        entries[i].status = "Reconectando..."
        if not queueLiveReconnect(entries[i], tradeCookie):
          let dIdx = min(entries[i].retries, LiveRetryDelaysMs.high)
          entries[i].nextRetryAtMs = nowMs + LiveRetryDelaysMs[dIdx]
