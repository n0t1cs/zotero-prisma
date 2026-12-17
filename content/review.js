/* PRISMA review window controller. */
/* global PrismaCore, PrismaDiagram, PrismaCharts, createPrismaAdapter, ChromeUtils, IOUtils,
   h, append, clear, icon, iconBtn, dropdown, menuButton, toggle, modal, toast, closePop, popOpen, popKey,
   autosize, pill, modalOpen */
"use strict";

var { Zotero } = ChromeUtils.importESModule("chrome://zotero/content/zotero.mjs");
const Core = PrismaCore;
const Charts = PrismaCharts;
const A = createPrismaAdapter(Zotero, Core);

const STEPS = [
  { id: "protocol", label: "Protocol" },
  { id: "sources", label: "Sources" },
  { id: "dedup", label: "Deduplication" },
  { id: "ta", label: "Title/abstract" },
  { id: "ft", label: "Full text" },
  { id: "extract", label: "Data extraction" },
  { id: "report", label: "PRISMA report" },
];

const newView = () => ({
  filter: "undecided", reason: null, keyword: null, source: null, tag: null, query: "", sort: "title",
  current: null, order: [], limit: 500, autoAdvance: true, picker: null,
});

const S = {
  libraryID: null,
  collectionKey: null,
  editable: true,
  note: null,
  config: null,
  records: [],
  byId: new Map(),
  flow: null,
  flowDirty: false,
  tab: "protocol",
  saveTimer: null,
  notifierID: null,
  rerenderTimer: null,
  view: { ta: newView(), ft: newView() },
  dedup: { groups: null, keep: new Map(), skip: new Set(), limit: 150 },
  diagramTitle: false,
  scopeCollectionIDs: new Set(),
  protoEdit: null, // { note, before, draft } while amending a registered protocol
  undo: null, // { stage, id, fields } of the last screening decision
  openQuery: new Set(), // sources whose search-string row is open
  ex: { mode: null, filter: "open", query: "", current: null, order: [] }, // data extraction view
  exTimer: null,
  charts: [], // redraw functions of the report's charts (window resize)
};

// ====================================================================== helpers

const $ = (id) => document.getElementById(id);

function setStatus(msg, kind) {
  const el = $("status");
  el.textContent = msg || "";
  el.className = kind || "";
}

function banner(content, kind) {
  const el = $("banner");
  if (!content) {
    el.hidden = true;
    return;
  }
  clear(el);
  append(el, icon(kind === "error" ? "warn" : "info"), h("span", { class: "grow" }, content));
  el.className = kind || "";
  el.hidden = false;
}

