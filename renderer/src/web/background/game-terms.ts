// Interface sentences use `{g:key:forms}` (pl, f, l, u, o/um/do/no/ao/pelo) and `{n:English name}` markers.
export interface GameTerm {
  en: string;
  pt: string;
  enPl?: string;
  ptPl?: string;
  ptF?: string;
  ptFPl?: string;
  g?: 'm' | 'f';
  // Gender in a Portuguese sentence when the word shows in English (Waystone: feminine).
  ge?: 'm' | 'f';
}

export const GAME_TERMS: Record<string, GameTerm> = {
  'def.armour': { en: 'Armour', pt: 'Armadura', g: 'f' },
  'def.evasion': { en: 'Evasion', pt: 'Evasão', g: 'f' },
  'def.es': { en: 'Energy Shield', pt: 'Escudo de Energia' },
  'def.life': { en: 'Life', pt: 'Vida', g: 'f' },
  'def.mana': { en: 'Mana', pt: 'Mana', g: 'f' },
  'flask.life': { en: 'Life Flask', pt: 'Frasco de Vida', enPl: 'Life Flasks', ptPl: 'Frascos de Vida' },
  'flask.mana': { en: 'Mana Flask', pt: 'Frasco de Mana', enPl: 'Mana Flasks', ptPl: 'Frascos de Mana' },
  'gem.skill': { en: 'Skill Gem', pt: 'Gema de Habilidade', enPl: 'Skill Gems', ptPl: 'Gemas de Habilidade', g: 'f' },
  'gem.support': { en: 'Support Gem', pt: 'Gema de Reforço', enPl: 'Support Gems', ptPl: 'Gemas de Reforço', g: 'f' },
  'gem.spirit': { en: 'Spirit Gem', pt: 'Gema Espiritual', enPl: 'Spirit Gems', ptPl: 'Gemas Espirituais', g: 'f' },
  'rarity.normal': { en: 'Normal', pt: 'Normal', ptF: 'Normal', ptPl: 'Normais', ptFPl: 'Normais', enPl: 'Normal' },
  'rarity.magic': { en: 'Magic', pt: 'Mágico', ptF: 'Mágica', ptPl: 'Mágicos', ptFPl: 'Mágicas', enPl: 'Magic' },
  'rarity.rare': { en: 'Rare', pt: 'Raro', ptF: 'Rara', ptPl: 'Raros', ptFPl: 'Raras', enPl: 'Rares' },
  'rarity.unique': { en: 'Unique', pt: 'Único', ptF: 'Única', ptPl: 'Únicos', ptFPl: 'Únicas', enPl: 'Uniques' },
  tablet: { en: 'Tablet', pt: 'Tábua', g: 'f' },
  relic: { en: 'Relic', pt: 'Relíquia', g: 'f' },
  'stat.rarity': { en: 'Rarity', pt: 'Raridade', g: 'f' },
  'stat.rares': { en: 'Rares', pt: 'Raros' },
  'stat.quantity': { en: 'Quantity', pt: 'Quantidade', g: 'f' },
  'stat.effect': { en: 'Monster Eff.', pt: 'Força mon.', g: 'f' },
  'stat.pack': { en: 'Pack Size', pt: 'Tam. grupo' },
  'stat.waystones': { en: 'Waystones', pt: 'Pedras-guia', g: 'f' },
  corrupted: { en: 'Corrupted', pt: 'Corrompido', ptF: 'Corrompida', ptPl: 'Corrompidos', ptFPl: 'Corrompidas', enPl: 'Corrupted' },
  unidentified: { en: 'Unidentified', pt: 'Não identificado', ptF: 'Não identificada', ptPl: 'Não identificados', ptFPl: 'Não identificadas', enPl: 'Unidentified' },
  mirrored: { en: 'Mirrored', pt: 'Espelhado', ptF: 'Espelhada', ptPl: 'Espelhados', ptFPl: 'Espelhadas', enPl: 'Mirrored' },
  sanctified: { en: 'Sanctified', pt: 'Santificado', ptF: 'Santificada', ptPl: 'Santificados', ptFPl: 'Santificadas', enPl: 'Sanctified' },
  desecrated: { en: 'Desecrated', pt: 'Profanado', ptF: 'Profanada', ptPl: 'Profanados', ptFPl: 'Profanadas', enPl: 'Desecrated' },
  twiceCorrupted: { en: 'Twice Corrupted', pt: 'Corrompido Duas Vezes' },
  fractured: { en: 'Fractured', pt: 'Fraturado', ptF: 'Fraturada', ptPl: 'Fraturados', ptFPl: 'Fraturadas', enPl: 'Fractured' },
  'kind.Currency': { en: 'Currency', pt: 'Moedas', g: 'f' },
  'kind.Fragments': { en: 'Fragments', pt: 'Fragmentos' },
  'kind.Runes': { en: 'Runes', pt: 'Runas', g: 'f' },
  'kind.SoulCores': { en: 'Soul Cores', pt: "Núcleos d'Alma" },
  'kind.Essences': { en: 'Essences', pt: 'Essências', g: 'f' },
  'kind.Idols': { en: 'Idols', pt: 'Ídolos' },
  'kind.UncutGems': { en: 'Uncut Gems', pt: 'Gemas Brutas', g: 'f' },
  'kind.LineageSupportGems': { en: 'Lineage Support Gems', pt: 'Gemas de Reforço de Linhagem', g: 'f' },
  'kind.Abyss': { en: 'Abyssal Bones', pt: 'Ossos Abissais' },
  'kind.Ritual': { en: 'Ritual', pt: 'Ritual' },
  'kind.Expedition': { en: 'Expedition', pt: 'Expedição', g: 'f' },
  'kind.Delirium': { en: 'Delirium', pt: 'Delírio' },
  'kind.Breach': { en: 'Breach', pt: 'Fenda', g: 'f' },
  'kind.Verisium': { en: 'Verisium', pt: 'Verísio' },
  'kind.UniqueWeapons': { en: 'Unique Weapons', pt: 'Armas Únicas', g: 'f' },
  'kind.UniqueArmours': { en: 'Unique Armours', pt: 'Armaduras Únicas', g: 'f' },
  'kind.UniqueAccessories': { en: 'Unique Accessories', pt: 'Acessórios Únicos' },
  'kind.UniqueFlasks': { en: 'Unique Flasks', pt: 'Frascos Únicos' },
  'kind.UniqueCharms': { en: 'Unique Charms', pt: 'Patuás Únicos' },
  'kind.UniqueJewels': { en: 'Unique Jewels', pt: 'Joias Únicas', g: 'f' },
  'kind.UniqueRelics': { en: 'Unique Relics', pt: 'Relíquias Únicas', g: 'f' },
  'kind.UniqueTablets': { en: 'Unique Tablets', pt: 'Tábuas Únicas', g: 'f' },
  waystone: { en: 'Waystone', pt: 'Pedra-guia', enPl: 'Waystones', ptPl: 'Pedras-guia', g: 'f' },
  currency: { en: 'Currency', pt: 'Moeda', enPl: 'Currencies', ptPl: 'Moedas', g: 'f', ge: 'f' },
  gem: { en: 'Gem', pt: 'Gema', g: 'f' },
  rune: { en: 'Rune', pt: 'Runa', g: 'f' },
  socket: { en: 'Socket', pt: 'Soquete' },
  essence: { en: 'Essence', pt: 'Essência', g: 'f' },
  omen: { en: 'Omen', pt: 'Presságio' },
  alloy: { en: 'Alloy', pt: 'Alloy', enPl: 'Alloys', ptPl: 'Alloys' },
  flux: { en: 'Flux', pt: 'Flux', enPl: 'Fluxes', ptPl: 'Fluxes' },
  desecrate: { en: 'Desecrate', pt: 'Profanar' },
  spirit: { en: 'Spirit', pt: 'Espírito' },
  'attr.strength': { en: 'Strength', pt: 'Força', g: 'f' },
  'attr.dexterity': { en: 'Dexterity', pt: 'Destreza', g: 'f' },
  'attr.intelligence': { en: 'Intelligence', pt: 'Inteligência', g: 'f' },
  charm: { en: 'Charm', pt: 'Patuá', enPl: 'Charms', ptPl: 'Patuás' },
  flask: { en: 'Flask', pt: 'Frasco', enPl: 'Flasks', ptPl: 'Frascos' },
  tattoo: { en: 'Tattoo', pt: 'Tatuagem', enPl: 'Tattoos', ptPl: 'Tatuagens', g: 'f' },
  resistance: { en: 'Resistance', pt: 'Resistência', g: 'f' },
  'elem.fire': { en: 'Fire', pt: 'Fogo' },
  'elem.cold': { en: 'Cold', pt: 'Gelo' },
  'elem.lightning': { en: 'Lightning', pt: 'Raio' },
  'elem.chaos': { en: 'Chaos', pt: 'Caos' },
  // Modifier tags, as the game writes them after the modifier name.
  'tag.physical': { en: 'Physical', pt: 'Físico' },
  'tag.cold': { en: 'Cold', pt: 'Frio' },
  'tag.lightning': { en: 'Lightning', pt: 'Eletricidade' },
  'tag.attack': { en: 'Attack', pt: 'Ataque' },
  'tag.caster': { en: 'Caster', pt: 'Conjurador' },
  'tag.speed': { en: 'Speed', pt: 'Velocidade' },
  'tag.attribute': { en: 'Attribute', pt: 'Atributo' },
  'tag.minion': { en: 'Minion', pt: 'Lacaio' },
  'res.fire': { en: 'Fire Resistance', pt: 'Resistência a Fogo', g: 'f' },
  'res.cold': { en: 'Cold Resistance', pt: 'Resistência a Gelo', g: 'f' },
  'res.lightning': { en: 'Lightning Resistance', pt: 'Resistência a Raio', g: 'f' },
  'res.chaos': { en: 'Chaos Resistance', pt: 'Resistência a Caos', g: 'f' },
  'craft.currencies': { en: 'Currencies', pt: 'Moedas' },
  'craft.essences': { en: 'Essences', pt: 'Essências' },
  'craft.desecrate': { en: 'Desecrate', pt: 'Profanar' },
  'craft.alloys': { en: 'Alloys', pt: 'Ligas' },
  'temple.path': { en: 'Path', pt: 'Caminho', enPl: 'Paths', ptPl: 'Caminhos' },
  'temple.garrison': { en: 'Garrison', pt: 'Guarnição', enPl: 'Garrisons', ptPl: 'Guarnições', g: 'f' },
  'temple.commander': { en: 'Commander', pt: 'Comandante', enPl: 'Commanders', ptPl: 'Comandantes' },
  'temple.armoury': { en: 'Armoury', pt: 'Arsenal', enPl: 'Armouries', ptPl: 'Arsenais' },
  'temple.smithy': { en: 'Smithy', pt: 'Ferraria', enPl: 'Smithies', ptPl: 'Ferrarias', g: 'f' },
  'temple.golem': { en: 'Golem Works', pt: 'Oficina de Golem', enPl: 'Golem Works', ptPl: 'Oficinas de Golem', g: 'f', ge: 'm' },
  'temple.generator': { en: 'Generator', pt: 'Gerador', enPl: 'Generators', ptPl: 'Geradores' },
  'temple.alchemy': { en: 'Alchemy Lab', pt: 'Laboratório de Alquimia', enPl: 'Alchemy Labs', ptPl: 'Laboratórios de Alquimia' },
  'temple.thaumaturge': { en: 'Thaumaturge', pt: 'Taumaturgo', enPl: 'Thaumaturges', ptPl: 'Taumaturgos' },
  'temple.corruption': { en: 'Corruption Chamber', pt: 'Câmara de Corrupção', enPl: 'Corruption Chambers', ptPl: 'Câmaras de Corrupção', g: 'f' },
  'temple.sacrifice': { en: 'Sacrificial Chamber', pt: 'Câmara Sacrificial', enPl: 'Sacrificial Chambers', ptPl: 'Câmaras Sacrificiais', g: 'f' },
  'temple.spymaster': { en: 'Spymaster', pt: 'Mestre-espião', enPl: 'Spymasters', ptPl: 'Mestres-espião' },
  'temple.synth': { en: 'Synthflesh Lab', pt: 'Laboratório da Carne Sintética', enPl: 'Synthflesh Labs', ptPl: 'Laboratórios da Carne Sintética' },
  'temple.surgeon': { en: 'Flesh Surgeon', pt: 'Cirurgião de Carne', enPl: 'Flesh Surgeons', ptPl: 'Cirurgiões de Carne' },
  'temple.vault': { en: 'Treasure Vault', pt: 'Cofre do Tesouro', enPl: 'Treasure Vaults', ptPl: 'Cofres do Tesouro' },
  'temple.legion': { en: 'Legion Barracks', pt: 'Quartel da Legião', enPl: 'Legion Barracks', ptPl: 'Quartéis da Legião' },
  'temple.transcendent': { en: 'Transcendent Barracks', pt: 'Quartel da Transcendência', enPl: 'Transcendent Barracks', ptPl: 'Quartéis da Transcendência' },
  'temple.architect': { en: "Architect's Chamber", pt: 'Câmara do Arquiteto', g: 'f' },
  'temple.boss': { en: 'Architect', pt: 'Arquiteto' },
  'temple.access': { en: 'Royal Access Chamber', pt: 'Câmara de Acesso Real', g: 'f' },
  'temple.reward': { en: 'Currency Vault', pt: 'Cofre de Moedas' },
  'temple.gems': { en: 'Lineage Gems Vault', pt: 'Cofre de Gemas de Origem' },
  'temple.augments': { en: 'Augments Vault', pt: 'Cofre de Aprimoramentos' },
  'temple.tablets': { en: 'Tablets Vault', pt: 'Cofre de Tábuas' },
  'temple.uniques': { en: 'Uniques Vault', pt: 'Cofre de Itens Únicos' },
  'temple.extraction': { en: 'Extraction Chamber', pt: 'Câmara de Extração', g: 'f' },
  'temple.Water': { en: 'Terraforming Research: Water', pt: 'Pesquisa sobre terraformação: água', g: 'f' },
  'temple.Mountain': { en: 'Terraforming Research: Mountain', pt: 'Pesquisa sobre terraformação: montanha', g: 'f' },
  'temple.Grass': { en: 'Terraforming Research: Grass', pt: 'Pesquisa sobre terraformação: relva', g: 'f' },
  'temple.Forest': { en: 'Terraforming Research: Forest', pt: 'Pesquisa sobre terraformação: floresta', g: 'f' },
  'temple.Swamp': { en: 'Terraforming Research: Swamp', pt: 'Pesquisa sobre terraformação: pântano', g: 'f' },
  'temple.Desert': { en: 'Terraforming Research: Desert', pt: 'Pesquisa sobre terraformação: deserto', g: 'f' },
  'temple.infuser': { en: 'Vaal Infuser', pt: 'Infusor Vaal', enPl: 'Vaal Infusers', ptPl: 'Infusores Vaal' },
  'craft.fluxes': { en: 'Fluxes', pt: 'Fluxos' },
  'craft.augments': { en: 'Augments', pt: 'Soquetes' },
  'craft.omens': { en: 'Omens', pt: 'Presságios' },
  'craft.sockets': { en: 'Sockets', pt: 'Soquetes' },
  'craft.essence': { en: 'Essence', pt: 'Essência' },
  'craft.desecrated': { en: 'Desecrated', pt: 'Profanado' },
  'craft.desecratedPl': { en: 'Desecrated', pt: 'Profanados' },
  'craft.otherworldly': { en: 'Otherworldly', pt: 'Otherworldly' },
  instill: { en: 'Instill', pt: 'Imbuir' },
  instilled: { en: 'Instilled Modifier', pt: 'Modificador Imbuído' },
};

