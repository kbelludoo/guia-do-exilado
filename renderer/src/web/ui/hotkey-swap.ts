// Pure (scripts/test-hotkey-swap.mjs).
export type HotkeyMap = Readonly<Record<string, string>>;

// Keys read inside an open overlay only clash with keys of the same overlay; the rest clash with each other.
export function hotkeyGroup(name: string): string {
  if (name.startsWith('gemSet')) return 'gem';
  if (/^tree[A-Z]/.test(name)) return 'tree';
  return 'global';
}

// Same rules as the key capture: the Guide's hold key ends in a key main can read held; other global actions need a modifier unless F1-F24 or a nav key.
const HOLD_KEY = /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|Space|Tab|Enter|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Capslock|Escape|=|-)$/i;
const BARE_OK = /^(F([1-9]|1\d|2[0-4])|PageUp|PageDown|Home|End|Insert|Capslock)$/i;
function fitsAction(name: string, key: string): boolean {
  if (!key || hotkeyGroup(name) !== 'global') return true;
  if (name === 'guideHold') return HOLD_KEY.test(key.split('+').pop() ?? '');
  return key.includes('+') || BARE_OK.test(key);
}

// Giving a key that another action of the group already has swaps them: that action takes the old key of this one.
export function assignHotkey(hotkeys: HotkeyMap, name: string, key: string): Record<string, string> {
  const group = hotkeyGroup(name);
  const old = hotkeys[name] ?? '';
  const same = (v: string) => !!key && v.toLowerCase() === key.toLowerCase();
  const swapped = Object.entries(hotkeys)
    .filter(([k, v]) => k !== name && hotkeyGroup(k) === group && same(v))
    // Old configs may already repeat a key: only the first holder takes the old one, so no new repeat is made.
    // A key the other action could not take (the hold key's bare Escape, a combo for the hold key) leaves it empty.
    .map(([k], i) => [k, i === 0 && !same(old) && fitsAction(k, old) ? old : '']);
  return { ...Object.fromEntries(swapped), [name]: key };
}

// Several actions at once: each one swaps with what the previous ones left.
export function assignHotkeys(hotkeys: HotkeyMap, wanted: readonly (readonly [string, string])[]): Record<string, string> {
  return wanted.reduce<Record<string, string>>((all, [name, key]) => ({ ...all, ...assignHotkey(all, name, key) }), { ...hotkeys });
}

// The other actions a new key took over, for the "this key was used by…" note.
export function swappedActions(hotkeys: HotkeyMap, name: string, key: string): { id: string; key: string }[] {
  return movedActions(hotkeys, assignHotkey(hotkeys, name, key), [name]);
}

export function movedActions(before: HotkeyMap, after: HotkeyMap, own: readonly string[]): { id: string; key: string }[] {
  return Object.entries(after)
    .filter(([id, v]) => !own.includes(id) && v !== (before[id] ?? ''))
    .map(([id, v]) => ({ id, key: v }));
}
