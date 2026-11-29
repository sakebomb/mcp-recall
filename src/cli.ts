/**
 * CLI entrypoint for hook subcommands.
 *
 * Subcommands:
 *   session-start   — record today as an active session day, prune expired entries
 *   post-tool-use   — compress and store MCP tool output, return summary to Claude
 *
 * User-facing commands:
 *   install         — register hooks + MCP server in Claude Code
 *   uninstall       — remove hooks + MCP server
 *   status          — show configuration and health
 *   update          — replace a standalone binary with the latest release's
 *   stats           — what has been summarized and how much it saved
 *   statusline      — one line for Claude Code's statusLine setting
 *   serve           — run the MCP server on stdio (what Claude Code starts)
 *   gc              — reclaim disk from orphaned project databases
 *   discover        — report output routed to fallback handlers (missed savings)
 *   profiles        — manage compression profiles
 *   learn           — generate profiles from your installed MCP servers
 *   completions     — print shell completion script for bash, zsh, or fish
 *   --help, -h      — print this help
 *   --version, -v   — print installed version
 */

import { handleSessionStart } from "./hooks/session-start";
import { handlePostToolUse } from "./hooks/post-tool-use";
import { log } from "./log";
import { join } from "path";

export async function getVersion(): Promise<string> {
  const pkg = await import("../package.json");
  return (pkg as unknown as { version: string }).version;
}

export function printHelp(): void {
  console.log(`
mcp-recall — context compression for Claude Code and pi

Usage: mcp-recall <command> [options]

Commands:
  install              Register hooks + MCP server in Claude Code, and in pi and OpenCode if installed
    --agent NAME       Only these agents: claude, pi, opencode (comma-separated)
    --dry-run          Show what would change; write nothing
  uninstall            Remove hooks + MCP server (--agent NAME, --dry-run)
  status               Show current configuration and health
  update               Replace a standalone binary with the latest release's (checks it first)
  stats                What has been summarized, and how much smaller, by tool
    --all              Every project's store, not just this one
  statusline           One line for Claude Code's statusLine: today's calls and bytes kept out
  serve                Run the MCP server on stdio (Claude Code starts this)
  gc [--force]         Reclaim disk: list/delete orphaned project DBs
    --stale-days N     Legacy DBs (no recorded path) older than N days are candidates (default 90)
    --vacuum           Full-VACUUM surviving DBs to reclaim free pages
  discover             Rank output routed to fallback handlers: where a new handler would pay
    --all              Every project's store, not just this one
    --since YYYY-MM-DD Only output stored on or after this date
    --limit N          Rows to list (default 10)
  profiles <cmd>       Manage compression profiles
    seed [--all]       Install profiles for detected MCPs (--all for entire catalog)
    list               Show installed profiles
    install <id>       Install a specific community profile
    update             Update all community profiles
    remove <id>        Remove a community profile
    available          List community profiles available to install
    info <id>          Show details for a profile (falls back to local data offline)
    feed [path]        Contribute a profile to the community
    check              Detect pattern conflicts
    retrain            Suggest profile improvements from stored data
    test <tool>        Test a profile against real input
  learn                Generate profiles from your installed MCP servers
  import <file>        Restore items from a recall__export JSON dump
  completions <shell>  Print shell completion script (bash, zsh, fish)

Options:
  --help, -h           Show this help
  --version, -v        Show version

Examples:
  mcp-recall install              # first-time setup
  mcp-recall profiles seed        # install profiles for your MCPs
  mcp-recall status               # check everything is working
  mcp-recall completions zsh > ~/.zfunc/_mcp-recall
`);
}

export function completionScript(shell: string): string {
  switch (shell) {
    case "bash":
      return bashCompletion();
    case "zsh":
      return zshCompletion();
    case "fish":
      return fishCompletion();
    default:
      throw new Error(`Unknown shell "${shell}". Supported: bash, zsh, fish`);
  }
}

