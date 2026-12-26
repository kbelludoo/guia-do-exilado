## Páginas HTML/CSS/JS embutidas 100% em PT-BR com manipulação segura do DOM:
## - Kit Tático do Exilado (/poe2-kit e ?embed=1 integrado na janela principal)
## - Alerta Pré-Chefe automático (/boss-alert)

const BossAlertHtmlPage* = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Alerta de Chefe</title>
<style>
  @font-face { font-family: 'Cinzel'; src: url('/assets/cinzel-600.woff2') format('woff2'); font-weight: 600; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: transparent; color: #ece5d8; font-family: 'Segoe UI', system-ui, sans-serif; font-size: 12px; overflow: hidden; }
  .card {
    background: rgba(20, 17, 15, 0.96);
    border: 1px solid #c9925c;
    border-radius: 10px;
    padding: 11px 13px;
    box-shadow: 0 12px 28px rgba(0,0,0,0.68);
  }
  .hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; cursor: grab; }
  .title { font-family: 'Cinzel', Georgia, serif; color: #f0c99a; font-size: 13px; font-weight: 600; letter-spacing: .3px; }
  .badge { font-size: 10px; font-weight: 700; padding: 2px 7px; border-radius: 4px; text-transform: uppercase; letter-spacing: .4px; }
  .HIGH, .PINNACLE { background: #6d1f1f; color: #ffcfcf; border: 1px solid #b54545; }
  .MEDIUM { background: #5a3c11; color: #ffe3b0; border: 1px solid #b88435; }
  .LOW { background: #1c3a2f; color: #c7f2e1; border: 1px solid #3c8669; }
  .close { background: transparent; border: 0; color: #c9a27a; font-size: 14px; cursor: pointer; padding: 0 4px; }
  .close:hover { color: #fff; }
  .res { color: #f5b971; font-weight: 600; margin-bottom: 5px; font-size: 11.5px; }
  ul { padding-left: 16px; color: #d8d0c2; line-height: 1.4; font-size: 11px; }
  .rw { margin-top: 6px; padding-top: 5px; border-top: 1px solid rgba(201,162,122,0.22); color: #9cdca9; font-size: 11px; }
</style>
</head>
<body>
<div class="card" id="card">
  <div class="hdr" id="hdr">
    <div style="display:flex;align-items:center;gap:6px;min-width:0;">
      <span class="badge HIGH" id="lvl">CHEFE</span>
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
const THREAT_PT = { LOW: 'BAIXO', MEDIUM: 'MÉDIO', HIGH: 'ALTO', PINNACLE: 'ÁPICE' };
document.getElementById('btnClose').onclick = () => post('/api/overlay/close', { kind: 'boss-alert' });
const hdr = document.getElementById('hdr');
hdr.addEventListener('mousedown', (e) => {
  if (e.target.id === 'btnClose') return;
  post('/api/overlay/drag-start', { kind: 'boss-alert' });
});
window.addEventListener('mouseup', () => post('/api/overlay/drag-end', {}));

function render(a) {
  if (!a || !a.hasAlert) return;
  const code = String(a.threatLevel || 'HIGH');
  const lvl = document.getElementById('lvl');
  lvl.textContent = THREAT_PT[code] || 'CHEFE';
  lvl.className = 'badge ' + (THREAT_PT[code] ? code : 'HIGH');
  document.getElementById('boss').textContent = a.bossName || a.areaId || 'Chefe';
  document.getElementById('res').textContent = 'Resistência recomendada: ' + (a.recommendedRes || 'Limite 75%');
  const ul = document.getElementById('mech');
  ul.replaceChildren();
  (a.mechanics || []).forEach(m => {
    const li = document.createElement('li');
    li.textContent = String(m || '');
    ul.appendChild(li);
  });
  const rws = (a.rewards || []).join(' · ');
  const rwEl = document.getElementById('rw');
  rwEl.textContent = rws ? ('Recompensa: ' + rws) : '';
  rwEl.style.display = rws ? 'block' : 'none';
}

let seq = 0;
async function poll() {
  try {
    const r = await fetch('/api/events?since=' + seq).then(x=>x.json());
    if (typeof r.seq === 'number') seq = r.seq;
    (r.events || []).forEach(ev => { if (ev.ch === 'poe2:boss-alert') render(ev.data); });
  } catch {}
}
fetch('/api/poe2/state').then(x=>x.json()).then(d => { if (d && d.currentBossAlert) render(d.currentBossAlert); }).catch(()=>{});
setInterval(poll, 350);
</script>
</body>
</html>"""

const Poe2KitHtmlPage* = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Kit Tático do Exilado</title>
<style>
  @font-face { font-family: 'Cinzel'; src: url('/assets/cinzel-600.woff2') format('woff2'); font-weight: 600; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  :root {
    --bg: #141210; --card: #1d1916; --card2: #171411; --line: rgba(201,138,82,0.28);
    --line2: rgba(201,138,82,0.16); --gold: #d6aa78; --gold2: #f2cfa3;
    --txt: #efe8dc; --muted: #a99d8d; --copper: #c98a52;
    --brick: #e05a52; --high: #e8933a; --med: #e0c14f; --safe: #4eb883; --info: #6aa4e8;
  }
  html, body { height: 100%; background: var(--bg); color: var(--txt); font-family: 'Segoe UI', system-ui, sans-serif; font-size: 13px; overflow: hidden; }
  body.embedded { background: transparent; }
  .shell { display: flex; flex-direction: column; height: 100%; border: 1px solid #c98a52; border-radius: 8px; overflow: hidden; background: var(--bg); }
  body.embedded .shell { border: 0; border-radius: 0; background: transparent; }

  .top {
    display: flex; align-items: center; justify-content: space-between;
    padding: 8px 12px; background: linear-gradient(180deg, #241c15, #181512);
    border-bottom: 1px solid var(--line); cursor: grab; user-select: none;
  }
  body.embedded .top { display: none; }
  .top h1 { font-family: 'Cinzel', Georgia, serif; font-size: 14px; color: var(--gold2); letter-spacing: .5px; }
  .winbtn { background: transparent; border: 0; color: var(--gold); font-size: 14px; cursor: pointer; padding: 2px 7px; border-radius: 4px; }
  .winbtn:hover { background: rgba(255,255,255,0.08); color: #fff; }

  .hero { display: none; align-items: center; justify-content: space-between; gap: 16px; padding: 18px 24px 12px; }
  body.embedded .hero { display: flex; }
  .hero h1 { font-family: 'Cinzel', Georgia, serif; font-size: 22px; font-weight: 600; color: var(--gold2); letter-spacing: .04em; }
  .hero .sub { color: var(--muted); font-size: 12.5px; margin-top: 3px; }
  .toggle-pill {
    display: inline-flex; align-items: center; gap: 7px; cursor: pointer;
    background: var(--card); border: 1px solid var(--line); border-radius: 999px;
    padding: 6px 12px; color: var(--txt); font-size: 12px; font-weight: 600;
  }
  .toggle-pill input { accent-color: var(--copper); cursor: pointer; }

  .tabs { display: flex; gap: 5px; padding: 8px 12px; background: #181512; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
  body.embedded .tabs { background: transparent; padding: 0 24px 12px; border-bottom: 1px solid var(--line2); }
  .tab {
    background: #1f1b17; color: var(--muted); border: 1px solid var(--line2);
    padding: 6px 11px; border-radius: 7px; cursor: pointer; font-size: 12px; font-weight: 600;
    transition: background .14s, color .14s, border-color .14s;
  }
  .tab:hover { color: var(--gold2); border-color: var(--line); }
  .tab.active { background: linear-gradient(180deg, #382819, #291e14); color: var(--gold2); border-color: var(--copper); box-shadow: 0 0 12px rgba(201,138,82,0.18); }

  .body { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
  body.embedded .body { padding: 16px 24px 24px; gap: 12px; }
  .body::-webkit-scrollbar { width: 8px; }
  .body::-webkit-scrollbar-thumb { background: rgba(201,138,82,0.28); border-radius: 99px; }

  .panel { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; }
  .panel h2 { font-family: 'Cinzel', Georgia, serif; font-size: 13.5px; color: var(--gold); margin-bottom: 8px; letter-spacing: .03em; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  @media (max-width: 820px) { .grid2 { grid-template-columns: 1fr; } }
  textarea, input, select {
    background: #110f0d; color: var(--txt); border: 1px solid var(--line);
    border-radius: 6px; padding: 6px 8px; font-size: 12.5px;
  }
  textarea { width: 100%; height: 84px; resize: vertical; font-family: Consolas, monospace; font-size: 11.5px; }
  .btn {
    background: linear-gradient(180deg, #43301d, #312316); color: var(--gold2); border: 1px solid #c98a52;
    border-radius: 6px; padding: 6px 12px; cursor: pointer; font-size: 12px; font-weight: 600; text-decoration: none;
    display: inline-flex; align-items: center; gap: 5px;
  }
  .btn:hover { background: linear-gradient(180deg, #563e26, #3d2b1b); }
  .btn.sm { padding: 4px 9px; font-size: 11.5px; }
  .btn.ghost { background: #1a1613; border-color: var(--line); color: var(--txt); }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 10.5px; font-weight: 700; white-space: nowrap; }
  .pill.BRICK, .pill.brick, .pill.RUN-ENDER, .pill.LETHAL, .pill.PINNACLE { background: rgba(224,90,82,0.18); color: #ffaaa4; border: 1px solid var(--brick); }
  .pill.DANGER, .pill.high, .pill.HIGH, .pill.AVOID { background: rgba(232,147,58,0.18); color: #ffd09a; border: 1px solid var(--high); }
  .pill.CAUTION, .pill.medium, .pill.MEDIUM { background: rgba(224,193,79,0.18); color: #ffeb99; border: 1px solid var(--med); }
  .pill.SAFE, .pill.reward, .pill.FREE, .pill.S, .pill.LOW, .pill.PREMIUM, .pill.GOOD { background: rgba(78,184,131,0.18); color: #9ff0c6; border: 1px solid var(--safe); }
  .pill.A, .pill.B, .pill.NORMAL { background: rgba(106,164,232,0.18); color: #c4ddff; border: 1px solid var(--info); }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid rgba(255,255,255,0.06); }
  th { color: var(--gold); font-weight: 600; }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
  @media (max-width: 680px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .kpi { background: var(--card2); border: 1px solid var(--line2); border-radius: 7px; padding: 8px 10px; }
  .kpi .lbl { color: var(--muted); font-size: 11px; }
  .kpi .val { color: var(--gold2); font-size: 15.5px; font-weight: 700; margin-top: 2px; word-break: break-word; }
  .muted { color: var(--muted); font-size: 11.5px; }
  .hidden { display: none !important; }
  .moditem { display: flex; justify-content: space-between; gap: 10px; padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,0.06); align-items: flex-start; }
  .sp-grid { display: grid; grid-template-columns: 1fr 78px 66px; gap: 6px; align-items: center; padding: 4px 0; border-bottom: 1px solid rgba(255,255,255,0.05); }
  .tag-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .tag { background: #26201b; border: 1px solid var(--line); color: var(--gold2); padding: 2px 8px; border-radius: 99px; font-size: 11px; font-weight: 600; }
  .note { color: var(--txt); font-size: 12px; line-height: 1.45; padding: 3px 0; }
  .status-line { margin-top: 8px; padding: 7px 10px; border-radius: 6px; background: var(--card2); border: 1px solid var(--line2); color: #bfe8cf; font-size: 12px; }
  .status-line.err { color: #ffaaa4; border-color: rgba(224,90,82,0.45); }
  @media (max-width: 540px) {
    .tabs { padding: 6px; gap: 4px; max-height: 105px; overflow-y: auto; }
    .tab { font-size: 12px; padding: 5px 7px; }
    .top h1 { font-size: 12px; }
    .body { padding: 7px; }
    .panel { padding: 9px; }
    .kpis { grid-template-columns: repeat(2,minmax(0,1fr)); }
  }
</style>
</head>
<body>
<div class="shell">
  <div class="top" id="topBar">
    <h1>Kit Tático do Exilado</h1>
    <div class="row">
      <label class="muted" style="display:flex;align-items:center;gap:4px;cursor:pointer;">
        <input type="checkbox" id="chkBossAlertsTop" checked> Alertas de Chefe
      </label>
      <button class="winbtn" id="btnClose" title="Fechar">✕</button>
    </div>
  </div>
  <header class="hero">
    <div>
      <h1>Kit Tático do Exilado</h1>
      <div class="sub">Ferramentas exclusivas de Path of Exile 2 integradas em Português</div>
    </div>
    <label class="toggle-pill">
      <input type="checkbox" id="chkBossAlerts" checked>
      <span>Alertas de Chefe</span>
    </label>
  </header>
  <button id="sessionSummary" type="button" style="text-align:left;padding:7px 14px;color:#e5c28d;background:#201b16;border:0;cursor:pointer">Ver sessão e lucro →</button>
  <nav class="tabs" role="tablist">
    <button class="tab active" data-tab="ws">Pedras de Caminho</button>
    <button class="tab" data-tab="sell">Vender e Banco</button>
    <button class="tab" data-tab="compare">Comparar itens</button>
    <button class="tab" data-tab="bflt">Filtro da Build</button>
    <button class="tab" data-tab="trials">Provas</button>
    <button class="tab" data-tab="spirit">Espírito e Gemas</button>
    <button class="tab" data-tab="bosses">Chefes</button>
    <button class="tab" data-tab="craft2">Artesanato 2.0 e Alva</button>
    <button class="tab" data-tab="session">Sessão e Lucro</button>
  </nav>
  <div class="body">
    <section id="tab-compare" class="hidden">
      <div class="panel">
        <h2>Vale a troca?</h2>
        <p class="muted">Use Ctrl+C no jogo e cole dois equipamentos do mesmo tipo. A pontuação local estima a qualidade dos itens e não calcula o DPS da build.</p>
        <label for="itemA">A · Equipado</label>
        <textarea id="itemA" placeholder="Cole o equipamento atual"></textarea>
        <label for="itemB">B · Candidato</label>
        <textarea id="itemB" placeholder="Cole o possível substituto"></textarea>
        <div class="row">
          <button class="btn" id="compareNow">Comparar</button>
          <button class="btn sm ghost" id="priceCandidate">Avaliar venda de B</button>
        </div>
        <div id="comparison" role="status" class="status-line"></div>
      </div>
    </section>
    <!-- 1. Pedras de Caminho & Tabuletas -->
    <section id="tab-ws">
      <div class="panel">
        <h2>Analisador de Pedras de Caminho e Tabuletas (Alt+W no jogo)</h2>
        <div class="row" style="margin-bottom:8px;">
          <label class="muted">Perfil de Defesa:</label>
          <select id="wsProfile">
            <option value="all">Todos</option>
            <option value="life">Vida</option>
            <option value="es">Escudo de Energia</option>
            <option value="evasion">Evasão</option>
            <option value="armour">Armadura</option>
            <option value="minion">Lacaios</option>
          </select>
          <button class="btn" id="btnAnalyzeWs">Analisar Texto</button>
          <button class="btn sm ghost" id="btnAnalyzeClip">Ler Área de Transferência</button>
        </div>
        <textarea id="wsText" placeholder="Cole aqui o texto copiado (Ctrl+C) de uma Pedra de Caminho ou Tabuleta Precursora..."></textarea>
      </div>
      <div class="panel" id="wsResult" style="display:none;margin-top:10px;">
        <div class="row" style="justify-content:space-between;margin-bottom:8px;">
          <strong id="wsName" style="color:var(--gold2);"></strong>
          <span class="pill SAFE" id="wsVerdict">SEGURO</span>
        </div>
        <div class="kpis" id="wsKpis" style="margin-bottom:8px;"></div>
        <div id="wsTip" class="muted" style="margin-bottom:6px;"></div>
        <div id="wsMods"></div>
      </div>
    </section>

    <!-- 2. Vender e Banco PoE 2 -->
    <section id="tab-sell" class="hidden">
      <div class="panel" style="margin-bottom:10px;">
        <h2>Avaliador de Venda (PT-BR → EN + poe.ninja + poe2db)</h2>
        <div class="row" style="margin-bottom:8px;">
          <button class="btn" id="btnSellEval">Avaliar Venda</button>
          <button class="btn sm ghost" id="btnSellClip">Ler Área de Transferência</button>
          <button class="btn sm ghost" id="btnSellLive">Consultar Mercado Oficial</button>
        </div>
        <textarea id="sellText" placeholder="Cole aqui o texto copiado (Ctrl+C) de qualquer item em Português ou Inglês..."></textarea>
      </div>
      <div class="panel" id="sellResult" style="display:none;margin-bottom:10px;">
        <div class="row" style="justify-content:space-between;margin-bottom:8px;">
          <strong id="sellTitle" style="color:var(--gold2);"></strong>
          <span class="pill SAFE" id="sellVerdict">—</span>
        </div>
        <div class="kpis" id="sellKpis" style="margin-bottom:8px;"></div>
        <div id="sellReasons" class="muted" style="line-height:1.5;margin-bottom:8px;"></div>
        <div class="row" id="sellLinks"></div>
      </div>
      <div class="panel">
        <div class="row" style="justify-content:space-between;margin-bottom:8px;">
          <h2>Banco de Dados PoE 2</h2>
          <span class="muted" id="mbvmStats">carregando...</span>
        </div>
        <div class="row" style="margin-bottom:8px;">
          <input id="mbvmQuery" placeholder="Ex.: Coração de Ming, Ídolo de Raposa, Andarilho Espiritual..." style="flex:1;">
          <button class="btn sm" id="btnMbvmSearch">Buscar</button>
        </div>
        <div id="mbvmResults"></div>
      </div>
    </section>

    <!-- 3. Filtro Dinâmico da Build -->
    <section id="tab-bflt" class="hidden">
      <div class="panel">
        <h2>Filtro Dinâmico por Build (GuiaDoExilado_Build.filter)</h2>
        <div class="kpis" id="bfltKpis" style="margin-bottom:10px;"></div>
        <div class="row" style="margin-bottom:8px;">
          <label class="toggle-pill"><input type="checkbox" id="chkBfltEnabled" checked><span>Ativar atualização automática</span></label>
          <label class="toggle-pill"><input type="checkbox" id="chkBfltStrict" checked><span>Modo estrito (oculta armas fora da build)</span></label>
          <label class="muted">Piso mínimo (Ex): <input type="number" id="inpBfltMinEx" min="0" step="0.5" value="1" style="width:74px;"></label>
        </div>
        <div class="row" style="margin-bottom:6px;">
          <button class="btn" id="btnBfltSync">Gerar / Atualizar Filtro</button>
          <button class="btn sm ghost" id="btnBfltReload">Recarregar no Jogo (Alt+Shift+F · /itemfilter)</button>
        </div>
        <div class="muted" style="margin-top:6px;">Classes e defesa destacadas na build:</div>
        <div class="tag-list" id="bfltClasses"></div>
        <div class="muted" style="margin-top:8px;">Anéis e amuletos prioritários:</div>
        <div class="tag-list" id="bfltJewellery"></div>
        <div class="muted" style="margin-top:8px;">Bases únicas priorizadas (etapa atual + próximas):</div>
        <div class="tag-list" id="bfltUniques"></div>
        <div id="bfltStatus" class="status-line hidden"></div>
      </div>
    </section>

    <!-- 4. Provas (Sekhemas e Caos) -->
    <section id="tab-trials" class="hidden">
      <div class="panel" style="margin-bottom:10px;">
        <div class="row" style="justify-content:space-between;margin-bottom:8px;">
          <h2>Prova dos Sekhemas (Limite de Resistência à Honra: 75%)</h2>
          <input id="trialFilter" placeholder="Filtrar bênção, aflição ou mod..." style="width:240px;">
        </div>
        <div class="muted" style="margin-bottom:4px;">Prioridade de Relíquias:</div>
        <div id="relicList" style="margin-bottom:10px;"></div>
        <div id="sekhemasList"></div>
      </div>
      <div class="panel">
        <h2>Prova do Caos (Ultimato)</h2>
        <div id="chaosList"></div>
      </div>
    </section>

    <!-- 5. Espírito e Gemas -->
    <section id="tab-spirit" class="hidden">
      <div class="grid2">
        <div class="panel">
          <h2>Orçamento de Espírito</h2>
          <div class="row" style="margin-bottom:8px;">
            <label class="muted">Missões <input type="number" id="spQuest" value="100" style="width:66px;"></label>
            <label class="muted">Equipamentos <input type="number" id="spGear" value="0" style="width:66px;"></label>
            <label class="muted">Eficiência % <input type="number" id="spEff" value="0" style="width:62px;"></label>
            <button class="btn sm" id="btnSaveSpirit">Salvar</button>
          </div>
          <div class="kpis" id="spKpis" style="margin-bottom:8px;"></div>
          <div id="spSkills"></div>
        </div>
        <div class="panel">
          <h2>Marcos de Gemas Brutas</h2>
          <table><thead><tr><th>Gema</th><th>Nível</th><th>Onde Cai</th></tr></thead><tbody id="uncutTbl"></tbody></table>
          <h2 style="margin-top:12px;">Fontes Permanentes de Espírito</h2>
          <div id="spQuestSources"></div>
        </div>
      </div>
    </section>

    <!-- 6. Chefes -->
    <section id="tab-bosses" class="hidden">
      <div class="panel">
        <div class="row" style="justify-content:space-between;margin-bottom:8px;">
          <h2>Alertas Pré-Chefe (automáticos via Client.txt)</h2>
          <input id="bossFilter" placeholder="Filtrar chefe, ato ou mecânica..." style="width:240px;">
        </div>
        <div id="bossList"></div>
      </div>
    </section>

    <!-- 7. Artesanato 2.0 e Alva -->
    <section id="tab-craft2" class="hidden">
      <div class="grid2">
        <div class="panel">
          <h2>Câmbio da Alva (poe.ninja)</h2>
          <table><thead><tr><th>Moeda</th><th>Em Divine</th><th>Em Exalted</th><th>Por 1 Divine</th></tr></thead><tbody id="alvaTbl"></tbody></table>
        </div>
        <div class="panel">
          <h2>Corrupção com Orbe Vaal</h2>
          <div id="vaalList"></div>
        </div>
      </div>
      <div class="panel">
        <h2>Presságios (Artesanato PoE 2)</h2>
        <div id="omensList"></div>
      </div>
      <div class="panel">
        <h2>Runas e Núcleos de Alma</h2>
        <table><thead><tr><th>Item</th><th>Arma</th><th>Armadura / Escudo</th></tr></thead><tbody id="runesTbl"></tbody></table>
      </div>
      <div class="grid2">
        <div class="panel">
          <h2>Mods Profanados (Abismo)</h2>
          <div id="desecratedList"></div>
        </div>
        <div class="panel">
          <h2>Vendedores e Remanescentes da Expedição</h2>
          <div id="expVendorsList"></div>
          <div class="muted" style="margin:8px 0 4px;">Remanescentes para evitar:</div>
          <div id="expBrickList"></div>
        </div>
      </div>
    </section>

    <!-- 8. Sessão e Lucro -->
    <section id="tab-session" class="hidden">
      <div class="panel">
        <div class="row" style="justify-content:space-between;margin-bottom:10px;">
          <h2>Telemetria da Sessão e Lucro por Mapa</h2>
          <div class="row">
            <label class="toggle-pill"><input type="checkbox" id="chkAutoSnap" checked><span>Snapshot automático ao sair do mapa</span></label>
            <button class="btn sm ghost" id="btnExportCsv">Exportar CSV</button>
            <button class="btn sm ghost" id="btnResetTel">Zerar</button>
          </div>
        </div>
        <div class="kpis" id="telKpis" style="margin-bottom:10px;"></div>
        <div id="telStatus" class="status-line hidden" style="margin-bottom:8px;"></div>
        <table><thead><tr><th>Zona</th><th>Nível</th><th>Tempo</th><th>Lucro (Ex)</th><th>Mortes</th></tr></thead><tbody id="telZones"></tbody></table>
      </div>
    </section>
  </div>
</div>
<script>
let STATE = null;
let evSeq = 0;
let spiritCounts = {};

const isEmbedded = new URLSearchParams(location.search).get('embed') === '1';
if (isEmbedded) document.body.classList.add('embedded');

const LABEL_PT = {
  SAFE: 'SEGURO', CAUTION: 'ATENÇÃO', DANGER: 'PERIGO', BRICK: 'INVIÁVEL',
  PREMIUM: 'EXCELENTE', GOOD: 'BOM', NORMAL: 'NORMAL',
  brick: 'INVIÁVEL', high: 'ALTO', HIGH: 'ALTO', medium: 'MÉDIO', MEDIUM: 'MÉDIO',
  reward: 'BÔNUS', LOW: 'BAIXO', PINNACLE: 'ÁPICE',
  'RUN-ENDER': 'FIM DE PROVA', AVOID: 'EVITAR', FREE: 'TRANQUILO', LETHAL: 'LETAL',
  S: 'TIER S', A: 'TIER A', B: 'TIER B'
};
const lblPt = (code) => LABEL_PT[String(code ?? '')] || String(code ?? '—');

const post = (u, b) => fetch(u, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(b||{}) }).then(r=>r.json()).catch(()=>({}));
const fmtSec = (s) => {
  s = Math.max(0, Math.round(Number(s)||0));
  const m = Math.floor(s/60), r = s%60, h = Math.floor(m/60);
  return h > 0 ? (h + 'h ' + (m%60) + 'm') : (m + 'm ' + String(r).padStart(2,'0') + 's');
};

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}
function clear(node) { if (node) node.replaceChildren(); }
function makeKpi(lbl, val, color) {
  const box = el('div', 'kpi');
  box.appendChild(el('div', 'lbl', lbl));
  const v = el('div', 'val', val);
  if (color) v.style.color = color;
  box.appendChild(v);
  return box;
}
function makePill(code) {
  const c = String(code || 'NORMAL');
  return el('span', 'pill ' + c.replace(/[^A-Za-z0-9_-]/g, ''), lblPt(c));
}
function makeModItem(title, desc, pillCode) {
  const row = el('div', 'moditem');
  const left = el('div');
  left.appendChild(el('strong', '', title));
  if (desc) left.appendChild(el('div', 'muted', desc));
  row.appendChild(left);
  if (pillCode) row.appendChild(makePill(pillCode));
  return row;
}
function makeRow(cells) {
  const tr = document.createElement('tr');
  cells.forEach(c => {
    const td = document.createElement('td');
    td.textContent = String(c ?? '—');
    tr.appendChild(td);
  });
  return tr;
}
function safeHref(u) {
  const s = String(u || '').trim();
  return /^https:\/\/(pt\.)?(poe2db\.tw|pathofexile2\.com|www\.pathofexile\.com)\//i.test(s) ? s : '';
}
function setStatus(id, msg, isErr) {
  const box = document.getElementById(id);
  if (!box) return;
  box.textContent = String(msg || '');
  box.className = 'status-line' + (isErr ? ' err' : '');
}

function selectTab(t) {
  const btn = document.querySelector('.tab[data-tab="' + t + '"]');
  if (!btn) return;
  document.querySelectorAll('.tab').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  document.querySelectorAll('section[id^="tab-"]').forEach(s => s.classList.toggle('hidden', s.id !== 'tab-' + t));
  if (t === 'bflt') void loadBuildFilterStatus();
}

document.getElementById('btnClose').onclick = () => post('/api/overlay/close', { kind: 'poe2-kit' });
document.getElementById('topBar').addEventListener('mousedown', (e) => {
  if (e.target.closest('button,input,label')) return;
  post('/api/overlay/drag-start', { kind: 'poe2-kit' });
});
window.addEventListener('mouseup', () => post('/api/overlay/drag-end', {}));

const equipped = document.getElementById('itemA');
const candidate = document.getElementById('itemB');
let comparisonId = 0;
equipped.oninput = candidate.oninput = () => {
  comparisonId++;
  setStatus('comparison', '');
};
document.getElementById('compareNow').onclick = async () => {
  const id = ++comparisonId;
  const itemA = equipped.value.trim(), itemB = candidate.value.trim();
  const valid = text => /^(Rarity|Raridade):\s*\S/im.test(text) && text.includes('--------');
  if (!valid(itemA) || !valid(itemB))
    return setStatus('comparison', 'Cole os dois itens completos, incluindo a raridade.', true);
  const kind = text => text.match(/^(?:Item Class|Classe do Item):[ \t]*(.+)$/im)?.[1].trim().toLowerCase();
  if (kind(itemA) && kind(itemB) && kind(itemA) !== kind(itemB))
    return setStatus('comparison', 'Use a mesma classe de item e o mesmo idioma.', true);
  setStatus('comparison', 'Comparando…');
  const r = await post('/api/poe2/ai/compare', {itemA, itemB});
  if (id !== comparisonId) return;
  if (!r?.ok) return setStatus('comparison', r?.error || 'Não foi possível comparar os itens.', true);
  const verdict = {ITEM_A:'Manter A', ITEM_B:'B tem maior pontuação', EMPATE_TECNICO:'Empate técnico'};
  setStatus('comparison', verdict[r.vencedor] + ' · A ' + r.score_a + ' · B ' + r.score_b + ' · ' + r.resumo);
};
document.getElementById('priceCandidate').onclick = () => {
  if (!candidate.value.trim()) return setStatus('comparison', 'Cole o candidato B.', true);
  document.getElementById('sellText').value = candidate.value;
  document.getElementById('sellResult').style.display = 'none';
  selectTab('sell');
  document.getElementById('btnSellEval').click();
};
document.getElementById('sessionSummary').onclick = () => selectTab('session');
document.querySelectorAll('.tab').forEach(btn => { btn.onclick = () => selectTab(btn.dataset.tab); });

window.addEventListener('message', (ev) => {
  if (ev.origin !== location.origin || !ev.data || ev.data.type !== 'nim-kit-tab') return;
  if (ev.data.tab) selectTab(String(ev.data.tab));
});

function syncBossChecks(checked) {
  document.getElementById('chkBossAlerts').checked = checked;
  document.getElementById('chkBossAlertsTop').checked = checked;
}
function onBossCheckChange(e) {
  syncBossChecks(e.target.checked);
  post('/api/poe2/settings', { bossAlertsEnabled: e.target.checked, waystoneProfile: document.getElementById('wsProfile').value });
}
document.getElementById('chkBossAlerts').onchange = onBossCheckChange;
document.getElementById('chkBossAlertsTop').onchange = onBossCheckChange;

function renderWaystone(r) {
  if (!r || !r.ok) return;
  document.getElementById('wsResult').style.display = 'block';
  const prefix = r.isTablet ? ('Tabuleta · ' + (r.tabletType || 'Precursora') + ' · ') : (r.tier ? ('T' + r.tier + ' · ') : '');
  document.getElementById('wsName').textContent = prefix + (r.name || (r.isTablet ? 'Tabuleta Precursora' : 'Pedra de Caminho'));
  const v = document.getElementById('wsVerdict');
  const code = String(r.verdict || 'SAFE');
  v.textContent = lblPt(code);
  v.className = 'pill ' + code;
  const kpis = document.getElementById('wsKpis');
  clear(kpis);
  if (r.isTablet) {
    kpis.appendChild(makeKpi('Pontuação', r.tabletScore || r.rewardScore || 0));
    kpis.appendChild(makeKpi('Usos Restantes', r.usesRemaining || 0));
    kpis.appendChild(makeKpi('Quantidade', (r.quantity || 0) + '%'));
    kpis.appendChild(makeKpi('Grupos / Raridade', (r.packSize || 0) + '% / ' + (r.rarity || 0) + '%'));
  } else {
    kpis.appendChild(makeKpi('Perigo', r.dangerScore || 0));
    kpis.appendChild(makeKpi('Recompensa', r.rewardScore || 0));
    kpis.appendChild(makeKpi('Queda de Pedras', (r.waystoneDrop || 0) + '%'));
    kpis.appendChild(makeKpi('Grupos / Raridade', (r.packSize || 0) + '% / ' + (r.rarity || 0) + '%'));
  }
  const tipEl = document.getElementById('wsTip');
  tipEl.textContent = r.tip ? ('Dica: ' + r.tip) : (r.tabletSlotsUnlocked ? ('Espaços de Tabuleta liberados: ' + r.tabletSlotsUnlocked) : '');
  const modsBox = document.getElementById('wsMods');
  clear(modsBox);
  const list = r.mods || [];
  if (!list.length) {
    modsBox.appendChild(el('div', 'muted', 'Nenhum modificador conhecido detectado.'));
  } else {
    list.forEach(m => modsBox.appendChild(makeModItem(m.label || 'Modificador', (m.text || '') + (m.note ? ' — ' + m.note : ''), m.severity)));
  }
}

document.getElementById('btnAnalyzeWs').onclick = async () => {
  renderWaystone(await post('/api/poe2/waystone', { text: document.getElementById('wsText').value, profile: document.getElementById('wsProfile').value }));
};
document.getElementById('btnAnalyzeClip').onclick = async () => {
  renderWaystone(await post('/api/poe2/waystone', { text: '', profile: document.getElementById('wsProfile').value }));
};

function renderSell(sv) {
  document.getElementById('sellResult').style.display = 'block';
  const kpis = document.getElementById('sellKpis');
  const reasons = document.getElementById('sellReasons');
  const links = document.getElementById('sellLinks');
  clear(kpis); clear(reasons); clear(links);
  if (!sv || !sv.ok) {
    document.getElementById('sellTitle').textContent = (sv && sv.error) || 'Item inválido';
    const v = document.getElementById('sellVerdict');
    v.textContent = 'ERRO';
    v.className = 'pill BRICK';
    return;
  }
  const nm = (sv.name_pt && sv.name_en && sv.name_pt !== sv.name_en) ? (sv.name_pt + ' (' + sv.name_en + ')') : (sv.name_pt || sv.name_en || '');
  document.getElementById('sellTitle').textContent = nm;
  const v = document.getElementById('sellVerdict');
  v.textContent = sv.sell_verdict || '—';
  v.className = 'pill ' + (sv.est_exalted >= 25 ? 'SAFE' : (sv.est_exalted >= 2 ? 'A' : (sv.est_exalted >= 0.8 ? 'MEDIUM' : 'CAUTION')));
  kpis.appendChild(makeKpi('Exalted', (sv.est_exalted ?? 0) + ' Ex'));
  kpis.appendChild(makeKpi('Chaos', (sv.est_chaos ?? 0) + ' c'));
  kpis.appendChild(makeKpi('Divine', (sv.est_divine ?? 0) + ' Div'));
  kpis.appendChild(makeKpi('Fonte', sv.source || '—'));
  const rs = sv.reasons || [];
  if (!rs.length) reasons.appendChild(el('div', '', 'Sem observações extras.'));
  else rs.forEach(x => reasons.appendChild(el('div', '', '• ' + String(x))));
  const dbUrl = safeHref(sv.poe2db_url);
  if (dbUrl) {
    const a = el('a', 'btn sm ghost', 'Abrir no poe2db.tw/pt/');
    a.href = dbUrl; a.target = '_blank'; a.rel = 'noopener noreferrer';
    links.appendChild(a);
  }
  const trUrl = safeHref(sv.trade_search_url);
  if (trUrl) {
    const a = el('a', 'btn sm', 'Abrir no Mercado Oficial');
    a.href = trUrl; a.target = '_blank'; a.rel = 'noopener noreferrer';
    links.appendChild(a);
  }
}

document.getElementById('btnSellEval').onclick = async () => renderSell(await post('/api/price/sell-value', { itemText: document.getElementById('sellText').value, liveTrade: false }));
document.getElementById('btnSellClip').onclick = async () => renderSell(await post('/api/price/sell-value', { itemText: '', liveTrade: false }));
document.getElementById('btnSellLive').onclick = async () => renderSell(await post('/api/price/sell-value', { itemText: document.getElementById('sellText').value, liveTrade: true }));

async function loadMbvmStats() {
  try {
    const s = await fetch('/api/poe2/knowledge/stats').then(r=>r.json());
    if (s && s.ok) document.getElementById('mbvmStats').textContent = s.symbol_count + ' símbolos · ' + s.edge_count + ' relações';
  } catch {}
}
async function runMbvmSearch() {
  const q = (document.getElementById('mbvmQuery').value || '').trim();
  if (!q) return;
  const r = await fetch('/api/poe2/knowledge/slice?q=' + encodeURIComponent(q) + '&depth=1').then(x=>x.json()).catch(()=>({}));
  const box = document.getElementById('mbvmResults');
  clear(box);
  const items = r.items || [];
  if (!items.length) { box.appendChild(el('div', 'muted', 'Nenhum resultado encontrado no banco.')); return; }
  items.forEach(it => {
    const row = el('div', 'moditem');
    const left = el('div');
    left.appendChild(el('strong', '', (it.pt ? it.pt + ' (' + it.en + ')' : it.en) + ' [' + (it.category || '') + ']'));
    if (it.summary) left.appendChild(el('div', 'muted', it.summary));
    row.appendChild(left);
    const href = safeHref(it.poe2db_url);
    if (href) {
      const a = el('a', 'btn sm ghost', 'poe2db');
      a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
      row.appendChild(a);
    }
    box.appendChild(row);
  });
}
document.getElementById('btnMbvmSearch').onclick = runMbvmSearch;
document.getElementById('mbvmQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') runMbvmSearch(); });

function renderBuildFilter(d) {
  if (!d || !d.ok) return;
  document.getElementById('chkBfltEnabled').checked = d.enabled !== false;
  document.getElementById('chkBfltStrict').checked = d.strictMode !== false;
  document.getElementById('inpBfltMinEx').value = d.minExalted ?? 1;
  const p = d.profile || {};
  const kpis = document.getElementById('bfltKpis');
  clear(kpis);
  kpis.appendChild(makeKpi('Build Ativa', p.buildName || '—'));
  kpis.appendChild(makeKpi('Etapa / Nível', (p.stageName || '—') + ' (Nv. ' + (p.charLevel || 1) + ')'));
  kpis.appendChild(makeKpi('Defesa / Preços', (p.defenseLabel || 'Equilibrada') + ' · ' + (p.livePricesCount || 0) + ' itens'));
  kpis.appendChild(makeKpi('Arquivo', d.exists ? 'Pronto' : 'Ainda não gerado', d.exists ? '#9ff0c6' : '#ffd09a'));
  const clsBox = document.getElementById('bfltClasses');
  clear(clsBox);
  ((p.weaponClasses || []).concat(p.armourClasses || [])).forEach(c => clsBox.appendChild(el('span', 'tag', c)));
  const jwBox = document.getElementById('bfltJewellery');
  clear(jwBox);
  const jwList = p.jewelleryBases || [];
  if (!jwList.length) jwBox.appendChild(el('span', 'muted', 'Todos os anéis e amuletos do nível da etapa.'));
  else jwList.forEach(j => jwBox.appendChild(el('span', 'tag', j)));
  const uBox = document.getElementById('bfltUniques');
  clear(uBox);
  const uList = p.uniqueBases || [];
  if (!uList.length) uBox.appendChild(el('span', 'muted', 'Nenhum único específico listado nesta etapa (todos os únicos seguem protegidos).'));
  else uList.forEach(u => uBox.appendChild(el('span', 'tag', u)));
}
async function loadBuildFilterStatus() {
  try { renderBuildFilter(await fetch('/api/lootfilter/build-status').then(r=>r.json())); } catch {}
}
document.getElementById('btnBfltSync').onclick = async () => {
  const r = await post('/api/lootfilter/build-sync', {
    enabled: document.getElementById('chkBfltEnabled').checked,
    strictMode: document.getElementById('chkBfltStrict').checked,
    minExalted: Number(document.getElementById('inpBfltMinEx').value || 0),
    applyChat: false
  });
  if (r && r.ok) {
    setStatus('bfltStatus', (r.changed ? 'Filtro atualizado: ' : 'Filtro já está em dia: ') + (r.file || 'GuiaDoExilado_Build.filter') + ' (' + (r.bytes || 0) + ' bytes). Use o botão Recarregar para aplicar no jogo.', false);
    void loadBuildFilterStatus();
  } else {
    setStatus('bfltStatus', (r && r.error) || 'Falha ao gerar o filtro da build.', true);
  }
};
document.getElementById('btnBfltReload').onclick = async () => {
  const r = await post('/api/lootfilter/build-reload', {});
  if (r && r.ok) {
    setStatus('bfltStatus', r.sent ? 'Comando /itemfilter GuiaDoExilado_Build enviado ao jogo.' : 'Jogo fora de foco — comando copiado para a área de transferência: /itemfilter GuiaDoExilado_Build', false);
  } else {
    setStatus('bfltStatus', 'Não foi possível enviar o comando de recarga.', true);
  }
};

function renderTrials() {
  if (!STATE || !STATE.trials) return;
  const q = (document.getElementById('trialFilter').value || '').toLowerCase();
  const s = STATE.trials.sekhemas || {};
  const match = (x) => !q || ((x.name || '') + ' ' + (x.effect || '') + ' ' + (x.tier || '') + ' ' + lblPt(x.tier)).toLowerCase().includes(q);
  const relBox = document.getElementById('relicList');
  clear(relBox);
  (s.relicPriority || []).forEach(line => relBox.appendChild(el('div', 'note', '• ' + line)));
  const sBox = document.getElementById('sekhemasList');
  clear(sBox);
  sBox.appendChild(el('div', 'muted', 'Bênçãos recomendadas'));
  (s.boons || []).filter(match).forEach(x => sBox.appendChild(makeModItem(x.name, x.effect, x.tier)));
  const affHdr = el('div', 'muted', 'Aflições');
  affHdr.style.margin = '10px 0 4px';
  sBox.appendChild(affHdr);
  (s.afflictions || []).filter(match).forEach(x => sBox.appendChild(makeModItem(x.name, x.effect, x.tier)));
  const cBox = document.getElementById('chaosList');
  clear(cBox);
  ((STATE.trials.chaos || {}).mods || []).filter(match).forEach(x => cBox.appendChild(makeModItem(x.name, x.effect, x.tier)));
}
document.getElementById('trialFilter').oninput = renderTrials;

function renderSpiritCalc(calc) {
  const kpis = document.getElementById('spKpis');
  clear(kpis);
  kpis.appendChild(makeKpi('Total', calc.totalSpirit ?? 0));
  kpis.appendChild(makeKpi('Reservado', calc.usedSpirit ?? 0));
  kpis.appendChild(makeKpi('Livre', calc.freeSpirit ?? 0));
  kpis.appendChild(makeKpi('Status', calc.overBudget ? 'EXCESSO' : 'OK', calc.overBudget ? '#ffaaa4' : '#9ff0c6'));
}
function collectSpiritPayload() {
  const skills = ((STATE && STATE.spiritCatalog) || {}).skills || [];
  const items = [];
  skills.forEach(sk => { const c = Number(spiritCounts[sk.id] || 0); if (c > 0) items.push({ id: sk.id, cost: sk.cost, count: c }); });
  return {
    questSpirit: Number(document.getElementById('spQuest').value || 0),
    gearSpirit: Number(document.getElementById('spGear').value || 0),
    efficiencyPct: Number(document.getElementById('spEff').value || 0),
    items
  };
}
function renderSpirit() {
  const cat = (STATE && STATE.spiritCatalog) || {};
  const b = (STATE && STATE.spiritBudget) || {};
  document.getElementById('spQuest').value = b.questSpirit ?? 100;
  document.getElementById('spGear').value = b.gearSpirit ?? 0;
  document.getElementById('spEff').value = b.efficiencyPct ?? 0;
  spiritCounts = {};
  (b.items || []).forEach(it => spiritCounts[it.id] = it.count);
  const skBox = document.getElementById('spSkills');
  clear(skBox);
  (cat.skills || []).forEach(sk => {
    const row = el('div', 'sp-grid');
    row.appendChild(el('span', '', sk.name));
    row.appendChild(el('span', 'muted', sk.cost + ' Esp.'));
    const inp = document.createElement('input');
    inp.type = 'number'; inp.min = '0'; inp.max = '30'; inp.style.width = '58px';
    inp.value = String(spiritCounts[sk.id] || 0);
    inp.oninput = () => { spiritCounts[sk.id] = Number(inp.value || 0); void updateSpiritLive(); };
    row.appendChild(inp);
    skBox.appendChild(row);
  });
  const uncutTbl = document.getElementById('uncutTbl');
  clear(uncutTbl);
  (cat.uncutBreakpoints || []).forEach(u => uncutTbl.appendChild(makeRow(['Nv. ' + u.gemLv, u.charLv, u.where])));
  const qsBox = document.getElementById('spQuestSources');
  clear(qsBox);
  (cat.questSources || []).forEach(q => qsBox.appendChild(makeModItem(q.label, '', 'reward')));
  if (STATE && STATE.spiritCalc) renderSpiritCalc(STATE.spiritCalc);
}
async function updateSpiritLive() {
  const r = await post('/api/poe2/spirit', collectSpiritPayload());
  if (r && r.ok) renderSpiritCalc(r);
}
document.getElementById('btnSaveSpirit').onclick = updateSpiritLive;
['spQuest','spGear','spEff'].forEach(id => document.getElementById(id).oninput = updateSpiritLive);

function renderBosses() {
  const q = (document.getElementById('bossFilter').value || '').toLowerCase();
  const list = ((STATE && STATE.bossCatalog) || []).filter(b =>
    !q || ((b.bossName || '') + ' ' + (b.areaId || '') + ' ' + (b.recommendedRes || '') + ' ' + (b.mechanics || []).join(' ')).toLowerCase().includes(q)
  );
  const box = document.getElementById('bossList');
  clear(box);
  list.forEach(b => {
    box.appendChild(makeModItem(b.bossName + ' (' + b.areaId + ')', 'Res: ' + b.recommendedRes + ' · ' + (b.mechanics || []).join(' | '), b.threatLevel));
  });
}
document.getElementById('bossFilter').oninput = renderBosses;

function renderCraft2() {
  const c2 = (STATE && STATE.craft2) || {};
  const oBox = document.getElementById('omensList');
  clear(oBox);
  (c2.omens || []).forEach(o => oBox.appendChild(makeModItem(o.name, o.use, null)));
  const rTbl = document.getElementById('runesTbl');
  clear(rTbl);
  (c2.runes || []).forEach(r => rTbl.appendChild(makeRow([r.name, r.weapon, r.armour])));
  const vBox = document.getElementById('vaalList');
  clear(vBox);
  (c2.vaalOutcomes || []).forEach(v => {
    const row = el('div', 'moditem');
    const left = el('div');
    left.appendChild(el('strong', '', v.outcome));
    left.appendChild(el('div', 'muted', v.note));
    row.appendChild(left);
    row.appendChild(el('span', 'pill MEDIUM', v.chance));
    vBox.appendChild(row);
  });
  const aTbl = document.getElementById('alvaTbl');
  clear(aTbl);
  const alva = (STATE && STATE.alvaSpread) || [];
  if (!alva.length) {
    const tr = document.createElement('tr');
    const td = el('td', 'muted', 'Sem cotações carregadas no momento.');
    td.colSpan = 4; tr.appendChild(td); aTbl.appendChild(tr);
  } else {
    alva.forEach(a => aTbl.appendChild(makeRow([a.name, a.inDivine, a.inExalted, a.perDivine])));
  }
  const dBox = document.getElementById('desecratedList');
  clear(dBox);
  (c2.desecrated || []).forEach(d => dBox.appendChild(makeModItem(d.name, d.use, null)));
  const evBox = document.getElementById('expVendorsList');
  clear(evBox);
  (c2.expeditionVendors || []).forEach(v => evBox.appendChild(makeModItem(v.name + ' — ' + v.focus, v.tip, null)));
  const ebBox = document.getElementById('expBrickList');
  clear(ebBox);
  (c2.expeditionBrickRemnants || []).forEach(r => ebBox.appendChild(el('div', 'note', '• ' + r)));
}

function renderTelemetry(t) {
  if (!t) return;
  document.getElementById('sessionSummary').textContent =
    [t.currentZone || 'Aguardando área', fmtSec(t.sessionSec), 'Mortes ' + (t.deaths || 0),
     (t.totalLootEx || 0) + ' Ex', 'Ver sessão →'].join('  ·  ');
  document.getElementById('chkAutoSnap').checked = t.autoSnapshotEnabled !== false;
  const kpis = document.getElementById('telKpis');
  clear(kpis);
  kpis.appendChild(makeKpi('Tempo de Sessão', fmtSec(t.sessionSec)));
  kpis.appendChild(makeKpi('Combate / Cidade', fmtSec(t.combatSec) + ' / ' + fmtSec(t.townSec)));
  kpis.appendChild(makeKpi('Mapas / Hora', t.mapsPerHour || 0));
  kpis.appendChild(makeKpi('Mortes', t.deaths || 0));
  kpis.appendChild(makeKpi('Lucro Total', (t.totalLootEx || 0) + ' Ex'));
  kpis.appendChild(makeKpi('Ex / Mapa', t.exPerMap || 0));
  kpis.appendChild(makeKpi('Div / Hora', t.divPerHour || 0));
  kpis.appendChild(makeKpi('Último Mapa', (t.lastMapLootEx || 0) + ' Ex'));
  const zTbl = document.getElementById('telZones');
  clear(zTbl);
  const zones = t.recentZones || [];
  if (!zones.length) {
    const tr = document.createElement('tr');
    const td = el('td', 'muted', 'Aguardando trocas de zona no Client.txt...');
    td.colSpan = 5; tr.appendChild(td); zTbl.appendChild(tr);
  } else {
    zones.forEach(z => zTbl.appendChild(makeRow([z.name, z.level || '—', fmtSec(z.durationSec), (z.lootEx || 0) + ' Ex', z.deaths || 0])));
  }
}
document.getElementById('chkAutoSnap').onchange = async (e) => {
  const r = await post('/api/poe2/telemetry/auto-snapshot', { enabled: e.target.checked });
  if (r && r.telemetry) renderTelemetry(r.telemetry);
};
document.getElementById('btnExportCsv').onclick = async () => {
  const r = await post('/api/poe2/telemetry/export', {});
  if (r && r.ok) setStatus('telStatus', 'CSV exportado com sucesso (' + (r.rows || 0) + ' linhas): ' + (r.path || ''), false);
  else setStatus('telStatus', (r && r.error) || 'Falha ao exportar CSV.', true);
};
document.getElementById('btnResetTel').onclick = async () => {
  const r = await post('/api/poe2/telemetry/reset', {});
  if (r && r.telemetry) renderTelemetry(r.telemetry);
};

async function loadState() {
  try {
    STATE = await fetch('/api/poe2/state').then(r=>r.json());
    syncBossChecks(STATE.bossAlertsEnabled !== false);
    if (STATE.waystoneProfile) document.getElementById('wsProfile').value = STATE.waystoneProfile;
    if (STATE.lastWaystone && STATE.lastWaystone.ok) renderWaystone(STATE.lastWaystone);
    renderTrials(); renderSpirit(); renderBosses(); renderCraft2(); renderTelemetry(STATE.telemetry);
    void loadMbvmStats();
    void loadBuildFilterStatus();
  } catch {}
}

function kitVisible() {
  return !document.hidden && (!isEmbedded || !window.frameElement ||
    window.frameElement.getClientRects().length > 0);
}
let polling = false, refreshingTelemetry = false;
async function pollEvents() {
  if (polling || !kitVisible()) return;
  polling = true;
  try {
    const r = await fetch('/api/events?since=' + evSeq).then(x=>x.json());
    if (typeof r.seq === 'number') evSeq = r.seq;
    (r.events || []).forEach(ev => {
      if (ev.ch === 'poe2:waystone') {
        renderWaystone(ev.data);
        selectTab('ws');
      } else if (ev.ch === 'lootfilter:build-updated') {
        void loadBuildFilterStatus();
      } else if (ev.ch === 'poe2:map-profit') {
        setStatus('telStatus', 'Mapa concluído: +' + (ev.data.deltaEx || 0) + ' Ex (total: ' + (ev.data.totalLootEx || 0) + ' Ex)', false);
      }
    });
  } catch {} finally { polling = false; }
}

loadState();
setInterval(pollEvents, 400);
setInterval(async () => {
  if (refreshingTelemetry || !kitVisible()) return;
  refreshingTelemetry = true;
  try { const d = await fetch('/api/poe2/state').then(x=>x.json()); if (d && d.telemetry) renderTelemetry(d.telemetry); } catch {}
  finally { refreshingTelemetry = false; }
}, 4000);
</script>
</body>
</html>"""