function fail(e) {
  Zotero.logError(e);
  setStatus(String((e && e.message) || e), "err");
  toast(String((e && e.message) || e), { kind: "err" });
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many || one + "s"}`;
}

function fmtDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso).slice(0, 10)
    : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function truncate(s, n) {
  s = String(s || "");
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

function btn(label, onClick, cls, opts = {}) {
  const b = h("button", { type: "button", class: `btn${cls ? ` ${cls}` : ""}`, disabled: opts.disabled, title: opts.title },
    opts.icon ? icon(opts.icon) : null, label, opts.kbd ? h("kbd", null, opts.kbd) : null);
  b.addEventListener("click", async () => {
    if (opts.busy) b.disabled = true;
    try {
      await onClick(b);
    } catch (e) {
      fail(e);
    }
    if (opts.busy && b.isConnected) b.disabled = false;
  });
  return b;
}

function card(title, iconName, body, opts = {}) {
  return h("section", { class: `card${opts.cls ? ` ${opts.cls}` : ""}` },
    title ? h("div", { class: "card-head" },
      iconName ? icon(iconName) : null, h("h3", null, title),
      opts.sub ? h("span", { class: "sub" }, opts.sub) : null,
      opts.right ? [h("span", { class: "grow" }), opts.right] : null) : null,
    h("div", { class: "card-body", style: opts.bodyStyle }, body),
    opts.foot ? h("div", { class: "card-foot" }, opts.foot) : null);
}

function field(label, control, hint) {
  return h("div", { class: "field" }, h("label", null, label), control, hint ? h("div", { class: "hint" }, hint) : null);
}

function callout(kind, iconName, title, text, actions) {
  return h("div", { class: `callout ${kind || ""}` }, icon(iconName),
    h("div", { class: "callout-body" }, h("b", null, title), text ? h("p", null, text) : null),
    actions ? h("div", { class: "row" }, actions) : null);
}

function autosizeAll(root) {
  requestAnimationFrame(() => {
    for (const ta of root.querySelectorAll("textarea.autosize")) autosize(ta);
  });
}

// ====================================================================== init

window.addEventListener("load", () => {
  // The review fills the screen: three panes while screening, a main column and a side rail elsewhere.
  if (window.windowState !== window.STATE_MAXIMIZED) window.maximize();
  init().catch((e) => {
    fail(e);
    banner(`Could not open the review: ${e.message || e}`, "error");
  });
});

window.addEventListener("unload", () => {
  if (S.notifierID) Zotero.Notifier.unregisterObserver(S.notifierID);
  if (S.config && (S.saveTimer || S.flowDirty)) saveNow();
});

async function init() {
  const raw = (window.arguments && window.arguments[0]) || {};
  const args = raw.wrappedJSObject || raw;
  S.libraryID = args.libraryID;
  S.collectionKey = args.collectionKey || null;
  window.prismaScopeKey = `${S.libraryID}/${S.collectionKey || ""}`;
  S.editable = A.getLibrary(S.libraryID).editable;
  $("review-scope").textContent = A.scopeLabel(S.libraryID, S.collectionKey);
  append($("top-buttons"),
    menuButton(h("button", { type: "button", class: "btn ghost sm guide-btn", title: "Official PRISMA documents" }, icon("book"), "PRISMA guidance", icon("chevron", "dd-chev")),
      guidanceMenuItems, { align: "end" }),
    iconBtn("keyboard", "Keyboard shortcuts (?)", showShortcuts),
    iconBtn("refresh", "Reload items and tags from Zotero (F5)", () => reload().catch(fail), { cls: "reload" }));
  document.addEventListener("keydown", onKey);
  let resizeTimer;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (S.tab === "report") for (const draw of S.charts) draw(); }, 150);
  });
  registerNotifier();

  if (!S.editable) banner("This library is read-only: you can browse the review but not record decisions.");

  const { review, duplicates } = await A.findReview(S.libraryID, S.collectionKey);
  if (duplicates > 0) {
    banner(`${duplicates + 1} PRISMA config notes exist for this scope; using the most recently modified one. Delete the others.`);
  }
  if (!review) {
    renderCreate();
    return;
  }
  S.note = review.note;
  S.config = review.config;
  await reload(false);
  switchTab(firstOpenStep());
}

/** Where to land when the window opens: the first step that still needs work. */
function firstOpenStep() {
  if (!Core.isRegistered(S.config)) return "protocol";
  const m = S.flow.main;
  const o = S.flow.other;
  if (m.taUndecided + m.taMaybe > 0) return "ta";
  if (m.undecided + m.maybe + o.undecided + o.maybe > 0) return "ft";
  return "report";
}

// ====================================================================== create review

function sourceModeOptions(collectionKey) {
  return [
    { value: "subcollection", label: "One subcollection per database", sub: "PubMed/, Scopus/, … inside the review collection", disabled: !collectionKey },
    { value: "single", label: "The whole collection is one search", sub: "Every record comes from the database you name" },
    { value: "libraryCatalog", label: "“Library Catalog” field of each item", sub: "Filled in by imports and translators" },
  ];
}

function renderCreate() {
  $("steps").hidden = true;
  for (const b of document.querySelectorAll("#top-buttons .reload")) b.hidden = true;
  const coll = S.collectionKey ? A.getCollection(S.libraryID, S.collectionKey) : null;
  const scopeName = coll ? coll.name : A.getLibrary(S.libraryID).name;
  const subcols = coll ? coll.getChildCollections(false, false).map((c) => c.name) : [];
  let mode = coll ? (subcols.length ? "subcollection" : "single") : "libraryCatalog";

  const name = h("input", { type: "text", value: `${scopeName} systematic review` });
  const code = h("input", { type: "text", value: Core.slugCode(scopeName), style: "width:220px" });
  const single = h("input", { type: "text", placeholder: "e.g. Scopus" });
  const singleField = field("Database name", single, "Shown as the source in the PRISMA diagram. You can change it later.");
  singleField.hidden = mode !== "single";
  const modeDD = dropdown({
    value: mode, cls: "full", options: sourceModeOptions(S.collectionKey),
    onChange: (v) => { mode = v; singleField.hidden = v !== "single"; },
  });
  const err = h("div", { class: "err small" });

  const create = btn("Create review", async () => {
    err.textContent = "";
    const c = code.value.trim();
    if (!Core.isValidCode(c)) {
      err.textContent = "Code: 1–24 characters, lowercase letters, digits and dashes, starting with a letter or digit.";
      return;
    }
    const all = await A.findReviews(S.libraryID);
    if (all.some((r) => r.config.code === c)) {
      err.textContent = `Code “${c}” is already used by another review in this library.`;
      return;
    }
    const config = Core.normalizeConfig(Core.defaultConfig({ name: name.value.trim(), code: c, collectionKey: S.collectionKey }));
    config.sourceMode = mode;
    config.singleSource = single.value.trim();
    S.config = config;
    S.note = await A.saveReview(S.libraryID, config, null, null);
    if (Zotero.PrismaPipeline) Zotero.PrismaPipeline.invalidate(S.libraryID);
    for (const b of document.querySelectorAll("#top-buttons .reload")) b.hidden = false;
    await reload(false);
    switchTab("protocol");
    toast("Review created. Start by writing and registering the protocol.");
  }, "primary", { disabled: !S.editable, busy: true });

  const arrow = () => icon("right");
  const main = clear($("main"));
  append(main, h("div", { class: "create" }, card(null, null, [
    h("h2", null, "Start a systematic review"),
    h("p", { class: "muted" },
      "Runs the PRISMA 2020 pipeline on ", h("b", null, scopeName),
      ". The review’s settings and protocol live in a note inside this ", S.collectionKey ? "collection" : "library",
      "; each screening decision is a tag on the item, so everything syncs with Zotero."),
    h("div", { class: "flow-preview" },
      pill("Protocol", "acc"), arrow(), pill("Sources"), arrow(), pill("Deduplication"), arrow(),
      pill("Title/abstract"), arrow(), pill("Full text"), arrow(), pill("Report")),
    field("Review title", name),
    field("Review code", code, "Tag namespace, e.g. prisma:<code>:ta=include. It cannot be changed later."),
    field("Where do the records come from?", modeDD,
      S.collectionKey
        ? (subcols.length ? `Subcollections found: ${subcols.join(", ")}.` : "No subcollections yet. If you ran several searches, import each into its own subcollection.")
        : "Library-wide reviews use the “Library Catalog” field."),
    singleField,
    h("div", { class: "row", style: "margin-top:18px" }, create, err),
  ])));
}

// ====================================================================== data

async function reload(render = true) {
  if (!S.config) return;
  setStatus("Loading records…");
  S.records = await A.loadRecords(S.config, S.libraryID);
  S.byId = new Map(S.records.map((r) => [r.id, r]));
  S.scopeCollectionIDs = scopeCollectionIDs();
  if (syncSources()) scheduleSave();
  if (Core.syncLabels(S.config, S.records)) scheduleSave();
  // merges done in Zotero: note the merged-away copies while they are still in the trash
  const known = new Set(Object.values(S.config.merged || {}).flat().map((e) => e.key));
  const unseen = [...new Set(S.records.flatMap((r) => r.replaces))].filter((k) => !known.has(k));
  const resolved = unseen.length ? await A.resolveMerged(S.config, S.libraryID, unseen) : {};
  if (Core.syncMerged(S.config, S.records, resolved)) scheduleSave();
  for (const st of ["ta", "ft"]) {
    S.view[st].order = [];
    S.view[st].picker = null;
  }
  S.dedup.groups = null;
  S.ex.order = [];
  if ($("banner").dataset.stale) {
    delete $("banner").dataset.stale;
    banner(null);
  }
  $("review-title").textContent = S.config.name;
  document.title = `PRISMA — ${S.config.name}`;
  $("steps").hidden = false;
  recompute();
  if (render) renderTab();
  setStatus(`${plural(S.records.length, "record")} loaded`);
}

function scopeCollectionIDs() {
  const ids = new Set();
  if (!S.collectionKey) return ids;
  const walk = (c) => {
    ids.add(c.id);
    for (const child of c.getChildCollections(false, false)) walk(child);
  };
  walk(A.getCollection(S.libraryID, S.collectionKey));
  return ids;
}

/** Keep the source list in step with the records (see Core.syncSources). Returns true if config changed. */
function syncSources() {
  return Core.syncSources(S.config, S.records);
}

function recompute() {
  S.flow = Core.computeFlow(S.records, S.config);
  const m = S.flow.main;
  const o = S.flow.other;
  $("pipeline").textContent = [
    `Identified ${m.identified + o.identified}`,
    `duplicates ${m.duplicates}`,
    `screened ${m.screened - m.taUndecided - m.taMaybe}/${m.screened}`,
    `full text ${m.assessed + o.assessed}`,
    `included ${S.flow.included.studies} studies / ${S.flow.included.reports} reports`,
  ].join(" · ");
  renderSteps();
}

function scheduleSave() {
  if (!S.editable) return;
  clearTimeout(S.saveTimer);
  const el = $("save-state");
  el.textContent = "Unsaved changes";
  el.classList.add("dirty");
  S.saveTimer = setTimeout(() => saveNow(), 800);
}

async function saveNow() {
  clearTimeout(S.saveTimer);
  S.saveTimer = null;
  if (!S.editable || !S.config) return;
  try {
    S.note = await A.saveReview(S.libraryID, S.config, S.flow, S.note);
    S.flowDirty = false;
    if (Zotero.PrismaPipeline) Zotero.PrismaPipeline.invalidate(S.libraryID);
    const el = $("save-state");
    if (el) {
      el.textContent = `Saved ${new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`;
      el.classList.remove("dirty");
    }
  } catch (e) {
    fail(e);
  }
}

async function decide(ids, fields) {
  if (!S.editable) {
    toast("This library is read-only.", { kind: "err" });
    return false;
  }
  try {
    await A.applyFields(ids, S.config.code, fields);
  } catch (e) {
    fail(e);
    return false;
  }
  for (const id of ids) {
    const r = S.byId.get(id);
    if (r) A.refreshRecord(r, S.config);
  }
  recompute();
  S.flowDirty = true;
  return true;
}

// ---------------------------------------------------------------------- notifier

function registerNotifier() {
  S.notifierID = Zotero.Notifier.registerObserver({
    notify: (event, type, ids) => {
      try {
        onNotify(event, type, ids);
      } catch (e) {
        Zotero.logError(e);
      }
    },
  }, ["item", "collection-item"], "prismaReview");
}

function onNotify(event, type, ids) {
  if (!S.config) return;
  if (type === "collection-item") {
    // ids are "collectionID-itemID"; only regular items entering/leaving scope collections matter
    if (!S.collectionKey) return;
    for (const pair of ids) {
      const [cid, iid] = String(pair).split("-").map(Number);
      const item = Zotero.Items.get(iid);
      if (item && item.isRegularItem() && S.scopeCollectionIDs.has(cid)) {
        markStale();
        return;
      }
    }
    return;
  }
  let touched = false;
  for (const id of ids) {
    if (S.byId.has(id)) {
      if (event === "modify") {
        A.refreshRecord(S.byId.get(id), S.config);
        touched = true;
      } else if (event === "trash" || event === "delete") {
        markStale();
      }
      continue;
    }
    const item = Zotero.Items.get(id);
    if (item && item.parentItemID && S.byId.has(item.parentItemID)) {
      A.refreshRecord(S.byId.get(item.parentItemID), S.config);
      touched = true;
    } else if (event === "add" && item && item.isRegularItem() && item.libraryID === S.libraryID && !S.collectionKey) {
      markStale();
    }
  }
  if (touched) {
    clearTimeout(S.rerenderTimer);
    S.rerenderTimer = setTimeout(() => {
      recompute();
      softRefresh();
    }, 200);
  }
}

function markStale() {
  const b = $("banner");
  if (b.dataset.stale) return;
  banner(["Items were added to or removed from this scope. ", h("button", { type: "button", class: "btn sm", onclick: () => reload().catch(fail) }, "Reload")]);
  b.dataset.stale = "1";
}

/** Refresh after outside changes without losing the screener's place or a field being typed in. */
function softRefresh() {
  if ((S.tab === "ta" || S.tab === "ft") && Core.isRegistered(S.config)) refreshScreen(S.tab);
  else if (S.tab === "extract") refreshExtract();
  else if (S.tab === "report") renderTab();
}

// ====================================================================== shell

function stepInfo(id) {
  const f = S.flow;
  const m = f.main;
  const o = f.other;
  const c = S.config;
  const reg = Core.isRegistered(c);
  switch (id) {
    case "protocol":
      return {
        done: reg && !S.protoEdit,
        sub: S.protoEdit ? "Amending…" : reg ? `Registered ${fmtDate(c.protocol.registeredAt)}` : "Draft · not registered",
      };
    case "sources": {
      const n = m.databases.length + m.registers.length + o.sources.length;
      return { sub: `${m.identified + o.identified} records · ${plural(n, "source")}` };
    }
    case "dedup":
      return { sub: `${m.duplicates} removed` };
    case "ta": {
      const open = m.taUndecided + m.taMaybe;
      return { locked: !reg, done: reg && m.screened > 0 && !open, sub: reg ? `${m.screened - open}/${m.screened} screened` : "Locked" };
    }
    case "ft": {
      const sought = m.sought + o.sought;
      const open = m.undecided + m.maybe + o.undecided + o.maybe;
      return { locked: !reg, done: reg && sought > 0 && !open && !m.taUndecided && !m.taMaybe, sub: reg ? `${sought - open}/${sought} decided` : "Locked" };
    }
    case "extract": {
      const p = f.extraction;
      if (!p) return { sub: "No form yet" };
      return { done: p.total > 0 && p.done === p.total, sub: `${p.done}/${p.total} done` };
    }
    case "report":
      return { done: f.complete, sub: f.complete ? "Complete" : plural(f.warnings.length, "open item") };
    default:
      return {};
  }
}

function renderSteps() {
  const nav = $("steps");
  if (!nav || !S.config || !S.flow) return;
  clear(nav);
  STEPS.forEach((st, i) => {
    const info = stepInfo(st.id);
    const b = h("button", {
      type: "button",
      class: `step${S.tab === st.id ? " active" : ""}${info.done ? " done" : ""}${info.locked ? " locked" : ""}`,
      dataset: { tab: st.id },
      title: `${st.label} (Ctrl+${i + 1})`,
    },
    h("span", { class: "step-dot" }, info.locked ? icon("lock") : info.done ? icon("check") : String(i + 1)),
    h("span", { class: "step-text" }, h("span", { class: "step-label" }, st.label), h("span", { class: "step-sub" }, info.sub || "")));
    b.addEventListener("click", () => switchTab(st.id));
    nav.append(b);
    if (i < STEPS.length - 1) nav.append(h("span", { class: `step-line${info.done ? " done" : ""}` }));
  });
}

function switchTab(tab) {
  if (!S.config) return;
  closePop();
  S.tab = tab;
  renderSteps();
  renderTab();
}

function renderTab() {
  if (!S.config) return;
  closePop();
  const main = clear($("main"));
  main.scrollTop = 0;
  try {
    switch (S.tab) {
      case "protocol": renderProtocol(main); break;
      case "sources": renderSources(main); break;
      case "dedup": renderDedup(main); break;
      case "ta":
      case "ft": renderScreen(main, S.tab); break;
      case "extract": renderExtract(main); break;
      case "report": renderReport(main); break;
    }
  } catch (e) {
    fail(e);
  }
}

// ====================================================================== PRISMA guidance

function openGuide(key) {
  const link = Core.PRISMA_LINKS[key];
  if (link) Zotero.launchURL(link.url);
}

/** The "PRISMA guidance" menu in the top bar: every official document, grouped. */
function guidanceMenuItems() {
  const item = (key) => ({ label: Core.PRISMA_LINKS[key].title, sub: Core.PRISMA_LINKS[key].sub, icon: "external", onClick: () => openGuide(key) });
  return [
    { head: "PRISMA 2020 (current guideline)" }, item("statement"), item("checklist"), item("elaboration"), item("flowDiagram"),
    "-", { head: "Protocol and registration" }, item("protocols"), item("osf"), item("prospero"),
    "-", { head: "More" }, item("search"), item("extensions"), item("translations"), item("equator"),
  ];
}

function guidanceLinks(step) {
  return h("div", { class: "guidance-links" }, Core.STEP_GUIDANCE[step].links.map((key) =>
    h("button", { type: "button", class: "chip", title: Core.PRISMA_LINKS[key].url, dataset: { guide: key }, onclick: () => openGuide(key) },
      icon("external"), Core.PRISMA_LINKS[key].title)));
}

function guidanceSideBlock(step) {
  return h("div", { class: "side-block guidance-side", dataset: { step } },
    h("div", { class: "side-title" }, "PRISMA guidance"),
    h("p", { class: "side-note" }, Core.STEP_GUIDANCE[step].note),
    guidanceLinks(step));
}

/** The step's guidance as a card in the page's side rail. */
function guidanceCard(step) {
  const el = card("PRISMA guidance", "book", [h("p", { class: "rail-note" }, Core.STEP_GUIDANCE[step].note), guidanceLinks(step)], { cls: "guidance-card" });
  el.dataset.step = step;
  return el;
}

/**
 * A step page: the header across the top, then a main column and a side rail. The rail sits on the
 * right on wide windows and follows the main column on narrow ones.
 */
function stepPage(head) {
  const col = h("div", { class: "page-main" });
  const rail = h("aside", { class: "page-rail" });
  return { page: h("div", { class: "page" }, head, h("div", { class: "page-body" }, col, rail)), col, rail };
}

function jumpTo(id) {
  const el = $(id);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  const input = el.querySelector("input:not([disabled]), textarea:not([disabled])");
  if (input) input.focus({ preventScroll: true });
}

// ====================================================================== protocol

const LIST_META = {
  RQ: { key: "rqs", add: "Add research question", ph: "e.g. Which methods have been used to …, and how were they evaluated?", cls: "rqs" },
  IC: { key: "include", add: "Add inclusion criterion", ph: "e.g. Peer-reviewed journal or conference paper", cls: "include" },
  EC: { key: "exclude", add: "Add exclusion criterion", ph: "e.g. Not written in English", cls: "exclude" },
};

function protoTarget() {
  return S.protoEdit ? S.protoEdit.draft : S.config.protocol;
}

function protocolEditable() {
  return S.editable && (!Core.isRegistered(S.config) || !!S.protoEdit);
}

function criteriaUsage() {
  const use = new Map();
  for (const r of S.records) {
    for (const id of [...r.decision.taReasons, ...r.decision.ftReasons]) use.set(id, (use.get(id) || 0) + 1);
  }
  return use;
}

/** A protocol edit happened. Drafts save on their own; amendments wait for "Save amendment". */
function protoChanged(rerenderSteps) {
  if (!S.protoEdit) scheduleSave();
  if (rerenderSteps) renderSteps();
  // keep the registration checklist live without re-rendering (and unfocusing) the fields
  const reg = $("reg-card");
  if (reg && !Core.isRegistered(S.config)) reg.replaceWith(draftRegistrationCard());
}

/** Registration checklist for a draft protocol: what is required, what is recommended, and the Register button. */
function draftRegistrationCard() {
  const p = S.config.protocol;
  const probs = Core.protocolProblems(S.config);
  const filled = (key) => p[key].filter((x) => x.text.trim()).length;
  const empty = Object.values(LIST_META).flatMap((m) => p[m.key].filter((x) => !x.text.trim()).map((x) => x.id));
  const defaults = Core.unchangedDefaults(p);
  const ICON = { ok: "check", todo: "plus", warn: "warn", opt: "minus" };
  const item = (state, label, value, target) => h("li", {
    class: `ck ck-${state}${target ? " link" : ""}`, title: target ? "Go to this section" : null,
    onclick: target ? () => jumpTo(target) : null,
  }, icon(ICON[state]), h("span", { class: "ck-label" }, label), h("span", { class: "ck-value" }, value));
  const [nRQ, nIC, nEC] = [filled("rqs"), filled("include"), filled("exclude")];
  const ready = !probs.length;
  const el = card("Registration", "shield", [
    h("div", { class: `ck-summary${ready ? " ok" : ""}` }, ready ? "Ready to register" : `${plural(probs.length, "item")} left before registering`),
    h("ul", { class: "ck-list" },
      item(nRQ ? "ok" : "todo", "Research questions", nRQ ? String(nRQ) : "Required", "proto-rqs"),
      item(nIC ? "ok" : "todo", "Inclusion criteria", nIC ? String(nIC) : "Required", "proto-ic"),
      item(nEC ? "ok" : "todo", "Exclusion criteria", nEC ? String(nEC) : "Required", "proto-ec"),
      empty.length ? item("warn", "Empty items", empty.join(", "), null) : null,
      item(p.objective.trim() ? "ok" : "opt", "Objective", p.objective.trim() ? "Written" : "Recommended", "proto-review"),
      nIC + nEC ? item(defaults.length ? "opt" : "ok", "Criteria adapted to this review", defaults.length ? `${defaults.length} still default` : "Done", "proto-ic") : null,
      item(p.registry ? "ok" : "opt", "External registration", p.registry ? "Recorded" : "Optional", "proto-review")),
    h("div", { class: "rail-actions" }, btn("Register protocol", registerProtocol, "primary", { icon: "shield", disabled: !ready || !S.editable })),
    h("p", { class: "rail-note" }, ready
      ? "Registering records today’s date. Later changes become dated amendments with a reason."
      : "Title/abstract and full-text screening stay locked until the protocol is registered."),
  ]);
  el.id = "reg-card";
  return el;
}

function registeredCard() {
  const c = S.config;
  const am = c.protocol.amendments;
  return card("Registration", "shield", [
    h("div", { class: "ck-summary ok" }, icon("check"), `Registered ${fmtDate(c.protocol.registeredAt)}`),
    c.protocol.registry ? h("p", { class: "rail-note" }, c.protocol.registry) : null,
    am.length
      ? h("ul", { class: "timeline" }, am.map((a) => h("li", null,
        h("span", { class: "when" }, fmtDate(a.at)),
        h("div", null, h("div", null, a.note), a.changes.length ? h("div", { class: "hint" }, a.changes.join(" · ")) : null))))
      : h("p", { class: "hint" }, "No amendments."),
    h("div", { class: "rail-actions" },
      btn("Go to screening", () => switchTab("ta"), "primary", { icon: "right" }),
      btn("Amend protocol…", startAmendment, null, { icon: "edit", disabled: !S.editable }),
      btn("Export (Markdown)", exportProtocol, null, { icon: "download" })),
  ]);
}

function renumberList(p, prefix) {
  const key = LIST_META[prefix].key;
  p[key].forEach((x, i) => { x.id = `${prefix}${i + 1}`; });
  p.seq[prefix] = p[key].length;
}

function addRow(prefix) {
  const p = protoTarget();
  const list = p[LIST_META[prefix].key];
  const id = Core.isRegistered(S.config) ? Core.nextProtocolId(p, prefix) : `${prefix}${list.length + 1}`;
  list.push({ id, text: "" });
  if (!Core.isRegistered(S.config)) p.seq[prefix] = list.length;
  protoChanged(true);
  renderTab();
  const ta = document.querySelector(`textarea[data-crit="${id}"]`);
  if (ta) ta.focus();
}

function removeRow(prefix, id) {
  const p = protoTarget();
  const key = LIST_META[prefix].key;
  p[key] = p[key].filter((x) => x.id !== id);
  const usage = criteriaUsage();
  // Draft IDs stay compact (RQ1..n), unless a decision already cites one of them.
  if (!Core.isRegistered(S.config) && !p[key].some((x) => usage.get(x.id))) renumberList(p, prefix);
  protoChanged(true);
  renderTab();
}

function listEditor(prefix, editable, usage) {
  const meta = LIST_META[prefix];
  const list = protoTarget()[meta.key];
  const wrap = h("div", { class: "crit-list" });
  if (!list.length && !editable) wrap.append(h("div", { class: "crit-empty" }, "None."));
  for (const x of list) {
    const used = usage.get(x.id) || 0;
    let body;
    if (editable) {
      body = h("textarea", { class: "autosize", rows: "1", placeholder: meta.ph, dataset: { crit: x.id } }, x.text);
      body.addEventListener("input", () => {
        x.text = body.value;
        autosize(body);
        protoChanged(false);
      });
      body.addEventListener("change", () => {
        x.text = body.value.replace(/\s+/g, " ").trim();
        protoChanged(true);
      });
      body.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          x.text = body.value.replace(/\s+/g, " ").trim();
          addRow(prefix);
        }
      });
    } else {
      body = h("div", { class: "crit-static" }, x.text || h("span", { class: "faint" }, "(empty)"));
    }
    wrap.append(h("div", { class: "crit-row" },
      h("span", { class: `crit-id ${meta.cls}` }, x.id),
      body,
      used ? h("span", { class: "crit-used", title: "Decisions citing this criterion" }, `cited ${used}×`) : null,
      editable ? iconBtn("trash", used ? `Cited by ${plural(used, "decision")}: reword it instead of removing it` : "Remove", () => removeRow(prefix, x.id), { disabled: used > 0 }) : null));
  }
  if (editable) {
    wrap.append(h("div", null, h("button", { type: "button", class: "btn ghost sm", onclick: () => addRow(prefix) }, icon("plus"), meta.add)));
  }
  return wrap;
}

function renderProtocol(main) {
  const c = S.config;
  const p = protoTarget();
  const registered = Core.isRegistered(c);
  const editable = protocolEditable();
  const usage = criteriaUsage();

  const status = registered
    ? (S.protoEdit ? pill("Amending", "maybe", "edit") : pill(`Registered ${fmtDate(c.protocol.registeredAt)}`, "inc", "check"))
    : pill("Draft · not registered", "", "edit");
  const { page, col, rail } = stepPage(h("div", { class: "page-head" },
    h("div", null,
      h("h2", null, "Review protocol"),
      h("p", { class: "lead" }, "Write and register the research questions and the eligibility criteria before screening. Every include or exclude decision cites these criteria, so the audit trail matches the protocol.")),
    status));

  if (S.protoEdit) {
    col.append(callout("warn", "edit", "Amending the registered protocol",
      `Reason: ${S.protoEdit.note} — nothing is saved until you save the amendment. Criteria cited by decisions can be reworded, not removed.`,
      [btn("Discard", discardAmendment), btn("Save amendment", saveAmendment, "primary", { icon: "check" })]));
  }

  const nameIn = h("input", { type: "text", value: c.name, disabled: !S.editable });
  nameIn.addEventListener("change", () => {
    c.name = nameIn.value.trim() || c.name;
    $("review-title").textContent = c.name;
    document.title = `PRISMA — ${c.name}`;
    scheduleSave();
  });
  let objective;
  let registry;
  if (editable) {
    objective = h("textarea", { class: "autosize", rows: "2", placeholder: "e.g. To map the methods used for … in …, and how they were evaluated." }, p.objective);
    objective.addEventListener("input", () => { p.objective = objective.value; autosize(objective); protoChanged(false); });
    registry = h("input", { type: "text", value: p.registry, placeholder: "e.g. OSF 10.17605/OSF.IO/XXXXX or PROSPERO CRD42…" });
    registry.addEventListener("change", () => { p.registry = registry.value.trim(); protoChanged(false); });
  } else {
    objective = h("div", { class: "crit-static" }, p.objective.trim() || h("span", { class: "faint" }, "(none)"));
    registry = h("div", { class: "crit-static" }, p.registry || h("span", { class: "faint" }, "(none)"));
  }

  const withId = (id, el) => { el.id = id; return el; };
  col.append(withId("proto-review", card("Review", "book", [
    h("div", { class: "grid2 fields" },
      field("Title", nameIn),
      field("External registration (optional)", registry, editable ? "PROSPERO, OSF or another registry record, if the protocol is also registered there." : null)),
    field("Objective", objective, editable ? "What the review sets out to answer, in one or two sentences." : null),
  ])));
  col.append(withId("proto-rqs", card("Research questions", "question", [listEditor("RQ", editable, usage)], { sub: "Required: write your own. RQ1, RQ2… are listed in the report and the review note." })));
  if (!registered && editable) {
    const empty = ["include", "exclude"].filter((k) => !p[k].length);
    const defaults = Core.unchangedDefaults(p);
    if (empty.length) {
      col.append(callout("info", "info", empty.length === 2 ? "No eligibility criteria yet" : `No ${empty[0] === "include" ? "inclusion" : "exclusion"} criteria yet`,
        "Start from the default criteria (topic, primary study, peer review, language) and adapt them, or write your own.",
        [btn("Add default criteria", insertDefaultCriteria, "primary", { icon: "plus" })]));
    } else if (defaults.length) {
      col.append(callout("info", "info", `${defaults.join(", ")} ${defaults.length === 1 ? "is a" : "are"} default ${defaults.length === 1 ? "criterion" : "criteria"}`,
        "Edit or remove them so they fit your review before registering. PRISMA-P item 8 lists what to consider: study characteristics (population, intervention, setting, study design, time frame) and report characteristics (years, language, publication status)."));
    }
  }
  col.append(h("div", { class: "grid2", style: "margin-bottom:16px" },
    withId("proto-ic", card("Inclusion criteria", null, [h("p", { class: "hint" }, "Cited when you include a record (pick every one it meets)."), listEditor("IC", editable, usage)], { cls: "accent-inc" })),
    withId("proto-ec", card("Exclusion criteria", null, [h("p", { class: "hint" }, "Cited when you exclude. The first one picked is the primary reason in the PRISMA diagram."), listEditor("EC", editable, usage)], { cls: "accent-exc" }))));
  col.append(labelsCard());

  if (!registered) rail.append(draftRegistrationCard());
  else if (!S.protoEdit) rail.append(registeredCard());
  rail.append(guidanceCard("protocol"));
  main.append(page);
  autosizeAll(page);
}

// ---------------------------------------------------------------------- labels

const sameLabel = (a, b) => a.toLowerCase() === b.toLowerCase();

function recordsWithLabel(name) {
  return S.records.filter((r) => r.decision.labels.some((x) => sameLabel(x, name)));
}

/** Add a label to the review's list. Returns the stored name (the existing one if only the case differs), or null. */
function ensureLabel(name) {
  const clean = Core.cleanLabel(name);
  if (!clean) return null;
  const hit = S.config.labels.find((x) => sameLabel(x, clean));
  if (hit) return hit;
  S.config.labels.push(clean);
  scheduleSave();
  return clean;
}

/** Labels card on the Protocol page. Labels sit outside the registration lock. */
function labelsCard() {
  const c = S.config;
  const ed = S.editable;
  const chips = c.labels.map((name) => {
    const n = recordsWithLabel(name).length;
    return h("span", { class: "lab-chip" }, icon("tag"), h("span", null, name),
      h("span", { class: "lab-n", title: `${plural(n, "record")} carry this label` }, String(n)),
      ed ? iconBtn("edit", "Rename label", () => renameLabel(name), { sm: true }) : null,
      ed ? iconBtn("x", "Remove label", () => removeLabel(name), { sm: true }) : null);
  });
  const add = h("input", { type: "text", id: "proto-label-add", class: "lab-add", maxlength: "80", disabled: !ed, placeholder: "Add a label, e.g. Datasets, Indoor navigation, Field trials… then Enter" });
  add.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const before = c.labels.length;
    const name = ensureLabel(add.value);
    if (!name) return;
    if (c.labels.length === before) toast(`“${name}” already exists.`);
    renderTab();
    const again = $("proto-label-add");
    if (again) again.focus();
  });
  return card("Labels", "tag", [
    h("p", { class: "hint" }, "Optional topics to organise the papers, e.g. by method, setting or outcome. On each record you also mark which research questions it answers. Labels are not part of the registered protocol: add, rename or remove them at any time, here or while screening (press L)."),
    c.labels.length ? h("div", { class: "lab-chips" }, chips) : null,
    add,
  ], { sub: "Organise papers · change any time" });
}

async function renameLabel(name) {
  const inp = h("input", { type: "text", value: name, maxlength: "80" });
  const n = recordsWithLabel(name).length;
  const ok = await modal({
    title: "Rename label",
    body: [field("New name", inp), n ? h("p", { class: "hint" }, `${plural(n, "record")} will be retagged.`) : null],
    confirmLabel: "Rename",
    focus: inp,
    validate: () => {
      const v = Core.cleanLabel(inp.value);
      if (!v) return "Enter a name.";
      if (S.config.labels.some((x) => sameLabel(x, v) && !sameLabel(x, name))) return `“${v}” already exists.`;
      return null;
    },
  });
  if (!ok) return;
  const to = Core.cleanLabel(inp.value);
  if (to === name) return;
  const ids = recordsWithLabel(name).map((r) => r.id);
  if (ids.length && !(await decide(ids, { "label-": name, "label+": to }))) return;
  S.config.labels = S.config.labels.map((x) => (x === name ? to : x));
  for (const st of ["ta", "ft"]) if (S.view[st].tag === `label:${name}`) S.view[st].tag = `label:${to}`;
  await saveNow();
  renderTab();
  toast(`Renamed to “${to}”${ids.length ? ` on ${plural(ids.length, "record")}` : ""}.`);
}

async function removeLabel(name) {
  const ids = recordsWithLabel(name).map((r) => r.id);
  if (ids.length) {
    const ok = await modal({
      title: `Remove the label “${name}”?`,
      body: h("p", null, `It is on ${plural(ids.length, "record")}; the label tag is removed from them. Screening decisions are not affected.`),
      confirmLabel: "Remove label",
      danger: true,
    });
    if (!ok) return;
    if (!(await decide(ids, { "label-": name }))) return;
  }
  S.config.labels = S.config.labels.filter((x) => x !== name);
  for (const st of ["ta", "ft"]) if (S.view[st].tag === `label:${name}`) S.view[st].tag = null;
  await saveNow();
  renderTab();
  toast(`Label “${name}” removed.`);
}

/** Tick or untick a research question or label on one record. */
async function toggleRecordTag(stage, r, kind, value) {
  const list = kind === "rq" ? r.decision.rqs : r.decision.labels;
  const on = kind === "rq" ? list.includes(value) : list.some((x) => sameLabel(x, value));
  if (!(await decide([r.id], { [`${kind}${on ? "-" : "+"}`]: value }))) return;
  setStatus(`${truncate(r.title, 70)}: ${on ? "removed" : "added"} ${kind === "rq" ? value : `label “${value}”`}`);
  refreshScreen(stage);
}

/** Research questions and labels of the current record, in the detail pane. */
function tagBox(stage, r, ro) {
  const c = S.config;
  const d = r.decision;
  const rqs = c.protocol.rqs.map((x) => {
    const on = d.rqs.includes(x.id);
    return h("button", {
      type: "button", class: `tg rq${on ? " on" : ""}`, disabled: ro, title: `${x.id}: ${x.text}`,
      onclick: () => toggleRecordTag(stage, r, "rq", x.id),
    }, on ? icon("check") : null, h("b", null, x.id), h("span", { class: "tg-text" }, x.text));
  });
  const labels = c.labels.map((name) => {
    const on = d.labels.some((x) => sameLabel(x, name));
    return h("button", {
      type: "button", class: `tg lab${on ? " on" : ""}`, disabled: ro,
      onclick: () => toggleRecordTag(stage, r, "label", name),
    }, icon(on ? "check" : "tag"), name);
  });
  const add = h("input", { type: "text", id: `label-add-${stage}`, class: "tg-add", maxlength: "80", disabled: ro, placeholder: "+ new label (L)" });
  add.addEventListener("keydown", async (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const name = ensureLabel(add.value);
    if (!name) return;
    if (d.labels.some((x) => sameLabel(x, name))) refreshScreen(stage);
    else await toggleRecordTag(stage, r, "label", name);
    const again = $(`label-add-${stage}`);
    if (again) again.focus();
  });
  return h("div", { class: "tagbox" },
    h("div", { class: "tag-row" }, h("span", { class: "tag-head" }, "Answers"),
      h("div", { class: "tag-items" }, rqs.length ? rqs : h("span", { class: "faint" }, "No research questions in the protocol."))),
    h("div", { class: "tag-row" }, h("span", { class: "tag-head" }, "Labels"),
      h("div", { class: "tag-items" }, labels, add)));
}

/** Does a record match a sidebar tag filter ("rq:RQ1", "rq:none", "label:<name>")? */
function tagMatch(r, key) {
  const i = key.indexOf(":");
  const kind = key.slice(0, i);
  const val = key.slice(i + 1);
  if (kind === "rq") {
    return val === "none" ? !r.decision.rqs.some((id) => Core.criterion(S.config, id)) : r.decision.rqs.includes(val);
  }
  return r.decision.labels.some((x) => sameLabel(x, val));
}

function tagFilterLabel(key) {
  if (key === "rq:none") return "No research question";
  return key.startsWith("rq:") ? key.slice(3) : `Label “${key.slice(6)}”`;
}

function insertDefaultCriteria() {
  const p = protoTarget();
  const added = Core.addDefaultCriteria(p, ["include", "exclude"].filter((k) => !p[k].length));
  protoChanged(true);
  renderTab();
  toast(`Added ${added} default ${added === 1 ? "criterion" : "criteria"}. Adapt them to your review.`, { kind: "include" });
}

async function registerProtocol() {
  const c = S.config;
  for (const key of Object.values(Core.PROTOCOL_LISTS)) {
    for (const x of c.protocol[key]) x.text = x.text.replace(/\s+/g, " ").trim();
  }
  const probs = Core.protocolProblems(c);
  if (probs.length) {
    toast(probs[0], { kind: "err" });
    renderTab();
    return;
  }
  const ok = await modal({
    title: "Register the protocol?",
    body: [
      h("p", null, "This records today’s date as the registration date and unlocks title/abstract and full-text screening."),
      h("p", null, "After that, research questions and criteria change only through a dated amendment with a reason, which the report lists."),
      Core.unchangedDefaults(c.protocol).length
        ? h("p", null, h("b", null, `${Core.unchangedDefaults(c.protocol).join(", ")}: `), "still the default wording. Check that they fit your review.")
        : null,
    ],
    confirmLabel: "Register protocol",
  });
  if (!ok) return;
  c.protocol.registeredAt = new Date().toISOString();
  recompute();
  await saveNow();
  renderTab();
  toast("Protocol registered. Screening is unlocked.", { kind: "include", action: { label: "Start screening", onClick: () => switchTab("ta") } });
}

async function startAmendment() {
  const ta = h("textarea", { rows: "3", placeholder: "e.g. Pilot screening showed IC2 was ambiguous; reworded it to …" });
  const ok = await modal({
    title: "Amend the registered protocol",
    body: [
      h("p", null, "Say why the protocol changes. The reason, the date and the list of changed items go into the amendment log, the review note and the exported protocol."),
      h("label", { class: "label" }, "Reason for the amendment"),
      ta,
    ],
    confirmLabel: "Start amending",
    focus: ta,
    validate: () => (ta.value.trim() ? null : "A reason is required."),
  });
  if (!ok) return;
  const snapshot = JSON.stringify(S.config.protocol);
  S.protoEdit = { note: ta.value.trim(), before: JSON.parse(snapshot), draft: JSON.parse(snapshot) };
  renderSteps();
  renderTab();
}

async function saveAmendment() {
  const e = S.protoEdit;
  for (const key of Object.values(Core.PROTOCOL_LISTS)) {
    for (const x of e.draft[key]) x.text = x.text.replace(/\s+/g, " ").trim();
  }
  e.draft.objective = e.draft.objective.trim();
  const probs = Core.protocolProblems(Object.assign({}, S.config, { protocol: e.draft }));
  if (probs.length) {
    toast(probs[0], { kind: "err" });
    renderTab();
    return;
  }
  const changes = Core.protocolDiff(e.before, e.draft);
  S.protoEdit = null;
  if (!changes.length) {
    toast("Nothing changed, so no amendment was recorded.");
  } else {
    e.draft.amendments.push({ at: new Date().toISOString(), note: e.note, changes });
    S.config.protocol = e.draft;
    recompute();
    await saveNow();
    toast(`Amendment saved: ${changes.join(", ")}`, { kind: "include" });
  }
  renderSteps();
  renderTab();
}

function discardAmendment() {
  S.protoEdit = null;
  renderSteps();
  renderTab();
}

// ====================================================================== sources

const SOURCE_TYPE_OPTIONS = [
  { value: "database", label: "Database", sub: "Title/abstract screening" },
  { value: "register", label: "Register", sub: "Title/abstract screening" },
  { value: "website", label: "Website", sub: "Other methods: straight to full text" },
  { value: "organisation", label: "Organisation", sub: "Other methods: straight to full text" },
  { value: "citation", label: "Citation searching", sub: "Other methods: straight to full text" },
  { value: "other", label: "Other", sub: "Other methods: straight to full text" },
];

const MODE_HINT = {
  subcollection: "Each subcollection of the review collection is one source (PubMed/, Scopus/, …). Records in two subcollections count as one duplicate.",
  single: "Every record in the review collection comes from the one search named below.",
  libraryCatalog: "The source is read from each item’s “Library Catalog” field.",
};

function statCards() {
  const m = S.flow.main;
  const o = S.flow.other;
  const ftTotal = m.sought + o.sought;
  const ftDone = m.included + m.excluded + m.notRetrieved + o.included + o.excluded + o.notRetrieved;
  const stat = (label, value, sub, cls) => h("div", { class: `stat${cls ? ` ${cls}` : ""}` },
    h("div", { class: "stat-label" }, label), h("div", { class: "stat-value" }, value), h("div", { class: "stat-sub" }, sub));
  return h("div", { class: "stats" },
    stat("Identified", String(m.identified + o.identified), `${m.identified} databases/registers · ${o.identified} other`),
    stat("Removed", String(m.duplicates + m.automation + m.otherRemoved), `${m.duplicates} duplicates`, "maybe"),
    stat("Title/abstract", [String(m.screened - m.taUndecided - m.taMaybe), h("small", null, ` / ${m.screened}`)], `${m.taExcluded} excluded · ${m.taMaybe} maybe`),
    stat("Full text", [String(ftDone), h("small", null, ` / ${ftTotal}`)], `${m.excluded + o.excluded} excluded · ${m.notRetrieved + o.notRetrieved} not retrieved`, "exc"),
    stat("Included", String(S.flow.included.studies), `studies · ${S.flow.included.reports} reports`, "inc"));
}

function setSourceMode(v) {
  S.config.sourceMode = v;
  scheduleSave();
  reload().catch(fail);
}

function renderSources(main) {
  const c = S.config;
  const f = S.flow;
  const m = f.main;
  const { page, col, rail } = stepPage(h("div", { class: "page-head" }, h("div", null,
    h("h2", null, "Sources"),
    h("p", { class: "lead" }, "Where each record came from (PRISMA “Identification”). Record the hit count and the search string of every database so the report can show them."))));
  col.append(statCards());

  const unassigned = S.records.filter((r) => Core.effectiveSources(r).includes(Core.UNASSIGNED)).length;
  if (unassigned) {
    col.append(callout("warn", "warn", `${plural(unassigned, "record")} ${unassigned === 1 ? "has" : "have"} no source`,
      c.sourceMode === "subcollection"
        ? "They sit directly in the review collection, not in a source subcollection. Move them into one subcollection per database, or, if they all came from one search, treat the collection as one search."
        : "Their “Library Catalog” field is empty. Fill it in Zotero, or choose another way to attribute sources.",
      [btn("Treat collection as one search", () => setSourceMode("single"), "primary", { disabled: !S.editable })]));
  }

  const modeDD = dropdown({ value: c.sourceMode, options: sourceModeOptions(c.collectionKey), onChange: setSourceMode, disabled: !S.editable, cls: "full" });
  const singleIn = h("input", { type: "text", value: c.singleSource, placeholder: "e.g. Scopus", disabled: !S.editable });
  singleIn.addEventListener("change", () => {
    const old = c.singleSource || "Database search";
    c.singleSource = singleIn.value.trim();
    const nu = c.singleSource || "Database search";
    if (old !== nu && c.sources[old] && !c.sources[nu]) {
      c.sources[nu] = c.sources[old];
      delete c.sources[old];
    }
    scheduleSave();
    reload().catch(fail);
  });
  const subToggle = toggle({
    checked: c.includeSubcollections, label: "Include items in subcollections", disabled: !S.editable,
    onChange: (v) => { c.includeSubcollections = v; scheduleSave(); reload().catch(fail); },
  });
  col.append(h("div", { class: "grid2", style: "margin-bottom:16px" },
    card("Where records come from", "database", [
      field("Source attribution", modeDD, MODE_HINT[c.sourceMode]),
      c.sourceMode === "single" ? field("Database name", singleIn, "Shown as the source in the PRISMA diagram.") : null,
      c.collectionKey && c.sourceMode !== "subcollection" ? subToggle : null,
    ]),
    card("Removed before screening", "layers", [
      h("table", { class: "data" }, h("tbody", null,
        h("tr", null, h("td", null, "Duplicates merged in Zotero (item in two or more sources)"), h("td", { class: "num" }, String(m.duplicatesMerged))),
        h("tr", null, h("td", null, "Duplicates tagged in Deduplication"), h("td", { class: "num" }, String(m.duplicatesTagged))),
        h("tr", null, h("td", null, "Marked ineligible by automation tools"), h("td", { class: "num" }, String(m.automation))),
        h("tr", null, h("td", null, "Removed for other reasons"), h("td", { class: "num" }, String(m.otherRemoved))))),
    ], { bodyStyle: "padding:4px 0" })));

  // sources table
  const counts = new Map();
  for (const e of [...m.databases, ...m.registers, ...f.other.sources]) counts.set(e.name, e.n);
  for (const name of Object.keys(c.sources)) if (!counts.has(name)) counts.set(name, 0);
  const tbody = h("tbody");
  for (const [name, n] of [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const cfg = c.sources[name] || (c.sources[name] = { type: Core.guessSourceType(name), reported: null, date: "", query: "" });
    const typeDD = dropdown({
      value: cfg.type, cls: "sm", options: SOURCE_TYPE_OPTIONS, disabled: !S.editable,
      onChange: (v) => { cfg.type = v; recompute(); scheduleSave(); renderTab(); },
    });
    const rep = h("input", { type: "number", class: "input-num", min: "0", step: "1", value: cfg.reported == null ? "" : String(cfg.reported), placeholder: "—", disabled: !S.editable });
    rep.addEventListener("change", () => {
      const v = rep.value.trim() === "" ? null : Math.max(0, Math.floor(Number(rep.value)));
      cfg.reported = Number.isFinite(v) ? v : null;
      recompute();
      scheduleSave();
      renderTab();
    });
    const date = h("input", { type: "text", class: "input-date", value: cfg.date || "", placeholder: "YYYY-MM-DD", disabled: !S.editable });
    date.addEventListener("change", () => { cfg.date = date.value.trim(); scheduleSave(); });
    const open = S.openQuery.has(name);
    const qBtn = h("button", { type: "button", class: "btn sm ghost", onclick: () => { if (open) S.openQuery.delete(name); else S.openQuery.add(name); renderTab(); } },
      icon(cfg.query ? "edit" : "plus"), cfg.query ? "Search string" : "Add search string");
    const mismatch = cfg.reported != null && cfg.reported !== n;
    tbody.append(h("tr", null,
      h("td", null, h("div", { class: "source-name" }, name),
        name === Core.UNASSIGNED ? h("div", { class: "small warn" }, "Records outside every source") : null),
      h("td", null, typeDD),
      h("td", { class: "num" }, h("b", { class: mismatch ? "warn" : "", title: mismatch ? "Differs from the count reported by the search" : null }, String(n))),
      h("td", { class: "num" }, rep),
      h("td", null, date),
      h("td", null, qBtn)));
    if (open) {
      const q = h("textarea", { rows: "3", placeholder: "Paste the exact search string as run, e.g. TITLE-ABS-KEY(…)", disabled: !S.editable }, cfg.query || "");
      q.addEventListener("change", () => { cfg.query = q.value; scheduleSave(); });
      tbody.append(h("tr", { class: "query-row" }, h("td", { colspan: "6" }, q)));
    }
  }
  col.append(card("Sources", "layers", [
    h("table", { class: "data" },
      h("thead", null, h("tr", null, h("th", null, "Source"), h("th", null, "Type"), h("th", { class: "num" }, "In Zotero"),
        h("th", { class: "num" }, "Reported by search"), h("th", null, "Searched on"), h("th", null, ""))),
      counts.size ? tbody : h("tbody", null, h("tr", null, h("td", { colspan: "6", class: "muted" }, "No records in scope yet.")))),
  ], {
    bodyStyle: "padding:8px 0 4px",
    foot: [h("span", { class: "hint" }, "Databases and registers go through title/abstract screening. Websites, organisations and citation searching go straight to full-text retrieval, as in the PRISMA 2020 template. An item in two source subcollections counts as two records identified and one duplicate removed.")],
  }));

  rail.append(searchDocCard([...counts.keys()]), guidanceCard("sources"),
    card("Where decisions are stored", "zotero", [
      h("p", { class: "rail-note" }, "Each decision is a tag on the Zotero item, so it syncs and can be filtered in the tag selector:"),
      h("p", { class: "row wrap" }, h("code", null, `${Core.tagPrefix(c.code)}ta=include`), h("code", null, `${Core.tagPrefix(c.code)}ft-reason=EC2`)),
      h("p", { class: "hint" }, "To move one item to another source, add the tag ", h("code", null, `${Core.tagPrefix(c.code)}src=<Source name>`), "."),
    ]));
  main.append(page);
}

/** PRISMA 2020 items 6 and 7, per source: hit count, search date and full search string recorded? */
function searchDocCard(names) {
  const rows = names.filter((n) => n !== Core.UNASSIGNED).sort((a, b) => a.localeCompare(b)).map((name) => {
    const cfg = S.config.sources[name] || {};
    const parts = [["Hits", cfg.reported != null], ["Date", !!cfg.date], ["Search string", !!(cfg.query || "").trim()]];
    return { name, parts, done: parts.every((x) => x[1]) };
  });
  const done = rows.filter((r) => r.done).length;
  return card("Search documentation", "search", [
    h("p", { class: "rail-note" }, "PRISMA 2020 asks for the date each source was last searched (item 6) and its full search strategy (item 7). Fill them in the Sources table."),
    rows.length
      ? h("ul", { class: "doc-list" }, rows.map((r) => h("li", { class: r.done ? "done" : null },
        h("span", { class: "doc-name", title: r.name }, r.name),
        h("span", { class: "doc-parts" }, r.parts.map(([label, ok]) => h("span", { class: `doc-part${ok ? " ok" : ""}`, title: `${label}: ${ok ? "recorded" : "missing"}` }, icon(ok ? "check" : "minus"), label))))))
      : h("p", { class: "muted" }, "No sources yet."),
  ], { right: rows.length ? pill(`${done}/${rows.length}`, done === rows.length ? "inc" : "maybe") : null });
}

// ====================================================================== dedup

function renderDedup(main) {
  const c = S.config;
  const m = S.flow.main;
  const tagged = S.records.filter((r) => r.decision.dup);
  const dupOnMerged = tagged.filter((r) => r.replaces.length);
  const uncounted = S.records.reduce((n, r) => n + (r.uncountedMerges || []).length, 0);

  const { page, col, rail } = stepPage(h("div", { class: "page-head" },
    h("div", null,
      h("h2", null, "Deduplication"),
      h("p", { class: "lead" },
        "Finds duplicates with Zotero’s own duplicate detection (the engine behind “Duplicate Items”) plus the same DOI or PMID, then merges them with Zotero’s own Merge. Merge here or in Zotero: either way every merged-away copy is counted under “Duplicate records removed” in the PRISMA diagram.")),
    h("div", { class: "row" },
      btn("Open Zotero’s Duplicate Items", openZoteroDuplicates, null, { icon: "zotero" }),
      btn("Find duplicates", scanDuplicates, "primary", { icon: "search", busy: true }))));
  main.append(page);

  const stat = (label, value, sub, cls) => h("div", { class: `stat${cls ? ` ${cls}` : ""}` },
    h("div", { class: "stat-label" }, label), h("div", { class: "stat-value" }, String(value)), h("div", { class: "stat-sub" }, sub));
  col.append(h("div", { class: "stats four" },
    stat("Duplicates removed", m.duplicates, "in the PRISMA diagram", "maybe"),
    stat("Merged copies", m.mergedCopies, "merged here or in Zotero"),
    stat("Tagged duplicates", m.duplicatesTagged, "kept as separate items"),
    stat("Records left", m.screened, "go to title/abstract screening")));

  if (uncounted) {
    col.append(callout("warn", "warn", `${plural(uncounted, "merge")} not counted`,
      "These records were merged in Zotero, but the merged-away copies are no longer in the trash, so the plugin cannot tell whether they came from this review’s searches. Count them if they did.",
      [btn("Count them as duplicates", async () => {
        const n = Core.countUncountedMerges(c, S.records);
        Core.syncMerged(c, S.records, {});
        recompute();
        await saveNow();
        renderTab();
        toast(`${plural(n, "merged copy", "merged copies")} counted as duplicates.`);
      }, null, { disabled: !S.editable })]));
  }
  if (dupOnMerged.length) {
    col.append(callout("warn", "warn", `${plural(dupOnMerged.length, "merged record")} still carry the duplicate tag`,
      "They were tagged as duplicates and then merged in Zotero, so the kept item inherited the tag and is left out of screening. Clear the tag to screen them.",
      [btn("Clear the tag", async () => { if (await decide(dupOnMerged.map((r) => r.id), { dup: false })) renderTab(); }, null, { disabled: !S.editable })]));
  }

  const groups = S.dedup.groups;
  if (groups) {
    const chosen = () => groups.filter((g, i) => !S.dedup.skip.has(i) && mergeable(g));
    const n = chosen().length;
    const mergeAll = btn(`Merge ${plural(n, "group")}`, () => mergeGroups(chosen()), "primary", { disabled: !n || !S.editable, busy: true, icon: "layers" });
    const list = h("div");
    groups.slice(0, S.dedup.limit).forEach((g, i) => list.append(dedupGroup(g, i)));
    if (groups.length > S.dedup.limit) {
      list.append(h("div", { class: "row" }, btn(`Show more (${groups.length - S.dedup.limit} hidden)`, () => { S.dedup.limit += 150; renderTab(); })));
    }
    const hidden = c.notDuplicates.length
      ? h("p", { class: "hint" }, `${plural(c.notDuplicates.length, "set")} marked “not duplicates” ${c.notDuplicates.length === 1 ? "is" : "are"} hidden. `,
        h("a", { href: "#", onclick: (e) => { e.preventDefault(); c.notDuplicates = []; scheduleSave(); scanDuplicates(); } }, "Show them again"))
      : null;
    col.append(card(groups.length ? `${plural(groups.length, "group")} found` : "No duplicates found", "layers",
      groups.length
        ? [h("p", { class: "hint" }, "Pick the record to keep in each group: Zotero moves the others’ notes, attachments, tags and collections onto it and puts them in the trash. The default is the most complete record (DOI, abstract, file, then the earliest added). Untick a group to leave it, or mark it “not duplicates” so it stops coming back."), list, hidden]
        : [h("p", { class: "muted" }, "Nothing to merge."), hidden],
      { right: groups.length ? h("div", { class: "row" }, btn("All", () => { S.dedup.skip.clear(); renderTab(); }, "sm"), btn("None", () => { groups.forEach((g, i) => S.dedup.skip.add(i)); renderTab(); }, "sm"), mergeAll) : null }));
  } else {
    col.append(card("Duplicate groups", "layers", h("div", { class: "empty-card" },
      icon("search"),
      h("b", null, "Not scanned yet"),
      h("p", { class: "muted" }, `Find duplicates compares the ${plural(S.records.length, "record")} in this review and lists each group found. Nothing changes in Zotero until you merge.`),
      btn("Find duplicates", scanDuplicates, "primary", { icon: "search", busy: true }))));
  }

  rail.append(guidanceCard("dedup"), card("How duplicates are matched", "search", h("ul", { class: "rail-list" },
    h("li", null, h("b", null, "Zotero"), " (as in Duplicate Items): the same DOI or ISBN, or the same title with publication years at most one apart and at least one author with the same last name and first initial."),
    h("li", null, h("b", null, "This plugin"), " adds: the same DOI or PubMed ID, or the same title with years at most one apart. Records with different DOIs stay apart (a preprint and its journal version)."),
    h("li", null, "Zotero merges only items of the same type. When a match mixes types (a book and an article), tag the copy as a duplicate instead."))));
  rail.append(card("Merging in Zotero instead", "zotero", h("ol", { class: "steps-list" },
    h("li", null, "Click ", h("b", null, "Open Zotero’s Duplicate Items"), ". It lists duplicates across the whole library, not only this review."),
    h("li", null, "Select a set, choose the master item and the field versions to keep, then click ", h("b", null, "Merge"), "."),
    h("li", null, "Come back here and click ", h("b", null, "Reload"), " in the banner (or press F5): each merged-away copy is counted as a duplicate. The plugin has to see the copies while they are in the Zotero trash, which Zotero empties after 30 days by default."))));

  if (tagged.length) {
    const untagAll = btn("Un-tag all", async () => {
      const ok = await modal({ title: "Remove all duplicate tags?", body: h("p", null, `${plural(tagged.length, "record")} will go back into title/abstract screening.`), confirmLabel: "Un-tag all", danger: true });
      if (ok && (await decide(tagged.map((r) => r.id), { dup: false }))) renderTab();
    }, "sm", { disabled: !S.editable });
    const tbody = h("tbody");
    for (const r of tagged.slice(0, 500)) {
      tbody.append(h("tr", null,
        h("td", null, h("div", null, r.title || "(untitled)"), h("div", { class: "hint" }, [r.creators, r.year, Core.effectiveSources(r).join(", ")].filter(Boolean).join(" · "))),
        h("td", { class: "small muted" }, r.doi || ""),
        h("td", { class: "num" }, btn("Un-tag", async () => { if (await decide([r.id], { dup: false })) renderTab(); }, "sm", { disabled: !S.editable }))));
    }
    col.append(card(`Tagged as duplicate, not merged (${tagged.length})`, "copy",
      [h("p", { class: "hint", style: "padding:0 18px" }, "Older method: both items stay in Zotero and the copy carries the tag ", h("code", null, `${Core.tagPrefix(c.code)}dup`), ". Still counted as duplicates; merging is cleaner."),
        h("table", { class: "data" }, tbody)],
      { right: untagAll, bodyStyle: "padding:8px 0" }));
  }
}

/** Run Zotero's duplicate detection plus the plugin's DOI/PMID/title matching over the review's records. */
async function scanDuplicates() {
  const t0 = Date.now();
  const candidates = S.records.filter((r) => Core.classify(r, S.config).origin === "main" && !Core.removedAs(r.decision));
  let zoteroSets = [];
  try {
    zoteroSets = await A.zoteroDuplicateSets(S.libraryID, candidates.map((r) => r.id));
  } catch (e) {
    Zotero.logError(e);
    toast("Zotero’s duplicate detection failed; showing DOI, PMID and title matches only.", { kind: "err" });
  }
  S.dedup.groups = Core.findDuplicateGroups(candidates, { zoteroSets, notDuplicates: S.config.notDuplicates });
  S.dedup.keep = new Map(S.dedup.groups.map((g, i) => [i, g.keepId]));
  S.dedup.skip = new Set();
  S.dedup.limit = 150;
  setStatus(`Duplicate scan: ${plural(S.dedup.groups.length, "group")} in ${Date.now() - t0} ms`);
  renderTab();
}

function openZoteroDuplicates() {
  const win = Zotero.getMainWindow();
  if (!win || !A.openZoteroDuplicates(win, S.libraryID)) {
    toast("Open Zotero’s main window first.", { kind: "err" });
    return;
  }
  win.focus();
}

/** The group with the user's choice of record to keep, as { ids, keepId }. */
function groupPlan(g) {
  const i = S.dedup.groups.indexOf(g);
  return { ids: g.ids, keepId: S.dedup.keep.get(i) ?? g.keepId };
}

/** Zotero merges only items of one type. */
function mergeable(g) {
  return new Set(g.ids.map((id) => S.byId.get(id).itemTypeID)).size === 1;
}

async function mergeGroups(gs) {
  if (!gs.length) return;
  const plans = gs.map(groupPlan).map((p) => ({
    keep: S.byId.get(p.keepId),
    others: p.ids.filter((id) => id !== p.keepId).map((id) => S.byId.get(id)),
  }));
  const copies = plans.reduce((n, p) => n + p.others.length, 0);
  const ok = await modal({
    title: gs.length === 1 ? "Merge this group in Zotero?" : `Merge ${gs.length} groups in Zotero?`,
    body: [
      h("p", null, `Each group is merged into the record marked Keep, exactly like Zotero’s own Merge: notes, attachments, tags and collections move to it, and the ${plural(copies, "other copy", "other copies")} go to the Zotero trash.`),
      h("p", null, "The copies are counted under “Duplicate records removed” in the PRISMA diagram. To undo, use Edit → Undo in Zotero’s main window, or restore them from the trash."),
    ],
    confirmLabel: gs.length === 1 ? "Merge" : `Merge ${gs.length} groups`,
  });
  if (!ok) return;
  // note the copies and their sources first, so they stay counted even if the trash is emptied right away
  for (const p of plans) Core.recordMerge(S.config, p.keep, p.others);
  await saveNow();
  const failed = [];
  let done = 0;
  setStatus(`Merging ${plural(plans.length, "group")}…`);
  for (const p of plans) {
    try {
      await A.mergeRecords(S.config.code, p.keep.id, p.others.map((r) => r.id));
      done++;
    } catch (e) {
      failed.push(`${truncate(p.keep.title, 60)}: ${e.message || e}`);
    }
  }
  S.dedup.groups = null;
  await reload();
  await saveNow();
  if (failed.length) toast(`${done} merged, ${failed.length} failed. ${failed[0]}`, { kind: "err", ms: 9000 });
  else toast(`Merged ${plural(done, "group")}; ${plural(copies, "copy", "copies")} moved to the Zotero trash.`, { kind: "include" });
}

function markNotDuplicates(g) {
  S.config.notDuplicates.push(g.ids.map((id) => S.byId.get(id).key));
  scheduleSave();
  const i = S.dedup.groups.indexOf(g);
  S.dedup.groups.splice(i, 1);
  // keep each remaining group's chosen record and tick state at its new index
  const keep = new Map();
  const skip = new Set();
  S.dedup.groups.forEach((x, j) => {
    const old = j < i ? j : j + 1;
    keep.set(j, S.dedup.keep.get(old));
    if (S.dedup.skip.has(old)) skip.add(j);
  });
  S.dedup.keep = keep;
  S.dedup.skip = skip;
  renderTab();
  toast("Marked as not duplicates; this group will not come back.");
}

const MATCH_LABEL = { Zotero: "Zotero match", DOI: "Same DOI", PMID: "Same PMID", "title+year": "Same title" };

function dedupGroup(g, i) {
  const skipped = S.dedup.skip.has(i);
  const canMerge = mergeable(g);
  const applyChk = h("input", { type: "checkbox", checked: !skipped && canMerge, disabled: !canMerge, title: "Include this group in “Merge all”" });
  applyChk.addEventListener("change", () => {
    if (applyChk.checked) S.dedup.skip.delete(i);
    else S.dedup.skip.add(i);
    renderTab();
  });
  const others = () => g.ids.filter((id) => id !== (S.dedup.keep.get(i) ?? g.keepId));
  const box = h("div", { class: `dgroup${skipped && canMerge ? " skipped" : ""}${canMerge ? "" : " mixed"}` },
    h("div", { class: "dhead" }, applyChk, h("b", null, `Group ${i + 1}`),
      g.reasons.map((r) => pill(MATCH_LABEL[r] || r, "acc")),
      h("span", { class: "grow" }),
      canMerge ? null : h("span", { class: "hint warn-text" }, "Different item types: Zotero cannot merge them"),
      btn("Not duplicates", () => markNotDuplicates(g), "sm ghost", { disabled: !S.editable }),
      canMerge
        ? btn("Merge", () => mergeGroups([g]), "sm", { icon: "layers", disabled: !S.editable, busy: true })
        : btn("Tag as duplicate", async () => { if (await decide(others(), { dup: true })) { S.dedup.groups = null; renderTab(); } }, "sm", { disabled: !S.editable })));
  for (const id of g.ids) {
    const r = S.byId.get(id);
    const keep = (S.dedup.keep.get(i) ?? g.keepId) === id;
    const radio = h("input", { type: "radio", name: `keep-${i}`, checked: keep });
    radio.addEventListener("change", () => { S.dedup.keep.set(i, id); renderTab(); });
    box.append(h("div", { class: `dmember${keep ? "" : " drop"}` },
      h("label", { class: "keep-toggle" }, radio, keep ? pill("Keep", "inc") : pill(canMerge ? "Merge in" : "Duplicate", "exc")),
      h("div", null,
        h("div", { class: "d-title" }, r.title || "(untitled)", r.year ? ` (${r.year})` : ""),
        h("div", { class: "d-meta" }, [
          r.creators, r.venue, canMerge ? null : r.itemType, `source: ${Core.effectiveSources(r).join(", ")}`,
          r.doi ? `DOI ${r.doi}` : "no DOI", r.abstract ? "abstract" : "no abstract", r.files ? "has file" : "no file", `added ${String(r.dateAdded).slice(0, 10)}`,
        ].filter(Boolean).join(" · "))),
      iconBtn("zotero", "Show in Zotero", () => showInZotero(id), { sm: true })));
  }
  return box;
}

// ====================================================================== screening

const STAGES = {
  ta: {
    field: "ta", reasonField: "ta-reason", reasonsKey: "taReasons", name: "Title/abstract",
    inStage: (r) => Core.inTAStage(r, S.config),
    buttons: ["include", "maybe", "exclude"],
  },
  ft: {
    field: "ft", reasonField: "ft-reason", reasonsKey: "ftReasons", name: "Full-text",
    inStage: (r) => Core.inFTStage(r, S.config),
    buttons: ["include", "maybe", "exclude", "not-retrieved"],
  },
};

const DEC = {
  include: { label: "Include", key: "I", icon: "check", past: "Included" },
  maybe: { label: "Maybe", key: "M", icon: "question", past: "Maybe" },
  exclude: { label: "Exclude", key: "E", icon: "x", past: "Excluded" },
  "not-retrieved": { label: "Not retrieved", key: "N", icon: "minus", past: "Not retrieved" },
};

const REMOVED_LABEL = { dup: "duplicate", auto: "automation tool", removed: "other reason" };

function decisionOf(stage, r) {
  return r.decision[STAGES[stage].field] || "undecided";
}

function termSource(t) {
  // escape regex metacharacters; a trailing * becomes a word-character wildcard
  return t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*$/, "[\\p{L}\\p{N}]*");
}

function termRegex(t) {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${termSource(t)})`, "iu");
}

