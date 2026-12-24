#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Never include the connected viewer, demo or collector in this public directory.
npm run build:sdk
node_modules/.bin/vite build --mode archive
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
node examples/source-maps/build-fixture.mjs --output-dir "$fixture/example" >/dev/null
python3 - "$fixture/example" <<'PY'
from pathlib import Path
from sys import argv
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(argv[1])
with ZipFile("dist/viewer-static/source-map-example.zip", "w", ZIP_DEFLATED) as archive:
    for path in ("events.json", "A/manifest.json", "A/assets/app.js.map", "B/manifest.json", "B/assets/app.js.map"):
        archive.write(root / path, path)
PY
