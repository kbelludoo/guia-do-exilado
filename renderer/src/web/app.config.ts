import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { ActivatedRouteSnapshot, provideRouter, withHashLocation, withViewTransitions } from '@angular/router';
import { routes } from './app.routes';
import { bridge } from './background/bridge';
import { ConfigService } from './background/config.service';
import { CampaignCharactersService } from './leveling/campaign-characters.service';
import { DataService } from './background/data.service';
import { GuideEngine } from './leveling/guide-engine.service';
import { LogWatcherService } from './background/log-watcher.service';
import { ObsAppViewService } from './background/obs-app-view.service';
import { PersistedStateService } from './leveling/persisted-state.service';
import { TimerService } from './leveling/timer.service';
import { UpdateService } from './background/update.service';
import { sameScreen } from './shell/nav-groups';
import { MotionService } from './ui/motion.service';

// Overlay windows only display data and must skip the full start: it would run twice, and in OBS it breaks the page.
const isHudWindow = () => /^#\/(hud|item|compare|macros|price|widget|regex-quick|layouts|gems|tree|whiteboard|stash-prices|runes|follow|notice|live-card|castles-card|trade-requests-card|rewards)\b/.test(location.hash);

function screenOf(root: ActivatedRouteSnapshot) {
  let leaf = root;
  while (leaf.firstChild) leaf = leaf.firstChild;
  const path = '/' + leaf.pathFromRoot.flatMap((r) => r.url.map((s) => s.path)).join('/');
  return { route: leaf.routeConfig, path, tab: leaf.queryParamMap.get('tab') };
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withHashLocation(),
      withViewTransitions({
        skipInitialTransition: true,
        // Main window only, never with animations off, and not for a tab inside a screen: the page takes no clicks while it plays.
        onViewTransitionCreated: ({ transition, from, to }) => {
          const off = inject(MotionService).level() === 'off' || sameScreen(screenOf(from), screenOf(to));
          if (!off && document.documentElement.classList.contains('app-main')) return;
          // Skipping rejects these promises; nothing waits on them.
          transition.ready.catch(() => undefined);
          transition.finished.catch(() => undefined);
          transition.skipTransition();
        },
      }),
    ),
    provideAppInitializer(async () => {
      const data = inject(DataService);
      const config = inject(ConfigService);
      const state = inject(PersistedStateService);
      const guide = inject(GuideEngine);
      const timer = inject(TimerService);
      const characters = inject(CampaignCharactersService);
      const log = inject(LogWatcherService);
      const updates = inject(UpdateService);
      const obsView = inject(ObsAppViewService);
      await Promise.all([data.load(), config.load(!isHudWindow() || !bridge.isElectron)]);
      // Only the app has sensitive fields (Settings), so only it hides what is typed in OBS.
      obsView.start(!isHudWindow());
      if (isHudWindow()) return;
      await state.load();
      guide.init();
      timer.init();
      log.start();
      characters.init();
      updates.start();
    }),
  ],
};
