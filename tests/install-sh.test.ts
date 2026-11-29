// install.sh (#497), run for real against a file:// copy of a release. The
// "binary" is a shell script, so these run anywhere sh does; CI also runs the
// script with the real binaries (scripts/install-sh-smoke.sh).
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { assetName, sha256 } from "../src/update/index";

const ASSET = assetName();
const SCRIPT = path.resolve("install.sh");
// Records the path it was run as: install must run the installed copy by absolute path.
const FAKE = `#!/bin/sh
case "$1" in
  --version) echo 9.9.9 ;;
  install) echo "$0" > "$HOME/installed-by" ;;
esac
`;

let root: string;
let home: string;
let dl: string;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "mcp-recall-install-sh-"));
  home = path.join(root, "home");
  dl = path.join(root, "releases", "latest", "download");
  mkdirSync(home, { recursive: true });
  mkdirSync(dl, { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function publish(binary = FAKE, sums?: string): void {
  writeFileSync(path.join(dl, ASSET!), binary);
  writeFileSync(path.join(dl, "SHA256SUMS"), sums ?? `${sha256(new TextEncoder().encode(binary))}  ${ASSET}\n`);
}

function run(env: Record<string, string> = {}, pathPrefix = "") {
  const p = Bun.spawnSync(["sh", SCRIPT], {
    env: {
      HOME: home,
      PATH: `${pathPrefix}/usr/local/bin:/usr/bin:/bin`,
      RECALL_RELEASES_URL: `file://${path.join(root, "releases")}`,
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  return { code: p.exitCode, out: p.stdout.toString() + p.stderr.toString() };
}

const installed = () => path.join(home, ".local", "bin", "mcp-recall");

describe.skipIf(process.platform === "win32" || !ASSET)("install.sh", () => {
  test("installs the binary to ~/.local/bin and runs its install by absolute path", () => {
    publish();
    const r = run();
    expect(r.code).toBe(0);
    expect(readFileSync(installed(), "utf8")).toBe(FAKE);
    expect(readFileSync(path.join(home, "installed-by"), "utf8").trim()).toBe(installed());
    expect(r.out).toContain("checksum matches SHA256SUMS");
    expect(r.out).toContain("installed mcp-recall 9.9.9");
    expect(r.out).toContain("attestation not checked: RECALL_RELEASES_URL is set");
    expect(r.out).toContain("is not on your PATH");
  });

  test("refuses a checksum mismatch and installs nothing", () => {
    publish(FAKE, `${"0".repeat(64)}  ${ASSET}\n`);
    const r = run();
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("checksum mismatch");
    expect(existsSync(installed())).toBe(false);
    expect(existsSync(path.join(home, "installed-by"))).toBe(false);
  });

  test("refuses when SHA256SUMS does not list this platform", () => {
    publish(FAKE, `${"0".repeat(64)}  some-other-file\n`);
    const r = run();
    expect(r.code).not.toBe(0);
    expect(r.out).toContain(`SHA256SUMS lists no ${ASSET}`);
    expect(existsSync(installed())).toBe(false);
  });

  test("says to retry when the release has no files yet", () => {
    const r = run();
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("retry in a few minutes");
  });

  test("refuses a binary that does not run, and installs nothing", () => {
    publish("#!/bin/sh\nexit 1\n");
    const r = run();
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("does not run on this machine");
    expect(existsSync(installed())).toBe(false);
  });

  test("rejects a release base that is not https or file", () => {
    const r = run({ RECALL_RELEASES_URL: "http://example.com/releases" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("must start with https:// or file://");
  });

  test("installs to RECALL_INSTALL_DIR", () => {
    publish();
    const dir = path.join(root, "custom bin");
    const r = run({ RECALL_INSTALL_DIR: dir }, `${dir}:`);
    expect(r.code).toBe(0);
    expect(existsSync(path.join(dir, "mcp-recall"))).toBe(true);
    expect(r.out).not.toContain("is not on your PATH");
  });

  test.skipIf(process.getuid?.() === 0)("fails clearly when the install dir is not writable", () => {
    publish();
    const dir = path.join(root, "ro");
    mkdirSync(dir);
    chmodSync(dir, 0o555);
    try {
      const r = run({ RECALL_INSTALL_DIR: dir });
      expect(r.code).not.toBe(0);
      expect(r.out).toContain(`cannot write to ${dir}`);
    } finally { chmodSync(dir, 0o755); }
  });

  test("notes another mcp-recall earlier on PATH", () => {
    publish();
    const other = path.join(root, "npm-bin");
    mkdirSync(other);
    writeFileSync(path.join(other, "mcp-recall"), "#!/bin/sh\n", { mode: 0o755 });
    const r = run({}, `${other}:`);
    expect(r.code).toBe(0);
    expect(r.out).toContain(`typing mcp-recall runs ${path.join(other, "mcp-recall")}`);
  });
});
