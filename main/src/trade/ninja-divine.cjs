'use strict';
// poe.ninja quotes a league in the currency it chose for it (Divine, Exalted or Chaos); the app reads every price in Divine.

const DIVINE = 'divine';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// A change measured in one currency, measured against another that also moved. Both in percent.
function rebase(pct, basePct) {
  if (!isNum(pct) || !isNum(basePct) || basePct <= -100) return null;
  return Number((((1 + pct / 100) / (1 + basePct / 100) - 1) * 100).toPrecision(4));
}

// Both lists end today, and one may start later.
function rebaseSpark(spark, base) {
  const shift = base.length - spark.length;
  return spark.map((v, i) => rebase(v, base[i + shift]));
}

// How many of the main currency one Divine costs; 0 when the page does not say.
function divineRate(core, lines) {
  if ((core?.primary || DIVINE) === DIVINE) return 1;
  const rate = core.rates?.[DIVINE];
  if (isNum(rate) && rate > 0) return 1 / rate;
  return lines[DIVINE]?.value > 0 ? lines[DIVINE].value : 0;
}

function ratesInDivine(core, perDivine) {
  const primary = core?.primary || DIVINE;
  if (primary === DIVINE) return core?.rates || {};
  const out = { [primary]: perDivine };
  for (const [id, r] of Object.entries(core.rates || {})) if (id !== DIVINE && isNum(r)) out[id] = r * perDivine;
  return out;
}

// divineMove = the Divine's own { change, spark } in the main currency; null when unknown.
// Without a Divine rate nothing is converted: no price is better than a wrong one.
function pricesInDivine(core, lines, divineMove) {
  const primary = core?.primary || DIVINE;
  const perDivine = divineRate(core, lines);
  if (!perDivine) return { rates: {}, lines: {} };
  const out = {};
  for (const [id, l] of Object.entries(lines)) {
    // The site quotes this line in some other currency: it says nothing about the price in Divine.
    if (id === DIVINE) out[id] = { ...l, value: 1, change: null, spark: [] };
    else if (primary === DIVINE) out[id] = l;
    else {
      const own = id === primary;
      const spark = divineMove && l.spark.length ? rebaseSpark(own ? l.spark.map(() => 0) : l.spark, divineMove.spark) : [];
      out[id] = {
        ...l,
        value: l.value / perDivine,
        volume: isNum(l.volume) ? l.volume / perDivine : l.volume,
        change: divineMove && l.change !== null ? rebase(own ? 0 : l.change, divineMove.change) : null,
        spark,
      };
    }
  }
  return { rates: ratesInDivine(core, perDivine), lines: out };
}

module.exports = { pricesInDivine };
