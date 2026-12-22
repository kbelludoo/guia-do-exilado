## Full OBS Browser Source & rrweb DOM Mirror server over 127.0.0.1.
## Serves GET /, /state.json, /app/*, /obs-api/rrweb.js, /obs-api/rrweb.css, and SSE GET /obs-api/events.

import std/[nativesockets, net, os, json, strutils]
import campaign, win32, local_security

type
  ObsServer* = object
    sock*: Socket
    port*: int
    running*: bool
    repoRoot*: string
    key*: string ## per-session secret; required as ?key= on every route
    webOrigin*: string
    sseClients*: seq[Socket]
    lastPingMs*: uint64
    onClientConnect*: proc()

proc startObsServer*(port = 43120, repoRoot = ""): ObsServer =
  try:
    let s = newSocket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
    s.setSockOpt(OptReuseAddr, true)
    s.bindAddr(Port(port), "127.0.0.1")
    s.listen()
    s.getFd().setBlocking(false)
    let (_, actualPort) = s.getLocalAddr()
    result = ObsServer(sock: s, port: int(actualPort), running: true, repoRoot: repoRoot,
                       key: newSessionToken(), lastPingMs: GetTickCount64())
  except CatchableError:
    result.running = false

proc stopObsServer*(srv: var ObsServer) =
  for c in srv.sseClients:
    try: c.close() except CatchableError: discard
  srv.sseClients.setLen(0)
  if srv.running and srv.sock != nil:
    try: srv.sock.close() except CatchableError: discard
  srv.running = false

proc broadcastObsRaw*(srv: var ObsServer, chunk: string) =
  var i = srv.sseClients.len - 1
  while i >= 0:
    try:
      srv.sseClients[i].send(chunk)
    except CatchableError:
      try: srv.sseClients[i].close() except CatchableError: discard
      srv.sseClients.delete(i)
    dec i

proc broadcastObsScreen*(srv: var ObsServer, w, h: int32) =
  srv.broadcastObsRaw("event: screen\ndata: " & $(%*{"w": w, "h": h}) & "\n\n")

proc broadcastObsLayer*(srv: var ObsServer, name: string, x, y, w, h: int32, z = 1) =
  srv.broadcastObsRaw("event: layer\ndata: " & $(%*{"name": name, "x": x, "y": y, "w": w, "h": h, "z": z}) & "\n\n")

proc broadcastObsAppEvent*(srv: var ObsServer, layerName, payloadJson: string) =
  if srv.sseClients.len == 0: return
  var p = if payloadJson.len > 1: payloadJson else: "{}"
  if srv.webOrigin.len > 0:
    p = p.replace(srv.webOrigin, "/app/")
  srv.broadcastObsRaw("event: app\ndata: {\"w\":" & $(%layerName) & ",\"e\":" & p & "}\n\n")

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

proc obsMimeFor(path: string): string =
  let low = path.toLowerAscii()
  if low.endsWith(".html"): "text/html; charset=utf-8"
  elif low.endsWith(".js"): "text/javascript; charset=utf-8"
  elif low.endsWith(".css"): "text/css; charset=utf-8"
  elif low.endsWith(".json"): "application/json; charset=utf-8"
  elif low.endsWith(".png"): "image/png"
  elif low.endsWith(".webp"): "image/webp"
  elif low.endsWith(".svg"): "image/svg+xml"
  elif low.endsWith(".woff2"): "font/woff2"
  elif low.endsWith(".woff"): "font/woff"
  else: "application/octet-stream"

proc sendObsSimple(client: Socket, status, ctype, body: string) =
  let resp = "HTTP/1.1 " & status & "\r\nContent-Type: " & ctype &
             "\r\nCache-Control: no-store" &  # no CORS: same-origin only
             "\r\nX-Content-Type-Options: nosniff" &
             "\r\nContent-Length: " & $body.len &
             "\r\nConnection: close\r\n\r\n" & body
  client.send(resp)

