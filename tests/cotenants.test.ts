import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import os, { tmpdir } from "os";
import { join } from "path";
import {
  canReplaceOutput, commandFiles, coveredByMatcher, enabledPlugins, findOtherHooks, formatOtherHooks, MAX_PLUGIN_FILES, matcherCovers, otherPostToolUseHooks, pluginPostToolUse,
} from "../src/install/cotenants";
import { statusCommand, type RecallLaunch } from "../src/install/index";

// Other PostToolUse hooks on the output recall summarizes race it: Claude Code
// keeps whichever replacement finishes last (#517). status lists them (#521).

const entry = (matcher: string | undefined, ...commands: string[]) =>
  ({ ...(matcher === undefined ? {} : { matcher }), hooks: commands.map((command) => ({ type: "command", command })) });
const none = () => false;

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "recall-cotenants-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function plugin(name: string, files: Record<string, unknown>): string {
  const root = join(dir, "plugins", name);
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), JSON.stringify(body));
  }
  return root;
}

describe("matcherCovers / coveredByMatcher", () => {
  it("follows Claude Code's matcher rules", () => {
    expect(matcherCovers("Edit, Bash", "Bash")).toBe(true);
    expect(matcherCovers("Bashful", "Bash")).toBe(false);
    expect(matcherCovers("^B", "Bash")).toBe(true);
  });

  it("names what of ours each matcher covers", () => {
    expect(coveredByMatcher(undefined)).toEqual(["Bash", "MCP"]);
    expect(coveredByMatcher("*")).toEqual(["Bash", "MCP"]);
    expect(coveredByMatcher("Bash|Read")).toEqual(["Bash"]);
    expect(coveredByMatcher("^(Bash|Read|mcp__.*)$")).toEqual(["Bash", "MCP"]);
    // One server's tools still overlap whenever that server is in use.
    expect(coveredByMatcher("mcp__github__.*")).toEqual(["MCP"]);
    // An exact-name matcher like this matches no tool at all (hooks docs).
    expect(coveredByMatcher("mcp__github")).toEqual([]);
    // But an exact list naming one MCP tool covers that tool.
    expect(coveredByMatcher("Edit|mcp__github__create_issue")).toEqual(["MCP"]);
    expect(coveredByMatcher("Edit|Write")).toEqual([]);
  });
});

describe("otherPostToolUseHooks", () => {
  it("lists command hooks on Bash or MCP output, less those skipped", () => {
    const entries = [
      entry("mcp__.*|Bash", "/opt/recall post-tool-use", "notify-send done"),
      entry("Edit|Write", "prettier --write"),
      entry("Bash", "rtk hook claude"),
    ];
    const skip = (c: string) => c.startsWith("/opt/recall") || c.startsWith("rtk ");
    expect(otherPostToolUseHooks(entries, "settings.json", skip))
      .toEqual([{ source: "settings.json", command: "notify-send done", covers: ["Bash", "MCP"] }]);
  });

  it("names an http hook by its URL, since it can return a replacement too", () => {
    const entries = [{ matcher: "Bash", hooks: [{ type: "http", url: "http://localhost:9/hook" }] }];
    expect(otherPostToolUseHooks(entries, "s", none))
      .toEqual([{ source: "s", command: "http://localhost:9/hook", covers: ["Bash"] }]);
  });

  it("tolerates entries of the wrong shape", () => {
    expect(otherPostToolUseHooks(undefined, "s", none)).toEqual([]);
    expect(otherPostToolUseHooks([null, { hooks: "x" }, { hooks: [null, {}] }], "s", none)).toEqual([]);
  });
});

describe("pluginPostToolUse", () => {
  it("merges hooks/hooks.json with every form of plugin.json's hooks field", async () => {
    const root = plugin("p", {
      "hooks/hooks.json": { hooks: { PostToolUse: [entry("Bash", "default")] } },
      "config/extra.json": { hooks: { PostToolUse: [entry("mcp__.*", "from-path")] } },
      ".claude-plugin/plugin.json": {
        hooks: ["./config/extra.json", { PostToolUse: [entry(undefined, "inline")] }],
      },
    });
    const commands = otherPostToolUseHooks(await pluginPostToolUse(root), "p", none).map((h) => h.command);
    expect(commands).toEqual(["default", "from-path", "inline"]);
  });

  it("reads a single path or a single inline object", async () => {
    const byPath = plugin("a", {
      "x.json": { hooks: { PostToolUse: [entry("Bash", "a")] } },
      ".claude-plugin/plugin.json": { hooks: "./x.json" },
    });
    const inline = plugin("b", { ".claude-plugin/plugin.json": { hooks: { PostToolUse: [entry("Bash", "b")] } } });
    expect((await pluginPostToolUse(byPath)).length).toBe(1);
    expect((await pluginPostToolUse(inline)).length).toBe(1);
  });

  it("does not follow a hooks path out of the plugin", async () => {
    writeFileSync(join(dir, "outside.json"), JSON.stringify({ hooks: { PostToolUse: [entry("Bash", "outside")] } }));
    const root = plugin("c", { ".claude-plugin/plugin.json": { hooks: ["./../../outside.json", "../outside.json", join(dir, "outside.json")] } });
    expect(await pluginPostToolUse(root)).toEqual([]);
  });

  it("reads a plugin with no hooks, or broken JSON, as none", async () => {
    expect(await pluginPostToolUse(plugin("d", {}))).toEqual([]);
    const root = plugin("e", {});
    mkdirSync(join(root, "hooks"), { recursive: true });
    writeFileSync(join(root, "hooks", "hooks.json"), "{ not json");
    expect(await pluginPostToolUse(root)).toEqual([]);
  });
});

