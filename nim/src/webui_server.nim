## Local HTTP + JSON + Static Asset server powering the WebView2 UI
## with the authentic Guia do Exilado PoE 2 dark/copper/Cinzel visual style.

import std/[nativesockets, net, os, strutils, json, tables, times]
import win32, config, campaign, item_parser, regex_engine, trade_client, price_estimate
import craft_engine, economy_stash, lootfilter, tree_overlay, pob_bridge
import instill, live_search, overlay_ui, ipc_handlers, poe2_kit_ui, screen_scan_ui, page_scraper, follow_build, local_security

type
  HudHitRect* = object
    x*, y*, w*, h*: float

  WebUiServer* = object
    sock*: Socket
    port*: int
    running*: bool
    sessionToken*: string ## per-session secret; header X-Guia-Token on /api/*, ?t= on page loads
    lastHudSnapshotJson*: string
    pendingHudCommands*: seq[string]
    hudRects*: seq[HudHitRect]
    hudDesiredW*, hudDesiredH*: int32
    hudSizeDirty*: bool
    layoutDesiredW*, layoutDesiredH*: int32
    layoutSizeDirty*: bool

  WebActionHandler* = proc(action, payload: string)

proc mimeForExt(path: string): string =
  let low = path.toLowerAscii()
  if low.endsWith(".html") or low.endsWith(".htm"): "text/html; charset=utf-8"
  elif low.endsWith(".js") or low.endsWith(".mjs"): "application/javascript; charset=utf-8"
  elif low.endsWith(".css"): "text/css; charset=utf-8"
  elif low.endsWith(".webp"): "image/webp"
  elif low.endsWith(".svg"): "image/svg+xml; charset=utf-8"
  elif low.endsWith(".png"): "image/png"
  elif low.endsWith(".jpg") or low.endsWith(".jpeg"): "image/jpeg"
  elif low.endsWith(".ico"): "image/x-icon"
  elif low.endsWith(".woff2"): "font/woff2"
  elif low.endsWith(".woff"): "font/woff"
  elif low.endsWith(".ttf"): "font/ttf"
  elif low.endsWith(".json"): "application/json; charset=utf-8"
  elif low.endsWith(".map"): "application/json; charset=utf-8"
  else: "application/octet-stream"

proc findAngularDistDir*(repoRoot: string): string =
  let c1 = repoRoot / "dist" / "guia-do-exilado" / "browser"
  if fileExists(c1 / "index.html"): return c1
  let c2 = repoRoot / "dist" / "guia-do-exilado"
  if fileExists(c2 / "index.html"): return c2
  ""

proc urlDecode(s: string): string =
  result = newStringOfCap(s.len)
  var i = 0
  while i < s.len:
    if s[i] == '%' and i + 2 < s.len:
      try:
        result.add(chr(parseHexInt(s[i + 1 .. i + 2])))
        i += 3
        continue
      except CatchableError:
        discard
    elif s[i] == '+':
      result.add(' ')
    else:
      result.add(s[i])
    inc i

proc startWebUiServer*(port = 0): WebUiServer =
  try:
    let s = newSocket(AF_INET, SOCK_STREAM, IPPROTO_TCP)
    s.setSockOpt(OptReuseAddr, true)
    s.bindAddr(Port(port), "127.0.0.1")
    s.listen()
    s.getFd().setBlocking(false)
    let (_, actualPort) = s.getLocalAddr()
    result = WebUiServer(sock: s, port: int(actualPort), running: true, sessionToken: newSessionToken())
  except CatchableError:
    result.running = false

proc stopWebUiServer*(srv: var WebUiServer) =
  if srv.running and srv.sock != nil:
    try: srv.sock.close()
    except CatchableError: discard
  srv.running = false

proc modeStr(m: PanelMode): string =
  case m
  of pmHud: "hud"
  of pmRegex: "regex"
  of pmLayout: "layout"
  of pmPrice: "price"
  of pmBuild: "build"
  of pmCraft: "craft"
  of pmEconomy: "economy"
  of pmTree: "tree"
  of pmCompare: "compare"
  of pmFilter: "filter"
  of pmInstill: "instill"
  of pmLive: "live"

proc buildUiStateJson*(st: var OverlayState): string =
  let prog = st.progress
  let actNum = if prog.currentAreaId.len > 0: max(1, areaAct(st.campData, prog.currentAreaId)) else: 1
  let aName = if prog.currentAreaId.len > 0: areaName(st.campData, prog.currentAreaId) else: "Aguardando Client.txt..."
  let nowMs = GetTickCount64()
  let elapsed = if prog.campaignStartMs > 0 and nowMs >= prog.campaignStartMs:
                  formatDuration(nowMs - prog.campaignStartMs)
                else: "00:00"

  var stepObj = newJObject()
  var nextTitle = ""
  if st.campData.steps.len > 0:
    let idx = clamp(prog.currentStepIdx, 0, st.campData.steps.high)
    let step = st.campData.steps[idx]
    var rws = newJArray()
    for rw in step.rewards:
      if rw.items.len > 0: rws.add(%rw.items)
    stepObj = %*{
      "index": idx + 1,
      "total": st.campData.steps.len,
      "title": step.title,
      "notes": step.notes.join(" "),
      "rewards": rws,
    }
    if idx + 1 <= st.campData.steps.high:
      nextTitle = st.campData.steps[idx + 1].title

  var bonusesArr = newJArray()
  for b in bonusesForArea(st.campData, prog.currentAreaId):
    bonusesArr.add(%*{"title": b.title, "where": b.where, "how": b.how})
  var actBonusesArr = newJArray()
  for b in bonusesForAct(st.campData, actNum):
    actBonusesArr.add(%*{"title": b.title, "where": b.where, "how": b.how})

  var regexArr = newJArray()
  for i, p in st.presets:
    regexArr.add(%*{"idx": i, "name": p.name, "desc": p.desc, "pat": p.patternForLang(st.cfg.lang)})

  var layoutVars = newJArray()
  var layoutLabels = newJArray()
  var activeVar = ""
  if prog.currentAreaId in st.campData.layouts:
    let ly = st.campData.layouts[prog.currentAreaId]
    for v in ly.variants: layoutVars.add(%v)
    if ly.variants.len > 0:
      let vi = ((st.layoutVarIdx mod ly.variants.len) + ly.variants.len) mod ly.variants.len
      activeVar = ly.variants[vi]
    for lb in ly.labels: layoutLabels.add(%lb.text)

  var buildsArr = newJArray()
  for i, b in st.campData.builds:
    buildsArr.add(%*{
      "idx": i, "id": b.id, "name": b.name, "className": b.className,
      "ascendancy": b.ascendancy, "skill": b.skill, "creator": b.creator, "summary": b.summary,
    })

  var craftModsArr = newJArray()
  for i, m in st.craftItem.mods:
    craftModsArr.add(%*{
      "idx": i,
      "group": if m.def.gen == 1: "P" else: "S",
      "text": m.def.modText(st.cfg.lang),
      "fractured": m.fractured,
      "desecrated": m.desecrated,
    })

  var ecoEntries = newJArray()
  for i in 0 ..< min(25, st.eco.entries.len):
    let e = st.eco.entries[i]
    ecoEntries.add(%*{"name": e.name, "exalted": e.exaltedValue, "divine": e.divineValue})
  if st.eco.entries.len == 0:
    for k, v in st.eco.priceByName:
      ecoEntries.add(%*{"name": k.capitalizeAscii(), "exalted": v, "divine": 0.0})

  var stashTabObj = newJObject()
  if st.eco.stashTabs.len > 0:
    let tIdx = ((st.eco.selectedStashTab mod st.eco.stashTabs.len) + st.eco.stashTabs.len) mod st.eco.stashTabs.len
    let tab = st.eco.stashTabs[tIdx]
    var slArr = newJArray()
    for s in tab.slots:
      slArr.add(%*{
        "x": s.x, "y": s.y, "w": s.w, "h": s.h,
        "name": s.name, "ninjaId": s.ninjaId,
        "exalted": st.eco.lookupExalted(s.name),
      })
    stashTabObj = %*{"id": tab.id, "count": st.eco.stashTabs.len, "slots": slArr}

  let charLv = max(1, prog.characterLevel)
  var treeNodesArr = newJArray()
  for n in st.treePlan.nodes:
    treeNodesArr.add(%*{
      "id": n.id, "x": n.x, "y": n.y, "name": n.name,
      "isNotable": n.isNotable, "isKeystone": n.isKeystone,
      "status": $n.status, "minL": n.minLevel, "maxL": n.maxLevel,
      "neighbors": n.neighbors,
    })
  var treeSkillsArr = newJArray()
  for sk in st.treePlan.skills:
    if charLv >= sk.minLevel and charLv <= sk.maxLevel:
      treeSkillsArr.add(%*{"name": sk.name, "minL": sk.minLevel, "maxL": sk.maxLevel})
  var treeSlotsArr = newJArray()
  for sl in st.treePlan.slots:
    if charLv >= sl.minLevel and charLv <= sl.maxLevel:
      treeSlotsArr.add(%*{"slot": sl.inventoryId, "summary": sl.summary})

  var fltArr = newJArray()
  for i, f in st.filters:
    fltArr.add(%*{"idx": i, "name": f.name, "isOnline": f.isOnline, "hasCustomBlock": f.hasCustomBlock})

  let insList = filterRecipes(st.instillCat, st.instillFilter)
  var insArr = newJArray()
  for i in 0 ..< min(40, insList.len):
    insArr.add(%*{"notable": insList[i].notable, "oils": insList[i].oilsText})

  var liveArr = newJArray()
  for i, e in st.liveEntries:
    var hitsArr = newJArray()
    for hi, h in e.recentHits:
      hitsArr.add(%*{"idx": i * 16 + hi, "name": h.name, "price": h.price, "account": h.account, "whisper": h.whisper})
    liveArr.add(%*{
      "idx": i, "league": e.info.league, "searchId": e.info.searchId,
      "active": e.active, "status": e.status, "hits": e.hitsReceived, "items": hitsArr,
    })

  var priceListings = newJArray()
  for i in 0 ..< min(8, st.lastPrice.listings.len):
    let ls = st.lastPrice.listings[i]
    priceListings.add(%*{"amount": ls.amount, "currency": ls.currency, "account": ls.account})

  var upgCands = newJArray()
  for c in st.upgradeRes.candidates:
    upgCands.add(%*{"name": c.name, "price": c.price, "account": c.account, "delta": c.scoreDelta})

  let showStatus = st.statusMsg.len > 0 and nowMs < st.statusUntilMs

  $(%*{
    "mode": modeStr(st.mode),
    "hudLocked": st.cfg.hudLocked,
    "obsPort": st.obsPort,
    "clientLogPath": st.cfg.clientLogPath,
    "className": prog.className,
    "league": st.cfg.league,
    "pobDir": st.pobStatus.pobDir,
    "pobInstalled": st.pobStatus.installed,
    "status": if showStatus: st.statusMsg else: "",
    "act": actNum,
    "areaId": prog.currentAreaId,
    "areaName": aName,
    "areaLevel": prog.currentAreaLevel,
    "elapsed": elapsed,
    "character": if prog.characterName.len > 0: prog.characterName else: "Exilado",
    "characterName": prog.characterName,
    "level": prog.characterLevel,
    "deaths": prog.deaths,
    "step": stepObj,
    "nextStep": nextTitle,
    "bonuses": bonusesArr,
    "actBonuses": actBonusesArr,
    "regex": regexArr,
    "layout": {"areaId": prog.currentAreaId, "activeVar": activeVar, "variants": layoutVars, "labels": layoutLabels},
    "builds": {"selectedIdx": st.selectedBuildIdx, "items": buildsArr},
    "craft": {
      "category": if st.craftCatIdx >= 0 and st.craftCatIdx < st.craftCats.len: st.craftCats[st.craftCatIdx].title else: "Craft 1.0",
      "base": st.craftItem.baseName, "ilvl": st.craftItem.itemLevel,
      "rarity": $st.craftItem.rarity, "prefixes": st.craftItem.prefixCount, "suffixes": st.craftItem.suffixCount,
      "omen": $st.craftItem.omen, "lastAction": st.craftItem.lastAction, "mods": craftModsArr,
    },
    "economy": {
      "divineInExalted": st.eco.divineInExalted, "showStash": st.ecoShowStash,
      "gridOnly": st.ecoStashGridOnly, "quad": st.eco.stashQuad,
      "entries": ecoEntries, "stashTab": stashTabObj,
    },
    "tree": {
      "title": st.treePlan.title, "author": st.treePlan.author, "ascendancy": st.treePlan.ascendancy,
      "sourceKind": st.treePlan.sourceKind, "panX": st.treePlan.cam.panX, "panY": st.treePlan.cam.panY,
      "zoom": st.treePlan.cam.zoom, "nodes": treeNodesArr, "skills": treeSkillsArr, "slots": treeSlotsArr,
      "totalSkills": st.treePlan.skills.len, "totalSlots": st.treePlan.slots.len,
    },
    "price": {
      "valid": st.lastItem.valid, "name": if st.lastItem.name.len > 0: st.lastItem.name else: st.lastItem.baseType,
      "base": st.lastItem.baseType, "rarity": $st.lastItem.rarity, "ilvl": st.lastItem.itemLevel,
      "dps": st.lastItem.totalDps, "mods": if st.lastItem.explicits.len > 0: st.lastItem.explicits else: st.lastItem.implicits,
      "ok": st.lastPrice.ok, "summary": st.lastPrice.summary, "source": st.lastPrice.source,
      "error": st.lastPrice.error, "listings": priceListings,
      "estimate": estimateToJson(st.lastPrice.estimate),
    },
    "compare": {
      "pobInstalled": st.pobStatus.installed, "pobDir": st.pobStatus.pobDir,
      "baseName": if st.equippedItem.valid: st.equippedItem.name & " (" & st.equippedItem.baseType & ")" else: "",
      "candName": if st.lastItem.valid: st.lastItem.name & " (" & st.lastItem.baseType & ")" else: "",
      "verdict": st.compareVerdict.verdict, "delta": st.compareVerdict.scoreDelta,
      "reasons": st.compareVerdict.reasons, "upgrades": upgCands, "upgError": st.upgradeRes.error,
    },
    "filters": {"selectedIdx": st.selectedFilterIdx, "items": fltArr},
    "instill": {"total": st.instillCat.recipes.len, "filter": st.instillFilter, "items": insArr},
    "live": liveArr,
  })

