// "Something is not working" on the Help page: yes/no questions that end in a fix. Texts are i18n keys (help.fix.*).

export interface FixGo {
  label: string;
  route?: string;
  // Opens another problem, the hotkeys or Discord.
  flow?: string;
  keys?: true;
  discord?: true;
}

export interface FixNode {
  // A question with answer buttons, or an answer (a) with an optional button.
  q?: string;
  opts?: { label: string; next: string }[];
  a?: string;
  go?: FixGo;
  // Lists the hotkeys; the answer comes from the player's own config.
  pickKey?: true;
}

export interface FixFlow {
  id: string;
  icon: string;
  title: string;
  start: string;
}

const YES = 'help.fix.yes';
const NO = 'help.fix.no';
export const GO_DISCORD: FixGo = { label: 'help.fix.goContact', discord: true };
const GO_INTERFACE: FixGo = { label: 'help.fix.goSettings', route: '/configuracoes?s=interface' };
const GO_GAME: FixGo = { label: 'help.fix.goSettings', route: '/configuracoes?s=game' };

export const FIX_FLOWS: FixFlow[] = [
  { id: 'keys', icon: 'keyboard', title: 'help.fix.keys', start: 'keys1' },
  { id: 'price', icon: 'diamond', title: 'help.fix.price', start: 'price1' },
  { id: 'campaign', icon: 'map', title: 'help.fix.campaign', start: 'camp1' },
  { id: 'overlay', icon: 'window', title: 'help.fix.overlay', start: 'over1' },
  { id: 'regex', icon: 'search', title: 'help.fix.regex', start: 'regex1' },
  { id: 'pob', icon: 'swords', title: 'help.fix.pob', start: 'pob1' },
  { id: 'freeze', icon: 'snowflake', title: 'help.fix.freeze', start: 'over2Yes' },
  { id: 'windows', icon: 'shield', title: 'help.fix.windows', start: 'windows1' },
];

export const FIX_NODES: Record<string, FixNode> = {
  keys1: { q: 'help.fix.keys1', opts: [{ label: YES, next: 'keys2' }, { label: NO, next: 'keys1No' }] },
  keys1No: { a: 'help.fix.keys1No' },
  keys2: { q: 'help.fix.keys2', opts: [{ label: YES, next: 'keys2Yes' }, { label: NO, next: 'keys3' }, { label: 'help.fix.dunno', next: 'keys3' }] },
  keys2Yes: { a: 'help.fix.keys2Yes' },
  keys3: { q: 'help.fix.keys3', pickKey: true },

  price1: { q: 'help.fix.price1', opts: [{ label: YES, next: 'price2' }, { label: NO, next: 'price1No' }] },
  price1No: { a: 'help.fix.price1No' },
  price2: { q: 'help.fix.price2', opts: [{ label: YES, next: 'price3' }, { label: NO, next: 'price2No' }] },
  price2No: { a: 'help.fix.price2No', go: { label: 'help.fix.goKeys', flow: 'keys' } },
  price3: { q: 'help.fix.price3', opts: [{ label: YES, next: 'price3Yes' }, { label: NO, next: 'price3No' }] },
  price3Yes: { a: 'help.fix.price3Yes', go: { label: 'help.fix.goSettings', route: '/configuracoes?s=price' } },
  price3No: { a: 'help.fix.price3No', go: GO_DISCORD },

  camp1: { q: 'help.fix.camp1', opts: [{ label: YES, next: 'camp2' }, { label: NO, next: 'camp1No' }] },
  camp1No: { a: 'help.fix.camp1No', go: GO_GAME },
  camp2: { q: 'help.fix.camp2', opts: [{ label: YES, next: 'camp2Yes' }, { label: NO, next: 'camp2No' }] },
  camp2Yes: { a: 'help.fix.camp2Yes', go: { label: 'help.fix.goCampaign', route: '/campanha' } },
  camp2No: { a: 'help.fix.camp2No' },

  over1: { q: 'help.fix.over1', opts: [{ label: YES, next: 'over1Yes' }, { label: NO, next: 'over2' }, { label: 'help.fix.dunno', next: 'over1Yes' }] },
  over1Yes: { a: 'help.fix.over1Yes' },
  over2: { q: 'help.fix.over2', opts: [{ label: YES, next: 'over2Yes' }, { label: NO, next: 'over2No' }] },
  over2Yes: { a: 'help.fix.over2Yes', go: GO_INTERFACE },
  over2No: { a: 'help.fix.over2No', go: GO_DISCORD },

  regex1: { a: 'help.fix.regex1', go: GO_INTERFACE },
  pob1: { a: 'help.fix.pob1', go: GO_GAME },
  windows1: { a: 'help.fix.windows1' },
};

// Every question and answer of a problem, for the search.
export function flowTextKeys(flow: FixFlow): string[] {
  const seen = new Set<string>();
  const walk = (id: string): string[] => {
    const n = FIX_NODES[id];
    if (!n || seen.has(id)) return [];
    seen.add(id);
    return [n.q, n.a].filter((k): k is string => !!k).concat((n.opts ?? []).flatMap((o) => walk(o.next)));
  };
  return [flow.title, ...walk(flow.start)];
}
