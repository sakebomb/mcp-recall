import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import {
  checkRtkOverlap, formatRtkOverlap, matcherCoversBash, rtkBashPostToolUseCommands, type HookRunner,
} from "../src/install/rtk-overlap";
import { statusCommand, type RecallLaunch } from "../src/install/index";

// Two PostToolUse hooks that both rewrite a Bash output race: Claude Code keeps
// the one that finishes last. status says so when rtk's hook is one of them (#517).

const entry = (matcher: string | undefined, command: string) =>
  ({ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: "command", command }] });
const rewritten = JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: { stdout: "cut" } } });

describe("matcherCoversBash", () => {
  it("follows Claude Code's matcher rules", () => {
    for (const m of [undefined, "", "*", "Bash", "Bash|Read|Grep", "Edit, Bash", "mcp__.*|Bash", "^Ba"]) {
      expect(matcherCoversBash(m)).toBe(true);
    }
    for (const m of ["Read|Grep", "Bashful", "mcp__.*", "[", 7]) {
      expect(matcherCoversBash(m)).toBe(false);
    }
  });
});

describe("rtkBashPostToolUseCommands", () => {
  it("finds rtk's hooks on Bash, bare or by path, and nothing else", () => {
    const entries = [
      entry("Bash|Read|Grep|Glob|WebFetch|WebSearch", "rtk hook claude"),
      entry("Read|Grep", "rtk hook other"),
      entry("mcp__.*|Bash", "/opt/recall post-tool-use"),
      entry(undefined, "'/usr/local/bin/rtk' hook claude"),
      entry("Bash", "rtkx hook claude"),
    ];
    expect(rtkBashPostToolUseCommands(entries)).toEqual(["rtk hook claude", "'/usr/local/bin/rtk' hook claude"]);
  });

  it("tolerates entries of the wrong shape", () => {
    expect(rtkBashPostToolUseCommands(undefined)).toEqual([]);
    expect(rtkBashPostToolUseCommands([null, { hooks: "x" }, { hooks: [null, {}] }])).toEqual([]);
  });
});

describe("checkRtkOverlap", () => {
  const hooks = [entry("Bash", "rtk hook claude")];

  it("reports an overlap when rtk's hook rewrites the output", async () => {
    const run: HookRunner = async () => ({ stdout: rewritten, stderr: "", code: 0 });
    expect(await checkRtkOverlap(hooks, "/tmp", run)).toEqual({ kind: "overlap", command: "rtk hook claude" });
  });

  it("reports none when rtk's hook leaves the output alone", async () => {
    const run: HookRunner = async () => ({ stdout: "", stderr: "", code: 0 });
    expect(await checkRtkOverlap(hooks, "/tmp", run)).toEqual({ kind: "none" });
  });

  it("does not run anything when no rtk hook covers Bash", async () => {
    let ran = false;
    const run: HookRunner = async () => { ran = true; return { stdout: rewritten, stderr: "", code: 0 }; };
    expect(await checkRtkOverlap([entry("Read", "rtk hook claude")], "/tmp", run)).toEqual({ kind: "none" });
    expect(ran).toBe(false);
  });

  it("says it cannot tell when rtk's hook fails or hangs", async () => {
    const failed: HookRunner = async () => ({ stdout: "", stderr: "boom", code: 2 });
    const hung: HookRunner = async () => "timeout";
    expect(await checkRtkOverlap(hooks, "/tmp", failed))
      .toEqual({ kind: "unknown", command: "rtk hook claude", reason: "rtk's hook exited with code 2" });
    expect(await checkRtkOverlap(hooks, "/tmp", hung))
      .toEqual({ kind: "unknown", command: "rtk hook claude", reason: "rtk's hook did not finish" });
  });

  it("reports none when the registered rtk is no longer installed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "recall-rtk-gone-"));
    try {
      expect(await checkRtkOverlap([entry("Bash", `'${join(dir, "rtk")}' hook claude`)], dir)).toEqual({ kind: "none" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("points rtk's stores at a throwaway directory it removes", async () => {
    let seen: Record<string, string> = {};
    const run: HookRunner = async (_c, _p, _cwd, env) => { seen = env; return { stdout: "", stderr: "", code: 0 }; };
    await checkRtkOverlap(hooks, "/tmp", run);
    expect(Object.keys(seen).sort()).toEqual(["RTK_DB_PATH", "RTK_RECALL_DB"]);
    expect(seen["RTK_DB_PATH"]).toStartWith(join(tmpdir(), "mcp-recall-rtk-check-"));
    expect(existsSync(join(seen["RTK_DB_PATH"]!, ".."))).toBe(false);
  });

  it("runs a real hook command with a Bash payload on stdin", async () => {
    const dir = mkdtempSync(join(tmpdir(), "recall-rtk-fake-"));
    try {
      const rtk = join(dir, "rtk");
      // A stand-in rtk that rewrites only a Bash payload, as rtk:posthook's term-default does.
      writeFileSync(rtk, `#!/bin/sh\ngrep -q '"tool_name":"Bash"' && printf '%s' '${rewritten}'\nexit 0\n`);
      chmodSync(rtk, 0o755);
      expect(await checkRtkOverlap([entry("Bash", `'${rtk}' hook claude`)], dir))
        .toEqual({ kind: "overlap", command: `'${rtk}' hook claude` });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("formatRtkOverlap", () => {
  it("prints nothing when there is no overlap", () => {
    expect(formatRtkOverlap({ kind: "none" })).toEqual([]);
  });

  it("names the race and the rtk setting that ends it", () => {
    const lines = formatRtkOverlap({ kind: "overlap", command: "rtk hook claude" }).join("\n");
    expect(lines).toContain("whichever summary finishes last");
    expect(lines).toContain("[override.term-default] enabled = false");
  });
});

describe("status rtk check", () => {
  let dir: string;
  const launch: RecallLaunch = {
    cli: "/opt/recall", server: { type: "stdio", command: "/opt/recall", args: ["serve"] }, artifacts: [],
  };
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "recall-status-rtk-")); });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  async function status(rtkCheck: (p: unknown) => ReturnType<typeof checkRtkOverlap>): Promise<string> {
    const settingsPath = join(dir, "settings.json");
    writeFileSync(settingsPath, JSON.stringify({ hooks: { PostToolUse: [entry("Bash", "rtk hook claude")] } }));
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      await statusCommand({
        claudeJsonPath: join(dir, "claude.json"), settingsPath, claudeMdPath: join(dir, "CLAUDE.md"),
        pluginsPath: join(dir, "plugins"), piDir: join(dir, "pi"), opencodeDir: join(dir, "oc"), launch,
        selfTest: async () => ({ ok: false, reason: "not under test" }), rtkCheck,
      });
      return log.mock.calls.flat().join("\n").replace(/\x1b\[[0-9;]*m/g, "");
    } finally {
      log.mockRestore();
    }
  }

  it("warns when rtk's hook also rewrites Bash output", async () => {
    const out = await status(async () => ({ kind: "overlap", command: "rtk hook claude" }));
    expect(out).toContain("! rtk: its PostToolUse hook also rewrites Bash output");
  });

  it("says nothing about rtk when there is no overlap", async () => {
    const out = await status(async () => ({ kind: "none" }));
    expect(out).not.toContain("rtk:");
  });
});