const ARTICLES: Record<string, [string, string, string, string]> = {
  // [masc. singular, fem. singular, masc. plural, fem. plural]
  o: ['o', 'a', 'os', 'as'],
  um: ['um', 'uma', 'uns', 'umas'],
  do: ['do', 'da', 'dos', 'das'],
  no: ['no', 'na', 'nos', 'nas'],
  ao: ['ao', 'à', 'aos', 'às'],
  pelo: ['pelo', 'pela', 'pelos', 'pelas'],
};

const plural = (w: string) => (w.endsWith('s') ? w : w + 's');

function gameTermText(key: string, mode: 'en' | 'pt', uiLang: 'pt-BR' | 'en', forms: string[] = []): string {
  const t = GAME_TERMS[key];
  if (!t) return key;
  const pl = forms.includes('pl');
  const fem = forms.includes('f');
  let word: string;
  if (mode === 'pt') word = pl ? ((fem ? t.ptFPl : undefined) ?? t.ptPl ?? plural(t.pt)) : fem ? (t.ptF ?? t.pt) : t.pt;
  else word = pl ? (t.enPl ?? plural(t.en)) : t.en;
  // 'l': lowercase mid-sentence (in game Portuguese; in English only when the interface is in English too).
  if (forms.includes('l') && (mode === 'pt' || uiLang === 'en')) word = word.toLowerCase();
  const up = forms.includes('u');
  const cap = (w: string) => (up ? w.charAt(0).toUpperCase() + w.slice(1) : w);
  const art = uiLang === 'pt-BR' ? forms.find((f) => Object.hasOwn(ARTICLES, f)) : undefined;
  if (!art) return cap(word);
  const gender = mode === 'pt' ? (fem ? 'f' : (t.g ?? 'm')) : (t.ge ?? t.g ?? 'm');
  return `${cap(ARTICLES[art][(pl ? 2 : 0) + (gender === 'f' ? 1 : 0)])} ${word}`;
}

export function resolveGameMarkers(text: string, mode: 'en' | 'pt', uiLang: 'pt-BR' | 'en', itemName: (en: string) => string): string {
  if (!text.includes('{g:') && !text.includes('{n:')) return text;
  return text
    .replace(/\{g:([A-Za-z0-9_.]+)((?::[a-z]+)*)\}/g, (_m, key: string, f: string) => gameTermText(key, mode, uiLang, f ? f.slice(1).split(':') : []))
    .replace(/\{n:([^}]+)\}/g, (_m, name: string) => itemName(name));
}
