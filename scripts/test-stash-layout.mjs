// Usage: npm run test:stash (with the reference clone next to the project, every slot of every tab is compared too)
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';

// The app imports TypeScript files without extension.
registerHooks({
  resolve: (spec, ctx, next) => (spec.startsWith('./') && !path.extname(spec) && ctx.parentURL?.endsWith('.ts') ? next(spec + '.ts', ctx) : next(spec, ctx)),
});
const sl = await import('../renderer/src/web/stash-prices/stash-layout.ts');

const root = path.resolve(import.meta.dirname, '..');
let errors = 0;
let checked = 0;
const ok = (cond, msg) => {
  checked++;
  if (!cond && ++errors <= 30) console.log('ERRO: ' + msg);
};
const same = (a, b, msg) => ok(JSON.stringify(a) === JSON.stringify(b), `${msg}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);

const data = JSON.parse(fs.readFileSync(path.join(root, 'renderer/public/data/stash-tabs.json'), 'utf8'));
const slot = (tab, h, name, opts) => {
  const s = sl.layoutTab(data.tabs[tab], h, opts).slots.find((x) => x.name === name);
  return s ? [s.x, s.y, s.size] : null;
};

// currency1: box h//20, gap Round(h/160). 1440p: box 72, gap 9.
same(slot('currency1', 1440, 'orb of transmutation'), [49, 204, 72], '1440p transmutação');
same(slot('currency1', 1440, 'greater orb of transmutation'), [130, 204, 72], '1440p segue a linha (49 + 72 + 9)');
same(slot('currency1', 1440, 'perfect orb of transmutation'), [211, 204, 72], '1440p terceiro da linha');
same(slot('currency1', 1440, 'orb of alchemy'), [319, 204, 72], '1440p x novo, y da linha');
// 1080p: box 54, gap Round(6.75) = 7; x = Floor(49/1440 * 1080) = 36, y = Floor(153).
same(slot('currency1', 1080, 'orb of transmutation'), [36, 153, 54], '1080p transmutação');
same(slot('currency1', 1080, 'greater orb of transmutation'), [97, 153, 54], '1080p segue a linha (36 + 54 + 7)');
same(slot('currency1', 1080, 'orb of alchemy'), [239, 153, 54], '1080p alquimia (Floor 239,25)');
same(slot('currency1', 1080, 'orb of augmentation'), [36, 220, 54], '1080p segunda linha (Floor 220,5)');
// 2160p: box 108, gap Round(13.5) = 14.
same(slot('currency1', 2160, 'orb of transmutation'), [73, 306, 108], '2160p transmutação (Floor 73,5)');
same(slot('currency1', 2160, 'greater orb of transmutation'), [195, 306, 108], '2160p segue a linha (73 + 108 + 14)');
// Folder: +47 reference pixels on y, x unchanged.
same(slot('currency1', 1080, 'orb of transmutation', { inFolder: true }), [36, 188, 54], '1080p aba em pasta (Floor 188,25)');
same(slot('currency1', 1440, 'orb of alchemy', { inFolder: true }), [319, 251, 72], '1440p pasta também no y que continua');
// x: 64/1440 formatted to 10 decimals times 1080 = 47.9999... → 47.
same(slot('essences', 1080, 'lesser essence of the body'), [47, 147, 45], '1080p essência menor (Floor 47,99 e 147,75)');
same(slot('essences', 1080, 'essence of the body'), [101, 147, 45], '1080p essência segue a linha (47 + 45 + 9)');
same(slot('currency1', 1080, 'greater orb of transmutation', { offsetX: 3, offsetY: -2 }), [100, 151, 54], 'ajuste fino');
const btn = sl.layoutTab(data.tabs.runes1, 1080).buttons;
same(btn.map((b) => [b.tab, b.x, b.y, b.size]), [['runes1', 182, 132, 54], ['runes2', 244, 132, 54], ['soulcores', 306, 132, 54], ['idols', 368, 132, 54]], '1080p botões das sub-abas de runas');

const tabs = sl.tabIds(data);
same(tabs.length, 12, 'abas do Exile-UI');
for (const id of tabs) {
  const t = data.tabs[id];
  ok(t.slots.length > 0, `${id}: sem slots`);
  ok(t.slots[0].x && t.slots[0].y, `${id}: primeiro slot sem x/y`);
  ok(t.slots.every((s) => /^[a-z0-9-]+$/.test(s.ninjaId)), `${id}: id do poe.ninja estranho`);
  ok(t.types.length > 0, `${id}: sem tipo do poe.ninja`);
  for (const h of [1080, 1440, 2160]) {
    const placed = sl.layoutTab(t, h).slots;
    ok(placed.every((s) => s.x >= 0 && s.y >= 0 && s.x + s.size <= Math.floor((h * 37) / 60) + s.size && s.y + s.size <= h), `${id} ${h}p: slot fora do baú`);
  }
}
same(sl.validTab(data, 'nada'), 'currency1', 'aba que sumiu volta para a primeira');
same(sl.validTab(data, 'essences'), 'essences', 'aba que existe');

// EXILE_UI=<folder>, or the reference folder next to the project.
const findExileUi = () => {
  if (process.env.EXILE_UI) return process.env.EXILE_UI;
  for (let dir = root; ; dir = path.dirname(dir)) {
    const p = path.join(dir, '_referencia', 'Exile-UI');
    if (fs.existsSync(p)) return p;
    if (path.dirname(dir) === dir) return '';
  }
};
const rawFile = path.join(findExileUi(), 'data', 'global', '[stash-ninja] tabs 2.json');
if (fs.existsSync(rawFile)) {
  const raw = JSON.parse(fs.readFileSync(rawFile, 'utf8'));
  const TABS = { abyss: [20, (h) => Math.round(h / 90)], breach: [20, (h) => Math.round(h / 80)], currency1: [20, (h) => Math.round(h / 160)], delirium: [20, (h) => Math.round(h * (7 / 480))], essences: [24, (h) => Math.round(h / 120)], fragments: [20, (h) => Math.round(h / 80)], idols: [20, (h) => Math.round(h / 80)], ritual: [20, (h) => Math.round(h / 160)], runes1: [20, (h) => Math.round(h / 180)], runes2: [20, (h) => Math.round(h / 80)], expedition: [20, (h) => Math.round(h / 80)], soulcores: [20, (h) => Math.round(h / 80)] };
  let compared = 0;
  for (const h of [720, 1080, 1200, 1440, 1600, 2160]) {
    for (const folder of [false, true]) {
      for (const [tab, list] of Object.entries(raw)) {
        const [div, gapOf] = TABS[tab];
        const dBox = Math.floor(h / div);
        const gap = gapOf(h);
        const expect = new Map();
        let xC = 0;
        let yC = 0;
        for (const a of list) {
          xC = a[0] ? Math.floor(Number((a[0] / 1440).toFixed(10)) * h) : xC + dBox + gap;
          yC = a[1] ? Math.floor(((a[1] + (folder ? 47 : 0)) / 1440) * h) : yC;
          if (!String(a[2]).startsWith('tab_')) expect.set(a[2], [xC, yC]);
        }
        const got = new Map(sl.layoutTab(data.tabs[tab], h, { inFolder: folder }).slots.map((s) => [s.name, [s.x, s.y]]));
        same(got.size, expect.size, `${tab} ${h}p: número de slots`);
        for (const [name, xy] of expect) {
          compared++;
          same(got.get(name), xy, `${tab} ${h}p${folder ? ' pasta' : ''}: ${name}`);
        }
      }
    }
  }
  console.log(`(comparado com o Exile-UI: ${compared} posições)`);
} else console.log('(Exile-UI não encontrado em _referencia: só as posições escritas à mão)');

const rates = { exalted: 400, chaos: 30 };
same(sl.formatPrice(1.5, rates, 'exalted', 'pt-BR'), { n: '1,5', unit: 'div' }, 'a partir de 0,8 div em Divine');
same(sl.formatPrice(0.8, rates, 'exalted', 'en-US'), { n: '0.8', unit: 'div' }, 'limite de 0,8 div');
same(sl.formatPrice(0.05, rates, 'exalted', 'en-US'), { n: '20', unit: 'ex' }, 'abaixo em exalted');
same(sl.formatPrice(0.05, rates, 'chaos', 'en-US'), { n: '1.5', unit: 'c' }, 'abaixo em chaos');
same(sl.formatPrice(0.0001, rates, 'exalted', 'en-US'), { n: '0.04', unit: 'ex' }, 'valor pequeno com 2 casas');
same(sl.formatPrice(0.00001, rates, 'exalted', 'en-US'), { n: '0.004', unit: 'ex' }, 'abaixo de 0,01 não vira 0');
same(sl.formatPrice(0.0000123, rates, 'exalted', 'pt-BR'), { n: '0,0049', unit: 'ex' }, 'abaixo de 0,01 com 2 dígitos');
same(sl.formatPrice(0.1, {},'exalted', 'en-US'), { n: '0.1', unit: 'div' }, 'sem câmbio fica em Divine');
same(sl.formatPrice(25000, rates, 'exalted', 'en-US'), { n: '25k', unit: 'div' }, 'número grande encurtado');
ok(sl.passesMin(0.01, rates, 'exalted', 1), '4 ex passa do mínimo 1');
ok(!sl.passesMin(0.001, rates, 'exalted', 1), '0,4 ex não passa do mínimo 1');
ok(sl.passesMin(0.001, rates, 'exalted', 0), 'sem mínimo mostra tudo com preço');
ok(!sl.passesMin(0, rates, 'exalted', 0), 'sem preço não aparece');
same([...sl.bestIds([{ id: 'a', div: 1 }, { id: 'b', div: 3 }, { id: 'c', div: 2 }, { id: 'd', div: 3 }, { id: 'e', div: 0 }])], ['b', 'd', 'c'], 'os 3 mais caros, empate na ordem do baú');

// Every tab and currency has a picture that ships with the app.
const art = await import('../renderer/src/web/stash-prices/stash-art.ts');
same(Object.keys(art.TAB_ICON).sort(), Object.keys(data.tabs).sort(), 'um ícone para cada aba');
for (const file of [...Object.values(art.TAB_ICON), ...Object.values(art.UNIT_ICON)]) ok(fs.existsSync(path.join(root, 'renderer/public', file)), `ícone existe: ${file}`);

console.log(errors ? `\n${errors} erro(s) em ${checked} checagens` : `ok: ${checked} checagens`);
process.exit(errors ? 1 : 0);
