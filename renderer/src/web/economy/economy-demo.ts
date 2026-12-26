import { CHAOS_ID, DIVINE_ID, EXALTED_ID, EcoItem, EcoSummary, Verdict } from './economy-history';

const ANNUL_ID = 'Metadata/Items/Currency/CurrencyRemoveMod';

// Browser test data only (#/economia?demo=1): sample numbers, not real prices.
const SAMPLE: [string, string, string, number, number, number, number, number, Verdict][] = [
  [DIVINE_ID, 'Divine Orb', 'Currency', 290, 0.004, 0.021, -0.035, 4200, 'steady'],
  [CHAOS_ID, 'Chaos Orb', 'Currency', 12.7, -0.002, -0.013, -0.12, 39000, 'steady'],
  [EXALTED_ID, 'Exalted Orb', 'Currency', 1, 0, 0, 0, 90000, 'steady'],
  ['Metadata/Items/Currency/OmenOfLight', 'Omen of Light', 'Ritual', 3400, 0.032, 0.125, 0.38, 340, 'strong'],
  [ANNUL_ID, 'Orb of Annulment', 'Currency', 2.9, -0.011, -0.042, 0.09, 1120, 'watch'],
  ['Metadata/Items/Currency/GreaterJeweller', "Greater Jeweller's Orb", 'Currency', 4.8, 0.008, 0.055, 0.21, 210, 'watch'],
  ['Metadata/Items/Currency/OmenOfWhittling', 'Omen of Whittling', 'Ritual', 6, -0.08, 0.12, -0.2, 95, 'risky'],
  ['Metadata/Items/Currency/PerfectEssenceHaste', 'Perfect Essence of Haste', 'Essences', 6.5, 0.02, 0.09, 0.15, 60, 'watch'],
  ['Metadata/Items/SoulCores/GreaterDesertRune', 'Greater Desert Rune', 'Runes', 0.8, -0.03, -0.18, -0.3, 800, 'falling'],
];

function series(seed: number, last: number, c30: number): number[] {
  let x = seed;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  const first = last / (1 + c30);
  return Array.from({ length: 60 }, (_, i) => Number((first + ((last - first) * i) / 59 + (rnd() - 0.5) * last * 0.05).toPrecision(4)));
}

export function demoEconomyHistory(league: string): EcoSummary {
  const items: EcoItem[] = SAMPLE.map(([id, n, c, p, c24, c7, c30, vh, verdict], k) => ({
    id,
    n,
    c,
    img: '',
    p,
    c24,
    c7,
    c30,
    vh,
    vx: vh * p,
    s: series(k + 3, p, c30),
    sv: series(k + 9, vh, 0.2).map((v) => Math.max(0, v)),
    score: verdict === 'strong' ? 82 : verdict === 'watch' ? 61 : verdict === 'risky' ? 28 : verdict === 'falling' ? 30 : 50,
    verdict,
    conf: verdict === 'risky' ? 1 : 3,
    up: verdict === 'strong' ? 3 : 1,
    refs: 3,
  }));
  return {
    v: 1,
    league,
    hour: Math.floor(Date.now() / 3600000) * 3600 - 3600,
    updated: new Date().toISOString(),
    div: 290,
    chaos: 12.7,
    items,
    pairs: [
      { item: 'Metadata/Items/Currency/OmenOfLight', cur: DIVINE_ID, buy: 10, sell: 12, m: 0.2, vh: 340, vx: 1156000, hits: 18, seen: 24, conf: 4 },
      { item: DIVINE_ID, cur: CHAOS_ID, buy: 21, sell: 23, m: 0.095, vh: 4200, vx: 1218000, hits: 9, seen: 24, conf: 3 },
      { item: 'Metadata/Items/Currency/GreaterJeweller', cur: CHAOS_ID, buy: 36, sell: 40, m: 0.111, vh: 210, vx: 1008, hits: 3, seen: 20, conf: 2 },
    ],
    loops: [{ steps: [EXALTED_ID, DIVINE_ID, ANNUL_ID, EXALTED_ID], amounts: [100, 0.345, 34.5, 104], gain: 0.04, conf: 3 }],
  };
}