function stageList(stage) {
  const st = STAGES[stage];
  const v = S.view[stage];
  let recs = v.filter === "removed"
    ? S.records.filter((r) => Core.classify(r, S.config).origin === "main" && Core.removedAs(r.decision))
    : S.records.filter(st.inStage);
  if (v.filter !== "all" && v.filter !== "removed") recs = recs.filter((r) => decisionOf(stage, r) === v.filter);
  if (v.reason) recs = recs.filter((r) => r.decision[st.reasonsKey].includes(v.reason));
  if (v.source) recs = recs.filter((r) => Core.effectiveSources(r).includes(v.source));
  if (v.tag) recs = recs.filter((r) => tagMatch(r, v.tag));
  if (v.keyword) {
    let re = null;
    try { re = termRegex(v.keyword); } catch (e) { re = null; }
    if (re) recs = recs.filter((r) => re.test(r.title) || re.test(r.abstract));
  }
  if (v.query) {
    const q = v.query.toLowerCase();
    recs = recs.filter((r) => `${r.title} ${r.creators} ${r.venue} ${r.doi} ${r.year || ""} ${r.abstract}`.toLowerCase().includes(q));
  }
  const byTitle = (a, b) => a.title.localeCompare(b.title) || a.id - b.id;
  const sorters = {
    title: byTitle,
    "year-desc": (a, b) => (b.year || 0) - (a.year || 0) || byTitle(a, b),
    "year-asc": (a, b) => (a.year || 9999) - (b.year || 9999) || byTitle(a, b),
    added: (a, b) => String(b.dateAdded).localeCompare(String(a.dateAdded)) || byTitle(a, b),
  };
  recs.sort(sorters[v.sort] || byTitle);
  return recs.map((r) => r.id);
}

