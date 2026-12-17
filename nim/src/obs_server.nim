## Lightweight local HTTP server for OBS Browser Source (GET / and GET /state.json).
## Non-blocking accept/serve on 127.0.0.1 using std/nativesockets.

import std/[nativesockets, net, json, strutils]
import campaign

type
  ObsServer* = object
    sock*: Socket
    port*: int
    running*: bool

proc startObsServer*(port = 43120): ObsServer =
  try:
    let s = newSocket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
    s.setSockOpt(OptReuseAddr, true)
    s.bindAddr(Port(port), "127.0.0.1")
    s.listen()
    s.getFd().setBlocking(false)
    let (_, actualPort) = s.getLocalAddr()
    result = ObsServer(sock: s, port: int(actualPort), running: true)
  except CatchableError:
    result.running = false

proc stopObsServer*(srv: var ObsServer) =
  if srv.running and srv.sock != nil:
    try:
      srv.sock.close()
    except CatchableError:
      discard
  srv.running = false

proc buildStateJson*(prog: CampaignProgress, data: CampaignData, elapsedStr: string): string =
  let actNum = if prog.currentAreaId.len > 0: areaAct(data, prog.currentAreaId) else: 1
  let aName = if prog.currentAreaId.len > 0: areaName(data, prog.currentAreaId) else: ""
  var stepTitle = ""
  if data.steps.len > 0:
    stepTitle = data.steps[clamp(prog.currentStepIdx, 0, data.steps.high)].title
  $(%*{
    "act": max(1, actNum),
    "areaId": prog.currentAreaId,
    "areaName": aName,
    "areaLevel": prog.currentAreaLevel,
    "stepIndex": prog.currentStepIdx + 1,
    "stepsTotal": data.steps.len,
    "stepTitle": stepTitle,
    "character": prog.characterName,
    "level": prog.characterLevel,
    "deaths": prog.deaths,
    "elapsed": elapsedStr,
  })

const ObsHtmlPage = """<!doctype html>
<html><head><meta charset="utf-8"><style>
body{margin:0;background:transparent;font-family:'Segoe UI',sans-serif;color:#eee8dc}
.hud{background:rgba(14,16,22,0.88);border:1px solid #c4a05c;border-radius:8px;padding:10px 14px;width:380px}
.top{display:flex;justify-content:space-between;color:#6cc4e4;font-size:14px;font-weight:600}
.time{color:#e4c076;font-family:Consolas,monospace}
.step{margin-top:6px;font-size:15px;font-weight:600}
.meta{margin-top:4px;font-size:12px;color:#9aa0b0}
</style></head><body><div class="hud">
<div class="top"><span id="area">Aguardando...</span><span class="time" id="time">00:00</span></div>
<div class="step" id="step">Guia do Exilado (Nim)</div>
<div class="meta" id="meta"></div>
</div><script>
async function tick(){try{const r=await fetch('/state.json');const d=await r.json();
document.getElementById('area').textContent='Ato '+d.act+' · '+(d.areaName||d.areaId||'...');
document.getElementById('time').textContent=d.elapsed;
document.getElementById('step').textContent='['+d.stepIndex+'/'+d.stepsTotal+'] '+d.stepTitle;
document.getElementById('meta').textContent=(d.character||'Exilado')+' · Nv '+d.level+' · Mortes: '+d.deaths;
}catch(e){}} setInterval(tick,500); tick();
</script></body></html>"""

proc pollObsServer*(srv: var ObsServer, stateJson: string) =
  if not srv.running or srv.sock == nil: return
  for _ in 0 ..< 4:
    var client: Socket
    try:
      srv.sock.accept(client)
    except OSError:
      break
    if client == nil: break
    try:
      client.getFd().setBlocking(true)
      let reqLine = client.recvLine(timeout = 150)
      # Drain remaining headers briefly
      for _ in 0 ..< 16:
        let hl = client.recvLine(timeout = 30)
        if hl.len == 0 or hl == "\r\n": break
      let isJson = "/state.json" in reqLine
      let body = if isJson: stateJson else: ObsHtmlPage
      let ctype = if isJson: "application/json; charset=utf-8" else: "text/html; charset=utf-8"
      let resp = "HTTP/1.1 200 OK\r\nContent-Type: " & ctype &
                 "\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: " & $body.len &
                 "\r\nConnection: close\r\n\r\n" & body
      client.send(resp)
    except CatchableError:
      discard
    finally:
      try: client.close() except CatchableError: discard
