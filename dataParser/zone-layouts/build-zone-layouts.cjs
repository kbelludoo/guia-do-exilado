// Usage: npx electron dataParser/zone-layouts/build-zone-layouts.cjs "<folder with the 'zones 2' images>"
'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow } = require('electron');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT_DIR = path.join(ROOT, 'renderer', 'public', 'layouts');
// Same drive as OUT_DIR (the swap is a rename) but outside the app files; a run that throws leaves the old layouts in place.
const NEW_DIR = path.join(__dirname, '.layouts-new');
const OLD_DIR = path.join(__dirname, '.layouts-old');
const INDEX_FILE = path.join(ROOT, 'renderer', 'public', 'data', 'zone-layouts.json');
const REPORT_DIR = path.join(ROOT, 'docs', 'wireframes', 'layouts', 'relatorio');
// Interludes (p1_*, p2_*, p3_*) left the game.
const SKIP_AREA = /^p\d+_/;
const FILE_RE = /^([a-z0-9_]+) ([0-9xy_]+)\.jpg$/i;
const MIN_RECALL = 0.95;
const MAX_UNKNOWN_PX = 150;
const LABELS_FILE = path.join(__dirname, 'labels.json');
const SCRIPTS = [['trace-core.js'], ['trace-elements.js'], ['trace-draw.js'], ['layout-trace.js', 'LayoutTrace'], ['trace-runner.js', 'TraceRunner']];

// { "<area> <variant>": [{ "box": [x0, y0, x1, y1], "en", "pt", "tone" }] }, transcribed by hand from the reference images.
function readLabels() {
  if (!fs.existsSync(LABELS_FILE)) return {};
  const raw = JSON.parse(fs.readFileSync(LABELS_FILE, 'utf8'));
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith('_')) continue;
    const entry = Array.isArray(value) ? { labels: value } : value;
    const norm = { labels: entry.labels || [], hide: entry.hide || [], icons: entry.icons || [] };
    for (const l of norm.labels) {
      if (!Array.isArray(l.box) || l.box.length !== 4 || !l.en || !l.pt) throw new Error(`bad label in ${key}: ${JSON.stringify(l)}`);
    }
    out[key] = norm;
  }
  return out;
}

function listSources(srcDir) {
  return fs.readdirSync(srcDir)
    .map(f => ({ file: f, m: FILE_RE.exec(f) }))
    .filter(x => x.m && !SKIP_AREA.test(x.m[1]))
    .map(x => ({ file: path.join(srcDir, x.file), area: x.m[1].toLowerCase(), variant: x.m[2] }))
    .sort((a, b) => a.area.localeCompare(b.area, 'en', { numeric: true }) || a.variant.localeCompare(b.variant, 'en', { numeric: true }));
}

function areaNames() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'renderer', 'public', 'data', 'areas.json'), 'utf8'));
    const list = Array.isArray(raw) ? raw : (raw.areas || Object.values(raw));
    return Object.fromEntries(list.filter(a => a && a.id).map(a => [String(a.id).toLowerCase(), a.name]));
  } catch (err) {
    console.warn(`area names not loaded: ${err.message}`);
    return {};
  }
}

let namesPt = null;
function ptName(name) {
  if (!namesPt) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'renderer', 'public', 'data', 'names-pt.json'), 'utf8'));
      namesPt = new Map();
      for (const section of Object.values(raw)) if (section && typeof section === 'object') for (const [en, pt] of Object.entries(section)) namesPt.set(en, pt);
    } catch (err) {
      console.warn(`names-pt.json not read: ${err.message}`);
      namesPt = new Map();
    }
  }
  return namesPt.get(name) || name;
}

const needsReview = r => r.recall < MIN_RECALL || r.unknownPx >= MAX_UNKNOWN_PX;