/** Filters changed: rebuild the list order and everything that depends on it. */
function refilter(stage) {
  const v = S.view[stage];
  v.order = stageList(stage);
  v.limit = 500;
  if (!v.order.includes(v.current)) {
    v.current = v.order[0] ?? null;
    v.picker = null;
  }
  renderSidebar(stage);
  renderList(stage);
  renderDetail(stage);
}

/** A decision changed: repaint counts, rows and detail, keeping the list order. */
function refreshScreen(stage) {
  renderSidebar(stage);
  updateRows(stage);
  renderListMeta(stage);
  renderDetail(stage);
}

function renderLocked(main, stage) {
  const probs = Core.protocolProblems(S.config);
  main.append(h("div", { class: "locked-view" },
    h("div", { class: "lock-badge" }, icon("lock")),
    h("h2", null, `${STAGES[stage].name} screening is locked`),
    h("p", null, "Register the review protocol first: at least one research question, one inclusion criterion and one exclusion criterion. Every screening decision cites those criteria."),
    h("p", { class: "hint" }, probs.length ? `Still missing: ${probs.join(" ")}` : "The protocol is complete. It only needs to be registered."),
    h("div", { class: "row" }, btn("Open protocol", () => switchTab("protocol"), "primary", { icon: "book" }))));
}

