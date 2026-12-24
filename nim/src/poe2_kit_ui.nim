## Dark/copper/Cinzel HTML/CSS/JS pages for PoE 2 Tactical Kit (/poe2-kit)
## and automatic Pre-Boss Readiness Alert (/boss-alert).

const BossAlertHtmlPage* = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Alerta de Boss</title>
<style>
  @font-face { font-family: 'Cinzel'; src: url('/assets/cinzel-600.woff2') format('woff2'); font-weight: 600; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: transparent; color: #ece5d8; font-family: 'Segoe UI', system-ui, sans-serif; font-size: 12px; overflow: hidden; }
  .card {
    background: rgba(18, 20, 23, 0.96);
    border: 1px solid #c9a27a;
    border-radius: 8px;
    padding: 10px 12px;
    box-shadow: 0 10px 28px rgba(0,0,0,0.65);
  }
  .hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; cursor: grab; }
  .title { font-family: 'Cinzel', Georgia, serif; color: #f0c99a; font-size: 13px; font-weight: 600; letter-spacing: .3px; }
  .badge { font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; text-transform: uppercase; }
  .HIGH, .PINNACLE { background: #6d1f1f; color: #ffcfcf; border: 1px solid #b54545; }
  .MEDIUM { background: #5a3c11; color: #ffe3b0; border: 1px solid #b88435; }
  .LOW { background: #1c3a2f; color: #c7f2e1; border: 1px solid #3c8669; }
  .close { background: transparent; border: 0; color: #c9a27a; font-size: 14px; cursor: pointer; padding: 0 4px; }
  .close:hover { color: #fff; }
  .res { color: #f5b971; font-weight: 600; margin-bottom: 5px; font-size: 11.5px; }
  ul { padding-left: 16px; color: #d8d0c2; line-height: 1.38; font-size: 11px; }
  .rw { margin-top: 6px; padding-top: 5px; border-top: 1px solid rgba(201,162,122,0.22); color: #9cdca9; font-size: 11px; }
</style>
</head>
<body>
<div class="card" id="card">
  <div class="hdr" id="hdr">
    <div style="display:flex;align-items:center;gap:6px;min-width:0;">
      <span class="badge HIGH" id="lvl">BOSS</span>
      <span class="title" id="boss">Carregando...</span>
    </div>
    <button class="close" id="btnClose" title="Fechar">✕</button>
  </div>
  <div class="res" id="res"></div>
  <ul id="mech"></ul>
  <div class="rw" id="rw"></div>
</div>
<script>
const post = (u, b) => fetch(u, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(b||{}) }).catch(()=>{});
document.getElementById('btnClose').onclick = () => post('/api/overlay/close', { kind: 'boss-alert' });
const hdr = document.getElementById('hdr');
hdr.addEventListener('mousedown', (e) => {
  if (e.target.id === 'btnClose') return;
  post('/api/overlay/drag-start', { kind: 'boss-alert' });
});
window.addEventListener('mouseup', () => post('/api/overlay/drag-end', {}));

function render(a) {
  if (!a || !a.hasAlert) return;
  const lvl = document.getElementById('lvl');
  lvl.textContent = a.threatLevel || 'BOSS';
  lvl.className = 'badge ' + (a.threatLevel || 'HIGH');
  document.getElementById('boss').textContent = a.bossName || a.areaId;
  document.getElementById('res').textContent = 'Res alvo: ' + (a.recommendedRes || 'Cap 75%');
  const ul = document.getElementById('mech');
  ul.innerHTML = '';
  (a.mechanics || []).forEach(m => { const li = document.createElement('li'); li.textContent = m; ul.appendChild(li); });
  const rws = (a.rewards || []).join(' · ');
  document.getElementById('rw').textContent = rws ? ('Recompensa: ' + rws) : '';
  document.getElementById('rw').style.display = rws ? 'block' : 'none';
}

let seq = 0;
async function poll() {
  try {
    const r = await fetch('/api/events?since=' + seq).then(x=>x.json());
    if (typeof r.seq === 'number') seq = r.seq;
    (r.events || []).forEach(ev => { if (ev.ch === 'poe2:boss-alert') render(ev.data); });
  } catch {}
}
fetch('/api/poe2/state').then(x=>x.json()).then(d => { if (d.currentBossAlert) render(d.currentBossAlert); }).catch(()=>{});
setInterval(poll, 350);
</script>
</body>
</html>"""

const Poe2KitHtmlPage* = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Kit Tático PoE 2</title>
<style>
  @font-face { font-family: 'Cinzel'; src: url('/assets/cinzel-600.woff2') format('woff2'); font-weight: 600; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  :root {
    --bg: #121417; --card: #191c20; --line: rgba(201,162,122,0.28);
    --gold: #d6b286; --gold2: #f0c99a; --txt: #ebe4d6; --muted: #a69c8e;
    --brick: #e05252; --high: #e8933a; --med: #e0c14f; --safe: #4eb883;
  }
  html, body { height: 100%; background: var(--bg); color: var(--txt); font-family: 'Segoe UI', system-ui, sans-serif; font-size: 12.5px; overflow: hidden; }
  .shell { display: flex; flex-direction: column; height: 100%; border: 1px solid #c9a27a; border-radius: 6px; overflow: hidden; }
  .top {
    display: flex; align-items: center; justify-content: space-between;
    padding: 8px 12px; background: linear-gradient(180deg, #211b15, #17181b);
    border-bottom: 1px solid var(--line); cursor: grab; user-select: none;
  }
  .top h1 { font-family: 'Cinzel', Georgia, serif; font-size: 14px; color: var(--gold2); letter-spacing: .5px; }
  .winbtn { background: transparent; border: 0; color: var(--gold); font-size: 14px; cursor: pointer; padding: 2px 7px; border-radius: 4px; }
  .winbtn:hover { background: rgba(255,255,255,0.08); color: #fff; }
  .tabs { display: flex; gap: 4px; padding: 6px 10px; background: #16181c; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
  .tab {
    background: #1d2025; color: var(--muted); border: 1px solid transparent;
    padding: 5px 9px; border-radius: 4px; cursor: pointer; font-size: 11.5px; font-weight: 600;
  }
  .tab.active { background: #2c2218; color: var(--gold2); border-color: var(--line); }
  .body { flex: 1; overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 10px; }
  .panel { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 10px; }
  .panel h2 { font-family: 'Cinzel', Georgia, serif; font-size: 12.5px; color: var(--gold); margin-bottom: 6px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  textarea, input, select {
    background: #101215; color: var(--txt); border: 1px solid var(--line);
    border-radius: 4px; padding: 5px 7px; font-size: 12px;
  }
  textarea { width: 100%; height: 76px; resize: vertical; font-family: Consolas, monospace; font-size: 11px; }
  .btn {
    background: #3a2a1a; color: var(--gold2); border: 1px solid #c9a27a;
    border-radius: 4px; padding: 5px 10px; cursor: pointer; font-size: 11.5px; font-weight: 600;
  }
  .btn:hover { background: #4d3722; }
  .btn.sm { padding: 3px 7px; font-size: 11px; }
  .pill { display: inline-block; padding: 2px 7px; border-radius: 4px; font-size: 10.5px; font-weight: 700; }
  .pill.BRICK, .pill.brick, .pill.RUN-ENDER, .pill.LETHAL, .pill.PINNACLE { background: rgba(224,82,82,0.2); color: #ff9c9c; border: 1px solid var(--brick); }
  .pill.DANGER, .pill.high, .pill.HIGH, .pill.AVOID { background: rgba(232,147,58,0.2); color: #ffd09a; border: 1px solid var(--high); }
  .pill.CAUTION, .pill.medium, .pill.MEDIUM { background: rgba(224,193,79,0.2); color: #ffeb99; border: 1px solid var(--med); }
  .pill.SAFE, .pill.reward, .pill.FREE, .pill.S, .pill.LOW { background: rgba(78,184,131,0.2); color: #9ff0c6; border: 1px solid var(--safe); }
  .pill.A, .pill.B { background: rgba(100,150,230,0.2); color: #bdd8ff; border: 1px solid #6496e6; }
  table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
  th, td { text-align: left; padding: 4px 6px; border-bottom: 1px solid rgba(255,255,255,0.06); }
  th { color: var(--gold); font-weight: 600; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .kpi { background: #14161a; border: 1px solid var(--line); border-radius: 5px; padding: 7px 8px; }
  .kpi .lbl { color: var(--muted); font-size: 10.5px; }
  .kpi .val { color: var(--gold2); font-size: 15px; font-weight: 700; margin-top: 2px; }
  .muted { color: var(--muted); font-size: 11px; }
  .hidden { display: none !important; }
  .moditem { display: flex; justify-content: space-between; gap: 8px; padding: 5px 0; border-bottom: 1px solid rgba(255,255,255,0.06); align-items: flex-start; }
  .sp-grid { display: grid; grid-template-columns: 1fr 70px 64px; gap: 6px; align-items: center; padding: 3px 0; border-bottom: 1px solid rgba(255,255,255,0.05); }
</style>
</head>
<body>
<div class="shell">
  <div class="top" id="topBar">
    <h1>⚡ Kit Tático PoE 2</h1>
    <div class="row">
      <label class="muted" style="display:flex;align-items:center;gap:4px;cursor:pointer;">
        <input type="checkbox" id="chkBossAlerts" checked> Alertas Boss
      </label>
      <button class="winbtn" id="btnClose" title="Fechar">✕</button>
    </div>
  </div>
  <div class="tabs">
    <button class="tab active" data-tab="ws">Waystones</button>
    <button class="tab" data-tab="sell">Vender &amp; MBVM</button>
    <button class="tab" data-tab="trials">Trials</button>
    <button class="tab" data-tab="spirit">Spirit &amp; Gemas</button>
    <button class="tab" data-tab="bosses">Bosses</button>
    <button class="tab" data-tab="craft2">Craft 2.0 &amp; Alva</button>
    <button class="tab" data-tab="session">Sessão</button>
  </div>
  <div class="body">
    <!-- Waystones -->
    <section id="tab-ws">
      <div class="panel">
        <h2>Analisador de Waystones (Alt+W no jogo)</h2>
        <div class="row" style="margin-bottom:6px;">
          <label class="muted">Perfil:</label>
          <select id="wsProfile">
            <option value="all">Todos</option>
            <option value="life">Life</option>
            <option value="es">Energy Shield</option>
            <option value="evasion">Evasion</option>
            <option value="armour">Armour</option>
            <option value="minion">Minion</option>
          </select>
          <button class="btn" id="btnAnalyzeWs">Analisar Texto</button>
          <button class="btn sm" id="btnAnalyzeClip">Ler Clipboard</button>
        </div>
        <textarea id="wsText" placeholder="Cole aqui o texto copiado (Ctrl+C) de uma Waystone..."></textarea>
      </div>
      <div class="panel" id="wsResult" style="display:none;margin-top:8px;">
        <div class="row" style="justify-content:space-between;margin-bottom:6px;">
          <strong id="wsName" style="color:var(--gold2);"></strong>
          <span class="pill SAFE" id="wsVerdict">SAFE</span>
        </div>
        <div class="kpis" id="wsKpis" style="margin-bottom:8px;"></div>
        <div id="wsMods"></div>
      </div>
    </section>

    <!-- Vender & MBVM-DB -->
    <section id="tab-sell" class="hidden">
      <div class="panel" style="margin-bottom:8px;">
        <h2>Quanto vale para vender (PT-BR → EN + poe.ninja + poe2db)</h2>
        <div class="row" style="margin-bottom:6px;">
          <button class="btn" id="btnSellEval">Avaliar Venda</button>
          <button class="btn sm" id="btnSellClip">Ler Clipboard</button>
          <button class="btn sm" id="btnSellLive">Consultar Trade API</button>
        </div>
        <textarea id="sellText" placeholder="Cole aqui o texto copiado (Ctrl+C) de qualquer item em PT-BR ou EN..."></textarea>
      </div>
      <div class="panel" id="sellResult" style="display:none;margin-bottom:8px;">
        <div class="row" style="justify-content:space-between;margin-bottom:6px;">
          <strong id="sellTitle" style="color:var(--gold2);"></strong>
          <span class="pill SAFE" id="sellVerdict">-</span>
        </div>
        <div class="kpis" id="sellKpis" style="margin-bottom:6px;"></div>
        <div id="sellReasons" class="muted" style="line-height:1.45;margin-bottom:6px;"></div>
        <div class="row" id="sellLinks"></div>
      </div>
      <div class="panel">
        <div class="row" style="justify-content:space-between;margin-bottom:6px;">
          <h2>Banco MBVM PoE 2 (<span id="mbvmStats">carregando...</span>)</h2>
        </div>
        <div class="row" style="margin-bottom:6px;">
          <input id="mbvmQuery" placeholder="Ex.: Coração de Ming, Fox Idol, Spirit Walker, Allies..." style="flex:1;">
          <button class="btn sm" id="btnMbvmSearch">Buscar</button>
        </div>
        <div id="mbvmResults"></div>
      </div>
    </section>

    <!-- Trials -->
    <section id="tab-trials" class="hidden">
      <div class="panel" style="margin-bottom:8px;">
        <div class="row" style="justify-content:space-between;margin-bottom:6px;">
          <h2>Trial of the Sekhemas (Honour Res Cap: 75%)</h2>
          <input id="trialFilter" placeholder="Filtrar boon/affliction/mod..." style="width:200px;">
        </div>
        <div id="sekhemasList"></div>
      </div>
      <div class="panel">
        <h2>Trial of Chaos (Ultimatum)</h2>
        <div id="chaosList"></div>
      </div>
    </section>

    <!-- Spirit & Gems -->
    <section id="tab-spirit" class="hidden">
      <div class="panel" style="margin-bottom:8px;">
        <h2>Orçamento de Spirit</h2>
        <div class="row" style="margin-bottom:8px;">
          <label class="muted">Quest <input type="number" id="spQuest" value="100" style="width:60px;"></label>
          <label class="muted">Gear <input type="number" id="spGear" value="0" style="width:60px;"></label>
          <label class="muted">Eficiência % <input type="number" id="spEff" value="0" style="width:58px;"></label>
          <button class="btn sm" id="btnSaveSpirit">Salvar</button>
        </div>
        <div class="kpis" id="spKpis" style="margin-bottom:8px;"></div>
        <div id="spSkills"></div>
      </div>
      <div class="panel">
        <h2>Breakpoints — Uncut Gems</h2>
        <table><thead><tr><th>Gema</th><th>Nível</th><th>Onde Cai</th></tr></thead><tbody id="uncutTbl"></tbody></table>
      </div>
    </section>

    <!-- Bosses -->
    <section id="tab-bosses" class="hidden">
      <div class="panel">
        <h2>Alertas Pré-Boss (Client.txt automático)</h2>
        <div id="bossList"></div>
      </div>
    </section>

    <!-- Craft 2.0 & Alva -->
    <section id="tab-craft2" class="hidden">
      <div class="panel" style="margin-bottom:8px;">
        <h2>Alva Currency Exchange (poe.ninja)</h2>
        <table><thead><tr><th>Moeda</th><th>Em Divine</th><th>Em Exalted</th><th>Por 1 Divine</th></tr></thead><tbody id="alvaTbl"></tbody></table>
      </div>
      <div class="panel" style="margin-bottom:8px;">
        <h2>Omens (PoE 2)</h2>
        <div id="omensList"></div>
      </div>
      <div class="panel" style="margin-bottom:8px;">
        <h2>Runes &amp; Soul Cores</h2>
        <table><thead><tr><th>Item</th><th>Arma</th><th>Armadura/Escudo</th></tr></thead><tbody id="runesTbl"></tbody></table>
      </div>
      <div class="panel">
        <h2>Vaal Orb Corruption</h2>
        <div id="vaalList"></div>
      </div>
    </section>

    <!-- Session Telemetry -->
    <section id="tab-session" class="hidden">
      <div class="panel">
        <div class="row" style="justify-content:space-between;margin-bottom:8px;">
          <h2>Telemetria da Sessão (Client.txt passivo)</h2>
          <button class="btn sm" id="btnResetTel">Zerar</button>
        </div>
        <div class="kpis" id="telKpis" style="margin-bottom:8px;"></div>
        <table><thead><tr><th>Zona</th><th>Lv</th><th>Tempo</th><th>Mortes</th></tr></thead><tbody id="telZones"></tbody></table>
      </div>
    </section>
  </div>
</div>
<script>
let STATE = null;
let evSeq = 0;
const post = (u, b) => fetch(u, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(b||{}) }).then(r=>r.json()).catch(()=>({}));
const esc = s => String(s??'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmtSec = s => { s = Math.max(0, Math.round(Number(s)||0)); const m = Math.floor(s/60), r = s%60; const h = Math.floor(m/60); return h>0 ? `${h}h ${m%60}m` : `${m}m ${String(r).padStart(2,'0')}s`; };

document.getElementById('btnClose').onclick = () => post('/api/overlay/close', { kind: 'poe2-kit' });
document.getElementById('topBar').addEventListener('mousedown', (e) => {
  if (e.target.closest('button,input,label')) return;
  post('/api/overlay/drag-start', { kind: 'poe2-kit' });
});
window.addEventListener('mouseup', () => post('/api/overlay/drag-end', {}));

document.querySelectorAll('.tab').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.tab').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    const t = btn.dataset.tab;
    document.querySelectorAll('section[id^="tab-"]').forEach(s=>s.classList.toggle('hidden', s.id !== 'tab-'+t));
  };
});

document.getElementById('chkBossAlerts').onchange = (e) => {
  post('/api/poe2/settings', { bossAlertsEnabled: e.target.checked, waystoneProfile: document.getElementById('wsProfile').value });
};

function renderWaystone(r) {
  if (!r || !r.ok) return;
  document.getElementById('wsResult').style.display = 'block';
  document.getElementById('wsName').textContent = (r.tier ? `T${r.tier} · ` : '') + (r.name || 'Waystone');
  const v = document.getElementById('wsVerdict');
  v.textContent = r.verdict || 'SAFE';
  v.className = 'pill ' + (r.verdict || 'SAFE');
  document.getElementById('wsKpis').innerHTML = [
    ['Perigo', r.dangerScore], ['Recompensa', r.rewardScore],
    ['Drop WS', (r.waystoneDrop||0)+'%'], ['Pack/Rarity', `${r.packSize||0}% / ${r.rarity||0}%`]
  ].map(([k,val]) => `<div class="kpi"><div class="lbl">${k}</div><div class="val">${val}</div></div>`).join('');
  document.getElementById('wsMods').innerHTML = (r.mods || []).map(m =>
    `<div class="moditem"><div><strong>${esc(m.label)}</strong><div class="muted">${esc(m.text)} — ${esc(m.note)}</div></div><span class="pill ${esc(m.severity)}">${esc(m.severity)}</span></div>`
  ).join('') || '<div class="muted">Nenhum modificador conhecido detectado.</div>';
}

document.getElementById('btnAnalyzeWs').onclick = async () => {
  const r = await post('/api/poe2/waystone', { text: document.getElementById('wsText').value, profile: document.getElementById('wsProfile').value });
  renderWaystone(r);
};
document.getElementById('btnAnalyzeClip').onclick = async () => {
  const r = await post('/api/poe2/waystone', { text: '', profile: document.getElementById('wsProfile').value });
  renderWaystone(r);
};

function renderSell(sv) {
  if (!sv || !sv.ok) {
    document.getElementById('sellResult').style.display = 'block';
    document.getElementById('sellTitle').textContent = (sv && sv.error) || 'Item inválido';
    document.getElementById('sellVerdict').textContent = 'ERRO';
    document.getElementById('sellVerdict').className = 'pill BRICK';
    document.getElementById('sellKpis').innerHTML = '';
    document.getElementById('sellReasons').innerHTML = '';
    document.getElementById('sellLinks').innerHTML = '';
    return;
  }
  document.getElementById('sellResult').style.display = 'block';
  const nm = (sv.name_pt && sv.name_en && sv.name_pt !== sv.name_en) ? `${sv.name_pt} (${sv.name_en})` : (sv.name_pt || sv.name_en || '');
  document.getElementById('sellTitle').textContent = nm;
  const v = document.getElementById('sellVerdict');
  v.textContent = sv.sell_verdict || '-';
  v.className = 'pill ' + (sv.est_exalted >= 25 ? 'SAFE' : (sv.est_exalted >= 2 ? 'A' : (sv.est_exalted >= 0.8 ? 'MEDIUM' : 'CAUTION')));
  document.getElementById('sellKpis').innerHTML = [
    ['Exalted', sv.est_exalted + ' Ex'],
    ['Chaos', sv.est_chaos + ' c'],
    ['Divine', sv.est_divine + ' Div'],
    ['Fonte', (sv.source || '-').replace(' (', '<br>(')]
  ].map(([k,val]) => `<div class="kpi"><div class="lbl">${k}</div><div class="val" style="font-size:12.5px;">${val}</div></div>`).join('');
  document.getElementById('sellReasons').innerHTML = (sv.reasons || []).map(x => `<div>• ${esc(x)}</div>`).join('') || '<div>Sem observações extras.</div>';
  let links = '';
  if (sv.poe2db_url) links += `<a class="btn sm" href="${esc(sv.poe2db_url)}" target="_blank">Abrir poe2db.tw/pt/</a>`;
  if (sv.trade_search_url) links += `<a class="btn sm" href="${esc(sv.trade_search_url)}" target="_blank">Abrir no Trade (Instant)</a>`;
  document.getElementById('sellLinks').innerHTML = links;
}

document.getElementById('btnSellEval').onclick = async () => renderSell(await post('/api/price/sell-value', { itemText: document.getElementById('sellText').value, liveTrade: false }));
document.getElementById('btnSellClip').onclick = async () => renderSell(await post('/api/price/sell-value', { itemText: '', liveTrade: false }));
document.getElementById('btnSellLive').onclick = async () => renderSell(await post('/api/price/sell-value', { itemText: document.getElementById('sellText').value, liveTrade: true }));

async function loadMbvmStats() {
  try {
    const s = await fetch('/api/poe2/knowledge/stats').then(r=>r.json());
    if (s && s.ok) {
      document.getElementById('mbvmStats').textContent = `${s.symbol_count} símbolos · ${s.edge_count} arestas CSR`;
    }
  } catch {}
}
async function runMbvmSearch() {
  const q = (document.getElementById('mbvmQuery').value || '').trim();
  if (!q) return;
  const r = await fetch('/api/poe2/knowledge/slice?q=' + encodeURIComponent(q) + '&depth=1').then(x=>x.json()).catch(()=>({}));
  document.getElementById('mbvmResults').innerHTML = (r.items || []).map(it =>
    `<div class="moditem"><div><strong>${esc(it.pt ? it.pt + ' (' + it.en + ')' : it.en)}</strong> <span class="muted">[${esc(it.category)}]</span><div class="muted">${esc(it.summary || '')}</div></div><a class="btn sm" href="${esc(it.poe2db_url)}" target="_blank">poe2db</a></div>`
  ).join('') || '<div class="muted">Nenhum resultado no banco MBVM.</div>';
}
document.getElementById('btnMbvmSearch').onclick = runMbvmSearch;
document.getElementById('mbvmQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') runMbvmSearch(); });
loadMbvmStats();

function renderTrials() {
  if (!STATE || !STATE.trials) return;
  const q = (document.getElementById('trialFilter').value || '').toLowerCase();
  const s = STATE.trials.sekhemas || {};
  const match = (x) => !q || (x.name+' '+x.effect+' '+x.tier).toLowerCase().includes(q);
  const bHtml = (s.boons||[]).filter(match).map(x => `<div class="moditem"><div><strong>${esc(x.name)}</strong><div class="muted">${esc(x.effect)}</div></div><span class="pill ${esc(x.tier)}">${esc(x.tier)}</span></div>`).join('');
  const aHtml = (s.afflictions||[]).filter(match).map(x => `<div class="moditem"><div><strong>${esc(x.name)}</strong><div class="muted">${esc(x.effect)}</div></div><span class="pill ${esc(x.tier)}">${esc(x.tier)}</span></div>`).join('');
  document.getElementById('sekhemasList').innerHTML = '<div class="muted" style="margin-bottom:4px;">Boons</div>'+bHtml+'<div class="muted" style="margin:6px 0 4px;">Afflictions</div>'+aHtml;
  const cHtml = ((STATE.trials.chaos||{}).mods||[]).filter(match).map(x => `<div class="moditem"><div><strong>${esc(x.name)}</strong><div class="muted">${esc(x.effect)}</div></div><span class="pill ${esc(x.tier)}">${esc(x.tier)}</span></div>`).join('');
  document.getElementById('chaosList').innerHTML = cHtml;
}
document.getElementById('trialFilter').oninput = renderTrials;

let spiritCounts = {};
function renderSpiritCalc(calc) {
  document.getElementById('spKpis').innerHTML = [
    ['Total', calc.totalSpirit], ['Reservado', calc.usedSpirit],
    ['Livre', calc.freeSpirit], ['Status', calc.overBudget ? 'EXCESSO' : 'OK']
  ].map(([k,v]) => `<div class="kpi"><div class="lbl">${k}</div><div class="val" style="color:${k==='Status'&&calc.overBudget?'var(--brick)':'var(--gold2)'}">${v}</div></div>`).join('');
}
function collectSpiritPayload() {
  const skills = ((STATE&&STATE.spiritCatalog)||{}).skills || [];
  const items = [];
  skills.forEach(sk => { const c = Number(spiritCounts[sk.id]||0); if (c > 0) items.push({ id: sk.id, cost: sk.cost, count: c }); });
  return {
    questSpirit: Number(document.getElementById('spQuest').value||0),
    gearSpirit: Number(document.getElementById('spGear').value||0),
    efficiencyPct: Number(document.getElementById('spEff').value||0),
    items
  };
}
function renderSpirit() {
  const cat = (STATE&&STATE.spiritCatalog) || {};
  const b = (STATE&&STATE.spiritBudget) || {};
  document.getElementById('spQuest').value = b.questSpirit ?? 100;
  document.getElementById('spGear').value = b.gearSpirit ?? 0;
  document.getElementById('spEff').value = b.efficiencyPct ?? 0;
  spiritCounts = {};
  (b.items||[]).forEach(it => spiritCounts[it.id] = it.count);
  document.getElementById('spSkills').innerHTML = (cat.skills||[]).map(sk =>
    `<div class="sp-grid"><span>${esc(sk.name)}</span><span class="muted">${sk.cost} Sp</span><input type="number" min="0" max="30" data-sp="${esc(sk.id)}" value="${spiritCounts[sk.id]||0}" style="width:54px;"></div>`
  ).join('');
  document.querySelectorAll('input[data-sp]').forEach(inp => {
    inp.oninput = () => { spiritCounts[inp.dataset.sp] = Number(inp.value||0); updateSpiritLive(); };
  });
  document.getElementById('uncutTbl').innerHTML = (cat.uncutBreakpoints||[]).map(u => `<tr><td>Lv ${u.gemLv}</td><td>${u.charLv}</td><td>${esc(u.where)}</td></tr>`).join('');
  if (STATE&&STATE.spiritCalc) renderSpiritCalc(STATE.spiritCalc);
}
async function updateSpiritLive() {
  const r = await post('/api/poe2/spirit', collectSpiritPayload());
  if (r && r.ok) renderSpiritCalc(r);
}
document.getElementById('btnSaveSpirit').onclick = updateSpiritLive;
['spQuest','spGear','spEff'].forEach(id => document.getElementById(id).oninput = updateSpiritLive);

function renderBosses() {
  const list = (STATE&&STATE.bossCatalog) || [];
  document.getElementById('bossList').innerHTML = list.map(b =>
    `<div class="moditem"><div><strong>${esc(b.bossName)}</strong> <span class="muted">(${esc(b.areaId)})</span><div class="muted">Res: ${esc(b.recommendedRes)} · ${esc((b.mechanics||[]).join(' | '))}</div></div><span class="pill ${esc(b.threatLevel)}">${esc(b.threatLevel)}</span></div>`
  ).join('');
}

function renderCraft2() {
  const c2 = (STATE&&STATE.craft2) || {};
  document.getElementById('omensList').innerHTML = (c2.omens||[]).map(o => `<div class="moditem"><strong>${esc(o.name)}</strong><span class="muted" style="text-align:right;">${esc(o.use)}</span></div>`).join('');
  document.getElementById('runesTbl').innerHTML = (c2.runes||[]).map(r => `<tr><td>${esc(r.name)}</td><td>${esc(r.weapon)}</td><td>${esc(r.armour)}</td></tr>`).join('');
  document.getElementById('vaalList').innerHTML = (c2.vaalOutcomes||[]).map(v => `<div class="moditem"><div><strong>${esc(v.outcome)}</strong><div class="muted">${esc(v.note)}</div></div><span class="pill MEDIUM">${esc(v.chance)}</span></div>`).join('');
  const alva = (STATE&&STATE.alvaSpread) || [];
  document.getElementById('alvaTbl').innerHTML = alva.map(a => `<tr><td>${esc(a.name)}</td><td>${a.inDivine}</td><td>${a.inExalted}</td><td>${a.perDivine}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Sem cotações carregadas no momento.</td></tr>';
}

function renderTelemetry(t) {
  if (!t) return;
  document.getElementById('telKpis').innerHTML = [
    ['Sessão', fmtSec(t.sessionSec)], ['Combate / Cidade', `${fmtSec(t.combatSec)} / ${fmtSec(t.townSec)}`],
    ['Mapas/h', t.mapsPerHour || 0], ['Mortes', t.deaths || 0]
  ].map(([k,v]) => `<div class="kpi"><div class="lbl">${k}</div><div class="val">${v}</div></div>`).join('');
  document.getElementById('telZones').innerHTML = (t.recentZones||[]).map(z => `<tr><td>${esc(z.name)}</td><td>${z.level||'-'}</td><td>${fmtSec(z.durationSec)}</td><td>${z.deaths||0}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Aguardando trocas de zona no Client.txt...</td></tr>';
}
document.getElementById('btnResetTel').onclick = async () => {
  const r = await post('/api/poe2/telemetry/reset', {});
  if (r && r.telemetry) renderTelemetry(r.telemetry);
};

async function loadState() {
  try {
    STATE = await fetch('/api/poe2/state').then(r=>r.json());
    document.getElementById('chkBossAlerts').checked = STATE.bossAlertsEnabled !== false;
    if (STATE.waystoneProfile) document.getElementById('wsProfile').value = STATE.waystoneProfile;
    if (STATE.lastWaystone && STATE.lastWaystone.ok) renderWaystone(STATE.lastWaystone);
    renderTrials(); renderSpirit(); renderBosses(); renderCraft2(); renderTelemetry(STATE.telemetry);
  } catch {}
}

async function pollEvents() {
  try {
    const r = await fetch('/api/events?since=' + evSeq).then(x=>x.json());
    if (typeof r.seq === 'number') evSeq = r.seq;
    (r.events||[]).forEach(ev => {
      if (ev.ch === 'poe2:waystone') {
        renderWaystone(ev.data);
        document.querySelector('.tab[data-tab="ws"]').click();
      }
    });
  } catch {}
}

loadState();
setInterval(pollEvents, 400);
setInterval(async () => {
  try { const d = await fetch('/api/poe2/state').then(x=>x.json()); if (d.telemetry) renderTelemetry(d.telemetry); } catch {}
}, 4000);
</script>
</body>
</html>"""
