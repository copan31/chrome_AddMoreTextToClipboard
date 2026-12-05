#!/bin/sh
# Build a Chrome Web Store zip with manifest.json at the archive root.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

node <<'NODE'
const manifest = require("./manifest.json");
if (manifest.manifest_version !== 3) {
  console.error("manifest_version must be 3");
  process.exit(1);
}
if (!manifest.background || typeof manifest.background.service_worker !== "string") {
  console.error("background.service_worker is missing");
  process.exit(1);
}
if (manifest.content_scripts || manifest.host_permissions) {
  console.error("Refusing to pack content_scripts or host_permissions");
  process.exit(1);
}
NODE

VERSION=$(node -p "require('./manifest.json').version")
OUT=${1:-"$ROOT/dist/append-text-to-clipboard-$VERSION.zip"}
case "$OUT" in
  /*) ;;
  *) OUT="$ROOT/$OUT" ;;
esac

mkdir -p "$(dirname "$OUT")"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

cp manifest.json LICENSE "$STAGE/"
cp -R background-scripts offscreen lib icons "$STAGE/"
rm -f "$OUT"
(
  cd "$STAGE"
  zip -r -X "$OUT" .
)
echo "Created $OUT"
