// Tells the class of the item in the Well by its picture, among the classes its options allow.
import type { RewardsScanSlot } from '../../../../ipc/types';
import type { ClassFit } from './well-match';

// Pixels per inventory cell when comparing.
const CELL = 12;
// The slot picture is SLOT_CELLS wide in inventory cells (see SLOT and GRID in main/src/rewards-scan/scan-parse.cjs).
const SLOT_CELLS = 0.12 / 0.0488;
// Base art comes in two sizes per cell.
const ART_CELLS = [106, 78];
const SLOT_COLOUR = [0, 0, 40];
// Real captures: the right bow scored 0.86 and the next class 0.56; a helmet hidden by its sockets topped at 0.62.
const MIN_SCORE = 0.75;
const MIN_LEAD = 0.08;

const cellsOf = (w: number, h: number): [number, number] => {
  const side = ART_CELLS.find((s) => w % s <= 4 && h % s <= 8) ?? ART_CELLS[0];
  return [Math.min(2, Math.max(1, Math.round(w / side))), Math.min(4, Math.max(1, Math.round(h / side)))];
};

function pixels(draw: (g: OffscreenCanvasRenderingContext2D) => void, w: number, h: number): Uint8ClampedArray | null {
  const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.imageSmoothingQuality = 'high';
  draw(g);
  return g.getImageData(0, 0, w, h).data;
}

function slotImage(slot: RewardsScanSlot): OffscreenCanvas | null {
  if (slot.bgra.length !== slot.w * slot.h * 4) return null;
  const c = new OffscreenCanvas(slot.w, slot.h);
  const rgba = new Uint8ClampedArray(slot.bgra.length);
  for (let i = 0; i < rgba.length; i += 4) rgba.set([slot.bgra[i + 2], slot.bgra[i + 1], slot.bgra[i], 255], i);
  c.getContext('2d')?.putImageData(new ImageData(rgba, slot.w, slot.h), 0, 0);
  return c;
}

export function correlation(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i] / n;
    mb += b[i] / n;
  }
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) {
    ab += (a[i] - ma) * (b[i] - mb);
    aa += (a[i] - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  }
  return aa && bb ? ab / Math.sqrt(aa * bb) : -1;
}

const rgb = (px: Uint8ClampedArray): number[] => Array.from(px).filter((_, i) => i % 4 !== 3);

async function artScore(url: string, slot: OffscreenCanvas): Promise<number> {
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    return -1;
  }
  const [cw, ch] = cellsOf(img.naturalWidth, img.naturalHeight);
  const w = cw * CELL;
  const h = ch * CELL;
  const cell = slot.width / SLOT_CELLS;
  const art = pixels((g) => {
    g.fillStyle = `rgb(${SLOT_COLOUR.join(' ')})`;
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
  }, w, h);
  const seen = pixels((g) => g.drawImage(slot, (slot.width - cw * cell) / 2, (slot.height - ch * cell) / 2, cw * cell, ch * cell, 0, 0, w, h), w, h);
  return art && seen ? correlation(rgb(art), rgb(seen)) : -1;
}

// The class whose base art clearly matches; otherwise the list as it came.
export async function narrowByArt(fits: ClassFit[], slot: RewardsScanSlot | null | undefined): Promise<ClassFit[]> {
  const picture = slot ? slotImage(slot) : null;
  if (!picture) return fits;
  const scored = await Promise.all(fits.map(async (fit) => ({ fit, score: Math.max(-1, ...(await Promise.all(fit.art.map((u) => artScore(u, picture))))) })));
  const [first, second] = scored.sort((a, b) => b.score - a.score);
  return first && first.score >= MIN_SCORE && first.score - (second?.score ?? -1) >= MIN_LEAD ? [first.fit] : fits;
}