function renderScreen(main, stage) {
  if (!Core.isRegistered(S.config)) {
    renderLocked(main, stage);
    return;
  }
  const v = S.view[stage];
  if (!v.order.length) v.order = stageList(stage);
  if (v.current == null || !S.byId.has(v.current) || !v.order.includes(v.current)) v.current = v.order[0] ?? null;

  const search = h("input", { type: "search", placeholder: "Search titles, authors, abstracts", value: v.query, id: `search-${stage}` });
  let timer;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => { v.query = search.value.trim(); refilter(stage); }, 200);
  });
  const sort = dropdown({
    value: v.sort, cls: "sm", align: "end",
    options: [
      { value: "title", label: "Title A–Z" },
      { value: "year-desc", label: "Newest first" },
      { value: "year-asc", label: "Oldest first" },
      { value: "added", label: "Recently added" },
    ],
    onChange: (val) => { v.sort = val; refilter(stage); },
  });
  main.append(h("div", { class: "screen" },
    h("aside", { class: "side", id: `side-${stage}` }),
    h("div", { class: "listcol" },
      h("div", { class: "list-tools" },
        h("div", { class: "row", style: "flex-wrap:nowrap" }, h("div", { class: "search-box" }, icon("search"), search), sort),
        h("div", { class: "list-meta", id: `meta-${stage}` })),
      h("div", { class: "list", id: `list-${stage}` })),
    h("div", { class: "detail", id: `detail-${stage}` })));
  renderSidebar(stage);
  renderList(stage);
  renderDetail(stage);
}

function renderSidebar(stage) {
  const side = $(`side-${stage}`);
  if (!side) return;
  const keepScroll = side.scrollTop;
  clear(side);
  const st = STAGES[stage];
  const v = S.view[stage];
  const c = S.config;
  const recs = S.records.filter(st.inStage);
  const n = { include: 0, exclude: 0, maybe: 0, "not-retrieved": 0, undecided: 0 };
  for (const r of recs) n[decisionOf(stage, r)]++;
  const total = recs.length;
  const decided = n.include + n.exclude + n["not-retrieved"];
  const pct = total ? Math.round((100 * decided) / total) : 0;

  side.append(h("div", { class: "side-block" },
    h("div", { class: "side-title" }, `${st.name} progress`),
    h("div", { class: "prog-big" }, String(decided), h("small", null, ` / ${total}`)),
    h("div", { class: "prog-sub" }, `${pct}% decided · ${n.maybe} maybe`),
    h("div", { class: "stackbar" }, ["include", "maybe", "exclude", "not-retrieved"].map((k) => (n[k]
      ? h("span", { class: k, style: `width:${(100 * n[k]) / total}%`, title: `${DEC[k].past}: ${n[k]}` }) : null)))));

  const facet = (val, label, cnt, dotCls) => h("button", {
    type: "button", class: `facet${v.filter === val ? " active" : ""}`,
    onclick: () => { v.filter = val; refilter(stage); },
  }, h("span", { class: `dot ${dotCls}` }), h("span", { class: "facet-label" }, label), h("span", { class: "facet-n" }, String(cnt)));
  const facets = [
    facet("all", "All", total, "all"),
    facet("undecided", "Undecided", n.undecided, "undecided"),
    facet("include", "Included", n.include, "include"),
    facet("maybe", "Maybe", n.maybe, "maybe"),
    facet("exclude", "Excluded", n.exclude, "exclude"),
  ];
  if (stage === "ft") facets.push(facet("not-retrieved", "Not retrieved", n["not-retrieved"], "not-retrieved"));
  if (stage === "ta") {
    const removed = S.records.filter((r) => Core.classify(r, c).origin === "main" && Core.removedAs(r.decision)).length;
    facets.push(facet("removed", "Removed before screening", removed, "removed"));
  }
  side.append(h("div", { class: "side-block" }, h("div", { class: "side-title" }, "Decision"), facets));

  const useCount = (id) => recs.filter((r) => r.decision[st.reasonsKey].includes(id)).length;
  const rfacet = (x, kind) => h("button", {
    type: "button", class: `facet${v.reason === x.id ? " active" : ""}`, title: `${x.id}: ${x.text}`,
    onclick: () => { v.reason = v.reason === x.id ? null : x.id; refilter(stage); },
  }, h("span", { class: `code ${kind}` }, x.id), h("span", { class: "facet-label" }, x.text), h("span", { class: "facet-n" }, String(useCount(x.id))));
  side.append(h("div", { class: "side-block" },
    h("div", { class: "side-title" }, "Reasons"),
    h("div", { class: "side-sub" }, "Inclusion criteria"), c.protocol.include.map((x) => rfacet(x, "include")),
    h("div", { class: "side-sub" }, "Exclusion criteria"), c.protocol.exclude.map((x) => rfacet(x, "exclude"))));

  const tfacet = (key, kids, cnt, title) => h("button", {
    type: "button", class: `facet${v.tag === key ? " active" : ""}`, title,
    onclick: () => {
      v.tag = v.tag === key ? null : key;
      // labels mostly sit on records already decided: show every decision rather than an empty "Undecided" list
      if (v.tag && v.filter === "undecided") v.filter = "all";
      refilter(stage);
    },
  }, kids, h("span", { class: "facet-n" }, String(cnt)));
  const tagCount = (key) => recs.filter((r) => tagMatch(r, key)).length;
  side.append(h("div", { class: "side-block" },
    h("div", { class: "side-title" }, "Research questions", h("span", { class: "grow" }), iconBtn("book", "Open the protocol", () => switchTab("protocol"), { sm: true })),
    c.protocol.rqs.map((x) => tfacet(`rq:${x.id}`, [h("span", { class: "code rq" }, x.id), h("span", { class: "facet-label wrap" }, x.text)], tagCount(`rq:${x.id}`), "Show records marked with this research question")),
    tfacet("rq:none", [h("span", { class: "code none" }, "—"), h("span", { class: "facet-label" }, "None marked yet")], tagCount("rq:none"), "Records not marked with any research question")));
  side.append(h("div", { class: "side-block" },
    h("div", { class: "side-title" }, "Labels"),
    c.labels.length
      ? c.labels.map((name) => tfacet(`label:${name}`, [icon("tag"), h("span", { class: "facet-label" }, name)], tagCount(`label:${name}`), `Show records labelled “${name}”`))
      : h("div", { class: "hint", style: "padding:0 6px" }, "No labels yet. Add them in the protocol, or type one on a record (L).")));

  const srcCounts = new Map();
  for (const r of recs) for (const s of Core.effectiveSources(r)) srcCounts.set(s, (srcCounts.get(s) || 0) + 1);
  if (srcCounts.size > 1) {
    side.append(h("div", { class: "side-block" }, h("div", { class: "side-title" }, "Sources"),
      [...srcCounts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([s, cnt]) => h("button", {
        type: "button", class: `facet${v.source === s ? " active" : ""}`,
        onclick: () => { v.source = v.source === s ? null : s; refilter(stage); },
      }, icon("database"), h("span", { class: "facet-label" }, s), h("span", { class: "facet-n" }, String(cnt))))));
  }

  if (stage === "ft") {
    const missing = recs.filter((r) => !r.files && r.decision.ft !== "not-retrieved");
    side.append(h("div", { class: "side-block" }, h("div", { class: "side-title" }, "Full texts"),
      h("div", { class: "prog-sub" }, `${recs.length - missing.length} with a file · ${missing.length} without`),
      h("div", { style: "padding:0 6px" }, btn("Find available PDFs", async () => {
        setStatus(`Looking for full texts for ${missing.length} records… (see Zotero’s progress window)`);
        const items = await Zotero.Items.getAsync(missing.map((r) => r.id));
        await Zotero.Attachments.addAvailableFiles(items);
        for (const r of missing) A.refreshRecord(r, S.config);
        const got = missing.filter((r) => r.files).length;
        toast(`${got} of ${missing.length} now have a file.`);
        refreshScreen(stage);
      }, "sm", { icon: "search", disabled: !missing.length || !S.editable, busy: true }))));
  }

  side.append(keywordBlock(stage));


  side.append(guidanceSideBlock(stage));

  side.append(h("div", { class: "side-block" }, h("div", { class: "side-title" }, "Options"),
    h("div", { style: "padding:0 6px" }, toggle({ checked: v.autoAdvance, label: "Next record after a decision", onChange: (val) => { v.autoAdvance = val; } }))));
  side.scrollTop = keepScroll;
}

function keywordBlock(stage) {
  const v = S.view[stage];
  const hl = S.config.highlight;
  const chips = (kind) => h("div", { class: "kw-chips" }, hl[kind].map((t) => {
    const x = h("span", { class: "kw-x", title: "Remove keyword" }, icon("x"));
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      hl[kind] = hl[kind].filter((y) => y !== t);
      if (v.keyword === t) v.keyword = null;
      scheduleSave();
      refilter(stage);
    });
    return h("span", {
      class: `kw ${kind}${v.keyword === t ? " active" : ""}`, title: "Show only records containing this keyword",
      onclick: () => { v.keyword = v.keyword === t ? null : t; refilter(stage); },
    }, t, S.editable ? x : null);
  }));
  const adder = (kind) => {
    const inp = h("input", { type: "text", class: `kw-add ${kind}`, placeholder: kind === "include" ? "+ add inclusion keyword" : "+ add exclusion keyword", disabled: !S.editable });
    inp.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const t = inp.value.trim();
      if (t && !hl[kind].includes(t)) {
        hl[kind].push(t);
        scheduleSave();
        refilter(stage);
        const again = document.querySelector(`#side-${stage} input.kw-add.${kind}`);
        if (again) again.focus();
      }
    });
    return inp;
  };
  return h("div", { class: "side-block" },
    h("div", { class: "side-title" }, "Keywords"),
    h("div", { class: "side-sub" }, "Highlight green"), chips("include"), adder("include"),
    h("div", { class: "side-sub" }, "Highlight red"), chips("exclude"), adder("exclude"),
    h("div", { class: "hint", style: "padding:4px 6px 0" }, "Click a keyword to filter. A trailing * matches any ending: robot*."));
}

function renderListMeta(stage) {
  const el = $(`meta-${stage}`);
  if (!el) return;
  clear(el);
  const v = S.view[stage];
  const chip = (label, onClear) => h("span", { class: "fchip" }, h("span", null, label),
    h("button", { type: "button", title: "Clear filter", onclick: onClear }, icon("x")));
  append(el,
    h("span", null, plural(v.order.length, "record")),
    v.reason ? chip(`Reason ${v.reason}`, () => { v.reason = null; refilter(stage); }) : null,
    v.keyword ? chip(`Keyword “${v.keyword}”`, () => { v.keyword = null; refilter(stage); }) : null,
    v.source ? chip(v.source, () => { v.source = null; refilter(stage); }) : null,
    v.tag ? chip(tagFilterLabel(v.tag), () => { v.tag = null; refilter(stage); }) : null);
}

function firstAuthor(r) {
  const a = String(r.creators || "").split("; ").filter(Boolean);
  return a.length ? `${a[0]}${a.length > 1 ? " et al." : ""}` : "";
}

function recRow(stage, r) {
  const st = STAGES[stage];
  const v = S.view[stage];
  const d = r.decision;
  const dec = d[st.field] || null;
  const rm = Core.removedAs(d);
  const reasons = d[st.reasonsKey];
  const problem = rm ? null : Core.reasonProblem(S.config, dec, reasons);
  return h("div", { class: `rec${r.id === v.current ? " current" : ""}`, dataset: { id: String(r.id) }, onclick: () => select(stage, r.id) },
    h("span", { class: `stripe ${rm ? "" : dec || ""}` }),
    h("div", { class: "rec-body" },
      h("div", { class: "rec-title" }, r.title || "(untitled)"),
      h("div", { class: "rec-meta" }, [firstAuthor(r), r.year, r.venue].filter(Boolean).join(" · ")),
      recTags(r)),
    h("div", { class: "rec-side" },
      rm ? h("span", { class: "tag-dec removed" }, REMOVED_LABEL[rm])
        : dec ? h("span", { class: `tag-dec ${dec}${problem ? " problem" : ""}`, title: problem ? problemText(problem) : null }, DEC[dec].past) : null,
      reasons.length && !rm ? h("span", { class: "codes", title: reasons.map((id) => Core.reasonLabel(S.config, id)).join("\n") }, reasons.join(" ")) : null));
}

function recTags(r) {
  const d = r.decision;
  if (!d.rqs.length && !d.labels.length) return null;
  const rqTitle = (id) => { const x = Core.criterion(S.config, id); return x ? `${x.id}: ${x.text}` : `${id} (not in the protocol)`; };
  return h("div", { class: "rec-tags" },
    d.rqs.map((id) => h("span", { class: "mini rq", title: rqTitle(id) }, id)),
    d.labels.slice(0, 3).map((x) => h("span", { class: "mini lab" }, x)),
    d.labels.length > 3 ? h("span", { class: "mini more", title: d.labels.slice(3).join(", ") }, `+${d.labels.length - 3}`) : null);
}

function renderList(stage) {
  const v = S.view[stage];
  const list = $(`list-${stage}`);
  if (!list) return;
  clear(list);
  renderListMeta(stage);
  if (!v.order.length) {
    const done = v.filter === "undecided" && !v.query && !v.reason && !v.keyword && !v.source && !v.tag;
    list.append(h("div", { class: "empty" }, icon(done ? "check" : "search"),
      h("b", null, done ? "Nothing left to decide here" : "No records match"),
      h("div", null, done ? "Pick another decision filter on the left to review what you decided." : "Clear a filter or change the search.")));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const id of v.order.slice(0, v.limit)) {
    const r = S.byId.get(id);
    if (r) frag.append(recRow(stage, r));
  }
  list.append(frag);
  if (v.order.length > v.limit) {
    list.append(h("div", { class: "more" }, btn(`Show more (${v.order.length - v.limit} hidden)`, () => { v.limit += 1000; renderList(stage); }, "sm")));
  }
  const cur = list.querySelector(".rec.current");
  if (cur) cur.scrollIntoView({ block: "nearest" });
}

function updateRows(stage) {
  const list = $(`list-${stage}`);
  if (!list) return;
  for (const row of list.querySelectorAll(".rec")) {
    const r = S.byId.get(Number(row.dataset.id));
    if (r) row.replaceWith(recRow(stage, r));
  }
}

function select(stage, id) {
  const v = S.view[stage];
  if (v.current !== id) v.picker = null;
  v.current = id;
  const list = $(`list-${stage}`);
  if (list) {
    for (const row of list.querySelectorAll(".rec.current")) row.classList.remove("current");
    const row = list.querySelector(`.rec[data-id="${id}"]`);
    if (row) {
      row.classList.add("current");
      row.scrollIntoView({ block: "nearest" });
    }
  }
  renderDetail(stage);
  const pane = $(`detail-${stage}`);
  if (pane) pane.scrollTop = 0;
}

function move(stage, delta) {
  const v = S.view[stage];
  if (!v.order.length) return;
  let i = v.order.indexOf(v.current);
  i = i < 0 ? 0 : Math.min(v.order.length - 1, Math.max(0, i + delta));
  if (i >= v.limit) {
    v.limit = i + 200;
    renderList(stage);
  }
  select(stage, v.order[i]);
}

function highlighted(text) {
  const el = h("span");
  const terms = [];
  for (const t of S.config.highlight.include) terms.push([termSource(t), "hi-inc"]);
  for (const t of S.config.highlight.exclude) terms.push([termSource(t), "hi-exc"]);
  if (!terms.length || !text) {
    el.textContent = text || "";
    return el;
  }
  let re;
  try {
    re = new RegExp(`(?<![\\p{L}\\p{N}])(${terms.map((t) => t[0]).join("|")})`, "giu");
  } catch (e) {
    el.textContent = text;
    return el;
  }
  const classOf = (match) => {
    for (const [src, cls] of terms) {
      if (new RegExp(`^(?:${src})$`, "iu").test(match)) return cls;
    }
    return "hi-inc";
  };
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (!m[0]) { re.lastIndex++; continue; }
    if (m.index > last) el.append(text.slice(last, m.index));
    el.append(h("mark", { class: classOf(m[0]) }, m[0]));
    last = m.index + m[0].length;
  }
  if (last < text.length) el.append(text.slice(last));
  return el;
}

function problemText(p) {
  return {
    missing: "No reason recorded. Every include and exclude must cite a criterion.",
    unknown: "Cites a reason that is not in the protocol (free text, or a removed criterion).",
    "wrong-kind": "Cites the wrong kind of criterion (an exclusion criterion on an include, or the reverse).",
  }[p] || "";
}

function verdictBox(stage, r) {
  const st = STAGES[stage];
  const d = r.decision;
  const rm = Core.removedAs(d);
  if (rm) {
    return h("div", { class: "verdict removed" }, icon("layers"), h("div", { class: "v-body" },
      h("div", { class: "v-title" }, `Removed before screening: ${REMOVED_LABEL[rm]}`),
      h("div", { class: "hint" }, "Its screening decision is ignored. Undo it from the ⋯ menu.")));
  }
  const cur = d[st.field];
  if (!cur) return null;
  const reasons = d[st.reasonsKey];
  const problem = Core.reasonProblem(S.config, cur, reasons);
  const canEdit = (cur === "include" || cur === "exclude") && S.editable;
  return h("div", { class: `verdict ${cur}` }, icon(DEC[cur].icon),
    h("div", { class: "v-body" },
      h("div", { class: "v-title" }, `${DEC[cur].past} at ${stage === "ta" ? "title/abstract" : "full text"}`),
      reasons.length ? h("ul", null, reasons.map((id, i) => {
        const cr = Core.criterion(S.config, id);
        return h("li", null, h("b", null, cr ? cr.id : "?"), h("span", null, cr ? cr.text : id),
          i === 0 && reasons.length > 1 && cur === "exclude" ? h("span", { class: "hint" }, " · primary") : null);
      })) : null,
      problem ? h("div", { class: "v-problem" }, problemText(problem)) : null),
    canEdit ? btn(reasons.length ? "Change reasons" : "Add reason", () => openPicker(stage, cur), "sm", { icon: "edit" }) : null);
}

