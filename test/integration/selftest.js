/* Integration self-test for zotero-prisma. Runs once in a throwaway profile, writes result.json, quits. */
var OUT = "@OUT@";
var PLUGIN = "@PLUGIN@";
var consoleErrors = [];
var listener;

function install() {}
function uninstall() {}
function shutdown() {}
function onMainWindowLoad() {}
function onMainWindowUnload() {}

function startup() {
  listener = {
    observe(m) {
      try {
        const s = (m.message || String(m));
        if (/zotero-prisma[@/]|\[PRISMA\]/.test(s + " " + (m.sourceName || ""))) {
          consoleErrors.push(`${m.sourceName || ""}:${m.lineNumber || ""} ${s}`.slice(0, 600));
        }
      } catch (e) {}
    },
  };
  Services.console.registerListener(listener);
  run()
    .catch((e) => write({ fatal: `${e}\n${e && e.stack}`, consoleErrors }))
    .finally(() => setTimeout(() => Services.startup.quit(Services.startup.eForceQuit), 800));
}

async function write(obj) {
  await IOUtils.writeUTF8(OUT, JSON.stringify(obj, null, 2));
}

async function waitFor(fn, ms = 20000, label = "") {
  const t = Date.now();
  while (Date.now() - t < ms) {
    let v;
    try { v = fn(); } catch (e) {}
    if (v) return v;
    await Zotero.Promise.delay(100);
  }
  throw new Error(`timeout waiting for ${label || fn}`);
}

