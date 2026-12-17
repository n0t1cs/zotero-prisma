#!/usr/bin/env bash
# Build the installable .xpi (a zip with manifest.json at its root).
set -euo pipefail
cd "$(dirname "$0")"
version=$(node -p 'require("./manifest.json").version')
node --test test/core.test.js >/dev/null
mkdir -p build
out="build/zotero-prisma-${version}.xpi"
rm -f "$out"
zip -qr -X "$out" manifest.json bootstrap.js content locale
echo "$out"
