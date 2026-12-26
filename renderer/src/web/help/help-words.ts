// Words players type that are in no title or text, in both languages: the interface may be in one and the player think in the other.
export const SCREEN_WORDS: Readonly<Record<string, string>> = {
  '/templo': 'templo atziri architect smithy smithies layout',
  '/upgrader': 'comparador comparar compare comparator',
  '/servicos?tab=services': 'serviços services boost carry mercado market vouch',
  '/economia': 'cotações rates flip gamble conversor converter ritual omen presságio',
  '/patrimonio': 'stash tracker baú patrimônio profit lucro',
  '/meu-personagem': 'pob path of building character',
  '/ferramentas?tab=anoints': 'instill imbuir emoção emoções emotion emotions anoint unção',
  '/ferramentas?tab=craft': 'simulador simulator crafting',
};

export const KEY_WORDS: Readonly<Record<string, string>> = {
  whiteboard: 'lousa whiteboard desenhar draw',
  pobCompare: 'comparador comparar compare comparator',
};

export const FLOW_WORDS: Readonly<Record<string, string>> = {
  freeze: 'travou travando trava piscando lag fps crash freeze froze stutter',
  windows: 'smartscreen antivírus antivirus defender instalar install',
};
