#!/usr/bin/env bash
# install.sh and `mcp-recall update` with a real release binary (#497), against
# a local copy of a release, in throwaway HOMEs. Linux and macOS.
#
# Usage: scripts/install-sh-smoke.sh <path to mcp-recall-<os>-<arch>>
#
# The binary cannot update to a newer version of itself here, so `update` is
# driven up to the swap: already current, checksum mismatch, and a download
# that reports the wrong version. Each must leave the binary untouched. The
# swap itself is covered by tests/update.test.ts.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
ASSET="$(basename "$BIN")"
# Physical path: a binary registers its resolved location, and macOS's temp dir
# sits under a symlink (/var -> /private/var).
WORK="$(cd "$(mktemp -d)" && pwd -P)"
SERVER_PID=""
trap '[ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null; rm -rf "$WORK"' EXIT

# Isolate from any real config, store or agent on this machine: each check sets
# its own HOME, and these would otherwise point install somewhere real.
unset CLAUDE_CONFIG_DIR XDG_CONFIG_HOME PI_CODING_AGENT_DIR RECALL_DB_PATH RECALL_DEBUG
export RECALL_CONFIG_PATH="$WORK/no-such-config.toml"

fail() { echo "FAIL: $*" >&2; exit 1; }
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
strip() { perl -pe 's/\e\[[0-9;]*m//g'; }

VERSION="$("$BIN" --version)"
DL="$WORK/releases/latest/download"
mkdir -p "$DL"
cp "$BIN" "$DL/$ASSET"
echo "$(sum "$BIN")  $ASSET" > "$DL/SHA256SUMS"

# ── install.sh ────────────────────────────────────────────────────────────────
echo "== install.sh installs and registers $ASSET $VERSION"
export HOME="$WORK/home-good" && mkdir -p "$HOME"
RECALL_RELEASES_URL="file://$WORK/releases" sh "$ROOT/install.sh"
[ "$("$HOME/.local/bin/mcp-recall" --version)" = "$VERSION" ] || fail "installed binary does not report $VERSION"
"$HOME/.local/bin/mcp-recall" status | strip | grep -A1 'Registered launch' | grep -q "binary .*✓ .*$HOME/.local/bin/mcp-recall" \
  || fail "status does not name the installed binary as the registered launch"

echo "== install.sh refuses a checksum mismatch"
export HOME="$WORK/home-bad" && mkdir -p "$HOME"
cp "$DL/SHA256SUMS" "$WORK/SHA256SUMS.good"
echo "$(printf '0%.0s' $(seq 64))  $ASSET" > "$DL/SHA256SUMS"
if RECALL_RELEASES_URL="file://$WORK/releases" sh "$ROOT/install.sh" 2> "$WORK/err"; then fail "install.sh accepted a bad checksum"; fi
grep -q "checksum mismatch" "$WORK/err" || fail "no checksum-mismatch message: $(cat "$WORK/err")"
[ ! -e "$HOME/.local/bin/mcp-recall" ] || fail "a binary was installed despite the mismatch"
cp "$WORK/SHA256SUMS.good" "$DL/SHA256SUMS"

# ── mcp-recall update ─────────────────────────────────────────────────────────
# A fresh copy to update, so the install above is not what is changed.
UP="$WORK/up/mcp-recall"
mkdir -p "$(dirname "$UP")" && cp "$BIN" "$UP" && chmod 755 "$UP"
export HOME="$WORK/home-update" && mkdir -p "$HOME"

serve() { # tag → sets BASE
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  bun "$ROOT/scripts/release-fixture-server.ts" "$DL" "$1" > "$WORK/base" &
  SERVER_PID=$!
  for _ in $(seq 50); do [ -s "$WORK/base" ] && break; perl -e 'select(undef,undef,undef,0.1)'; done
  BASE="$(cat "$WORK/base")"
  [ -n "$BASE" ] || fail "fixture server did not start"
}
unchanged() { cmp -s "$BIN" "$UP" || fail "update changed the binary: $1"; [ ! -e "$UP.new" ] || fail "update left $UP.new"; }

echo "== update: already the latest"
serve "v$VERSION"
RECALL_RELEASES_URL="$BASE" "$UP" update | tee "$WORK/out"
grep -q "is the latest release" "$WORK/out" || fail "update did not say it is current"
unchanged "already current"

echo "== update: refuses a checksum mismatch"
serve "v99.0.0"
echo "$(printf '0%.0s' $(seq 64))  $ASSET" > "$DL/SHA256SUMS"
if RECALL_RELEASES_URL="$BASE" "$UP" update 2> "$WORK/err"; then fail "update accepted a bad checksum"; fi
grep -q "checksum mismatch" "$WORK/err" || fail "no checksum-mismatch message: $(cat "$WORK/err")"
unchanged "checksum mismatch"
cp "$WORK/SHA256SUMS.good" "$DL/SHA256SUMS"

echo "== update: refuses a download that reports another version"
if RECALL_RELEASES_URL="$BASE" "$UP" update 2> "$WORK/err"; then fail "update installed a binary reporting $VERSION as 99.0.0"; fi
grep -q "expected 99.0.0" "$WORK/err" || fail "no version-mismatch message: $(cat "$WORK/err")"
unchanged "version mismatch"

echo "install-sh-smoke: all checks passed for $ASSET"
