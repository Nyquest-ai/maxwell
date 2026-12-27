'use strict';
// Automatic update checks (0.92). Maxwell keeps running in the notification area
// for days, so one check per launch is not enough: check shortly after the start,
// then every hour (0.94.1; 6 hours before), and when the window comes to the front
// if the last check is at least 15 minutes old, while automatic checks are on.
// A newer version is pushed to the window, which shows the Update pill.
const FIRST = 15000, EVERY = 3600000, GAP = 15 * 60000;

function startChecks({ host, alive = () => true, first = FIRST, every = EVERY, gap = GAP, now = Date.now, timers = { setTimeout, setInterval, clearTimeout, clearInterval } }) {
  let busy = false, shown = '', last = 0;
  async function check() {
    if (busy || !alive() || !require('./updater.cjs').settings(host.db.prefs).auto) return;
    // Never while an update is downloading or installing.
    if (host.updating || host.update?.ready) return;
    busy = true;
    last = now();
    try {
      const found = await host.command('updateCheck');
      const version = found?.found?.newer ? found.found.version : '';
      if (alive() && version !== shown) { shown = version; host.push('update', version ? { version } : null); }
    } catch {} finally { busy = false; }
  }
  // The window came to the front (opened from the tray, or switched to): check if it has been a while.
  function soon() { if (last && now() - last >= gap) return check(); }
  const start = timers.setTimeout(check, first);
  const repeat = timers.setInterval(check, every);
  return { check, soon, stop() { timers.clearTimeout(start); timers.clearInterval(repeat); } };
}

module.exports = { FIRST, EVERY, GAP, startChecks };
