import type { RoomId } from './temple-types';

type Name = readonly [en: string, pt: string];

// Official room names per tier (index 0 = tier I), from PoE2DB.
export const TIER_NAMES: Readonly<Partial<Record<RoomId, readonly (Name | null)[]>>> = {
  garrison: [['Guardhouse', 'Caserna'], ['Barracks', 'Quartel'], ['Hall of War', 'Salão da Guerra'], ['Warrior Assembly', 'Conclave dos Guerreiros']],
  commander: [["Commander's Chamber", 'Câmara do Comandante'], ["Commander's Hall", 'Salão do Comandante'], ["Commander's Headquarters", 'Quartel do Comandante'], ["Commander's Station", 'Estação do Comandante']],
  armoury: [['Depot', 'Depósito'], ['Arsenal', 'Depósito de Armas'], ['Gallery', 'Galeria'], ['Royal Reserves', 'Reservas Régias']],
  smithy: [['Bronzeworks', 'Fundição de Bronze'], ['Chamber of Iron', 'Câmara de Ferro'], ['Golden Forge', 'Forja de Ouro'], ['Immaculate Forge', 'Forja Imaculada']],
  generator: [['Dynamo', 'Dínamo'], ['Shrine of Empowerment', 'Altar de Fortalecimento'], ['Solar Nexus', 'Nexus Solar'], ['Infinite Horizon', 'Horizonte Infinito']],
  spymaster: [["Spymaster's Study", 'Escritório do Mestre-espião'], ['Hall of Shadows', 'Salão das Sombras'], ['Omnipresent Panopticon', 'Panóptico Onipresente'], ['Espionage Core', 'Centro de Espionagem']],
  legion: [null, ["Viper's Loyals", 'Leais da Víbora'], ['Elite Legion', 'Legião de Elite'], ['Unmatched Legionnaires', 'Legionários Imbatíveis']],
  synth: [['Prosthetic Research', 'Pesquisa Protética'], ['Synthflesh Sanctum', 'Santuário da Carne Sintética'], ['Crucible of Transcendence', 'Calvário da Transcendência'], ['Supremacy of Function', 'Primazia da Função']],
  surgeon: [["Surgeon's Ward", 'Salvaguarda do Cirurgião'], ["Surgeon's Theatre", 'Câmara do Cirurgião'], ["Surgeon's Symphony", 'Sinfonia do Cirurgião'], ['Surgical Glory', 'Glória Cirúrgica']],
  transcendent: [null, ['Steelflesh Quarters', 'Alojamentos dos Carnecerados'], ['Collective Legion', 'Legião Coletiva'], ['Chamber of the Perfected', 'Câmara dos Aperfeiçoados']],
  alchemy: [['Chamber of Souls', 'Câmara das Almas'], ['Core Machinarium', 'Maquinário Principal'], ['Grand Phylactory', 'Filactério Maior'], ['Decorous Phylactory', 'Filactério Decoroso']],
  thaumaturge: [["Thaumaturge's Laboratory", 'Laboratório do Taumaturgo'], ["Thaumaturge's Cuttery", 'Cutelaria do Taumaturgo'], ["Thaumaturge's Cathedral", 'Catedral do Taumaturgo'], ["Thaumaturge's Culmination", 'Auge do Taumaturgo']],
  golem: [['Workshop', 'Oficina'], ['Automaton Lab', 'Laboratório de Autômatos'], ['Stone Legion', 'Legião de Pedra'], ['Precision of Science', 'Precisão da Ciência']],
  corruption: [['Crimson Hall', 'Salão Carmesim'], ['Catalyst of Corruption', 'Catalisador de Corrupção'], ['Locus of Corruption', 'Núcleo da Corrupção'], ['Rapture of Corruption', 'Arroubo de Corrupção']],
  vault: [['Sealed Vault', 'Cofre Selado']],
  sacrifice: [['Altar of Sacrifice', 'Altar Sacrificial'], ['Hall of Offerings', 'Salão das Oferendas'], ['Apex of Oblation', 'Ápice da Oferenda'], ['Empyrean of Blood', 'Empyreano de Sangue']],
  reward: [["Kishara's Vault", 'Cofre de Kishara']],
  gems: [['Vault of Reverence', 'Cofre da Reverência']],
  augments: [["Jiquani's Vault", 'Cofre de Jiquani']],
  tablets: [['Tablet Research Vault', 'Cofre de Pesquisa de Tábuas']],
  uniques: [['Ancient Reliquary Vault', 'Cofre do Relicário Antigo']],
};
