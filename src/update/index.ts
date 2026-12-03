/**
 * `mcp-recall update` (#497): replaces a standalone binary with the latest
 * release's. An npm, source or plugin install is told the command that
 * updates it instead.
 *
 * Before the binary is replaced, in order:
 *   1. the latest release must be newer (semver): never a downgrade
 *   2. SHA256SUMS must carry a minisign signature by {@link RELEASE_PUBLIC_KEY}
 *      whose trusted comment names that release's tag (#513)
 *   3. the download's SHA-256 must match the release's SHA256SUMS
 *   4. its build-provenance attestation must verify, when `gh` is installed and
 *      logged in: built by this repo's publish.yml from that release's tag
 *   5. the new binary must run and report the release's version
 * (2) is the tamper check that needs no other tool: the key is built into this
 * binary, so replacing the release's files is not enough to pass it. Naming the
 * tag stops an older release's signed SHA256SUMS being served as a newer one.
 * (3) then catches a corrupt or partial download; (4) checks the build.
 *
 * The update logic takes its effects as arguments ({@link UpdateDeps}) so the
 * tests can drive it against a local server with no network or `gh`.
 */
import { createHash } from "crypto";
import { chmodSync, existsSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "fs";
import path from "path";
import { ephemeralRunner, isStandaloneBinary, shellWord } from "../install/index";
import { SignatureError, verifyMinisign } from "./signature";

export const REPO = "sakebomb/mcp-recall";
export const DEFAULT_RELEASES = `https://github.com/${REPO}/releases`;
/** The workflow whose attestation a release binary must carry. */
export const SIGNER_WORKFLOW = `https://github.com/${REPO}/.github/workflows/publish.yml`;
const INSTALL_DOCS = `https://github.com/${REPO}/blob/main/docs/install.md#option-d--standalone-binary-no-bun`;
const TAG = /^v\d+\.\d+\.\d+$/;

/**
 * The minisign public key release SHA256SUMS files are signed with, by the
 * `sign` job in publish.yml. install.sh holds the same key. Rotating it needs a
 * release that carries both keys first, since `update` goes straight to the
 * latest release: see CONTRIBUTING.md (Release signing key).
 */
export const RELEASE_PUBLIC_KEY = "RWRQOnOUquwiIjDz8w71UAq9z8GnmxQx8/F0xF4xVn5714znksHwBSR4";

/** The trusted comment the release signature carries for `tag`. */
export const signedComment = (tag: string) => `mcp-recall ${tag} SHA256SUMS`;

export class UpdateError extends Error {}

/** The release asset for this machine, or null when releases have none for it. */
export function assetName(platform: string = process.platform, arch: string = process.arch): string | null {
  const os = ({ linux: "linux", darwin: "darwin", win32: "windows" } as Record<string, string>)[platform];
  if (!os || (arch !== "x64" && arch !== "arm64")) return null;
  if (os === "windows") return arch === "x64" ? "mcp-recall-windows-x64.exe" : null;
  return `mcp-recall-${os}-${arch}`;
}

/** Orders two versions as semver: the numbers first, then a pre-release below its release. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const s = v.replace(/^v/, "");
    const dash = s.indexOf("-");
    const core = dash === -1 ? s : s.slice(0, dash);
    return { nums: core.split(".").map((n) => Number(n) || 0), pre: dash === -1 ? "" : s.slice(dash + 1) };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  // Identifier by identifier, numbers as numbers: rc.2 < rc.10.
  const xs = x.pre.split(".");
  const ys = y.pre.split(".");
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    const [p, q] = [xs[i], ys[i]];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const numeric = /^\d+$/.test(p) && /^\d+$/.test(q);
    return (numeric ? Number(p) < Number(q) : p < q) ? -1 : 1;
  }
  return 0;
}

/**
 * Where releases are fetched from. `RECALL_RELEASES_URL` replaces it for
 * testing, and only with a server on this machine: it turns the attestation
 * check off, so it must not be able to point anywhere else.
 */
export function releasesBase(env: Record<string, string | undefined> = process.env): { base: string; custom: boolean } {
  const raw = env.RECALL_RELEASES_URL;
  if (!raw) return { base: DEFAULT_RELEASES, custom: false };
  let url: URL | null = null;
  try {
    url = new URL(raw);
  } catch { /* reported below */ }
  if (url?.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new UpdateError(`RECALL_RELEASES_URL is for testing: an http://localhost URL, not ${raw}`);
  }
  return { base: raw.replace(/\/+$/, ""), custom: true };
}

const LOOKUP_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

/** fetch, with a timeout, and a network failure as an UpdateError instead of a stack trace. */
async function request(url: string, fetchFn: typeof fetch, ms: number, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, signal: AbortSignal.timeout(ms) });
  } catch (err) {
    throw new UpdateError(`could not reach ${url}: ${err instanceof Error ? err.message : String(err)}. Nothing was changed.`);
  }
}

