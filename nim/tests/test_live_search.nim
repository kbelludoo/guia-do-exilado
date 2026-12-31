## Live search fetch/reconnect must not block the window thread.
## Network is simulated by hooks (300 ms); the real WinHTTP path is untouched.
## Run (Windows): nim c -r --mm:orc --threads:on --path:nim/src nim/tests/test_live_search.nim
import std/[os, monotimes, times, unittest]
import ../src/live_search

proc ms(t0, t1: MonoTime): float = float((t1 - t0).inMicroseconds) / 1000.0

proc info(): LiveLinkInfo =
  LiveLinkInfo(valid: true, host: "pathofexile2.com", league: "Standard",
               searchId: "abc12345")

proc waitPoll(entries: var seq[LiveSearchEntry],
              done: proc(e: seq[LiveSearchEntry]): bool): int =
  ## Polls like the window timer until done or 3 s; returns total newHits.
  let t0 = getMonoTime()
  while not done(entries) and ms(t0, getMonoTime()) < 3000:
    sleep(5)
    result += pollLiveChannel(entries, "cookie-teste").newHits

suite "live search async (worker thread)":
  test "fetch: poll returns at once, hit arrives identical":
    gLiveFetchHook = proc(host, league, searchId: string, ids: seq[string],
                          tradeCookie: string): seq[LiveHitItem] =
      sleep(300)
      doAssert host == "pathofexile2.com" and league == "Standard"
      doAssert searchId == "abc12345" and ids == @["id1"]
      doAssert tradeCookie == "cookie-teste"
      @[LiveHitItem(id: ids[0], name: "Item Teste", typeLine: "Base",
                    rarity: "Rare", price: "10.0 exalted", priceAmount: 10.0,
                    priceCurrency: "exalted", online: true)]
    var entries = @[LiveSearchEntry(uid: 101, active: true, info: info())]
    initLiveChannel()
    pushLiveWsMessageForTest(101, """{"new":["id1"]}""")
    let t0 = getMonoTime()
    let r = pollLiveChannel(entries, "cookie-teste")
    let pollMs = ms(t0, getMonoTime())
    check pollMs < 100 # was ~300 ms of frozen window
    check entries[0].recentHits.len == 0
    let newHits = r.newHits + waitPoll(entries,
      proc(e: seq[LiveSearchEntry]): bool = e[0].recentHits.len > 0)
    echo "    [METRIC] fetch_poll_ms=", pollMs,
         " entrega_ms=", ms(t0, getMonoTime())
    check newHits == 1
    check entries[0].hitsReceived == 1
    check entries[0].recentHits[0].name == "Item Teste"
    check entries[0].recentHits[0].price == "10.0 exalted"
    check entries[0].recentHits[0].searchUid == 101
    check entries[0].recentHits[0].searchName == "abc12345"

  test "reconnect: tick returns at once, result applied by poll":
    gLiveConnectHook = proc(entry: var LiveSearchEntry,
                            tradeCookie: string): bool =
      sleep(300)
      entry.active = true
      entry.openedAtMs = 2_000_000
      entry.expiresAtMs = 2_000_000 + LiveRunMs
      entry.status = "Conectado (teste)"
      true
    var entries = @[LiveSearchEntry(uid: 102, active: false, retries: 0,
      nextRetryAtMs: 1_000_000, status: "Reconectando...", info: info())]
    let t0 = getMonoTime()
    let r = tickLiveTimers(entries, "cookie-teste", 2_000_000'i64)
    let tickMs = ms(t0, getMonoTime())
    check tickMs < 100 # was ~300 ms of frozen window
    check r.changed and entries[0].retries == 1
    check entries[0].reconnecting and not entries[0].active
    check liveStatus(entries[0]) == "retrying"
    discard waitPoll(entries,
      proc(e: seq[LiveSearchEntry]): bool = e[0].active)
    echo "    [METRIC] reconnect_tick_ms=", tickMs,
         " entrega_ms=", ms(t0, getMonoTime())
    check entries[0].active and not entries[0].reconnecting
    check entries[0].status == "Conectado (teste)"
    check entries[0].expiresAtMs == 2_000_000 + LiveRunMs
    check liveStatus(entries[0]) == "live"

  test "reconnect failure: backoff, then pause at max retries":
    gLiveConnectHook = proc(entry: var LiveSearchEntry,
                            tradeCookie: string): bool =
      sleep(50)
      entry.status = "Handshake Live falhou (verifique cookie/login)"
      false
    var entries = @[LiveSearchEntry(uid: 103, active: false, retries: 0,
      nextRetryAtMs: 1_000_000, status: "Reconectando...", info: info())]
    discard tickLiveTimers(entries, "cookie-teste", 2_000_000'i64)
    discard waitPoll(entries,
      proc(e: seq[LiveSearchEntry]): bool = not e[0].reconnecting)
    check not entries[0].active
    check entries[0].status == "Reconectando..."
    check entries[0].nextRetryAtMs > 2_000_000

    entries[0].retries = LiveMaxRetries - 1
    entries[0].nextRetryAtMs = 1_000_000
    discard tickLiveTimers(entries, "cookie-teste", 2_000_000'i64)
    discard waitPoll(entries,
      proc(e: seq[LiveSearchEntry]): bool = not e[0].reconnecting)
    check entries[0].retries == LiveMaxRetries
    check entries[0].pausedReason == "failed"
    check entries[0].status == "Pausada (falha)"

  test "stale fetch dropped after stop":
    gLiveFetchHook = proc(host, league, searchId: string, ids: seq[string],
                          tradeCookie: string): seq[LiveHitItem] =
      sleep(150)
      @[LiveHitItem(id: ids[0], name: "Tarde demais")]
    var entries = @[LiveSearchEntry(uid: 104, active: true, info: info())]
    pushLiveWsMessageForTest(104, """{"new":["id9"]}""")
    discard pollLiveChannel(entries, "cookie-teste") # queues the fetch
    closeLiveSocket(entries[0]) # user stopped meanwhile
    entries[0].pausedReason = "manual"
    sleep(400)
    let r = pollLiveChannel(entries, "cookie-teste")
    check r.newHits == 0
    check entries[0].recentHits.len == 0

  test "stale reconnect dropped after stop":
    gLiveConnectHook = proc(entry: var LiveSearchEntry,
                            tradeCookie: string): bool =
      sleep(150)
      entry.active = true
      entry.status = "Conectado (teste)"
      true
    var entries = @[LiveSearchEntry(uid: 105, active: false, retries: 0,
      nextRetryAtMs: 1_000_000, status: "Reconectando...", info: info())]
    discard tickLiveTimers(entries, "cookie-teste", 2_000_000'i64)
    closeLiveSocket(entries[0]) # user stopped meanwhile
    entries[0].pausedReason = "manual"
    sleep(400)
    discard pollLiveChannel(entries, "cookie-teste")
    check not entries[0].active
    check not entries[0].reconnecting

  test "tick allowReconnect=false unchanged, stale ws gen dropped":
    var entries = @[LiveSearchEntry(uid: 106, active: false, retries: 0,
      nextRetryAtMs: 1_000_000, info: info())]
    let r = tickLiveTimers(entries, "", 2_000_000'i64,
                           allowReconnect = false)
    check r.changed and entries[0].retries == 1
    check not entries[0].reconnecting and not entries[0].active
    pushLiveWsMessageForTest(106, """{"new":["idX"]}""", gen = 99)
    discard pollLiveChannel(entries, "")
    check entries[0].hitsReceived == 0
