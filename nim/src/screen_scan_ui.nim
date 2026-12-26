## Transparent click-through HTML/CSS/JS overlay for Inventory 12x5 icons,
## Ritual 6x4 reward icons, Expedition OCR reward prices, Quest OCR toast,
## quick Ctrl+C price badge, and interactive Custom Mod Search popup (/screen-scan).

const ScreenScanHtmlPage* = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Scan de Tela — Guia do Exilado</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; background: transparent; overflow: hidden; font-family: 'Segoe UI', system-ui, sans-serif; color: #ece5d8; user-select: none; }
  #layer { position: fixed; inset: 0; pointer-events: none; }
  .inv-lbl {
    position: fixed;
    padding: 1px 4px;
    font-size: 11px;
    font-weight: 700;
    line-height: 1.15;
    border-radius: 3px;
    background: rgba(14, 16, 19, 0.88);
    border: 1px solid rgba(201, 162, 122, 0.55);
    color: #f3e9d2;
    white-space: nowrap;
    transform: translate(-50%, -100%);
    pointer-events: none;
  }
  .inv-lbl.best, .rit-lbl.best, .exp-lbl.best {
    border-color: #f6c945;
    color: #ffe27a;
    background: rgba(54, 41, 8, 0.94);
    box-shadow: 0 0 8px rgba(246, 201, 69, 0.55);
  }
  .inv-lbl.trash, .rit-lbl.trash {
    opacity: 0.55;
    border-color: rgba(140, 130, 115, 0.45);
    color: #a89f90;
  }
  .rit-lbl {
    position: fixed;
    padding: 1px 4px;
    font-size: 11px;
    font-weight: 700;
    line-height: 1.15;
    border-radius: 3px;
    background: rgba(24, 16, 30, 0.90);
    border: 1px solid rgba(196, 138, 224, 0.72);
    color: #f0defa;
    white-space: nowrap;
    transform: translate(-50%, -100%);
    pointer-events: none;
  }
  #quickBadge {
    position: fixed;
    display: none;
    min-width: 170px;
    max-width: 280px;
    padding: 7px 10px;
    border-radius: 7px;
    background: rgba(16, 18, 22, 0.95);
    border: 1px solid #c9a27a;
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.70);
    pointer-events: auto;
    font-size: 11.5px;
  }
  #quickBadge.open { display: block; }
  .qb-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .qb-price { font-size: 14px; font-weight: 800; color: #ffe27a; }
  .qb-name { font-size: 11px; color: #d8cfc0; margin-top: 2px; }
  .qb-stats { font-size: 10.5px; font-weight: 700; color: #9cd4ff; margin-top: 2px; }
  .qb-meta { font-size: 10.5px; color: #a99f8d; margin-top: 2px; }
  .qb-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
  .qb-tag { font-size: 10px; padding: 1px 5px; border-radius: 3px; background: #2b241c; border: 1px solid #9d7952; color: #f0c99a; }
  .qb-tag.warn { background: #3b2218; border-color: #d97757; color: #ffb39c; }
  .qb-tag.rit { background: #3a2a0b; border-color: #f6c945; color: #ffe27a; font-weight: 700; }
  #calibBox {
    position: fixed;
    top: 56px;
    left: 14px;
    width: 260px;
    background: rgba(18, 20, 23, 0.96);
    border: 1px solid #c9a27a;
    border-radius: 8px;
    padding: 9px 10px;
    pointer-events: auto;
    display: none;
    font-size: 11px;
    box-shadow: 0 10px 26px rgba(0,0,0,0.72);
  }
  #calibBox.open { display: block; }
  .cal-row { display: flex; align-items: center; justify-content: space-between; gap: 4px; margin: 4px 0; }
  .cal-btns { display: flex; gap: 3px; }
  .grid-guide { position: fixed; border: 1px dashed rgba(246,201,69,0.75); pointer-events: none; box-sizing: border-box; }
  .grid-guide.rit { border-color: rgba(196,138,224,0.8); }
  .tac-lbl {
    position: fixed;
    padding: 2px 6px;
    font-size: 11px;
    font-weight: 700;
    border-radius: 4px;
    white-space: nowrap;
    transform: translate(0, -105%);
    pointer-events: none;
    box-shadow: 0 2px 8px rgba(0,0,0,0.7);
  }
  .tac-lbl.good { background: rgba(18, 48, 24, 0.94); border: 1px solid #59c973; color: #b7f7c4; }
  .tac-lbl.warn { background: rgba(58, 44, 12, 0.94); border: 1px solid #e5b74a; color: #ffea9c; }
  .tac-lbl.danger { background: rgba(68, 16, 16, 0.96); border: 1px solid #ef5350; color: #ffd1d1; }
  #qbCraft { margin-top: 5px; padding-top: 5px; border-top: 1px solid rgba(201,162,122,0.25); font-size: 10.5px; color: #d8cfc0; }
  .craft-row { display: flex; justify-content: space-between; gap: 6px; margin: 1px 0; }
  .craft-row.whit { color: #ffcf7a; font-weight: 700; }
  #stashSpot {
    position: fixed;
    display: none;
    pointer-events: none;
    border: 2px solid #f6c945;
    background: rgba(246, 201, 69, 0.16);
    box-shadow: 0 0 14px rgba(246, 201, 69, 0.85), inset 0 0 8px rgba(246, 201, 69, 0.45);
    border-radius: 3px;
  }
  #stashSpot.open { display: block; }
  #stashSpotLbl {
    position: absolute;
    left: 0;
    top: -20px;
    padding: 1px 6px;
    border-radius: 3px;
    background: rgba(20, 18, 12, 0.95);
    border: 1px solid #f6c945;
    color: #ffe27a;
    font-size: 10.5px;
    font-weight: 700;
    white-space: nowrap;
  }
  #tradeDock {
    position: fixed;
    left: 14px;
    bottom: 14px;
    width: 320px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    pointer-events: auto;
  }
  .tw-card {
    background: rgba(16, 18, 22, 0.95);
    border: 1px solid #c9a27a;
    border-radius: 7px;
    padding: 7px 9px;
    font-size: 11px;
    box-shadow: 0 6px 18px rgba(0,0,0,0.7);
  }
  .tw-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-weight: 700; color: #f0c99a; }
  .tw-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #666; margin-right: 4px; }
  .tw-dot.in { background: #59c973; box-shadow: 0 0 6px #59c973; }
  .tw-meta { font-size: 10.5px; color: #bfb5a3; margin: 2px 0 5px; }
  .tw-btns { display: flex; gap: 4px; flex-wrap: wrap; }
  #questToast {
    position: fixed;
    top: 56px;
    left: 50%;
    transform: translateX(-50%);
    display: none;
    padding: 7px 14px;
    border-radius: 6px;
    background: rgba(18, 24, 19, 0.95);
    border: 1px solid #7fb87a;
    color: #dff4da;
    font-size: 12px;
    font-weight: 600;
    pointer-events: none;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.65);
  }
  #questToast.open { display: block; }
  .exp-lbl {
    position: fixed;
    padding: 2px 6px;
    font-size: 12px;
    font-weight: 700;
    border-radius: 4px;
    background: rgba(14, 16, 19, 0.90);
    border: 1px solid rgba(201, 162, 122, 0.65);
    color: #f3e9d2;
    transform: translate(-100%, -50%);
    white-space: nowrap;
    pointer-events: none;
  }
  #toolbar {
    position: fixed;
    top: 14px;
    right: 14px;
    display: flex;
    gap: 6px;
    align-items: center;
    background: rgba(18, 20, 23, 0.94);
    border: 1px solid #c9a27a;
    border-radius: 6px;
    padding: 5px 8px;
    pointer-events: auto;
    font-size: 12px;
  }
  #toolbar button, .btn {
    background: #2b241c;
    color: #f0c99a;
    border: 1px solid #9d7952;
    border-radius: 4px;
    padding: 3px 8px;
    cursor: pointer;
    font-size: 11px;
    font-weight: 600;
  }
  #toolbar button:hover, .btn:hover { background: #3d3125; color: #fff; }
  #popup {
    position: fixed;
    top: 56px;
    right: 14px;
    width: 340px;
    max-height: 70vh;
    overflow-y: auto;
    background: rgba(18, 20, 23, 0.96);
    border: 1px solid #c9a27a;
    border-radius: 8px;
    padding: 10px 12px;
    pointer-events: auto;
    display: none;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72);
  }
  #popup.open { display: block; }
  #popup h3 { font-size: 13px; color: #f0c99a; margin-bottom: 4px; }
  .sub { font-size: 11px; color: #a99f8d; margin-bottom: 8px; }
  .slider-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 11.5px; }
  .slider-row input[type=range] { flex: 1; accent-color: #c9a27a; }
  .mod-row { display: flex; align-items: flex-start; gap: 6px; margin: 4px 0; font-size: 11.5px; line-height: 1.25; }
  .mod-row.unmatched { opacity: 0.48; }
  .actions { display: flex; gap: 6px; margin-top: 8px; }
  .res-box { margin-top: 8px; padding-top: 6px; border-top: 1px solid rgba(201,162,122,0.25); font-size: 11.5px; color: #cde6b8; }
</style>
</head>
<body>
<div id="layer"></div>
<div id="stashSpot"><span id="stashSpotLbl"></span></div>
<div id="guideLayer" style="position:fixed;inset:0;pointer-events:none;display:none;"></div>
<div id="questToast"></div>
<div id="calibBox">
  <div style="font-weight:700;color:#f0c99a;margin-bottom:5px;">Calibrar Grades (12×5 / 12×10)</div>
  <label style="display:flex;gap:6px;align-items:center;margin-bottom:6px;"><input type="checkbox" id="chkGuide"> Mostrar guias</label>
  <div class="cal-row"><span>Inv X: <b id="lblInvX">0</b></span><div class="cal-btns"><button class="btn" data-c="invDx" data-d="-10">-10</button><button class="btn" data-c="invDx" data-d="-2">-2</button><button class="btn" data-c="invDx" data-d="2">+2</button><button class="btn" data-c="invDx" data-d="10">+10</button></div></div>
  <div class="cal-row"><span>Inv Y: <b id="lblInvY">0</b></span><div class="cal-btns"><button class="btn" data-c="invDy" data-d="-10">-10</button><button class="btn" data-c="invDy" data-d="-2">-2</button><button class="btn" data-c="invDy" data-d="2">+2</button><button class="btn" data-c="invDy" data-d="10">+10</button></div></div>
  <div class="cal-row"><span>Rit X: <b id="lblRitX">0</b></span><div class="cal-btns"><button class="btn" data-c="ritDx" data-d="-10">-10</button><button class="btn" data-c="ritDx" data-d="-2">-2</button><button class="btn" data-c="ritDx" data-d="2">+2</button><button class="btn" data-c="ritDx" data-d="10">+10</button></div></div>
  <div class="cal-row"><span>Rit Y: <b id="lblRitY">0</b></span><div class="cal-btns"><button class="btn" data-c="ritDy" data-d="-10">-10</button><button class="btn" data-c="ritDy" data-d="-2">-2</button><button class="btn" data-c="ritDy" data-d="2">+2</button><button class="btn" data-c="ritDy" data-d="10">+10</button></div></div>
  <div class="actions"><button class="btn" id="btnCalReset">Reset</button></div>
</div>
<div id="quickBadge">
  <div class="qb-head">
    <span class="qb-price" id="qbPrice">—</span>
    <button class="btn" id="qbFilters" title="Abrir filtros de mods">Filtros</button>
  </div>
  <div class="qb-name" id="qbName"></div>
  <div class="qb-stats" id="qbStats"></div>
  <div class="qb-meta" id="qbMeta"></div>
  <div class="qb-tags" id="qbTags"></div>
  <div id="qbCraft" style="display:none;"></div>
</div>
<div id="tradeDock"></div>
<div id="toolbar">
  <span id="status">Scan pronto</span>
  <button id="btnRescan" title="Escanear novamente">Re-scan</button>
  <button id="btnDetail" title="Busca detalhada de mods">Filtros</button>
  <button id="btnCalib" title="Calibrar grades Inventário e Ritual">⚙</button>
  <button id="btnClose" title="Fechar (Ctrl+Shift+E)">✕</button>
</div>
<div id="popup">
  <h3 id="itemName">Último item copiado</h3>
  <div class="sub" id="itemMeta"></div>
  <div class="slider-row">
    <span>Mínimo:</span>
    <input type="range" id="pctSlider" min="50" max="100" step="5" value="80">
    <b id="pctVal">80%</b>
  </div>
  <label class="mod-row" style="margin:0 0 6px 0;color:#ffe27a;cursor:pointer;">
    <input type="checkbox" id="chkWeighted">
    <span>Weighted Sum (peso automático por mod)</span>
  </label>
  <div id="modList"></div>
  <div class="actions">
    <button class="btn" id="btnPasteItem" title="Colar texto de item da área de transferência">Colar</button>
    <button class="btn" id="btnSearch">Buscar Preço</button>
    <button class="btn" id="btnOpenTrade" style="display:none;">Abrir Trade</button>
  </div>
  <div class="res-box" id="resBox"></div>
</div>
<script>
const post = (u, b) => fetch(u, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(b||{}) }).then(r=>r.json()).catch(()=>null);
let curMods = [];
let lastSearchUrl = '';
let curCalib = { invDx: 0, invDy: 0, ritDx: 0, ritDy: 0, invRect: null, ritRect: null };
const invEls = new Map();
const ritEls = new Map();

function pushHitRects() {
  const rects = [];
  for (const id of ['toolbar', 'popup', 'quickBadge', 'calibBox', 'tradeDock']) {
    const el = document.getElementById(id);
    if (!el || getComputedStyle(el).display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) rects.push({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  }
  post('/api/overlay/hit-rects', { kind: 'screen-scan', rects });
}

function renderScan(d) {
  const layer = document.getElementById('layer');
  const seenInv = new Set();
  const inv = (d && d.inventory) || [];
  inv.forEach(it => {
    const k = 'i_' + it.col + '_' + it.row;
    seenInv.add(k);
    let el = invEls.get(k);
    if (!el) { el = document.createElement('div'); el.className = 'inv-lbl'; layer.appendChild(el); invEls.set(k, el); }
    el.className = 'inv-lbl' + (it.best ? ' best' : (it.exalted > 0 && it.exalted < 0.5 ? ' trash' : ''));
    el.style.left = Math.round(it.x + it.w / 2) + 'px';
    el.style.top = Math.round(it.y + it.h - 2) + 'px';
    el.textContent = it.label || '';
    el.title = it.name || '';
  });
  for (const [k, el] of invEls.entries()) {
    if (!seenInv.has(k) && k.startsWith('i_')) { el.remove(); invEls.delete(k); }
  }
  const seenRit = new Set();
  const rit = (d && d.ritual) || [];
  rit.forEach(it => {
    const k = 'r_' + it.col + '_' + it.row;
    seenRit.add(k);
    let el = ritEls.get(k);
    if (!el) { el = document.createElement('div'); el.className = 'rit-lbl'; layer.appendChild(el); ritEls.set(k, el); }
    el.className = 'rit-lbl' + (it.best ? ' best' : (it.exalted > 0 && it.exalted < 0.5 ? ' trash' : ''));
    el.style.left = Math.round(it.x + it.w / 2) + 'px';
    el.style.top = Math.round(it.y + it.h - 2) + 'px';
    el.textContent = it.label || '';
    el.title = it.name || '';
  });
  for (const [k, el] of ritEls.entries()) {
    if (!seenRit.has(k) && k.startsWith('r_')) { el.remove(); ritEls.delete(k); }
  }
  layer.querySelectorAll('.exp-lbl').forEach(x => x.remove());
  const exp = (d && d.expedition) || [];
  exp.forEach(it => {
    const el = document.createElement('div');
    el.className = 'exp-lbl' + (it.best ? ' best' : '');
    el.style.left = Math.max(4, Math.round(it.x - 6)) + 'px';
    el.style.top = Math.round(it.y + it.h / 2) + 'px';
    el.textContent = it.label || '';
    layer.appendChild(el);
  });
  layer.querySelectorAll('.tac-lbl').forEach(x => x.remove());
  const tac = (d && d.tactical) || [];
  tac.forEach(it => {
    const el = document.createElement('div');
    const tone = ['good', 'warn', 'danger'].includes(it.tone) ? it.tone : 'warn';
    el.className = 'tac-lbl ' + tone;
    el.style.left = Math.round(it.x) + 'px';
    el.style.top = Math.round(it.y) + 'px';
    el.textContent = it.label || '';
    layer.appendChild(el);
  });
  const st = document.getElementById('status');
  st.textContent = inv.length + ' inv · ' + rit.length + ' rit · ' + exp.length + ' exp' + (tac.length ? (' · ' + tac.length + ' tac') : '');
  if (d && d.calib) renderCalib(d.calib);
  if (d && d.customItem) renderItemPopup(d.customItem);
  pushHitRects();
}

function renderCalib(c) {
  if (!c) return;
  curCalib = c;
  document.getElementById('lblInvX').textContent = c.invDx || 0;
  document.getElementById('lblInvY').textContent = c.invDy || 0;
  document.getElementById('lblRitX').textContent = c.ritDx || 0;
  document.getElementById('lblRitY').textContent = c.ritDy || 0;
  const gl = document.getElementById('guideLayer');
  gl.replaceChildren();
  if (c.invRect) {
    const r = c.invRect;
    const d = document.createElement('div'); d.className = 'grid-guide';
    d.style.left = Math.round(r.x) + 'px'; d.style.top = Math.round(r.y) + 'px';
    d.style.width = Math.round(r.cell * r.cols) + 'px'; d.style.height = Math.round(r.cell * r.rows) + 'px';
    gl.appendChild(d);
  }
  if (c.ritRect) {
    const r = c.ritRect;
    const d = document.createElement('div'); d.className = 'grid-guide rit';
    d.style.left = Math.round(r.x) + 'px'; d.style.top = Math.round(r.y) + 'px';
    d.style.width = Math.round(r.cell * r.cols) + 'px'; d.style.height = Math.round(r.cell * r.rows) + 'px';
    gl.appendChild(d);
  }
}

function renderQuickPrice(d) {
  if (!d) return;
  const qb = document.getElementById('quickBadge');
  document.getElementById('qbPrice').textContent = d.label || (d.ok ? '—' : 'Sem dados');
  document.getElementById('qbName').textContent = d.name || d.baseType || '';
  const qbs = document.getElementById('qbStats');
  qbs.textContent = d.quickStats || '';
  qbs.style.display = d.quickStats ? 'block' : 'none';
  document.getElementById('qbMeta').textContent = d.range ? ('Faixa: ' + d.range) : (d.summary || '');
  const tags = document.getElementById('qbTags');
  tags.replaceChildren();
  if (d.fallbackOnline) {
    const t = document.createElement('span'); t.className = 'qb-tag'; t.textContent = 'Venda presencial'; tags.appendChild(t);
  }
  if (d.ilvlMin && d.ilvlMin > 0) {
    const t = document.createElement('span'); t.className = 'qb-tag'; t.textContent = 'iLvl >= ' + d.ilvlMin; tags.appendChild(t);
  }
  if (d.ritualAction) {
    const t = document.createElement('span'); t.className = 'qb-tag rit'; t.textContent = 'Ritual: ' + d.ritualAction; tags.appendChild(t);
  }
  const cb = document.getElementById('qbCraft');
  if (d.craft && d.craft.ok) {
    cb.style.display = 'block';
    cb.replaceChildren();
    const ps = (d.craft.prefixes || 0) + 'P/' + (d.craft.suffixes || 0) + 'S (' + (d.craft.openPrefixes || 0) + 'P/' + (d.craft.openSuffixes || 0) + 'S livres)';
    const hdr = document.createElement('div'); hdr.className = 'craft-row';
    const bPs = document.createElement('b'); bPs.textContent = ps;
    const spSlug = document.createElement('span'); spSlug.textContent = String(d.craft.slug || '');
    hdr.appendChild(bPs); hdr.appendChild(spSlug);
    cb.appendChild(hdr);
    if (d.craft.whittlingNote) {
      const wr = document.createElement('div'); wr.className = 'craft-row whit';
      const wsp = document.createElement('span'); wsp.textContent = 'Whittling → ' + String(d.craft.whittlingNote);
      wr.appendChild(wsp); cb.appendChild(wr);
    }
    (d.craft.mods || []).slice(0, 6).forEach(m => {
      const mr = document.createElement('div'); mr.className = 'craft-row' + (m.isWhittling ? ' whit' : '');
      const ml = document.createElement('span');
      ml.textContent = '[' + String(m.kind || '?') + ' T' + (m.tier || 0) + '/' + (m.totalTiers || 0) + '] ' + String(m.fam || '');
      const mv = document.createElement('span'); mv.textContent = 'iLvl ' + (m.lvl || 0);
      mr.appendChild(ml); mr.appendChild(mv); cb.appendChild(mr);
    });
  } else {
    cb.style.display = 'none';
    cb.replaceChildren();
  }
  if (d.warning) {
    const t = document.createElement('span'); t.className = 'qb-tag warn'; t.textContent = d.warning; tags.appendChild(t);
  }
  const vx = Math.max(8, Math.min(window.innerWidth - 290, (d.x || 40) + 14));
  const vy = Math.max(8, Math.min(window.innerHeight - 130, (d.y || 40) - 24));
  qb.style.left = Math.round(vx) + 'px';
  qb.style.top = Math.round(vy) + 'px';
  qb.classList.add('open');
  if (d.customItem) renderItemPopup(d.customItem);
  pushHitRects();
}

function renderWhispers(list) {
  const dock = document.getElementById('tradeDock');
  dock.replaceChildren();
  (list || []).slice(0, 4).forEach(w => {
    const c = document.createElement('div'); c.className = 'tw-card';
    const loc = w.stashTab ? (' · ' + w.stashTab + ' (' + (w.stashLeft || '?') + ',' + (w.stashTop || '?') + ')') : '';
    const dotCls = 'tw-dot' + (w.inArea ? ' in' : '');
    const hd = document.createElement('div'); hd.className = 'tw-head';
    const whoSpan = document.createElement('span');
    const dot = document.createElement('span'); dot.className = dotCls;
    whoSpan.appendChild(dot); whoSpan.appendChild(document.createTextNode(w.buyer || ''));
    const priceSpan = document.createElement('span'); priceSpan.textContent = w.price || '';
    hd.appendChild(whoSpan); hd.appendChild(priceSpan);
    const mt = document.createElement('div'); mt.className = 'tw-meta';
    mt.textContent = (w.item || '') + loc;
    const bt = document.createElement('div'); bt.className = 'tw-btns';
    [['invite','Inv'],['trade','Trade'],['wait','1m'],['thanks','Ty'],['kick','Kick'],['dismiss','✕']].forEach(([act, lbl]) => {
      const b = document.createElement('button'); b.className = 'btn'; b.textContent = lbl;
      b.onclick = () => post('/api/trade/whisper-action', { id: w.id, buyer: w.buyer, action: act });
      bt.appendChild(b);
    });
    if (w.stashLeft > 0 && w.stashTop > 0) {
      const locBtn = document.createElement('button'); locBtn.className = 'btn'; locBtn.textContent = '12×12';
      locBtn.title = 'Destacar célula no baú normal (12×12)';
      locBtn.onclick = () => post('/api/trade/whisper-locate', { left: w.stashLeft, top: w.stashTop, quad: false, tab: w.stashTab || '', item: w.item || '' });
      const qBtn = document.createElement('button'); qBtn.className = 'btn'; qBtn.textContent = 'Quad';
      qBtn.title = 'Destacar célula no baú Quad (24×24)';
      qBtn.onclick = () => post('/api/trade/whisper-locate', { left: w.stashLeft, top: w.stashTop, quad: true, tab: w.stashTab || '', item: w.item || '' });
      bt.appendChild(locBtn); bt.appendChild(qBtn);
    }
    c.appendChild(hd); c.appendChild(mt); c.appendChild(bt);
    dock.appendChild(c);
  });
  pushHitRects();
}

let questToastTimer = null;
function showToastMsg(msg, ms) {
  const el = document.getElementById('questToast');
  el.textContent = String(msg || '');
  el.classList.add('open');
  if (questToastTimer) clearTimeout(questToastTimer);
  questToastTimer = setTimeout(() => el.classList.remove('open'), ms || 4200);
}
function renderQuestToast(d) {
  if (!d || !d.ok) {
    showToastMsg('Nenhuma missão reconhecida na tela (HUD em inglês)', 4200);
  } else {
    const nDone = (d.completedStepIds || []).length;
    showToastMsg('Missão: ' + (d.matchedTitle || d.matchedStepId) + (nDone > 0 ? (' · +' + nDone + ' etapa(s)') : ''), 4200);
  }
}

function renderItemPopup(ci) {
  document.getElementById('itemName').textContent = (ci.name || 'Item') + (ci.baseType && ci.baseType !== ci.name ? ' — ' + ci.baseType : '');
  document.getElementById('itemMeta').textContent = (ci.itemClass || '') + (ci.lang ? ' [' + ci.lang.toUpperCase() + ']' : '');
  curMods = (ci.mods || []).map(m => Object.assign({}, m));
  const list = document.getElementById('modList');
  list.replaceChildren();
  curMods.forEach((m, idx) => {
    const row = document.createElement('label');
    row.className = 'mod-row' + (m.statId ? '' : ' unmatched');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!m.enabled;
    cb.disabled = !m.statId;
    cb.onchange = () => { curMods[idx].enabled = cb.checked; };
    const sp = document.createElement('span');
    sp.textContent = m.text + (m.statId ? '' : ' (sem ID)');
    row.appendChild(cb);
    row.appendChild(sp);
    list.appendChild(row);
  });
}

document.getElementById('pctSlider').oninput = (e) => {
  document.getElementById('pctVal').textContent = e.target.value + '%';
};
document.getElementById('btnDetail').onclick = () => {
  const isOpen = document.getElementById('popup').classList.toggle('open');
  post('/api/screen/pin', { pinned: isOpen });
  pushHitRects();
};
document.getElementById('qbFilters').onclick = () => {
  document.getElementById('popup').classList.add('open');
  post('/api/screen/pin', { pinned: true });
  pushHitRects();
};
document.getElementById('btnCalib').onclick = () => {
  const isOpen = document.getElementById('calibBox').classList.toggle('open');
  post('/api/screen/pin', { pinned: isOpen || document.getElementById('popup').classList.contains('open') });
  if (isOpen) post('/api/screen/calibrate', {}).then(r => { if (r && r.calib) renderCalib(r.calib); });
  pushHitRects();
};
document.getElementById('chkGuide').onchange = (e) => {
  document.getElementById('guideLayer').style.display = e.target.checked ? 'block' : 'none';
};
document.querySelectorAll('#calibBox [data-c]').forEach(btn => {
  btn.onclick = () => {
    const k = btn.getAttribute('data-c');
    const d = Number(btn.getAttribute('data-d') || 0);
    const body = {}; body[k] = (curCalib[k] || 0) + d;
    post('/api/screen/calibrate', body).then(r => { if (r && r.calib) renderCalib(r.calib); });
  };
});
document.getElementById('btnCalReset').onclick = () => {
  post('/api/screen/calibrate', { reset: true }).then(r => { if (r && r.calib) renderCalib(r.calib); });
};
document.getElementById('btnClose').onclick = () => {
  document.getElementById('popup').classList.remove('open');
  document.getElementById('quickBadge').classList.remove('open');
  document.getElementById('calibBox').classList.remove('open');
  document.getElementById('guideLayer').style.display = 'none';
  post('/api/screen/pin', { pinned: false });
  post('/api/overlay/close', { kind: 'screen-scan' });
};
document.getElementById('btnRescan').onclick = async () => {
  document.getElementById('status').textContent = 'Escaneando...';
  const r = await post('/api/screen/scan', { ocr: true });
  if (r && r.ok) renderScan(r);
};
function renderStashLocate(d) {
  const spot = document.getElementById('stashSpot');
  if (!d || d.clear || !d.ok) {
    spot.classList.remove('open');
    return;
  }
  spot.style.left = Math.round(d.x) + 'px';
  spot.style.top = Math.round(d.y) + 'px';
  spot.style.width = Math.max(12, Math.round(d.w)) + 'px';
  spot.style.height = Math.max(12, Math.round(d.h)) + 'px';
  document.getElementById('stashSpotLbl').textContent = (d.tab ? d.tab + ' ' : '') + '(' + d.left + ',' + d.top + ')' + (d.item ? ' · ' + d.item : '');
  spot.classList.add('open');
}

document.getElementById('btnPasteItem').onclick = async () => {
  const r = await post('/api/screen/paste-item', {});
  if (r && r.ok && r.customItem) renderItemPopup(r.customItem);
  else if (r && r.error) document.getElementById('resBox').textContent = r.error;
};
document.getElementById('btnSearch').onclick = async () => {
  const pct = Number(document.getElementById('pctSlider').value || 80);
  const weighted = !!document.getElementById('chkWeighted').checked;
  document.getElementById('resBox').textContent = 'Consultando trade...';
  const r = await post('/api/trade/custom-search', { pct, mods: curMods, weighted });
  if (!r || !r.ok) {
    document.getElementById('resBox').textContent = (r && r.error) ? r.error : 'Falha na busca';
    return;
  }
  document.getElementById('resBox').textContent = r.summary || (r.total + ' anúncios');
  lastSearchUrl = r.searchUrl || '';
  document.getElementById('btnOpenTrade').style.display = lastSearchUrl ? 'inline-block' : 'none';
  pushHitRects();
};
document.getElementById('btnOpenTrade').onclick = () => {
  if (lastSearchUrl) post('/api/open-url', { url: lastSearchUrl });
};

let seq = 0;
async function poll() {
  try {
    const r = await fetch('/api/events?since=' + seq).then(x=>x.json());
    if (typeof r.seq === 'number') seq = r.seq;
    (r.events || []).forEach(ev => {
      if (ev.ch === 'screen:scan') renderScan(ev.data);
      else if (ev.ch === 'screen:quick-price') renderQuickPrice(ev.data);
      else if (ev.ch === 'screen:calib') renderCalib(ev.data);
      else if (ev.ch === 'quest:scan') renderQuestToast(ev.data);
      else if (ev.ch === 'lootfilter:build-updated' && ev.data && ev.data.changed) {
        showToastMsg(ev.data.message || ('Filtro da build atualizado (Nv. ' + (ev.data.level || 1) + ') — aperte Alt+Shift+F para recarregar'), 6000);
      }
      else if (ev.ch === 'lootfilter:build-toast' && ev.data && ev.data.message) {
        showToastMsg(ev.data.message, 4500);
      }
      else if (ev.ch === 'trade:whispers') renderWhispers(ev.data);
      else if (ev.ch === 'trade:locate') renderStashLocate(ev.data);
    });
  } catch {}
}
fetch('/api/screen/state').then(x=>x.json()).then(renderScan).catch(()=>{});
fetch('/api/trade/whispers').then(x=>x.json()).then(r=>{ if (r && r.whispers) renderWhispers(r.whispers); }).catch(()=>{});
setInterval(poll, 350);
window.addEventListener('resize', pushHitRects);
</script>
</body>
</html>"""
