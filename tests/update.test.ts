import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import {
  assetName, compareVersions, expectedSum, ghAttestation, latestTag, packageUpdateHint, releasesBase,
  RELEASE_PUBLIC_KEY, sha256, signedComment, updateBinary, UpdateError, type UpdateDeps,
} from "../src/update/index";
import { verifyMinisign } from "../src/update/signature";
import { minisignKey } from "./minisign-key";

const ASSET = "mcp-recall-linux-x64";
const OLD = "#!/bin/sh\necho 1.0.0\n";
const NEW = "#!/bin/sh\necho 2.0.0\n";

let key: Awaited<ReturnType<typeof minisignKey>>;
beforeAll(async () => { key = await minisignKey(); });

/**
 * A stand-in for GitHub's release URLs: /latest redirects to the tag, /download/<tag>/<file> serves files.
 * SHA256SUMS.minisig is signed with `key` for the release's tag unless `files` gives one.
 */
function releaseServer(opts: { tag?: string; files?: Record<string, string>; unsigned?: boolean }) {
  const tag = opts.tag ?? "v2.0.0";
  const files = opts.files ?? { [ASSET]: NEW, SHA256SUMS: `${sha256(new TextEncoder().encode(NEW))}  ${ASSET}\n` };
  const requests: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req): Promise<Response> {
      const p = new URL(req.url).pathname;
      requests.push(p);
      if (p === "/releases/latest") {
        return new Response(null, { status: 302, headers: { location: `http://127.0.0.1:${server.port}/releases/tag/${tag}` } });
      }
      const m = /^\/releases\/download\/([^/]+)\/(.+)$/.exec(p);
      if (m && m[1] === tag && files[m[2]!] !== undefined) return new Response(files[m[2]!]);
      if (m && m[1] === tag && m[2] === "SHA256SUMS.minisig" && files.SHA256SUMS !== undefined && !opts.unsigned) {
        return new Response(await key.sign(new TextEncoder().encode(files.SHA256SUMS), signedComment(tag)));
      }
      return new Response("Not Found", { status: 404 });
    },
  });
  return { base: `http://127.0.0.1:${server.port}/releases`, requests, stop: () => server.stop(true) };
}

let dir: string;
let bin: string;
let lines: string[];
let installs: string[];

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "mcp-recall-update-"));
  bin = path.join(dir, "mcp-recall");
  writeFileSync(bin, OLD, { mode: 0o755 });
  lines = [];
  installs = [];
});

afterEach(() => {
  chmodSync(dir, 0o755);
  rmSync(dir, { recursive: true, force: true });
});

function deps(base: string, over: Partial<UpdateDeps> = {}): UpdateDeps {
  return {
    current: "1.0.0",
    execPath: bin,
    asset: ASSET,
    base,
    custom: false,
    publicKey: key.publicKey,
    fetch,
    verifyAttestation: () => ({ checked: true }),
    runVersion: (b) => {
      const p = Bun.spawnSync([b], { stdout: "pipe" });
      return p.exitCode === 0 ? p.stdout.toString().trim() : null;
    },
    runInstall: (b) => { installs.push(b); return 0; },
    out: (l) => lines.push(l),
    ...over,
  };
}

const untouched = () => {
  expect(readFileSync(bin, "utf8")).toBe(OLD);
  expect(readdirSync(dir)).toEqual(["mcp-recall"]); // no .new left behind
};

