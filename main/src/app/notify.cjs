'use strict';
const { Notification } = require('electron');

// Windows notices that never report close (left in the Action Center) must not pile up.
const MAX_LIVE = 20;
// A Notification that is garbage collected loses its click handler.
const live = new Set();

function notify(options, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification(options);
  live.add(n);
  if (live.size > MAX_LIVE) live.delete(live.values().next().value);
  const forget = () => live.delete(n);
  n.on('click', () => {
    forget();
    onClick();
  });
  n.on('close', forget);
  n.on('failed', forget);
  n.show();
}

module.exports = { notify };
