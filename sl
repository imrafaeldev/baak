#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"
unset BAAK_PROJETO

ADDR="${BAAK_ADDR:-${BAAK_HOST:-0.0.0.0}:${BAAK_PORTA:-8765}}"

if command -v baak >/dev/null 2>&1; then
  exec baak serve --addr "$ADDR"
elif [ -x "$ROOT/target/release/baak" ]; then
  exec "$ROOT/target/release/baak" serve --addr "$ADDR"
else
  exec cargo run --release -q -p baak-cli -- serve --addr "$ADDR"
fi
