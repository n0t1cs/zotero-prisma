# PRISMA Review Pipeline for Zotero 10

[![CI](https://github.com/n0t1cs/zotero-prisma/actions/workflows/ci.yml/badge.svg)](https://github.com/n0t1cs/zotero-prisma/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

Runs a PRISMA 2020 systematic-review pipeline on a Zotero **collection** or a whole **library**:

registered protocol (research questions, inclusion/exclusion criteria) → identification (counts per source) → deduplication → title/abstract screening → full-text retrieval and eligibility → data extraction → PRISMA 2020 flow diagram (SVG/PNG), analysis charts and exports. Every include and exclude cites the protocol criteria.

Tested against Zotero 10.0.11: 25 unit tests, an 86-check integration test that runs inside a real, headless Zotero, and an update-without-restart test.

![Title/abstract screening: filters, record list, and the record with the criteria it cites](docs/screenshots/3-ta-screening.png)

The review window opens maximized. Every step uses the full width: the main column plus a side panel (registration checklist, search documentation, duplicate-matching rules, PRISMA guidance); while screening, the record's abstract sits beside its decision, research questions and labels. On windows narrower than about 1600 px the record pane falls back to one column, and below about 1180 px the side panel moves under the main column.

| | |
|---|---|
| ![Protocol step with research questions and criteria](docs/screenshots/1-protocol.png) | ![Include picker: tick the inclusion criteria the record meets](docs/screenshots/2-ta-include-reasons.png) |
| ![PRISMA 2020 flow diagram and exports](docs/screenshots/5-report.png) | ![Sources step with a dropdown open](docs/screenshots/4-dropdown.png) |
| ![Full text filtered by a label; the record shows which research questions it answers and its labels](docs/screenshots/6-labels.png) | ![Deduplication: groups found by Zotero's duplicate detection, ready to merge](docs/screenshots/7-dedup.png) |
| ![Data extraction: the form for one included report, beside its abstract](docs/screenshots/8-extraction.png) | ![Report analysis: included reports per year, per source and per extraction answer](docs/screenshots/9-analysis.png) |

<sub>Screenshots use fictional demo records.</sub>

## Install

1. Download `zotero-prisma-<version>.xpi` from the [latest release](https://github.com/n0t1cs/zotero-prisma/releases/latest).
2. Zotero → Tools → Plugins → gear icon → *Install Plugin From File…* → pick the `.xpi`.

Zotero then updates the plugin by itself when a new release is published. The plugin is limited to Zotero 10.0.x (`strict_max_version` in `manifest.json`); a new Zotero major version needs a plugin release that raises it.

To build from source instead: `./build.sh` → `build/zotero-prisma-<version>.xpi` (needs Node.js and `zip`).

## Recommended library layout

```
My Review/              ← right-click → "Open PRISMA Review…"
├── PubMed/             ← import the PubMed export here
├── Scopus/             ← import the Scopus export here
├── ClinicalTrials.gov/ ← set type "register" in Sources
└── Citation searching/ ← set type "citation" in Sources
```

Each direct subcollection is one **source**, and its name is the source name. Deeper levels count toward their top-level source. If everything came from one search, keep the records directly in the collection and choose **"The whole collection is one search"** (you name the database once). For a whole library, the source comes from each item's **Library Catalog** field, which import translators fill in.

## Workflow

| Step | What you do |
|---|---|
| 1 · Protocol | Objective, research questions (RQ1…), inclusion criteria (IC1…), exclusion criteria (EC1…), optional external registry ID. **Register protocol** stamps the date and unlocks screening. After that, changes go through **Amend protocol…**: a required reason, a dated entry and a list of changed IDs. Criteria cited by decisions can be reworded but not removed |
| 2 · Sources | How sources are attributed; per source: type (database / register / website / organisation / citation / other), "reported by search" count, search date, search string |
| 3 · Deduplication | *Find duplicates* (Zotero's own detection plus same DOI/PMID) → pick the record to keep → *Merge* (Zotero's own merge). Or merge in Zotero's *Duplicate Items* and reload: merges count either way. *Not duplicates* hides a false match for good |
| 4 · Title/abstract | Locked until the protocol is registered. Three panes: filters (decision, criterion, source, keywords) · list · record. `I` / `E` (or `R`) open the criteria picker; `1–9` tick criteria, `Enter` confirms. `M` maybe, `U` undecided, `J`/`K` next/previous, `Ctrl+Z` undo |
| 5 · Full text | Same, plus not retrieved (`N`), `O` opens the PDF in a separate reader window, *Find available PDFs*, and a *Study ID* that links several reports to one study |
| Both screening steps | **Answers**: tick the research questions a record answers. **Labels**: tick topic labels, or type a new one (`L`, then `Enter`). The sidebar filters by research question, by "none marked yet" and by label |
| 6 · Data extraction | **Edit form**: fields with stable IDs (D1, D2…), each of type text, number, date, yes/no, pick one or pick several, with optional instructions. Then, for every report included at full text: the form beside the abstract and PDF, **Mark as done** (`D`), `J`/`K` next/previous, `O` opens the PDF. Export **Data extraction (CSV)**: one row per included report, one column per field |
| 7 · PRISMA report | Live diagram, open items, included reports per research question and per label, **analysis charts** (included reports per year, included of identified per source, one chart per yes/no or pick field, each with a table view and SVG export), exports: SVG/PNG, decision log CSV (criterion IDs and texts, research questions, labels), data extraction CSV, protocol Markdown, counts JSON, summary in the review note |

Other entry points:

- **Item context menu → PRISMA**: bulk decisions on the selected items, for the review that covers the current collection. It also works from a source subcollection.
- **Tools → PRISMA Review for Selected Collection…**
- **Item tree column "PRISMA"**: right-click the column header to enable it. It shows `TA include`, `FT exclude`, `duplicate`, …

`Ctrl+1…7` switches steps; `?` lists the shortcuts; `F5` reloads from Zotero.

The item context menu asks for the criterion (one, from a list) for include/exclude, and refuses screening decisions while the protocol is unregistered. Its full-text entries set only the full-text decision.

## Data model (no hidden database)

| What | Where | Why |
|---|---|---|
| Per-item decisions | Tags `prisma:<code>:<field>` | They sync, you can filter on them in the tag selector and saved searches, they survive uninstalling the plugin, and one item can sit in several reviews |
| Review config | A standalone note in the review collection (JSON block under `PRISMA-REVIEW-CONFIG v1`) plus a readable summary | It syncs with the library; don't edit the JSON block by hand |
| Data extraction form and values | The same review note: the fields, then the values per item key and a "done" date | Kept with the review. Deleting a field deletes its values (the window asks first); a field's type is fixed once a report has a value |

Tag fields: `dup`, `auto` (removed by automation tools), `removed` (removed for other reasons), `ta=include|exclude|maybe`, `ta-reason=IC1,IC3`, `ft=include|exclude|maybe|not-retrieved`, `ft-reason=EC2`, `study=…`, `src=…` (overrides an item's source), `rq=RQ1` and `label=…` (several per item allowed).

Reasons are protocol criterion IDs, comma-separated, primary first. The ID stays stable when a criterion is reworded, so tags never go stale. An include must cite inclusion criteria and an exclude must cite exclusion criteria. Missing, unknown or wrong-kind reasons are listed as open items, and the pipeline does not count as complete until they are fixed. Free-text reasons written by v0.1 are still read, and flagged as "not in the protocol".

Editing tags by hand is supported, and the open review window picks the change up live. Conflicting values, such as two `ta=` tags, show up as a warning.

## Counting rules (these drive the diagram)

- **Records identified** = every original record: each item, plus each copy merged into it with Zotero's *Merge*. An item in both `PubMed/` and `Scopus/` counts as 2 identified and 1 duplicate removed.
- **Duplicates removed** = merged-away copies (and extra source memberships) plus items tagged `dup`. Precedence for "removed before screening": `dup` > `auto` > `removed`.
- **Merges are counted from Zotero's own record of them.** A merge leaves a `dc:replaces` link on the kept item. The plugin looks up each merged-away copy in the Zotero trash, checks that it belonged to the review, notes its source, and saves that in the review note, so it stays counted after the trash is emptied. A copy merged in from outside the review is ignored. A copy purged before the plugin saw it is listed as "not counted" on the Deduplication step, with a button to count it. After a merge, the kept record's own source can be ambiguous (for example, it sits in `PubMed/` and `Scopus/` and the copies came from both); the total is exact, the split between databases is a best guess.
- **Records screened** = identified − removed before screening.
- **Exclusion reasons in the diagram** = the *primary* (first) criterion of each excluded report, as PRISMA expects one reason per report.
- **Reports sought** = title/abstract `include`. A `maybe` is **not** counted as sought; it is listed as an open item until you resolve it.
- **Studies included** = distinct `study=` IDs + included reports without a study ID.
- **Other-methods sources** (website / organisation / citation / other) skip title/abstract screening and enter at "Reports sought for retrieval", as in the PRISMA 2020 template. If a record also sits in a database source, only the database membership counts.
- A full-text decision on a record without a title/abstract `include` is ignored and flagged.

## Known limitations

- **Single reviewer.** There is no dual independent screening, conflict resolution or Cohen's κ. Two reviewers can share a group library, but they write the same tags.
- **No "previous studies" column**: the template for updated reviews is not supported.
- **Deduplication uses Zotero's own detection** (DOI, ISBN, or a normalised title with years within one and a shared author) plus the same DOI or PMID. A title with a typo in a word is still missed. Records with different DOIs are never grouped on title alone (preprint vs. published version). Zotero cannot merge items of different types (a book and an article); those can only be tagged as duplicates.
- The screening list is not virtualised. It renders 500 rows at a time with "Show more". This was not benchmarked on libraries with more than 10k records.
- English UI only. The Fluent file is used only for menu labels; window strings are hard-coded.
- No native `<select>`/date popups: in Zotero's non-browser windows they open without a themed surface, so every dropdown, menu and dialog in the review window is drawn by `content/ui.js`.
- The PNG is rasterised at 2×. For publication, use the SVG.
- Data extraction is one reviewer's form: no second extractor, no comparison of two extractions, no risk-of-bias tool. Extraction values sit in the review note, so a very large form times many reports makes that note large.

## PRISMA documents

The window links to these from the **PRISMA guidance** menu (top right) and from a guidance strip on every step, which names the PRISMA 2020 items that step relates to. Checked on 2026-12-17: PRISMA 2020 is the current reporting guideline and PRISMA-P 2015 the current protocol guideline (its update is still in development).

| Document | Link |
|---|---|
| PRISMA 2020 statement (Page MJ, et al. *BMJ* 2021;372:n71) | [prisma-statement.org/prisma-2020](https://www.prisma-statement.org/prisma-2020) · [doi:10.1136/bmj.n71](https://doi.org/10.1136/bmj.n71) |
| PRISMA 2020 checklist (27 items) and abstract checklist | [prisma-statement.org/prisma-2020-checklist](https://www.prisma-statement.org/prisma-2020-checklist) |
| PRISMA 2020 explanation and elaboration (*BMJ* 2021;372:n160) | [prisma-statement.org/prisma-2020-explanation-elaboration](https://www.prisma-statement.org/prisma-2020-explanation-elaboration) · [doi:10.1136/bmj.n160](https://doi.org/10.1136/bmj.n160) |
| PRISMA 2020 flow diagram templates | [prisma-statement.org/prisma-2020-flow-diagram](https://www.prisma-statement.org/prisma-2020-flow-diagram) |
| PRISMA-P 2015, protocols (*Syst Rev* 2015;4:1) | [prisma-statement.org/protocols](https://www.prisma-statement.org/protocols) · [doi:10.1186/2046-4053-4-1](https://doi.org/10.1186/2046-4053-4-1) |
| PRISMA-S, literature searches (*Syst Rev* 2021;10:39) | [prisma-statement.org/prisma-search](https://www.prisma-statement.org/prisma-search) · [doi:10.1186/s13643-020-01542-z](https://doi.org/10.1186/s13643-020-01542-z) |
| Extensions and translations | [extensions](https://www.prisma-statement.org/extensions) · [translations](https://www.prisma-statement.org/translations) |
| EQUATOR Network entry | [equator-network.org/reporting-guidelines/prisma](https://www.equator-network.org/reporting-guidelines/prisma/) |
| Protocol registration | [OSF Registries](https://osf.io/registries) (any field) · [PROSPERO](https://www.crd.york.ac.uk/prospero/) (reviews with a health-related outcome) |

## Labels and research questions per paper

Labels organise papers by topic: method, setting, outcome, anything useful for the synthesis. Define them on the Protocol step (**Labels** card) or type one while screening; either way they are not part of the registered protocol, so adding, renaming or removing one needs no amendment. Renaming or removing a label retags the records that carry it. On each record you also tick which research questions (RQ1, RQ2…) it answers.

Neither affects the PRISMA counts. The report shows, per research question and per label, the included reports (full-text includes) and every record marked, plus how many included reports answer no research question. Labels added by hand in Zotero as `prisma:<code>:label=…` tags join the list on the next reload.

## Default eligibility criteria

A new review starts with four inclusion and four exclusion criteria: generic report characteristics from PRISMA-P item 8 (topic, primary study, peer review, language), each exclusion mirroring an inclusion. Edit or remove them before registering; the Protocol step marks the ones still in their default wording. Research questions have no default: the protocol cannot be registered until you write at least one. A review created before 0.2 gets an **Add default criteria** button while its criteria lists are empty.

## Citing

If the plugin helped your review, cite it with the metadata in [CITATION.cff](CITATION.cff) (GitHub's "Cite this repository" button formats it). Cite the PRISMA 2020 statement for the reporting guideline itself: Page MJ, et al. *BMJ* 2021;372:n71.

## Development

```
node --test test/                          # unit tests (core logic, dedup, flow arithmetic, SVG)
ZOTERO=/path/to/Zotero_linux-x86_64/zotero test/integration/run.sh [--xpi]
ZOTERO=/path/to/Zotero_linux-x86_64/zotero test/integration/update.sh   # update without restart
```

The integration runner starts Zotero headless with a throwaway profile and data directory, so your library is never touched. It refuses launchers that inject `-datadir`.

Layout: `bootstrap.js` (lifecycle, menus, column), `content/core.js` (pure logic, shared by Node and Zotero), `content/adapter.js` (Zotero data access), `content/diagram.js` (flow diagram SVG), `content/charts.js` (report charts SVG), `content/ui.js` (dropdowns, menus, dialogs, toasts, icons), `content/review.*` (window).

See [CONTRIBUTING.md](CONTRIBUTING.md) for the test workflow and how releases are made.

## License and affiliation

Copyright © 2026 n0t1cs. Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE).

This is an independent project. It is not affiliated with or endorsed by the PRISMA group or the Corporation for Digital Scholarship (Zotero). The flow diagram follows the PRISMA 2020 template (Page MJ, et al. BMJ 2021;372:n71), which is published under CC BY 4.0.
