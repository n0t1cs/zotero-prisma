# Changelog

All notable changes are listed here. Versions follow [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-17

First stable release: the full PRISMA 2020 pipeline from protocol to data extraction and report.

### Added
- **Data extraction step** (between full text and the report). Define a form of typed fields (text, number, date, yes/no, pick one, pick several) with stable IDs D1, D2…, then fill it in for every report included at full text: list, filters (not done, done, all), the form beside the abstract and PDF, **Mark as done** (`D`), `J`/`K` to move. Numbers accept a decimal comma; dates take 2024, 2024-05 or 2024-05-17. Answers that are no longer among a field's options are kept and flagged. Values live in the review note and export as **Data extraction (CSV)**, one column per field (PRISMA 2020 items 9–10).
- **Analysis charts on the report**: included reports per year, included of identified per source, and one chart per yes/no or pick field of the extraction form. Each chart has a hover tooltip, a table view and an SVG export.

### Fixed
- `CITATION.cff` still reported version 0.2.0.
- The release checklist in CONTRIBUTING.md pushed `main` before the tag, which could announce an update before its download existed.

## [0.3.1] - 2026-12-17

### Changed
- The review window opens maximized and uses the full width. Protocol, Sources and Deduplication get a side panel: a registration checklist that jumps to the missing section, per-source search documentation (date, search string, hit count; PRISMA 2020 items 6–7), the duplicate-matching rules, and the PRISMA guidance links. While screening on a wide window, the abstract sits beside the decision, full-text and research-question/label panel. The report shows diagram, counts and exports in three columns.

## [0.3.0] - 2026-12-17

### Added
- **Default eligibility criteria** for new reviews (four inclusion, four exclusion, from PRISMA-P item 8), marked until reworded; **Add default criteria** for older reviews with empty lists. Research questions stay mandatory, with no default.
- **PRISMA guidance**: a top-bar menu with the official PRISMA 2020, PRISMA-P, PRISMA-S, extension, translation and registration pages, and a strip on every step naming the PRISMA 2020 items it relates to.
- **Labels and research questions per paper**: tick the research questions a record answers and topic labels (defined in the protocol or typed while screening, `L`). Sidebar filters, chips in the list, a report table of included reports per research question and label, CSV columns, counts JSON and review note. Labels sit outside the registration lock.
- **Deduplication on Zotero's own duplicate detection and merge.** *Find duplicates* runs Zotero's engine (as in *Duplicate Items*) plus DOI/PMID matching; *Merge* uses Zotero's own merge (undoable with Edit → Undo). Merges done in Zotero's *Duplicate Items* are counted too: the plugin reads the merge link, checks the merged-away copy in the trash, and saves it in the review note so it stays counted after the trash is emptied. Works in every source mode, including "the whole collection is one search", where merged copies used to drop out of the counts. *Not duplicates* hides a false match for good. A merged record that inherited a duplicate tag is flagged, with a fix.

### Changed
- *Find duplicates* now merges copies with Zotero's own merge instead of tagging them. Duplicate tags written by 0.2 are still read and counted; the Deduplication step lists them with **Un-tag**.

### Fixed
- The update address, release download link and CI badge pointed at a repository that did not exist. The repository is now `n0t1cs/zotero-prisma`, so installed 0.2.0 copies receive this update automatically.
- After an update without a Zotero restart, the review window could render with the previous version's stylesheet (unstyled page, oversized icons). Each version now has its own chrome address; `test/integration/update.sh` covers it.
- After "Treat collection as one search", the Sources table kept a stale "(unassigned)" row with 0 records. The placeholder is now dropped once no record falls under it; a count, date or search string typed on it moves to the new source.

## [0.2.0] - 2026-12-17

### Added
- **Protocol step.** Objective, research questions (RQ1…), inclusion criteria (IC1…), exclusion criteria (EC1…) and an optional external registry ID (PROSPERO, OSF). Title/abstract and full-text screening stay locked until the protocol is registered. Later changes are dated amendments with a required reason.
- **Reasons on every decision.** Include cites inclusion criteria, exclude cites exclusion criteria, at both screening stages. Several criteria can be ticked; the first is the primary reason counted in the PRISMA diagram.
- Three-pane screening layout: filters (decision, criterion, source, keyword), record list with decision labels and cited criteria, record pane with highlighted keywords.
- Undo (`Ctrl+Z`), keyboard shortcut overview (`?`), "next record after a decision" switch.
- "The whole collection is one search" source mode for collections without subcollections.
- Search date and search string per source; protocol export as Markdown; PNG export.

### Changed
- The review window is now a six-step stepper (Protocol, Sources, Deduplication, Title/abstract, Full text, PRISMA report) instead of tabs.
- All dropdowns, menus, switches and dialogs are drawn by the plugin. Native popups opened without a themed background in Zotero windows.
- Reason tags hold criterion IDs (`prisma:<code>:ft-reason=EC2,EC1`) instead of free text. Free-text reasons from 0.1 are still read and flagged as "not in the protocol".
- Item context menu: include/exclude asks for a criterion; full-text entries no longer set the title/abstract decision.
- Plugin ID is now `zotero-prisma@n0t1cs.github.io`. Uninstall a 0.1 build before installing.

## [0.1.0] - 2026-12-17

### Added
- First version: sources from subcollections or the Library Catalog field, deduplication (DOI, PMID, title + year), title/abstract and full-text screening, PRISMA 2020 flow diagram (SVG), decision log CSV, counts JSON, review note.

[1.0.0]: https://github.com/n0t1cs/zotero-prisma/releases/tag/v1.0.0
[0.3.1]: https://github.com/n0t1cs/zotero-prisma/releases/tag/v0.3.1
[0.3.0]: https://github.com/n0t1cs/zotero-prisma/releases/tag/v0.3.0
[0.2.0]: https://github.com/n0t1cs/zotero-prisma/releases/tag/v0.2.0
[0.1.0]: https://github.com/n0t1cs/zotero-prisma/commits/main
