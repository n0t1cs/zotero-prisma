/* PRISMA Review Pipeline — bootstrap (Zotero 10). */
/* global Zotero, Services, PrismaCore, createPrismaAdapter */
"use strict";

var PLUGIN_ID;
var ROOT_URI;
var chromeHandle = null;
var columnKey = null;
var menuIDs = [];
var Adapter = null;
var reviewCache = new Map(); // libraryID -> { at, reviews: [{ config, note }] }

const FTL = "zotero-prisma.ftl";
const WINDOW_TYPE = "zotero:prisma-review";
let REVIEW_URL = null; // set in startup(): the chrome package name carries the version

function log(msg) {
  Zotero.debug(`[PRISMA] ${msg}`);
}

function install() {}
function uninstall() {}

async function startup({ id, version, rootURI }) {
  PLUGIN_ID = id;
  ROOT_URI = rootURI;

  const aomStartup = Components.classes["@mozilla.org/addons/addon-manager-startup;1"]
    .getService(Components.interfaces.amIAddonManagerStartup);
  // One chrome package per version. Zotero caches chrome:// stylesheets by URL until it restarts, and
  // plugin updates are applied without a restart: with a fixed package name, an updated plugin would
  // render with the previous version's CSS. Content files use relative paths, never chrome://zotero-prisma.
  const chromePackage = "zotero-prisma-" + version.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  chromeHandle = aomStartup.registerChrome(Services.io.newURI(rootURI + "manifest.json"), [
    ["content", chromePackage, "content/"],
  ]);
  REVIEW_URL = `chrome://${chromePackage}/content/review.xhtml`;

  Services.scriptloader.loadSubScript(rootURI + "content/core.js");
  Services.scriptloader.loadSubScript(rootURI + "content/adapter.js");
  Adapter = createPrismaAdapter(Zotero, PrismaCore);

  Zotero.PrismaPipeline = {
    version,
    openReview,
    invalidate(libraryID) {
      if (libraryID == null) reviewCache.clear();
      else reviewCache.delete(libraryID);
    },
  };

  registerColumn();
  registerMenus();

  for (const win of Zotero.getMainWindows()) {
    if (win.ZoteroPane) onMainWindowLoad({ window: win });
  }
  // Warm the review cache so the item context submenu is available on first right-click.
  Zotero.uiReadyPromise.then(async () => {
    for (const lib of Zotero.Libraries.getAll()) {
      if (lib.libraryType === "feed") continue;
      try { await reviewsFor(lib.libraryID, 0); } catch (e) { Zotero.logError(e); }
    }
  });
  log(`started ${version}`);
}

function shutdown(data, reason) {
  if (reason === APP_SHUTDOWN) return;

  for (const win of Services.wm.getEnumerator(WINDOW_TYPE)) {
    try { win.close(); } catch (e) {}
  }
  for (const win of Zotero.getMainWindows()) onMainWindowUnload({ window: win });

  for (const id of menuIDs) {
    try { Zotero.MenuManager.unregisterMenu(id); } catch (e) {}
  }
  menuIDs = [];
  if (columnKey) {
    try { Zotero.ItemTreeManager.unregisterColumn(columnKey); } catch (e) {}
    columnKey = null;
  }
  delete Zotero.PrismaPipeline;
  reviewCache.clear();
  Adapter = null;

  if (chromeHandle) {
    chromeHandle.destruct();
    chromeHandle = null;
  }
}

function onMainWindowLoad({ window }) {
  window.MozXULElement.insertFTLIfNeeded(FTL);
}

function onMainWindowUnload({ window }) {
  const link = window.document.querySelector(`link[href="${FTL}"]`);
  if (link) link.remove();
}

// ------------------------------------------------------------------ item tree column

function registerColumn() {
  const opts = {
    dataKey: "prisma-status",
    label: "PRISMA",
    pluginID: PLUGIN_ID,
    width: "130",
    dataProvider: (item) => {
      try {
        return item.isRegularItem() ? PrismaCore.columnStatus(item.getTags().map((t) => t.tag)) : "";
      } catch (e) {
        return "";
      }
    },
  };
  const M = Zotero.ItemTreeManager;
  const res = M.registerColumn ? M.registerColumn(opts) : M.registerColumns(opts);
  columnKey = Array.isArray(res) ? res[0] : res;
}

