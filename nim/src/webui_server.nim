## Local HTTP + JSON + Static Asset server powering the WebView2 UI
## with the authentic Guia do Exilado PoE 2 dark/copper/Cinzel visual style.

import std/[nativesockets, net, os, strutils, json, tables, times]
import win32, config, campaign, item_parser, regex_engine, trade_client
import craft_engine, economy_stash, lootfilter, tree_overlay, pob_bridge
import instill, live_search, overlay_ui

type
  HudHitRect* = object
    x*, y*, w*, h*: float

  WebUiServer* = object
    sock*: Socket
    port*: int
    running*: bool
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
    result = WebUiServer(sock: s, port: int(actualPort), running: true)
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

const NimBridgeJs = """(function(){
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const listeners = {};
  const emit = (ch, payload) => { (listeners[ch] || []).forEach(fn => { try { fn(payload); } catch {} }); };
  const on = (ch) => (cb) => {
    (listeners[ch] = listeners[ch] || []).push(cb);
    return () => { listeners[ch] = (listeners[ch] || []).filter(f => f !== cb); };
  };
  const postAct = (action, payload='') => fetch('/api/action', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ action, payload: String(payload ?? '') })
  }).then(r => r.json()).catch(() => ({ ok: false }));

  let lastArea = '', lastLv = 0, lastChar = '', seeded = false;
  let lastState = null;
  async function syncFromNim() {
    try {
      const r = await fetch('/api/state');
      const d = await r.json();
      lastState = d;
      if (d.areaId && d.areaId !== lastArea) {
        lastArea = d.areaId;
        emit('log:event', { type: 'area', areaId: d.areaId, areaLevel: d.areaLevel || 1, initial: !seeded });
        emit('layouts:area', { areaId: d.areaId, seed: '' });
      }
      if (d.level > 0 && (d.level !== lastLv || d.character !== lastChar)) {
        lastLv = d.level; lastChar = d.character || 'Exilado';
        emit('log:event', { type: 'level', character: lastChar, className: d.className || '', level: d.level, initial: !seeded });
      }
      if (!seeded) {
        seeded = true;
        emit('log:event', { type: 'status', ok: true, file: d.clientLogPath || 'Client.txt' });
        emit('env:update', { focusDetection: true, poeFocused: true, appFocused: true, idleSec: 0 });
      }
    } catch {}
  }
  setInterval(syncFromNim, 600);
  setTimeout(syncFromNim, 80);

  const defaultConfig = () => {
    const base = {
      version: 21,
      log: { file: lastState?.clientLogPath || null, character: lastState?.character || '' },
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

  const makeNsProxy = (impl) => new Proxy(impl, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'string' && prop.startsWith('on')) return on(prop);
      return async () => null;
    }
  });

  const api = {
    isElectron: true,
    config: makeNsProxy({
      get: async () => {
        await syncFromNim();
        let disk = null;
        try { const r = await fetch('/api/app-config'); if (r.ok) disk = await r.json(); } catch {}
        const d = defaultConfig();
        if (disk && typeof disk === 'object') {
          return Object.assign({}, d, disk, { ui: Object.assign({}, d.ui, disk.ui || {}, { welcomed: true }) });
        }
        return d;
      },
      set: async (cfg) => {
        lsSet('gde.nim.config', cfg);
        fetch('/api/app-config', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(cfg || {}) }).catch(() => {});
        emit('config:changed', cfg);
        return true;
      },
      onChanged: on('config:changed'),
    }),
    state: makeNsProxy({
      get: async () => {
        try {
          const r = await fetch('/api/app-state');
          if (r.ok) { const d = await r.json(); if (d && Object.keys(d).length) return d; }
        } catch {}
        return lsGet('gde.nim.appstate', {});
      },
      set: async (data) => {
        lsSet('gde.nim.appstate', data);
        fetch('/api/app-state', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(data || {}) }).catch(() => {});
        return true;
      },
    }),
    log: makeNsProxy({
      onEvent: on('log:event'),
      status: async () => { await syncFromNim(); return { ok: true, file: lastState?.clientLogPath || 'Client.txt' }; },
      restart: async () => { seeded = false; lastArea = ''; lastLv = 0; lastChar = ''; await syncFromNim(); return { ok: true, file: lastState?.clientLogPath || 'Client.txt' }; },
      candidates: async () => lastState?.clientLogPath ? [lastState.clientLogPath] : [],
      pick: async () => null,
    }),
    env: makeNsProxy({ onUpdate: on('env:update'), keyCapture: () => {} }),
    clipboard: makeNsProxy({ write: async (txt) => { await postAct('clip_write', txt); return true; } }),
    files: makeNsProxy({
      openExternal: async (url) => { await postAct('open_external', url); return true; },
    }),
    channel: makeNsProxy({
      get: async () => ({ active: false, creator: null, creators: [] }),
      refresh: async () => ({ active: false }),
      onStatus: on('channel:status'),
    }),
    obs: makeNsProxy({
      status: async () => ({ running: (lastState?.obsPort || 0) > 0, port: lastState?.obsPort || 0 }),
    }),
    update: makeNsProxy({
      get: async () => ({ available: false, version: '0.9.4-nim.4' }),
      check: async () => ({ available: false }),
      onStatus: on('update:status'),
    }),
    pob: makeNsProxy({
      status: async () => ({ state: 'idle', running: false, pobPath: lastState?.pobDir || '', buildPath: '', lastError: '' }),
      discover: async () => ({ found: !!lastState?.pobInstalled, pobPath: lastState?.pobDir || '' }),
      validate: async (p) => ({ ok: !!p }),
      pickXml: async () => { await postAct('tree_open_file'); return null; },
      listPresets: async () => ({ presets: [] }),
      onStatus: on('pob:status'),
    }),
    pob2: makeNsProxy({
      anoints: async () => fetch('/data/anoints.json').then(r => r.json()).catch(() => null),
      gems: async () => fetch('/data/gem-catalog.json').then(r => r.json()).catch(() => null),
      tree: async () => null,
    }),
    anoints: makeNsProxy({
      searchInGame: async (txt) => { await postAct('clip_write', txt); return true; },
    }),
    follow: makeNsProxy({
      active: async () => {
        try {
          const r = await fetch('/api/follow/active');
          if (r.ok) {
            const j = await r.json();
            if (j && typeof j.ok === 'boolean') return j;
          }
        } catch {}
        return { ok: true, data: lsGet('gde.nim.follow', null) };
      },
      import: async (inp) => {
        try {
          const r = await fetch('/api/follow/import', {
            method: 'POST', headers: {'Content-Type':'application/json'},
            body: JSON.stringify({ input: String(inp ?? '') })
          });
          if (r.ok) {
            const j = await r.json();
            if (j && j.ok && j.data) {
              lsSet('gde.nim.follow', j.data);
              emit('follow:changed', j.data);
            }
            return j;
          }
        } catch {}
        return { ok: false, error: 'invalid' };
      },
      refresh: async () => api.follow.active(),
      stop: async () => {
        lsSet('gde.nim.follow', null);
        await fetch('/api/follow/stop', { method: 'POST' }).catch(() => {});
        emit('follow:changed', null);
        return { ok: true };
      },
      setStageSkip: async () => ({ ok: true, data: null }),
      setStageLevel: async () => ({ ok: true, data: null }),
      fromProfile: async () => ({ ok: false, error: 'not-found' }),
      onChanged: on('follow:changed'),
    }),
    live: makeNsProxy({
      state: async () => ({ searches: lastState?.live || [] }),
      onState: on('live:state'),
    }),
    lootfilter: makeNsProxy({
      status: async () => ({ ok: true, folder: '', files: (lastState?.filters?.items || []).map(f => ({ name: f.name, path: f.name })) }),
      onUpdate: on('lootfilter:update'),
    }),
    price: makeNsProxy({
      leagues: async () => ['Standard', 'Hardcore', 'Dawn of the Hunt'],
      data: async () => fetch('/api/price/data').then(r => r.json()).catch(() => ({})),
      statsPt: async () => fetch('/api/price/stats-pt').then(r => r.json()).catch(() => ({})),
      authStatus: async () => ({ authenticated: false }),
      ninja: async () => { await syncFromNim(); return { lines: lastState?.economy?.entries || [] }; },
    }),
    hud: makeNsProxy({
      sendState: (snap) => {
        try {
          fetch('/api/hud-state', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(snap) });
        } catch {}
      },
      onState: on('hud:state'),
      ready: async () => {
        const pull = async () => {
          try {
            const r = await fetch('/api/hud-state');
            if (r.ok) { const s = await r.json(); if (s && s.areaName) emit('hud:state', s); }
          } catch {}
        };
        await pull();
        setInterval(pull, 150);
      },
      onRequestState: on('hud:request-state'),
      command: (cmd) => {
        if (cmd && cmd.type === 'close') { void postAct('hud_hide'); return; }
        if (cmd && (cmd.type === 'openRoute' || cmd.type === 'route')) { void postAct('toggle_layouts_win'); return; }
        fetch('/api/hud-command', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(cmd || {}) }).catch(() => {});
      },
      onCommand: (cb) => {
        const unsub = on('hud:command')(cb);
        setInterval(async () => {
          try {
            const r = await fetch('/api/hud-commands');
            const arr = await r.json();
            if (Array.isArray(arr)) arr.forEach(c => emit('hud:command', c));
          } catch {}
        }, 120);
        return unsub;
      },
      setRects: (rects) => {
        const dpr = window.devicePixelRatio || 1;
        const scaled = (Array.isArray(rects) ? rects : []).map(r => ({
          x: (Number(r.x) || 0) * dpr, y: (Number(r.y) || 0) * dpr,
          w: (Number(r.w) || 0) * dpr, h: (Number(r.h) || 0) * dpr
        }));
        fetch('/api/hud-rects', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(scaled) }).catch(() => {});
        const panel = document.querySelector('.panel');
        if (panel) {
          const pr = panel.getBoundingClientRect();
          const pw = Math.round(Math.max(440, Math.ceil(pr.width) + 2) * dpr);
          const ph = Math.round(Math.max(96, Math.ceil(pr.height) + 2) * dpr);
          if (pw !== window.__nimLastHudW || ph !== window.__nimLastHudH) {
            window.__nimLastHudW = pw; window.__nimLastHudH = ph;
            fetch('/api/hud-size', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ w: pw, h: ph }) }).catch(() => {});
          }
        }
      },
      dragStart: () => { void postAct('drag_window'); },
      dragEnd: () => { void postAct('drag_end'); },
      resetPosition: () => { void postAct('hud_reset_pos'); },
    }),
    widgets: makeNsProxy({ onState: on('widgets:state'), onRequestState: on('widgets:request-state'), onCommand: on('widgets:command') }),
    layouts: makeNsProxy({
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
      size: (w, h) => {
        const dpr = window.devicePixelRatio || 1;
        const lw = Math.round(Math.max(240, (Number(w) || 320) + 4) * dpr);
        const lh = Math.round(Math.max(120, (Number(h) || 180) + 4) * dpr);
        if (lw !== window.__nimLastLayW || lh !== window.__nimLastLayH) {
          window.__nimLastLayW = lw; window.__nimLastLayH = lh;
          fetch('/api/layout-size', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ w: lw, h: lh }) }).catch(() => {});
        }
      },
      pin: () => {},
      close: () => { void postAct('close_layouts_win'); },
      dragStart: () => { void postAct('drag_layouts_win'); },
      dragEnd: () => { void postAct('drag_end'); },
      ready: () => {},
    }),
    regex: makeNsProxy({
      onShow: on('regex:show'),
      onKey: on('regex:key'),
      pick: (_id, pat) => { void postAct('clip_write', pat); },
      close: () => { void postAct('tab_hud'); },
    }),
    item: makeNsProxy({ onShow: on('item:show'), onOpenInSimulator: on('item:simulator'), hide: () => { void postAct('tab_hud'); } }),
    compare: makeNsProxy({ onState: on('compare:state'), close: () => { void postAct('tab_hud'); }, dragStart: () => { void postAct('drag_window'); } }),
    gems: makeNsProxy({ onShow: on('gems:show'), onKey: on('gems:key'), close: () => { void postAct('tab_hud'); } }),
    tree: makeNsProxy({ onShow: on('tree:show'), onKey: on('tree:key'), onPan: on('tree:pan'), close: () => { void postAct('tab_hud'); } }),
    stash: makeNsProxy({ onShow: on('stash:show') }),
    runes: makeNsProxy({ onShow: on('runes:show'), close: () => { void postAct('tab_hud'); } }),
    pobTrader: makeNsProxy({ onProgress: on('pob-trader:progress'), onOpenFromItem: on('pob-trader:open-from-item') }),
  };

  window.exilado = new Proxy(api, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return makeNsProxy({});
    }
  });

  const isOverlayPopup = location.hash.startsWith('#/hud') || location.hash.startsWith('#/layouts') ||
    location.hash.startsWith('#/regex-quick') || location.hash.startsWith('#/price') ||
    location.hash.startsWith('#/compare') || location.hash.startsWith('#/tree') ||
    location.hash.startsWith('#/live-card') || location.hash.startsWith('#/gems') ||
    location.hash.startsWith('#/runes');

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
    if (document.body) injectTitlebar();
    else window.addEventListener('DOMContentLoaded', injectTitlebar);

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
             "\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store" &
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

proc injectBridgeScript(html: string): string =
  if "/nim-bridge.js" in html: return html
  let tag = "<script src=\"/nim-bridge.js\"></script>"
  let pos = html.find("</head>")
  if pos >= 0:
    return html[0 ..< pos] & tag & html[pos .. ^1]
  tag & html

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

var gFollowStopped = false

proc treePlanToFollowJson(tp: TreePlan, idStr = "nim-build"): JsonNode =
  var gemsArr = newJArray()
  for sk in tp.skills:
    gemsArr.add(%*{"name": sk.name, "support": false, "level": sk.minLevel, "gameId": sk.id})
  var groupsArr = newJArray()
  if gemsArr.len > 0:
    groupsArr.add(%*{"label": "Gemas da Build", "enabled": true, "gems": gemsArr})
  var itemsArr = newJArray()
  for sl in tp.slots:
    itemsArr.add(%*{"slot": sl.inventoryId, "name": sl.summary, "base": "", "rarity": "Rare", "mods": []})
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
    "ascendancy": tp.ascendancy,
    "source": {"kind": "paste", "url": tp.link},
    "importedAt": 1797472000000'i64,
    "notes": if tp.author.len > 0: "Autor: " & tp.author else: "",
    "stages": [{
      "id": "1",
      "title": tp.title,
      "level": 1,
      "levelFrom": 1,
      "act": nil,
      "userLevel": nil,
      "skipped": false,
      "groups": groupsArr,
      "items": itemsArr,
      "tree": {"version": "", "nodes": nodeIds, "set1": [], "set2": []},
      "notes": "",
    }],
  }

proc loadActiveFollowResponse(st: OverlayState): string =
  if gFollowStopped:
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
    return """{"ok":true,"data":""" & $treePlanToFollowJson(st.treePlan) & "}"
  """{"ok":true,"data":null}"""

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
      for _ in 0 ..< 32:
        let hl = client.recvLine(timeout = 30)
        if hl.len == 0 or hl == "\r\n": break
        let low = hl.toLowerAscii()
        if low.startsWith("content-length:"):
          try: contentLen = parseInt(low["content-length:".len .. ^1].strip())
          except CatchableError: discard
      var reqBody = ""
      if contentLen > 0 and contentLen < 65536:
        reqBody = client.recv(contentLen, timeout = 150)

      let parts = reqLine.strip().split(' ')
      let meth = if parts.len >= 1: parts[0] else: "GET"
      let urlPath = if parts.len >= 2: parts[1].split('?')[0] else: "/"

      if meth == "GET" and urlPath == "/nim-bridge.js":
        sendHttpResponse(client, "200 OK", "application/javascript; charset=utf-8", NimBridgeJs)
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
          let w = clamp(int32(j{"w"}.getInt(440)), 380'i32, 600'i32)
          let h = clamp(int32(j{"h"}.getInt(168)), 90'i32, 460'i32)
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
      elif meth == "GET" and urlPath == "/api/price/data":
        let fp = getEnv("APPDATA") / "guia-do-exilado" / "price-data" / "trade-data-en.json"
        let body = if fileExists(fp): readFile(fp) else: "{}"
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", body)
      elif meth == "GET" and urlPath == "/api/price/stats-pt":
        let fp = getEnv("APPDATA") / "guia-do-exilado" / "price-data" / "trade-data-pt.json"
        let body = if fileExists(fp): readFile(fp) else: "{}"
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", body)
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
        except CatchableError:
          discard
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", """{"ok":true}""")
      elif meth == "GET" and urlPath == "/api/follow/active":
        sendHttpResponse(client, "200 OK", "application/json; charset=utf-8", loadActiveFollowResponse(st))
      elif meth == "POST" and urlPath == "/api/follow/stop":
        gFollowStopped = true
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
            elif "<Spec " in inp:
              tp = importPobXml(inp)
            elif inp.startsWith("{") and "\"passives\"" in inp:
              tp = importPoe2BuildJson(inp, lv)
            if tp.nodes.len > 0:
              gFollowStopped = false
              st.treePlan = tp
              let fj = treePlanToFollowJson(tp, "nim-imported")
              let fDir = followDirPath()
              createDir(fDir)
              writeFile(fDir / "nim-imported.json", $fj)
              outJson = """{"ok":true,"data":""" & $fj & "}"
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
            sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", injectBridgeScript(idxHtml))
        else:
          let idxHtml = readFile(distDir / "index.html")
          sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", injectBridgeScript(idxHtml))
      elif meth == "GET" and (urlPath == "/" or urlPath == "/index.html"):
        sendHttpResponse(client, "200 OK", "text/html; charset=utf-8", WebUiHtml)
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
