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

Two rules for UI changes:
- No native `<select>`, date input or other native popup: in Zotero windows they open without a themed background. Use `dropdown`, `menuButton` and `modal` from `content/ui.js`. The integration test checks this.
- Check both the dark and the light theme.

## Releases

1. Bump `version` in `manifest.json`, add the version to `update.json` (its `update_link` must point at the new tag) and to `CHANGELOG.md`.
2. Commit and push to `main`.
3. Tag and push: `git tag v0.3.0 && git push origin v0.3.0`.

The release workflow checks that the tag matches `manifest.json`, runs the unit tests, builds the `.xpi` and attaches it to a GitHub release. Installed copies pick it up through `update.json` on `main`.
