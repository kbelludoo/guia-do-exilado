// Campaign bonuses in the game's own Portuguese (the wording of the item stats). Pure: used by DataService and its test.
const ELEMENT: Record<string, string> = { Cold: 'de frio', Fire: 'de fogo', Lightning: 'elétrico' };
const ATTRIBUTE: Record<string, string> = { Dexterity: 'Destreza', Intelligence: 'Inteligência', Strength: 'Força' };

const STATS: readonly [RegExp, string | ((...m: string[]) => string)][] = [
  [/\+(\d+)% (Cold|Fire|Lightning) Resistance/g, (_, n, el) => `+${n}% à resistência a dano ${ELEMENT[el]}`],
  [/\+(\d+) (Dexterity|Intelligence|Strength)/g, (_, n, at) => `+${n} à ${ATTRIBUTE[at]}`],
  [/\+(\d+) Spirit/g, '+$1 de espírito'],
  [/\+(\d+) Maximum Life/gi, '+$1 de vida máxima'],
  [/\+?(\d+)% increased maximum Life/gi, 'Vida máxima aumentada em $1%'],
  [/\+?(\d+)% increased maximum Mana/gi, 'Mana máximo aumentado em $1%'],
  [/(\d+)% increased Charm Charges gained/g, 'Cargas de patuá recebidas aumentadas em $1%'],
  [/(\d+)% increased Charm Effect Duration/g, 'Duração do efeito de patuá aumentada em $1%'],
  [/(\d+)% increased Stun Threshold/g, 'Resistência-limite a atordoamento aumentada em $1%'],
  [/(\d+)% increased Elemental Ailment Threshold/g, 'Resistência-limite a afecções elementais aumentada em $1%'],
  [/(\d+)% increased Mana Regeneration Rate/g, 'Velocidade de regeneração de mana aumentada em $1%'],
  [/(\d+)% increased Life Recovery from Flasks/g, 'Vida recuperada de frascos aumentada em $1%'],
  [/(\d+)% increased Mana Recovery from Flasks/g, 'Mana recuperado de frascos aumentado em $1%'],
  [/(\d+)% increased Global Armour, Evasion and Energy Shield/g, 'Armadura, evasão e escudo de energia globais aumentados em $1%'],
  [/(\d+)% of Armour also applies to Elemental Damage/g, '$1% da armadura também se aplica ao dano elemental'],
  [/Gain Deflection Rating equal to (\d+)% of Evasion Rating/g, 'Ganha deflexão equivalente a $1% da evasão'],
  [/(\d+)% faster start of Energy Shield Recharge/g, 'Recarga do escudo de energia iniciada $1% mais rápido'],
  [/\bCharm Slot\b/g, 'espaço de patuá'],
  [/\bCharm\b/g, 'patuá'],
  [/\bFlask\b/g, 'frasco'],
];

export function bonusToPt(text: string): string {
  return STATS.reduce((out, [re, to]) => (typeof to === 'string' ? out.replace(re, to) : out.replace(re, to)), text);
}