function bashCompletion(): string {
  return `# mcp-recall bash completions
# Add to your ~/.bashrc or source from /etc/bash_completion.d/mcp-recall

_mcp_recall() {
  local cur prev
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"

  local commands="install uninstall status update stats statusline gc discover profiles learn import completions --help --version"
  local profiles_cmds="list install update remove available info seed feed check retrain test"

  if [[ \${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( \$(compgen -W "\${commands}" -- "\${cur}") )
    return 0
  fi

  if [[ "\${COMP_WORDS[1]}" == "profiles" ]]; then
    if [[ \${COMP_CWORD} -eq 2 ]]; then
      COMPREPLY=( \$(compgen -W "\${profiles_cmds}" -- "\${cur}") )
      return 0
    fi
    if [[ \${COMP_CWORD} -ge 3 ]]; then
      local subcmd="\${COMP_WORDS[2]}"
      if [[ "\$subcmd" == "install" || "\$subcmd" == "remove" || "\$subcmd" == "test" ]]; then
        local profile_ids
        profile_ids="\$(mcp-recall profiles list --machine-readable 2>/dev/null)"
        COMPREPLY=( \$(compgen -W "\${profile_ids}" -- "\${cur}") )
        return 0
      fi
    fi
  fi
}

complete -F _mcp_recall mcp-recall
`;
}

function zshCompletion(): string {
  return `#compdef mcp-recall
# mcp-recall zsh completions
# Add to your fpath, e.g.: mcp-recall completions zsh > ~/.zfunc/_mcp-recall
# Then add to ~/.zshrc: fpath=(~/.zfunc \${fpath}); autoload -Uz compinit && compinit

_mcp_recall_profiles() {
  local state
  _arguments \\
    '1: :->subcommand' \\
    '*:: :->args'

  case \$state in
    subcommand)
      local subcommands=(
        'list:show installed profiles'
        'install:install a community profile by ID'
        'update:update all installed community profiles'
        'remove:remove an installed community profile'
        'available:list community profiles available to install'
        'info:show details for a profile'
        'seed:install profiles for all detected MCPs'
        'feed:contribute a local profile to the community'
        'check:detect pattern conflicts between installed profiles'
        'retrain:suggest profile improvements from stored data'
        'test:test a profile against real input'
      )
      _describe 'subcommand' subcommands
      ;;
    args)
      case \$words[1] in
        install|remove|test)
          local profiles
          profiles=(\${(f)"\$(mcp-recall profiles list --machine-readable 2>/dev/null)"})
          _describe 'profile' profiles
          ;;
        seed)
          _arguments '--all[install every profile in the community catalog]'
          ;;
      esac
      ;;
  esac
}

_mcp_recall() {
  local state
  _arguments \\
    '(-h --help)'{-h,--help}'[show help and exit]' \\
    '(-v --version)'{-v,--version}'[show version and exit]' \\
    '1: :->command' \\
    '*:: :->args'

  case \$state in
    command)
      local commands=(
        'install:register hooks and MCP server in Claude Code'
        'uninstall:remove hooks and MCP server'
        'status:show current configuration and health'
        'update:replace a standalone binary with the latest release'
        'stats:what has been summarized and how much it saved'
        'statusline:one line for the Claude Code status line'
        'gc:reclaim disk from orphaned project databases'
        'discover:rank output routed to fallback handlers'
        'profiles:manage compression profiles'
        'learn:generate profiles from your installed MCP servers'
        'import:restore items from a recall__export JSON dump'
        'completions:print shell completion script (bash, zsh, fish)'
      )
      _describe 'command' commands
      ;;
    args)
      case \$words[1] in
        profiles)
          _mcp_recall_profiles
          ;;
        completions)
          local shells=('bash:generate bash completion script' 'zsh:generate zsh completion script' 'fish:generate fish completion script')
          _describe 'shell' shells
          ;;
      esac
      ;;
  esac
}

_mcp_recall "\$@"
`;
}

