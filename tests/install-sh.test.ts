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

/**
 * install.sh against an http://127.0.0.1 server shaped like GitHub's releases:
 * /releases/latest redirects to the tag, and files are served only from
 * /releases/download/<tag>/, so a run that reads latest/download fails.
 * Async: the server answers on this process's event loop.
 */
async function runAgainstServer(tag: string, pathPrefix = ""): Promise<{ code: number | null; out: string }> {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req): Response {
      const p = new URL(req.url).pathname;
      if (p === "/releases/latest") {
        return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${server.port}/releases/tag/${tag}` } });
      }
      const m = /^\/releases\/download\/([^/]+)\/([^/]+)$/.exec(p);
      const file = m && m[1] === tag ? path.join(dl, m[2]!) : null;
      return file && existsSync(file) ? new Response(Bun.file(file)) : new Response("Not Found", { status: 404 });
    },
  });
  try {
    const p = Bun.spawn(["sh", SCRIPT], {
      env: { HOME: home, PATH: `${pathPrefix}/usr/local/bin:/usr/bin:/bin`, RECALL_RELEASES_URL: `http://127.0.0.1:${server.port}/releases` },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { code: await p.exited, out: out + err };
  } finally {
    server.stop(true);
  }
}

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

  test("rejects a release base on another host, even over https", () => {
    // The override turns the attestation off, so it must not reach the network.
    for (const base of [
      "https://example.com/releases", "http://example.com/releases", "http://localhost.evil.com/r",
      "http://localhost:x@evil.example/releases", "http://127.0.0.1:1@evil.example/releases",
    ]) {
      const r = run({ RECALL_RELEASES_URL: base });
      expect(r.code).not.toBe(0);
      expect(r.out).toContain("RECALL_RELEASES_URL is for testing");
    }
  });

  test("warns loudly when the release base is overridden", () => {
    publish();
    expect(run().out).toContain("WARNING: RECALL_RELEASES_URL is set");
  });

  test("rejects a relative install dir", () => {
    publish();
    const r = run({ RECALL_INSTALL_DIR: "bin" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("must be an absolute path");
  });

  test("says how to finish when registering the installed binary fails", () => {
    publish("#!/bin/sh\n[ \"$1\" = --version ] && echo 9.9.9 && exit 0\nexit 4\n");
    const r = run();
    expect(r.code).not.toBe(0);
    expect(existsSync(installed())).toBe(true);
    expect(r.out).toContain(`then run: ${installed()} install`);
  });

  test("works when piped to sh, as the one-liner runs it", () => {
    publish();
    const p = Bun.spawnSync(["sh"], {
      stdin: readFileSync(SCRIPT),
      env: { HOME: home, PATH: "/usr/local/bin:/usr/bin:/bin", RECALL_RELEASES_URL: `file://${path.join(root, "releases")}` },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(p.exitCode).toBe(0);
    expect(readFileSync(path.join(home, "installed-by"), "utf8").trim()).toBe(installed());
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

  test("downloads from the latest release's tag", async () => {
    publish();
    const r = await runAgainstServer("v9.9.9");
    expect(r.out).toContain("downloading");
    expect(r.code).toBe(0);
    expect(r.out).toContain(`${ASSET} v9.9.9`);
    expect(readFileSync(installed(), "utf8")).toBe(FAKE);
  });

  test("refuses a binary whose version is not the release's", async () => {
    // A genuine older binary served under a newer release must not install.
    publish();
    const r = await runAgainstServer("v10.0.0");
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("reports 9.9.9, but the release is v10.0.0");
    expect(existsSync(installed())).toBe(false);
  });

  describe("SHA256SUMS signature (#513)", () => {
    /** A stand-in minisign on PATH: prints `comment` as the trusted comment and exits `code`, recording its arguments. */
    function fakeMinisign(comment: string, code = 0): string {
      const bin = path.join(root, "minisign-bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(path.join(bin, "minisign"),
        `#!/bin/sh\nprintf '%s\\n' "$*" > "$HOME/minisign-args"\nprintf '%s\\n' '${comment}'\nexit ${code}\n`, { mode: 0o755 });
      return `${bin}:`;
    }
    const signed = () => writeFileSync(path.join(dl, "SHA256SUMS.minisig"), "signature\n");

    test("checks the signature for the release's tag with the built-in key", async () => {
      publish();
      signed();
      const r = await runAgainstServer("v9.9.9", fakeMinisign("mcp-recall v9.9.9 SHA256SUMS"));
      expect(r.code).toBe(0);
      expect(r.out).toContain("signature verified: SHA256SUMS is signed with mcp-recall's release key for v9.9.9");
      const key = /^RELEASE_PUBLIC_KEY=(.+)$/m.exec(readFileSync(SCRIPT, "utf8"))![1]!;
      expect(readFileSync(path.join(home, "minisign-args"), "utf8")).toContain(`-V -Q -m `);
      expect(readFileSync(path.join(home, "minisign-args"), "utf8").trim().endsWith(`-P ${key}`)).toBe(true);
    });

    test("refuses a signature for another release", async () => {
      publish();
      signed();
      const r = await runAgainstServer("v9.9.9", fakeMinisign("mcp-recall v9.9.8 SHA256SUMS"));
      expect(r.code).not.toBe(0);
      expect(r.out).toContain(`signed for "mcp-recall v9.9.8 SHA256SUMS", not v9.9.9`);
      expect(existsSync(installed())).toBe(false);
    });

    test("refuses when minisign rejects the signature", async () => {
      publish();
      signed();
      const r = await runAgainstServer("v9.9.9", fakeMinisign("", 1));
      expect(r.code).not.toBe(0);
      expect(r.out).toContain("the signature check of SHA256SUMS failed");
      expect(existsSync(installed())).toBe(false);
    });

    test.skipIf(Bun.which("minisign", { PATH: "/usr/local/bin:/usr/bin:/bin" }) !== null)(
      "says it did not check when minisign is not installed", async () => {
      publish();
      signed();
      const r = await runAgainstServer("v9.9.9");
      expect(r.code).toBe(0);
      expect(r.out).toContain("signature not checked: minisign is not installed");
    });

    test("skips an unsigned test copy but says so", async () => {
      publish();
      const r = await runAgainstServer("v9.9.9", fakeMinisign("unused"));
      expect(r.code).toBe(0);
      expect(r.out).toContain("signature not checked: RECALL_RELEASES_URL is set and its copy has no signature");
    });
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
