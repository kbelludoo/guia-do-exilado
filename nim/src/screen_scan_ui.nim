## Transparent click-through HTML/CSS/JS overlay for Inventory 12x5 icons,
## Expedition OCR reward prices, and interactive Custom Mod Search popup (/screen-scan).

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
  .inv-lbl.best, .exp-lbl.best {
    border-color: #f6c945;
    color: #ffe27a;
    background: rgba(54, 41, 8, 0.94);
    box-shadow: 0 0 8px rgba(246, 201, 69, 0.55);
  }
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
<div id="toolbar">
  <span id="status">Scan pronto</span>
  <button id="btnRescan" title="Escanear novamente">Re-scan</button>
  <button id="btnDetail" title="Busca detalhada de mods">Filtros</button>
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
  <div id="modList"></div>
  <div class="actions">
    <button class="btn" id="btnSearch">Buscar Preço</button>
    <button class="btn" id="btnOpenTrade" style="display:none;">Abrir Trade</button>
  </div>
  <div class="res-box" id="resBox"></div>
</div>
<script>
const post = (u, b) => fetch(u, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(b||{}) }).then(r=>r.json()).catch(()=>null);
let curMods = [];
let lastSearchUrl = '';
const invEls = new Map();

function pushHitRects() {
  const rects = [];
  for (const id of ['toolbar', 'popup']) {
    const el = document.getElementById(id);
    if (!el || getComputedStyle(el).display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) rects.push({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  }
  post('/api/overlay/hit-rects', { kind: 'screen-scan', rects });
}

function renderScan(d) {
  const layer = document.getElementById('layer');
  const seen = new Set();
  const inv = (d && d.inventory) || [];
  inv.forEach(it => {
    const k = 'i_' + it.col + '_' + it.row;
    seen.add(k);
    let el = invEls.get(k);
    if (!el) { el = document.createElement('div'); el.className = 'inv-lbl'; layer.appendChild(el); invEls.set(k, el); }
    el.className = 'inv-lbl' + (it.best ? ' best' : '');
    el.style.left = Math.round(it.x + it.w / 2) + 'px';
    el.style.top = Math.round(it.y + it.h - 2) + 'px';
    el.textContent = it.label || '';
    el.title = it.name || '';
  });
  for (const [k, el] of invEls.entries()) {
    if (!seen.has(k) && k.startsWith('i_')) { el.remove(); invEls.delete(k); }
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
  const st = document.getElementById('status');
  st.textContent = inv.length + ' inv · ' + exp.length + ' exp';
  if (d && d.customItem) renderItemPopup(d.customItem);
  pushHitRects();
}

function renderItemPopup(ci) {
  document.getElementById('itemName').textContent = (ci.name || 'Item') + (ci.baseType && ci.baseType !== ci.name ? ' — ' + ci.baseType : '');
  document.getElementById('itemMeta').textContent = (ci.itemClass || '') + (ci.lang ? ' [' + ci.lang.toUpperCase() + ']' : '');
  curMods = (ci.mods || []).map(m => Object.assign({}, m));
  const list = document.getElementById('modList');
  list.innerHTML = '';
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
  document.getElementById('popup').classList.toggle('open');
  pushHitRects();
};
document.getElementById('btnClose').onclick = () => post('/api/overlay/close', { kind: 'screen-scan' });
document.getElementById('btnRescan').onclick = async () => {
  document.getElementById('status').textContent = 'Escaneando...';
  const r = await post('/api/screen/scan', { ocr: true });
  if (r && r.ok) renderScan(r);
};
document.getElementById('btnSearch').onclick = async () => {
  const pct = Number(document.getElementById('pctSlider').value || 80);
  document.getElementById('resBox').textContent = 'Consultando trade...';
  const r = await post('/api/trade/custom-search', { pct, mods: curMods });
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
    (r.events || []).forEach(ev => { if (ev.ch === 'screen:scan') renderScan(ev.data); });
  } catch {}
}
fetch('/api/screen/state').then(x=>x.json()).then(renderScan).catch(()=>{});
setInterval(poll, 350);
window.addEventListener('resize', pushHitRects);
</script>
</body>
</html>"""
