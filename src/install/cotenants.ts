/**
 * `mcp-recall status`: other PostToolUse hooks that run on the output ours does (#521).
 *
 * Claude Code runs every matching PostToolUse hook in parallel on the original
 * output and keeps the replacement of whichever finishes last (#517). Any other
 * hook whose matcher covers Bash or an MCP tool may therefore replace our
 * summary, or have its own replaced. Several popular tools do this, and some
 * install as plugins, whose hooks are not in settings.json.
 *
 * These hooks are listed, never run: unlike rtk's (rtk-overlap.ts), their side
 * effects are unknown. Their files are searched instead for the field a hook
 * prints to replace output (canReplaceOutput): a hook without it is left out,
 * and one that could not be read is named as such.
 */
import { existsSync } from "fs";
import { readdir, readFile, stat } from "fs/promises";
import os from "os";
import path from "path";
// A function declaration, used only when status runs, so the import cycle with index.ts is safe.
import { shellWords } from "./index";

/** Claude Code's matcher rules (hooks docs, "Matcher patterns") for one tool name. */
export function matcherCovers(matcher: unknown, tool: string): boolean {
  if (matcher === undefined || matcher === "" || matcher === "*") return true;
  if (typeof matcher !== "string") return false;
  if (/^[A-Za-z0-9_\-\s,|]*$/.test(matcher)) {
    return matcher.split(/[|,]/).some((name) => name.trim() === tool);
  }
  try { return new RegExp(matcher).test(tool); } catch { return false; }
}

/**
 * What of ours a matcher covers. MCP tools cannot be listed here, so a regex
 * matcher that names `mcp__` counts, as well as one matching any MCP tool name.
 */
export function coveredByMatcher(matcher: unknown): Array<"Bash" | "MCP"> {
  const covers: Array<"Bash" | "MCP"> = [];
  if (matcherCovers(matcher, "Bash")) covers.push("Bash");
  const regexNamingMcp = typeof matcher === "string" && /[^A-Za-z0-9_\-\s,|]/.test(matcher) && matcher.includes("mcp__");
  if (matcherCovers(matcher, "mcp__any_server__any_tool") || regexNamingMcp) covers.push("MCP");
  return covers;
}

export interface OtherHook {
  /** Where it is registered: a settings file, or `plugin <name@marketplace>`. */
  source: string;
  command: string;
  covers: Array<"Bash" | "MCP">;
  /** Whether its files can replace output; see {@link canReplaceOutput}. */
  replaces?: Replaces;
}

/**
 * Whether a hook can replace output: `yes` when its files contain a field name
 * Claude Code takes a replacement from, `no` when every file it runs was read
 * and none does, `unknown` when none could be read (an interpreter alone, a
 * package runner, a missing file). A hook must print the field to replace
 * output, so its program holds the name, unless it builds it at run time.
 */
export type Replaces = "yes" | "no" | "unknown";

const REPLACE_FIELDS = [Buffer.from("updatedToolOutput"), Buffer.from("updatedMCPToolOutput")];
/** Larger files are not read: status must stay quick, and a hook this large is rare. */
const MAX_SCAN_BYTES = 64 * 1024 * 1024;

async function containsReplaceField(file: string): Promise<boolean | null> {
  try {
    const st = await stat(file);
    if (!st.isFile() || st.size > MAX_SCAN_BYTES) return null;
    const bytes = await readFile(file);
    return REPLACE_FIELDS.some((f) => bytes.includes(f));
  } catch {
    return null;
  }
}

/**
 * The files a command line names by absolute path, after expanding `~`, `$HOME`
 * and the plugin root. A bare program found on PATH (`node`, `npx`) is not one:
 * it says nothing about what the hook does.
 */
export function commandFiles(command: string, pluginRoot?: string): string[] {
  const expanded = command
    .replace(/\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT\b/g, pluginRoot ?? "$CLAUDE_PLUGIN_ROOT")
    .replace(/\$\{HOME\}|\$HOME\b/g, os.homedir());
  return shellWords(expanded)
    .map((w) => (w.startsWith("~/") ? path.join(os.homedir(), w.slice(2)) : w))
    .filter((w) => path.isAbsolute(w) && existsSync(w));
}

/** {@link Replaces} for a hook; a plugin's hook is judged by every file in the plugin, since its scripts import one another. */
export async function canReplaceOutput(command: string, pluginRoot?: string): Promise<Replaces> {
  const files = commandFiles(command, pluginRoot);
  const scan = pluginRoot ? [...files, ...(await pluginFiles(pluginRoot))] : files;
  let read = false;
  for (const file of scan) {
    const found = await containsReplaceField(file);
    if (found) return "yes";
    if (found === false) read = true;
  }
  return read && files.length > 0 ? "no" : "unknown";
}

/** Script files under a plugin's root, at most a few thousand. */
async function pluginFiles(root: string): Promise<string[]> {
  try {
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && /\.(m?js|cjs|ts|py|sh|json)$/.test(e.name))
      .slice(0, 5000)
      .map((e) => path.join(e.parentPath, e.name));
  } catch {
    return [];
  }
}

