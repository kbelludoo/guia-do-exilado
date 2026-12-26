import { inject, signal, type Signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';

const RESTORED_MS = 1800;

export interface WhiteboardSettingsActions {
  restored: Signal<boolean>;
  setEnabled(ev: Event): void;
  resetPosition(): void;
}

// Call in an injection context. The toolbar place belongs to the main process, so it is reset there.
export function whiteboardSettingsActions(): WhiteboardSettingsActions {
  const cfg = inject(ConfigService);
  const restored = signal(false);
  return {
    restored,
    setEnabled: (ev) => void cfg.patch('whiteboard', { enabled: (ev.target as HTMLInputElement).checked }),
    resetPosition: () => {
      bridge.whiteboard.resetPosition();
      restored.set(true);
      setTimeout(() => restored.set(false), RESTORED_MS);
    },
  };
}