async function run() {
  const R = { checks: [] };
  const ok = (name, cond, extra) => R.checks.push({ name, pass: !!cond, extra: cond ? undefined : extra });
  await Zotero.uiReadyPromise;
  await waitFor(() => Zotero.PrismaPipeline, 20000, "PrismaPipeline");
  ok("plugin started (Zotero.PrismaPipeline)", true);
  R.zoteroVersion = Zotero.version;

  Services.scriptloader.loadSubScript(PLUGIN + "content/core.js");
  Services.scriptloader.loadSubScript(PLUGIN + "content/adapter.js");
  const Core = PrismaCore;
  const A = createPrismaAdapter(Zotero, Core);
  const libraryID = Zotero.Libraries.userLibraryID;

  const mkColl = async (name, parentID) => {
    const c = new Zotero.Collection();
    c.libraryID = libraryID;
    c.name = name;
    if (parentID) c.parentID = parentID;
    await c.saveTx();
    return c;
  };
  const root = await mkColl("SR Test");
  const pub = await mkColl("PubMed", root.id);
  const sco = await mkColl("Scopus", root.id);
  const cit = await mkColl("Citation searching", root.id);
  const mkItem = async (title, o) => {
    const it = new Zotero.Item("journalArticle");
    it.libraryID = libraryID;
    it.setField("title", title);
    if (o.doi) it.setField("DOI", o.doi);
    it.setField("date", String(o.year || 2020));
    it.setField("abstractNote", "Exercise and depression in older adults: a randomised trial.");
    it.setCreators([{ firstName: "Ann", lastName: "Smith", creatorType: "author" }]);
    it.setCollections(o.colls.map((c) => c.id));
    await it.saveTx();
    return it;
  };
  const I = {};
  I.A = await mkItem("Merged item present in two databases", { doi: "10.1000/a", colls: [pub, sco] });
  I.B = await mkItem("Unmerged duplicate by DOI", { doi: "10.1000/b", colls: [pub] });
  I.C = await mkItem("UNMERGED DUPLICATE BY DOI", { doi: "https://doi.org/10.1000/B", colls: [sco] });
  I.D = await mkItem("Title only duplicate for the deduplication test", { year: 2020, colls: [pub] });
  I.E = await mkItem("Title-only duplicate for the deduplication test.", { year: 2021, colls: [sco] });
  I.F = await mkItem("Randomised trial of something relevant", { doi: "10.1000/f", colls: [pub] });
  I.G = await mkItem("Irrelevant paper on another topic", { doi: "10.1000/g", colls: [sco] });
  I.H = await mkItem("Paper that will not be retrieved", { doi: "10.1000/h", colls: [pub] });
  I.I = await mkItem("Paper found by citation searching", { doi: "10.1000/i", colls: [cit] });
  const stray = new Zotero.Item("note");
  stray.libraryID = libraryID;
  stray.setNote("<p>unrelated standalone note</p>");
  stray.setCollections([root.id]);
  await stray.saveTx();

  const config = Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "Self test <&>", code: "st", collectionKey: root.key }), {
    protocol: {
      objective: "Self test",
      rqs: [{ id: "RQ1", text: "Does it work?" }],
      include: [{ id: "IC1", text: "Primary study" }, { id: "IC2", text: "Relevant outcome" }],
      exclude: [{ id: "EC1", text: "Not primary" }, { id: "EC2", text: "Wrong population" }],
      registeredAt: new Date().toISOString(),
    },
  }));
  let note = await A.saveReview(libraryID, config, null, null);
  const found = await A.findReview(libraryID, root.key);
  ok("config note round-trip", found.review && found.review.config.name === "Self test <&>" && found.review.note.id === note.id, found.review && found.review.config);
  ok("config note stored in review collection", note.getCollections().includes(root.id));

  let recs = await A.loadRecords(config, libraryID);
  ok("9 regular records in scope (notes ignored)", recs.length === 9, recs.length);
  const rA = recs.find((r) => r.id === I.A.id);
  ok("merged item has 2 sources", rA && rA.sources.join() === "PubMed,Scopus", rA && rA.sources);
  const rC = recs.find((r) => r.id === I.C.id);
  ok("DOI normalised from URL form", rC && rC.doi === "10.1000/b", rC && rC.doi);
  for (const r of recs) for (const s of Core.effectiveSources(r)) if (!config.sources[s]) config.sources[s] = { type: Core.guessSourceType(s), reported: null };
  ok("citation source type guessed", config.sources["Citation searching"].type === "citation", config.sources);

  const groups = Core.findDuplicateGroups(recs.filter((r) => Core.classify(r, config).origin === "main"));
  const key = (a) => JSON.stringify(a.slice().sort((x, y) => x - y));
  const gs = groups.map((g) => key(g.ids));
  ok("dedup finds B/C (DOI) and D/E (title+year)", groups.length === 2 && gs.includes(key([I.B.id, I.C.id])) && gs.includes(key([I.D.id, I.E.id])), groups);
  await A.applyFields(groups.flatMap((g) => g.ids.filter((id) => id !== g.keepId)), "st", { dup: true });
  await A.applyFields([I.A.id, I.F.id, I.H.id], "st", { ta: "include", "ta-reason": "IC1" });
  await A.applyFields([I.G.id], "st", { ta: "exclude", "ta-reason": "EC1" });
  await A.applyFields(groups.map((g) => g.keepId), "st", { ta: "exclude", "ta-reason": "EC1,EC2" });
  await A.applyFields([I.A.id], "st", { ft: "include", "ft-reason": "IC1,IC2", study: "S1" });
  await A.applyFields([I.F.id], "st", { ft: "exclude", "ft-reason": "EC2" });
  await A.applyFields([I.H.id], "st", { ft: "not-retrieved" });
  await A.applyFields([I.I.id], "st", { ft: "include", "ft-reason": "IC2" });

  recs = await A.loadRecords(config, libraryID);
  const flow = Core.computeFlow(recs, config);
  const m = flow.main;
  ok("flow numbers match hand count",
    m.identified === 9 && m.duplicates === 3 && m.screened === 6 && m.taExcluded === 3 && m.sought === 3
    && m.notRetrieved === 1 && m.assessed === 2 && m.excluded === 1 && flow.other.identified === 1
    && flow.included.reports === 2 && flow.included.studies === 2 && flow.complete, flow);
  ok("FT exclusion counted under its criterion", flow.main.excludedReasons.length === 1 && flow.main.excludedReasons[0].reason === "EC2: Wrong population", flow.main.excludedReasons);
  ok("tags written on item", I.F.getTags().map((t) => t.tag).sort().join("|") === "prisma:st:ft-reason=EC2|prisma:st:ft=exclude|prisma:st:ta-reason=IC1|prisma:st:ta=include", I.F.getTags());

  note = await A.saveReview(libraryID, config, flow, note);
  const again = await A.findReview(libraryID, root.key);
  ok("note re-read after summary write", again.review && again.review.config.sources["Citation searching"].type === "citation" && again.duplicates === 0);
  ok("protocol survives the note round-trip", again.review && Core.isRegistered(again.review.config) && again.review.config.protocol.exclude[1].text === "Wrong population");
  ok("review note shows the protocol", /Research questions/.test(note.getNote()) && /<b>EC2<\/b> Wrong population/.test(note.getNote()), note.getNote().slice(0, 800));

  const win = Zotero.getMainWindow();
  const msgs = await win.document.l10n.formatMessages([{ id: "zprisma-menu-tools" }, { id: "zprisma-menu-ft-exclude" }]);
  ok("FTL strings resolve in main window", msgs.every((x) => x && x.attributes && x.attributes.some((a) => /PRISMA|Full text/.test(a.value))), msgs);

  const cols = Zotero.ItemTreeManager.getCustomColumns();
  const col = cols.find((c) => /prisma-status/.test(c.dataKey));
  ok("item tree column registered", !!col, cols.map((c) => c.dataKey));
  if (col) {
    const cell = Zotero.ItemTreeManager.getCustomCellData(I.F, col.dataKey);
    ok("column cell value", cell === "FT exclude", cell);
  }

  // collection context menu: build it and look for our item
  await waitFor(() => win.ZoteroPane && win.ZoteroPane.collectionsView, 10000, "collectionsView");
  await win.ZoteroPane.collectionsView.selectCollection(root.id);
  await Zotero.Promise.delay(500);
  const rows = win.ZoteroPane.getCollectionTreeRows();
  ok("collection selected", rows.length === 1 && rows[0].isCollection() && rows[0].ref.key === root.key, rows.length);
  const cmenu = win.document.getElementById("zotero-collectionmenu");
  try {
    await win.ZoteroPane.buildCollectionContextMenu();
  } catch (e) {
    R.buildMenuError = String(e);
  }
  const ours = cmenu ? [...cmenu.querySelectorAll(".zotero-custom-menu, [data-l10n-id^='zprisma']")] : [];
  R.collectionMenu = ours.map((e) => ({ id: e.dataset.l10nId, hidden: e.hidden }));
  ok("collection context menu has 'Open PRISMA Review…'", ours.some((e) => e.dataset.l10nId === "zprisma-menu-open-review" && !e.hidden), R.collectionMenu);

  // Item submenu needs the review cache: invalidate + warm
  Zotero.PrismaPipeline.invalidate();
  await A.findReviews(libraryID);

  // leave G undecided to test keyboard screening in the window
  await A.applyFields([I.G.id], "st", { ta: null });

  const rw = Zotero.PrismaPipeline.openReview(win, libraryID, root.key);
  await waitFor(() => rw.document && rw.document.readyState === "complete", 15000, "review window load");
  await waitFor(() => (rw.document.getElementById("pipeline").textContent || "").length > 0, 15000, "pipeline text");
  R.pipeline = rw.document.getElementById("pipeline").textContent;
  ok("review window loaded existing review", /Identified 10/.test(R.pipeline) && /included 2 studies/.test(R.pipeline), R.pipeline);
  ok("window title", /Self test/.test(rw.document.title), rw.document.title);

  R.tabs = {};
  const step = (tab) => rw.document.querySelector(`#steps button[data-tab="${tab}"]`).click();
  for (const tab of ["protocol", "sources", "dedup", "ta", "ft", "extract", "report"]) {
    step(tab);
    await Zotero.Promise.delay(400);
    R.tabs[tab] = { status: rw.document.getElementById("status").textContent, statusClass: rw.document.getElementById("status").className, chars: rw.document.getElementById("main").textContent.length };
  }
  ok("no step rendered an error", Object.values(R.tabs).every((t) => t.statusClass !== "err" && t.chars > 50), R.tabs);
  ok("report step shows an SVG diagram", !!rw.document.querySelector(".diagram-wrap svg"));
  ok("no native <select> left in the window", rw.document.querySelectorAll("select").length === 0);

  // full-window layout: the window opens at the screen's working area (headless Zotero ignores maximize());
  // wide windows get a side rail and a two-column record pane, narrow ones fall back to one column
  ok("window opens at the screen's working area", rw.outerWidth >= rw.screen.availWidth - 2 && rw.outerHeight >= rw.screen.availHeight - 2,
    `${rw.outerWidth}x${rw.outerHeight} of ${rw.screen.availWidth}x${rw.screen.availHeight}`);
  {
    const box = (sel) => rw.document.querySelector(sel).getBoundingClientRect();
    const layout = {};
    const at = async (w, hh, tab) => { rw.resizeTo(w, hh); await Zotero.Promise.delay(400); step(tab); await Zotero.Promise.delay(400); };
    await at(1916, 1040, "protocol");
    layout.wideRail = box(".page-rail").left >= box(".page-main").right;
    await at(1916, 1040, "ta");
    const det = rw.document.getElementById("detail-ta");
    layout.wideSplit = box("#detail-ta .dside").left >= box("#detail-ta .dmain").right;
    layout.noSidewaysScroll = det.scrollWidth <= det.clientWidth;
    await at(1100, 760, "protocol");
    layout.narrowRail = box(".page-rail").top >= box(".page-main").bottom;
    await at(1100, 760, "ta");
    layout.narrowOrder = box("#detail-ta .d-tags").top > box("#detail-ta .d-head").top && box("#detail-ta .d-abstract").top > box("#detail-ta .d-tags").top;
    ok("wide window: side rail, record pane in two columns, no sideways scroll", layout.wideRail && layout.wideSplit && layout.noSidewaysScroll, layout);
    ok("narrow window: rail under the main column, record pane in one column", layout.narrowRail && layout.narrowOrder, layout);
    rw.resizeTo(rw.screen.availWidth, rw.screen.availHeight);
    await Zotero.Promise.delay(300);
  }

  // PRISMA guidance: a strip or sidebar block on every step, and the top-bar menu opens official pages
  const launched = [];
  const realLaunch = Zotero.launchURL;
  Zotero.launchURL = (u) => launched.push(u);
  try {
    const guided = [];
    for (const tab of ["protocol", "sources", "dedup", "ta", "ft", "extract", "report"]) {
      step(tab);
      await Zotero.Promise.delay(250);
      guided.push(!!rw.document.querySelector(`[data-step="${tab}"] .guidance-links .chip`));
    }
    ok("every step shows PRISMA guidance links", guided.every(Boolean), guided);
    rw.document.querySelector('[data-step="report"] .chip[data-guide="flowDiagram"]').click();
    rw.document.querySelector(".guide-btn").click();
    await Zotero.Promise.delay(250);
    const menuItems = [...rw.document.querySelectorAll(".pop .pop-item")];
    ok("guidance menu lists the official documents", menuItems.length === Object.keys(Core.PRISMA_LINKS).length, menuItems.length);
    const checklistItem = menuItems.find((b) => /PRISMA 2020 checklist/.test(b.textContent));
    if (checklistItem) checklistItem.click();
    await Zotero.Promise.delay(150);
    ok("guidance links open the official pages", launched[0] === Core.PRISMA_LINKS.flowDiagram.url && launched[1] === Core.PRISMA_LINKS.checklist.url, launched);
  } finally {
    Zotero.launchURL = realLaunch;
  }

  // dedup tab: scan button works on live data (all dups already tagged -> 0 groups)
  step("dedup");
  await Zotero.Promise.delay(200);
  const findBtn = [...rw.document.querySelectorAll("button")].find((b) => b.textContent === "Find duplicates");
  findBtn.click();
  await Zotero.Promise.delay(300);
  ok("dedup scan runs in window", /Duplicate scan: 0 groups/.test(rw.document.getElementById("status").textContent), rw.document.getElementById("status").textContent);

  // TA keyboard: G is the only undecided record. E opens the criteria picker and writes nothing yet.
  step("ta");
  await Zotero.Promise.delay(300);
  const listRows = rw.document.querySelectorAll("#list-ta .rec");
  ok("TA list shows the one undecided record", listRows.length === 1 && Number(listRows[0].dataset.id) === I.G.id, listRows.length);
  const press = (k) => rw.document.dispatchEvent(new rw.KeyboardEvent("keydown", { key: k, bubbles: true }));
  press("e");
  await Zotero.Promise.delay(400);
  ok("'e' opens the exclusion criteria picker without writing", !!rw.document.querySelector(".picker.exclude") && !I.G.getTags().some((t) => /prisma:st:ta=/.test(t.tag)));
  press("Enter");
  await Zotero.Promise.delay(400);
  ok("Enter with no criterion picked writes nothing", !I.G.getTags().some((t) => /prisma:st:ta=/.test(t.tag)));
  press("2");
  press("1");
  await Zotero.Promise.delay(200);
  press("Enter");
  await waitFor(() => I.G.getTags().some((t) => t.tag === "prisma:st:ta=exclude"), 5000, "keyboard decision");
  ok("e, 2, 1, Enter excludes G citing EC2 (primary) and EC1", I.G.getTags().some((t) => t.tag === "prisma:st:ta-reason=EC2,EC1"), I.G.getTags());

  // custom dropdown: the popup has its own opaque surface
  rw.document.querySelector(".list-tools .dd").click();
  await Zotero.Promise.delay(200);
  const pop = rw.document.querySelector(".pop");
  const bg = pop && rw.getComputedStyle(pop).backgroundColor;
  ok("dropdown popup renders with an opaque background", !!pop && bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg), bg);
  press("Escape");

  step("ft");
  await Zotero.Promise.delay(300);
  [...rw.document.querySelectorAll("#side-ft .facet")].find((b) => b.querySelector(".facet-label").textContent === "All").click();
  await Zotero.Promise.delay(300);
  const ftCount = rw.document.querySelectorAll("#list-ft .rec").length;
  ok("FT list (all) has 4 reports", ftCount === 4, ftCount);

  // labels: mark A as answering RQ1 and give it a new label typed on the record
  const tagsOf = (it) => it.getTags().map((t) => t.tag);
  rw.document.querySelector(`#list-ft .rec[data-id="${I.A.id}"]`).click();
  await Zotero.Promise.delay(300);
  rw.document.querySelector("#detail-ft .tg.rq").click();
  await waitFor(() => tagsOf(I.A).includes("prisma:st:rq=RQ1"), 5000, "RQ toggle");
  ok("RQ toggle on a record writes prisma:st:rq=RQ1", true);
  press("l");
  await Zotero.Promise.delay(100);
  const labIn = rw.document.activeElement;
  ok("'l' focuses the label field of the current record", labIn && labIn.id === "label-add-ft", labIn && labIn.id);
  labIn.value = "  Field   trials ";
  labIn.dispatchEvent(new rw.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await waitFor(() => tagsOf(I.A).includes("prisma:st:label=Field trials"), 5000, "label typed on record");
  ok("typed label is created and applied (prisma:st:label=Field trials)", true);
  await Zotero.Promise.delay(300);
  ok("list row shows the RQ and label", rw.document.querySelector(`#list-ft .rec[data-id="${I.A.id}"] .rec-tags`)?.textContent === "RQ1Field trials",
    rw.document.querySelector(`#list-ft .rec[data-id="${I.A.id}"] .rec-tags`)?.textContent);
  const labFacet = [...rw.document.querySelectorAll("#side-ft .facet")].find((b) => b.querySelector(".facet-label")?.textContent === "Field trials");
  ok("sidebar lists the label with its count", !!labFacet && labFacet.querySelector(".facet-n").textContent === "1");
  labFacet.click();
  await Zotero.Promise.delay(300);
  const labRows = [...rw.document.querySelectorAll("#list-ft .rec")].map((n) => Number(n.dataset.id));
  ok("label filter shows only the labelled record", labRows.length === 1 && labRows[0] === I.A.id, labRows);
  rw.document.querySelector("#meta-ft .fchip button").click();
  await Zotero.Promise.delay(300);
  // external change -> notifier refresh: mark I (citation) excluded with reason key 2 via menu-equivalent call
  await A.applyFields([I.I.id], "st", { ft: "exclude", "ft-reason": "EC2" });
  await Zotero.Promise.delay(800);
  R.pipelineAfterExternal = rw.document.getElementById("pipeline").textContent;
  ok("window picks up external tag change via notifier", /included 1 studies/.test(R.pipelineAfterExternal), R.pipelineAfterExternal);

  // report: included reports per RQ and label (I was just excluded, so A is the only included report)
  step("report");
  await Zotero.Promise.delay(400);
  const labCard = [...rw.document.querySelectorAll(".card")].find((c) => /Included reports by research question and label/.test(c.querySelector("h3")?.textContent || ""));
  const labCells = labCard ? [...labCard.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.textContent.trim()).join("|")) : [];
  ok("report counts included reports per RQ and label", labCells.join(" / ") === "RQ1 Does it work?|1|1 / Field trials|1|1", labCells);
  ok("report says every included report answers an RQ", /Every included report is marked/.test(labCard?.textContent || ""));

  // data extraction: design a form, fill it in for the included report, mark it done, chart and export it
  {
    const q = (sel) => rw.document.querySelector(sel);
    const fire = (el, type) => el.dispatchEvent(new rw.Event(type, { bubbles: true }));
    step("extract");
    await Zotero.Promise.delay(300);
    ok("extraction opens on the form designer while the form is empty", !!q(".xf-list") && !!q("#xf-add") && /No form yet/.test(q('#steps button[data-tab="extract"]').textContent));
    q("#xf-add").click();
    await Zotero.Promise.delay(200);
    [...rw.document.querySelectorAll(".pop .pop-item")].find((b) => /^Pick one/.test(b.textContent)).click();
    await Zotero.Promise.delay(300);
    const nameIn = q('input[data-field-name="D1"]');
    ok("'Add field' adds D1 and focuses its name", !!nameIn && rw.document.activeElement === nameIn);
    nameIn.value = "Sensor type";
    fire(nameIn, "input");
    fire(nameIn, "change");
    const optsIn = q('textarea[data-field-options="D1"]');
    optsIn.value = "SPAD array\n single-pixel SPAD \nspad ARRAY\n";
    fire(optsIn, "change");
    await Zotero.Promise.delay(200);
    rw.addExField("number");
    await Zotero.Promise.delay(200);
    const numName = q('input[data-field-name="D2"]');
    numName.value = "Sample size";
    fire(numName, "change");
    ok("options are cleaned (trimmed, case-insensitive duplicates dropped)", q('textarea[data-field-options="D1"]').value === "SPAD array\nsingle-pixel SPAD", q('textarea[data-field-options="D1"]').value);
    [...rw.document.querySelectorAll(".page-head .btn")].find((b) => /Extract data/.test(b.textContent)).click();
    await Zotero.Promise.delay(300);
    const exRows = [...rw.document.querySelectorAll("#list-ex .rec")].map((n) => Number(n.dataset.id));
    ok("extraction lists the included report only", exRows.length === 1 && exRows[0] === I.A.id, exRows);
    [...rw.document.querySelectorAll('#detail-ex .xf[data-field="D1"] .opt-chip')].find((b) => b.textContent === "SPAD array").click();
    await Zotero.Promise.delay(100);
    let num = q('#detail-ex .xf[data-field="D2"] input');
    num.value = "abc";
    fire(num, "change");
    await Zotero.Promise.delay(100);
    const numErr = q('#detail-ex .xf[data-field="D2"] .xf-err');
    await Zotero.Promise.delay(300);
    ok("a number field rejects text with a message and stores nothing", !numErr.hidden && /Not a number/.test(numErr.textContent)
      && q(`#list-ex .rec[data-id="${I.A.id}"] .codes`)?.textContent === "1/2", q(`#list-ex .rec[data-id="${I.A.id}"] .codes`)?.textContent);
    num.value = "3,5";
    fire(num, "change");
    await Zotero.Promise.delay(400);
    ok("list row counts the filled fields", q(`#list-ex .rec[data-id="${I.A.id}"] .codes`)?.textContent === "2/2");
    press("d");
    await Zotero.Promise.delay(1200);
    ok("'d' marks the report done; the step shows 1/1 done", /1\/1 done/.test(q('#steps button[data-tab="extract"]').textContent) && !!q(`#list-ex .rec[data-id="${I.A.id}"] .tag-dec.include`),
      q('#steps button[data-tab="extract"]').textContent);
    const savedEx = (await A.findReview(libraryID, root.key)).review.config.extraction;
    ok("values are saved per report (pick one, decimal comma)", JSON.stringify(savedEx.values[I.A.key]) === '{"D1":"SPAD array","D2":3.5}' && !!savedEx.done[I.A.key], savedEx.values);
    step("report");
    await Zotero.Promise.delay(500);
    const charts = [...rw.document.querySelectorAll(".analysis [data-chart]")].map((c) => c.dataset.chart);
    ok("report charts: per year, per source and the pick-one field (not the number field)", charts.join() === "per-year,per-source,field-D1", charts);
    const d1 = q('.analysis [data-chart="field-D1"]');
    const tips = [...d1.querySelectorAll("[data-tip]")].map((t) => t.getAttribute("data-tip"));
    ok("field chart draws one bar with a tooltip per answer", d1.querySelectorAll("svg .mark").length === 1 && tips[0] === "SPAD array: 1 report (100% of 1 answered)", tips);
    d1.querySelector(".switch input").click();
    await Zotero.Promise.delay(200);
    ok("chart table view lists the answers", [...d1.querySelectorAll("tbody tr")].map((tr) => tr.textContent).join("|") === "SPAD array1100%|single-pixel SPAD00%");
    const csvRow = [...rw.document.querySelectorAll(".export b")].some((b) => b.textContent === "Data extraction (CSV)");
    ok("exports offer the extraction table", csvRow);
    const saved = [];
    const realSave = rw.saveFile;
    rw.saveFile = async (name, title, mask, data) => { saved.push({ name, data }); return null; };
    try {
      [...rw.document.querySelectorAll(".export")].find((b) => /Data extraction \(CSV\)/.test(b.textContent)).click();
      await Zotero.Promise.delay(300);
    } finally {
      rw.saveFile = realSave;
    }
    const csv = saved.length ? String(saved[0].data).split("\r\n") : [];
    ok("extraction CSV export: one column per field", saved.length === 1 && /-extraction\.csv$/.test(saved[0].name)
      && csv[0].endsWith("extraction_done,Sensor type (D1),Sample size (D2)") && csv[1].endsWith(",yes,SPAD array,3.5"), csv.slice(0, 2));
  }

  // protocol: the label card renames the label on every record
  step("protocol");
  await Zotero.Promise.delay(300);
  const chip = [...rw.document.querySelectorAll(".lab-chip")].find((c) => /Field trials/.test(c.textContent));
  ok("protocol shows the label with its record count", !!chip && chip.querySelector(".lab-n").textContent === "1");
  chip.querySelector('button[title="Rename label"]').click();
  await Zotero.Promise.delay(200);
  const renameIn = rw.document.querySelector(".modal input");
  renameIn.value = "Field studies";
  [...rw.document.querySelectorAll(".modal .btn")].find((b) => b.textContent === "Rename").click();
  await waitFor(() => tagsOf(I.A).includes("prisma:st:label=Field studies"), 5000, "label rename");
  ok("renaming a label retags its records", !tagsOf(I.A).includes("prisma:st:label=Field trials"), tagsOf(I.A));

  // PNG rasterisation path
  try {
    const png = await rw.svgToPNG(rw.currentSVG(), 1);
    ok("PNG rasterisation produces a PNG", png && png.length > 1000 && png[0] === 0x89 && png[1] === 0x50, png && png.length);
  } catch (e) {
    ok("PNG rasterisation produces a PNG", false, String(e));
  }

  rw.close();
  await Zotero.Promise.delay(300);
  const labelled = await A.findReview(libraryID, root.key);
  ok("labels saved in the review note", labelled.review && labelled.review.config.labels.join() === "Field studies" && /Included reports by research question and label/.test(labelled.review.note.getNote()),
    labelled.review && labelled.review.config.labels);
  const exSaved = labelled.review && labelled.review.config.extraction;
  ok("extraction form, values and done mark saved in the review note", exSaved && exSaved.fields.map((f) => f.name).join() === "Sensor type,Sample size"
    && exSaved.values[I.A.key].D2 === 3.5 && !!exSaved.done[I.A.key] && /2 fields · 1 of 1 included reports done/.test(labelled.review.note.getNote()), exSaved);

  // a review whose protocol is not registered keeps screening locked
  const locked = new Zotero.Collection();
  locked.libraryID = libraryID;
  locked.name = "Locked review";
  await locked.saveTx();
  // an empty protocol, as a review created before 0.2 has
  await A.saveReview(libraryID, Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "Locked", code: "lk", collectionKey: locked.key }), { protocol: Core.emptyProtocol() })), null, null);
  // records directly in the collection, which has no subcollections: they start as "(unassigned)"
  for (const t of ["Loose record one", "Loose record two"]) {
    const it = new Zotero.Item("journalArticle");
    it.libraryID = libraryID;
    it.setField("title", t);
    it.setCollections([locked.id]);
    await it.saveTx();
  }
  const lw = Zotero.PrismaPipeline.openReview(win, libraryID, locked.key);
  await waitFor(() => lw.document && lw.document.readyState === "complete" && lw.document.querySelector("#steps .step"), 15000, "locked window");
  await Zotero.Promise.delay(300);
  ok("unregistered review opens on the protocol step", lw.document.querySelector("#steps .step.active").dataset.tab === "protocol");
  const addDefaults = [...lw.document.querySelectorAll("button")].find((b) => /Add default criteria/.test(b.textContent));
  ok("empty protocol offers the default criteria", !!addDefaults);
  if (addDefaults) {
    addDefaults.click();
    await Zotero.Promise.delay(300);
    const ids = [...lw.document.querySelectorAll(".crit-id")].map((e) => e.textContent).join(",");
    ok("default criteria added as IC1-IC4 and EC1-EC4, no research question", ids === "IC1,IC2,IC3,IC4,EC1,EC2,EC3,EC4", ids);
  }
  lw.document.querySelector('#steps button[data-tab="ta"]').click();
  await Zotero.Promise.delay(300);
  ok("title/abstract step is locked until registration", !!lw.document.querySelector(".locked-view") && lw.document.querySelector('#steps button[data-tab="ta"]').classList.contains("locked"));

  // the loose records stay "(unassigned)" until the collection is treated as one search; after that
  // no stale "(unassigned)" row may remain
  const sourceRows = () => [...lw.document.querySelectorAll("table.data tbody tr")].map((tr) => tr.querySelector("td").textContent);
  lw.document.querySelector('#steps button[data-tab="sources"]').click();
  await waitFor(() => sourceRows().some((n) => n.startsWith("(unassigned)")), 8000, "unassigned row");
  const oneSearch = [...lw.document.querySelectorAll("button")].find((b) => /one search/i.test(b.textContent));
  ok("loose records offer 'Treat collection as one search'", !!oneSearch);
  if (oneSearch) {
    oneSearch.click();
    await waitFor(() => sourceRows().some((n) => n.startsWith("Database search")), 8000, "single source row");
    await Zotero.Promise.delay(300);
    ok("no stale '(unassigned)' source row after switching to one search", !sourceRows().some((n) => n.startsWith("(unassigned)")), sourceRows());
  }
  lw.close();
  await Zotero.Promise.delay(300);
  const lockedSaved = (await A.findReview(libraryID, locked.key)).review;
  ok("saved source list drops the placeholder", lockedSaved && !(Core.UNASSIGNED in lockedSaved.config.sources) && "Database search" in lockedSaved.config.sources, lockedSaved && lockedSaved.config.sources);
  const finalNote = (await A.findReview(libraryID, root.key)).review;
  ok("note summary saved on window close", finalNote && /Studies included: 1/.test(finalNote.note.getNote()), finalNote && finalNote.note.getNote().slice(0, 600));

  // ---- deduplication with Zotero's own detection and merge, in a one-search review
  const mt = await mkColl("Merge test");
  const mkM = async (title, o) => {
    const it = new Zotero.Item(o.type || "journalArticle");
    it.libraryID = libraryID;
    it.setField("title", title);
    if (o.doi) it.setField("DOI", o.doi);
    it.setField("date", String(o.year));
    if (o.abstract) it.setField("abstractNote", o.abstract);
    it.setCreators([{ firstName: o.first || "Jo", lastName: o.last || "Okafor", creatorType: "author" }]);
    it.setCollections([mt.id]);
    await it.saveTx();
    return it;
  };
  const M = {};
  // Zotero matches these on normalised title + year within one + shared author (the plugin's own title match would too)
  M.a1 = await mkM("Deep learning for single-photon depth imaging", { year: 2020, doi: "10.2000/m", abstract: "x" });
  M.a2 = await mkM("Deep-learning for single photon depth imaging.", { year: 2021 });
  // same DOI, different titles
  M.b1 = await mkM("Photon counting lidar for mobile robots", { year: 2019, doi: "10.2000/n", abstract: "y" });
  M.b2 = await mkM("Mobile robot navigation with photon-counting lidar", { year: 2019, doi: "10.2000/N", last: "Lee" });
  // same work as a book and an article: Zotero cannot merge different item types
  M.c1 = await mkM("Single photon sensing in field robotics", { year: 2022, type: "book" });
  M.c2 = await mkM("Single photon sensing in field robotics", { year: 2022 });
  M.d = await mkM("An unrelated paper about grasping", { year: 2020, doi: "10.2000/z" });
  const mtCfg = Core.normalizeConfig(Object.assign(Core.defaultConfig({ name: "Merge test", code: "mt", collectionKey: mt.key }), {
    sourceMode: "single", singleSource: "Scopus",
  }));
  mtCfg.protocol.rqs = [{ id: "RQ1", text: "q" }];
  mtCfg.protocol.registeredAt = new Date().toISOString();
  await A.saveReview(libraryID, mtCfg, null, null);
  const mw = Zotero.PrismaPipeline.openReview(win, libraryID, mt.key);
  await waitFor(() => mw.document && mw.document.querySelector("#steps .step") && /Identified 7/.test(mw.document.getElementById("pipeline").textContent), 15000, "merge review");
  const mstep = (tab) => mw.document.querySelector(`#steps button[data-tab="${tab}"]`).click();
  const mbtn = (re, root = mw.document) => [...root.querySelectorAll("button")].find((b) => re.test(b.textContent));
  const groupsShown = () => [...mw.document.querySelectorAll(".dgroup")].map((g) => ({
    el: g,
    ids: [...g.querySelectorAll(".dmember")].map((x) => x.querySelector(".d-title").textContent),
    pills: [...g.querySelectorAll(".dhead .pill")].map((x) => x.textContent),
  }));
  mstep("dedup");
  await Zotero.Promise.delay(300);
  mbtn(/^Find duplicates$/).click();
  await waitFor(() => /Duplicate scan: 3 groups/.test(mw.document.getElementById("status").textContent), 10000, "dedup scan");
  const gs1 = groupsShown();
  const gA = gs1.find((g) => g.ids.some((t) => /Deep learning/.test(t)));
  const gB = gs1.find((g) => g.ids.some((t) => /Photon counting lidar/.test(t)));
  const gC = gs1.find((g) => g.ids.some((t) => /field robotics/.test(t)));
  ok("Zotero's detection finds the near-identical titles", gA && gA.pills.includes("Zotero match"), gs1.map((g) => g.pills));
  ok("the same DOI with different titles is grouped", gB && gB.pills.includes("Same DOI"), gB && gB.pills);
  ok("a book and an article are offered 'Tag as duplicate', not merge", gC && !mbtn(/^Merge$/, gC.el) && !!mbtn(/Tag as duplicate/, gC.el));
  mbtn(/Not duplicates/, gC.el).click();
  await Zotero.Promise.delay(300);
  ok("'Not duplicates' hides the group", groupsShown().length === 2, groupsShown().length);
  mbtn(/^Merge 2 groups$/).click();
  await waitFor(() => mw.document.querySelector(".modal"), 5000, "merge modal");
  mw.document.querySelector(".modal .btn.primary").click();
  await waitFor(() => M.a2.deleted && M.b2.deleted, 15000, "merged copies in the trash");
  ok("merge keeps the most complete record and trashes the copies", !M.a1.deleted && !M.b1.deleted);
  ok("Zotero records the merge on the kept item", M.a1.getRelationsByPredicate(Zotero.Relations.replacedItemPredicate).length === 1);
  await waitFor(() => /Identified 7/.test(mw.document.getElementById("pipeline").textContent) && /duplicates 2/.test(mw.document.getElementById("pipeline").textContent), 8000, "merged counts").catch(() => {});
  ok("merged copies still count: identified 7, duplicates 2", /Identified 7 · duplicates 2/.test(mw.document.getElementById("pipeline").textContent), mw.document.getElementById("pipeline").textContent);
  mw.close();
  await Zotero.Promise.delay(300);
  let mtSaved = (await A.findReview(libraryID, mt.key)).review.config;
  ok("the merges and the 'not duplicates' set are saved in the review note",
    Object.values(mtSaved.merged).flat().length === 2 && mtSaved.notDuplicates.length === 1, { merged: mtSaved.merged, notDuplicates: mtSaved.notDuplicates });

  // Edit -> Undo in Zotero: the copy comes back and is not counted twice
  const canUndo = Zotero.UndoHistory && Zotero.UndoHistory.canUndo();
  if (canUndo) {
    await Zotero.UndoHistory.undo();
    await Zotero.Promise.delay(500);
  }
  ok("Zotero can undo the merge", canUndo && !M.b2.deleted, { canUndo, b2deleted: M.b2.deleted });
  let recs2 = await A.loadRecords(mtSaved, libraryID);
  Core.syncMerged(mtSaved, recs2, {});
  let f2 = Core.computeFlow(recs2, mtSaved);
  ok("after the undo: identified 7, duplicates 1 (no double count)", f2.main.identified === 7 && f2.main.duplicates === 1, [f2.main.identified, f2.main.duplicates]);

  // a merge done in Zotero after the copy was tagged as a duplicate: the kept item inherits the tag
  await A.applyFields([M.b2.id], "mt", { dup: true });
  await Zotero.Items.merge(M.b1, [M.b2]);
  const mw2 = Zotero.PrismaPipeline.openReview(win, libraryID, mt.key);
  await waitFor(() => mw2.document && mw2.document.querySelector("#steps .step") && /Identified/.test(mw2.document.getElementById("pipeline").textContent), 15000, "merge review 2");
  mw2.document.querySelector('#steps button[data-tab="dedup"]').click();
  await Zotero.Promise.delay(400);
  const clearBtn = [...mw2.document.querySelectorAll("button")].find((b) => b.textContent === "Clear the tag");
  ok("a merged record that inherited the duplicate tag is flagged", !!clearBtn && M.b1.getTags().some((t) => t.tag === "prisma:mt:dup"));
  clearBtn.click();
  await waitFor(() => !M.b1.getTags().some((t) => t.tag === "prisma:mt:dup"), 5000, "clear dup tag");
  await Zotero.Promise.delay(400);
  ok("a merge done in Zotero is counted from the trash: identified 7, duplicates 2", /Identified 7 · duplicates 2/.test(mw2.document.getElementById("pipeline").textContent), mw2.document.getElementById("pipeline").textContent);
  mw2.close();
  await Zotero.Promise.delay(300);

  // a merge whose copy was purged before the plugin saw it: reported, counted on request
  const e1 = await mkM("Event cameras versus SPAD arrays for drones", { year: 2023, doi: "10.2000/e" });
  const e2 = await mkM("Event cameras versus SPAD arrays for drones", { year: 2023, doi: "10.2000/e" });
  await Zotero.Items.merge(e1, [e2]);
  await e2.eraseTx();
  const mw3 = Zotero.PrismaPipeline.openReview(win, libraryID, mt.key);
  await waitFor(() => mw3.document && mw3.document.querySelector("#steps .step") && /Identified/.test(mw3.document.getElementById("pipeline").textContent), 15000, "merge review 3");
  mw3.document.querySelector('#steps button[data-tab="dedup"]').click();
  await Zotero.Promise.delay(400);
  ok("a purged merge is reported as not counted", /Identified 8 · duplicates 2/.test(mw3.document.getElementById("pipeline").textContent)
    && !!mw3.document.querySelector(".callout.warn") && /1 merge not counted/.test(mw3.document.querySelector(".callout.warn").textContent), mw3.document.getElementById("pipeline").textContent);
  [...mw3.document.querySelectorAll("button")].find((b) => /Count them as duplicates/.test(b.textContent)).click();
  await waitFor(() => /Identified 9 · duplicates 3/.test(mw3.document.getElementById("pipeline").textContent), 5000, "count purged").catch(() => {});
  ok("'Count them' adds it: identified 9, duplicates 3", /Identified 9 · duplicates 3/.test(mw3.document.getElementById("pipeline").textContent), mw3.document.getElementById("pipeline").textContent);
  mw3.close();
  await Zotero.Promise.delay(300);

  R.consoleErrors = consoleErrors;
  R.passed = R.checks.filter((c) => c.pass).length;
  R.failed = R.checks.filter((c) => !c.pass).length;
  await write(R);
}