/** Command hooks among PostToolUse entries that cover Bash or MCP output, less those `skip` rejects. */
export function otherPostToolUseHooks(entries: unknown, source: string, skip: (command: string) => boolean): OtherHook[] {
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    const { matcher, hooks } = (entry ?? {}) as { matcher?: unknown; hooks?: unknown };
    const covers = coveredByMatcher(matcher);
    if (covers.length === 0 || !Array.isArray(hooks)) return [];
    return hooks
      .map((h) => (h as { command?: unknown } | null)?.command)
      .filter((c): c is string => typeof c === "string" && !skip(c))
      .map((command) => ({ source, command, covers }));
  });
}

async function readJson(file: string): Promise<unknown> {
  try { return JSON.parse(await readFile(file, "utf8")); } catch { return undefined; }
}

/**
 * A plugin's PostToolUse entries: `hooks/hooks.json`, merged with the `hooks`
 * field of `.claude-plugin/plugin.json`, which is a `./` path to a wrapped hooks
 * file, an inline event map, or an array of either (plugins reference).
 */
export async function pluginPostToolUse(installPath: string): Promise<unknown[]> {
  const fromFile = async (rel: string) =>
    ((await readJson(path.join(installPath, rel))) as { hooks?: { PostToolUse?: unknown } } | undefined)?.hooks?.PostToolUse;
  const parts: unknown[] = [await fromFile(path.join("hooks", "hooks.json"))];
  const declared = ((await readJson(path.join(installPath, ".claude-plugin", "plugin.json"))) as { hooks?: unknown } | undefined)?.hooks;
  for (const item of Array.isArray(declared) ? declared : [declared]) {
    if (typeof item === "string") {
      // A path must stay inside the plugin: `./` and no climbing out.
      const rel = path.normalize(item);
      if (item.startsWith("./") && !rel.startsWith("..") && !path.isAbsolute(rel)) parts.push(await fromFile(rel));
    } else if (item && typeof item === "object") {
      parts.push((item as { PostToolUse?: unknown }).PostToolUse);
    }
  }
  return parts.flatMap((p) => (Array.isArray(p) ? p : []));
}

/**
 * Enabled plugins installed for this user, or for `cwd`'s project, from Claude
 * Code's plugin registry. The registry is undocumented, so a shape this does not
 * recognise reads as no plugins (as findPluginInstall does, #456).
 */
export function enabledPlugins(
  registry: Record<string, unknown>, settings: Record<string, unknown>, cwd: string,
): Array<{ key: string; installPath: string }> {
  const plugins = registry["plugins"];
  if (typeof plugins !== "object" || plugins === null) return [];
  const enabled = settings["enabledPlugins"] as Record<string, unknown> | undefined;
  return Object.entries(plugins).flatMap(([key, entries]) => {
    if (!Array.isArray(entries) || enabled?.[key] === false) return [];
    const entry = entries.find((e) =>
      typeof e?.installPath === "string" && (e.scope === "user" || (typeof e.projectPath === "string" && e.projectPath === cwd)));
    return entry ? [{ key, installPath: entry.installPath as string }] : [];
  });
}

/**
 * Every other PostToolUse hook, from user settings and enabled plugins, that
 * covers Bash or MCP output and can, or may, replace it. A hook whose files
 * show it cannot (a logger, a hook that only adds context) is left out.
 */
export async function findOtherHooks(
  settingsEntries: unknown, settingsLabel: string,
  registry: Record<string, unknown>, settings: Record<string, unknown>,
  skip: (command: string) => boolean, cwd = process.cwd(),
): Promise<OtherHook[]> {
  const found: Array<OtherHook & { root?: string }> = otherPostToolUseHooks(settingsEntries, settingsLabel, skip);
  for (const p of enabledPlugins(registry, settings, cwd)) {
    if (p.key.startsWith("mcp-recall@")) continue;
    const hooks = otherPostToolUseHooks(await pluginPostToolUse(p.installPath), `plugin ${p.key}`, skip);
    found.push(...hooks.map((h) => ({ ...h, root: p.installPath })));
  }
  const judged = await Promise.all(found.map(async ({ root, ...h }) => ({ ...h, replaces: await canReplaceOutput(h.command, root) })));
  return judged.filter((h) => h.replaces !== "no");
}

/** Status lines for the hooks found, or none. */
export function formatOtherHooks(hooks: OtherHook[]): string[] {
  if (hooks.length === 0) return [];
  const short = (c: string) => (c.length > 60 ? `${c.slice(0, 57)}...` : c);
  const what = (h: OtherHook) => (h.replaces === "yes" ? "replaces output" : "could not tell whether it replaces output");
  return [
    `Other PostToolUse hooks run on output mcp-recall summarizes (${hooks.length}):`,
    ...hooks.map((h) => `  ${h.source}: ${short(h.command)} (${h.covers.join(", ")}; ${what(h)})`),
    "→ Where two replace the same output, Claude gets whichever summary finishes last; see docs/install.md#running-alongside-other-tools",
  ];
}
