// Usage: node dataParser/build-economy-league-start.mjs
// Run once per new league: reads the first 8 days of the last 3 PoE2 leagues from the GGG Currency Exchange history
// and writes renderer/public/data/economy-league-start.json (what rose or fell early in each league).
import fs from 'node:fs';
import path from 'node:path';
import { DAY, HOUR, againstDivine, hourPrices, leagueStartStats, meanChange, readMarkets, round, volumeLevel } from './status-economy/economy-math.mjs';
import { fetchHour, hourOf, itemMeta, loadBaseItems, ninjaImages } from './status-economy/exchange-api.mjs';

const root = path.resolve(import.meta.dirname, '..');
const CACHE = path.join(root, 'dataParser/.cache-economy');
const OUT = path.join(root, 'renderer/public/data/economy-league-start.json');
const FIRST = Date.UTC(2024, 11, 6, 20) / 1000;
const SAMPLE_EVERY = 7 * DAY;
const DAYS = 8;
const STEP_HOURS = Number(process.env.GDE_STEP_HOURS || 2);
const LEAGUES = 3;
// Permanent, hardcore, solo and private leagues are left out: only the main trade league of each season counts.
const SIDE_LEAGUE = /^(standard|hardcore|hc |ssf |solo self-found|early access)|\b(hc|ssf|hardcore)\b|\(pl\d+\)/i;
const MIN_MARKETS = 20;

const now = Math.floor(Date.now() / 1000);
fs.mkdirSync(CACHE, { recursive: true });

async function leagueCounts(t) {
  const file = path.join(CACHE, 'discovery.json');
  const known = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (known[t]) return known[t];
  const h = await fetchHour(t);
  const counts = {};
  for (const m of h.markets) counts[m.league] = (counts[m.league] || 0) + 1;
  known[t] = counts;
  fs.writeFileSync(file, JSON.stringify(known));
  return counts;
}

const isMain = (name, n) => !SIDE_LEAGUE.test(name) && n >= MIN_MARKETS;

async function discover() {
  const firstSeen = new Map();
  let prev = FIRST;
  for (let t = FIRST; t < now - 2 * HOUR; t += SAMPLE_EVERY) {
    const counts = await leagueCounts(t);
    for (const [name, n] of Object.entries(counts)) if (isMain(name, n) && !firstSeen.has(name)) firstSeen.set(name, { after: prev, seen: t });
    prev = t;
    process.stdout.write(`\r${new Date(t * 1000).toISOString().slice(0, 10)} ${[...firstSeen.keys()].join(', ')}   `);
  }
  console.log();
  return firstSeen;
}

// First hour the league had trades, by halving the gap between a sample without it and one with it.
async function findStart(name, { after, seen }) {
  let lo = hourOf(after);
  let hi = hourOf(seen);
  while (hi - lo > HOUR) {
    const mid = hourOf(lo + (hi - lo) / 2);
    const counts = await leagueCounts(mid);
    if ((counts[name] || 0) > 0) hi = mid;
    else lo = mid;
  }
  return hi;
}

async function main() {
  const baseItems = await loadBaseItems(path.join(CACHE, 'base-items.json'));
  const seen = await discover();
  const starts = [];
  for (const [name, s] of seen) starts.push({ name, start: await findStart(name, s) });
  starts.sort((a, b) => a.start - b.start);
  console.log(starts.map((s) => `${s.name}: ${new Date(s.start * 1000).toISOString()}`).join('\n'));
  const done = starts.filter((s) => s.start + DAYS * DAY <= now).slice(-LEAGUES);
  if (!done.length) throw new Error(`nenhuma liga com ${DAYS} dias encontrada: ${path.relative(root, OUT)} mantido como estava`);
  const perLeague = [];
  for (const l of done) {
    const hours = [];
    for (let t = l.start; t < l.start + DAYS * DAY; t += STEP_HOURS * HOUR) {
      const h = await fetchHour(t, { cacheDir: path.join(CACHE, 'league-' + l.start), leagues: [l.name] });
      hours.push({ t, ...hourPrices(readMarkets(h.markets, l.name)) });
      process.stdout.write(`\r${l.name} ${Math.round(((t - l.start) / (DAYS * DAY)) * 100)}%   `);
    }
    console.log();
    const rel = againstDivine(leagueStartStats(hours, l.start, DAYS));
    Object.assign(l, { div1: rel.div1, div7: rel.div7 });
    perLeague.push(rel.items);
  }
  const current = starts[starts.length - 1]?.name ?? '';
  const images = current ? await ninjaImages(current) : {};
  const ids = new Set(perLeague.flatMap((x) => Object.keys(x)));
  const items = [];
  for (const id of ids) {
    const meta = itemMeta(id, baseItems);
    const per = perLeague.map((x) => x[id] ?? null);
    const have = per.filter(Boolean);
    const avg = meanChange(have.map((x) => x.chg));
    const vx = have.reduce((a, x) => a + x.vx, 0) / have.length;
    items.push({ id, name: meta.n, cat: meta.c, img: images[meta.n.toLowerCase()] || '', per, avg: round(avg, 3), up: have.filter((x) => x.chg > 0).length, of: have.length, vol: volumeLevel(vx) });
  }
  items.sort((a, b) => b.avg - a.avg);
  if (!items.length) throw new Error(`nenhum item lido: ${path.relative(root, OUT)} mantido como estava`);
  const out = { generated: new Date().toISOString().slice(0, 10), days: DAYS, leagues: done.map((l) => ({ name: l.name, start: l.start, div1: l.div1, div7: l.div7 })), items };
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`${items.length} itens em ${path.relative(root, OUT)}`);
}

await main();
