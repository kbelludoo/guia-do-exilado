'use strict';

// Electron only quits with every window closed: one created while quitting (an overlay's timer, a page's message) kept the app running unseen.
function installQuitGuard(app, isQuitting) {
  app.on('browser-window-created', (_e, win) => {
    if (!isQuitting()) return;
    // After the caller is done with it: destroyed right here, its next line would throw.
    setImmediate(() => {
      if (!win.isDestroyed()) win.destroy();
    });
  });
}

module.exports = { installQuitGuard };
