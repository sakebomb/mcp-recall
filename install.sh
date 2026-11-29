#!/bin/sh
# Installs the mcp-recall standalone binary (#497). Read it before you run it:
#
#   curl -fsSL https://github.com/sakebomb/mcp-recall/releases/latest/download/install.sh | sh
#
#   1. picks the release binary for this OS and CPU (Linux or macOS; x64 or arm64)
#   2. downloads it and SHA256SUMS from the latest release; refuses on a mismatch,
#      which catches a corrupt or partial download
#   3. when gh is installed and logged in, checks the binary's build-provenance
#      attestation: built by this repo's publish.yml from a release tag. This
#      is the tamper check, since the binary and SHA256SUMS come from one place
#   4. checks that the binary runs, then installs it as ~/.local/bin/mcp-recall
#   5. runs `mcp-recall install`, which registers it with Claude Code
#
# RECALL_INSTALL_DIR   install somewhere other than ~/.local/bin
# RECALL_RELEASES_URL  another copy of the releases, https:// or file://, for
#                      testing; the attestation is not checked then
#
# Everything runs from main, called on the last line, so a download cut short
# runs nothing. Windows: see docs/install.md, Option D.
set -eu

REPO=sakebomb/mcp-recall
DOCS="https://github.com/$REPO/blob/main/docs/install.md#option-d--standalone-binary-no-bun"
SIGNER_RE='^https://github\.com/sakebomb/mcp-recall/\.github/workflows/publish\.yml@refs/tags/v'

say() { printf 'mcp-recall: %s\n' "$*"; }
die() { printf 'mcp-recall: error: %s\n' "$*" >&2; exit 1; }

asset_name() {
  os=$(uname -s)
  arch=$(uname -m)
  case "$os" in
    Linux) os=linux ;;
    Darwin)
      os=darwin
      # A shell under Rosetta reports x86_64 on Apple silicon; take the native build.
      if [ "$arch" = x86_64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
        arch=arm64
      fi
      ;;
    MINGW* | MSYS* | CYGWIN*) die "on Windows, download mcp-recall-windows-x64.exe as Option D shows: $DOCS" ;;
    *) die "no release binary for $os; see $DOCS" ;;
  esac
  case "$arch" in
    x86_64 | amd64) arch=x64 ;;
    aarch64 | arm64) arch=arm64 ;;
    *) die "no release binary for $os on $arch; see $DOCS" ;;
  esac
  echo "mcp-recall-$os-$arch"
}

release_base() {
  base=${RECALL_RELEASES_URL:-https://github.com/$REPO/releases}
  case "$base" in
    https://* | file://*) ;;
    *) die "RECALL_RELEASES_URL must start with https:// or file://: $base" ;;
  esac
  echo "${base%/}"
}

# --proto keeps every hop, redirects included, on https (or file:// for tests).
fetch() {
  curl -fsSL --proto '=https,file' -o "$2" "$1" ||
    die "could not download $1. A release that was just published may still be uploading its files: retry in a few minutes."
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    die "need sha256sum or shasum to check the download"
  fi
}

check_attestation() {
  if [ -n "${RECALL_RELEASES_URL:-}" ]; then
    say "attestation not checked: RECALL_RELEASES_URL is set"
  elif ! command -v gh >/dev/null 2>&1; then
    say "attestation not checked: gh is not installed (https://cli.github.com). The checksum was."
  elif ! gh auth status >/dev/null 2>&1; then
    say "attestation not checked: gh is not logged in. The checksum was."
  else
    gh attestation verify "$1" --repo "$REPO" --cert-identity-regex "$SIGNER_RE" \
      --deny-self-hosted-runners >/dev/null ||
      die "the attestation check failed for $2; nothing was installed"
    say "attestation verified: built by $REPO's publish.yml from a release tag"
  fi
}

# Staged beside the target, then renamed, so a copy in use is never half-written.
place() {
  mkdir -p "$2" &&
    cp "$1" "$2/.mcp-recall.new" &&
    chmod 755 "$2/.mcp-recall.new" &&
    mv -f "$2/.mcp-recall.new" "$2/mcp-recall"
}

warn_if_shadowed() {
  found=$(command -v mcp-recall 2>/dev/null || true)
  if [ -n "$found" ] && [ "$found" != "$1/mcp-recall" ]; then
    say "note: typing mcp-recall runs $found, not this binary."
    say "  Remove that copy (an npm install: bun remove -g mcp-recall), or put $1 first on your PATH."
  fi
}

main() {
  asset=$(asset_name)
  base=$(release_base)
  dir=${RECALL_INSTALL_DIR:-$HOME/.local/bin}
  if [ -n "${RECALL_RELEASES_URL:-}" ]; then say "using release base $base"; fi

  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT TERM

  say "downloading $asset"
  fetch "$base/latest/download/SHA256SUMS" "$tmp/SHA256SUMS"
  fetch "$base/latest/download/$asset" "$tmp/$asset"
  want=$(awk -v f="$asset" '$2 == f || $2 == "*" f { print $1; exit }' "$tmp/SHA256SUMS")
  [ -n "$want" ] || die "SHA256SUMS lists no $asset; nothing was installed"
  got=$(sha256_of "$tmp/$asset")
  [ "$got" = "$want" ] ||
    die "checksum mismatch for $asset: SHA256SUMS says $want, the download is $got. Nothing was installed."
  say "checksum matches SHA256SUMS"
  check_attestation "$tmp/$asset" "$asset"

  chmod 755 "$tmp/$asset"
  version=$("$tmp/$asset" --version 2>/dev/null) ||
    die "the downloaded binary does not run on this machine; nothing was installed. See $DOCS"

  if ! place "$tmp/$asset" "$dir"; then
    rm -f "$dir/.mcp-recall.new" 2>/dev/null || true
    die "cannot write to $dir; set RECALL_INSTALL_DIR to a directory you own"
  fi
  say "installed mcp-recall $version as $dir/mcp-recall"
  warn_if_shadowed "$dir"

  # By absolute path: it registers the path it runs from, which must be this one.
  "$dir/mcp-recall" install

  case ":$PATH:" in
    *":$dir:"*) ;;
    *) say "$dir is not on your PATH. The hooks use the full path, so recall works; add it to PATH to type mcp-recall yourself." ;;
  esac
}

main "$@"