function renderPicker(stage) {
  const pk = S.view[stage].picker;
  const isInc = pk.decision === "include";
  const list = S.config.protocol[isInc ? "include" : "exclude"];
  const opts = list.map((x, i) => {
    const at = pk.sel.indexOf(x.id);
    return h("button", { type: "button", class: `opt${at >= 0 ? " on" : ""}`, onclick: () => togglePick(stage, x.id) },
      h("span", { class: "box" }, at >= 0 ? icon("check") : null),
      h("span", { class: "opt-id" }, x.id),
      h("span", { class: "opt-text" }, x.text),
      at === 0 && pk.sel.length > 1 && !isInc ? h("span", { class: "primary-tag" }, "primary") : null,
      i < 9 ? h("kbd", null, String(i + 1)) : null);
  });
  const n = pk.sel.length;
  const confirm = h("button", { type: "button", class: "btn primary", disabled: !n, onclick: () => commitPick(stage) },
    icon(DEC[pk.decision].icon), n ? `${DEC[pk.decision].label} · ${pk.sel.join(", ")}` : DEC[pk.decision].label, h("kbd", null, "↵"));
  return h("div", { class: `picker ${pk.decision}` },
    h("div", { class: "picker-head" },
      h("b", null, isInc ? "Why include? Tick every inclusion criterion this record meets." : "Why exclude? Tick the exclusion criteria that apply."),
      h("span", { class: "hint" }, "1–9 toggle · Enter confirm · Esc cancel")),
    h("div", { class: "picker-opts" }, opts.length ? opts : h("div", { class: "hint" }, "The protocol has no criteria of this kind. Amend the protocol to add one.")),
    h("div", { class: "picker-foot" },
      h("span", { class: "hint" }, !n ? "Pick at least one criterion." : n > 1 && !isInc ? "The first one ticked is the primary reason counted in the PRISMA diagram." : ""),
      h("button", { type: "button", class: "btn", onclick: () => cancelPick(stage) }, "Cancel"),
      confirm));
}

function moreItems(stage, r) {
  const d = r.decision;
  const items = [
    { label: "Show in Zotero", icon: "zotero", onClick: () => showInZotero(r.id) },
    r.doi ? { label: "Open DOI", sub: r.doi, icon: "external", onClick: () => Zotero.launchURL(`https://doi.org/${r.doi}`) } : null,
    r.url ? { label: "Open URL", sub: truncate(r.url, 60), icon: "external", onClick: () => Zotero.launchURL(r.url) } : null,
  ];
  if (stage === "ft") {
    items.push("-",
      { label: "Open file", icon: "file", kbd: "O", disabled: !r.files, onClick: () => openFile(r.id) },
      { label: "Find full text", icon: "search", disabled: !S.editable, onClick: () => findFullText(stage, r) });
  } else {
    const flag = (key, label) => ({
      label, checked: !!d[key], disabled: !S.editable,
      onClick: async () => { if (await decide([r.id], { [key]: !d[key] })) refreshScreen(stage); },
    });
    items.push("-", { head: "Removed before screening" },
      flag("dup", "Duplicate"), flag("auto", "Ineligible by automation tool"), flag("removed", "Removed for another reason"));
  }
  return items;
}

async function findFullText(stage, r) {
  setStatus("Looking for an open-access full text…");
  try {
    const att = await Zotero.Attachments.addAvailableFile(Zotero.Items.get(r.id));
    A.refreshRecord(r, S.config);
    if (att) toast("Full text attached.");
    else toast("No open-access full text found. Attach it in Zotero, or mark the report “Not retrieved” (N).", { kind: "maybe", ms: 7000 });
  } catch (e) {
    fail(e);
  }
  refreshScreen(stage);
}

function fullTextBlock(stage, r) {
  const fc = r.files
    ? h("div", { class: "filecard" }, icon("file"),
      h("div", { class: "fc-body" }, h("b", null, r.pdf > 1 ? `${r.pdf} PDFs attached` : r.pdf ? "PDF attached" : "File attached"), h("span", { class: "hint" }, "Opens in its own reader window.")),
      btn("Open", () => openFile(r.id), "primary", { icon: "eye", kbd: "O" }))
    : h("div", { class: "filecard none" }, icon("file"),
      h("div", { class: "fc-body" }, h("b", null, "No full text attached"), h("span", { class: "hint" }, "Find an open-access copy, attach one in Zotero, or mark the report “Not retrieved” (N).")),
      btn("Find full text", () => findFullText(stage, r), null, { icon: "search", disabled: !S.editable, busy: true }));
  const study = h("input", { type: "text", value: r.decision.study || "", placeholder: "e.g. Smith2020", disabled: !S.editable });
  study.addEventListener("change", async () => {
    if (await decide([r.id], { study: study.value.trim() || null })) {
      renderSidebar(stage);
      toast(study.value.trim() ? `Study ID set to ${study.value.trim()}.` : "Study ID cleared.");
    }
  });
  return [fc, h("div", { class: "studybox" }, h("span", { class: "label" }, "Study ID"), study,
    h("span", { class: "hint" }, "Same ID on several reports = one study in the PRISMA count."))];
}

function renderDetail(stage) {
  const st = STAGES[stage];
  const v = S.view[stage];
  const pane = $(`detail-${stage}`);
  if (!pane) return;
  clear(pane);
  const r = v.current != null ? S.byId.get(v.current) : null;
  if (!r) {
    pane.append(h("div", { class: "empty" }, icon("file"), h("b", null, "No record selected"), h("div", null, "Pick one from the list.")));
    return;
  }
  const d = r.decision;
  const cur = d[st.field] || null;
  const rm = Core.removedAs(d);
  const ro = !S.editable || !!rm;
  const pk = v.picker;

  const decBtns = st.buttons.map((val) => {
    const D = DEC[val];
    return h("button", {
      type: "button", class: `dec ${val}${cur === val ? " on" : ""}${pk && pk.decision === val ? " pending" : ""}`,
      disabled: ro, title: val === "include" || val === "exclude" ? `${D.label}: pick the criteria (${D.key})` : `${D.label} (${D.key})`,
      onclick: () => act(stage, val),
    }, icon(D.icon), D.label, h("kbd", null, D.key));
  });
  const idx = v.order.indexOf(r.id);
  const bar = h("div", { class: "dbar" },
    h("div", { class: "dbtns" }, decBtns),
    iconBtn("undo", "Back to undecided (U)", () => act(stage, null), { disabled: ro || !cur }),
    h("div", { class: "dnav" },
      iconBtn("left", "Previous (K)", () => move(stage, -1), { disabled: idx <= 0 }),
      h("span", { class: "pos" }, idx >= 0 ? `${idx + 1} / ${v.order.length}` : "—"),
      iconBtn("right", "Next (J)", () => move(stage, +1), { disabled: idx < 0 || idx >= v.order.length - 1 }),
      menuButton(iconBtn("more", "More actions"), () => moreItems(stage, r))));

  // Wide panes: the article on the left, decision, full text and tags on the right. Narrow panes
  // keep one column (decision, article head, tags, full text, abstract) through CSS order.
  const verdict = pk ? renderPicker(stage) : verdictBox(stage, r);
  const content = h("div", { class: "dcontent" },
    h("div", { class: "dmain" },
      h("div", { class: "d-head" },
        h("h2", { class: "art-title" }, highlighted(r.title || "(untitled)")),
        r.creators ? h("div", { class: "art-authors" }, r.creators) : null,
        h("div", { class: "art-meta" }, [r.venue, r.year, r.itemType].filter(Boolean).join(" · ")),
        h("div", { class: "chips" },
          Core.effectiveSources(r).map((s) => h("span", { class: "chip", title: "Source" }, icon("database"), s)),
          r.doi ? h("button", { type: "button", class: "chip", title: "Open DOI", onclick: () => Zotero.launchURL(`https://doi.org/${r.doi}`) }, icon("external"), `DOI ${r.doi}`) : null,
          r.pmid ? h("span", { class: "chip" }, `PMID ${r.pmid}`) : null,
          h("button", { type: "button", class: "chip", onclick: () => showInZotero(r.id) }, icon("zotero"), "Show in Zotero"))),
      h("div", { class: "d-abstract" },
        h("div", { class: "section-label" }, "Abstract"),
        r.abstract ? h("div", { class: "abstract" }, highlighted(r.abstract)) : h("p", { class: "faint" }, "No abstract in Zotero."))),
    h("div", { class: "dside" },
      h("div", { class: "d-decision" },
        h("div", { class: "section-label wide-only" }, "Decision"),
        verdict || h("p", { class: "hint wide-only undecided-hint" }, `Undecided. ${st.buttons.map((val) => `${DEC[val].key} ${DEC[val].label.toLowerCase()}`).join(" · ")}. Include and exclude ask for the criteria.`),
        d.conflicts.length ? callout("warn", "warn", "Conflicting tags", `Two values for: ${d.conflicts.join(", ")}. Deciding again fixes it.`) : null),
      stage === "ft" ? h("div", { class: "d-ft" }, h("div", { class: "section-label wide-only" }, "Full text"), fullTextBlock(stage, r)) : null,
      h("div", { class: "d-tags" }, tagBox(stage, r, ro))));
  pane.append(bar, content);
}

/** A decision button or key. Include/exclude open the criteria picker; the rest commit at once. */
async function act(stage, value) {
  const v = S.view[stage];
  const r = S.byId.get(v.current);
  if (!r || Core.removedAs(r.decision) || !S.editable) return;
  if (value === "include" || value === "exclude") {
    openPicker(stage, value);
    return;
  }
  v.picker = null;
  await commit(stage, r, value, []);
}

function openPicker(stage, decision) {
  const st = STAGES[stage];
  const v = S.view[stage];
  const r = S.byId.get(v.current);
  if (!r) return;
  const kind = Core.reasonKind(decision);
  const sel = r.decision[st.field] === decision
    ? r.decision[st.reasonsKey].filter((id) => { const c = Core.criterion(S.config, id); return c && c.kind === kind; })
    : [];
  v.picker = { decision, sel };
  renderDetail(stage);
  const pane = $(`detail-${stage}`);
  if (pane) pane.scrollTop = 0;
}

function togglePick(stage, id) {
  const pk = S.view[stage].picker;
  if (!pk) return;
  const i = pk.sel.indexOf(id);
  if (i >= 0) pk.sel.splice(i, 1);
  else pk.sel.push(id);
  renderDetail(stage);
}

function cancelPick(stage) {
  S.view[stage].picker = null;
  renderDetail(stage);
}

async function commitPick(stage) {
  const v = S.view[stage];
  const pk = v.picker;
  if (!pk) return;
  if (!pk.sel.length) {
    toast("Pick at least one criterion (keys 1–9).", { kind: "err" });
    return;
  }
  const r = S.byId.get(v.current);
  if (r) await commit(stage, r, pk.decision, pk.sel.slice());
}

async function commit(stage, r, value, reasons) {
  const st = STAGES[stage];
  const v = S.view[stage];
  const d = r.decision;
  const prev = { [st.field]: d[st.field] || null, [st.reasonField]: Core.reasonValue(d[st.reasonsKey]) };
  const fields = { [st.field]: value, [st.reasonField]: Core.reasonValue(reasons) };
  if (!(await decide([r.id], fields))) return;
  v.picker = null;
  S.undo = { stage, id: r.id, fields: prev };
  const label = value ? `${DEC[value].past}${reasons.length ? ` · ${reasons.join(", ")}` : ""}` : "Decision cleared";
  toast(`${label} — ${truncate(r.title, 60)}`, { kind: value || undefined, action: { label: "Undo", icon: "undo", onClick: () => undo() } });
  setStatus(`${truncate(r.title, 70)} → ${label}`);
  refreshScreen(stage);
  if (value && v.autoAdvance) move(stage, +1);
}

async function undo() {
  const u = S.undo;
  if (!u) return;
  S.undo = null;
  if (!(await decide([u.id], u.fields))) return;
  toast("Decision undone.");
  if (S.tab === u.stage && Core.isRegistered(S.config)) {
    refreshScreen(u.stage);
    if (S.view[u.stage].order.includes(u.id)) select(u.stage, u.id);
  }
}

async function openFile(itemID) {
  try {
    const att = await A.bestAttachment(itemID);
    if (!att) {
      toast("No file attached.", { kind: "maybe" });
      return;
    }
    if (att.attachmentReaderType) await Zotero.Reader.open(att.id, null, { openInWindow: true });
    else await Zotero.getActiveZoteroPane().viewAttachment([att.id]);
  } catch (e) {
    fail(e);
  }
}

async function showInZotero(itemID) {
  try {
    const win = Zotero.getMainWindow();
    if (!win) return;
    win.focus();
    await win.ZoteroPane.selectItem(itemID);
  } catch (e) {
    fail(e);
  }
}

// ====================================================================== data extraction

/** Included reports (full-text includes), the rows of the extraction table. */
function exRows() {
  return Core.extractionRows(S.config, S.records);
}

function exStatus(r) {
  if (S.config.extraction.done[r.key]) return "done";
  return Core.filledFields(S.config, r.key) ? "started" : "todo";
}

function exList() {
  const v = S.ex;
  const q = v.query.toLowerCase();
  let rows = exRows();
  if (v.filter === "open") rows = rows.filter((r) => exStatus(r) !== "done");
  else if (v.filter === "done") rows = rows.filter((r) => exStatus(r) === "done");
  if (q) rows = rows.filter((r) => `${r.title} ${r.creators} ${r.venue} ${r.year || ""} ${r.decision.study || ""}`.toLowerCase().includes(q));
  return rows.sort((a, b) => (a.title || "").localeCompare(b.title || "")).map((r) => r.id);
}

/** How many reports have a value for each field. */
function exValueCounts() {
  const counts = new Map();
  for (const vals of Object.values(S.config.extraction.values)) {
    for (const [id, v] of Object.entries(vals)) if (Core.isFilled(v)) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

/** A form or value change: save, and refresh the counts shortly after (not on every keystroke). */
function exDirty(r) {
  scheduleSave();
  clearTimeout(S.exTimer);
  S.exTimer = setTimeout(() => {
    recompute();
    if (S.tab === "extract" && S.ex.mode === "entry") {
      renderExSidebar();
      if (r) updateExRow(r);
    }
  }, 250);
}

function renderExtract(main) {
  const ex = S.config.extraction;
  if (S.ex.mode == null) S.ex.mode = ex.fields.length ? "entry" : "design";
  if (S.ex.mode === "design" || !ex.fields.length) renderExtractDesign(main);
  else renderExtractEntry(main);
}

/** After outside changes: keep the field being typed in, refresh the counts and the list. */
function refreshExtract() {
  if (S.ex.mode !== "entry" || !$("list-ex")) {
    renderTab();
    return;
  }
  S.ex.order = exList();
  renderExSidebar();
  renderExList();
  const r = S.ex.current != null ? S.byId.get(S.ex.current) : null;
  if (!r || !exRows().includes(r)) renderExDetail();
}

// ---------------------------------------------------------------- form designer

function renderExtractDesign(main) {
  const ex = S.config.extraction;
  const counts = exValueCounts();
  const included = exRows().length;
  const { page, col, rail } = stepPage(h("div", { class: "page-head" },
    h("div", null,
      h("h2", null, "Data extraction form"),
      h("p", { class: "lead" }, "Define what you record from each included report: the columns of your extraction table. Then fill them in report by report and export the table as CSV.")),
    h("div", { class: "row" },
      btn(ex.fields.length ? "Extract data" : "Add a field first", () => { S.ex.mode = "entry"; renderTab(); }, "primary", { icon: "right", disabled: !ex.fields.length }))));

  const list = h("div", { class: "xf-list" });
  ex.fields.forEach((f, i) => list.append(fieldEditorRow(f, i, counts.get(f.id) || 0)));
  if (!ex.fields.length) {
    list.append(h("div", { class: "empty-card" }, icon("table"), h("b", null, "No fields yet"),
      h("p", { class: "muted" }, "Typical fields: study design, sample size, setting, intervention, outcome measures, main result. Pick a type for each: answers given as yes/no or from a list are charted on the report.")));
  }
  const add = menuButton(h("button", { type: "button", class: "btn sm", disabled: !S.editable, id: "xf-add" }, icon("plus"), "Add field", icon("chevron", "dd-chev")),
    Object.entries(Core.EXTRACTION_TYPES).map(([type, t]) => ({ label: t.label, sub: t.hint, onClick: () => addExField(type) })), { align: "start" });
  col.append(card("Fields", "layers", [list, h("div", { class: "xf-add" }, add)], { sub: ex.fields.length ? plural(ex.fields.length, "field") : null }));

  rail.append(
    card("How it works", "info", h("ul", { class: "rail-list" },
      h("li", null, h("b", null, "Who is in the table: "), `the reports included at full text (${included} now). Reports you include later join it.`),
      h("li", null, h("b", null, "Field IDs "), "(D1, D2…) never change and are not reused, so the CSV columns stay stable."),
      h("li", null, h("b", null, "Changing the type "), "is possible until a report has a value for the field."),
      h("li", null, h("b", null, "Values are stored "), "in the review note in Zotero, with the rest of the review. They sync with the library.")), { cls: "rail-card" }),
    guidanceCard("extract"));
  main.append(page);
}

function fieldEditorRow(f, i, used) {
  const ex = S.config.extraction;
  const ro = !S.editable;
  const T = Core.EXTRACTION_TYPES;
  const name = h("input", { type: "text", value: f.name, placeholder: "Field name, e.g. Sample size", disabled: ro, maxlength: "120", dataset: { fieldName: f.id } });
  name.addEventListener("input", () => { f.name = name.value; exDirty(); });
  name.addEventListener("change", () => {
    f.name = name.value.replace(/\s+/g, " ").trim();
    name.value = f.name;
    exDirty();
  });
  const type = dropdown({
    value: f.type, cls: "sm xf-type-dd", disabled: ro || used > 0,
    title: used ? `${plural(used, "report")} already have a value, so the type is fixed` : "Field type",
    options: Object.entries(T).map(([value, t]) => ({ value, label: t.label, sub: t.hint })),
    onChange: (val) => {
      f.type = val;
      if (!T[val].options) f.options = [];
      exDirty();
      renderTab();
    },
  });
  const help = h("input", { type: "text", value: f.help, placeholder: "Instructions shown while extracting (optional)", disabled: ro, maxlength: "300" });
  help.addEventListener("change", () => {
    f.help = help.value.replace(/\s+/g, " ").trim();
    help.value = f.help;
    exDirty();
  });
  let opts = null;
  if (T[f.type].options) {
    const stray = exRows().filter((r) => Core.strayOptions(f, (ex.values[r.key] || {})[f.id]).length).length;
    const ta = h("textarea", { class: "autosize", rows: "2", placeholder: "One option per line", disabled: ro, dataset: { fieldOptions: f.id } }, f.options.join("\n"));
    ta.addEventListener("input", () => autosize(ta));
    ta.addEventListener("change", () => {
      f.options = Core.cleanOptions(ta.value.split("\n"));
      exDirty();
      renderTab();
    });
    opts = h("div", { class: "xf-opts" },
      h("span", { class: "label" }, "Options"), ta,
      stray ? h("div", { class: "hint warn-text" }, `${plural(stray, "report")} ${stray === 1 ? "has" : "have"} an answer that is no longer in this list. It is kept, flagged while extracting, and left out of the chart.`)
        : !f.options.length ? h("div", { class: "hint warn-text" }, "Add at least one option.") : null);
    autosizeAll(opts);
  }
  return h("div", { class: "xf-row", dataset: { field: f.id } },
    h("span", { class: "crit-id xf-id" }, f.id),
    h("div", { class: "xf-main" },
      h("div", { class: "xf-line" }, name, type),
      help, opts,
      used ? h("div", { class: "hint" }, `Filled in for ${plural(used, "report")}.`) : null),
    h("div", { class: "xf-tools" },
      iconBtn("up", "Move up", () => moveExField(i, -1), { disabled: ro || i === 0 }),
      iconBtn("down", "Move down", () => moveExField(i, +1), { disabled: ro || i === ex.fields.length - 1 }),
      iconBtn("trash", used ? `Delete the field and its ${plural(used, "value")}` : "Delete the field", () => deleteExField(f, used).catch(fail), { disabled: ro })));
}

function addExField(type) {
  const f = Core.addField(S.config.extraction, type, "");
  exDirty();
  renderTab();
  const inp = document.querySelector(`input[data-field-name="${f.id}"]`);
  if (inp) {
    inp.scrollIntoView({ block: "nearest" });
    inp.focus();
  }
}

function moveExField(i, delta) {
  const list = S.config.extraction.fields;
  const j = i + delta;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  exDirty();
  renderTab();
}

async function deleteExField(f, used) {
  if (used && !(await modal({
    title: `Delete ${f.id}${f.name ? ` “${f.name}”` : ""}?`,
    body: h("p", null, `This also deletes the values recorded for ${plural(used, "report")}. It cannot be undone. Export the extraction table first if you may need them.`),
    confirmLabel: "Delete field and values",
    danger: true,
  }))) return;
  Core.removeField(S.config.extraction, f.id);
  exDirty();
  renderTab();
  toast(`${f.id} deleted.`);
}

// ---------------------------------------------------------------- extraction, report by report

function renderExtractEntry(main) {
  const v = S.ex;
  if (!exRows().length) {
    const { page, col, rail } = stepPage(h("div", { class: "page-head" },
      h("div", null, h("h2", null, "Data extraction"),
        h("p", { class: "lead" }, "Fill in the extraction form for each report you included at full text.")),
      h("div", { class: "row" }, btn("Edit form", () => { v.mode = "design"; renderTab(); }, null, { icon: "edit" }))));
    col.append(h("section", { class: "card" }, h("div", { class: "empty-card" }, icon("file"), h("b", null, "No included reports yet"),
      h("p", { class: "muted" }, "Reports you include at full text appear here, ready for extraction."),
      btn("Go to full-text screening", () => switchTab("ft"), null, { icon: "right" }))));
    rail.append(guidanceCard("extract"));
    main.append(page);
    return;
  }
  v.order = exList();
  if (v.current == null || !v.order.includes(v.current)) v.current = v.order[0] ?? null;
  const search = h("input", { type: "search", placeholder: "Search titles, authors, study IDs", value: v.query, id: "search-ex" });
  let timer;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      v.query = search.value.trim();
      v.order = exList();
      renderExList();
    }, 200);
  });
  main.append(h("div", { class: "screen xscreen" },
    h("aside", { class: "side", id: "side-ex" }),
    h("div", { class: "listcol" },
      h("div", { class: "list-tools" },
        h("div", { class: "search-box" }, icon("search"), search),
        h("div", { class: "list-meta", id: "meta-ex" })),
      h("div", { class: "list", id: "list-ex" })),
    h("div", { class: "detail", id: "detail-ex" })));
  renderExSidebar();
  renderExList();
  renderExDetail();
}

