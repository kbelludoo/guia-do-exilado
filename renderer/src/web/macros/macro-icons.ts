import type { ChatMacro } from '../background/models';

export const MACRO_ICONS = ['house', 'logout', 'bellOff', 'moon', 'timer', 'skull', 'chat', 'star', 'sword', 'heart', 'gem', 'compass'] as const;

// A chat command needs something after the slash ("/" alone sends nothing useful).
export function isMacroCommand(command: string): boolean {
  return /^\/\S/.test(command.trim());
}

// /hideout followed by a name goes to someone else's hideout.
export function isVisitMacro(command: string): boolean {
  return /^\/hideout\s+\S/i.test(command.trim());
}

export function macroIcon(m: Pick<ChatMacro, 'command' | 'icon'>): string {
  if (isVisitMacro(m.command || '')) return 'house';
  if (m.icon) return m.icon;
  const c = (m.command || '').trim().toLowerCase();
  if (/^\/hideout/.test(c)) return 'house';
  if (/^\/(exit|kick|logout)/.test(c)) return 'logout';
  if (/^\/dnd/.test(c)) return 'bellOff';
  if (/^\/afk/.test(c)) return 'moon';
  if (/^\/(played|age)/.test(c)) return 'timer';
  if (/^\/deaths?/.test(c)) return 'skull';
  return 'chat';
}
