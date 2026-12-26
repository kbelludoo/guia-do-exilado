export type Section = 'interface' | 'game' | 'hotkeys' | 'campaign' | 'regex' | 'price' | 'obs' | 'version' | 'about' | 'support' | 'community';

export const SECTIONS: { id: Section; icon: string }[] = [
  { id: 'interface', icon: 'layers' },
  { id: 'game', icon: 'gamepad' },
  { id: 'hotkeys', icon: 'keyboard' },
  { id: 'campaign', icon: 'route' },
  { id: 'regex', icon: 'code' },
  { id: 'price', icon: 'diamond' },
  { id: 'obs', icon: 'broadcast' },
  { id: 'version', icon: 'download' },
  { id: 'about', icon: 'info' },
];

// Old section ids (links and the remembered section) still work.
function sectionAlias(id: string | null | undefined): Section | null {
  if (!id) return null;
  if (id === 'pob') return 'game';
  if (id === 'appearance' || id === 'overlays' || id === 'behavior') return 'interface';
  return id as Section;
}

export const SUPPORT_SECTION: { id: Section; icon: string } = { id: 'support', icon: 'coffee' };
export const COMMUNITY_SECTION: { id: Section; icon: string } = { id: 'community', icon: 'users' };

// The section a link or the remembered id opens; null when there is none with that name.
export function knownSection(id: string | null | undefined): Section | null {
  const s = sectionAlias(id);
  return s && [...SECTIONS, SUPPORT_SECTION, COMMUNITY_SECTION].some((x) => x.id === s) ? s : null;
}