function fishCompletion(): string {
  return `# mcp-recall fish completions
# Save to: mcp-recall completions fish > ~/.config/fish/completions/mcp-recall.fish

set -l commands install uninstall status update stats statusline gc discover profiles learn import completions

# Top-level commands
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a install -d "Register hooks and MCP server in Claude Code"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a uninstall -d "Remove hooks and MCP server"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a status -d "Show current configuration and health"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a update -d "Replace a standalone binary with the latest release"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a stats -d "What has been summarized and how much it saved"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a statusline -d "One line for the Claude Code status line"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a gc -d "Reclaim disk from orphaned project databases"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a discover -d "Rank output routed to fallback handlers"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a profiles -d "Manage compression profiles"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a learn -d "Generate profiles from your installed MCP servers"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a import -d "Restore items from a recall__export JSON dump"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -a completions -d "Print shell completion script"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -s h -l help -d "Show help and exit"
complete -c mcp-recall -f -n "not __fish_seen_subcommand_from \$commands" \\
  -s v -l version -d "Show version and exit"

# completions subcommand — shell argument
complete -c mcp-recall -f -n "__fish_seen_subcommand_from completions" \\
  -a "bash zsh fish"

# profiles subcommands
set -l profile_cmds list install update remove available info seed feed check retrain test

complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a list -d "Show installed profiles"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a install -d "Install a community profile by ID"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a update -d "Update all installed community profiles"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a remove -d "Remove an installed community profile"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a available -d "List community profiles available to install"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a info -d "Show details for a profile"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a seed -d "Install profiles for all detected MCPs"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a feed -d "Contribute a local profile to the community"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a check -d "Detect pattern conflicts between installed profiles"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a retrain -d "Suggest profile improvements from stored data"
complete -c mcp-recall -f -n "__fish_seen_subcommand_from profiles; and not __fish_seen_subcommand_from \$profile_cmds" \\
  -a test -d "Test a profile against real input"

# Dynamic profile IDs for install / remove / test
complete -c mcp-recall -f \\
  -n "__fish_seen_subcommand_from profiles; and __fish_seen_subcommand_from install remove test" \\
  -a "(mcp-recall profiles list --machine-readable 2>/dev/null)"

# profiles seed --all flag
complete -c mcp-recall -n "__fish_seen_subcommand_from profiles; and __fish_seen_subcommand_from seed" \\
  -l all -d "Install every profile in the community catalog"
`;
}

const subcommand = process.argv[2];