describe("enabledPlugins", () => {
  const registry = {
    version: 2,
    plugins: {
      "user@m": [{ scope: "user", installPath: "/p/user" }],
      "off@m": [{ scope: "user", installPath: "/p/off" }],
      "here@m": [{ scope: "project", projectPath: "/work/here", installPath: "/p/here" }],
      "there@m": [{ scope: "project", projectPath: "/work/there", installPath: "/p/there" }],
    },
  };

  it("keeps user-scope plugins and this project's, unless disabled", () => {
    expect(enabledPlugins(registry, { enabledPlugins: { "off@m": false } }, "/work/here").map((p) => p.key))
      .toEqual(["user@m", "here@m"]);
  });

  it("reads an unknown registry shape as no plugins", () => {
    expect(enabledPlugins({ plugins: "x" }, {}, "/")).toEqual([]);
    expect(enabledPlugins({}, {}, "/")).toEqual([]);
  });
});

/** A hook script under `dir` that does, or does not, print a replacement. */
function script(name: string, replaces: boolean): string {
  const file = join(dir, name);
  writeFileSync(file, replaces
    ? `#!/bin/sh\necho '{"hookSpecificOutput":{"updatedToolOutput":"x"}}'\n`
    : `#!/bin/sh\necho '{"hookSpecificOutput":{"additionalContext":"x"}}'\n`, { mode: 0o755 });
  return file;
}

describe("canReplaceOutput", () => {
  it("is yes when a file the hook runs holds a replacement field, either name", async () => {
    expect(await canReplaceOutput(`${script("a.sh", true)} --flag`)).toBe("yes");
    const legacy = join(dir, "legacy.py");
    writeFileSync(legacy, `print('{"updatedMCPToolOutput": "x"}')`);
    expect(await canReplaceOutput(`python3 '${legacy}'`)).toBe("yes");
  });

  it("is no when every file it names was read and none does", async () => {
    expect(await canReplaceOutput(script("logger.sh", false))).toBe("no");
  });

  it("is unknown when it names no file it can read", async () => {
    expect(await canReplaceOutput("npx some-hook-package")).toBe("unknown");
    expect(await canReplaceOutput("/gone/hook post-tool-use")).toBe("unknown");
  });

  it("judges a plugin's hook by every script in the plugin", async () => {
    const root = plugin("split", { "lib/out.json": { note: "updatedToolOutput is built here" } });
    writeFileSync(join(root, "hook.mjs"), `import "./lib/emit.mjs";\n`);
    expect(await canReplaceOutput('node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"', root)).toBe("yes");
    const quiet = plugin("quiet", {});
    mkdirSync(quiet, { recursive: true });
    writeFileSync(join(quiet, "hook.mjs"), `console.log("{}")\n`);
    expect(await canReplaceOutput('node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"', quiet)).toBe("no");
    // The command runs something outside the plugin, so clean plugin files prove nothing.
    expect(await canReplaceOutput("npx some-hook-package", quiet)).toBe("unknown");
  });

  it("is unknown when a clean file hands off to a program it does not hold", async () => {
    const wrap = join(dir, "wrap.sh");
    writeFileSync(wrap, `#!/bin/sh\nexec npx some-hook-package\n`);
    expect(await canReplaceOutput(`bash ${wrap}`)).toBe("unknown");
    const helper = join(dir, "calls-python.sh");
    writeFileSync(helper, `#!/bin/sh\nprintf '%s' "$1" | python3 -I helper.py\n`);
    expect(await canReplaceOutput(helper)).toBe("unknown");
    // A clean file chained to a program on PATH: the program is the hook too.
    const clean = script("chained.sh", false);
    expect(await canReplaceOutput(clean)).toBe("no");
    expect(await canReplaceOutput(`${clean} && ctx hook`)).toBe("unknown");
    expect(await canReplaceOutput(`${clean} | ctx hook`)).toBe("unknown");
  });

  it("is no for a compiled program without the field, whatever its runtime names", async () => {
    const bin = join(dir, "hook-bin");
    writeFileSync(bin, Buffer.concat([Buffer.from("\x7fELF\0"), Buffer.from("std::process::spawn exec")]));
    expect(await canReplaceOutput(bin)).toBe("no");
  });

  it("is unknown when a file it names cannot be read whole", async () => {
    const notAFile = join(dir, "a-directory");
    mkdirSync(notAFile, { recursive: true });
    expect(await canReplaceOutput(`${script("clean.sh", false)} ${notAFile}`)).toBe("unknown");
  });

  it("is unknown when a plugin holds code that is not read", async () => {
    const withDeps = plugin("deps", { "node_modules/x/index.json": {} });
    writeFileSync(join(withDeps, "hook.mjs"), `console.log("{}")\n`);
    expect(await canReplaceOutput('node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"', withDeps)).toBe("unknown");
    const big = plugin("big", {});
    mkdirSync(big, { recursive: true });
    writeFileSync(join(big, "hook.mjs"), `console.log("{}")\n`);
    expect(await canReplaceOutput('node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"', big)).toBe("no");
    for (let i = 0; i < MAX_PLUGIN_FILES; i++) writeFileSync(join(big, `f${i}.json`), "{}");
    expect(await canReplaceOutput('node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"', big)).toBe("unknown");
  });

  it("expands $HOME and ~ in the command", () => {
    const home = os.homedir();
    expect(commandFiles("$HOME ~/ ${HOME}")).toEqual([home, home, home]);
  });
});

