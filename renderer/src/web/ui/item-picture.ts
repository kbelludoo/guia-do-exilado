// Height over width from which an item is shown closer (medal.item-picture).
const TALL = 1.8;

export function isTall(ev: Event): boolean {
  const img = ev.target as HTMLImageElement;
  return img.naturalHeight >= img.naturalWidth * TALL;
}
