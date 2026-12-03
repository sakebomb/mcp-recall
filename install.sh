#!/bin/sh
# Installs the mcp-recall standalone binary (#497). Read it before you run it:
#
#   curl -fsSL https://github.com/sakebomb/mcp-recall/releases/latest/download/install.sh | sh
#
#   1. picks the release binary for this OS and CPU (Linux or macOS; x64 or arm64)
#   2. downloads it and SHA256SUMS from the latest release's tag; refuses on a
#      mismatch, which catches a corrupt or partial download
#   3. when minisign is installed, checks SHA256SUMS's signature with the
#      release key below, for that tag (#513). This script is itself a release
#      file, so the check guards against a swapped binary only when the script
#      came from somewhere else, such as the repository at a tag
#   4. when gh is installed and logged in, checks the binary's build-provenance
#      attestation: built by this repo's publish.yml from that tag
#   5. checks that the binary runs and reports that tag's version, then
#      installs it as ~/.local/bin/mcp-recall
#   6. runs `mcp-recall install`, which registers it with Claude Code
#
# RECALL_INSTALL_DIR   install somewhere other than ~/.local/bin (absolute path)
# RECALL_RELEASES_URL  for testing only: a file:// or http://localhost copy of
#                      the releases. The attestation is not checked then, nor
#                      the signature when the copy has none
#
# Everything runs from main, called on the last line, so a download cut short
# runs nothing. Windows: see docs/install.md, Option D.
set -eu

REPO=sakebomb/mcp-recall
DOCS="https://github.com/$REPO/blob/main/docs/install.md#option-d--standalone-binary-no-bun"
SIGNER="https://github.com/$REPO/.github/workflows/publish.yml"
# minisign public key that signs each release's SHA256SUMS; src/update/index.ts holds the same.
RELEASE_PUBLIC_KEY=RWRQOnOUquwiIjDz8w71UAq9z8GnmxQx8/F0xF4xVn5714znksHwBSR4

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

# The override is for tests: a copy on this machine, never another host, since
# it turns the attestation check off.
release_base() {
  if [ -z "${RECALL_RELEASES_URL:-}" ]; then
    echo "https://github.com/$REPO/releases"
    return
  fi
  case "$RECALL_RELEASES_URL" in
    # http://localhost:x@evil.example/ names evil.example: no userinfo allowed.
    *@*) die "RECALL_RELEASES_URL is for testing: a file:// path or an http://localhost URL, not $RECALL_RELEASES_URL" ;;
    file://* | http://127.0.0.1:* | http://127.0.0.1/* | http://localhost:* | http://localhost/*) ;;
    *) die "RECALL_RELEASES_URL is for testing: a file:// path or an http://localhost URL, not $RECALL_RELEASES_URL" ;;
  esac
  echo "${RECALL_RELEASES_URL%/}"
}

# curl --proto value for a base: every hop, redirects included, stays on its scheme.
proto_for() {
  case "$1" in
    file://*) echo '=file' ;;
    http://*) echo '=http' ;;
    *) echo '=https' ;;
  esac
}

# The latest release's tag, from the redirect at <base>/latest; empty for a
# file:// copy, which has no redirect and is read from latest/download.
latest_tag() {
  case "$1" in file://*) return 0 ;; esac
  url=$(curl -fsS --proto "$2" -o /dev/null -w '%{redirect_url}' "$1/latest") ||
    die "could not reach $1/latest"
  tag=${url##*/tag/}
  case "$tag" in
    v[0-9]*.[0-9]*.[0-9]*) ;;
    *) die "could not read the latest release from $1/latest" ;;
  esac
  case "$tag" in *[!v0-9.]*) die "could not read the latest release from $1/latest" ;; esac
  echo "$tag"
}