// ------------------------------------------------------------------ menus

function singleScopeRow(rows) {
  if (!rows || rows.length !== 1) return null;
  const row = rows[0];
  if (row.isCollection()) return { libraryID: row.ref.libraryID, collectionKey: row.ref.key };
  if (row.isLibrary(true) && !row.isFeed()) return { libraryID: row.ref.libraryID, collectionKey: null };
  return null;
}

async function reviewsFor(libraryID, maxAgeMs = 5000) {
  const hit = reviewCache.get(libraryID);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.reviews;
  const reviews = await Adapter.findReviews(libraryID);
  reviewCache.set(libraryID, { at: Date.now(), reviews });
  return reviews;
}

/** Nearest review covering the selected collection (walking up to the library). Cached, may be stale. */
function cachedReviewForRows(rows) {
  if (!rows || rows.length !== 1) return null;
  const row = rows[0];
  const libraryID = row.ref && row.ref.libraryID;
  if (libraryID == null) return null;
  const hit = reviewCache.get(libraryID);
  if (!hit) {
    reviewsFor(libraryID).catch((e) => Zotero.logError(e));
    return null;
  }
  if (Date.now() - hit.at > 5000) reviewsFor(libraryID, 0).catch((e) => Zotero.logError(e));
  const keys = Adapter.ancestry(libraryID, row.isCollection() ? row.ref.key : null);
  for (const k of keys) {
    const r = hit.reviews.find((x) => (x.config.collectionKey || null) === k);
    if (r) return { libraryID, config: r.config };
  }
  return null;
}

function openReview(window, libraryID, collectionKey) {
  const scopeKey = `${libraryID}/${collectionKey || ""}`;
  for (const w of Services.wm.getEnumerator(WINDOW_TYPE)) {
    if (w.prismaScopeKey === scopeKey) {
      w.focus();
      return w;
    }
  }
  const win = window || Zotero.getMainWindow();
  // Open at the screen's working area; the window maximizes itself on load (review.js).
  const width = Math.max(1100, win.screen.availWidth || 1280);
  const height = Math.max(700, win.screen.availHeight || 860);
  return win.openDialog(REVIEW_URL, "", `chrome,resizable,centerscreen,dialog=no,width=${width},height=${height}`,
    { libraryID, collectionKey: collectionKey || null });
}

function openFromRows(rows, window) {
  const scope = singleScopeRow(rows);
  if (scope) openReview(window, scope.libraryID, scope.collectionKey);
}

function openForSelection(window) {
  const zp = Zotero.getActiveZoteroPane();
  if (!zp) return;
  const rows = zp.getCollectionTreeRows ? zp.getCollectionTreeRows() : [zp.getCollectionTreeRow()];
  const scope = singleScopeRow(rows);
  if (!scope) {
    Services.prompt.alert(window, "PRISMA Review", "Select exactly one library or collection first.");
    return;
  }
  // If the selection is inside a reviewed collection (e.g. a source subcollection), open that review.
  const nearest = cachedReviewForRows(rows);
  if (nearest) openReview(window, nearest.libraryID, nearest.config.collectionKey);
  else openReview(window, scope.libraryID, scope.collectionKey);
}

/**
 * Apply a decision from the item context menu.
 * reasonFor: { stage: 'ta'|'ft', decision: 'include'|'exclude' } asks for the protocol criterion to cite.
 */
