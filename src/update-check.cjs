'use strict';
// Automatic update checks (0.92). Maxwell keeps running in the notification area
// for days, so one check per launch is not enough: check shortly after the start,
// then every few hours, while "Check for updates when Maxwell starts" is on.
// A newer version is pushed to the window, which shows the Update pill.
const FIRST = 15000, EVERY = 6 * 3600000;

function startChecks({ host, alive = () => true, first = FIRST, every = EVERY, timers = { setTimeout, setInterval, clearTimeout, clearInterval } }) {
  let busy = false, shown = '';
  async function check() {
    if (busy || !alive() || !require('./updater.cjs').settings(host.db.prefs).auto) return;
    // Never while an update is downloading or installing.
    if (host.updating || host.update?.ready) return;
    busy = true;
    try {
      const found = await host.command('updateCheck');
      const version = found?.found?.newer ? found.found.version : '';
      if (alive() && version !== shown) { shown = version; host.push('update', version ? { version } : null); }
    } catch {} finally { busy = false; }
  }
  const start = timers.setTimeout(check, first);
  const repeat = timers.setInterval(check, every);
  return { check, stop() { timers.clearTimeout(start); timers.clearInterval(repeat); } };
}

module.exports = { FIRST, EVERY, startChecks };