/** The latest release's tag, read from the redirect GitHub serves at `<releases>/latest`. */
export async function latestTag(base: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const res = await request(`${base}/latest`, fetchFn, LOOKUP_TIMEOUT_MS, { redirect: "manual" });
  const location = res.headers.get("location") ?? "";
  const tag = /\/tag\/([^/?#]+)$/.exec(location)?.[1];
  if (res.status >= 300 && res.status < 400 && !location.includes("/tag/")) {
    throw new UpdateError(`no release found at ${base}/latest`);
  }
  if (res.status < 300 || res.status >= 400 || !tag || !TAG.test(tag)) {
    throw new UpdateError(`could not read the latest release from ${base}/latest (HTTP ${res.status})`);
  }
  return tag;
}

async function download(url: string, fetchFn: typeof fetch): Promise<Uint8Array> {
  const res = await request(url, fetchFn, DOWNLOAD_TIMEOUT_MS);
  if (res.status === 404) {
    throw new UpdateError(`${url} is not there yet: the release may still be publishing. Retry in a few minutes.`);
  }
  if (!res.ok) throw new UpdateError(`download failed: HTTP ${res.status} for ${url}`);
  try {
    return new Uint8Array(await res.arrayBuffer());
  } catch (err) {
    throw new UpdateError(`download of ${url} failed: ${err instanceof Error ? err.message : String(err)}. Nothing was changed.`);
  }
}

/** The SHA-256 that a `sha256sum`-format file lists for `file`. */
export function expectedSum(sums: string, file: string): string {
  for (const line of sums.split("\n")) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim());
    if (m && m[2] === file) return m[1]!;
  }
  throw new UpdateError(`SHA256SUMS lists no ${file}; nothing was changed`);
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** A verdict on a file's attestation. A failed check throws instead. */
export type Attestation = { checked: true } | { checked: false; reason: string };
export type VerifyAttestation = (file: string, tag: string) => Attestation;

type Run = (cmd: string[]) => { exitCode: number; stderr: string };
const runQuiet: Run = (cmd) => {
  const p = Bun.spawnSync(cmd, { stdout: "ignore", stderr: "pipe" });
  return { exitCode: p.exitCode ?? 1, stderr: p.stderr.toString() };
};

/**
 * Checks `file` with `gh attestation verify`, pinned to this repo, publish.yml
 * and the release's tag, so a file built anywhere else, or from a branch, fails.
 * With no `gh`, or none logged in, it reports that it did not check.
 */
export function ghAttestation(which: (cmd: string) => string | null = Bun.which, run: Run = runQuiet): VerifyAttestation {
  return (file, tag) => {
    const gh = which("gh");
    if (!gh) return { checked: false, reason: "gh is not installed (https://cli.github.com)" };
    if (run([gh, "auth", "status"]).exitCode !== 0) return { checked: false, reason: "gh is not logged in" };
    const r = run([
      gh, "attestation", "verify", file, "--repo", REPO,
      "--cert-identity", `${SIGNER_WORKFLOW}@refs/tags/${tag}`, "--deny-self-hosted-runners",
    ]);
    if (r.exitCode !== 0) {
      throw new UpdateError(`the attestation check failed (or gh could not reach GitHub); nothing was changed\n${r.stderr.trim()}`);
    }
    return { checked: true };
  };
}

export interface UpdateDeps {
  current: string;
  /** The binary to replace (symlinks resolved). */
  execPath: string;
  asset: string;
  base: string;
  /** True when RECALL_RELEASES_URL set the base: such a copy carries no attestation or signature. */
  custom: boolean;
  /** The minisign public key SHA256SUMS must be signed with; {@link RELEASE_PUBLIC_KEY} live. */
  publicKey: string;
  fetch: typeof fetch;
  verifyAttestation: VerifyAttestation;
  /** What `<bin> --version` prints, or null when it does not run. */
  runVersion: (bin: string) => string | null;
  /** Exit code of `<bin> install`. */
  runInstall: (bin: string) => number;
  out: (line: string) => void;
}

async function fetchChecked(d: UpdateDeps, tag: string): Promise<Uint8Array> {
  // Pinned to the tag, not latest/download, so both files come from one release.
  const dir = `${d.base}/download/${tag}`;
  const sums = await download(`${dir}/SHA256SUMS`, d.fetch);
  await checkSignature(d, dir, sums, tag);
  const want = expectedSum(new TextDecoder().decode(sums), d.asset);
  const bytes = await download(`${dir}/${d.asset}`, d.fetch);
  const got = sha256(bytes);
  if (got !== want) {
    throw new UpdateError(`checksum mismatch for ${d.asset}: SHA256SUMS says ${want}, the download is ${got}. Nothing was changed.`);
  }
  d.out("Checksum matches SHA256SUMS");
  return bytes;
}

async function checkSignature(d: UpdateDeps, dir: string, sums: Uint8Array, tag: string): Promise<void> {
  if (d.custom) {
    d.out("Signature not checked: RECALL_RELEASES_URL is set");
    return;
  }
  const sig = new TextDecoder().decode(await download(`${dir}/SHA256SUMS.minisig`, d.fetch));
  let trusted: string;
  try {
    trusted = await verifyMinisign(sums, sig, d.publicKey);
  } catch (err) {
    if (!(err instanceof SignatureError)) throw err;
    throw new UpdateError(`the release signature check failed: ${err.message}. Nothing was changed.`);
  }
  if (trusted !== signedComment(tag)) {
    throw new UpdateError(`the release signature is for "${trusted}", not ${tag}. Nothing was changed.`);
  }
  d.out(`Signature verified: SHA256SUMS is signed with mcp-recall's release key for ${tag}`);
}

/**
 * Writes the download into a fresh private directory beside the binary, so the
 * final rename stays on one filesystem and no other user can plant or swap the
 * staged file between the checks and the rename. Returns that directory.
 */
function stage(binDir: string, bytes: Uint8Array): string {
  let dir: string | null = null;
  try {
    dir = mkdtempSync(path.join(binDir, ".mcp-recall-update-"));
    const file = path.join(dir, "mcp-recall");
    writeFileSync(file, bytes, { mode: 0o755, flag: "wx" });
    chmodSync(file, 0o755); // the umask may have narrowed the mode above
    return dir;
  } catch (err) {
    if (dir) rmSync(dir, { recursive: true, force: true });
    const code = (err as NodeJS.ErrnoException).code ?? String(err);
    throw new UpdateError(
      `cannot write to ${binDir} (${code}); nothing was changed. Re-run as a user who can write there, ` +
      `or reinstall into a directory you own: ${INSTALL_DOCS}`,
    );
  }
}

function checkAttestation(d: UpdateDeps, file: string, tag: string): void {
  if (d.custom) {
    d.out("Attestation not checked: RECALL_RELEASES_URL is set");
    return;
  }
  const a = d.verifyAttestation(file, tag);
  d.out(a.checked
    ? `Attestation verified: built by ${REPO}'s publish.yml from ${tag}`
    : `Attestation not checked: ${a.reason}. The checksum was.`);
}

/** Replaces the binary when a newer release exists. Throws UpdateError, leaving it untouched, when a check fails. */
export async function updateBinary(d: UpdateDeps): Promise<"current" | "updated"> {
  const tag = await latestTag(d.base, d.fetch);
  const latest = tag.slice(1);
  const order = compareVersions(latest, d.current);
  if (order <= 0) {
    d.out(order === 0
      ? `mcp-recall ${d.current} is the latest release.`
      : `mcp-recall ${d.current} is newer than the latest release (${latest}); not downgrading.`);
    return "current";
  }
  d.out(`Updating mcp-recall ${d.current} → ${latest}`);
  const bytes = await fetchChecked(d, tag);
  const stageDir = stage(path.dirname(d.execPath), bytes);
  const staged = path.join(stageDir, "mcp-recall");
  try {
    checkAttestation(d, staged, tag);
    const reported = d.runVersion(staged);
    if (reported !== latest) {
      throw new UpdateError(`the downloaded binary reports ${reported ?? "nothing"}, expected ${latest}; nothing was changed`);
    }
    renameSync(staged, d.execPath);
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }
  d.out(`Replaced ${d.execPath}`);
  const code = d.runInstall(d.execPath);
  if (code !== 0) throw new UpdateError(`the new binary is in place, but \`mcp-recall install\` exited ${code}; run it again`);
  return "updated";
}

function gitRoot(dir: string): string | null {
  for (let d = dir; ; d = path.dirname(d)) {
    if (existsSync(path.join(d, ".git"))) return d;
    if (path.dirname(d) === d) return null;
  }
}

/** What to tell a user whose copy is not a standalone binary, from where this module runs. */
export function packageUpdateHint(modulePath: string): string[] {
  const runner = ephemeralRunner(modulePath);
  if (runner) {
    return [
      `This copy runs through ${runner}, which fetches the latest version each time.`,
      "A Claude Code plugin install updates with: claude plugin update mcp-recall@mcp-recall",
    ];
  }
  if (/[\\/]node_modules[\\/]/.test(modulePath)) {
    return [
      "mcp-recall was installed from npm. Update it with:",
      "  bun update -g mcp-recall && mcp-recall install    # or: npm i -g mcp-recall@latest",
    ];
  }
  const root = gitRoot(path.dirname(modulePath));
  if (!root) return [`Could not tell how mcp-recall was installed; see ${INSTALL_DOCS.replace(/#.*/, "")}`];
  const r = shellWord(root);
  return [
    "mcp-recall runs from a source checkout. Update it with:",
    `  git -C ${r} pull && (cd ${r} && bun install && bun run build) && mcp-recall install`,
  ];
}

function liveDeps(current: string, asset: string, base: string, custom: boolean): UpdateDeps {
  return {
    current, asset, base, custom,
    publicKey: RELEASE_PUBLIC_KEY,
    execPath: realpathSync(process.execPath),
    fetch,
    verifyAttestation: ghAttestation(),
    runVersion: (bin) => {
      const p = Bun.spawnSync([bin, "--version"], { stdout: "pipe", stderr: "ignore", timeout: 60_000 });
      return p.exitCode === 0 ? p.stdout.toString().trim() : null;
    },
    runInstall: (bin) => Bun.spawnSync([bin, "install"], { stdio: ["inherit", "inherit", "inherit"] }).exitCode ?? 1,
    out: (line) => console.log(line),
  };
}

export async function updateCommand(current: string): Promise<void> {
  if (!isStandaloneBinary()) {
    for (const line of packageUpdateHint(import.meta.path)) console.log(line);
    return;
  }
  const asset = assetName();
  if (process.platform === "win32" || !asset) {
    console.log(`\`mcp-recall update\` cannot replace this binary in place. Download the new one: ${INSTALL_DOCS}`);
    return;
  }
  const { base, custom } = releasesBase();
  if (custom) console.error(`WARNING: RECALL_RELEASES_URL is set: updating from ${base}, with no signature or attestation check`);
  const outcome = await updateBinary(liveDeps(current, asset, base, custom));
  if (outcome === "updated") {
    console.log(
      "\nOther Claude Code configs that registered this binary run the new version already. " +
      "To refresh one's registration too: CLAUDE_CONFIG_DIR=<dir> mcp-recall install",
    );
  }
}
