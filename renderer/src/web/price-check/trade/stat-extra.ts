// Kept by hand from EE2's stats.ndjson: data dataParser/import-ee2-fixed-stats.mjs does not generate yet.
import type { StatWording } from './stat-wordings';

// Stats where a lower number on the trade site is better: EE2 "better": -1, searched with a maximum. Freedom of Faith's Tribute cost is ours.
// The ones the site writes as "#% reduced ..." or "#% less ..." stay out: there the higher number is the better one.
const LOWER_IS_BETTER = new Set([
  'stat_3423694372', // #% chance to be inflicted with Bleeding when Hit
  'stat_3639275092', // #% increased Attribute Requirements
  'stat_388617051', // #% increased Charges per use
  'stat_3691641145', // #% increased Damage taken
  'stat_1692879867', // #% increased Duration of Bleeding on You
  'stat_2920970371', // #% increased Duration of Curses on you
  'stat_3096446459', // #% increased Merchant Prices
  'stat_2590797182', // #% increased Movement Speed Penalty from using Skills while moving
  'stat_924253255', // #% increased Slowing Potency of Debuffs on You
  'stat_978111083', // #% increased Slowing Potency of Debuffs on You
  'stat_1345835998', // Deferring Favours at Ritual Altars in Map costs #% increased Tribute
  'stat_2267564181', // Require # additional enemies to be Surrounded
  'stat_1228222525', // Favours at Ritual Altars in Area costs #% increased Tribute
  'stat_2282052746', // Rerolling Favours at Ritual Altars in Map costs #% increased Tribute
  'stat_396200591', // Skills have # seconds to Cooldown
  'stat_2905515354', // You take #% of damage from Blocked Hits
  'stat_3694078435', // You take #% of damage from Blocked Hits while Blocking
]);

export const lowerIsBetter = (tradeId: string): boolean => LOWER_IS_BETTER.has(/stat_\d+/.exec(tradeId)?.[0] ?? '');

// Game wordings of several lines that the site writes in another way (the generator skips EE2's multi-line matchers).
const WIND_GROUNDS = ['chilled', 'ignited', 'shocked', 'ignited and chilled', 'shocked and chilled', 'ignited and shocked', 'ignited, shocked, and chilled'];

export const MULTILINE_WORDINGS = new Map<string, StatWording>([
  ['ambushing hits with this weapon inflict corrupted blood on hit equal to #% of damage dealt', { opts: [{ ids: { implicit: ['implicit.stat_435806025'] } }] }],
  // Siegebreaker: the site keeps the minus sign out of the number.
  ['# seconds to minion revival timer when you cast bunkerbuster', { opts: [{ ids: { explicit: ['explicit.stat_153446468'] }, negate: 1 }] }],
  // Double Vision: two plurals the site writes in the singular, beside a verb that ends in s.
  ['when you reload, triggers gemini surge to alternately gain # cold surges or # fire surges', { opts: [{ ids: { explicit: ['explicit.stat_331648983'] } }] }],
  // Igniferis: the site still has the old number (0.5).
  ['every 4 seconds, recover 4 life for every 0.2 life recovery per second from regeneration', { opts: [{ ids: { explicit: ['explicit.stat_2262081212'] } }] }],
  // Berek's Respite: every ground is the one site stat (EE2 "wind_skills_count_as_empowered_by_chilled_ground").
  ...WIND_GROUNDS.map((g): [string, StatWording] => [`wind skills which can be boosted by elemental ground surfaces count as being boosted by ${g} ground`, { opts: [{ ids: { explicit: ['explicit.stat_2626360934'] } }] }]),
]);
