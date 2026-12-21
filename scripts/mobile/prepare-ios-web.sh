#!/usr/bin/env bash
# Rebuild the mobile data / web bundle before an Xcode or IPA build.
#
# Xcode's "Copy Web Bundle" phase runs this script so a plain Product > Build
# never embeds a stale mobile/dist. It rebuilds the data pack only when the
# source DB is newer than mobile/public/data/core.db (or MOBILE_REBUILD_DATA=1),
# then always runs the Vite mobile build.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

# Xcode's Run Script phase has a minimal PATH; find common Node installs.
if ! command -v npm >/dev/null 2>&1; then
  for candidate in /opt/homebrew/bin /usr/local/bin "$HOME/.volta/bin" "$HOME/.local/bin"; do
    if [ -x "$candidate/npm" ]; then
      PATH="$candidate:$PATH"
      break
    fi
  done
fi
if ! command -v npm >/dev/null 2>&1 && [ -d "$HOME/.nvm/versions/node" ]; then
  NODE_BIN="$(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1 || true)"
  if [ -n "$NODE_BIN" ] && [ -x "$NODE_BIN/npm" ]; then
    PATH="$NODE_BIN:$PATH"
  fi
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "error: npm not found. Install Node.js or run Xcode from a shell with npm on PATH." >&2
  exit 1
fi

DATA_DIR="${SILVERMOON_DATA_DIR:-/Users/stargomia/Files/GenshinWikiData}"
CORE_DB="$ROOT/mobile/public/data/core.db"
NEED_DATA="${MOBILE_REBUILD_DATA:-0}"

if [ "$NEED_DATA" != "1" ]; then
  if [ ! -f "$CORE_DB" ] || [ ! -f "$ROOT/mobile/public/data/images-hd.json" ]; then
    NEED_DATA=1
  elif [ -f "$DATA_DIR/silvermoon_terminal.db" ] && [ "$DATA_DIR/silvermoon_terminal.db" -nt "$CORE_DB" ]; then
    NEED_DATA=1
  elif [ -f "$DATA_DIR/user.db" ] && { [ ! -f "$ROOT/mobile/public/data/gacha.json" ] || [ "$DATA_DIR/user.db" -nt "$ROOT/mobile/public/data/gacha.json" ]; }; then
    NEED_DATA=1
  elif [ -f "$DATA_DIR/quest.db" ] && { [ ! -d "$ROOT/mobile/public/data/quests" ] || [ "$DATA_DIR/quest.db" -nt "$ROOT/mobile/public/data/quests" ]; }; then
    NEED_DATA=1
  fi
fi

if [ "$NEED_DATA" = "1" ]; then
  echo "==> Mobile data is missing or stale; rebuilding DB / images…"
  npm run mobile:data
else
  echo "==> Mobile data is up to date"
fi

echo "==> Building mobile web bundle…"
npm run mobile:build
