#!/usr/bin/env bash
# Update test: installs an "old" and then a "new" build of this plugin into one running, headless
# Zotero (no restart in between, as Zotero does for plugin updates) and checks that the second review
# window uses the new build's stylesheet. Throwaway profile and data directory; your library is never touched.
#
# Usage:  ZOTERO=/path/to/Zotero_linux-x86_64/zotero test/integration/update.sh
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
plugin=$(cd "$here/../.." && pwd)
ZOTERO=${ZOTERO:?set ZOTERO to the Zotero launcher inside the Zotero install folder}
if grep -qa -- '-datadir' "$(command -v "$ZOTERO")"; then
  echo "Refusing: $ZOTERO injects -datadir (probably a personal wrapper). Point ZOTERO at the real launcher." >&2
  exit 2
fi
work=$(mktemp -d "${TMPDIR:-/tmp}/zprisma-up.XXXXXX")
mkdir -p "$work/profile/extensions" "$work/data" "$work/selftest"

# build <name> <version>: a copy of the plugin whose stylesheet identifies the build
build() {
  local dir="$work/src-$1"
  mkdir -p "$dir"
  cp -R "$plugin/manifest.json" "$plugin/bootstrap.js" "$plugin/content" "$plugin/locale" "$dir/"
  node -e '
    const fs = require("fs"), [file, version] = process.argv.slice(1);
    const m = JSON.parse(fs.readFileSync(file, "utf8"));
    m.version = version;
    fs.writeFileSync(file, JSON.stringify(m, null, 2));
  ' "$dir/manifest.json" "$2"
  printf '\n:root { --zp-build: "%s"; }\n' "$1" >> "$dir/content/review.css"
  (cd "$dir" && zip -qr -X "$work/$1.xpi" manifest.json bootstrap.js content locale)
}
version=$(node -p "require('$plugin/manifest.json').version")
build old "0.0.1"
build new "$version"

printf %s "$work/selftest" > "$work/profile/extensions/zprisma-update-test@plugin.local"
cat > "$work/profile/user.js" <<PREFS
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.enabledScopes", 15);
user_pref("xpinstall.signatures.required", false);
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.dataDir", "$work/data");
user_pref("extensions.zotero.httpServer.enabled", false);
user_pref("extensions.zotero.sync.autoSync", false);
user_pref("extensions.zotero.firstRun2", false);
user_pref("app.update.enabled", false);
user_pref("extensions.update.enabled", false);
PREFS
cat > "$work/selftest/manifest.json" <<'JSON'
{"manifest_version":2,"name":"PRISMA update test","version":"1.0","applications":{"zotero":{"id":"zprisma-update-test@plugin.local","update_url":"https://example.invalid/u.json","strict_min_version":"9.999","strict_max_version":"10.0.*"}}}
JSON
sed -e "s#@OUT@#$work/result.json#" -e "s#@OLD@#$work/old.xpi#" -e "s#@NEW@#$work/new.xpi#" \
  "$here/update-selftest.js" > "$work/selftest/bootstrap.js"

MOZ_HEADLESS=1 MOZ_NO_REMOTE=1 timeout 150 "$ZOTERO" -profile "$work/profile" -no-remote > "$work/zotero.log" 2>&1 || true
if [ ! -f "$work/result.json" ]; then
  echo "No result written. Log: $work/zotero.log" >&2
  exit 1
fi
node -e '
const r = require(process.argv[1]);
if (r.fatal) { console.log("FATAL", r.fatal); process.exit(1); }
const [a, b] = r.windows;
const checks = [
  ["old build window uses the old stylesheet", a && a.build === "old"],
  ["updated window uses the new stylesheet (no restart)", b && b.build === "new"],
  ["the chrome address changes with the version", a && b && a.url !== b.url],
  ["icons are sized by the stylesheet", b && b.iconWidth > 0 && b.iconWidth <= 24],
];
for (const [name, pass] of checks) console.log(pass ? "  ok  " : "  FAIL", name);
for (const w of r.windows) console.log(`        ${w.plugin}: ${w.url} -> build "${w.build}", icon ${w.iconWidth}px`);
const failed = checks.filter((c) => !c[1]).length;
console.log(`Zotero ${r.zoteroVersion}: ${checks.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
' "$work/result.json"
echo "Work dir: $work"
