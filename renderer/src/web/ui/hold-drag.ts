// Follows a held left button until it is let go; the main process moves the window. Returns how to stop listening.
export function holdDrag(onEnd: () => void): () => void {
  // A release the page did not see also ends the drag.
  const onMove = (m: MouseEvent) => {
    if ((m.buttons & 1) === 0) end();
  };
  const stop = () => {
    window.removeEventListener('mouseup', end, true);
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('blur', end);
  };
  const end = () => {
    stop();
    onEnd();
  };
  window.addEventListener('mouseup', end, true);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('blur', end);
  return stop;
}

// Left button on the bar itself, not on something clickable inside it.
export function startsDrag(e: MouseEvent): boolean {
  const t = e.target as HTMLElement | null;
  return e.button === 0 && !t?.closest('button, input, a, select, textarea');
}
