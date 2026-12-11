#!/bin/bash
# Snapshot estático do viewer: um subdir por projeto em data/.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf viewer/dist
mkdir -p viewer/dist
cp viewer/root-index.html viewer/dist/index.html
for d in data/*/; do
  p=$(basename "$d")
  mkdir -p "viewer/dist/$p/canvas"
  cp -r knowledge/viewer/. "viewer/dist/$p/"
  cp "$d/graph.json" "$d/schema.json" "viewer/dist/$p/"
  cp "$d/canvas/"*.json "viewer/dist/$p/canvas/" 2>/dev/null || true
  BAAK_PROJETO="$p" baak canvas listar --json > "viewer/dist/$p/canvas/indice.json"
  BAAK_PROJETO="$p" baak canvas textos --json > "viewer/dist/$p/canvas/textos.json"
  echo "projeto $p: $(ls "viewer/dist/$p/canvas" | wc -l) canvases"
done
