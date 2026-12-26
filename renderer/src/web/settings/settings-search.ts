// Works on the drawn page, so new rows are found without registering them.

function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const HIT = 'sr-hit';
const HIDE = 'sr-hide';
// Only the label is compared (select values would match almost anything).
const ROW = '.set-row';
const ROW_TEXT = '.set-label';
const BLOCK = '.ov-block';
const BLOCK_TITLE = '.ov-title';
// Kept so a matching row still shows which overlay it belongs to.
const KEEP = '.ov-head';

function matches(el: Element | null, words: string[]): boolean {
  if (!el) return false;
  const text = normalizeSearch(el.textContent ?? '');
  return words.every((w) => text.includes(w));
}

function prune(root: Element): void {
  for (const child of Array.from(root.children)) {
    if (child.classList.contains(HIT)) continue;
    if (child.querySelector(`.${HIT}`)) prune(child);
    else if (!child.matches(KEEP)) child.classList.add(HIDE);
  }
}

export function applySettingsFilter(body: HTMLElement, query: string): number {
  const words = normalizeSearch(query).split(' ').filter(Boolean);
  let shown = 0;
  for (const sec of Array.from(body.querySelectorAll<HTMLElement>('[data-sr-sec]'))) {
    sec.querySelectorAll(`.${HIT}, .${HIDE}`).forEach((el) => el.classList.remove(HIT, HIDE));
    sec.classList.remove(HIDE);
    const content = sec.querySelector<HTMLElement>('[data-sr-content]');
    if (!content) continue;
    // Pages of plain text (Support, Community) have no rows: they show whole.
    if (matches(sec.querySelector('[data-sr-name]'), words) || (!content.querySelector(ROW) && matches(content, words))) {
      shown++;
      continue;
    }
    for (const block of Array.from(content.querySelectorAll(BLOCK))) {
      if (matches(block.querySelector(BLOCK_TITLE), words)) block.classList.add(HIT);
    }
    for (const row of Array.from(content.querySelectorAll(ROW))) {
      if (row.closest(`.${HIT}`)) continue;
      if (matches(row.querySelector(ROW_TEXT) ?? row, words)) row.classList.add(HIT);
    }
    if (content.querySelector(`.${HIT}`)) {
      prune(content);
      shown++;
    } else {
      sec.classList.add(HIDE);
    }
  }
  return shown;
}
