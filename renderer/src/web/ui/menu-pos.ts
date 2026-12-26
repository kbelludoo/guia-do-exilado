const MENU_GAP = 6;
const EDGE = 8;
const MIN_WIDTH_REM = 12;
// Five rows of the menu, used before it is measured.
const MENU_H_GUESS = 190;

export interface MenuPos {
  top: number | null;
  bottom: number | null;
  left: number;
  // Room left on the chosen side, so a short window scrolls the menu instead of cutting it.
  maxH: number;
}

export const NO_MENU_POS: MenuPos = { top: 0, bottom: null, left: 0, maxH: 0 };

export function menuLeft(button: DOMRect, width: number): number {
  return Math.max(EDGE, Math.min(button.right - width, window.innerWidth - width - EDGE));
}

// Fixed to the window like app-select: inside a scrolling column the menu was cut off by the edge and the fade mask.
export function menuPosFor(button: DOMRect): MenuPos {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize || '16');
  const above = button.top - MENU_GAP - EDGE;
  const below = window.innerHeight - button.bottom - MENU_GAP - EDGE;
  const up = below < MENU_H_GUESS && above > below;
  return {
    top: up ? null : button.bottom + MENU_GAP,
    bottom: up ? window.innerHeight - button.top + MENU_GAP : null,
    left: menuLeft(button, MIN_WIDTH_REM * rem),
    maxH: Math.max(0, up ? above : below),
  };
}