const WebUiHtml = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8"/>
<title>Guia do Exilado</title>
<style>
@font-face{font-family:'Cinzel';src:url('/assets/cinzel-600.woff2') format('woff2');font-weight:600;font-display:swap}
:root{
  --bg:#181613;--panel:#24201c;--panel-2:#2b2621;--line:#36302a;--line-2:#4a3c2e;
  --copper:#c98a52;--copper-2:#d0a36c;--ember:#ff9b4a;--text:#e4ded3;--text-2:#cdc4b5;
  --muted:#a89f90;--title:#f1ebe0;--blue:#9cc0f0;--ok:#7fd18b;--warn:#f0a04b;--danger:#ec6a5a;
}
*{box-sizing:border-box;margin:0;padding:0;user-select:none}
html,body{width:100%;height:100%;overflow:hidden;background:transparent;color:var(--text);font-family:'Segoe UI',system-ui,sans-serif;font-size:13px}
.shell{
  width:100%;height:100%;display:flex;flex-direction:column;
  background:radial-gradient(120% 55% at 88% 0%,rgba(150,92,48,.24),transparent 65%),
             radial-gradient(110% 55% at 0% 100%,rgba(78,52,32,.32),transparent 65%),
             linear-gradient(180deg,#221e1a,#171512);
  border:1px solid #86603a;border-radius:10px;overflow:hidden;
  box-shadow:inset 0 1px 0 rgba(208,163,108,.22);
}
.topbar{
  height:32px;display:flex;align-items:center;justify-content:space-between;padding:0 10px;
  background:linear-gradient(180deg,rgba(43,38,33,.96),rgba(28,25,22,.96));
  border-bottom:1px solid var(--line-2);cursor:move;
}
.brand{display:flex;align-items:center;gap:8px;min-width:0}
.brand img{width:18px;height:18px;border-radius:4px;border:1px solid #86603a;object-fit:cover}
.brand-title{font-family:'Cinzel',Georgia,serif;color:var(--copper-2);font-size:13px;letter-spacing:.06em;white-space:nowrap}
.top-actions{display:flex;align-items:center;gap:5px;position:relative}
.btn{
  background:rgba(36,32,28,.95);border:1px solid var(--line-2);color:var(--text-2);
  border-radius:6px;padding:3px 8px;font-size:11.5px;cursor:pointer;transition:.12s;white-space:nowrap;
}
.btn:hover{border-color:var(--copper-2);color:var(--title);background:var(--panel-2)}
.btn.active,.btn.gold{border-color:var(--copper);color:var(--copper-2);background:rgba(201,138,82,.14)}
.menu-pop{
  position:absolute;top:30px;right:0;width:348px;background:#1e1a16;border:1px solid #86603a;
  border-radius:8px;padding:7px;display:none;grid-template-columns:repeat(2,1fr);gap:3px;z-index:50;
  box-shadow:0 14px 32px rgba(0,0,0,.75);
}
.menu-pop.open{display:grid}
.menu-item{display:flex;justify-content:space-between;align-items:center;padding:5px 8px;border-radius:5px;cursor:pointer;font-size:12px;color:var(--text-2)}
.menu-item:hover{background:rgba(201,138,82,.18);color:var(--title)}
.menu-item span.k{font-size:10.5px;color:var(--muted);font-family:Consolas,monospace}
.content{flex:1;padding:10px 12px;overflow-y:auto;display:flex;flex-direction:column;gap:8px}
.content::-webkit-scrollbar{width:6px}
.content::-webkit-scrollbar-thumb{background:#4a3c2e;border-radius:3px}
.hud-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.area-title{color:var(--blue);font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.timer{font-family:Consolas,monospace;font-weight:700;color:var(--copper-2);font-size:13.5px}
.prog-track{height:5px;background:#2b2621;border-radius:99px;overflow:hidden;border:1px solid var(--line)}
.prog-fill{height:100%;background:linear-gradient(90deg,#86603a,#d0a36c,#ff9b4a);transition:width .2s}
.meta-row{display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--muted)}
.card{background:rgba(36,32,28,.9);border:1px solid var(--line-2);border-radius:8px;padding:9px 11px;display:flex;flex-direction:column;gap:6px}
.step-title{font-size:13.5px;font-weight:600;color:var(--title);line-height:1.3}
.step-notes{font-size:12px;color:var(--text-2);line-height:1.35}
.pills{display:flex;flex-wrap:wrap;gap:5px}
.pill{font-size:11px;padding:2px 7px;border-radius:99px;background:rgba(127,209,139,.12);border:1px solid rgba(127,209,139,.35);color:var(--ok)}
.pill.gold{background:rgba(208,163,108,.12);border-color:rgba(208,163,108,.38);color:var(--copper-2)}
.next-line{font-size:11.5px;color:var(--ok);display:flex;align-items:center;gap:6px}
.bonus-line{font-size:11.5px;color:var(--copper-2)}
.foot{
  height:24px;padding:0 10px;display:flex;align-items:center;justify-content:space-between;
  border-top:1px solid var(--line);background:rgba(20,18,15,.92);font-size:11px;color:var(--muted)
}
.foot.status-on{color:var(--ok)}
.row{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.grid2{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}
.svg-box{flex:1;min-height:230px;background:#161411;border:1px solid var(--line-2);border-radius:8px;display:flex;align-items:center;justify-content:center;overflow:hidden;position:relative}
.svg-box img{max-width:100%;max-height:100%;object-fit:contain}
.stash-wrap{position:relative;flex:1;min-height:260px;background:#161411;border:1px solid var(--line-2);border-radius:8px;overflow:hidden}
.stash-slot{position:absolute;background:#211d19;border:1px solid #40372d;border-radius:4px;display:flex;flex-direction:column;justify-content:space-between;padding:2px 3px;overflow:hidden}
.stash-slot.hi{border-color:#d0a36c;background:rgba(201,138,82,.14)}
.stash-slot .nm{font-size:9px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stash-slot .pr{font-size:10px;font-weight:700;color:var(--ok);font-family:Consolas,monospace}
.tree-svg{width:100%;height:260px;background:#151310;border:1px solid var(--line-2);border-radius:8px}
</style>
</head>
<body>
<div class="shell">
  <div class="topbar" id="topbar">
    <div class="brand">
      <img id="act-img" src="/assets/art/act-1.webp" alt=""/>
      <span class="brand-title">GUIA DO EXILADO</span>
    </div>
    <div class="top-actions">
      <button class="btn" id="btn-hud" onclick="act('tab_hud')">HUD</button>
      <button class="btn" id="btn-lock" onclick="act('toggle_lock')">Mov</button>
      <button class="btn gold" id="btn-menu" onclick="toggleMenu(event)">Menu ☰</button>
      <div class="menu-pop" id="menu-pop">
        <div class="menu-item" onclick="pickTab('tab_hud')">Campanha (HUD)<span class="k">Esc</span></div>
        <div class="menu-item" onclick="pickTab('tab_layout')">Mapas SVG<span class="k">Alt+L</span></div>
        <div class="menu-item" onclick="pickTab('tab_tree')">Árvore &amp; .build<span class="k">Alt+T</span></div>
        <div class="menu-item" onclick="pickTab('tab_build')">Guias de Build<span class="k">Alt+B</span></div>
        <div class="menu-item" onclick="pickTab('tab_eco')">Economia &amp; Baú<span class="k">F7</span></div>
        <div class="menu-item" onclick="pickTab('tab_regex')">Regex de Baú<span class="k">F6</span></div>
        <div class="menu-item" onclick="pickTab('tab_craft')">Craft 1.0<span class="k">Alt+C</span></div>
        <div class="menu-item" onclick="pickTab('tab_cmp')">Comparador &amp; PoB2<span class="k">Ctrl+Shift+C</span></div>
        <div class="menu-item" onclick="pickTab('tab_instill')">Instill / Óleos<span class="k">Alt+I</span></div>
        <div class="menu-item" onclick="pickTab('tab_live')">Live Search<span class="k">Alt+S</span></div>
        <div class="menu-item" onclick="pickTab('tab_flt')">Filtros de Loot<span class="k">Alt+F</span></div>
      </div>
    </div>
  </div>
  <div class="content" id="content">Carregando...</div>
  <div class="foot" id="foot">F6 Regex · Ctrl+D Preço · Alt+L Mapa · Alt+T Árvore · F7 Baú</div>
</div>
<script>
let lastState = null;
function toggleMenu(e){e.stopPropagation();document.getElementById('menu-pop').classList.toggle('open')}
document.addEventListener('click',()=>document.getElementById('menu-pop').classList.remove('open'));
document.getElementById('topbar').addEventListener('mousedown',(e)=>{
  if(e.target.closest('button')||e.target.closest('.menu-pop')) return;
  act('drag_window');
});
async function act(action, payload=''){
  try{
    await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,payload:String(payload)})});
    await refresh();
  }catch(e){}
}
function pickTab(t){document.getElementById('menu-pop').classList.remove('open');act(t);}
function esc(s){return String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function renderHud(d){
  const s=d.step||{}; const pct=s.total?Math.min(100,Math.round((s.index/s.total)*100)):0;
  const rws=(s.rewards||[]).map(r=>`<span class="pill">${esc(r)}</span>`).join('');
  const bHtml=(d.bonuses||[]).slice(0,2).map(b=>`<div class="bonus-line">★ Bônus: ${esc(b.title)}</div>`).join('');
  return `
    <div class="hud-head">
      <div class="area-title">Ato ${d.act} · ${esc(d.areaName)} ${d.areaLevel>0?`(Nv ${d.areaLevel})`:''}</div>
      <div class="timer">${esc(d.elapsed)}</div>
    </div>
    <div class="prog-track"><div class="prog-fill" style="width:${pct}%"></div></div>
    <div class="meta-row"><span>${esc(d.character)}${d.level>0?' · Nv '+d.level:''} · Mortes: ${d.deaths}</span><span>${d.obsPort>0?'OBS :'+d.obsPort:''}</span></div>
    <div class="card">
      <div class="step-title">[${s.index||1}/${s.total||1}] ${esc(s.title||'')}</div>
      ${s.notes?`<div class="step-notes">${esc(s.notes)}</div>`:''}
      ${rws?`<div class="pills">${rws}</div>`:''}
    </div>
    ${d.nextStep?`<div class="next-line">Próximo: ${esc(d.nextStep)}</div>`:''}
    ${bHtml}
  `;
}
function renderLayout(d){
  const ly=d.layout||{};
  const svgUrl=ly.areaId&&ly.activeVar?`/assets/layouts/${encodeURIComponent(ly.areaId)}/${encodeURIComponent(ly.activeVar)}.svg`:'';
  const lbl=(ly.labels||[]).join(' · ');
  const acts=(d.actBonuses||[]).slice(0,3).map(b=>`<span class="pill gold">[${esc(b.where)}] ${esc(b.title)}</span>`).join('');
  return `
    <div class="hud-head">
      <div class="area-title">Mapa: ${esc(d.areaName)} (${esc(ly.areaId||'-')})</div>
      <div class="row"><button class="btn" onclick="act('layout_prev')">◀ Var</button><button class="btn" onclick="act('layout_next')">Var ▶</button></div>
    </div>
    <div class="svg-box">${svgUrl?`<img src="${svgUrl}" alt="Layout SVG"/>`:'<span style="color:var(--muted)">Sem SVG para esta área</span>'}</div>
    ${lbl?`<div class="step-notes" style="color:var(--copper-2)">Pontos: ${esc(lbl)}</div>`:''}
    ${acts?`<div class="pills">${acts}</div>`:''}
  `;
}
function renderTree(d){
  const t=d.tree||{}; const nodes=t.nodes||[];
  const z=t.zoom||1, px=t.panX||0, py=t.panY||0;
  const byId={}; nodes.forEach(n=>byId[n.id]=n);
  let edges=''; let dots='';
  nodes.forEach(n=>{
    const x1=(n.x+px)*z+255, y1=(n.y+py)*z+130;
    (n.neighbors||[]).forEach(nb=>{
      const m=byId[nb]; if(m && nb>n.id){
        const x2=(m.x+px)*z+255, y2=(m.y+py)*z+130;
        edges+=`<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#4a3c2e" stroke-width="1.3"/>`;
      }
    });
    const col=n.status==='Manter'?'#9cc0f0':(n.status==='Remover'?'#ec6a5a':'#7fd18b');
    const r=n.isKeystone?8:(n.isNotable?6:4.2);
    dots+=`<circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="${r}" fill="#181613" stroke="${col}" stroke-width="2"><title>${esc(n.name)} [${n.minL}-${n.maxL}]</title></circle>`;
    if(n.isKeystone||n.isNotable){
      dots+=`<text x="${(x1+r+3).toFixed(1)}" y="${(y1+3).toFixed(1)}" fill="${col}" font-size="9.5">${esc(n.name.slice(0,22))}</text>`;
    }
  });
  const sks=(t.skills||[]).slice(0,5).map(s=>`<span class="pill">${esc(s.name)}</span>`).join('');
  const sls=(t.slots||[]).slice(0,3).map(s=>`<span class="pill gold">${esc(s.slot)}: ${esc(s.summary)}</span>`).join('');
  return `
    <div class="hud-head">
      <div class="area-title" style="font-size:12.5px">${esc(t.title)}</div>
      <div class="row">
        <button class="btn gold" onclick="act('tree_open_file')">Abrir .build</button>
        <button class="btn" onclick="act('tree_import')">Imp Clip</button>
        <button class="btn" onclick="act('tree_zin')">+</button>
        <button class="btn" onclick="act('tree_zout')">-</button>
        <button class="btn" onclick="act('tree_reset')">Rst</button>
      </div>
    </div>
    ${t.ascendancy||t.totalSkills?`<div class="meta-row"><span>Asc: ${esc(t.ascendancy||'-')} · ${esc(t.author||'')}</span><span>${t.totalSkills} gemas · ${t.totalSlots} slots</span></div>`:''}
    <svg class="tree-svg" viewBox="0 0 510 260">${edges}${dots}</svg>
    ${sks?`<div class="pills">${sks}</div>`:''}
    ${sls?`<div class="pills">${sls}</div>`:''}
  `;
}
function renderEconomy(d){
  const ec=d.economy||{};
  if(ec.showStash){
    const tab=ec.stashTab||{}; const slots=tab.slots||[];
    let minX=1e9,minY=1e9,maxX=-1e9,maxY=-1e9;
    slots.forEach(s=>{minX=Math.min(minX,s.x);minY=Math.min(minY,s.y);maxX=Math.max(maxX,s.x+s.w);maxY=Math.max(maxY,s.y+s.h);});
    const spanX=Math.max(100,maxX-minX), spanY=Math.max(100,maxY-minY);
    const sc=Math.min(470/spanX,245/spanY);
    const htmlSlots=slots.map(s=>{
      const l=10+(s.x-minX)*sc, tp=8+(s.y-minY)*sc, w=Math.max(26,s.w*sc), h=Math.max(24,s.h*sc);
      const pr=s.exalted>=100?Math.round(s.exalted)+'ex':(s.exalted>0?s.exalted.toFixed(1)+'ex':'-');
      return `<div class="stash-slot ${s.exalted>=10?'hi':''}" style="left:${l}px;top:${tp}px;width:${w}px;height:${h}px" title="${esc(s.name)}">
        <span class="nm">${esc(s.name.replace('orb of ','').replace('essence of ',''))}</span><span class="pr">${pr}</span></div>`;
    }).join('');
    return `
      <div class="hud-head">
        <div class="area-title">Baú F7 · Aba: ${esc(tab.id||'quad')}</div>
        <div class="row">
          <button class="btn" onclick="act('eco_tab_prev')">◀ Aba</button>
          <button class="btn" onclick="act('eco_tab_next')">Aba ▶</button>
          <button class="btn" onclick="act('eco_toggle_stash')">Lista</button>
        </div>
      </div>
      <div class="stash-wrap">${htmlSlots}</div>
    `;
  }
  const rows=(ec.entries||[]).slice(0,14).map(e=>`<div class="meta-row" style="padding:3px 0;border-bottom:1px solid var(--line)"><span style="color:var(--text)">${esc(e.name)}</span><span class="timer" style="font-size:12px">${e.exalted.toFixed(2)} ex</span></div>`).join('');
  return `
    <div class="hud-head">
      <div class="area-title">Economia poe.ninja · 1 Div ≈ ${Number(ec.divineInExalted||0).toFixed(1)} Ex</div>
      <div class="row"><button class="btn gold" onclick="act('eco_toggle_stash')">Baú F7</button><button class="btn" onclick="act('eco_refresh')">Atualizar</button></div>
    </div>
    <div class="card">${rows}</div>
  `;
}
function renderBuilds(d){
  const b=d.builds||{}; const list=b.items||[]; const cur=list[b.selectedIdx]||list[0];
  const img=cur?`/assets/builds/${esc(cur.id)}.webp`:'';
  const cards=list.map(it=>`<button class="btn ${it.idx===b.selectedIdx?'active':''}" onclick="act('select_build',${it.idx})">${esc(it.name)}</button>`).join('');
  return `
    <div class="hud-head"><div class="area-title">Guias de Build</div></div>
    ${cur?`<div class="card" style="flex-direction:row;gap:10px;align-items:center">
      ${img?`<img src="${img}" onerror="this.style.display='none'" style="width:64px;height:64px;border-radius:8px;border:1px solid #86603a;object-fit:cover"/>`:''}
      <div><div class="step-title">${esc(cur.name)}</div><div class="bonus-line">${esc(cur.className)} (${esc(cur.ascendancy)}) · ${esc(cur.creator)}</div><div class="step-notes">${esc(cur.summary)}</div></div>
    </div>`:''}
    <div class="row">${cards}</div>
  `;
}
function renderOther(d){
  if(d.mode==='regex'){
    return `<div class="area-title">Regex Rápidos (1-9)</div><div class="grid2">${(d.regex||[]).slice(0,9).map(r=>`<div class="card" style="cursor:pointer" onclick="act('regex',${r.idx})"><div class="step-title" style="font-size:12px">${r.idx+1}. ${esc(r.name)}</div><div class="step-notes" style="font-size:11px">${esc(r.desc)}</div></div>`).join('')}</div>`;
  }
  if(d.mode==='craft'){
    const c=d.craft||{};
    return `<div class="hud-head"><div class="area-title">${esc(c.category)} · ${esc(c.base)} (iLvl ${c.ilvl})</div><div class="row"><button class="btn" onclick="act('craft_prev_cat')">◀</button><button class="btn" onclick="act('craft_next_cat')">▶</button></div></div>
      <div class="row"><button class="btn" onclick="act('craft_transm')">Transm</button><button class="btn" onclick="act('craft_aug')">Aug</button><button class="btn" onclick="act('craft_regal')">Regal</button><button class="btn" onclick="act('craft_alch')">Alch</button><button class="btn" onclick="act('craft_exalt')">Exalt</button><button class="btn" onclick="act('craft_chaos')">Chaos</button><button class="btn" onclick="act('craft_annul')">Annul</button><button class="btn" onclick="act('craft_scour')">Scour</button><button class="btn gold" onclick="act('craft_import')">Clip</button></div>
      <div class="card">${(c.mods||[]).length?(c.mods||[]).map(m=>`<div class="step-notes" style="cursor:pointer;color:${m.fractured?'var(--copper-2)':'var(--text)'}" onclick="act('craft_frac',${m.idx})">[${m.group}] ${m.fractured?'[FRAT] ':''}${esc(m.text)}</div>`).join(''):'<div class="step-notes">Item Normal — role com Transm ou Alch</div>'}</div>`;
  }
  if(d.mode==='price'){
    const p=d.price||{};
    return `<div class="area-title">Price Check (Ctrl+D)</div><div class="card"><div class="step-title">${esc(p.name||'Copie um item com Ctrl+D')}</div><div class="step-notes">${(p.mods||[]).map(esc).join('<br>')}</div><div class="bonus-line">${p.ok?esc(p.summary):esc(p.error||'')}</div></div>`;
  }
  if(d.mode==='compare'){
    const c=d.compare||{};
    return `<div class="hud-head"><div class="area-title">Comparador &amp; PoB2</div><button class="btn gold" onclick="act('cmp_upgrader')">Buscar Upgrades</button></div>
      <div class="card"><div class="step-title">${esc(c.verdict||'Aperte Ctrl+Shift+C em 2 itens')}</div><div class="step-notes">${(c.reasons||[]).map(esc).join('<br>')}</div>${(c.upgrades||[]).map(u=>`<div class="next-line">+${u.delta.toFixed(1)} · ${esc(u.price)} — ${esc(u.name)}</div>`).join('')}</div>`;
  }
  if(d.mode==='instill'){
    const ins=d.instill||{};
    return `<div class="hud-head"><div class="area-title">Instill (${ins.total||0} receitas)</div><button class="btn gold" onclick="act('instill_clip')">Filtrar Clip</button></div>
      <div class="card">${(ins.items||[]).slice(0,12).map(x=>`<div class="meta-row"><span style="color:var(--copper-2)">${esc(x.notable)}</span><span style="color:var(--blue)">${esc(x.oils)}</span></div>`).join('')}</div>`;
  }
  if(d.mode==='live'){
    return `<div class="hud-head"><div class="area-title">Live Search Trade2</div><button class="btn gold" onclick="act('live_add')">+ Colar URL</button></div>
      <div class="card">${(d.live||[]).length?(d.live||[]).map(e=>`<div><div class="meta-row"><span>[${esc(e.league)}] ${esc(e.searchId.slice(0,12))} · ${esc(e.status)} (${e.hits})</span><button class="btn" onclick="act('live_del',${e.idx})">Fechar</button></div>${(e.items||[]).map(h=>`<div class="meta-row" style="padding-left:10px"><span class="pill gold">${esc(h.name)} (${esc(h.price)})</span>${h.whisper?`<button class="btn" onclick="act('live_whisp',${h.idx})">Whisper</button>`:''}</div>`).join('')}</div>`).join(''):'<div class="step-notes">Copie URL de Live Search e clique + Colar URL</div>'}</div>`;
  }
  if(d.mode==='filter'){
    const fl=d.filters||{};
    return `<div class="hud-head"><div class="area-title">Filtros de Loot</div><button class="btn" onclick="act('filter_refresh')">Atualizar</button></div>
      <div class="row">${(fl.items||[]).map(f=>`<button class="btn ${f.idx===fl.selectedIdx?'active':''}" onclick="act('filter_sel',${f.idx})">${esc(f.name)}</button>`).join('')}</div>
      <div class="row"><button class="btn gold" onclick="act('filter_inject')">Injetar Campanha (.bak)</button><button class="btn" onclick="act('filter_reload')">/itemfilter</button></div>`;
  }
  return '';
}
async function refresh(){
  try{
    const r=await fetch('/api/state'); const d=await r.json(); lastState=d;
    const lockBtn=document.getElementById('btn-lock');
    lockBtn.textContent=d.hudLocked?'Lck':'Mov';
    lockBtn.classList.toggle('active',!d.hudLocked);
    document.getElementById('act-img').src=`/assets/art/act-${Math.min(4,Math.max(1,d.act||1))}.webp`;
    const c=document.getElementById('content');
    if(d.mode==='hud') c.innerHTML=renderHud(d);
    else if(d.mode==='layout') c.innerHTML=renderLayout(d);
    else if(d.mode==='tree') c.innerHTML=renderTree(d);
    else if(d.mode==='economy') c.innerHTML=renderEconomy(d);
    else if(d.mode==='build') c.innerHTML=renderBuilds(d);
    else c.innerHTML=renderOther(d);
    const ft=document.getElementById('foot');
    if(d.status){ft.textContent=d.status;ft.className='foot status-on';}
    else{ft.textContent='F6 Regex · Ctrl+D Preço · Alt+L Mapa · Alt+T Árvore · F7 Baú';ft.className='foot';}
  }catch(e){}
}
refresh(); setInterval(refresh, 450);
</script>
</body>
</html>"""

const NimBridgeJs* = """(function(){
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const listeners = {};
  let pendingPriceShow = null;
  const emit = (ch, payload) => {
    const list = listeners[ch];
    if (ch === 'price:show') {
      if (payload && payload.text) void fetchSellValueForCard(payload.text);
      if (!list || !list.length) { pendingPriceShow = payload; return; }
    }
    if (ch === 'price:sell-value') {
      renderSellValueCard(payload);
    }
    (list || []).forEach(fn => { try { fn(payload); } catch {} });
  };
  const escHtml = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const renderSellValueCard = (sv) => {
    if (!sv || !sv.ok || !location.hash.startsWith('#/price')) return;
    let card = document.getElementById('nim-sell-value-card');
    if (!card) {
      card = document.createElement('div');
      card.id = 'nim-sell-value-card';
      card.style.cssText = 'position:fixed;top:6px;left:6px;right:6px;z-index:999998;background:rgba(18,20,24,0.97);border:1px solid #c9a27a;border-radius:6px;padding:8px 10px;color:#ece5d8;font:12px/1.35 "Segoe UI",system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.7);';
      (document.body || document.documentElement).appendChild(card);
    }
    const nmPt = sv.name_pt || sv.name_en || '';
    const nmEn = sv.name_en || '';
    const title = (nmPt && nmEn && nmPt !== nmEn) ? `${nmPt} (${nmEn})` : (nmPt || nmEn);
    const vCol = (sv.est_exalted >= 25) ? '#55d694' : (sv.est_exalted >= 2 ? '#f0c99a' : (sv.est_exalted >= 0.8 ? '#ffd36e' : '#b8b0a3'));
    const reasons = (sv.reasons || []).slice(0, 3).map(r => `<div style="font-size:10.5px;color:#bfb6a8;">• ${escHtml(r)}</div>`).join('');
    const dbLink = sv.poe2db_url ? `<a href="${escHtml(sv.poe2db_url)}" target="_blank" style="color:#d6b286;text-decoration:underline;font-size:10.5px;margin-right:8px;">poe2db.tw/pt</a>` : '';
    const trLink = sv.trade_search_url ? `<a href="${escHtml(sv.trade_search_url)}" target="_blank" style="color:#9cc9f5;text-decoration:underline;font-size:10.5px;">Trade</a>` : '';
    card.innerHTML =
      `<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">` +
        `<strong style="color:#f0c99a;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(title)}</strong>` +
        `<button id="nim-sv-x" type="button" style="background:none;border:0;color:#c9a27a;cursor:pointer;font-size:13px;padding:0 2px;">✕</button>` +
      `</div>` +
      `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-top:3px;">` +
        `<span style="font-size:13.5px;font-weight:700;color:${vCol};">${escHtml(sv.price_display || (sv.est_exalted + ' Ex'))}</span>` +
        `<span style="font-size:10px;font-weight:700;padding:1px 6px;border-radius:3px;border:1px solid ${vCol};color:${vCol};">${escHtml(sv.sell_verdict || '')}</span>` +
      `</div>` +
      `<div style="font-size:10px;color:#9e9587;margin-top:2px;">Fonte: ${escHtml(sv.source || '')} · MBVM: ${sv.kb_from_mbvm ? 'ativo' : 'fallback'}</div>` +
      reasons +
      `<div style="margin-top:4px;display:flex;justify-content:space-between;align-items:center;">` +
        `<div>${dbLink}${trLink}</div>` +
        `<button id="nim-sv-live" type="button" style="background:#2d2217;color:#f0c99a;border:1px solid #c9a27a;border-radius:3px;padding:1px 6px;font-size:10px;cursor:pointer;">Atualizar ao vivo</button>` +
      `</div>`;
    const xb = document.getElementById('nim-sv-x');
    if (xb) xb.onclick = () => card.remove();
    const lb = document.getElementById('nim-sv-live');
    if (lb) lb.onclick = () => { if (window.__nimLastPriceText) void fetchSellValueForCard(window.__nimLastPriceText, true); };
  };
  const fetchSellValueForCard = async (rawText, liveTrade = false) => {
    window.__nimLastPriceText = rawText;
    const sv = await postJson('/api/price/sell-value', { itemText: String(rawText ?? ''), liveTrade: !!liveTrade, skipNetwork: false });
    if (sv && sv.ok) renderSellValueCard(sv);
  };
  const on = (ch) => (cb) => {
    (listeners[ch] = listeners[ch] || []).push(cb);
    return () => { listeners[ch] = (listeners[ch] || []).filter(f => f !== cb); };
  };
  const postJson = (url, body) => fetch(url, {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body ?? {})
  }).then(r => r.json()).catch(() => ({ ok: false }));
  const getJson = (url, d = null) => fetch(url).then(r => r.json()).catch(() => d);
  const postAct = (action, payload = '') => postJson('/api/action', { action, payload: String(payload ?? '') });

  const ovSize = (kind, w, h) => {
    const dpr = window.devicePixelRatio || 1;
    const nw = Math.round(Math.max(64, (Number(w) || 320) + 4) * dpr);
    const nh = Math.round(Math.max(64, (Number(h) || 180) + 4) * dpr);
    const key = '__nimSz_' + kind;
    if (window[key] !== nw + 'x' + nh) {
      window[key] = nw + 'x' + nh;
      void postJson('/api/overlay/size', { kind, w: nw, h: nh });
    }
  };
  const ovRects = (kind, rects) => {
    const dpr = window.devicePixelRatio || 1;
    const scaled = (Array.isArray(rects) ? rects : []).map(r => ({
      x: (Number(r.x) || 0) * dpr, y: (Number(r.y) || 0) * dpr,
      w: (Number(r.w) || 0) * dpr, h: (Number(r.h) || 0) * dpr
    }));
    void postJson('/api/overlay/rects', { kind, rects: scaled });
  };

  let evtSeq = 0;
  let eventsInFlight = false;
  async function pollEvents() {
    if (eventsInFlight) return;
    eventsInFlight = true;
    try {
      const r = await fetch('/api/events?since=' + evtSeq);
      if (!r.ok) return;
      const j = await r.json();
      if (j && typeof j.seq === 'number') evtSeq = j.seq;
      if (j && Array.isArray(j.events)) {
        j.events.forEach(ev => emit(ev.ch, ev.data));
      }
    } catch {} finally {
      eventsInFlight = false;
    }
  }
  setInterval(pollEvents, 120);

  let lastArea = '', lastLv = 0, lastChar = '', seeded = false;
  let lastState = null;
  let syncInFlightRef = { p: null };
  const syncFromNim = async (emitEvents = true) => {
    if (syncInFlightRef.p) return syncInFlightRef.p;
    syncInFlightRef.p = (async () => {
      try {
        const r = await fetch('/api/state');
        const d = await r.json();
        lastState = d;
        if (!emitEvents) return;
        const charName = d.characterName || (d.character && d.character !== 'Exilado' ? d.character : '');
        if (d.level > 0 && charName && (d.level !== lastLv || charName !== lastChar)) {
          lastLv = d.level; lastChar = charName;
          emit('log:event', { type: 'level', character: charName, className: d.className || '', level: d.level, initial: !seeded });
        }
        if (d.areaId && d.areaId !== lastArea) {
          lastArea = d.areaId;
          emit('log:event', { type: 'area', areaId: d.areaId, areaLevel: d.areaLevel || 1, initial: !seeded });
          emit('layouts:area', { areaId: d.areaId, seed: '' });
        }
        if (!seeded) {
          seeded = true;
          emit('log:event', { type: 'status', ok: true, file: d.clientLogPath || 'Client.txt' });
          emit('env:update', { focusDetection: true, poeFocused: true, appFocused: true, idleSec: 0 });
        }
      } catch {}
    })().finally(() => { syncInFlightRef.p = null; });
    return syncInFlightRef.p;
  };
  setInterval(() => { if (seeded) void syncFromNim(true); }, 600);

  const defaultConfig = () => {
    const base = {
      version: 21,
      log: { file: lastState?.clientLogPath || null, character: '' },
      guide: { showOptionals: true, autoAdvance: true },
      timer: { enabled: true, autoStart: true },
      hud: { enabled: true, locked: true, onlyWithGame: false, opacity: 0.94, showTimers: true, hideOutsideCampaign: true, scale: 1, sizes: {}, layout: 'panel' },
      hotkeys: { prev: '', next: '', pause: '', toggleHud: 'Alt+H', guideHold: 'Escape', openGuide: '', omnikey: 'Capslock', hideout: 'F5', macroMenu: 'F3', regexMenu: 'F6', priceCheck: 'Ctrl+D', priceLocked: 'Ctrl+Alt+D', pobCompare: 'Ctrl+Shift+C', zoneLayouts: 'Alt+L', passiveTree: 'Alt+T', stashPrices: 'F7', runeshape: 'Alt+R', followBuild: 'Alt+B', liveSearch: 'F8' },
      layouts: { enabled: true, pos: null, pinned: false },
      anoints: { stock: {}, reforge: false, sortDesc: false },
      gems: { enabled: true, pos: null, pinned: false },
      tree: { enabled: true, pos: null, scale: 1, opacity: 0.8, follow: true, pinned: false },
      stash: { enabled: true, tab: 'currency1', min: 1, offsetX: 0, offsetY: 0, folders: {} },
      runes: { enabled: true, pos: null, pinned: false },
      follow: { enabled: true, activeId: '', notify: true, pos: null, pinned: false },
      live: { card: true, sound: true, volume: 0.6, pos: null, pinned: false },
      price: { enabled: true, league: lastState?.league || '', statRange: 10, exact: true, listing: 'securable', coreCurrency: 'exalted', showSeller: false, accountName: '', defaultAll: false, restoreClipboard: false },
      pob: { enabled: !!lastState?.pobInstalled, pobPath: lastState?.pobDir || '', activeProfileId: '', profiles: [], overlayPosition: 'cursor' },
      macros: { items: [{ id: 'm-hideout', label: 'Hideout', command: '/hideout' }] },
      itemInfo: { enabled: true, omnikey: true },
      updates: { autoCheck: false },
      ui: { lang: 'pt-BR', gameNames: 'pt', appScale: 1, welcomed: true },
      window: { escMenu: true, startMinimized: false, disableGpu: false },
      obs: { enabled: false, port: 43120, key: '' },
      mapInfo: { enabled: true, ranks: {}, hidden: {}, profile: 'Padrão', profiles: {}, interest: {}, mins: {}, farmProfile: 'Currency', farmProfiles: {} },
      regex: { saved: [], seeded: true, quick: { onlyFavorites: true, closeAfter: true, remember: true } }
    };
    const saved = lsGet('gde.nim.config', null);
    return saved ? Object.assign({}, base, saved, { ui: Object.assign({}, base.ui, saved.ui || {}, { welcomed: true }) }) : base;
  };

  const isOverlayPopup = /^#\/(hud|layouts|regex-quick|macros|price|price-tip|compare|item|gems|tree|stash-prices|runes|follow|notice|live-card|castles-card|widget\/)/.test(location.hash);
  const calcOverlayZoom = (cfg) => {
    const user = Number(cfg?.hud?.scale) || 1;
    return Math.max(0.4, Math.min(3, (screen.height / 1080) * 0.69696 * user));
  };
  let curOverlayZoom = 1;
  const applyOverlayZoom = (cfg) => {
    if (!isOverlayPopup) return;
    curOverlayZoom = calcOverlayZoom(cfg);
    document.documentElement.style.zoom = String(curOverlayZoom);
  };
  if (isOverlayPopup) {
    applyOverlayZoom(defaultConfig());
    on('config:changed')((cfg) => applyOverlayZoom(cfg));
  }

  const api = {
    isElectron: true,
    config: {
      get: async () => {
        await syncFromNim(false);
        const disk = await getJson('/api/app-config', null);
        const d = defaultConfig();
        const merged = (disk && typeof disk === 'object')
          ? Object.assign({}, d, disk, { ui: Object.assign({}, d.ui, disk.ui || {}, { welcomed: true }) })
          : d;
        applyOverlayZoom(merged);
        return merged;
      },
      set: async (cfg) => {
        lsSet('gde.nim.config', cfg);
        void postJson('/api/app-config', cfg || {});
        applyOverlayZoom(cfg);
        emit('config:changed', cfg);
        return true;
      },
      onChanged: on('config:changed'),
    },
    state: {
      get: async () => {
        const d = await getJson('/api/app-state', null);
        if (d && Object.keys(d).length) return d;
        return lsGet('gde.nim.appstate', {});
      },
      set: async (data) => {
        lsSet('gde.nim.appstate', data);
        void postJson('/api/app-state', data || {});
        return true;
      },
    },
    log: {
      onEvent: on('log:event'),
      status: async () => { await syncFromNim(false); return { ok: true, file: lastState?.clientLogPath || 'Client.txt' }; },
      restart: async () => { seeded = false; lastArea = ''; lastLv = 0; lastChar = ''; await syncFromNim(true); return { ok: true, file: lastState?.clientLogPath || 'Client.txt' }; },
      candidates: async () => lastState?.clientLogPath ? [lastState.clientLogPath] : [],
      pick: async () => { const r = await postJson('/api/log/pick', {}); return r?.file || null; },
    },
    env: {
      onUpdate: on('env:update'),
      keyCapture: (flag) => { void postJson('/api/env/key-capture', { on: !!flag }); },
    },
    sessions: {
      reveal: () => { void postJson('/api/sessions/reveal', {}); },
    },
    clipboard: {
      write: async (txt) => { await postAct('clip_write', txt); return true; },
    },
    files: {
      saveExport: async (fileName, content) => { const r = await postJson('/api/files/save-export', { fileName, content }); return r?.path || null; },
      openExports: async () => { await postJson('/api/files/open-exports', {}); return true; },
      openItemLog: async () => { await postJson('/api/files/open-item-log', {}); return true; },
      openDebugLog: async () => { await postJson('/api/files/open-debug-log', {}); return true; },
      openExternal: async (url) => { await postAct('open_external', url); return true; },
    },
    channel: {
      get: async () => getJson('/api/channel/get', { active: false, creator: null, creators: [] }),
      refresh: async () => postJson('/api/channel/refresh', {}),
      onStatus: on('channel:status'),
    },
    obs: {
      status: async () => getJson('/api/obs/status', { running: (lastState?.obsPort || 0) > 0, port: lastState?.obsPort || 0 }),
      onAppView: on('obs:app-view'),
      onAppSnapshot: on('obs:app-snapshot'),
      appEvent: (payload) => {
        const layer = location.hash.startsWith('#/hud') ? 'hud' : 'main';
        void postJson('/api/obs/app-event', { name: layer, event: payload || {} });
      },
    },
    update: {
      get: async () => getJson('/api/update/get', { available: false, version: '0.9.4-nim.7' }),
      check: async () => postJson('/api/update/check', {}),
      install: async () => postJson('/api/update/install', {}),
      onStatus: on('update:status'),
    },
    macros: {
      onShow: on('macros:show'),
      run: (i) => { void postJson('/api/macros/run', { index: i }); },
      close: () => { void postJson('/api/overlay/close', { kind: 'macros' }); },
      size: (h) => ovSize('macros', 300, h),
    },
    layouts: {
      onShow: (cb) => {
        const u = on('layouts:show')(cb);
        if (lastState?.areaId) setTimeout(() => cb({ areaId: lastState.areaId, seed: '' }), 20);
        else syncFromNim().then(() => { if (lastState?.areaId) cb({ areaId: lastState.areaId, seed: '' }); });
        return u;
      },
      onArea: (cb) => {
        const u = on('layouts:area')(cb);
        if (lastState?.areaId) setTimeout(() => cb({ areaId: lastState.areaId, seed: '' }), 20);
        return u;
      },
      size: (w, h) => ovSize('layouts', w, h),
      close: () => { void postJson('/api/overlay/close', { kind: 'layouts' }); },
      dragStart: () => { void postJson('/api/overlay/drag-start', { kind: 'layouts' }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      pin: (pinned) => { void postJson('/api/overlay/pin', { kind: 'layouts', pinned: !!pinned }); },
      resetPosition: () => { void postJson('/api/overlay/reset-pos', { kind: 'layouts' }); },
    },
    regex: {
      onShow: on('regex:show'),
      onKey: on('regex:key'),
      pick: (id, variant) => { void postJson('/api/regex/pick', { id, variant }); },
      close: () => { void postJson('/api/overlay/close', { kind: 'regex' }); },
      size: (h) => ovSize('regex', 380, h),
    },
    item: {
      onShow: on('item:show'),
      size: (h) => ovSize('item', 420, h),
      hide: () => { void postJson('/api/overlay/close', { kind: 'item' }); },
      interactive: (flag) => { void postJson('/api/item/interactive', { on: !!flag }); },
      craftOfExile: (text) => { void postJson('/api/item/craft', { text: String(text ?? '') }); },
      openInSimulator: (text) => { void postJson('/api/item/simulator', { text: String(text ?? '') }); },
      onOpenInSimulator: on('item:simulator'),
    },
    compare: {
      onState: on('compare:state'),
      size: (h) => ovSize('compare', 440, h),
      close: () => { void postJson('/api/overlay/close', { kind: 'compare' }); },
      dragStart: () => { void postJson('/api/overlay/drag-start', { kind: 'compare' }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      pin: (pinned) => { void postJson('/api/overlay/pin', { kind: 'compare', pinned: !!pinned }); },
      openFromItem: (text) => { void postJson('/api/compare/open-from-item', { text: String(text ?? '') }); },
      translated: (seq, text) => { void postJson('/api/compare/translated', { seq: Number(seq), text: text == null ? null : String(text) }); },
    },
    pob: {
      status: async () => getJson('/api/pob/status', { state: 'idle', running: false, pobPath: lastState?.pobDir || '', buildPath: '', lastError: '' }),
      onStatus: on('pob:status'),
      discover: async (savedPath) => postJson('/api/pob/discover', { savedPath: String(savedPath || '') }),
      validate: async (pobPath) => postJson('/api/pob/validate', { pobPath: String(pobPath || '') }),
      pickFolder: async () => { const r = await postJson('/api/pob/pick-folder', {}); return r?.path || null; },
      pickXml: async () => { const r = await postJson('/api/pob/pick-xml', {}); return r?.path || null; },
      importCode: async (input, profileId) => postJson('/api/pob/import-code', { input: String(input || ''), profileId: String(profileId || '') }),
      loadBuild: async (opts) => postJson('/api/pob/load-build', opts || {}),
      listPresets: async () => getJson('/api/pob/list-presets', { presets: [] }),
      setPreset: async (opts) => postJson('/api/pob/set-preset', opts || {}),
      evaluate: async (opts) => postJson('/api/pob/evaluate', opts || {}),
      damageSkills: async (opts) => postJson('/api/pob/damage-skills', opts || {}),
      deleteXml: async (filePath) => { const r = await postJson('/api/pob/delete-xml', { filePath: String(filePath || '') }); return !!r?.ok; },
      buildData: async (profileId) => getJson('/api/pob/build-data?profileId=' + encodeURIComponent(String(profileId || '')), { ok: false }),
    },
    pob2: {
      tree: async (version) => getJson('/api/pob2/tree?version=' + encodeURIComponent(String(version || '')), { ok: false }),
      anoints: async () => {
        const r = await getJson('/api/pob2/anoints', null);
        if (r && r.ok) return r;
        return fetch('/data/anoints.json').then(x => x.json()).catch(() => null);
      },
      gems: async () => fetch('/data/gem-catalog.json').then(r => r.json()).catch(() => null),
    },
    anoints: {
      searchInGame: async (txt) => { await postJson('/api/anoints/search', { text: String(txt ?? '') }); return true; },
    },
    gems: {
      onShow: on('gems:show'),
      onKey: on('gems:key'),
      size: (w, h, _token) => ovSize('gems', w, h),
      pick: (search) => { void postJson('/api/gems/pick', { search: String(search ?? '') }); },
      close: () => { void postJson('/api/overlay/close', { kind: 'gems' }); },
      dragStart: () => { void postJson('/api/overlay/drag-start', { kind: 'gems' }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      pin: (pinned) => { void postJson('/api/overlay/pin', { kind: 'gems', pinned: !!pinned }); },
      resetPosition: () => { void postJson('/api/overlay/reset-pos', { kind: 'gems' }); },
    },
    tree: {
      onShow: on('tree:show'),
      onKey: on('tree:key'),
      onPan: on('tree:pan'),
      setRects: (rects) => ovRects('tree', rects),
      saveView: (v) => { void postJson('/api/tree/save-view', v || {}); },
      close: () => { void postJson('/api/overlay/close', { kind: 'tree' }); },
      resetPosition: () => { void postJson('/api/overlay/reset-pos', { kind: 'tree' }); },
    },
    whiteboard: {
      onShow: on('whiteboard:show'),
      onMode: on('whiteboard:mode'),
      onKey: on('whiteboard:key'),
      setMode: (play) => { void postJson('/api/whiteboard/mode', { play: play === true }); },
      setRects: (rects) => { void postJson('/api/whiteboard/rects', { rects: Array.isArray(rects) ? rects : [] }); },
      savePrefs: (prefs) => { void postJson('/api/whiteboard/prefs', prefs || {}); },
      resetPosition: () => { void postJson('/api/whiteboard/reset-position', {}); },
      savePng: async (dataUrl) => postJson('/api/whiteboard/save-png', { dataUrl: String(dataUrl ?? '') }),
      close: () => { void postJson('/api/whiteboard/close', {}); },
    },
    stash: {
      onShow: on('stash:show'),
      rects: (rects) => ovRects('stash', rects),
      setTab: (tab) => { void postJson('/api/stash/set-tab', { tab: String(tab ?? '') }); },
    },
    runes: {
      onShow: on('runes:show'),
      size: (w, h) => ovSize('runes', w, h),
      close: () => { void postJson('/api/overlay/close', { kind: 'runes' }); },
      dragStart: () => { void postJson('/api/overlay/drag-start', { kind: 'runes' }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      pin: (pinned) => { void postJson('/api/overlay/pin', { kind: 'runes', pinned: !!pinned }); },
      resetPosition: () => { void postJson('/api/overlay/reset-pos', { kind: 'runes' }); },
      focus: async () => { await postJson('/api/overlay/focus', { kind: 'runes' }); return true; },
      blur: () => { void postJson('/api/overlay/blur', { kind: 'runes' }); },
    },
    rewardsScan: {
      onShow: (cb) => on('rscan:show')((p) => {
        if (p && p.slot && typeof p.slot.bgraB64 === 'string') {
          try {
            const bin = atob(p.slot.bgraB64);
            const u8 = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
            p = Object.assign({}, p, { slot: { w: p.slot.w, h: p.slot.h, bgra: u8 } });
          } catch {}
        }
        cb(p);
      }),
      painted: () => { void postJson('/api/rewards-scan/painted', {}); },
      close: () => { void postJson('/api/rewards-scan/close', {}); },
    },
    character: {
      import: async (input) => {
        const s = String(input ?? '');
        if (!s.trim()) return { ok: false, code: 'empty' };
        const j = await postJson('/api/character/import', { input: s });
        return j && typeof j.ok === 'boolean' && (j.ok || j.code) ? j : { ok: false, code: 'fetch' };
      },
      openFile: async () => postJson('/api/character/open-file', {}),
      stage: async (itemSetId, treeSetId) => postJson('/api/character/stage', { itemSetId: String(itemSetId ?? ''), treeSetId: String(treeSetId ?? '') }),
    },
    follow: {
      import: async (inp) => {
        const j = await postJson('/api/follow/import', { input: String(inp ?? '') });
        if (j && j.ok && j.data) { lsSet('gde.nim.follow', j.data); emit('follow:changed', j.data); }
        return j;
      },
      active: async () => {
        const j = await getJson('/api/follow/active', null);
        if (j && typeof j.ok === 'boolean') return j;
        return { ok: true, data: lsGet('gde.nim.follow', null) };
      },
      refresh: async () => postJson('/api/follow/refresh', {}),
      searchItem: async (item) => postJson('/api/follow/item-trade', { item: item || {} }),
      setStageSkip: async (stageId, skipped) => postJson('/api/follow/stage-skip', { stageId: String(stageId ?? ''), skipped: skipped === true }),
      setStageLevel: async (stageId, level) => postJson('/api/follow/stage-level', { stageId: String(stageId ?? ''), level: level == null ? null : Number(level) }),
      fromProfile: async (profileId) => postJson('/api/follow/from-profile', { profileId: String(profileId ?? '') }),
      stop: async () => {
        lsSet('gde.nim.follow', null);
        await postJson('/api/follow/stop', {});
        emit('follow:changed', null);
        return { ok: true };
      },
      onChanged: on('follow:changed'),
      publish: (state) => { void postJson('/api/follow/publish', state || {}); },
      notify: (notice) => { void postJson('/api/follow/notify', notice || {}); },
      onViewed: on('follow:viewed'),
      onState: (cb) => {
        const unsub = on('follow:state')(cb);
        void getJson('/api/follow/state', null).then(s => {
          if (s && typeof s === 'object' && 'build' in s) { try { cb(s); } catch {} }
        });
        return unsub;
      },
      size: (w, h) => ovSize('follow', w, h),
      close: () => { void postJson('/api/overlay/close', { kind: 'follow' }); },
      dragStart: () => { void postJson('/api/overlay/drag-start', { kind: 'follow' }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      pin: (pinned) => { void postJson('/api/overlay/pin', { kind: 'follow', pinned: !!pinned }); },
      resetPosition: () => { void postJson('/api/overlay/reset-pos', { kind: 'follow' }); },
      onNotice: on('follow:notice'),
      noticeSize: (w, h) => ovSize('notice', w, h),
    },
    live: {
      state: async () => {
        const none = { searches: [], found: [], max: 10, maxSaved: 30, runMs: 3600000, warnMs: 120000 };
        const s = await getJson('/api/live/state', none);
        if (s && Array.isArray(s.searches)) return { ok: true, data: s };
        if (s && typeof s.ok === 'boolean') return s;
        return { ok: true, data: none };
      },
      addLink: async (url, name) => postJson('/api/live/add-link', { url: String(url ?? ''), name: String(name ?? '') }),
      addQuery: async (league, query, name, maxPrice) => postJson('/api/live/add-query', { league: String(league ?? ''), query, name: String(name ?? ''), maxPrice }),
      renew: async (id) => postJson('/api/live/renew', { id: String(id ?? '') }),
      start: async (id) => postJson('/api/live/start', { id: String(id ?? '') }),
      startAll: async () => postJson('/api/live/start-all', {}),
      stop: async (id) => postJson('/api/live/stop', { id: String(id ?? '') }),
      remove: async (id) => postJson('/api/live/remove', { id: String(id ?? '') }),
      clearFound: async () => postJson('/api/live/clear-found', {}),
      travel: async (key) => postJson('/api/live/travel', { key: String(key ?? '') }),
      whisper: async (key) => postJson('/api/live/whisper', { key: String(key ?? '') }),
      dismiss: (key) => { void postJson('/api/live/dismiss', { key: String(key ?? '') }); },
      openTab: () => { void postJson('/api/live/open-tab', {}); },
      onState: on('live:state'),
      onCard: on('live:card'),
      size: (w, h) => ovSize('live', w, h),
      close: () => { void postJson('/api/overlay/close', { kind: 'live' }); },
      dragStart: () => { void postJson('/api/overlay/drag-start', { kind: 'live' }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      pin: (pinned) => { void postJson('/api/overlay/pin', { kind: 'live', pinned: !!pinned }); },
      tip: (item, rowTop) => { void postJson('/api/price/tip', { item: item ?? null, rowTop: Number(rowTop) || 0 }); },
    },
    castles: {
      state: async () => {
        const none = { status: 'idle', league: '', leagues: [], updatedAt: '', fetchedAt: 0, nextAt: 0, castles: [], events: [], dayStart: null, account: '' };
        const s = await getJson('/api/castles/state', none);
        return s && typeof s.status === 'string' ? s : none;
      },
      refresh: async () => {
        const none = { status: 'idle', league: '', leagues: [], updatedAt: '', fetchedAt: 0, nextAt: 0, castles: [], events: [], dayStart: null, account: '' };
        const s = await postJson('/api/castles/refresh', {});
        return s && typeof s.status === 'string' ? s : none;
      },
      setLeague: async (league) => {
        const none = { status: 'idle', league: String(league ?? ''), leagues: [], updatedAt: '', fetchedAt: 0, nextAt: 0, castles: [], events: [], dayStart: null, account: '' };
        const s = await postJson('/api/castles/set-league', { league: String(league ?? '') });
        return s && typeof s.status === 'string' ? s : none;
      },
      watch: () => {},
      onState: on('castles:state'),
      onCard: on('castles:card'),
      size: (w, h) => ovSize('castles', w, h),
      close: () => { void postJson('/api/overlay/close', { kind: 'castles' }); },
      dragStart: () => { void postJson('/api/overlay/drag-start', { kind: 'castles' }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      pin: (pinned) => { void postJson('/api/overlay/pin', { kind: 'castles', pinned: !!pinned }); },
      openTab: () => { void postJson('/api/live/open-tab', {}); },
    },
    treq: {
      act: async (id, action) => postJson('/api/trade/whisper-action', { id: Number(id) || 0, action: String(action ?? '') }),
      onCard: on('treq:card'),
      size: () => {},
      close: () => {},
      dragStart: () => {},
      dragEnd: () => {},
      pin: () => {},
      item: async (id) => getJson('/api/trade/whispers?id=' + encodeURIComponent(String(id ?? '')), { ok: false }),
      tip: (item, rowTop) => { void postJson('/api/price/tip', { item: item ?? null, rowTop: Number(rowTop) || 0 }); },
    },
    services: {
      list: async (league, kind, force) => {
        const j = await postJson('/api/services/list', { league: String(league ?? ''), kind: String(kind ?? ''), force: force === true });
        return j && typeof j.ok === 'boolean' ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' };
      },
      me: async () => {
        const j = await getJson('/api/services/me', null);
        return j && typeof j.ok === 'boolean' ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' };
      },
      login: async () => {
        const r = await postJson('/api/services/login', {});
        if (!r || !r.ok) return { ok: false, code: r?.code || 'offline', error: r?.error || 'Servicos offline no modo Nim.' };
        const deadline = Date.now() + 300000;
        while (Date.now() < deadline) {
          await new Promise((res) => setTimeout(res, 1000));
          const st = await getJson('/api/services/login-status', null);
          if (st && st.ok && st.data) {
            if (st.data.loggedIn) return getJson('/api/services/me', { ok: false, code: 'server', error: 'Falha ao carregar perfil.' });
            if (st.data.loginWinOpen === false) {
              const code = st.data.lastError || 'cancelled';
              return { ok: false, code, error: code === 'cancelled' ? 'O login foi cancelado.' : 'Falha no login do Discord.' };
            }
          }
        }
        return { ok: false, code: 'cancelled', error: 'Tempo esgotado no login do Discord.' };
      },
      logout: async () => postJson('/api/services/logout', {}).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      addLink: async (character, account, league) => postJson('/api/services/add-link', { character: String(character ?? ''), account: String(account ?? ''), league: String(league ?? '') }).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      removeLink: async (id) => postJson('/api/services/remove-link', { id: Number(id) }).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      create: async (draft) => postJson('/api/services/create', draft || {}).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      remove: async (id) => postJson('/api/services/remove', { id: Number(id) }).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      renew: async (id) => postJson('/api/services/renew', { id: Number(id) }).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      request: async (serviceId, mode, qty) => postJson('/api/services/request', { serviceId: Number(serviceId), mode: mode === 'copy' ? 'copy' : 'whisper', qty: qty == null ? null : Number(qty) }).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      requests: async () => postJson('/api/services/requests', {}).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      vouch: async (requestId, stars, text) => postJson('/api/services/vouch', { requestId: Number(requestId), stars: Number(stars), text: String(text ?? '') }).then(j => j && j.ok ? j : { ok: false, code: 'offline', error: 'Servicos offline no modo Nim.' }),
      reminders: async () => {
        const r = await getJson('/api/services/reminders', []);
        return Array.isArray(r) ? r : [];
      },
      onReminders: on('services:reminders-changed'),
      dismissReminder: async (id) => { await postJson('/api/services/reminder-dismiss', { id: Number(id) || 0 }); },
      rateReminder: async (id, stars, text) => postJson('/api/services/reminder-rate', { requestId: Number(id) || 0, stars: Number(stars) || 0, text: String(text ?? '') }),
    },
    patrimony: {
      state: async () => {
        const none = { account: '', league: '', reading: false, progress: null, saved: null, readyAt: 0 };
        const s = await getJson('/api/patrimony/state', none);
        return s && typeof s === 'object' && !('ok' in s) ? s : none;
      },
      refresh: async () => {
        const none = { account: '', league: '', reading: false, progress: null, saved: null, readyAt: 0 };
        const s = await getJson('/api/patrimony/state', none);
        const st = s && typeof s === 'object' && !('ok' in s) ? s : none;
        const j = await postJson('/api/patrimony/refresh', {});
        return j && typeof j.ok === 'boolean' ? j : { ok: false, code: 'offline', error: 'Patrimonio offline no modo Nim.', data: st };
      },
      cancel: () => { void postJson('/api/patrimony/cancel', {}); },
      setTabs: async (off) => {
        const none = { account: '', league: '', reading: false, progress: null, saved: null, readyAt: 0 };
        const s = await postJson('/api/patrimony/set-tabs', { off: Array.isArray(off) ? off.slice(0, 300).map(t => String(t ?? '').slice(0, 40)) : [] });
        return s && typeof s === 'object' && !('ok' in s) ? s : none;
      },
      onProgress: on('patrimony:progress'),
    },
    lootfilter: {
      status: async () => getJson('/api/lootfilter/status', { gameDir: '', online: [], active: null, changes: 0 }),
      pickFolder: async () => postJson('/api/lootfilter/pick-folder', {}),
      select: async (file) => postJson('/api/lootfilter/select', { file: String(file ?? '') }),
      view: async () => getJson('/api/lootfilter/view', { error: 'no-filter' }),
      edit: async (intent) => postJson('/api/lootfilter/edit', intent),
      undo: async (index) => postJson('/api/lootfilter/undo', { index: Number(index) }),
      resetLook: async (target) => postJson('/api/lootfilter/reset-look', target),
      reset: async (categories) => postJson('/api/lootfilter/reset', categories),
      apply: async () => postJson('/api/lootfilter/apply', {}),
      fetchUpdate: async () => postJson('/api/lootfilter/fetch-update', {}),
      sounds: async () => getJson('/api/lootfilter/sounds', { builtin: [], custom: [] }),
      sound: async (pick) => postJson('/api/lootfilter/sound', pick),
      authorList: async (mode) => {
        const j = await postJson('/api/lootfilter/author-list', { mode: String(mode ?? 'cache') });
        return j && typeof j === 'object' && ('filters' in j || 'error' in j) ? j : { error: 'offline' };
      },
      authorCheck: async () => {
        const j = await postJson('/api/lootfilter/author-check', {});
        return j && typeof j === 'object' && ('filters' in j || 'error' in j) ? j : { error: 'offline' };
      },
      authorOpen: async (id) => {
        const j = await postJson('/api/lootfilter/author-open', { id: String(id ?? '') });
        return j && typeof j === 'object' && ('filters' in j || 'error' in j) ? j : { error: 'offline' };
      },
      buildStatus: async () => getJson('/api/lootfilter/build-status', { ok: false, error: 'offline' }),
      buildSync: async (opts) => postJson('/api/lootfilter/build-sync', opts || {}),
      buildReload: async () => postJson('/api/lootfilter/build-reload', {}),
      onBuildUpdated: on('lootfilter:build-updated'),
      onUpdate: on('lootfilter:update'),
    },
    pobTrader: {
      getMeta: async (opts) => postJson('/api/pob-trader/meta', opts || {}),
      detectSlot: async (opts) => postJson('/api/pob-trader/detect-slot', opts || {}),
      listSlotMods: async (opts) => postJson('/api/pob-trader/slot-mods', opts || {}),
      searchUpgrades: async (opts) => postJson('/api/pob-trader/search-upgrades', opts || {}),
      evaluateUrl: async (opts) => postJson('/api/pob-trader/evaluate-url', opts || {}),
      onProgress: on('pob-trader:progress'),
      openFromItem: (text) => { void postJson('/api/pob-trader/open-from-item', { text: String(text ?? '') }); },
      onOpenFromItem: on('pob-trader:open-from-item'),
    },
    price: {
      onShow: (cb) => {
        const unsub = on('price:show')(cb);
        if (pendingPriceShow) {
          const p = pendingPriceShow;
          pendingPriceShow = null;
          if (p && p.text) void fetchSellValueForCard(p.text);
          try { cb(p); } catch {}
        }
        return unsub;
      },
      onSellValue: on('price:sell-value'),
      sellValue: async (itemText, liveTrade, league) => postJson('/api/price/sell-value', { itemText: String(itemText ?? ''), liveTrade: !!liveTrade, league: String(league ?? '') }),
      size: (h) => ovSize('price', 480, h),
      ready: () => {},
      close: () => { void postJson('/api/overlay/close', { kind: 'price' }); },
      dragStart: () => { void postJson('/api/overlay/drag-start', { kind: 'price' }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      pin: (flag) => { void postJson('/api/overlay/pin', { kind: 'price', pinned: !!flag }); },
      tip: (item, rowTop) => { void postJson('/api/price/tip', { item, rowTop }); },
      onTip: on('price:tip'),
      tipSize: (h) => ovSize('price-tip', 380, h),
      focus: () => { void postJson('/api/overlay/focus', { kind: 'price' }); },
      blur: () => { void postJson('/api/overlay/blur', { kind: 'price' }); },
      leagues: async (force) => getJson('/api/price/leagues' + (force ? '?force=1' : ''), { ok: true, data: { list: [{ id: 'Standard', text: 'Standard' }], suggested: 'Standard' } }),
      data: async () => getJson('/api/price/data', { ok: false, error: 'Erro ao carregar dados do trade.' }),
      statsPt: async () => getJson('/api/price/stats-pt', { ok: false, error: 'Erro ao carregar dados do trade.' }),
      openCheck: () => { void postJson('/api/price/open-check', {}); },
      forgetFailures: () => { void postJson('/api/price/forget-failures', {}); },
      search: async (league, query) => postJson('/api/price/search', { league, query }),
      fetch: async (ids, queryId) => postJson('/api/price/fetch', { ids, queryId }),
      exchange: async (league, query) => postJson('/api/price/exchange', { league, query }),
      ninja: async (league, type, force) => postJson('/api/price/ninja', { league, type, force: !!force }),
      history: async (league, force) => postJson('/api/price/history', { league: String(league ?? ''), force: force === true }),
      authStatus: async () => getJson('/api/trade/auth-status', { ok: true, data: { loggedIn: false, authenticated: false } }),
      login: async () => {
        const r = await postJson('/api/trade/auth-login', {});
        if (!r || !r.ok || (r.data && r.data.loggedIn)) return r;
        const deadline = Date.now() + 300000;
        let last = r;
        while (Date.now() < deadline) {
          await new Promise((res) => setTimeout(res, 800));
          const st = await getJson('/api/trade/auth-status', null);
          if (st && st.ok && st.data) {
            last = { ok: true, data: st.data };
            if (st.data.loggedIn || st.data.authWinOpen === false) return last;
          }
        }
        return last;
      },
      logout: async () => postJson('/api/trade/auth-logout', {}),
      whisper: (text) => { void postJson('/api/price/whisper', { text: String(text ?? '') }); },
      travel: async (token) => postJson('/api/price/travel', { token: String(token ?? '') }),
      logUnmatched: (list) => { void postJson('/api/price/log-unmatched', { list: list || [] }); },
    },
    widgets: {
      sendState: (s) => { void postJson('/api/widgets/state', s || {}); },
      onState: on('widgets:state'),
      ready: () => {},
      onRequestState: on('widgets:request-state'),
      command: (cmd) => { void postJson('/api/widgets/command', cmd || {}); },
      onCommand: on('widgets:command'),
      size: (kind, h) => ovSize('widget-' + kind, kind === 'alarm' ? 340 : 330, h),
      dragStart: (kind) => { void postJson('/api/overlay/drag-start', { kind: 'widget-' + kind }); },
      dragEnd: () => { void postJson('/api/overlay/drag-end', {}); },
      resetPosition: (kind) => { void postJson('/api/overlay/reset-pos', { kind: 'widget-' + kind }); },
    },
    hud: {
      sendState: (snap) => {
        void postJson('/api/hud-state', snap || {});
      },
      onState: on('hud:state'),
      ready: async () => {
        const pull = async () => {
          const s = await getJson('/api/hud-state', null);
          if (s && s.areaName) emit('hud:state', s);
        };
        await pull();
        setInterval(pull, 150);
      },
      onRequestState: on('hud:request-state'),
      command: (cmd) => {
        if (cmd && cmd.type === 'close') { void postAct('hud_hide'); return; }
        if (cmd && (cmd.type === 'openRoute' || cmd.type === 'route')) { void postAct('toggle_layouts_win'); return; }
        void postJson('/api/hud-command', cmd || {});
      },
      onCommand: (cb) => {
        const unsub = on('hud:command')(cb);
        setInterval(async () => {
          const arr = await getJson('/api/hud-commands', null);
          if (Array.isArray(arr)) arr.forEach(c => emit('hud:command', c));
        }, 120);
        return unsub;
      },
      setRects: (rects) => {
        const dpr = window.devicePixelRatio || 1;
        const scaled = (Array.isArray(rects) ? rects : []).map(r => ({
          x: (Number(r.x) || 0) * dpr, y: (Number(r.y) || 0) * dpr,
          w: (Number(r.w) || 0) * dpr, h: (Number(r.h) || 0) * dpr
        }));
        void postJson('/api/hud-rects', scaled);
        const panel = document.querySelector('.panel, .bar, .hud-bar');
        if (panel) {
          const isBar = panel.classList.contains('bar') || panel.classList.contains('hud-bar');
          const minW = Math.round((isBar ? 940 : 440) * (isOverlayPopup ? curOverlayZoom : 1));
          const pr = panel.getBoundingClientRect();
          const pw = Math.round(Math.max(minW, Math.ceil(pr.width) + 2) * dpr);
          const ph = Math.round(Math.max(64, Math.ceil(pr.height) + 2) * dpr);
          if (pw !== window.__nimLastHudW || ph !== window.__nimLastHudH) {
            window.__nimLastHudW = pw; window.__nimLastHudH = ph;
            void postJson('/api/hud-size', { w: pw, h: ph });
          }
        }
      },
      dragStart: () => { void postAct('drag_window'); },
      dragEnd: () => { void postAct('drag_end'); },
      resetPosition: () => { void postAct('hud_reset_pos'); },
    },
  };

  window.exilado = api;

  if (!isOverlayPopup) {
    const injectTitlebar = () => {
      if (document.getElementById('nim-win-controls')) return;
      const style = document.createElement('style');
      style.textContent = `
        #nim-win-controls {
          position: fixed; top: 0; right: 0; height: 40px; width: 138px;
          display: flex; align-items: stretch; z-index: 999999; pointer-events: auto;
        }
        #nim-win-controls button {
          flex: 1; border: 0; background: transparent; color: #c9a27a;
          font-family: 'Segoe UI', system-ui, sans-serif; font-size: 13px;
          cursor: pointer; display: flex; align-items: center; justify-content: center;
          transition: background .12s, color .12s; padding: 0; margin: 0;
        }
        #nim-win-controls button:hover { background: rgba(255,255,255,0.08); color: #f1ebe0; }
        #nim-win-controls button.close:hover { background: #c42b1c; color: #ffffff; }
      `;
      document.head.appendChild(style);
      const bar = document.createElement('div');
      bar.id = 'nim-win-controls';
      const mk = (txt, cls, act) => {
        const b = document.createElement('button');
        b.type = 'button';
        if (cls) b.className = cls;
        b.textContent = txt;
        b.addEventListener('click', (e) => { e.stopPropagation(); void postAct(act); });
        return b;
      };
      bar.appendChild(mk('—', '', 'main_min'));
      bar.appendChild(mk('▢', '', 'main_max'));
      bar.appendChild(mk('✕', 'close', 'main_close'));
      document.body.appendChild(bar);
    };

    let kitSavedCrumb = null;
    let kitOpen = false;
    let kitPendingTab = '';
    const kitFrameSrc = () => '/poe2-kit?t=' + encodeURIComponent(window.__GUIA_TOKEN__ || '') + '&embed=1';

    const ensureKitHost = () => {
      const content = document.querySelector('main.content');
      if (!content) return null;
      let host = document.getElementById('nim-kit-host');
      if (!host) {
        host = document.createElement('div');
        host.id = 'nim-kit-host';
        const fr = document.createElement('iframe');
        fr.id = 'nim-kit-frame';
        fr.title = 'Kit Tático do Exilado';
        fr.src = kitFrameSrc();
        fr.addEventListener('load', () => {
          if (kitPendingTab) {
            try { fr.contentWindow.postMessage({ type: 'nim-kit-tab', tab: kitPendingTab }, location.origin); } catch {}
            kitPendingTab = '';
          }
        });
        host.appendChild(fr);
        content.appendChild(host);
      }
      return host;
    };

    const setKitCrumb = (active) => {
      const crumb = document.querySelector('.topbar .crumb');
      if (!crumb) return;
      if (active) {
        if (kitSavedCrumb === null) {
          kitSavedCrumb = Array.from(crumb.childNodes).map(n => n.cloneNode(true));
        }
        crumb.replaceChildren();
        const g = document.createElement('span'); g.className = 'crumb-group'; g.textContent = 'Em destaque';
        const sep = document.createElement('span'); sep.className = 'crumb-sep'; sep.setAttribute('aria-hidden', 'true'); sep.textContent = '›';
        const p = document.createElement('span'); p.className = 'crumb-page'; p.textContent = 'Kit Tático';
        crumb.appendChild(g); crumb.appendChild(sep); crumb.appendChild(p);
      } else if (kitSavedCrumb !== null) {
        crumb.replaceChildren(...kitSavedCrumb);
        kitSavedCrumb = null;
      }
    };

    const closeEmbeddedKit = () => {
      if (!kitOpen) return;
      kitOpen = false;
      const host = document.getElementById('nim-kit-host');
      if (host) host.style.display = 'none';
      const content = document.querySelector('main.content');
      if (content) {
        Array.from(content.children).forEach(ch => {
          if (ch.id === 'nim-kit-host') return;
          if (ch.getAttribute('data-nim-kit-hidden') === '1') {
            ch.style.display = ch.getAttribute('data-nim-kit-prev-disp') || '';
            ch.removeAttribute('data-nim-kit-hidden');
            ch.removeAttribute('data-nim-kit-prev-disp');
          }
        });
      }
      const navEl = document.getElementById('nim-kit-nav');
      if (navEl) {
        navEl.classList.remove('active');
        navEl.removeAttribute('aria-current');
      }
      document.querySelectorAll('nav.side-nav [data-nim-kit-was-active="1"]').forEach(el => {
        el.classList.add('active');
        el.removeAttribute('data-nim-kit-was-active');
      });
      setKitCrumb(false);
    };

    const openEmbeddedKit = (tab) => {
      const host = ensureKitHost();
      const content = document.querySelector('main.content');
      if (!host || !content) return;
      Array.from(content.children).forEach(ch => {
        if (ch.id === 'nim-kit-host') return;
        if (ch.getAttribute('data-nim-kit-hidden') !== '1') {
          ch.setAttribute('data-nim-kit-prev-disp', ch.style.display || '');
          ch.setAttribute('data-nim-kit-hidden', '1');
        }
        ch.style.display = 'none';
      });
      host.style.display = 'block';
      kitOpen = true;
      document.querySelectorAll('nav.side-nav a.active').forEach(el => {
        if (el.id === 'nim-kit-nav') return;
        el.setAttribute('data-nim-kit-was-active', '1');
        el.classList.remove('active');
      });
      const navEl = document.getElementById('nim-kit-nav');
      if (navEl) {
        navEl.classList.add('active');
        navEl.setAttribute('aria-current', 'page');
      }
      setKitCrumb(true);
      if (tab) {
        const fr = document.getElementById('nim-kit-frame');
        if (fr && fr.contentWindow) {
          kitPendingTab = String(tab);
          try { fr.contentWindow.postMessage({ type: 'nim-kit-tab', tab: String(tab) }, location.origin); } catch {}
        }
      }
    };

    const ensureKitStyle = () => {
      if (document.getElementById('nim-kit-style')) return;
      const st = document.createElement('style');
      st.id = 'nim-kit-style';
      st.textContent = `
        #nim-kit-nav { --c: 235, 168, 92; }
        #nim-kit-nav .tile svg { width: 17px; height: 17px; display: block; }
        #nim-kit-host { display: none; width: 100%; height: 100%; min-height: 0; overflow: hidden; }
        #nim-kit-frame { display: block; width: 100%; height: 100%; border: 0; background: transparent; }
      `;
      document.head.appendChild(st);
    };

    const makeKitNavLink = () => {
      const a = document.createElement('a');
      a.id = 'nim-kit-nav';
      a.className = 'fi nim-kit-fi';
      a.href = '#kit-tatico';
      a.title = 'Kit Tático (Alt+E)';
      const tile = document.createElement('span');
      tile.className = 'tile';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.8');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M13 2L4.5 13.5H11L10 22L19.5 10.5H13L13 2Z');
      svg.appendChild(path);
      tile.appendChild(svg);
      const lab = document.createElement('span');
      lab.className = 'lab';
      lab.textContent = 'Kit Tático';
      a.appendChild(tile);
      a.appendChild(lab);
      a.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openEmbeddedKit('');
      });
      return a;
    };

    const injectKitNav = () => {
      ensureKitStyle();
      const sideNav = document.querySelector('nav.side-nav');
      if (!sideNav || document.getElementById('nim-kit-nav')) return;
      const featured = sideNav.querySelectorAll('a.fi');
      const link = makeKitNavLink();
      if (featured.length > 0) {
        const last = featured[featured.length - 1];
        last.after(link);
      } else {
        sideNav.prepend(link);
      }
    };

    let kitMutTimer = null;
    const scheduleKitNav = () => {
      if (kitMutTimer) return;
      kitMutTimer = setTimeout(() => { kitMutTimer = null; injectKitNav(); }, 180);
    };
    const startKitShellIntegration = () => {
      injectTitlebar();
      injectKitNav();
      document.addEventListener('click', (e) => {
        if (!kitOpen) return;
        const a = e.target && e.target.closest ? e.target.closest('aside.side a, header.topbar a') : null;
        if (a && a.id !== 'nim-kit-nav') closeEmbeddedKit();
      }, true);
      window.addEventListener('popstate', closeEmbeddedKit);
      on('poe2:open-kit')((p) => {
        if (p && p.toggle && kitOpen) closeEmbeddedKit();
        else openEmbeddedKit((p && p.tab) ? String(p.tab) : '');
      });
      const obs = new MutationObserver(scheduleKitNav);
      obs.observe(document.body, { childList: true, subtree: true });
    };
    if (document.body) startKitShellIntegration();
    else window.addEventListener('DOMContentLoaded', startKitShellIntegration);

    window.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.clientY > 64) return;
      const el = e.target;
      if (el && el.closest && el.closest('a,button,input,select,textarea,.topnav,.tools,#nim-win-controls')) return;
      void postAct('main_drag');
    }, true);
    window.addEventListener('mouseup', () => { void postAct('drag_end'); }, true);
  }
})();"""

proc sendHttpResponse(client: Socket, status, ctype, body: string) =
  let resp = "HTTP/1.1 " & status & "\r\nContent-Type: " & ctype &
             "\r\nCache-Control: no-store" &  # no CORS: same-origin only
             "\r\nContent-Length: " & $body.len & "\r\nConnection: close\r\n\r\n" & body
  client.send(resp)

proc resolveDistOrAssetPath(repoRoot, distDir, relPath: string): string =
  let clean = urlDecode(relPath).replace('\\', '/').strip(leading = true, chars = {'/'})
  if ".." in clean or ":" in clean or clean.len == 0:
    return ""
  if distDir.len > 0:
    let pDist = distDir / clean.replace("/", $DirSep)
    if fileExists(pDist): return pDist
  if clean == "assets/cinzel-600.woff2" or clean == "cinzel-600.woff2":
    let p = repoRoot / "main" / "src" / "windowing" / "splash" / "cinzel-600.woff2"
    if fileExists(p): return p
  let stripped = if clean.startsWith("assets/"): clean["assets/".len .. ^1] else: clean
  let pPub = repoRoot / "renderer" / "public" / stripped.replace("/", $DirSep)
  if fileExists(pPub): return pPub
  ""

proc tokenJsBody*(token: string): string =
  ## Pure JS payload (no <script> wrapper) so it can be served inside
  ## `/nim-bridge.js?t=<token>` under strict CSP `script-src 'self'`.
  "window.__GUIA_TOKEN__=\"" & token & "\";" &
  "(function(){var f=window.fetch;window.fetch=function(u,o){" &
  "try{var url=typeof u==='string'?u:(u&&u.url)||'';" &
  "if(url.indexOf('/api/')===0||url.indexOf(location.origin+'/api/')===0){" &
  "o=o||{};var h=new Headers(o.headers||(typeof u!=='string'&&u.headers)||{});" &
  "h.set('X-Guia-Token',window.__GUIA_TOKEN__);o.headers=h;}}catch(e){}" &
  "return f(u,o);};})();"

proc tokenScript(token: string): string =
  "<script>" & tokenJsBody(token) & "</script>"

proc injectBridgeScript*(html, token: string): string =
  if "/nim-bridge.js" in html: return html
  let tag = "<script src=\"/nim-bridge.js?t=" & token & "\"></script>"
  let pos = html.find("</head>")
  if pos >= 0:
    return html[0 ..< pos] & tag & html[pos .. ^1]
  tag & html

proc injectTokenScript(html, token: string): string =
  let pos = html.find("</head>")
  if pos >= 0:
    return html[0 ..< pos] & tokenScript(token) & html[pos .. ^1]
  tokenScript(token) & html

proc appConfigPath(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0:
    return ad / "guia-do-exilado" / "config.json"
  getAppDir() / "app_config.json"

proc appStatePath(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0:
    return ad / "guia-do-exilado" / "state.json"
  getAppDir() / "state.json"

proc followDirPath(): string =
  let ad = getEnv("APPDATA")
  if ad.len > 0:
    return ad / "guia-do-exilado" / "follow"
  getAppDir() / "follow"

proc treePlanToFollowJson*(tp: TreePlan, idStr: string, repoRoot: string): JsonNode =
  if tp.rawBuild.len > 0:
    let rich = convertBuildToFollowJson(tp.rawBuild, repoRoot, idStr, tp.title, tp.author, tp.link)
    if rich != nil:
      return rich
  var gemsArr = newJArray()
  for sk in tp.skills:
    gemsArr.add(%*{"name": sk.name, "support": false, "level": sk.minLevel, "gameId": sk.id})
  var groupsArr = newJArray()
  if gemsArr.len > 0:
    groupsArr.add(%*{"label": "Gemas da Build", "enabled": true, "gems": gemsArr})
  var itemsArr = newJArray()
  for sl in tp.slots:
    var cleanSlot = sl.inventoryId.toLowerAscii()
    if cleanSlot.len > 0 and cleanSlot[^1] in {'0'..'9'}: cleanSlot.setLen(cleanSlot.len - 1)
    case cleanSlot
    of "helm": cleanSlot = "helmet"
    of "bodyarmour": cleanSlot = "body"
    of "weapon1": cleanSlot = "weapon"
    of "weapon2": cleanSlot = "offhand"
    of "trinket1": cleanSlot = "charm1"
    else: discard
    let nm = if sl.summary.len > 0: sl.summary else: sl.inventoryId
    itemsArr.add(%*{"slot": cleanSlot, "name": nm, "base": nm, "rarity": "normal", "mods": [], "implicitCount": 0})
  var nodeIds = newJArray()
  for n in tp.nodes: nodeIds.add(%n.id)
  var cls = tp.ascendancy
  while cls.len > 0 and cls[^1] in {'0'..'9'}:
    cls.setLen(cls.len - 1)
  %*{
    "format": 1,
    "id": idStr,
    "name": tp.title,
    "className": cls,
    "ascendancy": "",
    "source": {"kind": (if ".build" in tp.sourceKind: "maxroll" else: "paste"), "url": tp.link},
    "importedAt": 1797472000000'i64,
    "notes": if tp.author.len > 0: "Autor: " & tp.author else: "",
    "stages": [{
      "id": "1.1",
      "title": tp.title,
      "level": 1,
      "levelFrom": "source",
      "act": nil,
      "userLevel": nil,
      "skipped": false,
      "groups": groupsArr,
      "items": itemsArr,
      "tree": {"version": "", "nodes": nodeIds, "set1": [], "set2": []},
      "notes": "",
    }],
    "pob": nil,
  }

proc loadActiveFollowResponse*(st: OverlayState): string =
  if gFollowStoppedFlag:
    return """{"ok":true,"data":null}"""
  let fDir = followDirPath()
  let cfgFp = appConfigPath()
  if fileExists(cfgFp):
    try:
      let cj = parseFile(cfgFp)
      var aid = ""
      if cj.kind == JObject and cj.hasKey("follow") and cj["follow"].kind == JObject:
        let fObj = cj["follow"]
        if fObj.hasKey("activeId") and fObj["activeId"].kind == JString:
          aid = fObj["activeId"].getStr("")
      if aid.len > 0 and fileExists(fDir / (aid & ".json")):
        let raw = readFile(fDir / (aid & ".json"))
        return """{"ok":true,"data":""" & raw & "}"
    except CatchableError:
      discard
  if dirExists(fDir):
    var bestFile = ""
    var bestTime = 0'i64
    for kind, path in walkDir(fDir):
      if kind == pcFile and path.endsWith(".json"):
        try:
          let mt = toUnix(getLastModificationTime(path))
          if mt >= bestTime:
            bestTime = mt
            bestFile = path
        except CatchableError:
          if bestFile.len == 0: bestFile = path
    if bestFile.len > 0:
      try:
        let raw = readFile(bestFile)
        return """{"ok":true,"data":""" & raw & "}"
      except CatchableError:
        discard
  if st.treePlan.sourceKind == ".build":
    return """{"ok":true,"data":""" & $treePlanToFollowJson(st.treePlan, "nim-build", st.repoRoot) & "}"
  """{"ok":true,"data":null}"""

const MaxWebUiBodyBytes = 4 * 1024 * 1024

proc recvExactBody(client: Socket, contentLen: int, maxMs = 2000): string =
  if contentLen <= 0: return ""
  result = newStringOfCap(min(contentLen, 65536))
  let deadlineMs = GetTickCount64() + uint64(maxMs)
  while result.len < contentLen:
    let nowMs = GetTickCount64()
    if nowMs >= deadlineMs:
      break
    let rem = min(65536, contentLen - result.len)
    let waitSlice = max(10, min(250, int(deadlineMs - nowMs)))
    var chunk = ""
    try:
      chunk = client.recv(rem, timeout = waitSlice)
    except OSError, TimeoutError:
      break
    if chunk.len == 0:
      break
    result.add(chunk)

proc pollWebUiServer*(srv: var WebUiServer, st: var OverlayState, onAction: WebActionHandler) =
  if not srv.running or srv.sock == nil: return
  let distDir = findAngularDistDir(st.repoRoot)
  for _ in 0 ..< 32:
    var client: Socket
    try:
      srv.sock.accept(client)
    except OSError:
      break
    if client == nil: break
    try:
      client.getFd().setBlocking(true)
      let reqLine = client.recvLine(timeout = 120)
      var contentLen = 0
      var expect100 = false
      var hostHdr, originHdr, tokenHdr = ""
      for _ in 0 ..< 32:
        let hl = client.recvLine(timeout = 30)
        if hl.len == 0 or hl == "\r\n": break
        let low = hl.toLowerAscii()
        if low.startsWith("content-length:"):
          try: contentLen = parseInt(low["content-length:".len .. ^1].strip())
          except CatchableError: discard
        elif low.startsWith("expect:") and "100-continue" in low:
          expect100 = true
        elif low.startsWith("host:"):
          hostHdr = hl[5 .. ^1].strip()
        elif low.startsWith("origin:"):
          originHdr = hl[7 .. ^1].strip()
        elif low.startsWith("x-guia-token:"):
          tokenHdr = hl[13 .. ^1].strip()
      if expect100:
        client.send("HTTP/1.1 100 Continue\r\n\r\n")
      var reqBody = ""
      if contentLen > 0 and contentLen <= MaxWebUiBodyBytes:
        reqBody = recvExactBody(client, contentLen, 2000)

      let parts = reqLine.strip().split(' ')
      let meth = if parts.len >= 1: parts[0] else: "GET"
      let rawUrl = if parts.len >= 2: parts[1] else: "/"
      let urlPath = rawUrl.split('?')[0]

      # --- local-server guard -------------------------------------
      # Host/Origin are checked on every request (DNS rebinding /
      # cross-site). The session token is required on /api/* (header)
      # and on the HTML pages + bridge that receive the token (?t=,
      # only ever put there by our own WebView2 navigation). Plain
      # static assets (JS/CSS/images/public game data) stay open:
      # subresource loads cannot set headers and they carry no
      # secrets or actions.
      let isApi = urlPath.startsWith("/api/")
      let isTokenPage = meth == "GET" and urlPath in
        ["/", "/index.html", "/nim-bridge.js", "/poe2-kit", "/boss-alert"]
      let presented = if tokenHdr.len > 0: tokenHdr
                      elif meth == "GET" and not isApi: queryParam(rawUrl, "t")
                      else: ""
      let needsToken = isApi or isTokenPage or
        (meth == "GET" and distDir.len > 0 and
         resolveDistOrAssetPath(st.repoRoot, distDir, urlPath).len == 0)
      let auth = checkLocalRequest(hostHdr, originHdr, srv.port,
        if needsToken: presented else: srv.sessionToken, srv.sessionToken)
      if auth != laOk:
        sendHttpResponse(client, authStatus(auth),
          "application/json; charset=utf-8", "{\"ok\":false,\"error\":\"unauthorized\"}")
        continue

      let ipcRes = handleIpcRequest(meth, rawUrl, reqBody, st, treePlanToFollowJson)
      if ipcRes.handled:
        sendHttpResponse(client, ipcRes.status, "application/json; charset=utf-8", ipcRes.body)
      elif meth == "GET" and urlPath == "/nim-bridge.js":
        sendHttpResponse(client, "200 OK", "application/javascript; charset=utf-8", tokenJsBody(srv.sessionToken) & "\n" & NimBridgeJs)
      elif meth == "GET" and urlPath == "/poe2-kit":
        sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", injectTokenScript(Poe2KitHtmlPage, srv.sessionToken))
      elif meth == "GET" and urlPath == "/boss-alert":
        sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", injectTokenScript(BossAlertHtmlPage, srv.sessionToken))
      elif meth == "GET" and urlPath == "/screen-scan":
        sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", injectTokenScript(ScreenScanHtmlPage, srv.sessionToken))
      elif meth == "GET" and urlPath == "/api/state":
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", buildUiStateJson(st))
      elif meth == "POST" and urlPath == "/api/hud-state":
        if reqBody.len > 2:
          srv.lastHudSnapshotJson = reqBody
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "GET" and urlPath == "/api/hud-state":
        let snap = if srv.lastHudSnapshotJson.len > 2: srv.lastHudSnapshotJson else: "{}"
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", snap)
      elif meth == "POST" and urlPath == "/api/hud-command":
        if reqBody.len > 2:
          srv.pendingHudCommands.add(reqBody)
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "GET" and urlPath == "/api/hud-commands":
        var arrJson = "[" & srv.pendingHudCommands.join(",") & "]"
        srv.pendingHudCommands.setLen(0)
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", arrJson)
      elif meth == "GET" and urlPath == "/api/hud-rects":
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", $(%*srv.hudRects.len))
      elif meth == "POST" and urlPath == "/api/hud-size":
        try:
          let j = parseJson(reqBody)
          let w = clamp(int32(j{"w"}.getInt(440)), 300'i32, 1600'i32)
          let h = clamp(int32(j{"h"}.getInt(168)), 64'i32, 460'i32)
          if w != srv.hudDesiredW or h != srv.hudDesiredH:
            srv.hudDesiredW = w
            srv.hudDesiredH = h
            srv.hudSizeDirty = true
        except CatchableError:
          discard
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "POST" and urlPath == "/api/layout-size":
        try:
          let j = parseJson(reqBody)
          let w = clamp(int32(j{"w"}.getInt(360)), 220'i32, 1200'i32)
          let h = clamp(int32(j{"h"}.getInt(200)), 110'i32, 900'i32)
          if w != srv.layoutDesiredW or h != srv.layoutDesiredH:
            srv.layoutDesiredW = w
            srv.layoutDesiredH = h
            srv.layoutSizeDirty = true
        except CatchableError:
          discard
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "POST" and urlPath == "/api/hud-rects":
        try:
          let j = parseJson(reqBody)
          if j.kind == JArray:
            srv.hudRects.setLen(0)
            for item in j.elems:
              if item.kind == JObject:
                srv.hudRects.add(HudHitRect(
                  x: item{"x"}.getFloat(0.0),
                  y: item{"y"}.getFloat(0.0),
                  w: item{"w"}.getFloat(0.0),
                  h: item{"h"}.getFloat(0.0),
                ))
        except CatchableError:
          discard
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "GET" and urlPath == "/api/app-config":
        let fp = appConfigPath()
        let body = if fileExists(fp): readFile(fp) else: "{}"
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", body)
      elif meth == "POST" and urlPath == "/api/app-config":
        try:
          let fp = appConfigPath()
          createDir(parentDir(fp))
          if reqBody.strip().startsWith("{"):
            writeFile(fp, reqBody)
            pushEvent("config:changed", reqBody)
            if gOnAppConfigChanged != nil: gOnAppConfigChanged(reqBody)
        except CatchableError:
          discard
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "GET" and urlPath == "/api/follow/active":
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", loadActiveFollowResponse(st))
      elif meth == "POST" and urlPath == "/api/follow/stop":
        gFollowStoppedFlag = true
        discard setFollowActiveId("")
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "POST" and urlPath == "/api/follow/import":
        var outJson = """{"ok":false,"error":"invalid"}"""
        try:
          let j = parseJson(reqBody)
          let inp = if j.hasKey("input"): j["input"].getStr("").strip() else: ""
          if inp.len > 0:
            let lv = max(1, st.progress.characterLevel)
            var tp = defaultTreePlan()
            if inp.startsWith("https://"):
              tp = importBuildUrl(inp)
              if tp.nodes.len <= 8 and isAllowedBuildScrapeUrl(inp):
                let sc = scrapePageHiddenWebView2(inp)
                if sc.ok:
                  let sPlan = extractBuildFromScrapedPage(inp, sc.html, sc.nextData, sc.text)
                  if sPlan.nodes.len > tp.nodes.len:
                    tp = sPlan
            elif "<Spec " in inp:
              tp = importPobXml(inp)
            elif inp.startsWith("{") and "\"passives\"" in inp:
              tp = importPoe2BuildJson(inp, lv)
            if tp.nodes.len > 0:
              gFollowStoppedFlag = false
              st.treePlan = tp
              let fj = treePlanToFollowJson(tp, "nim-imported", st.repoRoot)
              let fid = fj{"id"}.getStr("nim-imported")
              if saveFollowBuildFile(fid, fj) and setFollowActiveId(fid):
                pushEvent("follow:changed", $fj)
                discard syncBuildFilterForState(st, "follow-import")
                outJson = """{"ok":true,"data":""" & $fj & "}"
              else:
                outJson = """{"ok":false,"error":"persist"}"""
        except CatchableError:
          discard
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", outJson)
      elif meth == "GET" and urlPath == "/api/app-state":
        let fp = appStatePath()
        let body = if fileExists(fp): readFile(fp) else: "{}"
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", body)
      elif meth == "POST" and urlPath == "/api/app-state":
        try:
          let fp = appStatePath()
          createDir(parentDir(fp))
          if reqBody.strip().startsWith("{"):
            writeFile(fp, reqBody)
        except CatchableError:
          discard
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "POST" and urlPath == "/api/action":
        try:
          let j = parseJson(reqBody)
          let act = if j.hasKey("action"): j["action"].getStr("") else: ""
          let pay = if j.hasKey("payload"): j["payload"].getStr("") else: ""
          if act.len > 0 and onAction != nil:
            onAction(act, pay)
        except CatchableError:
          discard
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif distDir.len > 0:
        if meth == "GET" and urlPath != "/" and urlPath != "/index.html":
          let fp = resolveDistOrAssetPath(st.repoRoot, distDir, urlPath)
          if fp.len > 0:
            sendHttpResponse(client, "200 OK", mimeForExt(fp), readFile(fp))
          else:
            let idxHtml = readFile(distDir / "index.html")
            sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", injectBridgeScript(idxHtml, srv.sessionToken))
        else:
          let idxHtml = readFile(distDir / "index.html")
          sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", injectBridgeScript(idxHtml, srv.sessionToken))
      elif meth == "GET" and (urlPath == "/" or urlPath == "/index.html"):
        sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", injectTokenScript(WebUiHtml, srv.sessionToken))
      elif meth == "GET" and urlPath.startsWith("/assets/"):
        let assetFile = resolveDistOrAssetPath(st.repoRoot, "", urlPath)
        if assetFile.len > 0:
          sendHttpResponse(client, "200 OK", mimeForExt(assetFile), readFile(assetFile))
        else:
          sendHttpResponse(client, "404 Not Found", "text/plain", "Not Found")
      else:
        sendHttpResponse(client, "404 Not Found", "text/plain", "Not Found")
    except CatchableError:
      discard
    finally:
      try: client.close() except CatchableError: discard
