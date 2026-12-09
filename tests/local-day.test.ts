/**
 * "Today" is the user's local date everywhere (#506): the session-start hook,
 * recall__session_summary, recall__context and the status line agree on it.
 *
 * Each case runs in its own process with TZ pinned, since `bun test` runs in
 * UTC and changing TZ in-process does not reliably change back on Bun 1.3.
 * The clock is pinned by replacing the child's global Date.
 */
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DB = join(import.meta.dir, "..", "src", "db", "index.ts");
const TOOLS = join(import.meta.dir, "..", "src", "tools.ts");
const HOOK = join(import.meta.dir, "..", "src", "hooks", "session-start.ts");
const POST_HOOK = join(import.meta.dir, "..", "src", "hooks", "post-tool-use.ts");
const NY = "America/New_York";
/** 21:30 on 5 March 2026 in New York, already 6 March in UTC. */
const NY_EVENING = Date.UTC(2026, 2, 6, 2, 30);

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "recall-localday-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

/** Runs `body` in a child process in zone `tz` with the clock at `now`; returns what it prints as JSON. */
function runIn(tz: string, now: number, body: string): unknown {
  const script = `
    import * as db from ${JSON.stringify(DB)};
    import * as tools from ${JSON.stringify(TOOLS)};
    import * as hook from ${JSON.stringify(HOOK)};
    import * as post from ${JSON.stringify(POST_HOOK)};
    const Real = Date;
    globalThis.Date = class extends Real {
      constructor(...a) { if (a.length) super(...a); else super(${now}); }
      static now() { return ${now}; }
    };
    const store = db.getDb(process.env.RECALL_DB_PATH);
    const put = (created_at, session_id = "s1") => {
      const row = db.storeOutput(store, { project_key: "k", session_id, tool_name: "mcp__x__y",
        summary: "sum", full_content: "full " + created_at, original_size: 100 });
      store.prepare("UPDATE stored_outputs SET created_at = ? WHERE id = ?").run(created_at, row.id);
    };
    const out = (() => { ${body} })();
    console.log(JSON.stringify(out));
  `;
  const db = join(dir, "s.db");
  const env = { ...process.env, TZ: tz, RECALL_DB_PATH: db, RECALL_CONFIG_PATH: join(dir, "none.toml") };
  const proc = Bun.spawnSync([process.execPath, "-e", script], { env });
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  // The session-start hook prints its context snapshot first: the result is the last line.
  const lines = proc.stdout.toString().trim().split("\n");
  return JSON.parse(lines[lines.length - 1]!);
}

describe("local today (#506)", () => {
  it("session summary for a date covers that local day, not the UTC one", () => {
    const counts = runIn(NY, NY_EVENING, `
      put(${Math.floor(NY_EVENING / 1000)});
      return [db.getSessionSummary(store, "k", { date: "2026-03-05" }).stored_count,
              db.getSessionSummary(store, "k", { date: "2026-03-06" }).stored_count];
    `) as [number, number];

    expect(counts).toEqual([1, 0]);
  });

  it("session summary defaults to the local date", () => {
    const label = runIn(NY, NY_EVENING, `
      return tools.toolSessionSummary(store, "k", {}).split("\\n")[0];
    `) as string;

    expect(label).toContain("2026-03-05");
    expect(label).not.toContain("2026-03-06");
  });

  it("a local day that loses an hour to daylight saving is 23 hours long", () => {
    const [start, end] = runIn(NY, NY_EVENING, `return db.localDayBounds("2026-03-08");`) as [number, number];

    expect(end - start).toBe(23 * 3600);
    expect(start).toBe(Date.UTC(2026, 2, 8, 5) / 1000);
  });

  it("context does not call today's session the last one before the local midnight", () => {
    // Noon in New York on 4 and 5 March; it is still the evening of the 5th there.
    const text = runIn(NY, NY_EVENING, `
      db.recordSession(store, "2026-03-04");
      db.recordSession(store, "2026-03-05");
      put(${Date.UTC(2026, 2, 4, 17) / 1000});
      put(${Date.UTC(2026, 2, 5, 17) / 1000});
      return tools.toolContext(store, "k", {});
    `) as string;

    expect(text).toContain("Context — 2026-03-05");
    expect(text).toContain("Last session (2026-03-04)");
  });

  it("session-start records the local date", () => {
    const days = runIn(NY, NY_EVENING, `
      hook.handleSessionStart(JSON.stringify({ session_id: "s1", cwd: ${JSON.stringify(dir)} }));
      return db.getSessionDays(store);
    `) as string[];

    expect(days).toEqual(["2026-03-05"]);
  });

  it("a note is filed under the local date, and listed with it", () => {
    const [sessionId, listed] = runIn(NY, NY_EVENING, `
      tools.toolNote(store, "k", { text: "remember this" });
      return [store.prepare("SELECT session_id FROM stored_outputs").get().session_id,
              tools.toolListStored(store, "k", {})];
    `) as [string, string];

    expect(sessionId).toBe("2026-03-05");
    expect(listed).toContain("2026-03-05");
    expect(listed).not.toContain("2026-03-06");
  });

  it("a cached replay is dated by the local day it was stored", () => {
    const header = runIn(NY, NY_EVENING, `
      const issues = Array.from({ length: 5 }, (_, i) => ({ number: i + 1, title: "Issue " + i + " with a descriptive title",
        state: "open", body: "x".repeat(400), labels: [{ name: "bug" }], user: { login: "someone" } }));
      const input = JSON.stringify({ session_id: "s1", cwd: ${JSON.stringify(dir)}, hook_event_name: "PostToolUse",
        tool_name: "mcp__github__list_issues", tool_input: { owner: "o", repo: "r" },
        tool_response: { content: [{ type: "text", text: JSON.stringify(issues) }] }, tool_use_id: "t1" });
      post.handlePostToolUse(input);
      return String(post.handlePostToolUse(input).updatedMCPToolOutput ?? "").split("\\n")[0];
    `) as string;

    expect(header).toContain("· cached · 2026-03-05");
  });
});
