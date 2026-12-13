#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
cd "$ROOT_DIR"

if [ ! -f "$ROOT_DIR/apps/web/dist/index.html" ]; then
  npm --prefix "$ROOT_DIR/apps/web" run build
fi

BAAK_BIN="${BAAK_BIN:-$ROOT_DIR/target/debug/baak}"
if [ -x "$BAAK_BIN" ]; then
  "$BAAK_BIN" serve --addr 127.0.0.1:7420 &
elif command -v cargo >/dev/null 2>&1; then
  cargo run --locked -p baak-cli -- serve --addr 127.0.0.1:7420 &
else
  printf 'baak backend not found: build target/debug/baak or install Rust/Cargo\n' >&2
  exit 1
fi
BACKEND_PID=$!
trap 'kill "$BACKEND_PID" 2>/dev/null || true' EXIT INT TERM

npm --prefix "$ROOT_DIR/apps/web" run dev:lan -- "$@"
