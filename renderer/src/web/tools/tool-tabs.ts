// --- slot: anoints --- (add 'anoints' to Tab and TAB_IDS)
export type Tab = 'alarm' | 'notes' | 'macros' | 'craft' | 'anoints' | 'live' | 'wheel';
const TAB_IDS: Tab[] = ['macros', 'craft', 'anoints', 'live', 'alarm', 'notes', 'wheel'];

// No ?tab= is Macros, the same screen the side menu marks.
export const tabOf = (tab: string | null): Tab => (TAB_IDS.includes(tab as Tab) ? (tab as Tab) : 'macros');

export const staysOnMacros = (url: string, tab: string | null): boolean => /^\/ferramentas\b/.test(url) && tabOf(tab) === 'macros';
