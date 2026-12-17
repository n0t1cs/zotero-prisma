/* Update-without-restart test, run by test/integration/update.sh inside a headless Zotero.
 * Installs an "old" build, opens the review window, then installs the "new" build over it (same
 * add-on ID, as an auto-update does) and opens the window again. Each build's review.css sets
 * --zp-build; the second window must show "new". Zotero caches chrome:// stylesheets by URL for the
 * whole session, so this catches a chrome address that does not change between versions. */
/* global Zotero, Services, IOUtils, ChromeUtils */
"use strict";

const OUT = "@OUT@";
const OLD_XPI = "@OLD@";
const NEW_XPI = "@NEW@";
const result = { windows: [] };

function install() {}
function uninstall() {}
function shutdown() {}

function startup() {
  run()
    .catch((e) => { result.fatal = `${e}\n${e.stack}`; })
    .finally(async () => {
      await IOUtils.writeUTF8(OUT, JSON.stringify(result, null, 2));
      setTimeout(() => Services.startup.quit(Services.startup.eForceQuit), 500);
    });
}

const delay = (ms) => Zotero.Promise.delay(ms);

async function waitFor(fn, ms, what) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    try { const v = fn(); if (v) return v; } catch (e) {}
    await delay(100);
  }
  throw new Error(`timeout: ${what}`);
}

async function installXPI(path) {
  const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
  const inst = await AddonManager.getInstallForFile(Zotero.File.pathToFile(path));
  const addon = await new Promise((resolve, reject) => {
    inst.addListener({
      onInstallEnded: (i, a) => resolve(a),
      onInstallFailed: (i) => reject(new Error(`install failed (${i.error})`)),
    });
    inst.install();
  });
  await waitFor(() => Zotero.PrismaPipeline && Zotero.PrismaPipeline.version === addon.version, 15000, `plugin ${addon.version} started`);
  return addon;
}

async function openAndProbe(collection) {
  const rw = Zotero.PrismaPipeline.openReview(Zotero.getMainWindow(), Zotero.Libraries.userLibraryID, collection.key);
  await waitFor(() => rw.document && rw.document.readyState === "complete" && rw.document.querySelector("#main").childElementCount, 15000, "review window");
  await delay(300);
  const icon = rw.document.querySelector("svg.icon");
  result.windows.push({
    plugin: Zotero.PrismaPipeline.version,
    url: rw.location.href,
    build: rw.getComputedStyle(rw.document.documentElement).getPropertyValue("--zp-build").trim().replace(/"/g, ""),
    iconWidth: icon ? Math.round(icon.getBoundingClientRect().width) : null,
  });
  rw.close();
  await delay(300);
}

async function run() {
  await Zotero.uiReadyPromise;
  result.zoteroVersion = Zotero.version;
  const collection = new Zotero.Collection();
  collection.libraryID = Zotero.Libraries.userLibraryID;
  collection.name = "Update test";
  await collection.saveTx();
  await installXPI(OLD_XPI);
  await openAndProbe(collection);
  await installXPI(NEW_XPI);
  await openAndProbe(collection);
}
