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
  const text = typeof matcher === "string" ? matcher : "";
  const regexNamingMcp = /[^A-Za-z0-9_\-\s,|]/.test(text) && text.includes("mcp__");
  // An exact list naming one MCP tool (`mcp__github__create_issue`) covers that tool's output.
  const namesMcpTool = /^[A-Za-z0-9_\-\s,|]*$/.test(text) && text.split(/[|,]/).some((n) => /^mcp__.+__.+/.test(n.trim()));
  if (matcherCovers(matcher, "mcp__any_server__any_tool") || regexNamingMcp || namesMcpTool) covers.push("MCP");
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
 * Claude Code takes a replacement from; `no` only when every file it runs was
 * read whole, none holds the field, and none hands off to a program that was
 * not read; `unknown` otherwise. A hook must print the field to replace output,
 * so its program holds the name, unless it builds it at run time. A false `no`
 * hides a real conflict, so every doubt reads as `unknown`.
 */
export type Replaces = "yes" | "no" | "unknown";

const REPLACE_FIELDS = [Buffer.from("updatedToolOutput"), Buffer.from("updatedMCPToolOutput")];
/**
 * Larger files are not read, and leave the answer unknown. Files are read one
 * at a time, and a compiled hook runs to tens of MB (malpack: 19 MB).
 */
const MAX_SCAN_BYTES = 64 * 1024 * 1024;
/**
 * Words of a script that runs another program, whose files were not read: a
 * wrapper that ends in `exec npx some-hook` is that package's hook. A compiled
 * program (one holding a NUL byte) is not searched for them: its own runtime
 * names them whatever it does.
 */
const HANDS_OFF = /\b(npx|bunx|pnpx|uvx|pipx|exec|execFile|execSync|spawn|spawnSync|child_process|subprocess|os\.system|node|python3?|bun|deno|ruby|perl)\b/;

type Scan = "field" | "clean" | "hands-off" | "unread";

async function scanFile(file: string): Promise<Scan> {
  try {
    const st = await stat(file);
    if (!st.isFile() || st.size > MAX_SCAN_BYTES) return "unread";
    const bytes = await readFile(file);
    if (REPLACE_FIELDS.some((f) => bytes.includes(f))) return "field";
    if (bytes.includes(0)) return "clean";
    return HANDS_OFF.test(bytes.toString("utf8")) ? "hands-off" : "clean";
  } catch {
    return "unread";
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
  const plugin = pluginRoot ? await pluginFiles(pluginRoot) : { files: [], complete: true };
  // A command naming no file runs only what was not read (`npx some-hook`), and
  // one that chains programs (`log.sh && ctx hook`) runs others besides its files.
  const chains = /&&|\|\||[;|&`\n]|\$\(/.test(command);
  let sure = files.length > 0 && plugin.complete && !chains;
  for (const file of [...files, ...plugin.files]) {
    const scan = await scanFile(file);
    if (scan === "field") return "yes";
    if (scan !== "clean") sure = false;
  }
  return sure ? "no" : "unknown";
}

const PLUGIN_SCRIPT = /\.(m?js|cjs|mts|cts|ts|py|sh|bash|rb|pl|json)$/;
export const MAX_PLUGIN_FILES = 5000;

/**
 * Script files under a plugin's root, and whether that is all of its code: not
 * when it holds `node_modules` or a link (neither is walked), or more scripts
 * than are read.
 */
async function pluginFiles(root: string): Promise<{ files: string[]; complete: boolean }> {
  const files: string[] = [];
  let complete = true;
  const walk = async (dir: string): Promise<void> => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { complete = false; return; }
    for (const e of entries) {
      if (e.isSymbolicLink() || e.name === "node_modules") complete = false;
      else if (e.isDirectory()) { if (e.name !== ".git") await walk(path.join(dir, e.name)); }
      else if (e.isFile() && PLUGIN_SCRIPT.test(e.name)) {
        if (files.length >= MAX_PLUGIN_FILES) { complete = false; return; }
        files.push(path.join(dir, e.name));
      }
    }
  };
  await walk(root);
  return { files, complete };
}

/** Command hooks among PostToolUse entries that cover Bash or MCP output, less those `skip` rejects. */
export function otherPostToolUseHooks(entries: unknown, source: string, skip: (command: string) => boolean): OtherHook[] {
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    const { matcher, hooks } = (entry ?? {}) as { matcher?: unknown; hooks?: unknown };
    const covers = coveredByMatcher(matcher);
    if (covers.length === 0 || !Array.isArray(hooks)) return [];
    // An http hook can return a replacement too; it is named by its URL.
    return hooks
      .map((h) => { const { command, url } = (h ?? {}) as { command?: unknown; url?: unknown }; return command ?? url; })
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