function renderExSidebar() {
  const side = $("side-ex");
  if (!side) return;
  const keep = side.scrollTop;
  clear(side);
  const v = S.ex;
  const ex = S.config.extraction;
  const p = Core.extractionProgress(S.config, S.records);
  const pct = p.total ? Math.round((100 * p.done) / p.total) : 0;
  side.append(h("div", { class: "side-block" },
    h("div", { class: "side-title" }, "Extraction progress"),
    h("div", { class: "prog-big" }, String(p.done), h("small", null, ` / ${p.total}`)),
    h("div", { class: "prog-sub" }, `${pct}% done · ${p.started} started`),
    h("div", { class: "stackbar" },
      p.done ? h("span", { class: "include", style: `width:${(100 * p.done) / p.total}%`, title: `Done: ${p.done}` }) : null,
      p.started ? h("span", { class: "maybe", style: `width:${(100 * p.started) / p.total}%`, title: `Started: ${p.started}` }) : null)));
  const facet = (val, label, n, dot) => h("button", {
    type: "button", class: `facet${v.filter === val ? " active" : ""}`, dataset: { filter: val },
    onclick: () => {
      v.filter = val;
      v.order = exList();
      if (!v.order.includes(v.current)) v.current = v.order[0] ?? null;
      renderExSidebar();
      renderExList();
      renderExDetail();
    },
  }, h("span", { class: `dot ${dot}` }), h("span", { class: "facet-label" }, label), h("span", { class: "facet-n" }, String(n)));
  side.append(h("div", { class: "side-block" },
    h("div", { class: "side-title" }, "Show"),
    facet("open", "Not done", p.todo + p.started, "undecided"),
    facet("done", "Done", p.done, "include"),
    facet("all", "All included reports", p.total, "all")));
  side.append(h("div", { class: "side-block" },
    h("div", { class: "side-title" }, "Form"),
    h("ul", { class: "rq-list xf-side-list" }, ex.fields.map((f) => h("li", null, h("b", null, f.id), h("span", null, f.name || "Untitled field")))),
    h("div", { class: "side-actions" },
      btn("Edit form", () => { v.mode = "design"; renderTab(); }, "sm", { icon: "edit" }),
      btn("Export CSV", exportExtraction, "sm", { icon: "download" }))));
  side.append(guidanceSideBlock("extract"));
  side.scrollTop = keep;
}

function exRow(r) {
  const st = exStatus(r);
  const n = Core.filledFields(S.config, r.key);
  const total = S.config.extraction.fields.length;
  return h("div", { class: `rec${r.id === S.ex.current ? " current" : ""}`, dataset: { id: String(r.id) }, onclick: () => exSelect(r.id) },
    h("span", { class: `stripe ${st === "done" ? "include" : st === "started" ? "maybe" : ""}` }),
    h("div", { class: "rec-body" },
      h("div", { class: "rec-title" }, r.title || "(untitled)"),
      h("div", { class: "rec-meta" }, [firstAuthor(r), r.year, r.venue].filter(Boolean).join(" · "))),
    h("div", { class: "rec-side" },
      st === "done" ? h("span", { class: "tag-dec include" }, "Done") : null,
      h("span", { class: "codes", title: `${n} of ${total} fields filled in` }, `${n}/${total}`)));
}

function renderExList() {
  const v = S.ex;
  const list = $("list-ex");
  if (!list) return;
  clear(list);
  const meta = $("meta-ex");
  if (meta) {
    clear(meta);
    meta.append(h("span", null, plural(v.order.length, "report")));
    if (v.query) meta.append(h("span", { class: "fchip" }, h("span", null, `“${v.query}”`)));
  }
  if (!v.order.length) {
    const done = v.filter === "open" && !v.query;
    list.append(h("div", { class: "empty" }, icon(done ? "check" : "search"),
      h("b", null, done ? "Every included report is done" : "No reports match"),
      h("div", null, done ? "Pick “Done” or “All” on the left to review them, or export the table." : "Clear the search or pick another filter.")));
    return;
  }
  for (const id of v.order) {
    const r = S.byId.get(id);
    if (r) list.append(exRow(r));
  }
  const cur = list.querySelector(".rec.current");
  if (cur) cur.scrollIntoView({ block: "nearest" });
}

function updateExRow(r) {
  const row = document.querySelector(`#list-ex .rec[data-id="${r.id}"]`);
  if (row) row.replaceWith(exRow(r));
}

function exSelect(id) {
  S.ex.current = id;
  for (const row of document.querySelectorAll("#list-ex .rec.current")) row.classList.remove("current");
  const row = document.querySelector(`#list-ex .rec[data-id="${id}"]`);
  if (row) {
    row.classList.add("current");
    row.scrollIntoView({ block: "nearest" });
  }
  renderExDetail();
  const pane = $("detail-ex");
  if (pane) pane.scrollTop = 0;
}

function exMove(delta) {
  const v = S.ex;
  if (!v.order.length) return;
  let i = v.order.indexOf(v.current);
  i = i < 0 ? 0 : Math.min(v.order.length - 1, Math.max(0, i + delta));
  exSelect(v.order[i]);
}

function renderExDetail() {
  const pane = $("detail-ex");
  if (!pane) return;
  clear(pane);
  const v = S.ex;
  const r = v.current != null ? S.byId.get(v.current) : null;
  if (!r) {
    pane.append(h("div", { class: "empty" }, icon("file"), h("b", null, "No report selected"), h("div", null, "Pick one from the list.")));
    return;
  }
  const ex = S.config.extraction;
  const done = !!ex.done[r.key];
  const idx = v.order.indexOf(r.id);
  const bar = h("div", { class: "dbar" },
    h("div", { class: "dbtns" },
      h("button", {
        type: "button", id: "ex-done", class: `dec include${done ? " on" : ""}`, disabled: !S.editable,
        title: done ? "Done. Click to reopen (D)" : "Mark the report done (D)", onclick: () => toggleExDone(r),
      }, icon("check"), done ? "Done" : "Mark as done", h("kbd", null, "D"))),
    done ? h("span", { class: "hint" }, `Done ${fmtDate(ex.done[r.key])}`) : null,
    h("div", { class: "dnav" },
      iconBtn("left", "Previous (K)", () => exMove(-1), { disabled: idx <= 0 }),
      h("span", { class: "pos" }, idx >= 0 ? `${idx + 1} / ${v.order.length}` : "—"),
      iconBtn("right", "Next (J)", () => exMove(+1), { disabled: idx < 0 || idx >= v.order.length - 1 })));

  const fileCard = r.files
    ? h("div", { class: "filecard" }, icon("file"),
      h("div", { class: "fc-body" }, h("b", null, r.pdf > 1 ? `${r.pdf} PDFs attached` : r.pdf ? "PDF attached" : "File attached"), h("span", { class: "hint" }, "Opens in its own reader window.")),
      btn("Open", () => openFile(r.id), "primary", { icon: "eye", kbd: "O" }))
    : h("div", { class: "filecard none" }, icon("file"),
      h("div", { class: "fc-body" }, h("b", null, "No full text attached"), h("span", { class: "hint" }, "Attach the PDF to the item in Zotero.")));
  const head = h("div", { class: "x-head" },
    h("h2", { class: "art-title" }, r.title || "(untitled)"),
    r.creators ? h("div", { class: "art-authors" }, r.creators) : null,
    h("div", { class: "art-meta" }, [r.venue, r.year, r.itemType].filter(Boolean).join(" · ")),
    h("div", { class: "chips" },
      r.decision.study ? h("span", { class: "chip", title: "Study ID" }, icon("layers"), r.decision.study) : null,
      Core.effectiveSources(r).map((s) => h("span", { class: "chip", title: "Source" }, icon("database"), s)),
      r.doi ? h("button", { type: "button", class: "chip", title: "Open DOI", onclick: () => Zotero.launchURL(`https://doi.org/${r.doi}`) }, icon("external"), `DOI ${r.doi}`) : null,
      h("button", { type: "button", class: "chip", onclick: () => showInZotero(r.id) }, icon("zotero"), "Show in Zotero")));
  const form = h("div", { class: "xform", id: "xform" }, ex.fields.map((f) => fieldInput(r, f)));
  pane.append(bar, h("div", { class: "xcontent" },
    h("div", { class: "x-main" }, head, h("div", { class: "section-label" }, "Extraction form"), form),
    h("div", { class: "x-side" }, fileCard,
      h("div", { class: "x-abstract" }, h("div", { class: "section-label" }, "Abstract"),
        r.abstract ? h("div", { class: "abstract" }, r.abstract) : h("p", { class: "faint" }, "No abstract in Zotero.")))));
  autosizeAll(pane);
}

function setExValue(r, id, value) {
  const ex = S.config.extraction;
  const vals = ex.values[r.key] || (ex.values[r.key] = {});
  if (value == null) delete vals[id];
  else vals[id] = value;
  if (!Object.keys(vals).length) delete ex.values[r.key];
  exDirty(r);
}

/** One field of the form for one report. Typed fields save as you type; numbers and dates when you leave the box. */
function fieldInput(r, f) {
  const vals = S.config.extraction.values[r.key] || {};
  const v = vals[f.id];
  const ro = !S.editable;
  const wrap = h("div", { class: "xf", dataset: { field: f.id } });
  const err = h("div", { class: "xf-err", hidden: true });
  const set = (raw) => {
    const res = Core.parseFieldValue(f, raw);
    if (res.error) {
      err.textContent = res.error;
      err.hidden = false;
      wrap.classList.add("invalid");
      return false;
    }
    err.hidden = true;
    wrap.classList.remove("invalid");
    setExValue(r, f.id, res.value);
    return true;
  };
  const redraw = () => {
    const next = fieldInput(r, f);
    wrap.replaceWith(next);
    const b = next.querySelector("button.on, button");
    if (b) b.focus();
  };
  let control;
  switch (f.type) {
    case "text":
      control = h("textarea", { class: "autosize", rows: "1", disabled: ro, placeholder: "Type here" }, v == null ? "" : String(v));
      control.addEventListener("input", () => {
        autosize(control);
        set(control.value);
      });
      break;
    case "number":
    case "date":
      control = h("input", { type: "text", class: "xf-short", value: v == null ? "" : String(v), disabled: ro, placeholder: Core.EXTRACTION_TYPES[f.type].hint });
      control.addEventListener("input", () => {
        err.hidden = true;
        wrap.classList.remove("invalid");
      });
      control.addEventListener("change", () => {
        if (!set(control.value)) return;
        const now = (S.config.extraction.values[r.key] || {})[f.id];
        control.value = now == null ? "" : String(now);
      });
      break;
    case "yesno": {
      const b = (val, label) => h("button", {
        type: "button", class: `seg-btn${v === val ? " on" : ""}`, disabled: ro, "aria-pressed": String(v === val),
        onclick: () => { set(v === val ? null : val); redraw(); },
      }, label);
      control = h("div", { class: "seg", role: "group" }, b(true, "Yes"), b(false, "No"));
      break;
    }
    default: { // one, many
      const cur = Core.isFilled(v) ? [].concat(v) : [];
      const has = (o) => cur.some((x) => String(x).toLowerCase() === o.toLowerCase());
      const chips = f.options.map((o) => h("button", {
        type: "button", class: `opt-chip${has(o) ? " on" : ""}`, disabled: ro, "aria-pressed": String(has(o)),
        onclick: () => {
          if (f.type === "one") set(has(o) ? null : o);
          else set(has(o) ? cur.filter((x) => String(x).toLowerCase() !== o.toLowerCase()) : cur.concat(o));
          redraw();
        },
      }, f.type === "many" ? icon(has(o) ? "check" : "plus") : null, o));
      const stray = Core.strayOptions(f, v).map((o) => h("button", {
        type: "button", class: "opt-chip on stray", disabled: ro, title: "No longer among the field's options. Click to remove it.",
        onclick: () => {
          set(f.type === "one" ? null : cur.filter((x) => x !== o));
          redraw();
        },
      }, icon("warn"), o, icon("x")));
      control = h("div", { class: "opt-row", role: "group" }, chips, stray,
        f.options.length ? null : h("span", { class: "hint" }, "No options yet. Add them with Edit form."));
    }
  }
  append(wrap,
    h("div", { class: "xf-label" },
      h("span", { class: "xf-id" }, f.id),
      h("span", { class: "xf-name" }, f.name || "Untitled field"),
      h("span", { class: "xf-type" }, f.type === "many" ? "pick several" : f.type === "one" ? "pick one" : Core.EXTRACTION_TYPES[f.type].label.toLowerCase())),
    f.help ? h("div", { class: "hint xf-help" }, f.help) : null,
    control, err);
  return wrap;
}

function toggleExDone(r) {
  if (!S.editable) return;
  const ex = S.config.extraction;
  const nowDone = !ex.done[r.key];
  if (nowDone) ex.done[r.key] = new Date().toISOString();
  else delete ex.done[r.key];
  clearTimeout(S.exTimer);
  scheduleSave();
  recompute();
  renderExSidebar();
  updateExRow(r);
  const i = S.ex.order.indexOf(r.id);
  if (nowDone && i >= 0 && i < S.ex.order.length - 1) {
    exSelect(S.ex.order[i + 1]);
    toast(Core.filledFields(S.config, r.key) ? "Marked done." : "Marked done, with no field filled in.", {
      kind: "include",
      action: { label: "Undo", onClick: () => { delete ex.done[r.key]; scheduleSave(); recompute(); renderExSidebar(); updateExRow(r); exSelect(r.id); } },
    });
  } else {
    renderExDetail();
  }
}

function exportExtraction() {
  const rows = exRows().sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  return saveFile(`${fileBase()}-extraction.csv`, "CSV", "*.csv", Core.extractionCSV(rows, S.config));
}

/** Keys on the data extraction step. Returns true when handled. */
function exKey(e) {
  if (S.ex.mode !== "entry" || !S.config.extraction.fields.length || !$("list-ex")) return false;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === "j" || k === "ArrowDown") exMove(+1);
  else if (k === "k" || k === "ArrowUp") exMove(-1);
  else if (k === "d") {
    const r = S.byId.get(S.ex.current);
    if (r) toggleExDone(r);
  } else if (k === "o") {
    if (S.ex.current != null) openFile(S.ex.current);
  } else if (k === "/") $("search-ex").focus();
  else return false;
  return true;
}

// ====================================================================== report: analysis charts

/** On-screen chart colours from the theme (light or dark); exports use the charts' light defaults. */
function chartColors() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(n).trim();
  return { surface: v("--surface"), text: v("--text"), text2: v("--text-2"), grid: v("--border"), bar: v("--accent"), track: v("--chart-track") };
}

/**
 * A chart card: the chart drawn to the card's width, a hover/focus tooltip per mark, a table view
 * and an SVG export. o: { key, title, icon, sub, note, empty, svg(width, colors), table: { head, rows } }.
 */
