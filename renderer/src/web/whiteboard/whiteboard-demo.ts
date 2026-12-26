import type { ExiladoWhiteboardApi, WhiteboardKey, WhiteboardMode } from '../../../../ipc/types';

// Browser test (#/whiteboard): the page's own keys stand in for the ones the app reads from the game.
export function demoWhiteboardApi(): ExiladoWhiteboardApi {
  const modes = new Set<(m: WhiteboardMode) => void>();
  const emit = (play: boolean) => modes.forEach((cb) => cb({ play }));
  return {
    onShow: (cb) => {
      const t = setTimeout(() => cb({ play: false }), 0);
      return () => clearTimeout(t);
    },
    onMode: (cb) => {
      modes.add(cb);
      const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && cb({ play: true });
      window.addEventListener('keydown', esc);
      return () => (modes.delete(cb), window.removeEventListener('keydown', esc));
    },
    onKey: (cb) => {
      const fn = (ev: KeyboardEvent) => {
        if (!ev.ctrlKey) return;
        const k: WhiteboardKey | null = ev.key.toLowerCase() === 'z' ? 'undo' : ev.key.toLowerCase() === 'y' ? 'redo' : null;
        if (k) cb(k);
      };
      window.addEventListener('keydown', fn);
      return () => window.removeEventListener('keydown', fn);
    },
    setMode: (play) => emit(play),
    setRects: () => {},
    savePrefs: () => {},
    resetPosition: () => {},
    savePng: async (dataUrl) => {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = 'whiteboard.png';
      a.click();
      return { ok: true, name: 'whiteboard.png' };
    },
    close: () => {},
  };
}
