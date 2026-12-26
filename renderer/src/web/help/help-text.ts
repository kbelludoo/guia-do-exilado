import type { HelpBlock } from './help-types';

export interface Seg {
  t: string;
  kind: 'text' | 'b' | 'key' | 'hk';
}

// Splits **bold**, [[k:Key]] and [[hk:hotkeyId]] into pieces the template can draw.
export function helpSegments(text: string): Seg[] {
  const out: Seg[] = [];
  for (const part of text.split(/(\[\[(?:k|hk):[^\]]+\]\])/)) {
    const m = /^\[\[(k|hk):([^\]]+)\]\]$/.exec(part);
    if (m) {
      out.push({ t: m[2], kind: m[1] === 'k' ? 'key' : 'hk' });
      continue;
    }
    part.split('**').forEach((t, i) => t && out.push({ t, kind: i % 2 === 1 ? 'b' : 'text' }));
  }
  return out;
}

export function blockText(b: HelpBlock): string {
  switch (b.t) {
    case 'p':
    case 'h':
    case 'tip':
      return b.text;
    case 'steps':
    case 'list':
      return b.items.join(' ');
    case 'keys':
      return b.rows.map((r) => r.text).join(' ');
    case 'demo':
      return b.caption;
    default:
      return '';
  }
}

export const plain = (text: string, hotkey: (id: string) => string): string =>
  text.replace(/\*\*/g, '').replace(/\[\[(k|hk):([^\]]+)\]\]/g, (_, kind: string, v: string) => (kind === 'hk' ? hotkey(v) : v));