async function decide(context, fields, reasonFor) {
  const review = cachedReviewForRows(context.collectionTreeRows);
  if (!review) return;
  const ids = (context.items || []).filter((it) => it.isRegularItem()).map((it) => it.id);
  if (!ids.length) return;
  const win = Zotero.getMainWindow();
  const config = review.config;
  if (("ta" in fields || "ft" in fields) && !PrismaCore.isRegistered(config)) {
    Services.prompt.alert(win, "PRISMA",
      "Screening is locked until the review protocol (research questions and eligibility criteria) is registered. Open the PRISMA review window and register it first.");
    return;
  }
  if (reasonFor) {
    const include = reasonFor.decision === "include";
    const list = config.protocol[include ? "include" : "exclude"].filter((x) => x.text);
    if (!list.length) {
      Services.prompt.alert(win, "PRISMA", `The protocol has no ${include ? "inclusion" : "exclusion"} criteria.`);
      return;
    }
    const stageName = reasonFor.stage === "ta" ? "title/abstract" : "full text";
    const sel = {};
    const ok = Services.prompt.select(win, `PRISMA — ${stageName}: ${reasonFor.decision}`,
      `${include ? "Inclusion criterion met" : "Exclusion criterion that applies"} (${ids.length} record${ids.length === 1 ? "" : "s"}). Pick several in the review window.`,
      list.map((x) => `${x.id}: ${x.text}`), sel);
    if (!ok) return;
    fields = Object.assign({}, fields, { [`${reasonFor.stage}-reason`]: list[sel.value].id });
  }
  try {
    await Adapter.applyFields(ids, config.code, fields);
  } catch (e) {
    Zotero.logError(e);
    Services.prompt.alert(win, "PRISMA", String(e.message || e));
  }
}

function registerMenus() {
  const MM = Zotero.MenuManager;
  if (!MM) {
    log("Zotero.MenuManager missing — menus disabled (Zotero < 8)");
    return;
  }
  const push = (id) => { if (id) menuIDs.push(id); };

  push(MM.registerMenu({
    menuID: "zprisma-collection",
    pluginID: PLUGIN_ID,
    target: "main/library/collection",
    menus: [{
      menuType: "menuitem",
      l10nID: "zprisma-menu-open-review",
      onShowing: (event, context) => context.setVisible(!!singleScopeRow(context.collectionTreeRows)),
      onCommand: (event, context) => openFromRows(context.collectionTreeRows, event.target.ownerGlobal),
    }],
  }));

  push(MM.registerMenu({
    menuID: "zprisma-tools",
    pluginID: PLUGIN_ID,
    target: "main/menubar/tools",
    menus: [{
      menuType: "menuitem",
      l10nID: "zprisma-menu-tools",
      onCommand: (event) => openForSelection(event.target.ownerGlobal),
    }],
  }));

  const item = (l10nID, fields, reasonFor) => ({
    menuType: "menuitem",
    l10nID,
    onCommand: (event, context) => { decide(context, fields, reasonFor); },
  });
  push(MM.registerMenu({
    menuID: "zprisma-item",
    pluginID: PLUGIN_ID,
    target: "main/library/item",
    menus: [{
      menuType: "submenu",
      l10nID: "zprisma-menu-item",
      onShowing: (event, context) => {
        const review = cachedReviewForRows(context.collectionTreeRows);
        const regular = (context.items || []).some((it) => it.isRegularItem());
        context.setVisible(!!review && regular);
      },
      menus: [
        item("zprisma-menu-ta-include", { ta: "include" }, { stage: "ta", decision: "include" }),
        item("zprisma-menu-ta-exclude", { ta: "exclude" }, { stage: "ta", decision: "exclude" }),
        item("zprisma-menu-ta-maybe", { ta: "maybe", "ta-reason": null }),
        { menuType: "separator" },
        // Full-text items only set the full-text decision: a record reaches full text through a
        // title/abstract include (with its own reason), or from an other-methods source.
        item("zprisma-menu-ft-include", { ft: "include" }, { stage: "ft", decision: "include" }),
        item("zprisma-menu-ft-exclude", { ft: "exclude" }, { stage: "ft", decision: "exclude" }),
        item("zprisma-menu-ft-not-retrieved", { ft: "not-retrieved", "ft-reason": null }),
        { menuType: "separator" },
        item("zprisma-menu-dup", { dup: true }),
        item("zprisma-menu-undup", { dup: false }),
        { menuType: "separator" },
        {
          menuType: "menuitem",
          l10nID: "zprisma-menu-open-review",
          onCommand: (event, context) => {
            const r = cachedReviewForRows(context.collectionTreeRows);
            if (r) openReview(event.target.ownerGlobal, r.libraryID, r.config.collectionKey);
          },
        },
      ],
    }],
  }));
}
