'use strict';
const fs = require('node:fs');
const path = require('node:path');
const timers = require('node:timers/promises');

// On CI Chromium can lose the drawing surface or return an empty frame (1.2).
// Give it the same six tries as Preview and leave each retry in the smoke log.
const RETRY_DELAYS = Array(5).fill(300);

async function captureScreenshot(contents, name, delays = RETRY_DELAYS) {
  for (let retry = 0; ; retry++) {
    let failure;
    try {
      const image = await contents.capturePage();
      if (!image.isEmpty()) return image;
      failure = new Error('Empty screenshot for ' + name);
    } catch (error) {
      if (!/UnknownVizError|display surface not available/i.test(error)) throw error;
      failure = error;
    }
    if (retry === delays.length || contents.isDestroyed?.()) throw failure;
    console.log(`RETRY · screenshot ${name} (${retry + 1}/${delays.length}) in ${delays[retry]} ms after ${failure}`);
    contents.invalidate();
    await timers.setTimeout(delays[retry]);
  }
}

async function saveScreenshot(contents, file, delays) {
  const image = await captureScreenshot(contents, path.basename(file), delays);
  fs.writeFileSync(file, image.toPNG());
}

module.exports = { captureScreenshot, saveScreenshot };
