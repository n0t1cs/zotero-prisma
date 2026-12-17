# Contributing

Bug reports, feature requests and pull requests are welcome. Use the issue templates; for a bug, the Zotero version and the steps that lead to it matter most.

## Layout

| Path | What it is |
|---|---|
| `bootstrap.js` | Plugin lifecycle, item context menu, item tree column |
| `content/core.js` | Pure logic (tags, protocol, flow arithmetic, CSV, note). Runs in Node and in Zotero |
| `content/adapter.js` | Zotero data access |
| `content/diagram.js` | PRISMA 2020 SVG |
| `content/ui.js` | Dropdowns, menus, dialogs, toasts, icons |
| `content/review.*` | The review window |

Keep logic that can be tested without Zotero in `core.js`, and cover it in `test/core.test.js`.

## Tests

```bash
node --test test/core.test.js
```

The integration test starts a real Zotero 10, headless, with a throwaway profile and data folder, and drives the review window:

```bash
ZOTERO=/path/to/Zotero_linux-x86_64/zotero test/integration/run.sh
```

Add `--xpi` to test the built package instead of the source folder. Point `ZOTERO` at the launcher inside the Zotero install folder, never at a wrapper that passes `-datadir`; the script refuses those so it cannot touch a real library.

The update test installs an old and a new build into one running Zotero, as an automatic update does, and checks that the new window gets the new stylesheet:

```bash
ZOTERO=/path/to/Zotero_linux-x86_64/zotero test/integration/update.sh
```

Rules for UI changes:
- Files in `content/` refer to each other by relative path (`review.css`, `icons/prisma.svg`), never by `chrome://` address. The chrome package name contains the version (`chrome://zotero-prisma-0-2-0/`), because Zotero keeps chrome stylesheets cached until it restarts and applies plugin updates without a restart. CI rejects a fixed `chrome://zotero-prisma/` address.
- When you reinstall a build with the **same** version into a running Zotero, it still shows the cached CSS: restart Zotero, or bump the version.
- No native `<select>`, date input or other native popup: in Zotero windows they open without a themed background. Use `dropdown`, `menuButton` and `modal` from `content/ui.js`. The integration test checks this.
- Check both the dark and the light theme.

## Releases

1. Bump `version` in `manifest.json` and `CITATION.cff`, add the version to `update.json` (its `update_link` must point at the new tag) and to `CHANGELOG.md` (with the release date), then commit.
2. Tag and push the tag **first**: `git tag vX.Y.Z && git push origin vX.Y.Z`. Wait for the release workflow to attach the `.xpi` (`gh run watch`).
3. Only then push `main`.

The release workflow checks that the tag matches `manifest.json`, runs the unit tests, builds the `.xpi` and attaches it to a GitHub release. Installed copies pick it up through `update.json` on `main`, so `main` must not announce a version before its release exists: that is why the tag goes first.