/** Exported for the standalone binary's entry, which imports this module (#361). */
export async function main(): Promise<void> {
  // Flags that work anywhere in argv
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printHelp();
    process.exit(0);
  }

  if (process.argv.includes("--version") || process.argv.includes("-v")) {
    console.log(await getVersion());
    process.exit(0);
  }

  // No subcommand → show help
  if (!subcommand) {
    printHelp();
    process.exit(0);
  }

  // User-facing commands — do not read stdin (not hook handlers). Each is imported
  // where it runs, so the hook never loads them or the zod schemas they build (#416).
  if (subcommand === "completions") {
    const shell = process.argv[3];
    if (!shell) {
      console.error("Usage: mcp-recall completions <bash|zsh|fish>");
      process.exit(1);
    }
    try {
      process.stdout.write(completionScript(shell));
    } catch (err) {
      console.error(`${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
    process.exit(0);
  }

  if (subcommand === "profiles") {
    const { handleProfilesCommand } = await import("./profiles/commands");
    await handleProfilesCommand(process.argv.slice(3));
    process.exit(0);
  }

  if (subcommand === "learn") {
    const { handleLearnCommand } = await import("./learn/index");
    await handleLearnCommand(process.argv.slice(3));
    process.exit(0);
  }

  if (subcommand === "import") {
    const { handleImportCommand } = await import("./import/index");
    await handleImportCommand(process.argv.slice(3));
    process.exit(0);
  }

  if (subcommand === "install" || subcommand === "uninstall") {
    const { installCommand, uninstallCommand, parseAgents, AGENTS } = await import("./install/index");
    const agents = parseAgents(process.argv.slice(3));
    if (agents === null) {
      console.error(`--agent takes ${AGENTS.join(", ")} (comma-separated for more than one)`);
      process.exit(1);
    }
    const dryRun = process.argv.includes("--dry-run");
    if (subcommand === "install") {
      await installCommand({ dryRun, agents });
    } else {
      await uninstallCommand({ dryRun, agents });
    }
    process.exit(0);
  }

  if (subcommand === "status") {
    const { statusCommand } = await import("./install/index");
    await statusCommand();
    process.exit(0);
  }

  if (subcommand === "update") {
    const { updateCommand, UpdateError } = await import("./update/index");
    try {
      await updateCommand(await getVersion());
    } catch (err) {
      if (!(err instanceof UpdateError)) throw err;
      console.error(`mcp-recall update: ${err.message}`);
      process.exit(1);
    }
    process.exit(0);
  }

  if (subcommand === "stats") {
    const { statsCommand } = await import("./stats/index");
    statsCommand({ all: process.argv.includes("--all") });
    process.exit(0);
  }

  // Claude Code runs this on every status refresh with the session as JSON on
  // stdin. Always exit 0: a non-zero exit blanks the user's whole status line.
  if (subcommand === "statusline") {
    const { statuslineCommand } = await import("./stats/statusline");
    try {
      await statuslineCommand();
    } catch { /* print nothing: the user's other status segments must survive */ }
    process.exit(0);
  }

  if (subcommand === "discover") {
    const { discoverCommand, parseSince } = await import("./discover/index");
    const sinceIdx = process.argv.indexOf("--since");
    let since: number | undefined;
    if (sinceIdx !== -1) {
      const parsed = parseSince(process.argv[sinceIdx + 1] ?? "");
      if (parsed === null) {
        console.error("--since must be a date, YYYY-MM-DD");
        process.exit(1);
      }
      since = parsed;
    }
    const limitIdx = process.argv.indexOf("--limit");
    const limit = limitIdx !== -1 ? Number(process.argv[limitIdx + 1]) : undefined;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) {
      console.error("--limit must be a positive integer");
      process.exit(1);
    }
    discoverCommand({ all: process.argv.includes("--all"), since, limit });
    process.exit(0);
  }

  // The MCP server on stdio, which a standalone binary registers (#361). It runs
  // until stdin closes, so no exit here. Imported by path, not a literal, so the
  // bundled dist/cli.js leaves the server out: inlining it added ~7 ms to every
  // hook call. The binary imports the server itself (src/binary.ts).
  if (subcommand === "serve") {
    await import(join(import.meta.dir, import.meta.path.endsWith(".js") ? "server.js" : "server.ts"));
    return;
  }

  if (subcommand === "gc") {
    const { gcCommand } = await import("./gc/index");
    const staleIdx = process.argv.indexOf("--stale-days");
    const staleDays =
      staleIdx !== -1 && process.argv[staleIdx + 1]
        ? Number(process.argv[staleIdx + 1])
        : undefined;
    if (staleDays !== undefined && (!Number.isFinite(staleDays) || staleDays < 1)) {
      console.error("--stale-days must be a positive number");
      process.exit(1);
    }
    gcCommand({
      dryRun: !process.argv.includes("--force"),
      vacuum: process.argv.includes("--vacuum"),
      staleDays,
    });
    process.exit(0);
  }

  const raw = await Bun.stdin.text();

  try {
    switch (subcommand) {
      case "session-start":
        handleSessionStart(raw);
        process.stdout.write(JSON.stringify({ suppressOutput: true }) + "\n");
        break;
      case "post-tool-use": {
        const result = handlePostToolUse(raw);
        process.stdout.write(JSON.stringify(result) + "\n");
        break;
      }
      default:
        log.error(`unknown subcommand: ${subcommand}`);
        process.exit(1);
    }
  } catch (err) {
    // Fail open — a recall error must never break Claude's workflow
    log.debug(`STACK: ${err instanceof Error ? err.stack : String(err)}`);
    log.error(`error in ${subcommand}: ${err}`);
    process.stdout.write("{}\n");
    process.exit(0);
  }
}

if (import.meta.main) {
  main();
}