describe("findOtherHooks", () => {
  it("finds a plugin's hook as well as one in settings, and never recall's own plugin", async () => {
    const other = plugin("ctx", { "hooks/hooks.json": { hooks: { PostToolUse: [entry("^(Bash|mcp__.*)$", 'node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"')] } } });
    writeFileSync(join(other, "hook.mjs"), `const field = "updatedToolOutput";\n`);
    const ours = plugin("recall", { "hooks/hooks.json": { hooks: { PostToolUse: [entry("mcp__.*|Bash", "recall post-tool-use")] } } });
    const registry = { plugins: { "ctx@m": [{ scope: "user", installPath: other }], "mcp-recall@m": [{ scope: "user", installPath: ours }] } };
    const found = await findOtherHooks([entry("Bash", "logger")], "~/.claude/settings.json", registry, {}, none, "/");
    expect(found).toEqual([
      { source: "~/.claude/settings.json", command: "logger", covers: ["Bash"], replaces: "unknown" },
      { source: "plugin ctx@m", command: 'node "${CLAUDE_PLUGIN_ROOT}/hook.mjs"', covers: ["Bash", "MCP"], replaces: "yes" },
    ]);
  });

  it("leaves out a hook whose files show it cannot replace output", async () => {
    const found = await findOtherHooks([entry("Bash", script("ctx.sh", false))], "s", {}, {}, none, "/");
    expect(found).toEqual([]);
  });
});

describe("formatOtherHooks", () => {
  it("prints nothing when there are none", () => {
    expect(formatOtherHooks([])).toEqual([]);
  });

  it("names each hook, what it does to output, and the race", () => {
    const out = formatOtherHooks([
      { source: "plugin ctx@m", command: "x".repeat(80), covers: ["Bash", "MCP"], replaces: "yes" },
      { source: "s", command: "npx hook", covers: ["Bash"], replaces: "unknown" },
    ]).join("\n");
    expect(out).toContain("plugin ctx@m: " + "x".repeat(57) + "... (Bash, MCP; replaces output)");
    expect(out).toContain("s: npx hook (Bash; could not tell whether it replaces output)");
    expect(out).toContain("whichever summary finishes last");
  });
});

describe("status lists other hooks", () => {
  it("names a plugin's PostToolUse hook on Bash and MCP output", async () => {
    const other = plugin("ctx", { "hooks/hooks.json": { hooks: { PostToolUse: [entry("^(Bash|mcp__.*)$", 'node "${CLAUDE_PLUGIN_ROOT}/ctx.mjs"')] } } });
    writeFileSync(join(other, "ctx.mjs"), `out({ updatedToolOutput: s });\n`);
    const pluginsPath = join(dir, "installed_plugins.json");
    writeFileSync(pluginsPath, JSON.stringify({ version: 2, plugins: { "ctx@m": [{ scope: "user", installPath: other }] } }));
    const settingsPath = join(dir, "settings.json");
    writeFileSync(settingsPath, "{}");
    const launch: RecallLaunch = { cli: "/opt/recall", server: { type: "stdio", command: "/opt/recall", args: ["serve"] }, artifacts: [] };
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      await statusCommand({
        claudeJsonPath: join(dir, "claude.json"), settingsPath, claudeMdPath: join(dir, "CLAUDE.md"), pluginsPath,
        piDir: join(dir, "pi"), opencodeDir: join(dir, "oc"), launch,
        selfTest: async () => ({ ok: false, reason: "not under test" }), rtkCheck: async () => ({ kind: "none" }),
      });
      const out = log.mock.calls.flat().join("\n").replace(/\x1b\[[0-9;]*m/g, "");
      expect(out).toContain("! Other PostToolUse hooks run on output mcp-recall summarizes (1):");
      expect(out).toContain('plugin ctx@m: node "${CLAUDE_PLUGIN_ROOT}/ctx.mjs" (Bash, MCP; replaces output)');
    } finally {
      log.mockRestore();
    }
  });
});