fetch() {
  curl -fsSL --proto "$PROTO" -o "$2" "$1" ||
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

# The trusted comment names the tag, so an older release's signed SHA256SUMS
# cannot be served as this one's.
check_signature() {
  if ! command -v minisign >/dev/null 2>&1; then
    say "signature not checked: minisign is not installed (https://jedisct1.github.io/minisign/). The checksum was."
    return
  fi
  if [ -z "$3" ]; then
    say "signature not checked: this release copy has no tag"
    return
  fi
  if ! curl -fsSL --proto "$PROTO" -o "$1.minisig" "$2/SHA256SUMS.minisig" 2>/dev/null; then
    [ -n "${RECALL_RELEASES_URL:-}" ] || die "the release has no SHA256SUMS.minisig (it may still be uploading: retry in a few minutes); nothing was installed"
    say "signature not checked: RECALL_RELEASES_URL is set and its copy has no signature"
    return
  fi
  trusted=$(minisign -V -Q -m "$1" -x "$1.minisig" -P "$RELEASE_PUBLIC_KEY" 2>/dev/null) ||
    die "the signature check of SHA256SUMS failed; nothing was installed"
  [ "$trusted" = "mcp-recall $3 SHA256SUMS" ] ||
    die "SHA256SUMS is signed for \"$trusted\", not $3; nothing was installed"
  say "signature verified: SHA256SUMS is signed with mcp-recall's release key for $3"
}

# Pinned to publish.yml at this release's tag, so a file built elsewhere, from
# a branch, or for another release fails.
check_attestation() {
  if [ -n "${RECALL_RELEASES_URL:-}" ]; then
    say "attestation not checked: RECALL_RELEASES_URL is set"
  elif ! command -v gh >/dev/null 2>&1; then
    say "attestation not checked: gh is not installed (https://cli.github.com). The checksum was."
  elif ! gh auth status >/dev/null 2>&1; then
    say "attestation not checked: gh is not logged in. The checksum was."
  else
    gh attestation verify "$1" --repo "$REPO" --cert-identity "$SIGNER@refs/tags/$3" \
      --deny-self-hosted-runners >/dev/null ||
      die "the attestation check failed for $2 (or gh could not reach GitHub); nothing was installed"
    say "attestation verified: built by $REPO's publish.yml from $3"
  fi
}

# Staged beside the target, then renamed, so a copy in use is never half-written.
# mktemp creates the staging file itself, so nothing planted there is followed.
place() {
  mkdir -p "$2" &&
    staged=$(mktemp "$2/.mcp-recall.XXXXXX") &&
    cp "$1" "$staged" &&
    chmod 755 "$staged" &&
    mv -f "$staged" "$2/mcp-recall"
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
  PROTO=$(proto_for "$base")
  dir=${RECALL_INSTALL_DIR:-$HOME/.local/bin}
  case "$dir" in
    /*) dir=${dir%/} ;;
    *) die "RECALL_INSTALL_DIR must be an absolute path, not $dir" ;;
  esac
  if [ -n "${RECALL_RELEASES_URL:-}" ]; then
    say "WARNING: RECALL_RELEASES_URL is set: installing from $base, with no attestation check" >&2
  fi

  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' INT TERM

  # Both files from one tag, so they cannot come from two different releases.
  tag=$(latest_tag "$base" "$PROTO")
  if [ -n "$tag" ]; then from="$base/download/$tag"; else from="$base/latest/download"; fi

  say "downloading $asset${tag:+ $tag}"
  fetch "$from/SHA256SUMS" "$tmp/SHA256SUMS"
  check_signature "$tmp/SHA256SUMS" "$from" "$tag"
  fetch "$from/$asset" "$tmp/$asset"
  want=$(awk -v f="$asset" '$2 == f || $2 == "*" f { print $1; exit }' "$tmp/SHA256SUMS")
  [ -n "$want" ] || die "SHA256SUMS lists no $asset; nothing was installed"
  got=$(sha256_of "$tmp/$asset")
  [ "$got" = "$want" ] ||
    die "checksum mismatch for $asset: SHA256SUMS says $want, the download is $got. Nothing was installed."
  say "checksum matches SHA256SUMS"
  check_attestation "$tmp/$asset" "$asset" "$tag"

  chmod 755 "$tmp/$asset"
  version=$("$tmp/$asset" --version </dev/null 2>/dev/null) ||
    die "the downloaded binary does not run on this machine (or $(dirname "$tmp") is mounted noexec: set TMPDIR to another directory); nothing was installed. See $DOCS"
  [ -n "$version" ] || die "the downloaded binary reports no version; nothing was installed"
  # An older release's genuine, attested binary must not pass for this one.
  if [ -n "$tag" ] && [ "$version" != "${tag#v}" ]; then
    die "the downloaded binary reports $version, but the release is $tag; nothing was installed"
  fi

  if ! place "$tmp/$asset" "$dir"; then
    if [ -n "${staged:-}" ]; then rm -f "$staged" 2>/dev/null || true; fi
    die "cannot write to $dir; set RECALL_INSTALL_DIR to a directory you own"
  fi
  say "installed mcp-recall $version as $dir/mcp-recall"
  warn_if_shadowed "$dir"

  # By absolute path: it registers the path it runs from, which must be this one.
  "$dir/mcp-recall" install </dev/null ||
    die "installed $dir/mcp-recall, but registering it failed. Fix the error above, then run: $dir/mcp-recall install"

  case ":$PATH:" in
    *":$dir:"*) ;;
    *) say "$dir is not on your PATH. The hooks use the full path, so recall works; add it to PATH to type mcp-recall yourself." ;;
  esac
}

main "$@"
