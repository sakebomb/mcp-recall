/**
 * `mcp-recall status`: does rtk's PostToolUse hook also rewrite Bash output (#517)?
 *
 * Claude Code runs every matching PostToolUse hook in parallel on the original
 * output and keeps the replacement of whichever finishes last. When rtk's
 * `rtk:posthook` pipeline rewrites a Bash output that rtk did not run, Claude
 * gets either summary depending on timing. Whether rtk does that depends on its
 * pipeline files (user and project scope, per-OS paths), so instead of reading
 * them this runs rtk's registered hook on the self-test's output and looks at
 * the answer, with rtk's stores pointed at a throwaway directory.
 */
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { deliveredText, runHookCommand, selfTestPayload, syntheticGitLog, type HookRun } from "./self-test";

export type RtkOverlap =
  | { kind: "none" }
  | { kind: "overlap"; command: string }
  | { kind: "unknown"; command: string; reason: string };

export type HookRunner = (
  command: string, payload: string, cwd: string, env: Record<string, string>,
) => Promise<HookRun | "timeout">;

/** Claude Code's matcher rules (hooks docs, "Matcher patterns"). */
export function matcherCoversBash(matcher: unknown): boolean {
  if (matcher === undefined || matcher === "" || matcher === "*") return true;
  if (typeof matcher !== "string") return false;
  if (/^[A-Za-z0-9_\-\s,|]*$/.test(matcher)) {
    return matcher.split(/[|,]/).some((name) => name.trim() === "Bash");
  }
  try { return new RegExp(matcher).test("Bash"); } catch { return false; }
}

/** `rtk hook <agent>`, with rtk named bare, by path or quoted. */
const RTK_HOOK = /(?:^|[\s/"'])rtk["']?\s+hook\b/;

/** The commands of rtk's hooks among PostToolUse entries that Claude Code runs on Bash output. */
export function rtkBashPostToolUseCommands(entries: unknown): string[] {
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    const { matcher, hooks } = (entry ?? {}) as { matcher?: unknown; hooks?: unknown };
    if (!matcherCoversBash(matcher) || !Array.isArray(hooks)) return [];
    return hooks
      .map((h) => (h as { command?: unknown } | null)?.command)
      .filter((c): c is string => typeof c === "string" && RTK_HOOK.test(c));
  });
}

/** Runs rtk's first such hook on a Bash output rtk did not run, from `cwd` so project pipelines apply. */
export async function checkRtkOverlap(
  postToolUse: unknown, cwd = process.cwd(), run: HookRunner = runHookCommand,
): Promise<RtkOverlap> {
  const command = rtkBashPostToolUseCommands(postToolUse)[0];
  if (command === undefined) return { kind: "none" };
  const dir = mkdtempSync(join(tmpdir(), "mcp-recall-rtk-check-"));
  try {
    // rtk's tracking and recall stores; neither may see this synthetic call.
    const env = { RTK_DB_PATH: join(dir, "rtk.db"), RTK_RECALL_DB: join(dir, "recall.db") };
    const result = await run(command, selfTestPayload(cwd, syntheticGitLog()), cwd, env);
    if (result === "timeout") return { kind: "unknown", command, reason: "rtk's hook did not finish" };
    // sh's "command not found": rtk is gone, so its hook rewrites nothing in Claude Code either.
    if (result.code === 127) return { kind: "none" };
    if (result.code !== 0) return { kind: "unknown", command, reason: `rtk's hook exited with code ${result.code}` };
    return deliveredText(result.stdout) === null ? { kind: "none" } : { kind: "overlap", command };
  } catch (e) {
    return { kind: "unknown", command, reason: `could not run rtk's hook: ${e instanceof Error ? e.message : String(e)}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Status lines for a finding, or none when rtk leaves Bash output to mcp-recall. */
export function formatRtkOverlap(r: RtkOverlap): string[] {
  if (r.kind === "none") return [];
  const fix = "add [override.term-default] enabled = false to rtk's pipeline.toml; see docs/install.md#running-alongside-rtk";
  if (r.kind === "overlap") {
    return [
      "rtk: its PostToolUse hook also rewrites Bash output, so Claude gets whichever summary finishes last",
      `→ To leave Bash output to mcp-recall, ${fix}`,
    ];
  }
  return [
    `rtk: could not tell whether its PostToolUse hook rewrites Bash output (${r.reason})`,
    `→ If it does, ${fix}`,
  ];
}