describe("updateBinary", () => {
  test("replaces the binary with a newer release and re-runs install", async () => {
    const s = releaseServer({});
    try {
      expect(await updateBinary(deps(s.base))).toBe("updated");
    } finally { s.stop(); }
    expect(readFileSync(bin, "utf8")).toBe(NEW);
    expect(statSync(bin).mode & 0o111).not.toBe(0);
    expect(readdirSync(dir)).toEqual(["mcp-recall"]);
    expect(installs).toEqual([bin]);
    expect(lines).toContain("Checksum matches SHA256SUMS");
    expect(lines.some((l) => l.startsWith("Attestation verified"))).toBe(true);
  });

  test("does nothing when the installed version is the latest", async () => {
    const s = releaseServer({ tag: "v1.0.0" });
    try {
      expect(await updateBinary(deps(s.base))).toBe("current");
      expect(s.requests).toEqual(["/releases/latest"]);
    } finally { s.stop(); }
    untouched();
    expect(installs).toEqual([]);
  });

  test("refuses to downgrade a binary newer than the latest release", async () => {
    const s = releaseServer({ tag: "v2.0.0" });
    try {
      expect(await updateBinary(deps(s.base, { current: "2.1.0" }))).toBe("current");
    } finally { s.stop(); }
    expect(lines[0]).toContain("not downgrading");
    expect(readFileSync(bin, "utf8")).toBe(OLD);
  });

  test("aborts on a checksum mismatch and leaves the binary untouched", async () => {
    const s = releaseServer({ files: { [ASSET]: NEW, SHA256SUMS: `${"0".repeat(64)}  ${ASSET}\n` } });
    try {
      await expect(updateBinary(deps(s.base))).rejects.toThrow(/checksum mismatch/);
    } finally { s.stop(); }
    untouched();
    expect(installs).toEqual([]);
  });

  test("aborts when SHA256SUMS does not list the asset", async () => {
    const s = releaseServer({ files: { [ASSET]: NEW, SHA256SUMS: `${sha256(new TextEncoder().encode(NEW))}  other\n` } });
    try {
      await expect(updateBinary(deps(s.base))).rejects.toThrow(/lists no mcp-recall-linux-x64/);
    } finally { s.stop(); }
    untouched();
  });

  test("says the release may still be publishing when its files are missing", async () => {
    const s = releaseServer({ files: {} });
    try {
      await expect(updateBinary(deps(s.base))).rejects.toThrow(/still be publishing/);
    } finally { s.stop(); }
    untouched();
  });

  test("aborts with an UpdateError when the download fails mid-way", async () => {
    const s = releaseServer({});
    // The lookup and SHA256SUMS succeed; the binary's request fails.
    const flaky = (async (url: string, init?: RequestInit) => {
      if (String(url).endsWith(ASSET)) throw new TypeError("socket closed");
      return fetch(url, init);
    }) as unknown as typeof fetch;
    try {
      await expect(updateBinary(deps(s.base, { fetch: flaky }))).rejects.toThrow(/could not reach .*socket closed/);
    } finally { s.stop(); }
    untouched();
  });

  test("aborts when the attestation check fails", async () => {
    const s = releaseServer({});
    const verifyAttestation = () => { throw new UpdateError("the attestation check failed; nothing was changed"); };
    try {
      await expect(updateBinary(deps(s.base, { verifyAttestation }))).rejects.toThrow(/attestation check failed/);
    } finally { s.stop(); }
    untouched();
  });

  test("passes the release tag to the attestation check", async () => {
    const s = releaseServer({});
    const seen: string[] = [];
    try {
      await updateBinary(deps(s.base, { verifyAttestation: (_f, tag) => { seen.push(tag); return { checked: true }; } }));
    } finally { s.stop(); }
    expect(seen).toEqual(["v2.0.0"]);
  });

  test("says when the attestation was not checked, and still updates", async () => {
    const s = releaseServer({});
    try {
      await updateBinary(deps(s.base, { verifyAttestation: () => ({ checked: false, reason: "gh is not installed" }) }));
    } finally { s.stop(); }
    expect(lines).toContain("Attestation not checked: gh is not installed. The checksum was.");
    expect(readFileSync(bin, "utf8")).toBe(NEW);
  });

  test("skips the attestation for a custom release base", async () => {
    const s = releaseServer({});
    let called = false;
    try {
      await updateBinary(deps(s.base, { custom: true, verifyAttestation: () => { called = true; return { checked: true }; } }));
    } finally { s.stop(); }
    expect(called).toBe(false);
    expect(lines).toContain("Attestation not checked: RECALL_RELEASES_URL is set");
    expect(lines).toContain("Signature not checked: RECALL_RELEASES_URL is set");
  });

  test("checks the release signature before downloading the binary", async () => {
    const s = releaseServer({});
    try {
      expect(await updateBinary(deps(s.base))).toBe("updated");
      const dl = s.requests.filter((r) => r.includes("/download/")).map((r) => r.split("/").pop());
      expect(dl).toEqual(["SHA256SUMS", "SHA256SUMS.minisig", ASSET]);
    } finally { s.stop(); }
    expect(lines).toContain("Signature verified: SHA256SUMS is signed with mcp-recall's release key for v2.0.0");
  });

  test("aborts when SHA256SUMS is signed with another key", async () => {
    const s = releaseServer({});
    try {
      const other = await minisignKey(new Uint8Array(8).fill(7));
      await expect(updateBinary(deps(s.base, { publicKey: other.publicKey })))
        .rejects.toThrow(/release signature check failed: the signature was made with a different key/);
      expect(s.requests.some((r) => r.endsWith(ASSET))).toBe(false);
    } finally { s.stop(); }
    untouched();
  });

  test("aborts when the signature names another release", async () => {
    const sums = `${sha256(new TextEncoder().encode(NEW))}  ${ASSET}\n`;
    const old = await key.sign(new TextEncoder().encode(sums), signedComment("v1.5.0"));
    const s = releaseServer({ files: { [ASSET]: NEW, SHA256SUMS: sums, "SHA256SUMS.minisig": old } });
    try {
      await expect(updateBinary(deps(s.base))).rejects.toThrow(/signature is for "mcp-recall v1.5.0 SHA256SUMS", not v2.0.0/);
    } finally { s.stop(); }
    untouched();
  });

  test("aborts when the release has no signature", async () => {
    const s = releaseServer({ unsigned: true });
    try {
      await expect(updateBinary(deps(s.base))).rejects.toThrow(/SHA256SUMS.minisig is not there yet/);
    } finally { s.stop(); }
    untouched();
  });

  test("aborts when the new binary does not report the release version", async () => {
    const s = releaseServer({});
    try {
      await expect(updateBinary(deps(s.base, { runVersion: () => "1.9.9" }))).rejects.toThrow(/reports 1.9.9, expected 2.0.0/);
    } finally { s.stop(); }
    untouched();
  });

  test.skipIf(process.getuid?.() === 0)("aborts cleanly when the binary's directory is not writable", async () => {
    const s = releaseServer({});
    chmodSync(dir, 0o555);
    try {
      await expect(updateBinary(deps(s.base))).rejects.toThrow(/cannot write to/);
    } finally { s.stop(); chmodSync(dir, 0o755); }
    untouched();
  });

  test("reports a failed install after the swap", async () => {
    const s = releaseServer({});
    try {
      await expect(updateBinary(deps(s.base, { runInstall: () => 3 }))).rejects.toThrow(/install` exited 3/);
    } finally { s.stop(); }
    expect(readFileSync(bin, "utf8")).toBe(NEW);
  });
});

describe("compareVersions", () => {
  test("orders by number, not by string", () => {
    expect(compareVersions("1.10.0", "1.9.0")).toBe(1);
    expect(compareVersions("1.9.0", "1.10.0")).toBe(-1);
    expect(compareVersions("v2.0.0", "2.0.0")).toBe(0);
  });
  test("ranks a pre-release below its release", () => {
    expect(compareVersions("1.23.0-dryrun.abc1234", "1.23.0")).toBe(-1);
    expect(compareVersions("1.23.0", "1.23.0-dryrun.abc1234")).toBe(1);
  });
  test("orders pre-releases identifier by identifier, numbers as numbers", () => {
    expect(compareVersions("1.0.0-rc.2", "1.0.0-rc.10")).toBe(-1);
    expect(compareVersions("1.0.0-rc.10", "1.0.0-rc.2")).toBe(1);
    expect(compareVersions("1.0.0-rc", "1.0.0-rc.1")).toBe(-1);
    expect(compareVersions("1.0.0-alpha", "1.0.0-beta")).toBe(-1);
  });
});

describe("RELEASE_PUBLIC_KEY", () => {
  test("is a minisign Ed25519 public key, and install.sh holds the same one", async () => {
    // A key that parses gets as far as the signature file, which is empty here.
    await expect(verifyMinisign(new Uint8Array(), "", RELEASE_PUBLIC_KEY)).rejects.toThrow("not in minisign's format");
    expect(readFileSync(path.join(import.meta.dir, "..", "install.sh"), "utf8"))
      .toContain(`RELEASE_PUBLIC_KEY=${RELEASE_PUBLIC_KEY}\n`);
  });
});

describe("releasesBase", () => {
  test("defaults to the GitHub releases of this repo", () => {
    expect(releasesBase({})).toEqual({ base: "https://github.com/sakebomb/mcp-recall/releases", custom: false });
  });
  test("accepts an override on this machine", () => {
    expect(releasesBase({ RECALL_RELEASES_URL: "http://127.0.0.1:8080/r/" })).toEqual({ base: "http://127.0.0.1:8080/r", custom: true });
    expect(releasesBase({ RECALL_RELEASES_URL: "http://localhost/r" }).custom).toBe(true);
  });
  test("rejects an override that points at another host, even over https", () => {
    // The override turns the attestation off, so it must not reach the network.
    for (const raw of ["https://example.com/r", "http://example.com/r", "file:///tmp/r", "not a url", "http://127.0.0.1.evil.com/r", "http://localhost:x@evil.example/r"]) {
      expect(() => releasesBase({ RECALL_RELEASES_URL: raw })).toThrow(UpdateError);
    }
  });
});

describe("latestTag", () => {
  const redirect = (location: string, status = 302) =>
    (async () => new Response(null, { status, headers: { location } })) as unknown as typeof fetch;
  test("reads the tag from the redirect", async () => {
    expect(await latestTag("https://x/releases", redirect("https://x/releases/tag/v1.2.3"))).toBe("v1.2.3");
  });
  test("rejects a tag that is not vX.Y.Z", async () => {
    await expect(latestTag("https://x/releases", redirect("https://x/releases/tag/v1.2.3;rm"))).rejects.toThrow(UpdateError);
  });
  test("rejects a response that is not a redirect", async () => {
    await expect(latestTag("https://x/releases", redirect("https://x/releases/tag/v1.2.3", 200))).rejects.toThrow(/HTTP 200/);
  });
  test("says there is no release when the redirect names no tag", async () => {
    await expect(latestTag("https://x/releases", redirect("https://x/releases"))).rejects.toThrow(/no release found/);
  });
  test("turns a network failure into an UpdateError", async () => {
    const offline = (async () => { throw new TypeError("Unable to connect"); }) as unknown as typeof fetch;
    await expect(latestTag("https://x/releases", offline)).rejects.toThrow(/could not reach https:\/\/x\/releases\/latest: Unable to connect/);
    await expect(latestTag("https://x/releases", offline)).rejects.toBeInstanceOf(UpdateError);
  });
});

describe("expectedSum", () => {
  const sum = "a".repeat(64);
  test("finds the file in text and binary modes", () => {
    expect(expectedSum(`${"b".repeat(64)}  other\n${sum}  ${ASSET}\n`, ASSET)).toBe(sum);
    expect(expectedSum(`${sum} *${ASSET}\n`, ASSET)).toBe(sum);
  });
  test("does not match a name that only ends with the file", () => {
    expect(() => expectedSum(`${sum}  x${ASSET}\n`, ASSET)).toThrow(UpdateError);
  });
});

describe("assetName", () => {
  test("maps every release target", () => {
    expect(assetName("linux", "x64")).toBe("mcp-recall-linux-x64");
    expect(assetName("linux", "arm64")).toBe("mcp-recall-linux-arm64");
    expect(assetName("darwin", "arm64")).toBe("mcp-recall-darwin-arm64");
    expect(assetName("darwin", "x64")).toBe("mcp-recall-darwin-x64");
    expect(assetName("win32", "x64")).toBe("mcp-recall-windows-x64.exe");
  });
  test("returns null where no release binary exists", () => {
    expect(assetName("win32", "arm64")).toBeNull();
    expect(assetName("freebsd", "x64")).toBeNull();
    expect(assetName("linux", "ia32")).toBeNull();
  });
});

describe("ghAttestation", () => {
  test("reports not checked when gh is missing", () => {
    expect(ghAttestation(() => null)("f", "v1.0.0")).toEqual({ checked: false, reason: expect.stringContaining("not installed") });
  });
  test("reports not checked when gh is not logged in", () => {
    const run = () => ({ exitCode: 1, stderr: "" });
    expect(ghAttestation(() => "/gh", run)("f", "v1.0.0")).toEqual({ checked: false, reason: "gh is not logged in" });
  });
  test("pins the repo, the signer workflow and the release tag", () => {
    const calls: string[][] = [];
    const run = (cmd: string[]) => { calls.push(cmd); return { exitCode: 0, stderr: "" }; };
    expect(ghAttestation(() => "/gh", run)("/tmp/f", "v1.2.3")).toEqual({ checked: true });
    expect(calls[1]).toEqual([
      "/gh", "attestation", "verify", "/tmp/f", "--repo", "sakebomb/mcp-recall",
      "--cert-identity", "https://github.com/sakebomb/mcp-recall/.github/workflows/publish.yml@refs/tags/v1.2.3",
      "--deny-self-hosted-runners",
    ]);
  });
  test("throws when verification fails", () => {
    const run = (cmd: string[]) => ({ exitCode: cmd[1] === "auth" ? 0 : 1, stderr: "no attestations found" });
    expect(() => ghAttestation(() => "/gh", run)("f", "v1.0.0")).toThrow(/no attestations found/);
  });
});

describe("packageUpdateHint", () => {
  test("tells an npm install to update through its package manager", () => {
    const hint = packageUpdateHint("/usr/lib/node_modules/mcp-recall/plugins/mcp-recall/dist/cli.js").join("\n");
    expect(hint).toContain("bun update -g mcp-recall && mcp-recall install");
  });
  test("tells a package-runner copy it is already the latest, and how a plugin updates", () => {
    const hint = packageUpdateHint("/home/u/.npm/_npx/abc123/node_modules/mcp-recall/dist/cli.js").join("\n");
    expect(hint).toContain("npx");
    expect(hint).toContain("claude plugin update");
  });
  test("tells a source checkout to pull and rebuild", () => {
    const repo = mkdtempSync(path.join(os.tmpdir(), "mcp-recall-src-"));
    try {
      mkdirSync(path.join(repo, ".git"));
      mkdirSync(path.join(repo, "src", "update"), { recursive: true });
      const hint = packageUpdateHint(path.join(repo, "src", "update", "index.ts")).join("\n");
      expect(hint).toContain(`git -C ${repo} pull`);
    } finally { rmSync(repo, { recursive: true, force: true }); }
  });
  test("does not invent a command when it cannot tell", () => {
    expect(existsSync("/nonexistent-root/.git")).toBe(false);
    expect(packageUpdateHint("/nonexistent-root/x/cli.js").join("\n")).toContain("Could not tell");
  });
});
