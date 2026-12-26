import type { TradeRequest, TradeRequestsCard } from '../../../../ipc/types';

const base = { lang: 'en', checked: true, guild: '', league: 'Standard', note: '' } as const;
const DEMO_WAIT_MS = 700;
// Browser preview only: the card draws the item box itself when it hears this.
export const DEMO_TIP_EVENT = 'treq-demo-tip';

// Sample data for the browser preview (#/trade-requests-card?demo=1); nothing here reaches the game.
export function demoRequestsCard(): TradeRequestsCard {
  const now = Date.now();
  const requests: TradeRequest[] = [
    { ...base, id: 'r6', kind: 'item', player: 'elfgunpower', item: 'Grim Reach, Warmonger Bow', priceText: '1 exalted', price: { amount: 1, currency: 'exalted' }, tab: '~price 1 exalted', left: 22, top: 17, at: now - 5_000 },
    { ...base, id: 'r5', kind: 'item', player: 'chosenzen', item: 'Rage Reach, Warmonger Bow', priceText: '1 exalted', price: { amount: 1, currency: 'exalted' }, tab: '~price 1 exalted', left: 20, top: 17, note: 'ainda tem? pago 2', at: now - 3 * 60_000 },
    { ...base, id: 'r4', kind: 'item', player: 'chosenzen', item: 'Behemoth Fletch, Warmonger Bow', priceText: '1 exalted', price: { amount: 1, currency: 'exalted' }, tab: '~price 1 exalted', left: 18, top: 17, at: now - 3 * 60_000 },
    { ...base, id: 'r3', kind: 'bulk', player: 'xXPhoenixXx', item: '40 Exalted Orb', priceText: '1 Divine Orb', price: { amount: 1, currency: 'Divine Orb' }, tab: '', left: null, top: null, at: now - 5 * 60_000 },
    { ...base, id: 'r2', kind: 'item', player: 'ShadowRanger_BR', item: 'Astramentis, Onyx Amulet', priceText: '8 divine', price: { amount: 8, currency: 'divine' }, tab: 'Venda', left: 5, top: 7, note: 'faz por 7?', at: now - 9 * 60_000 },
    { ...base, id: 'r1', kind: 'item', player: 'Lumen', item: 'Tabula Rasa', priceText: '35 exalted', price: { amount: 35, currency: 'exalted' }, tab: '~price', left: 1, top: 1, at: now - 25 * 60_000 },
  ];
  return { requests, sound: false, ding: false };
}

const GRIM_REACH = {
  name: 'Grim Reach',
  typeLine: 'Warmonger Bow',
  baseType: 'Warmonger Bow',
  rarity: 'Rare',
  ilvl: 79,
  properties: [
    { name: 'Bow', values: [] },
    { name: 'Physical Damage', values: [['61-114', 1]], displayMode: 0 },
    { name: 'Critical Hit Chance', values: [['5.00%', 0]], displayMode: 0 },
    { name: 'Attacks per Second', values: [['1.20', 0]], displayMode: 0 },
  ],
  requirements: [
    { name: 'Level', values: [['72', 0]], displayMode: 0 },
    { name: 'Dex', values: [['163', 0]], displayMode: 1 },
  ],
  explicitMods: ['+42% to [Resistances|Lightning Resistance]', '87% increased [Physical] Damage', '+3 to Level of all Projectile Skills', '+28 to [Dexterity|Dexterity]'],
};

const ASTRAMENTIS = {
  name: 'Astramentis',
  typeLine: 'Onyx Amulet',
  baseType: 'Onyx Amulet',
  rarity: 'Unique',
  ilvl: 82,
  implicitMods: ['+12 to all Attributes'],
  explicitMods: ['+94 to all Attributes', '-4 Physical Damage taken from Attack Hits'],
};

// r6 and r2 have a listing; the others answer "not found", after a short wait so the loading line shows.
export function demoRequestItem(id: string): Promise<{ ok: boolean; item?: unknown; error?: string }> {
  const item = id === 'r6' ? GRIM_REACH : id === 'r2' ? ASTRAMENTIS : null;
  return new Promise((resolve) => setTimeout(() => resolve(item ? { ok: true, item } : { ok: false, error: 'not-found' }), DEMO_WAIT_MS));
}
