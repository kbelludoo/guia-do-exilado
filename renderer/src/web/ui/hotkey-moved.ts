import type { I18n } from '../i18n/i18n';
import { keyLabel } from './key-label';

export const MOVED_NOTE_MS = 8000;

export const movedTexts = (i18n: I18n, moved: readonly { id: string; key: string }[]): string[] =>
  moved.map((m) => i18n.t(m.key ? 'help.hk.movedTo' : 'help.hk.movedNone', { what: i18n.t('help.hk.' + m.id), key: keyLabel(m.key) }));