const ObsMirrorHtmlPage = """<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Guia do Exilado - OBS Mirror</title>
<style>
  html, body { margin: 0; background: transparent; overflow: hidden; }
  #screen { position: fixed; left: 0; top: 0; }
  .replayer-mouse, .replayer-mouse-tail { display: none !important; }
  .replayer-wrapper, .replayer-wrapper iframe { background: transparent !important; border: 0 !important; outline: 0 !important; color-scheme: dark; }
</style></head><body><div id="screen"></div><script>
(function(){
  var qs=new URLSearchParams(location.search),key=qs.get('key')||'';
  var screenEl=document.getElementById('screen'),layers={},live={},size={w:16,h:9};
  var recs={},rrLoading=false,rrQueue=[];
  function withRr(cb){if(window.rrweb)return cb();rrQueue.push(cb);if(rrLoading)return;rrLoading=true;
    var c=document.createElement('link');c.rel='stylesheet';c.href='obs-api/rrweb.css?key='+encodeURIComponent(key);document.head.appendChild(c);
    var s=document.createElement('script');s.src='obs-api/rrweb.js?key='+encodeURIComponent(key);
    s.onload=function(){var q=rrQueue;rrQueue=[];q.forEach(function(f){f();});};document.head.appendChild(s);}
  function pct(v,t){return (v/t*100)+'%';}
  function place(l){var f=layers[l.name],rd=recs[l.name]&&recs[l.name].dims;if(!f||!rd)return;
    var sc=(screenEl.clientWidth*l.w/size.w)/rd.w;
    f.style.width=rd.w+'px';f.style.height=rd.h+'px';f.style.left=pct(l.x,size.w);f.style.top=pct(l.y,size.h);
    f.style.zIndex=l.z;f.style.transform='scale('+sc+')';}
  function ensureRec(name){if(layers[name])return;
    var box=document.createElement('div');box.style.cssText='position:absolute;transform-origin:0 0;overflow:hidden;pointer-events:none';
    layers[name]=box;screenEl.appendChild(box);
    var rec=recs[name]={replayer:null,buf:[],dims:null};
    withRr(function(){rec.replayer=new rrweb.Replayer([],{root:box,liveMode:true,mouseTail:false,showWarning:false,skipInactive:false});
      rec.replayer.startLive();rec.buf.forEach(function(m){try{rec.replayer.addEvent(m);}catch(e){}});rec.buf=[];});}
  function feedApp(name,m){ensureRec(name);var rec=recs[name];
    if(m&&m.type===4&&m.data){rec.dims={w:m.data.width,h:m.data.height};if(live[name])place(live[name]);}
    if(!rec.replayer){rec.buf.push(m);return;}try{rec.replayer.addEvent(m);}catch(e){}}
  function fit(){var w=Math.min(innerWidth,innerHeight*size.w/size.h);screenEl.style.width=w+'px';screenEl.style.height=(w*size.h/size.w)+'px';for(var n in live)place(live[n]);}
  addEventListener('resize',fit);
  var es=new EventSource('obs-api/events?key='+encodeURIComponent(key));
  es.addEventListener('screen',function(e){size=JSON.parse(e.data);fit();});
  es.addEventListener('layer',function(e){var l=JSON.parse(e.data);ensureRec(l.name);live[l.name]=l;place(l);layers[l.name].style.display='block';});
  es.addEventListener('app',function(e){var m=JSON.parse(e.data);feedApp(m.w,m.e);});
  es.addEventListener('hide',function(e){var el=layers[JSON.parse(e.data).name];if(el)el.style.display='none';});
  fit();
})();
</script></body></html>"""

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
const KEY=new URLSearchParams(location.search).get('key')||'';
async function tick(){try{const r=await fetch('/state.json?key='+encodeURIComponent(KEY));const d=await r.json();
document.getElementById('area').textContent='Ato '+d.act+' · '+(d.areaName||d.areaId||'...');
document.getElementById('time').textContent=d.elapsed;
document.getElementById('step').textContent='['+d.stepIndex+'/'+d.stepsTotal+'] '+d.stepTitle;
document.getElementById('meta').textContent=(d.character||'Exilado')+' · Nv '+d.level+' · Mortes: '+d.deaths;
}catch(e){}} setInterval(tick,500); tick();
</script></body></html>"""

proc pollObsServer*(srv: var ObsServer, stateJson: string) =
  if not srv.running or srv.sock == nil: return
  let nowMs = GetTickCount64()
  if srv.sseClients.len > 0 and nowMs - srv.lastPingMs >= 15000'u64:
    srv.lastPingMs = nowMs
    srv.broadcastObsRaw(": ping\n\n")

  for _ in 0 ..< 8:
    var client: Socket
    try:
      srv.sock.accept(client)
    except OSError:
      break
    if client == nil: break
    var keepAlive = false
    try:
      client.getFd().setBlocking(true)
      let reqLine = client.recvLine(timeout = 150)
      var hostHdr, originHdr = ""
      for _ in 0 ..< 16:
        let hl = client.recvLine(timeout = 30)
        if hl.len == 0 or hl == "\r\n": break
        let low = hl.toLowerAscii()
        if low.startsWith("host:"):
          hostHdr = hl[5 .. ^1].strip()
        elif low.startsWith("origin:"):
          originHdr = hl[7 .. ^1].strip()
      let parts = reqLine.strip().split(' ')
      let rawUrl = if parts.len >= 2: parts[1] else: "/"
      let pathOnly = rawUrl.split('?')[0]

      # Every OBS route (state, SSE mirror, assets) requires the
      # per-session key plus a loopback Host / own Origin.
      let auth = checkLocalRequest(hostHdr, originHdr, srv.port,
                                   queryParam(rawUrl, "key"), srv.key)
      if auth != laOk:
        sendObsSimple(client, authStatus(auth), "text/plain", "Forbidden")
      elif pathOnly == "/obs-api/events":
        let hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n" &
                  "Cache-Control: no-store\r\nConnection: keep-alive\r\n\r\n" &
                  "event: ver\ndata: 11\n\n"
        client.send(hdr)
        client.getFd().setBlocking(false)
        srv.sseClients.add(client)
        keepAlive = true
        if srv.onClientConnect != nil:
          srv.onClientConnect()
      elif pathOnly == "/obs-api/rrweb.js" or pathOnly == "/obs-api/rrweb.css":
        let isJs = pathOnly.endsWith(".js")
        let fn = if isJs: "rrweb.min.js" else: "rrweb.css"
        let fp = srv.repoRoot / "main" / "src" / "server" / "vendor" / fn
        if fileExists(fp):
          sendObsSimple(client, "200 OK", if isJs: "text/javascript; charset=utf-8" else: "text/css; charset=utf-8", readFile(fp))
        else:
          sendObsSimple(client, "404 Not Found", "text/plain", "Not Found")
      elif pathOnly.startsWith("/app/") and ".." notin pathOnly:
        var rel = pathOnly[5 .. ^1]
        if rel.len == 0: rel = "index.html"
        let fp = srv.repoRoot / "dist" / "guia-do-exilado" / "browser" / rel.replace("/", $DirSep)
        if fileExists(fp):
          sendObsSimple(client, "200 OK", obsMimeFor(fp), readFile(fp))
        else:
          sendObsSimple(client, "404 Not Found", "text/plain", "Not Found")
      elif pathOnly == "/state.json":
        sendObsSimple(client, "200 OK", "application/json; charset=utf-8", stateJson)
      elif queryParam(rawUrl, "mirror") == "1":
        sendObsSimple(client, "200 OK", "text/html; charset=utf-8", ObsMirrorHtmlPage)
      else:
        sendObsSimple(client, "200 OK", "text/html; charset=utf-8", ObsHtmlPage)
    except CatchableError:
      discard
    finally:
      if not keepAlive:
        try: client.close() except CatchableError: discard
