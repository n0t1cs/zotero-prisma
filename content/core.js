/*
 * PRISMA core — pure logic, no Zotero dependency.
 * Loaded by the plugin (bootstrap scope), the review dialog (<script>), and Node tests (require).
 *
 * Storage model
 *   Per-item decisions are Zotero tags, namespaced per review:  prisma:<code>:<field>
 *     flags   : dup | auto | removed                (removed before screening)
 *     values  : ta=include|exclude|maybe            (title/abstract)
 *               ft=include|exclude|maybe|not-retrieved (full text)
 *               ta-reason=<ids>   ft-reason=<ids>   study=<id>  src=<source name>
 *   Reasons are protocol criterion IDs, comma-separated, primary first: ta-reason=IC1,IC3 / ft-reason=EC2.
 *   (Free-text reasons from older versions are still read, as a single reason.)
 *   Review configuration (including the registered protocol: research questions and eligibility
 *   criteria) is JSON stored in a standalone note inside the review scope.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PrismaCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const TAG_ROOT = "prisma";
  const NOTE_MARKER = "PRISMA-REVIEW-CONFIG v1";
  const SCHEMA = 1;

  const SOURCE_TYPES = ["database", "register", "website", "organisation", "citation", "other"];
  const MAIN_TYPES = new Set(["database", "register"]);
  const TA_VALUES = ["include", "exclude", "maybe"];
  const FT_VALUES = ["include", "exclude", "maybe", "not-retrieved"];
  const FLAGS = ["dup", "auto", "removed"];
  const SINGLE_KEYS = ["ta", "ta-reason", "ft", "ft-reason", "study"];
  const UNASSIGNED = "(unassigned)";
  const NO_REASON = "(no reason recorded)";
  const MAX_TAG_LEN = 255;
  const SOURCE_MODES = ["subcollection", "single", "libraryCatalog"];
  /** Protocol lists: ID prefix -> key in config.protocol. */
  const PROTOCOL_LISTS = { RQ: "rqs", IC: "include", EC: "exclude" };
  const REASON_ID = /^(?:IC|EC)\d+$/;
  const RQ_ID = /^RQ\d+$/;
  /** Multi-valued fields: an item can carry several rq= and label= tags. */
  const MULTI_KEYS = ["rq", "label"];
  const MAX_LABEL_LEN = 80;

  const DEFAULT_FT_REASONS = [
    "Wrong population",
    "Wrong intervention / exposure",
    "Wrong comparator",
    "Wrong outcome",
    "Wrong study design",
    "Wrong publication type",
    "Duplicate report",
    "Language",
  ];

  /**
   * Eligibility criteria a new protocol starts with: generic report characteristics (topic, study
   * type, publication status, language) as listed in PRISMA-P 2015 item 8 and PRISMA 2020 item 5.
   * Each exclusion mirrors an inclusion, so every exclude has a matching reason. The reviewer edits
   * them before registering. Research questions have no default: the reviewer must write them.
   */
  const DEFAULT_CRITERIA = {
    include: [
      "Addresses at least one of the research questions",
      "Primary study that reports original results",
      "Peer-reviewed journal article or full conference paper",
      "Written in English",
    ],
    exclude: [
      "Does not address any of the research questions",
      "Secondary study (review, survey or meta-analysis)",
      "Not peer-reviewed or not a full paper (preprint, thesis, patent, editorial, abstract only)",
      "Not written in English",
    ],
  };

  /**
   * Official PRISMA documents, checked 2026-12-17. PRISMA 2020 is the current reporting guideline
   * (it replaces PRISMA 2009); PRISMA-P 2015 is the current protocol guideline (an update is listed
   * as in development). Pages on prisma-statement.org link to the papers and the Word templates.
   */
  const PRISMA_LINKS = {
    statement: { title: "PRISMA 2020 statement", sub: "Page MJ, et al. BMJ 2021;372:n71", url: "https://www.prisma-statement.org/prisma-2020" },
    checklist: { title: "PRISMA 2020 checklist", sub: "The 27 items to report, and the abstract checklist", url: "https://www.prisma-statement.org/prisma-2020-checklist" },
    elaboration: { title: "PRISMA 2020 explanation and elaboration", sub: "What each item means, with examples · BMJ 2021;372:n160", url: "https://www.prisma-statement.org/prisma-2020-explanation-elaboration" },
    flowDiagram: { title: "PRISMA 2020 flow diagram templates", sub: "Official Word templates, new and updated reviews", url: "https://www.prisma-statement.org/prisma-2020-flow-diagram" },
    protocols: { title: "PRISMA-P 2015 (protocols)", sub: "What a review protocol contains · Syst Rev 2015;4:1", url: "https://www.prisma-statement.org/protocols" },
    search: { title: "PRISMA-S (literature searches)", sub: "How to report each search · Syst Rev 2021;10:39", url: "https://www.prisma-statement.org/prisma-search" },
    extensions: { title: "PRISMA extensions", sub: "Scoping reviews, network meta-analysis and others", url: "https://www.prisma-statement.org/extensions" },
    translations: { title: "PRISMA translations", sub: "The statement and checklist in other languages", url: "https://www.prisma-statement.org/translations" },
    equator: { title: "PRISMA on the EQUATOR Network", sub: "Reporting guideline library entry", url: "https://www.equator-network.org/reporting-guidelines/prisma/" },
    osf: { title: "OSF Registries", sub: "Register the protocol (any field)", url: "https://osf.io/registries" },
    prospero: { title: "PROSPERO", sub: "Register the protocol (reviews with a health-related outcome)", url: "https://www.crd.york.ac.uk/prospero/" },
  };

  /** What PRISMA asks at each step of the window, and which documents explain it. */
  const STEP_GUIDANCE = {
    protocol: {
      note: "PRISMA 2020 item 4 (objectives or questions), item 5 (eligibility criteria) and item 24 (registration and protocol). PRISMA-P 2015 lists what the protocol itself should contain.",
      links: ["protocols", "elaboration", "osf", "prospero"],
    },
    sources: {
      note: "PRISMA 2020 item 6 (information sources, with the date each was searched) and item 7 (the full search strategy). PRISMA-S details what to report for each search.",
      links: ["search", "elaboration"],
    },
    dedup: {
      note: "Duplicates removed before screening appear in the identification part of the flow diagram (PRISMA 2020 item 16a).",
      links: ["flowDiagram", "elaboration"],
    },
    ta: {
      note: "PRISMA 2020 item 8 (selection process): how many reviewers screened each record, whether they worked independently, and any automation tools used.",
      links: ["elaboration", "checklist"],
    },
    ft: {
      note: "PRISMA 2020 item 8 (selection process) and item 16b: cite reports that seem to meet the criteria but were excluded, and say why.",
      links: ["elaboration", "checklist"],
    },
    extract: {
      note: "PRISMA 2020 item 9 (data collection process) and item 10 (data items): list and define every outcome (10a) and every other variable (10b) you collect, and say how missing or unclear information was handled. Item 17 reports the characteristics of each included study.",
      links: ["elaboration", "checklist"],
    },
    report: {
      note: "PRISMA 2020 item 16a: report the results of the search and selection, ideally with this flow diagram. Check the whole report against the 27-item checklist.",
      links: ["flowDiagram", "checklist", "statement"],
    },
  };

  // ---------------------------------------------------------------- tags

  function tagPrefix(code) {
    return `${TAG_ROOT}:${code}:`;
  }

  function isValidCode(code) {
    return typeof code === "string" && /^[a-z0-9][a-z0-9-]{0,23}$/.test(code);
  }

  function slugCode(name) {
    const s = String(name || "")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 16)
      .replace(/-+$/g, "");
    return isValidCode(s) ? s : "review";
  }

  function cleanValue(v) {
    return String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  }

  function emptyDecision() {
    return {
      dup: false, auto: false, removed: false,
      ta: null, taReason: null, taReasons: [], ft: null, ftReason: null, ftReasons: [], study: null,
      src: [], rqs: [], labels: [], conflicts: [],
    };
  }

  /** Parse an item's tag names into the decision for one review. */
  function parseDecision(tagNames, code) {
    const p = tagPrefix(code);
    const d = emptyDecision();
    const seen = {};
    for (const t of tagNames) {
      if (typeof t !== "string" || !t.startsWith(p)) continue;
      const body = t.slice(p.length);
      if (FLAGS.includes(body)) { d[body] = true; continue; }
      const eq = body.indexOf("=");
      if (eq <= 0) continue;
      const k = body.slice(0, eq);
      const v = body.slice(eq + 1);
      if (k === "src") { if (v) d.src.push(v); continue; }
      if (k === "rq") { if (RQ_ID.test(v) && !d.rqs.includes(v)) d.rqs.push(v); continue; }
      if (k === "label") { const name = cleanValue(v); if (name && !d.labels.includes(name)) d.labels.push(name); continue; }
      if (!SINGLE_KEYS.includes(k)) continue;
      if (k === "ta" && !TA_VALUES.includes(v)) continue;
      if (k === "ft" && !FT_VALUES.includes(v)) continue;
      if (seen[k] !== undefined && seen[k] !== v) d.conflicts.push(k);
      seen[k] = v;
      const field = { ta: "ta", "ta-reason": "taReason", ft: "ft", "ft-reason": "ftReason", study: "study" }[k];
      d[field] = v;
    }
    d.taReasons = reasonList(d.taReason);
    d.ftReasons = reasonList(d.ftReason);
    return d;
  }

  // ---------------------------------------------------------------- reasons (protocol criteria)

  /** Parse a reason tag value into a list: criterion IDs ("IC1,IC3"), or one legacy free-text reason. */
  function reasonList(value) {
    if (!value) return [];
    const parts = String(value).split(",").map((x) => x.trim()).filter(Boolean);
    return parts.length && parts.every((x) => REASON_ID.test(x)) ? parts : [cleanValue(value)];
  }

  /** Tag value for a list of reasons (primary first); null clears the tag. */
  function reasonValue(list) {
    const ids = (list || []).map(cleanValue).filter(Boolean);
    return ids.length ? ids.join(",") : null;
  }

  /** Look up a criterion by ID in the protocol: { id, text, kind: 'include'|'exclude'|'rqs' } or null. */
  function criterion(config, id) {
    const p = config && config.protocol;
    if (!p || !id) return null;
    for (const key of Object.values(PROTOCOL_LISTS)) {
      const hit = p[key].find((x) => x.id === id);
      if (hit) return { id: hit.id, text: hit.text, kind: key };
    }
    return null;
  }

  /** Display label for a reason: "EC2: Not peer reviewed", or the legacy text unchanged. */
  function reasonLabel(config, id) {
    const c = criterion(config, id);
    return c ? `${c.id}: ${c.text}` : String(id);
  }

  /** Reasons that fit a decision: include -> inclusion criteria, exclude -> exclusion criteria. */
  function reasonKind(decision) {
    return decision === "include" ? "include" : decision === "exclude" ? "exclude" : null;
  }

  /**
   * Check the reasons recorded for one stage decision.
   * Returns null when fine, else 'missing' | 'unknown' (ID not in protocol) | 'wrong-kind' (EC on an include…).
   */
  function reasonProblem(config, decision, reasons) {
    const kind = reasonKind(decision);
    if (!kind) return null;
    if (!reasons || !reasons.length) return "missing";
    for (const id of reasons) {
      const c = criterion(config, id);
      if (!c) return "unknown";
      if (c.kind !== kind) return "wrong-kind";
    }
    return null;
  }

  // ---------------------------------------------------------------- merges (Zotero "Merge")

  /** A merged-away copy as stored in config.merged. */
  function mergeEntry(key, info, code) {
    if (info.outside) return { key, outside: true }; // merged in from outside the review: never counted
    return {
      key,
      colls: Array.isArray(info.colls) ? info.colls.filter((x) => typeof x === "string") : [],
      catalog: typeof info.catalog === "string" ? info.catalog : "",
      src: Array.isArray(info.src) ? info.src : info.tags ? parseDecision(info.tags, code).src : [],
      ...(info.unknown ? { unknown: true } : {}),
    };
  }

  /** Sources a merged-away copy counts under in the current source mode; null when unknown. */
  function mergedSources(entry, config) {
    if (entry.unknown) return null;
    if (entry.src && entry.src.length) return entry.src;
    if (config.sourceMode === "single") return [config.singleSource || "Database search"];
    if (config.sourceMode === "libraryCatalog") return [entry.catalog || UNASSIGNED];
    return entry.colls && entry.colls.length ? entry.colls : null;
  }

  /**
   * One source per original record behind a main-origin record: the record and every counted copy Zotero
   * merged into it. A copy counts under its own source when known, otherwise under the record's first
   * source. In subcollection mode the merged record already sits in each copy's subcollection, so a
   * membership a copy explains is not counted a second time.
   */
  function originsOf(rec, config) {
    const own = classify(rec, config).sources;
    const merged = rec.mergedFrom || [];
    if (!merged.length) return own;
    const picks = [];
    for (const e of merged) {
      const s = mergedSources(e, config);
      if (!s) { picks.push(own[0]); continue; }
      const m = s.find((x) => MAIN_TYPES.has(sourceType(config, x)));
      if (m) picks.push(m); // a copy found only by other methods is not a database duplicate
    }
    const rest = own.slice();
    for (const x of picks) {
      const i = rest.indexOf(x);
      if (i >= 0 && rest.length > 1) rest.splice(i, 1);
    }
    return rest.concat(picks);
  }

  /**
   * Keep config.merged (record key -> copies Zotero merged into it) in step with the records' "replaces"
   * relations, and set rec.mergedFrom and rec.uncountedMerges.
   * resolved: key -> { inScope, colls, catalog, tags } for merged-away copies still in the Zotero trash.
   * A copy is counted once it has been seen in the review's scope, or when the user chose to count it.
   * Copies merged in from outside the review are ignored. Copies already purged from the trash and never
   * seen are reported as uncounted: the plugin cannot tell where they came from.
   * Returns true if config.merged changed.
   */
  function syncMerged(config, records, resolved) {
    const old = config.merged || {};
    const known = new Map();
    for (const list of Object.values(old)) for (const e of list) known.set(e.key, e);
    const next = {};
    const listed = new Set();
    const recKeys = new Set(records.map((r) => r.key));
    for (const rec of records) {
      const all = [];
      const uncounted = [];
      for (const k of rec.replaces || []) {
        if (recKeys.has(k)) continue; // the copy is back in the review (merge undone): it counts as itself
        const r = resolved && resolved[k];
        if (known.has(k)) all.push(known.get(k));
        else if (r) all.push(mergeEntry(k, r.inScope ? r : { outside: true }, config.code));
        else uncounted.push(k);
      }
      rec.mergedFrom = all.filter((e) => !e.outside);
      rec.uncountedMerges = uncounted;
      if (all.length) next[rec.key] = all;
      for (const e of all) listed.add(e.key);
    }
    // keep what was seen for records not loaded now (e.g. moved out of the collection for a while)
    for (const [k, list] of Object.entries(old)) {
      if (recKeys.has(k)) continue;
      const left = list.filter((e) => !listed.has(e.key));
      if (left.length) next[k] = left;
    }
    const changed = JSON.stringify(next) !== JSON.stringify(old);
    config.merged = next;
    return changed;
  }

  /** Before merging others into keep: note the copies, with their sources, so they stay counted. */
  function recordMerge(config, keep, others) {
    const m = config.merged || (config.merged = {});
    const list = (m[keep.key] || []).slice();
    const add = (e) => { if (!list.some((x) => x.key === e.key)) list.push(e); };
    for (const o of others) {
      add(mergeEntry(o.key, { colls: o.memberships || [], catalog: o.catalog || "", src: o.decision.src.slice() }, config.code));
      for (const e of m[o.key] || []) add(e); // copies merged into it earlier
    }
    m[keep.key] = list;
  }

  /** Count merges whose copies were purged before the plugin saw them. Returns how many were added. */
  function countUncountedMerges(config, records) {
    const m = config.merged || (config.merged = {});
    let n = 0;
    for (const rec of records) {
      if (!(rec.uncountedMerges || []).length) continue;
      const list = (m[rec.key] || []).slice();
      for (const k of rec.uncountedMerges) {
        list.push(mergeEntry(k, { unknown: true }, config.code));
        n++;
      }
      m[rec.key] = list;
    }
    return n;
  }

  // ---------------------------------------------------------------- labels

  /** A label name as stored: single spaces, trimmed, at most 80 characters. */
  function cleanLabel(name) {
    return cleanValue(name).slice(0, MAX_LABEL_LEN).trim();
  }

  /** Normalise a list of label names: cleaned, no empties, no case-insensitive duplicates. */
  function normalizeLabels(list) {
    const seen = new Set();
    const out = [];
    for (const x of Array.isArray(list) ? list : []) {
      const name = cleanLabel(x);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      out.push(name);
    }
    return out;
  }

  /** Add labels found on records (e.g. tagged in Zotero) to config.labels. Returns true if it changed. */
  function syncLabels(config, records) {
    const known = new Set((config.labels || (config.labels = [])).map((x) => x.toLowerCase()));
    let changed = false;
    for (const rec of records) {
      for (const name of rec.decision.labels) {
        if (known.has(name.toLowerCase())) continue;
        known.add(name.toLowerCase());
        config.labels.push(name);
        changed = true;
      }
    }
    return changed;
  }

  /** Report counts in the final set: not removed, in full-text screening, full-text include. */
  function isIncludedReport(rec, config) {
    return rec.decision.ft === "include" && inFTStage(rec, config);
  }

  /**
   * How papers are spread over research questions and labels: for each, all records carrying it and
   * the included reports carrying it. Also included reports that answer no research question, and
   * RQ tags that point at no research question in the protocol.
   */
  function labelSummary(records, config) {
    const rqs = config.protocol.rqs.map((x) => ({ id: x.id, text: x.text, all: 0, included: 0 }));
    const labels = (config.labels || []).map((name) => ({ name, all: 0, included: 0 }));
    const rqById = new Map(rqs.map((x) => [x.id, x]));
    const labelByName = new Map(labels.map((x) => [x.name.toLowerCase(), x]));
    const unknownRQs = new Set();
    let includedWithoutRQ = 0;
    let included = 0;
    for (const rec of records) {
      const d = rec.decision;
      if (removedAs(d)) continue;
      const inc = isIncludedReport(rec, config);
      if (inc) included++;
      if (inc && !d.rqs.some((id) => rqById.has(id))) includedWithoutRQ++;
      for (const id of d.rqs) {
        const x = rqById.get(id);
        if (!x) { unknownRQs.add(id); continue; }
        x.all++;
        if (inc) x.included++;
      }
      for (const name of d.labels) {
        const x = labelByName.get(name.toLowerCase());
        if (!x) continue;
        x.all++;
        if (inc) x.included++;
      }
    }
    return { rqs, labels, included, includedWithoutRQ, unknownRQs: [...unknownRQs].sort() };
  }

  // ---------------------------------------------------------------- protocol

  function emptyProtocol() {
    return {
      objective: "", registry: "",
      rqs: [], include: [], exclude: [],
      registeredAt: null, amendments: [],
      seq: { RQ: 0, IC: 0, EC: 0 },
    };
  }

  function normalizeProtocol(p) {
    const out = emptyProtocol();
    if (!p || typeof p !== "object") return out;
    out.objective = typeof p.objective === "string" ? p.objective : "";
    out.registry = cleanValue(p.registry);
    for (const [prefix, key] of Object.entries(PROTOCOL_LISTS)) {
      const re = new RegExp(`^${prefix}\\d+$`);
      const seen = new Set();
      out[key] = (Array.isArray(p[key]) ? p[key] : [])
        .map((x) => ({ id: cleanValue(x && x.id), text: String((x && x.text) || "").replace(/\s+/g, " ").trim() }))
        .filter((x) => re.test(x.id) && !seen.has(x.id) && seen.add(x.id));
      const maxN = out[key].reduce((m, x) => Math.max(m, Number(x.id.slice(2))), 0);
      out.seq[prefix] = Math.max(maxN, Number(p.seq && p.seq[prefix]) || 0);
    }
    out.registeredAt = typeof p.registeredAt === "string" && p.registeredAt ? p.registeredAt : null;
    out.amendments = (Array.isArray(p.amendments) ? p.amendments : [])
      .filter((a) => a && a.at)
      .map((a) => ({ at: String(a.at), note: String(a.note || ""), changes: Array.isArray(a.changes) ? a.changes.map(String) : [] }));
    return out;
  }

  /** New criterion/RQ ID; IDs are never reused once the protocol is registered. */
  function nextProtocolId(protocol, prefix) {
    protocol.seq[prefix] = (protocol.seq[prefix] || 0) + 1;
    return `${prefix}${protocol.seq[prefix]}`;
  }

  /** Before registration IDs are kept compact (RQ1..n) so the registered protocol reads cleanly. */
  function renumberDraft(protocol) {
    for (const [prefix, key] of Object.entries(PROTOCOL_LISTS)) {
      protocol[key].forEach((x, i) => { x.id = `${prefix}${i + 1}`; });
      protocol.seq[prefix] = protocol[key].length;
    }
  }

  function isRegistered(config) {
    return !!(config && config.protocol && config.protocol.registeredAt);
  }

  /** What is missing before the protocol can be registered (empty list = ready). */
  function protocolProblems(config) {
    const p = config.protocol;
    const out = [];
    if (!p.rqs.some((x) => x.text)) out.push("Add at least one research question.");
    if (!p.include.some((x) => x.text)) out.push("Add at least one inclusion criterion.");
    if (!p.exclude.some((x) => x.text)) out.push("Add at least one exclusion criterion.");
    for (const key of Object.values(PROTOCOL_LISTS)) {
      for (const x of p[key]) if (!x.text) out.push(`${x.id} is empty: write it or remove it.`);
    }
    return out;
  }

  /** A new protocol: no research questions (the reviewer writes them), default eligibility criteria. */
  function defaultProtocol() {
    const p = emptyProtocol();
    addDefaultCriteria(p, ["include", "exclude"]);
    return p;
  }

  /**
   * Append the default criteria to the given lists ("include", "exclude"), skipping any whose text
   * is already there. Returns the number added.
   */
  function addDefaultCriteria(protocol, keys) {
    let added = 0;
    for (const [prefix, key] of [["IC", "include"], ["EC", "exclude"]]) {
      if (!keys.includes(key)) continue;
      const have = new Set(protocol[key].map((x) => x.text.toLowerCase()));
      for (const text of DEFAULT_CRITERIA[key]) {
        if (have.has(text.toLowerCase())) continue;
        protocol[key].push({ id: nextProtocolId(protocol, prefix), text });
        added++;
      }
    }
    return added;
  }

  /** IDs of criteria still worded exactly as a default, so the reviewer can be reminded to adapt them. */
  function unchangedDefaults(protocol) {
    const defaults = new Set([...DEFAULT_CRITERIA.include, ...DEFAULT_CRITERIA.exclude].map((t) => t.toLowerCase()));
    return [...protocol.include, ...protocol.exclude].filter((x) => defaults.has(x.text.toLowerCase())).map((x) => x.id);
  }

  /** Human-readable list of differences between two protocol versions (for the amendment log). */
  function protocolDiff(before, after) {
    const out = [];
    if ((before.objective || "").trim() !== (after.objective || "").trim()) out.push("Objective changed");
    if ((before.registry || "") !== (after.registry || "")) out.push("Registration ID changed");
    for (const key of Object.values(PROTOCOL_LISTS)) {
      const a = new Map(before[key].map((x) => [x.id, x.text]));
      const b = new Map(after[key].map((x) => [x.id, x.text]));
      for (const [id, text] of b) {
        if (!a.has(id)) out.push(`${id} added`);
        else if (a.get(id) !== text) out.push(`${id} reworded`);
      }
      for (const id of a.keys()) if (!b.has(id)) out.push(`${id} removed`);
    }
    return out;
  }

  /**
   * Compute tag edits to set one field.
   * field: 'dup'|'auto'|'removed' (value boolean) | 'ta'|'ft'|'ta-reason'|'ft-reason'|'study' (value string|null)
   *        | 'src' (value string[]).
   * Returns { remove: string[], add: string[] }.
   */
  function tagEdits(tagNames, code, field, value) {
    const p = tagPrefix(code);
    const remove = [];
    const add = [];
    if (FLAGS.includes(field)) {
      const name = p + field;
      const has = tagNames.includes(name);
      if (value && !has) add.push(name);
      if (!value && has) remove.push(name);
      return { remove, add };
    }
    if (field === "src") {
      const want = new Set((value || []).map(cleanValue).filter(Boolean).map((v) => truncateTag(`${p}src=${v}`)));
      for (const t of tagNames) if (t.startsWith(`${p}src=`) && !want.has(t)) remove.push(t);
      for (const t of want) if (!tagNames.includes(t)) add.push(t);
      return { remove, add };
    }
    // rq / label: "rq" sets the whole list, "rq+" adds one value, "rq-" removes one value
    const multi = /^(rq|label)([+-]?)$/.exec(field);
    if (multi) {
      const key = multi[1];
      const head = `${p}${key}=`;
      const norm = (x) => (key === "label" ? cleanLabel(x) : cleanValue(x));
      // labels match regardless of letter case, research question IDs exactly
      const same = (a, b) => (key === "label" ? a.toLowerCase() === b.toLowerCase() : a === b);
      const tag = (x) => truncateTag(head + x);
      const current = tagNames.filter((t) => t.startsWith(head));
      const has = (v) => current.some((t) => same(norm(t.slice(head.length)), v));
      if (key === "rq") for (const x of [].concat(value || [])) if (!RQ_ID.test(cleanValue(x))) throw new Error(`Invalid research question ID: ${x}`);
      if (multi[2] === "+") {
        const v = norm(value);
        if (v && !has(v)) add.push(tag(v));
      } else if (multi[2] === "-") {
        const v = norm(value);
        for (const t of current) if (same(norm(t.slice(head.length)), v)) remove.push(t);
      } else {
        const want = [].concat(value || []).map(norm).filter(Boolean);
        for (const t of current) if (!want.some((v) => same(norm(t.slice(head.length)), v))) remove.push(t);
        for (const v of want) if (!has(v) && !add.some((t) => same(t.slice(head.length), v))) add.push(tag(v));
      }
      return { remove, add };
    }
    if (!SINGLE_KEYS.includes(field)) throw new Error(`Unknown PRISMA field: ${field}`);
    const v = cleanValue(value);
    if (field === "ta" && v && !TA_VALUES.includes(v)) throw new Error(`Invalid TA decision: ${v}`);
    if (field === "ft" && v && !FT_VALUES.includes(v)) throw new Error(`Invalid FT decision: ${v}`);
    const target = v ? truncateTag(`${p}${field}=${v}`) : null;
    for (const t of tagNames) if (t.startsWith(`${p}${field}=`) && t !== target) remove.push(t);
    if (target && !tagNames.includes(target)) add.push(target);
    return { remove, add };
  }

  function truncateTag(t) {
    return t.length > MAX_TAG_LEN ? t.slice(0, MAX_TAG_LEN) : t;
  }

  /** Short status for the item-tree column; covers every review the item takes part in. */
  function columnStatus(tagNames) {
    const byCode = new Map();
    for (const t of tagNames) {
      const m = /^prisma:([a-z0-9][a-z0-9-]{0,23}):/.exec(t);
      if (m && !byCode.has(m[1])) byCode.set(m[1], null);
    }
    const parts = [];
    for (const code of byCode.keys()) {
      const d = parseDecision(tagNames, code);
      let s = "";
      if (d.dup) s = "duplicate";
      else if (d.auto) s = "removed (automation)";
      else if (d.removed) s = "removed (other)";
      else if (d.ft) s = `FT ${d.ft}`;
      else if (d.ta) s = `TA ${d.ta}`;
      if (s) parts.push(byCode.size > 1 ? `${code}: ${s}` : s);
    }
    return parts.join("; ");
  }

  // ---------------------------------------------------------------- normalisation

  function normDOI(s) {
    if (!s) return "";
    const d = String(s).trim().toLowerCase()
      .replace(/^https?:\/\/(dx\.)?doi\.org\//, "")
      .replace(/^doi:\s*/, "");
    const m = /10\.\d{4,9}\/\S+/.exec(d);
    return m ? m[0].replace(/[.,;:)\]}>]+$/, "") : "";
  }

  function extractPMID(extra) {
    const m = /^\s*PMID:\s*(\d+)\s*$/im.exec(extra || "");
    return m ? m[1] : "";
  }

  function extractDOIFromExtra(extra) {
    const m = /^\s*DOI:\s*(\S+)\s*$/im.exec(extra || "");
    return m ? normDOI(m[1]) : "";
  }

  function normTitle(s) {
    return String(s || "")
      .replace(/<[^>]+>/g, "")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
  }

  function parseYear(s) {
    const m = /(1[5-9]\d\d|20\d\d|21\d\d)/.exec(String(s || ""));
    return m ? Number(m[1]) : null;
  }

  // ---------------------------------------------------------------- deduplication

  /**
   * Group likely duplicate records.
   * records: [{ id, doi, pmid, title, year, score, dateAdded }]
   *   score: completeness score (higher = better keeper); dateAdded: sortable string.
   * Matching, in order: identical DOI, identical PMID, identical normalised title with year within ±1
   * (or missing). Groups never merge two records carrying different DOIs (preprint vs article,
   * erratum, companion papers), unless a shared PMID links them.
   * Returns [{ ids, keepId, reasons: string[] }] for groups of size >= 2, largest first.
   */
  function findDuplicateGroups(records, opts) {
    const minTitleLength = (opts && opts.minTitleLength) || 20;
    const byId = new Map(records.map((r) => [r.id, r]));
    const parent = new Map();
    const dois = new Map();
    const reasons = new Map();
    for (const r of records) {
      parent.set(r.id, r.id);
      dois.set(r.id, new Set(r.doi ? [r.doi] : []));
      reasons.set(r.id, new Set());
    }
    const find = (x) => {
      while (parent.get(x) !== x) {
        parent.set(x, parent.get(parent.get(x)));
        x = parent.get(x);
      }
      return x;
    };
    const union = (a, b, reason, force) => {
      const ra = find(a);
      const rb = find(b);
      if (ra === rb) { reasons.get(ra).add(reason); return; }
      const da = dois.get(ra);
      const db = dois.get(rb);
      if (!force && da.size && db.size && ![...da].some((d) => db.has(d))) return;
      parent.set(rb, ra);
      for (const d of db) da.add(d);
      for (const x of reasons.get(rb)) reasons.get(ra).add(x);
      reasons.get(ra).add(reason);
    };
    const bucket = (keyFn) => {
      const m = new Map();
      for (const r of records) {
        const k = keyFn(r);
        if (!k) continue;
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(r);
      }
      return m;
    };

    // sets from Zotero's own duplicate detection (the "Duplicate Items" engine), restricted to these records
    for (const set of (opts && opts.zoteroSets) || []) {
      const ids = set.filter((id) => byId.has(id));
      for (let i = 1; i < ids.length; i++) union(ids[0], ids[i], "Zotero", true);
    }
    for (const list of bucket((r) => r.doi).values()) {
      for (let i = 1; i < list.length; i++) union(list[0].id, list[i].id, "DOI", true);
    }
    for (const list of bucket((r) => r.pmid).values()) {
      for (let i = 1; i < list.length; i++) union(list[0].id, list[i].id, "PMID", true);
    }
    const titleKey = (r) => {
      const t = normTitle(r.title);
      return t.length >= minTitleLength ? t : "";
    };
    for (const list of bucket(titleKey).values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const ya = list[i].year;
          const yb = list[j].year;
          if (ya == null || yb == null || Math.abs(ya - yb) <= 1) union(list[i].id, list[j].id, "title+year", false);
        }
      }
    }

    const groups = new Map();
    for (const r of records) {
      const root = find(r.id);
      if (!groups.has(root)) groups.set(root, []);
      groups.get(root).push(r.id);
    }
    const out = [];
    const notDup = ((opts && opts.notDuplicates) || []).map((keys) => new Set(keys));
    for (const [root, ids] of groups) {
      if (ids.length < 2) continue;
      // marked "not duplicates": every member was in one such set
      if (notDup.some((set) => ids.every((id) => set.has(byId.get(id).key)))) continue;
      const sorted = ids.map((id) => byId.get(id)).sort(keeperOrder);
      out.push({ ids: sorted.map((r) => r.id), keepId: sorted[0].id, reasons: [...reasons.get(root)] });
    }
    out.sort((a, b) => b.ids.length - a.ids.length || String(a.keepId).localeCompare(String(b.keepId)));
    return out;
  }

  function keeperOrder(a, b) {
    return (b.score || 0) - (a.score || 0)
      || String(a.dateAdded || "").localeCompare(String(b.dateAdded || ""))
      || String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
  }

  // ---------------------------------------------------------------- flow computation

  function sourceType(config, name) {
    const s = config.sources && config.sources[name];
    return s && SOURCE_TYPES.includes(s.type) ? s.type : "database";
  }

  /** Initial type guess for a newly seen source name; the user can change it in Setup. */
  function guessSourceType(name) {
    const s = String(name || "").toLowerCase();
    if (/regist|clinicaltrials|ictrp|ct\.gov|euctr|prospero/.test(s)) return "register";
    if (/citation|snowball|reference list|backward|forward|hand ?search/.test(s)) return "citation";
    if (/website|grey lit|gray lit/.test(s)) return "website";
    if (/organi[sz]ation|expert|contact/.test(s)) return "organisation";
    return "database";
  }

  /** Effective sources of a record: src= override tags win over scope-derived sources. */
  function effectiveSources(rec) {
    if (rec.decision.src.length) return rec.decision.src;
    return rec.sources && rec.sources.length ? rec.sources : [UNASSIGNED];
  }

  /**
   * Keep config.sources in step with the records: add an entry for every source a record has, and
   * drop the "(unassigned)" placeholder once no record falls under it (e.g. after "treat the
   * collection as one search"). If the placeholder carries a reported count, search date or search
   * string and the records now sit in exactly one newly added source, those settings move to that
   * source; if they cannot be placed, the placeholder stays so nothing typed is lost.
   * Returns true if config.sources changed.
   */
  function syncSources(config, records) {
    const sources = config.sources || (config.sources = {});
    const added = [];
    let unassigned = false;
    for (const rec of records) {
      for (const s of effectiveSources(rec)) {
        if (s === UNASSIGNED) unassigned = true;
        if (!sources[s]) {
          sources[s] = { type: guessSourceType(s), reported: null, date: "", query: "" };
          added.push(s);
        }
      }
    }
    let changed = added.length > 0;
    const placeholder = sources[UNASSIGNED];
    if (placeholder && !unassigned) {
      const hasData = placeholder.reported != null || !!placeholder.date || !!placeholder.query;
      if (hasData && added.length === 1) sources[added[0]] = Object.assign({}, placeholder);
      if (!hasData || added.length === 1) {
        delete sources[UNASSIGNED];
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Classify a record: origin 'main' (any database/register source) or 'other' (other methods only).
   */
  function classify(rec, config) {
    const srcs = effectiveSources(rec);
    const main = srcs.filter((s) => MAIN_TYPES.has(sourceType(config, s)));
    return main.length
      ? { origin: "main", sources: main }
      : { origin: "other", sources: [srcs[0]] };
  }

  /** Removal before screening, by precedence. */
  function removedAs(d) {
    if (d.dup) return "dup";
    if (d.auto) return "auto";
    if (d.removed) return "removed";
    return null;
  }

  /** Records awaiting a title/abstract decision (main origin, not removed). */
  function inTAStage(rec, config) {
    return classify(rec, config).origin === "main" && !removedAs(rec.decision);
  }

  /** Records sought for full-text retrieval. */
  function inFTStage(rec, config) {
    if (removedAs(rec.decision)) return false;
    const c = classify(rec, config);
    return c.origin === "other" || rec.decision.ta === "include";
  }

  function emptyFT() {
    return { sought: 0, notRetrieved: 0, assessed: 0, excluded: 0, excludedReasons: [], included: 0, maybe: 0, undecided: 0 };
  }

  function tallyFT(bucket, d, reasonCounts) {
    bucket.sought++;
    if (d.ft === "not-retrieved") { bucket.notRetrieved++; return; }
    bucket.assessed++;
    if (d.ft === "include") bucket.included++;
    else if (d.ft === "exclude") {
      bucket.excluded++;
      // PRISMA reports one reason per excluded report: the primary (first) one.
      const r = d.ftReasons[0] || NO_REASON;
      reasonCounts.set(r, (reasonCounts.get(r) || 0) + 1);
    }
    else if (d.ft === "maybe") bucket.maybe++;
    else bucket.undecided++;
  }

  /** [{ id, reason (display label), n }] in protocol order, unknown reasons last. */
  function sortedReasons(map, config) {
    const order = config.protocol ? config.protocol.exclude.map((x) => x.id) : [];
    const idx = new Map(order.map((r, i) => [r, i]));
    return [...map.entries()]
      .map(([id, n]) => ({ id, reason: id === NO_REASON ? NO_REASON : reasonLabel(config, id), n }))
      .sort((a, b) => (idx.has(a.id) ? idx.get(a.id) : 1e9) - (idx.has(b.id) ? idx.get(b.id) : 1e9)
        || b.n - a.n || a.reason.localeCompare(b.reason));
  }

  /**
   * Compute PRISMA 2020 flow counts.
   * records: [{ id, sources: string[], decision }]  (decision from parseDecision)
   * Records identified = record-source memberships, so an item that sits in two source
   * subcollections (e.g. after Zotero "Merge items") counts as 2 identified + 1 duplicate removed.
   */
  function computeFlow(records, config) {
    const perSource = new Map();
    const main = {
      identified: 0, identifiedDatabases: 0, identifiedRegisters: 0,
      databases: [], registers: [],
      duplicates: 0, duplicatesMerged: 0, duplicatesTagged: 0, mergedCopies: 0, uncountedMerges: 0, automation: 0, otherRemoved: 0,
      screened: 0, taExcluded: 0, taMaybe: 0, taUndecided: 0,
      ...emptyFT(),
    };
    const other = { identified: 0, byType: { website: 0, organisation: 0, citation: 0, other: 0 }, sources: [], flagged: 0, ...emptyFT() };
    const mainReasons = new Map();
    const otherReasons = new Map();
    const taReasons = new Map();
    const reasonIssues = { missing: 0, unknown: 0, "wrong-kind": 0 };
    const checkReasons = (decision, reasons) => {
      const p = reasonProblem(config, decision, reasons);
      if (p) reasonIssues[p]++;
    };
    const studies = new Set();
    let reportsWithoutStudy = 0;
    const warnings = [];
    let conflicts = 0;
    let ftExcludeNoReason = 0;
    let unassigned = 0;
    let ftWithoutTA = 0;
    let dupOnMerged = 0;

    for (const rec of records) {
      const d = rec.decision;
      if (d.conflicts.length) conflicts++;
      const c = classify(rec, config);
      if (c.sources.includes(UNASSIGNED)) unassigned++;
      const rm = removedAs(d);

      if (c.origin === "main") {
        const origins = originsOf(rec, config);
        for (const s of origins) {
          perSource.set(s, (perSource.get(s) || 0) + 1);
          if (sourceType(config, s) === "register") main.identifiedRegisters++;
          else main.identifiedDatabases++;
        }
        main.identified += origins.length;
        main.duplicatesMerged += origins.length - 1;
        main.mergedCopies += (rec.mergedFrom || []).length;
        main.uncountedMerges += (rec.uncountedMerges || []).length;
        if (d.dup && (rec.replaces || []).length) dupOnMerged++;
        if (rm === "dup") { main.duplicatesTagged++; continue; }
        if (rm === "auto") { main.automation++; continue; }
        if (rm === "removed") { main.otherRemoved++; continue; }
        main.screened++;
        checkReasons(d.ta, d.taReasons);
        if (d.ta === "exclude") {
          main.taExcluded++;
          const r = d.taReasons[0] || NO_REASON;
          taReasons.set(r, (taReasons.get(r) || 0) + 1);
          continue;
        }
        if (d.ta === "maybe") { main.taMaybe++; if (d.ft) ftWithoutTA++; continue; }
        if (d.ta !== "include") { main.taUndecided++; if (d.ft) ftWithoutTA++; continue; }
        tallyFT(main, d, mainReasons);
        checkReasons(d.ft, d.ftReasons);
        if (d.ft === "exclude" && !d.ftReasons.length) ftExcludeNoReason++;
        if (d.ft === "include") { if (d.study) studies.add(d.study); else reportsWithoutStudy++; }
      } else {
        const s = c.sources[0];
        const t = sourceType(config, s);
        perSource.set(s, (perSource.get(s) || 0) + 1);
        other.identified++;
        other.byType[t in other.byType ? t : "other"]++;
        if (rm) { other.flagged++; continue; }
        tallyFT(other, d, otherReasons);
        checkReasons(d.ft, d.ftReasons);
        if (d.ft === "exclude" && !d.ftReasons.length) ftExcludeNoReason++;
        if (d.ft === "include") { if (d.study) studies.add(d.study); else reportsWithoutStudy++; }
      }
    }

    main.duplicates = main.duplicatesMerged + main.duplicatesTagged;
    main.excludedReasons = sortedReasons(mainReasons, config);
    other.excludedReasons = sortedReasons(otherReasons, config);
    main.taExcludedReasons = sortedReasons(taReasons, config);
    for (const [name, n] of perSource) {
      const t = sourceType(config, name);
      const reported = config.sources && config.sources[name] && config.sources[name].reported;
      const entry = { name, type: t, n, reported: Number.isFinite(reported) ? reported : null };
      if (t === "database") main.databases.push(entry);
      else if (t === "register") main.registers.push(entry);
      else other.sources.push(entry);
      if (entry.reported != null && entry.reported !== n) {
        warnings.push(`Source "${name}": ${n} records in Zotero but ${entry.reported} reported by the search. The diagram uses the Zotero count.`);
      }
    }
    const byName = (a, b) => a.name.localeCompare(b.name);
    main.databases.sort(byName);
    main.registers.sort(byName);
    other.sources.sort(byName);

    const reports = main.included + other.included;
    const included = { reports, studies: studies.size + reportsWithoutStudy };

    if (!isRegistered(config)) warnings.push("The protocol (research questions and eligibility criteria) is not registered yet; screening is locked until it is.");
    if (main.uncountedMerges) warnings.push(`${main.uncountedMerges} merge(s) done in Zotero are not counted as duplicates: the merged-away copies are no longer in the trash, so the plugin cannot tell whether they came from this review's searches. Count them on the Deduplication step if they did.`);
    if (dupOnMerged) warnings.push(`${dupOnMerged} merged record(s) still carry the duplicate tag of a merged-away copy, so they are left out of screening. Clear it on the Deduplication step.`);
    if (unassigned) warnings.push(`${unassigned} record(s) have no source (not in any source subcollection / empty "Library Catalog").`);
    if (main.taUndecided) warnings.push(`${main.taUndecided} record(s) still need a title/abstract decision.`);
    if (main.taMaybe) warnings.push(`${main.taMaybe} title/abstract "maybe" decision(s) unresolved; they are not counted as sought for retrieval.`);
    const ftOpen = main.undecided + main.maybe + other.undecided + other.maybe;
    if (ftOpen) warnings.push(`${ftOpen} report(s) still need a full-text decision (undecided or "maybe").`);
    if (reasonIssues.missing) warnings.push(`${reasonIssues.missing} include/exclude decision(s) cite no criterion; every decision needs a reason.`);
    if (reasonIssues.unknown) warnings.push(`${reasonIssues.unknown} decision(s) cite a reason that is not in the protocol (free text, or a removed criterion).`);
    if (reasonIssues["wrong-kind"]) warnings.push(`${reasonIssues["wrong-kind"]} decision(s) cite the wrong kind of criterion (an exclusion criterion on an include, or the reverse).`);
    if (ftWithoutTA) warnings.push(`${ftWithoutTA} record(s) have a full-text decision without a title/abstract "include"; ignored.`);
    if (other.flagged) warnings.push(`${other.flagged} other-methods record(s) are tagged as removed/duplicate and left out of that column.`);
    if (conflicts) warnings.push(`${conflicts} record(s) carry conflicting PRISMA tags (e.g. two "ta=" values); the last one read wins — clean them up.`);

    const complete = isRegistered(config) && !main.taUndecided && !main.taMaybe && !ftOpen
      && !ftExcludeNoReason && !reasonIssues.missing && !reasonIssues.unknown && !reasonIssues["wrong-kind"];
    const extraction = config.extraction && config.extraction.fields.length ? extractionProgress(config, records) : null;
    return { main, other, included, warnings, complete, reasonIssues, labels: labelSummary(records, config), extraction, totalRecords: records.length };
  }

  // ---------------------------------------------------------------- exports

  function csvCell(v) {
    let s = v == null ? "" : String(v);
    if (/^[=+@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  /** rows: [{ key, title, creators, year, venue, doi, sources, decision, origin }] */
  function decisionsCSV(rows, config) {
    const head = ["zotero_key", "title", "authors", "year", "venue", "doi", "sources", "origin",
      "removed_before_screening", "ta_decision", "ta_reason", "ta_reason_text", "ft_decision", "ft_reason", "ft_reason_text", "study_id",
      "research_questions", "labels"];
    const labels = (list) => list.map((id) => reasonLabel(config, id)).join("; ");
    const lines = [head.join(",")];
    for (const r of rows) {
      const d = r.decision;
      lines.push([
        r.key, r.title, r.creators, r.year, r.venue, r.doi,
        effectiveSources(r).join("; "), classify(r, config).origin,
        removedAs(d) || "", d.ta || "", d.taReasons.join(", "), labels(d.taReasons),
        d.ft || "", d.ftReasons.join(", "), labels(d.ftReasons), d.study || "",
        d.rqs.join(", "), d.labels.join("; "),
      ].map(csvCell).join(","));
    }
    return lines.join("\r\n") + "\r\n";
  }

  // ---------------------------------------------------------------- data extraction

  /** Field types of the data extraction form, in the order the form designer offers them. */
  const EXTRACTION_TYPES = {
    text: { label: "Text", hint: "Free text" },
    number: { label: "Number", hint: "e.g. 12 or 3.5" },
    date: { label: "Date", hint: "2024, 2024-05 or 2024-05-17" },
    yesno: { label: "Yes / no", hint: "Yes or no" },
    one: { label: "Pick one", hint: "One option from a list", options: true },
    many: { label: "Pick several", hint: "Any number of options from a list", options: true },
  };
  const FIELD_ID = /^D\d+$/;
  const MAX_FIELD_NAME = 120;

  function emptyExtraction() {
    return { fields: [], values: {}, done: {}, seq: 0 };
  }

  /** Option lists: one line each, no empties, no case-insensitive duplicates. */
  function cleanOptions(list) {
    const out = [];
    for (const x of Array.isArray(list) ? list : []) {
      const v = cleanValue(x).slice(0, MAX_FIELD_NAME);
      if (v && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
    }
    return out;
  }

  function normalizeField(f) {
    if (!f || typeof f !== "object" || !FIELD_ID.test(f.id) || !EXTRACTION_TYPES[f.type]) return null;
    return {
      id: f.id,
      name: cleanValue(f.name).slice(0, MAX_FIELD_NAME),
      type: f.type,
      options: EXTRACTION_TYPES[f.type].options ? cleanOptions(f.options) : [],
      help: cleanValue(f.help).slice(0, 300),
    };
  }

  const storable = (v) => typeof v === "string" || typeof v === "boolean" || Number.isFinite(v)
    || (Array.isArray(v) && v.every((x) => typeof x === "string"));

  function normalizeExtraction(x) {
    const out = emptyExtraction();
    if (!x || typeof x !== "object") return out;
    for (const f of Array.isArray(x.fields) ? x.fields : []) {
      const n = normalizeField(f);
      if (n && !out.fields.some((g) => g.id === n.id)) out.fields.push(n);
    }
    if (x.values && typeof x.values === "object") {
      for (const [key, vals] of Object.entries(x.values)) {
        if (!vals || typeof vals !== "object") continue;
        const clean = {};
        for (const [id, v] of Object.entries(vals)) if (FIELD_ID.test(id) && storable(v)) clean[id] = v;
        if (Object.keys(clean).length) out.values[key] = clean;
      }
    }
    if (x.done && typeof x.done === "object") {
      for (const [key, at] of Object.entries(x.done)) if (typeof at === "string" && at) out.done[key] = at;
    }
    const top = Math.max(0, ...out.fields.map((f) => Number(f.id.slice(1))));
    out.seq = Math.max(Number.isInteger(x.seq) ? x.seq : 0, top);
    return out;
  }

  /** A new field with the next unused ID (IDs of deleted fields are not reused). */
  function addField(ex, type, name) {
    ex.seq = Math.max(ex.seq || 0, ...ex.fields.map((f) => Number(f.id.slice(1)))) + 1;
    const f = { id: `D${ex.seq}`, name: cleanValue(name).slice(0, MAX_FIELD_NAME), type, options: [], help: "" };
    ex.fields.push(f);
    return f;
  }

  /** Delete a field and every value recorded for it. Returns how many values went. */
  function removeField(ex, id) {
    ex.fields = ex.fields.filter((f) => f.id !== id);
    let n = 0;
    for (const [key, vals] of Object.entries(ex.values)) {
      if (id in vals) {
        delete vals[id];
        n++;
        if (!Object.keys(vals).length) delete ex.values[key];
      }
    }
    return n;
  }

  function isFilled(v) {
    if (v == null) return false;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "string") return v.trim() !== "";
    return true;
  }

  /**
   * What the user typed or picked, as the value to store: { value } (null clears the field) or
   * { error } when it does not fit the field's type.
   */
  function parseFieldValue(field, raw) {
    switch (field.type) {
      case "text": {
        const v = String(raw == null ? "" : raw).trim();
        return { value: v || null };
      }
      case "number": {
        const v = String(raw == null ? "" : raw).trim();
        if (!v) return { value: null };
        const n = Number(/^-?\d+,\d+$/.test(v) ? v.replace(",", ".") : v);
        return Number.isFinite(n) ? { value: n } : { error: "Not a number. Use digits, with a dot or comma for decimals." };
      }
      case "date": {
        const v = String(raw == null ? "" : raw).trim();
        if (!v) return { value: null };
        const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(v);
        if (!m) return { error: "Use 2024, 2024-05 or 2024-05-17." };
        const mo = m[2] ? Number(m[2]) : 1;
        const d = m[3] ? Number(m[3]) : 1;
        const dt = new Date(Date.UTC(Number(m[1]), mo - 1, d));
        if (mo < 1 || mo > 12 || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return { error: "Not a valid date." };
        return { value: v };
      }
      case "yesno":
        return { value: raw === true || raw === false ? raw : null };
      case "one": {
        const v = cleanValue(raw);
        return { value: v || null };
      }
      case "many": {
        const list = cleanOptions([].concat(raw == null ? [] : raw));
        return { value: list.length ? list : null };
      }
      default:
        return { error: "Unknown field type." };
    }
  }

  /** A stored value as text (CSV, report). */
  function formatFieldValue(field, v) {
    if (!isFilled(v)) return "";
    if (field.type === "yesno") return v ? "Yes" : "No";
    return Array.isArray(v) ? v.join("; ") : String(v);
  }

  /** Values of a pick field that are no longer among its options (renamed or removed options). */
  function strayOptions(field, v) {
    if (!field.options.length || !isFilled(v)) return [];
    const have = new Set(field.options.map((o) => o.toLowerCase()));
    return [].concat(v).filter((x) => !have.has(String(x).toLowerCase()));
  }

  function extractionRows(config, records) {
    return records.filter((r) => !removedAs(r.decision) && isIncludedReport(r, config));
  }

  /** Fields filled for one record. */
  function filledFields(config, key) {
    const vals = config.extraction.values[key] || {};
    return config.extraction.fields.filter((f) => isFilled(vals[f.id])).length;
  }

  /** Included reports to extract from: done (marked by the reviewer), started, not started. */
  function extractionProgress(config, records) {
    const rows = extractionRows(config, records);
    let done = 0;
    let started = 0;
    for (const r of rows) {
      if (config.extraction.done[r.key]) done++;
      else if (filledFields(config, r.key)) started++;
    }
    return { total: rows.length, done, started, todo: rows.length - done - started };
  }

  /** One row per included report, one column per field. */
  function extractionCSV(rows, config) {
    const ex = config.extraction;
    const head = ["zotero_key", "study_id", "title", "authors", "year", "venue", "doi", "sources", "extraction_done",
      ...ex.fields.map((f) => `${f.name || f.id} (${f.id})`)];
    const lines = [head.map(csvCell).join(",")];
    for (const r of rows) {
      const vals = ex.values[r.key] || {};
      lines.push([
        r.key, r.decision.study || "", r.title, r.creators, r.year, r.venue, r.doi, effectiveSources(r).join("; "),
        ex.done[r.key] ? "yes" : "no",
        ...ex.fields.map((f) => formatFieldValue(f, vals[f.id])),
      ].map(csvCell).join(","));
    }
    return lines.join("\r\n") + "\r\n";
  }

  // ---------------------------------------------------------------- analysis (report charts)

  /** Included reports per publication year, oldest first, with empty years in between; plus reports without a year. */
  function includedPerYear(config, records) {
    const by = new Map();
    let none = 0;
    for (const r of extractionRows(config, records)) {
      if (r.year) by.set(r.year, (by.get(r.year) || 0) + 1);
      else none++;
    }
    const years = [...by.keys()].sort((a, b) => a - b);
    const out = [];
    if (years.length) for (let y = years[0]; y <= years[years.length - 1]; y++) out.push({ label: String(y), n: by.get(y) || 0 });
    return { bars: out, none };
  }

  /**
   * Per source: records identified there (as in the flow diagram) and included reports found there.
   * A report found in two sources counts in both.
   */
  function includedPerSource(config, records, flow) {
    const identified = new Map();
    for (const e of [...flow.main.databases, ...flow.main.registers, ...flow.other.sources]) identified.set(e.name, e.n);
    const included = new Map();
    for (const r of extractionRows(config, records)) {
      for (const src of effectiveSources(r)) included.set(src, (included.get(src) || 0) + 1);
    }
    return [...identified.entries()]
      .map(([name, n]) => ({ name, identified: n, included: included.get(name) || 0 }))
      .sort((a, b) => b.identified - a.identified || a.name.localeCompare(b.name));
  }

  /**
   * For a yes/no, pick-one or pick-several field: included reports per answer (options largest first,
   * yes before no), how many reports have it filled, and answers no longer among the options.
   */
  function fieldDistribution(field, config, records) {
    const options = field.type === "yesno" ? ["Yes", "No"] : field.options;
    const counts = options.map(() => 0);
    let total = 0;
    let filled = 0;
    let stray = 0;
    for (const r of extractionRows(config, records)) {
      total++;
      const v = (config.extraction.values[r.key] || {})[field.id];
      if (!isFilled(v)) continue;
      filled++;
      const answers = field.type === "yesno" ? [v ? "Yes" : "No"] : [].concat(v);
      for (const a of answers) {
        const i = options.findIndex((o) => o.toLowerCase() === String(a).toLowerCase());
        if (i >= 0) counts[i]++;
        else stray++;
      }
    }
    let bars = options.map((label, i) => ({ label, n: counts[i], i }));
    if (field.type !== "yesno") bars.sort((a, b) => b.n - a.n || a.i - b.i);
    bars = bars.map(({ label, n }) => ({ label, n }));
    return { bars, total, filled, stray };
  }

  // ---------------------------------------------------------------- config note

  function escapeHTML(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function unescapeHTML(s) {
    return String(s)
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  }

  function defaultConfig({ name, code, collectionKey }) {
    const now = new Date().toISOString();
    return {
      schema: SCHEMA,
      name: name || "PRISMA review",
      code: code || slugCode(name),
      collectionKey: collectionKey || null,
      includeSubcollections: true,
      sourceMode: collectionKey ? "subcollection" : "libraryCatalog",
      singleSource: "",
      sources: {},
      protocol: defaultProtocol(),
      highlight: { include: [], exclude: [] },
      labels: [],
      merged: {},
      notDuplicates: [],
      extraction: emptyExtraction(),
      created: now,
      modified: now,
    };
  }

  function normalizeConfig(c) {
    if (!c || typeof c !== "object") throw new Error("Invalid review config");
    if (!isValidCode(c.code)) throw new Error(`Invalid review code: ${c.code}`);
    const out = defaultConfig({ name: c.name, code: c.code, collectionKey: c.collectionKey });
    Object.assign(out, c);
    out.schema = SCHEMA;
    out.sourceMode = SOURCE_MODES.includes(c.sourceMode) ? c.sourceMode : (c.collectionKey ? "subcollection" : "libraryCatalog");
    if (out.sourceMode === "subcollection" && !c.collectionKey) out.sourceMode = "libraryCatalog";
    out.singleSource = cleanValue(c.singleSource);
    out.includeSubcollections = c.includeSubcollections !== false;
    out.sources = {};
    for (const [k, v] of Object.entries(c.sources || {})) {
      out.sources[k] = {
        type: v && SOURCE_TYPES.includes(v.type) ? v.type : "database",
        reported: v && Number.isFinite(v.reported) ? v.reported : null,
        date: v && typeof v.date === "string" ? v.date.trim() : "",
        query: v && typeof v.query === "string" ? v.query : "",
      };
    }
    out.protocol = normalizeProtocol(c.protocol);
    delete out.taReasons; // superseded by protocol criteria (v0.1 free-text reasons are still read from tags)
    delete out.ftReasons;
    const hl = c.highlight || {};
    out.highlight = {
      include: Array.isArray(hl.include) ? hl.include.map(cleanValue).filter(Boolean) : [],
      exclude: Array.isArray(hl.exclude) ? hl.exclude.map(cleanValue).filter(Boolean) : [],
    };
    out.labels = normalizeLabels(c.labels);
    out.merged = {};
    if (c.merged && typeof c.merged === "object") {
      for (const [k, list] of Object.entries(c.merged)) {
        if (!Array.isArray(list)) continue;
        const entries = list.filter((e) => e && typeof e.key === "string").map((e) => mergeEntry(e.key, e, out.code));
        if (entries.length) out.merged[k] = entries;
      }
    }
    out.notDuplicates = Array.isArray(c.notDuplicates)
      ? c.notDuplicates.filter((x) => Array.isArray(x) && x.length > 1).map((x) => x.map(String))
      : [];
    out.extraction = normalizeExtraction(c.extraction);
    return out;
  }

  function flowSummaryLines(flow) {
    const m = flow.main;
    const o = flow.other;
    const L = [];
    L.push(`Records identified (databases): ${m.identifiedDatabases}`);
    if (m.identifiedRegisters) L.push(`Records identified (registers): ${m.identifiedRegisters}`);
    L.push(`Duplicates removed: ${m.duplicates}`);
    if (m.automation) L.push(`Marked ineligible by automation tools: ${m.automation}`);
    if (m.otherRemoved) L.push(`Removed for other reasons: ${m.otherRemoved}`);
    L.push(`Records screened: ${m.screened}`);
    L.push(`Records excluded (title/abstract): ${m.taExcluded}`);
    L.push(`Reports sought for retrieval: ${m.sought}`);
    L.push(`Reports not retrieved: ${m.notRetrieved}`);
    L.push(`Reports assessed for eligibility: ${m.assessed}`);
    L.push(`Reports excluded (full text): ${m.excluded}`);
    if (o.identified) {
      L.push(`Other methods — records identified: ${o.identified}, sought: ${o.sought}, not retrieved: ${o.notRetrieved}, assessed: ${o.assessed}, excluded: ${o.excluded}`);
    }
    L.push(`Studies included: ${flow.included.studies} (reports: ${flow.included.reports})`);
    return L;
  }

  function renderReviewNote(config, flow) {
    const parts = [];
    parts.push(`<h1>PRISMA review: ${escapeHTML(config.name)}</h1>`);
    parts.push(`<p>Review code <b>${escapeHTML(config.code)}</b>. Decisions are stored as tags <code>prisma:${escapeHTML(config.code)}:…</code>. Managed by the PRISMA Review Pipeline plugin.</p>`);
    const p = config.protocol;
    if (p) {
      parts.push(`<h2>Protocol</h2><p>${p.registeredAt
        ? `Registered ${escapeHTML(p.registeredAt.slice(0, 10))}${p.registry ? ` (${escapeHTML(p.registry)})` : ""}.`
        : "<b>Draft — not registered.</b>"}</p>`);
      if (p.objective.trim()) parts.push(`<p><b>Objective.</b> ${escapeHTML(p.objective.trim())}</p>`);
      const list = (title, xs) => {
        if (!xs.length) return;
        parts.push(`<h3>${title}</h3><ul>`);
        for (const x of xs) parts.push(`<li><b>${escapeHTML(x.id)}</b> ${escapeHTML(x.text)}</li>`);
        parts.push("</ul>");
      };
      list("Research questions", p.rqs);
      list("Inclusion criteria", p.include);
      list("Exclusion criteria", p.exclude);
      if ((config.labels || []).length) parts.push(`<h3>Labels</h3><p>${config.labels.map(escapeHTML).join(" · ")}</p>`);
      if (p.amendments.length) {
        parts.push("<h3>Amendments</h3><ul>");
        for (const a of p.amendments) {
          parts.push(`<li>${escapeHTML(a.at.slice(0, 10))}: ${escapeHTML(a.note)}${a.changes.length ? ` (${escapeHTML(a.changes.join(", "))})` : ""}</li>`);
        }
        parts.push("</ul>");
      }
    }
    if (flow) {
      parts.push(`<h2>Flow summary (${escapeHTML(new Date().toISOString().slice(0, 10))})</h2><ul>`);
      for (const l of flowSummaryLines(flow)) parts.push(`<li>${escapeHTML(l)}</li>`);
      parts.push("</ul>");
      if (flow.main.excludedReasons.length) {
        parts.push("<h3>Full-text exclusion reasons</h3><ul>");
        for (const r of flow.main.excludedReasons) parts.push(`<li>${escapeHTML(r.reason)}: ${r.n}</li>`);
        parts.push("</ul>");
      }
      const ls = flow.labels;
      if (ls && (ls.rqs.length || ls.labels.length)) {
        parts.push("<h3>Included reports by research question and label</h3><ul>");
        for (const x of ls.rqs) parts.push(`<li><b>${escapeHTML(x.id)}</b> ${escapeHTML(x.text)}: ${x.included}</li>`);
        for (const x of ls.labels) parts.push(`<li>${escapeHTML(x.name)}: ${x.included}</li>`);
        if (ls.included) parts.push(`<li>Answering no research question: ${ls.includedWithoutRQ} of ${ls.included}</li>`);
        parts.push("</ul>");
      }
      const ex = flow.extraction;
      if (ex) {
        parts.push(`<h3>Data extraction</h3><p>${config.extraction.fields.length} fields · ${ex.done} of ${ex.total} included reports done, ${ex.started} started.</p>`);
      }
    }
    parts.push("<p><i>Configuration (do not edit the block below):</i></p>");
    parts.push(`<pre>${escapeHTML(NOTE_MARKER + " " + JSON.stringify(config))}</pre>`);
    return `<div data-schema-version="9">${parts.join("")}</div>`;
  }

  /** Extract the config JSON from a review note's HTML; null if absent or unreadable. */
  function parseReviewNote(html) {
    const re = /<pre\b[^>]*>([\s\S]*?)<\/pre>/gi;
    let m;
    while ((m = re.exec(String(html || "")))) {
      const text = unescapeHTML(m[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim();
      if (!text.startsWith(NOTE_MARKER)) continue;
      try {
        return normalizeConfig(JSON.parse(text.slice(NOTE_MARKER.length).trim()));
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  /** Plain-text protocol (Markdown), for the paper's methods section or a registry form. */
  function protocolMarkdown(config) {
    const p = config.protocol;
    const L = [`# ${config.name}: review protocol`, ""];
    L.push(p.registeredAt ? `Registered: ${p.registeredAt.slice(0, 10)}${p.registry ? ` (${p.registry})` : ""}` : "Status: draft (not registered)", "");
    if (p.objective.trim()) L.push("## Objective", "", p.objective.trim(), "");
    const list = (title, xs) => { if (xs.length) L.push(`## ${title}`, "", ...xs.map((x) => `- **${x.id}** ${x.text}`), ""); };
    list("Research questions", p.rqs);
    list("Inclusion criteria", p.include);
    list("Exclusion criteria", p.exclude);
    if ((config.labels || []).length) L.push("## Labels (not part of the registered protocol)", "", ...config.labels.map((x) => `- ${x}`), "");
    const fields = (config.extraction && config.extraction.fields) || [];
    if (fields.length) {
      L.push("## Data extraction form (not part of the registered protocol)", "", ...fields.map((f) =>
        `- **${f.id}** ${f.name || "(unnamed)"}: ${EXTRACTION_TYPES[f.type].label.toLowerCase()}${f.options.length ? ` (${f.options.join(" / ")})` : ""}${f.help ? `. ${f.help}` : ""}`), "");
    }
    if (p.amendments.length) {
      L.push("## Amendments", "", ...p.amendments.map((a) => `- ${a.at.slice(0, 10)}: ${a.note}${a.changes.length ? ` (${a.changes.join(", ")})` : ""}`), "");
    }
    return L.join("\n");
  }

  return {
    TAG_ROOT, NOTE_MARKER, SOURCE_TYPES, SOURCE_MODES, MAIN_TYPES, TA_VALUES, FT_VALUES, FLAGS, UNASSIGNED, NO_REASON,
    DEFAULT_FT_REASONS, PROTOCOL_LISTS, DEFAULT_CRITERIA, PRISMA_LINKS, STEP_GUIDANCE, MULTI_KEYS,
    reasonList, reasonValue, criterion, reasonLabel, reasonKind, reasonProblem,
    emptyProtocol, defaultProtocol, addDefaultCriteria, unchangedDefaults, normalizeProtocol, nextProtocolId, renumberDraft, isRegistered, protocolProblems, protocolDiff, protocolMarkdown,
    tagPrefix, isValidCode, slugCode, parseDecision, emptyDecision, tagEdits, columnStatus,
    normDOI, extractPMID, extractDOIFromExtra, normTitle, parseYear,
    findDuplicateGroups,
    cleanLabel, normalizeLabels, syncLabels, isIncludedReport, labelSummary,
    mergedSources, originsOf, syncMerged, recordMerge, countUncountedMerges,
    sourceType, guessSourceType, effectiveSources, syncSources, classify, removedAs, inTAStage, inFTStage, computeFlow,
    decisionsCSV, csvCell,
    EXTRACTION_TYPES, emptyExtraction, cleanOptions, normalizeExtraction, addField, removeField, isFilled, parseFieldValue, formatFieldValue, strayOptions,
    extractionRows, filledFields, extractionProgress, extractionCSV, includedPerYear, includedPerSource, fieldDistribution,
    escapeHTML, unescapeHTML, defaultConfig, normalizeConfig, renderReviewNote, parseReviewNote, flowSummaryLines,
  };
});
