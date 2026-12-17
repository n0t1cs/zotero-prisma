#!/usr/bin/env bash
# Integration test: runs the plugin inside a real Zotero, headless, with a throwaway profile and data
# directory, and executes test/integration/selftest.js (creates a demo review, screens it, opens the window).
# Your own Zotero profile and library are never touched.
#
# Usage:  ZOTERO=/path/to/Zotero_linux-x86_64/zotero test/integration/run.sh [--xpi]
#   --xpi   install the built .xpi instead of the source folder
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
plugin=$(cd "$here/../.." && pwd)
ZOTERO=${ZOTERO:?set ZOTERO to the Zotero launcher inside the Zotero install folder}
if grep -qa -- '-datadir' "$(command -v "$ZOTERO")"; then
  echo "Refusing: $ZOTERO injects -datadir (probably a personal wrapper). Point ZOTERO at the real launcher." >&2
  exit 2
fi
addon_id=$(node -p "require('$plugin/manifest.json').applications.zotero.id")
work=$(mktemp -d "${TMPDIR:-/tmp}/zprisma-it.XXXXXX")
mkdir -p "$work/profile/extensions" "$work/data" "$work/selftest"
if [ "${1:-}" = "--xpi" ]; then
  xpi=$("$plugin/build.sh")
  cp "$plugin/$xpi" "$work/profile/extensions/$addon_id.xpi"
else
  printf %s "$plugin" > "$work/profile/extensions/$addon_id"
fi
printf %s "$work/selftest" > "$work/profile/extensions/zprisma-selftest@plugin.local"
cat > "$work/profile/user.js" <<PREFS
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.dataDir", "$work/data");
user_pref("extensions.zotero.httpServer.enabled", false);
user_pref("extensions.zotero.sync.autoSync", false);
user_pref("extensions.zotero.firstRun2", false);
user_pref("app.update.enabled", false);
user_pref("extensions.update.enabled", false);
PREFS
cat > "$work/selftest/manifest.json" <<'JSON'
{"manifest_version":2,"name":"PRISMA selftest","version":"1.0","applications":{"zotero":{"id":"zprisma-selftest@plugin.local","update_url":"https://example.invalid/u.json","strict_min_version":"9.999","strict_max_version":"10.0.*"}}}
JSON
plugin_uri="file://$plugin/"
[ "${1:-}" = "--xpi" ] && plugin_uri="jar:file://$work/profile/extensions/$addon_id.xpi!/"
sed -e "s#@OUT@#$work/result.json#" -e "s#@PLUGIN@#$plugin_uri#" "$here/selftest.js" > "$work/selftest/bootstrap.js"

MOZ_HEADLESS=1 MOZ_NO_REMOTE=1 timeout 180 "$ZOTERO" -profile "$work/profile" -no-remote -ZoteroDebugText \
  > "$work/zotero.log" 2>&1 || true
if [ ! -f "$work/result.json" ]; then
  echo "No result written. Log: $work/zotero.log" >&2
  exit 1
fi
node -e '
const r = require(process.argv[1]);
if (r.fatal) { console.log("FATAL", r.fatal); process.exit(1); }
for (const c of r.checks) console.log(c.pass ? "  ok  " : "  FAIL", c.name, c.pass ? "" : JSON.stringify(c.extra).slice(0, 400));
console.log(`Zotero ${r.zoteroVersion}: ${r.passed} passed, ${r.failed} failed; console errors: ${r.consoleErrors.length}`);
for (const e of r.consoleErrors) console.log("  console:", e);
process.exit(r.failed || r.consoleErrors.length ? 1 : 0);
' "$work/result.json"
echo "Work dir: $work"
