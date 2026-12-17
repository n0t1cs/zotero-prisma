/*
 * Zotero adapter: everything that touches the Zotero data model.
 * createPrismaAdapter(Zotero, PrismaCore) -> API. Used by bootstrap.js and the review window.
 */
(function (root) {
  "use strict";

  root.createPrismaAdapter = function createPrismaAdapter(Zotero, Core) {
    // ------------------------------------------------------------ scope

    function getLibrary(libraryID) {
      const lib = Zotero.Libraries.get(libraryID);
      if (!lib) throw new Error(`Library ${libraryID} not found`);
      return lib;
    }

    function getCollection(libraryID, collectionKey) {
      if (!collectionKey) return null;
      const c = Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey);
      if (!c || c.deleted) throw new Error("The review collection no longer exists (deleted or in the trash).");
      return c;
    }

    function scopeLabel(libraryID, collectionKey) {
      const lib = getLibrary(libraryID);
      if (!collectionKey) return lib.name;
      const c = getCollection(libraryID, collectionKey);
      const path = [];
      let cur = c;
      while (cur) {
        path.unshift(cur.name);
        cur = cur.parentKey ? Zotero.Collections.getByLibraryAndKey(libraryID, cur.parentKey) : null;
      }
      return `${lib.name} › ${path.join(" › ")}`;
    }

    /** Returns Map(itemID -> { item, memberships:Set<sourceName> }) of regular, non-trashed items. */
    /**
     * Collections that make up the review, mapped to the source they stand for: the review collection itself
     * -> null, a collection under a source subcollection -> that subcollection's name. null when the review
     * covers the whole library.
     */
    function scopeCollections(config, libraryID) {
      if (!config.collectionKey) return null;
      const map = new Map();
      const rootColl = getCollection(libraryID, config.collectionKey);
      map.set(rootColl.id, null);
      const walk = (coll, srcName) => {
        map.set(coll.id, srcName);
        for (const child of coll.getChildCollections(false, false)) walk(child, srcName);
      };
      if (config.sourceMode === "subcollection" || config.includeSubcollections) {
        for (const child of rootColl.getChildCollections(false, false)) walk(child, child.name);
      }
      return map;
    }

    async function collectScope(config, libraryID) {
      const out = new Map();
      const add = (item, src) => {
        if (!item || !item.isRegularItem() || item.deleted) return;
        let e = out.get(item.id);
        if (!e) out.set(item.id, (e = { item, memberships: new Set() }));
        if (src) e.memberships.add(src);
      };
      if (!config.collectionKey) {
        const items = await Zotero.Items.getAll(libraryID, true, false);
        for (const it of items) add(it, null);
        return out;
      }
      const rootColl = getCollection(libraryID, config.collectionKey);
      for (const it of rootColl.getChildItems(false, false)) add(it, null);
      const walk = (coll, srcName) => {
        for (const it of coll.getChildItems(false, false)) add(it, srcName);
        for (const child of coll.getChildCollections(false, false)) walk(child, srcName);
      };
      if (config.sourceMode === "subcollection" || config.includeSubcollections) {
        for (const child of rootColl.getChildCollections(false, false)) walk(child, child.name);
      }
      return out;
    }

    function field(item, name) {
      try {
        return item.getField(name) || "";
      } catch (e) {
        return "";
      }
    }

    function formatCreators(item) {
      const cs = item.getCreators();
      const names = cs.map((c) => (c.fieldMode === 1 || !c.firstName
        ? c.lastName
        : `${c.lastName} ${c.firstName.split(/[\s-]+/).filter(Boolean).map((p) => p[0]).join("")}`));
      return names.join("; ");
    }

    function attachmentInfo(item) {
      let pdf = 0;
      let files = 0;
      for (const id of item.getAttachments(false)) {
        const a = Zotero.Items.get(id);
        if (!a || a.deleted) continue;
        if (a.isFileAttachment && a.isFileAttachment()) files++;
        if (a.attachmentContentType === "application/pdf") pdf++;
      }
      return { pdf, files };
    }

    /** Load every record in scope as a plain object the core understands. */
    async function loadRecords(config, libraryID) {
      const scope = await collectScope(config, libraryID);
      const items = [...scope.values()].map((e) => e.item);
      if (items.length && Zotero.Items.loadDataTypes) {
        await Zotero.Items.loadDataTypes(items, ["primaryData", "itemData", "creators", "tags", "childItems"]);
      }
      const records = [];
      for (const { item, memberships } of scope.values()) {
        const extra = field(item, "extra");
        const catalog = field(item, "libraryCatalog");
        const tags = item.getTags().map((t) => t.tag);
        const abstract = field(item, "abstractNote");
        const doi = Core.normDOI(field(item, "DOI")) || Core.extractDOIFromExtra(extra);
        const pmid = Core.extractPMID(extra);
        const venue = field(item, "publicationTitle") || field(item, "proceedingsTitle")
          || field(item, "bookTitle") || field(item, "conferenceName") || field(item, "publisher")
          || field(item, "university") || field(item, "repository");
        const creators = formatCreators(item);
        const att = attachmentInfo(item);
        const replaces = [];
        for (const uri of item.getRelationsByPredicate(Zotero.Relations.replacedItemPredicate)) {
          const o = Zotero.URI.getURIItemLibraryKey(uri);
          if (o && o.libraryID === item.libraryID) replaces.push(o.key);
        }
        const sources = config.sourceMode === "subcollection"
          ? [...memberships].sort()
          : config.sourceMode === "single"
            ? [config.singleSource || "Database search"]
            : [catalog.trim() || Core.UNASSIGNED];
        records.push({
          id: item.id,
          key: item.key,
          title: field(item, "title").replace(/<[^>]+>/g, ""),
          creators,
          year: Core.parseYear(field(item, "date")),
          venue,
          doi,
          pmid,
          abstract,
          url: field(item, "url"),
          itemType: Zotero.ItemTypes.getLocalizedString(item.itemTypeID),
          dateAdded: item.dateAdded,
          sources,
          memberships: [...memberships].sort(),
          catalog: catalog.trim(),
          replaces,
          itemTypeID: item.itemTypeID,
          tags,
          decision: Core.parseDecision(tags, config.code),
          pdf: att.pdf,
          files: att.files,
          score: (doi ? 2 : 0) + (abstract ? 2 : 0) + (att.pdf ? 3 : att.files ? 2 : 0) + (pmid ? 1 : 0)
            + (venue ? 1 : 0) + Math.min(item.getCreators().length, 3) / 3,
        });
      }
      return records;
    }

    /**
     * Look up merged-away copies (by key) that are still in the Zotero trash: whether they belonged to the
     * review, under which source subcollections, their Library Catalog and tags. Purged ones are left out.
     */
    async function resolveMerged(config, libraryID, keys) {
      const scope = scopeCollections(config, libraryID);
      const out = {};
      for (const key of keys) {
        const item = await Zotero.Items.getByLibraryAndKeyAsync(libraryID, key);
        if (!item) continue;
        const colls = item.getCollections();
        const inScope = scope ? colls.some((id) => scope.has(id)) : true;
        const names = scope ? [...new Set(colls.map((id) => scope.get(id)).filter(Boolean))].sort() : [];
        out[key] = { inScope, colls: names, catalog: field(item, "libraryCatalog").trim(), tags: item.getTags().map((t) => t.tag) };
      }
      return out;
    }

    /**
     * Duplicate sets among the given items, from Zotero's own detection (the engine behind "Duplicate
     * Items": DOI, ISBN, or normalised title with years within one and a shared author).
     */
    async function zoteroDuplicateSets(libraryID, ids) {
      const dups = new Zotero.Duplicates(libraryID);
      const search = await dups.getSearchObject();
      // getSearchObject() leaves a temporary table for the items view; drop it
      try {
        const cond = Object.values(search.getConditions()).find((c) => c.condition === "tempTable");
        if (cond && /^tmpDuplicates_\w+$/.test(cond.value)) await Zotero.DB.queryAsync(`DROP TABLE IF EXISTS ${cond.value}`);
      } catch (e) {
        Zotero.debug(`PRISMA: could not drop duplicates temp table: ${e}`);
      }
      const want = new Set(ids);
      const seen = new Set();
      const sets = [];
      for (const id of ids) {
        if (seen.has(id)) continue;
        const set = dups.getSetItemsByItemID(id).filter((x) => want.has(x));
        for (const x of set) seen.add(x);
        if (set.length > 1) sets.push(set);
      }
      return sets;
    }

    /**
     * Merge items with Zotero's own merge (as in Duplicate Items -> Merge): notes, attachments, tags,
     * collections and relations move to the kept item, the others go to the trash (undoable). The review's
     * own "dup" tag is removed first, so the kept item cannot inherit it.
     */
    async function mergeRecords(code, keepId, otherIds) {
      const keep = await Zotero.Items.getAsync(keepId);
      const others = (await Zotero.Items.getAsync(otherIds)).filter(Boolean);
      if (!keep || !others.length) throw new Error("Nothing to merge.");
      if (!getLibrary(keep.libraryID).editable) throw new Error("This library is read-only.");
      if (others.some((o) => o.itemTypeID !== keep.itemTypeID)) {
        throw new Error("Zotero merges only items of the same type. Change the item type in Zotero first, or tag the copy as a duplicate.");
      }
      await applyFields([keepId, ...others.map((o) => o.id)], code, { dup: false });
      await Zotero.Items.merge(keep, others);
    }

    /** Show and select the library's "Duplicate Items" view in the main window. */
    function openZoteroDuplicates(win, libraryID) {
      const zp = win && win.ZoteroPane;
      if (!zp) return false;
      zp.setVirtual(libraryID, "duplicates", true, true);
      return true;
    }

    function refreshRecord(rec, config) {
      const item = Zotero.Items.get(rec.id);
      if (!item) return rec;
      rec.tags = item.getTags().map((t) => t.tag);
      rec.decision = Core.parseDecision(rec.tags, config.code);
      const att = attachmentInfo(item);
      rec.pdf = att.pdf;
      rec.files = att.files;
      return rec;
    }

    // ------------------------------------------------------------ decisions (tags)

    /**
     * Set several PRISMA fields on several items in one transaction.
     * fields: { ta: 'include', 'ta-reason': null, ... } (see Core.tagEdits)
     */
    async function applyFields(itemIDs, code, fields) {
      const lib = new Set();
      const items = (await Zotero.Items.getAsync(itemIDs)).filter(Boolean);
      for (const it of items) lib.add(it.libraryID);
      for (const id of lib) {
        if (!getLibrary(id).editable) throw new Error("This library is read-only.");
      }
      let changed = 0;
      await Zotero.DB.executeTransaction(async () => {
        for (const item of items) {
          let names = item.getTags().map((t) => t.tag);
          let dirty = false;
          for (const [f, v] of Object.entries(fields)) {
            const { remove, add } = Core.tagEdits(names, code, f, v);
            for (const t of remove) { item.removeTag(t); dirty = true; }
            for (const t of add) { item.addTag(t, 0); dirty = true; }
            names = names.filter((n) => !remove.includes(n)).concat(add);
          }
          if (dirty) {
            await item.save();
            changed++;
          }
        }
      });
      return changed;
    }

    /** Remove every prisma:<code>: tag from the given items. */
    async function clearAll(itemIDs, code) {
      const p = Core.tagPrefix(code);
      const items = (await Zotero.Items.getAsync(itemIDs)).filter(Boolean);
      await Zotero.DB.executeTransaction(async () => {
        for (const item of items) {
          const doomed = item.getTags().map((t) => t.tag).filter((t) => t.startsWith(p));
          if (!doomed.length) continue;
          for (const t of doomed) item.removeTag(t);
          await item.save();
        }
      });
    }

    // ------------------------------------------------------------ review config note

    async function findReviews(libraryID) {
      const ids = await Zotero.DB.columnQueryAsync(
        "SELECT itemID FROM itemNotes JOIN items USING (itemID) WHERE libraryID=? AND note LIKE ?",
        [libraryID, `%${Core.NOTE_MARKER}%`]
      );
      const notes = ids && ids.length ? await Zotero.Items.getAsync(ids) : [];
      const out = [];
      for (const note of notes) {
        if (!note || note.deleted || !note.isNote()) continue;
        const config = Core.parseReviewNote(note.getNote());
        if (config) out.push({ note, config, libraryID });
      }
      out.sort((a, b) => String(b.note.dateModified).localeCompare(String(a.note.dateModified)));
      return out;
    }

    async function findReview(libraryID, collectionKey) {
      const all = await findReviews(libraryID);
      const hits = all.filter((r) => (r.config.collectionKey || null) === (collectionKey || null));
      return { review: hits[0] || null, duplicates: hits.length - 1, all };
    }

    async function saveReview(libraryID, config, flow, note) {
      if (!getLibrary(libraryID).editable) throw new Error("This library is read-only.");
      config.modified = new Date().toISOString();
      const html = Core.renderReviewNote(config, flow);
      if (!note) {
        note = new Zotero.Item("note");
        note.libraryID = libraryID;
        if (config.collectionKey) note.setCollections([getCollection(libraryID, config.collectionKey).id]);
      }
      if (note.getNote() === html) return note;
      note.setNote(html);
      await note.saveTx();
      return note;
    }

    /** Collection keys from the given collection up to the root, then null (library). */
    function ancestry(libraryID, collectionKey) {
      const keys = [];
      let c = collectionKey ? Zotero.Collections.getByLibraryAndKey(libraryID, collectionKey) : null;
      while (c) {
        keys.push(c.key);
        c = c.parentKey ? Zotero.Collections.getByLibraryAndKey(libraryID, c.parentKey) : null;
      }
      keys.push(null);
      return keys;
    }

    // ------------------------------------------------------------ files / UI helpers

    async function bestAttachment(itemID) {
      const item = Zotero.Items.get(itemID);
      return item ? item.getBestAttachment() : null;
    }

    return {
      getLibrary, getCollection, scopeLabel, collectScope, loadRecords, refreshRecord,
      applyFields, clearAll, findReviews, findReview, saveReview, ancestry, bestAttachment,
      resolveMerged, zoteroDuplicateSets, mergeRecords, openZoteroDuplicates,
    };
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