function chartCard(o) {
  const wrap = h("div", { class: "chart-wrap" });
  const tip = h("div", { class: "chart-tip", role: "tooltip" });
  tip.hidden = true;
  let asTable = false;
  const draw = () => {
    if (!wrap.isConnected) return;
    clear(wrap);
    if (o.empty) {
      wrap.append(h("p", { class: "chart-empty" }, o.empty));
      return;
    }
    if (asTable) {
      wrap.append(h("table", { class: "data" },
        h("thead", null, h("tr", null, o.table.head.map((x, i) => h("th", { class: i ? "num" : null }, x)))),
        h("tbody", null, o.table.rows.map((row) => h("tr", null, row.map((x, i) => h("td", { class: i ? "num" : null }, String(x))))))));
      return;
    }
    const w = Math.max(240, Math.floor(wrap.clientWidth || 480));
    const doc = new DOMParser().parseFromString(o.svg(w, chartColors()), "image/svg+xml");
    wrap.append(document.importNode(doc.documentElement, true), tip);
  };
  const place = (x, y) => {
    const b = wrap.getBoundingClientRect();
    tip.style.left = `${Math.max(4, Math.min(x - b.left + 12, b.width - tip.offsetWidth - 4))}px`;
    tip.style.top = `${Math.max(4, y - b.top - tip.offsetHeight - 10)}px`;
  };
  const show = (t, x, y) => {
    tip.textContent = t.getAttribute("data-tip");
    tip.hidden = false;
    place(x, y);
  };
  wrap.addEventListener("mousemove", (e) => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (t) show(t, e.clientX, e.clientY);
    else tip.hidden = true;
  });
  wrap.addEventListener("mouseleave", () => { tip.hidden = true; });
  wrap.addEventListener("focusin", (e) => {
    const t = e.target.closest && e.target.closest("[data-tip]");
    if (!t) return;
    const b = t.getBoundingClientRect();
    show(t, b.left + b.width / 2 - 12, b.top + 8);
  });
  wrap.addEventListener("focusout", () => { tip.hidden = true; });
  const right = o.empty ? null : h("div", { class: "row chart-tools" },
    toggle({ checked: false, label: "Table", title: "Show the numbers as a table", onChange: (val) => { asTable = val; draw(); } }),
    iconBtn("download", "Save as SVG", () => saveFile(`${fileBase()}-${o.key}.svg`, "SVG image", "*.svg", o.svg(640, null)).catch(fail)));
  const el = card(o.title, o.icon, [wrap, o.note ? h("p", { class: "hint chart-note" }, o.note) : null], { sub: o.sub, right, cls: "chart-card" });
  el.dataset.chart = o.key;
  S.charts.push(draw);
  requestAnimationFrame(draw);
  return el;
}

function analysisSection() {
  const c = S.config;
  S.charts = [];
  const cards = [];
  const py = Core.includedPerYear(c, S.records);
  const included = py.bars.reduce((sum, b) => sum + b.n, 0) + py.none;
  cards.push(chartCard({
    key: "per-year", title: "Included reports per year", icon: "chart",
    sub: included ? plural(included, "report") : null,
    empty: !included ? "No included reports yet." : !py.bars.length ? "None of the included reports has a year in Zotero." : null,
    note: py.none ? `${plural(py.none, "report")} without a year in Zotero ${py.none === 1 ? "is" : "are"} not shown.` : null,
    svg: (w, colors) => Charts.columnChart(py.bars, { width: w, height: 220, colors, title: "Included reports per year" }),
    table: { head: ["Year", "Reports"], rows: py.bars.map((b) => [b.label, b.n]).concat(py.none ? [["No year", py.none]] : []) },
  }));
  const ps = Core.includedPerSource(c, S.records, S.flow);
  cards.push(chartCard({
    key: "per-source", title: "Included of identified, per source", icon: "database",
    empty: !ps.length ? "No sources yet." : null,
    note: "Records identified in each source, and how many of them became included reports. A report found in several sources counts in each.",
    svg: (w, colors) => Charts.meterList(ps.map((x) => ({ name: x.name, value: x.included, total: x.identified })), { width: w, colors, title: "Included of identified, per source" }),
    table: { head: ["Source", "Identified", "Included", "Share"], rows: ps.map((x) => [x.name, x.identified, x.included, x.identified ? `${Math.round((100 * x.included) / x.identified)}%` : "—"]) },
  }));
  const charted = c.extraction.fields.filter((f) => f.type === "yesno" || f.type === "one" || f.type === "many");
  for (const f of charted) {
    const d = Core.fieldDistribution(f, c, S.records);
    const title = `${f.id} · ${f.name || "Untitled field"}`;
    cards.push(chartCard({
      key: `field-${f.id}`, title, icon: "chart",
      sub: `${d.filled} of ${d.total} answered`,
      empty: !d.bars.length ? "The field has no options yet." : !d.filled ? "No answers yet." : null,
      note: [f.type === "many" ? "Several answers per report, so the bars can add up to more than the reports." : null,
        d.stray ? `${plural(d.stray, "answer")} no longer among the options ${d.stray === 1 ? "is" : "are"} left out.` : null].filter(Boolean).join(" ") || null,
      svg: (w, colors) => Charts.barChart(d.bars, { width: w, colors, of: d.filled, title }),
      table: { head: ["Answer", "Reports", "Share of answered"], rows: d.bars.map((b) => [b.label, b.n, d.filled ? `${Math.round((100 * b.n) / d.filled)}%` : "—"]) },
    }));
  }
  return h("section", { class: "analysis" },
    h("div", { class: "analysis-head" },
      h("h3", null, "Analysis"),
      h("span", { class: "hint" }, charted.length
        ? "Included reports only. Each chart has a table view and an SVG export for the manuscript."
        : "Included reports only. Yes/no and pick fields of the data extraction form are charted here too."),
      charted.length ? null : btn("Open data extraction", () => switchTab("extract"), "sm ghost", { icon: "right" })),
    h("div", { class: "analysis-grid" }, cards));
}

// ====================================================================== report

function currentSVG() {
  return PrismaDiagram.render(S.flow, { title: S.diagramTitle ? S.config.name : null });
}

function fileBase() {
  return `prisma-${S.config.code}-${new Date().toISOString().slice(0, 10)}`;
}

async function saveFile(defaultName, filterTitle, mask, data) {
  const { FilePicker } = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
  const fp = new FilePicker();
  fp.init(window, "Save", fp.modeSave);
  fp.appendFilter(filterTitle, mask);
  fp.defaultString = defaultName;
  const rv = await fp.show();
  if (rv !== fp.returnOK && rv !== fp.returnReplace) return null;
  const path = fp.file;
  if (typeof data === "string") await Zotero.File.putContentsAsync(path, data);
  else await IOUtils.write(path, data);
  toast(`Saved ${path}`);
  setStatus(`Saved ${path}`);
  return path;
}

async function svgToPNG(svg, scale) {
  const img = new Image();
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = () => reject(new Error("Could not rasterise the diagram"));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(img.naturalWidth * scale);
  canvas.height = Math.ceil(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

const exportSVG = () => saveFile(`${fileBase()}.svg`, "SVG image", "*.svg", currentSVG());
const exportPNG = async () => saveFile(`${fileBase()}.png`, "PNG image", "*.png", await svgToPNG(currentSVG(), 2));
const exportProtocol = () => saveFile(`${fileBase()}-protocol.md`, "Markdown", "*.md", Core.protocolMarkdown(S.config));

function exportRow(iconName, title, desc, fn) {
  const b = h("button", { type: "button", class: "export" }, icon(iconName), h("span", { class: "ex-body" }, h("b", null, title), h("span", null, desc)));
  b.addEventListener("click", async () => {
    b.disabled = true;
    try { await fn(); } catch (e) { fail(e); }
    b.disabled = false;
  });
  return b;
}

function renderReport(main) {
  const flow = S.flow;
  const c = S.config;
  const page = h("div", { class: "page" });
  page.append(h("div", { class: "page-head" },
    h("div", null,
      h("h2", null, "PRISMA 2020 report"),
      h("p", { class: "lead" }, "The flow diagram follows your decisions live. Export it with the decision log and the protocol for the methods section and the supplementary material.")),
    flow.complete ? pill("Complete", "inc", "check") : pill(plural(flow.warnings.length, "open item"), "maybe", "warn")));

  const wrap = h("div", { class: "diagram-wrap" });
  const svgDoc = new DOMParser().parseFromString(currentSVG(), "image/svg+xml");
  wrap.append(document.importNode(svgDoc.documentElement, true));
  const diagram = h("section", { class: "card" },
    h("div", { class: "card-head" }, icon("flow"), h("h3", null, "Flow diagram"), h("span", { class: "grow" }),
      toggle({ checked: S.diagramTitle, label: "Show title", onChange: (val) => { S.diagramTitle = val; renderTab(); } }),
      menuButton(h("button", { type: "button", class: "btn sm" }, icon("download"), "Export", icon("chevron", "dd-chev")), [
        { label: "Save as SVG", sub: "Vector, for the manuscript", icon: "download", onClick: () => exportSVG().catch(fail) },
        { label: "Save as PNG (2×)", icon: "download", onClick: () => exportPNG().catch(fail) },
        { label: "Copy SVG", icon: "copy", onClick: () => { Zotero.Utilities.Internal.copyTextToClipboard(currentSVG()); toast("SVG copied to the clipboard."); } },
      ])),
    wrap);

  const m = flow.main;
  const reasonTable = (rows, empty) => (rows.length
    ? h("table", { class: "data" }, h("tbody", null, rows.map((x) => h("tr", null, h("td", null, x.reason), h("td", { class: "num" }, String(x.n))))))
    : h("p", { class: "muted", style: "padding:0 18px" }, empty));
  const ftRows = m.excludedReasons.concat(flow.other.excludedReasons.map((x) => ({ reason: `${x.reason} (other methods)`, n: x.n })));
  // Wide windows: diagram | counts and reasons | status and exports. Narrower: the counts go under the diagram.
  const colA = h("div", { class: "report-a" }, diagram, labelReportCard(flow.labels));
  const colB = h("div", { class: "report-b" },
    card("Counts", "layers", h("table", { class: "data" }, h("tbody", null, Core.flowSummaryLines(flow).map((l) => {
      const i = l.indexOf(":");
      return h("tr", null, h("td", null, l.slice(0, i)), h("td", { class: "num" }, l.slice(i + 1).trim()));
    }))), { bodyStyle: "padding:6px 0" }),
    h("div", null,
      card("Full-text exclusions by primary reason", "x", reasonTable(ftRows, "None yet."), { bodyStyle: "padding:6px 0" }),
      card("Title/abstract exclusions by primary reason", "x", reasonTable(m.taExcludedReasons || [], "None yet."), { bodyStyle: "padding:6px 0" })));

  const status = flow.complete
    ? callout("ok", "check", "Pipeline complete", "Every record has a final decision with a reason. The diagram is final.")
    : card("Before you report", "warn", h("ul", { class: "warnings" }, flow.warnings.map((w) => h("li", null, icon("warn"), h("span", null, w)))));
  const rows = S.records.slice().sort((a, b) => a.title.localeCompare(b.title));
  const exports = card("Exports", "download", h("div", { class: "export-list" },
    exportRow("download", "Flow diagram (SVG)", "Vector image for the manuscript", exportSVG),
    exportRow("download", "Flow diagram (PNG)", "2× raster image", exportPNG),
    exportRow("note", "Decision log (CSV)", "Every record, its decisions and cited criteria", () => saveFile(`${fileBase()}-decisions.csv`, "CSV", "*.csv", Core.decisionsCSV(rows, c))),
    exportRow("book", "Protocol (Markdown)", "Research questions, criteria, amendments", exportProtocol),
    c.extraction.fields.length
      ? exportRow("table", "Data extraction (CSV)", `${plural(c.extraction.fields.length, "field")} for each included report`, exportExtraction)
      : exportRow("table", "Data extraction (CSV)", "Define the form in the Data extraction step first", () => switchTab("extract")),
    exportRow("layers", "Counts (JSON)", "All PRISMA numbers, machine-readable", () => saveFile(`${fileBase()}-counts.json`, "JSON", "*.json", JSON.stringify({
      review: { name: c.name, code: c.code, scope: A.scopeLabel(S.libraryID, S.collectionKey) },
      protocol: c.protocol,
      generated: new Date().toISOString(),
      flow,
    }, null, 2))),
    exportRow("zotero", "Write summary to review note", "Counts and protocol, stored in Zotero", async () => { await saveNow(); toast("Review note updated."); })));
  const proto = card("Protocol", "book", [
    h("p", null, Core.isRegistered(c) ? `Registered ${fmtDate(c.protocol.registeredAt)}` : "Not registered.",
      c.protocol.amendments.length ? ` · ${plural(c.protocol.amendments.length, "amendment")}` : ""),
    h("ul", { class: "rq-list", style: "padding:0" }, c.protocol.rqs.map((x) => h("li", null, h("b", null, x.id), h("span", null, x.text)))),
  ], { right: btn("Open", () => switchTab("protocol"), "sm") });
  page.append(h("div", { class: "report" }, h("div", { class: "report-left" }, colA, colB), h("div", { class: "report-c" }, status, exports, proto, guidanceCard("report"))));
  page.append(analysisSection());
  main.append(page);
}

// ====================================================================== keyboard

/** Report: included reports per research question and label. */
function labelReportCard(ls) {
  const row = (head, text, x) => h("tr", null,
    h("td", null, head, " ", h("span", null, text)),
    h("td", { class: "num" }, String(x.included)),
    h("td", { class: "num muted" }, String(x.all)));
  const note = !ls.included
    ? "No included reports yet. Counts fill in as you include records at full text."
    : ls.includedWithoutRQ
      ? `${ls.includedWithoutRQ} of ${ls.included} included reports are not marked with any research question.`
      : "Every included report is marked with at least one research question.";
  return card("Included reports by research question and label", "tag", [
    h("table", { class: "data" },
      h("thead", null, h("tr", null, h("th", null, ""), h("th", { class: "num", title: "Full-text includes" }, "Included"), h("th", { class: "num", title: "Every record carrying it, any decision" }, "All marked"))),
      h("tbody", null,
        ls.rqs.map((x) => row(h("b", { class: "code-rq" }, x.id), x.text, x)),
        ls.labels.map((x) => row(icon("tag"), x.name, x)))),
    h("p", { class: `hint${ls.included && ls.includedWithoutRQ ? " warn-text" : ""}`, style: "padding:8px 18px 0" }, note),
    ls.unknownRQs.length ? h("p", { class: "hint", style: "padding:4px 18px 0" }, `Tags point at research questions not in the protocol: ${ls.unknownRQs.join(", ")}.`) : null,
  ], { bodyStyle: "padding:6px 0 12px" });
}

function showShortcuts() {
  const row = (keys, what) => h("tr", null, h("td", null, keys.map((k) => h("kbd", null, k))), h("td", null, what));
  modal({
    title: "Keyboard shortcuts",
    cancelLabel: null,
    confirmLabel: "Close",
    body: h("table", { class: "keys" }, h("tbody", null,
      row(["I"], "Include: opens the inclusion criteria"),
      row(["E"], "Exclude: opens the exclusion criteria (R works too)"),
      row(["1", "…", "9"], "Tick or untick criterion n in the open picker"),
      row(["↵"], "Confirm the picked criteria"),
      row(["Esc"], "Cancel the picker"),
      row(["M"], "Maybe"),
      row(["N"], "Not retrieved (full text)"),
      row(["U"], "Back to undecided"),
      row(["J"], "Next record (also ↓)"),
      row(["K"], "Previous record (also ↑)"),
      row(["O"], "Open the PDF (full text, data extraction)"),
      row(["L"], "Type a label for the current record"),
      row(["/"], "Search the list"),
      row(["Ctrl", "Z"], "Undo the last decision"),
      row(["D"], "Mark the report done or not done (data extraction)"),
      row(["Ctrl", "1–7"], "Go to step 1–7"),
      row(["F5"], "Reload from Zotero"),
      row(["?"], "This list"))),
  });
}

function onKey(e) {
  if (modalOpen) return;
  if (popOpen() && popKey(e)) return;
  if (e.key === "F5") {
    e.preventDefault();
    reload().catch(fail);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && /^[1-7]$/.test(e.key) && S.config && !$("steps").hidden) {
    e.preventDefault();
    switchTab(STEPS[Number(e.key) - 1].id);
    return;
  }
  const t = e.target;
  const typing = t && (["input", "textarea"].includes(t.localName) || t.isContentEditable);
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !typing && S.undo) {
    e.preventDefault();
    undo();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (typing) {
    if (e.key === "Escape") t.blur();
    return;
  }
  if (e.key === "?") {
    e.preventDefault();
    showShortcuts();
    return;
  }
  if (S.tab === "extract" && S.config) {
    if (exKey(e)) e.preventDefault();
    return;
  }
  const stage = S.tab;
  if ((stage !== "ta" && stage !== "ft") || !S.config || !Core.isRegistered(S.config)) return;
  const v = S.view[stage];
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  let handled = true;
  if (v.picker) {
    const list = S.config.protocol[v.picker.decision === "include" ? "include" : "exclude"];
    if (/^[1-9]$/.test(k)) {
      const x = list[Number(k) - 1];
      if (x) togglePick(stage, x.id);
    } else if (k === "Enter") commitPick(stage);
    else if (k === "Escape") cancelPick(stage);
    else if (k === "i") {
      if (v.picker.decision === "include") commitPick(stage);
      else openPicker(stage, "include");
    } else if (k === "e" || k === "r") {
      if (v.picker.decision === "exclude") commitPick(stage);
      else openPicker(stage, "exclude");
    } else if (k === "m") act(stage, "maybe");
    else if (k === "u" || k === "0") act(stage, null);
    else if (k === "n" && stage === "ft") act(stage, "not-retrieved");
    else if (k === "j" || k === "ArrowDown") move(stage, +1);
    else if (k === "k" || k === "ArrowUp") move(stage, -1);
    else handled = false;
  } else if (k === "i") act(stage, "include");
  else if (k === "e" || k === "r") act(stage, "exclude");
  else if (k === "m") act(stage, "maybe");
  else if (k === "u" || k === "0") act(stage, null);
  else if (k === "n" && stage === "ft") act(stage, "not-retrieved");
  else if (k === "j" || k === "ArrowDown") move(stage, +1);
  else if (k === "k" || k === "ArrowUp") move(stage, -1);
  else if (k === "o" && stage === "ft") {
    if (v.current != null) openFile(v.current);
  } else if (k === "l") {
    const inp = $(`label-add-${stage}`);
    if (inp && !inp.disabled) inp.focus();
  } else if (k === "/") {
    const s = $(`search-${stage}`);
    if (s) s.focus();
  } else if (/^[1-9]$/.test(k)) toast("Press I (include) or E (exclude) first, then pick the criteria with 1–9.");
  else handled = false;
  if (handled) e.preventDefault();
}
