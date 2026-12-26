export interface PointAt {
  x: number;
  y: number;
  at: number;
}

// Faster than anyone reacts: the click was aimed at the old list, even with the mouse moving.
const REACT_MS = 150;
const SETTLE_MS = 600;
const SETTLE_PX = 8;

// A list that slides can put a button under a still mouse: a click aimed at what was there must not send anything.
export function clickMeant(slid: PointAt | null, click: PointAt): boolean {
  if (!slid) return true;
  const passed = click.at - slid.at;
  if (passed < REACT_MS) return false;
  return passed >= SETTLE_MS || Math.hypot(click.x - slid.x, click.y - slid.y) >= SETTLE_PX;
}

export class ClickGuard {
  // Screen px: the window itself moves when the card grows near the edge of the screen.
  private mouse = { x: 0, y: 0 };
  private slid: PointAt | null = null;
  // Native listener: a template one would check the card on every move.
  private readonly onMove = (e: MouseEvent) => (this.mouse = { x: e.screenX, y: e.screenY });

  constructor() {
    window.addEventListener('mousemove', this.onMove, { passive: true });
  }

  slide(): void {
    this.slid = { ...this.mouse, at: Date.now() };
  }

  meant(e: MouseEvent): boolean {
    return clickMeant(this.slid, { x: e.screenX, y: e.screenY, at: Date.now() });
  }

  stop(): void {
    window.removeEventListener('mousemove', this.onMove);
  }
}