function writeReport(rows) {
  const names = areaNames();
  const cards = rows.map(r => {
    const key = `${r.area} ${r.variant}`;
    const pct = v => `${(v / 6).toFixed(2)}%`;
    const unknownBoxes = r.unknown.map(([x0, y0, x1, y1]) => `<i class="unk" style="left:${pct(x0)};top:${pct(y0)};width:${pct(x1 - x0)};height:${pct(y1 - y0)}"></i>`).join('');
    const labelDivs = r.labels.map(l => {
      const text = l.pt.replace(/\[\[(.+?)\]\]/g, (m, name) => ptName(name));
      const h = l.box[3] - l.box[1], cx = (l.box[0] + l.box[2]) / 2, len = text.replace(/[{}]/g, '').length;
      const legendColumn = l.box[0] >= 115 && l.box[0] <= 140;
      const centred = l.align ? l.align === 'center' : !legendColumn && Math.abs(cx - 300) < 40;
      const room = centred ? 2 * Math.min(cx, 600 - cx) - 16 : 592 - l.box[0];
      const size = Math.min(h * 0.95, room / (0.56 * Math.max(len, 1)));
      const html = text.replace(/\{(.+?)\}/g, `<em class="t-${l.hl || 'cyan'}">$1</em>`);
      const pos = centred ? `left:${pct(cx)};transform:translate(-50%,-50%)` : `left:${pct(l.box[0])}`;
      return `<span class="lbl t-${l.tone || 'white'}" style="${pos};top:${pct((l.box[1] + l.box[3]) / 2)};font-size:${(size / 6).toFixed(2)}cqw">${html}</span>`;
    }).join('');
    return `<section class="card${needsReview(r) ? ' warn' : ''}"><h2>${names[r.area] || r.area} · <small>${r.area} / ${r.variant}</small></h2>
      <div class="row"><div class="tile"><img src="ref/${encodeURIComponent(key)}.jpg" loading="lazy">${unknownBoxes}</div>
      <div class="tile ours"><img src="/renderer/public/layouts/${r.area}/${r.variant}.svg" loading="lazy">${labelDivs}</div>
      <div class="tile"><img src="ov/${encodeURIComponent(key)}.webp" loading="lazy"></div></div>
      <p>Linhas <b>${(r.recall * 100).toFixed(1)}%</b> · quadros <b>${r.markers.join(', ') || '-'}</b> · ícones <b>${r.icons.join(', ') || '-'}</b> ·
      pontos <b>${r.dots}</b> · traços <b>${r.strokes}</b> · áreas <b>${r.areas}</b> · não reconhecido <b>${r.unknownPx} px</b></p></section>`;
  }).join('\n');
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Layouts: conferência</title><style>
  body{margin:0;padding:24px 32px;background:#181613;color:#e4ded3;font-family:'Source Sans 3','Segoe UI',sans-serif;font-size:14px}
  h1{font-family:Cinzel,Georgia,serif;color:#f1ebe0;font-size:24px;margin:0 0 6px}h2{font-family:Cinzel,Georgia,serif;color:#d0a36c;font-size:16px;margin:0 0 8px}
  small{color:#a89f90;font-family:'Source Sans 3',sans-serif}.card{background:#24201c;border:1px solid #36302a;border-radius:12px;padding:14px;margin:0 0 14px}
  .card.warn{border-color:#ec6a5a}.row{display:flex;gap:12px}.tile{position:relative;width:300px;height:300px;border-radius:8px;border:1px solid #36302a;background:#000;overflow:hidden;container-type:inline-size}
  .tile img{width:100%;height:100%;display:block}.tile.ours{background:radial-gradient(circle at 50% 40%,#1f1b17 0%,#120f0d 100%);border-color:#86603a}
  .unk{position:absolute;outline:2px dashed #ec6a5a}.lbl{position:absolute;transform:translateY(-50%);white-space:pre;font-weight:600;line-height:1}
  .lbl em{font-style:normal}.t-white{color:#e4ded3}.t-cyan{color:#9cc0f0}.t-grey{color:#a89f90}.t-green{color:#7fd18b}.t-yellow{color:#e8d36a}
  p{margin:8px 0 0;color:#cdc4b5}b{color:#f1ebe0}
  </style></head><body><h1>Layouts das áreas: conferência (${rows.length} imagens)</h1>
  <p>Ordem: as que menos batem primeiro. Borda vermelha = abaixo de ${MIN_RECALL * 100}% das linhas ou com ícone não reconhecido
  (${rows.filter(needsReview).length}). Imagens: Exile-UI · nossa · sobreposição (vermelho = só no Exile-UI, cobre = só na nossa, branco = nas duas).</p>
  ${cards}</body></html>`;
  fs.writeFileSync(path.join(REPORT_DIR, 'index.html'), html);
  fs.writeFileSync(path.join(REPORT_DIR, 'report.json'), JSON.stringify(rows, null, 1));
}

function swapInto(from, to, old) {
  fs.rmSync(old, { recursive: true, force: true });
  if (fs.existsSync(to)) fs.renameSync(to, old);
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (fs.existsSync(old)) fs.renameSync(old, to);
    throw err;
  }
  fs.rmSync(old, { recursive: true, force: true });
}

async function main() {
  const srcDir = process.argv.slice(2).find(a => !a.startsWith('-') && fs.existsSync(a));
  if (!srcDir) throw new Error('pass the folder with the Exile-UI "zones 2" images');
  const sources = listSources(srcDir);
  if (!sources.length) throw new Error(`no layout images found in ${srcDir}`);

  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false } });
  await win.loadURL('data:text/html;charset=utf-8,<!doctype html><html><body></body></html>');
  for (const [file, name] of SCRIPTS) {
    const expose = name ? `;window.${name} = ${name};` : '';
    await win.webContents.executeJavaScript(`${fs.readFileSync(path.join(__dirname, file), 'utf8')}\n${expose} true;`);
  }
  const labels = readLabels();

  fs.rmSync(NEW_DIR, { recursive: true, force: true });
  // Empties the subfolders only: a shell or the preview server may be using the folder.
  for (const sub of ['ov', 'ref']) fs.rmSync(path.join(REPORT_DIR, sub), { recursive: true, force: true });
  fs.mkdirSync(path.join(REPORT_DIR, 'ov'), { recursive: true });
  fs.mkdirSync(path.join(REPORT_DIR, 'ref'), { recursive: true });
  const index = {}, rows = [];
  for (const [n, s] of sources.entries()) {
    const dataUrl = `data:image/jpeg;base64,${fs.readFileSync(s.file).toString('base64')}`;
    const key = `${s.area} ${s.variant}`;
    const extra = labels[key] || { labels: [], hide: [], icons: [] };
    const r = await win.webContents.executeJavaScript(`TraceRunner.run(${JSON.stringify(dataUrl)}, { overlay: 'webp', ...${JSON.stringify(extra)} })`);
    const own = r.labels;
    fs.mkdirSync(path.join(NEW_DIR, s.area), { recursive: true });
    fs.writeFileSync(path.join(NEW_DIR, s.area, `${s.variant}.svg`), r.svg);
    fs.copyFileSync(s.file, path.join(REPORT_DIR, 'ref', `${key}.jpg`));
    fs.writeFileSync(path.join(REPORT_DIR, 'ov', `${key}.webp`), Buffer.from(r.overlay.split(',')[1], 'base64'));
    const area = index[s.area] = index[s.area] || { variants: [] };
    area.variants.push(s.variant);
    if (own.length) (area.labels = area.labels || {})[s.variant] = own;
    const { svg, overlay, ...stats } = r;
    rows.push({ area: s.area, variant: s.variant, ...stats });
    if ((n + 1) % 25 === 0) console.log(`  ${n + 1}/${sources.length}`);
  }
  swapInto(NEW_DIR, OUT_DIR, OLD_DIR);
  fs.writeFileSync(INDEX_FILE, JSON.stringify({ _source: 'drawn by dataParser/zone-layouts from the Exile-UI layouts (MIT)', areas: index }) + '\n');
  rows.sort((a, b) => (a.recall - b.recall) || (b.unknownPx - a.unknownPx));
  writeReport(rows);
  const avg = rows.reduce((s, r) => s + r.recall, 0) / rows.length;
  console.log(`done: ${rows.length} layouts, ${Object.keys(index).length} areas, average match ${(avg * 100).toFixed(1)}%, to review: ${rows.filter(needsReview).length}`);
}

app.disableHardwareAcceleration();
app.whenReady()
  .then(main)
  .catch(err => { console.error(err && err.stack ? err.stack : err); process.exitCode = 1; })
  .finally(() => app.quit());
