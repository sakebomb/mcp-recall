# Install and update

The README's [Quick start](../README.md#quick-start) is the short path. This page covers every install method, what to do after installing, updating, and uninstalling.

## Prerequisites

- [Claude Code](https://claude.ai/claude-code) installed
- [Bun](https://bun.sh) installed — `curl -fsSL https://bun.sh/install | bash` (not needed for the standalone binary, Option D)

## Option A — npm (recommended)

```bash
bun add -g mcp-recall    # or: npm i -g mcp-recall
mcp-recall install       # register hooks + MCP server in Claude Code
```

Install globally, not through `npx`, `bunx` or `pnpm dlx`. `mcp-recall install` registers the path of the copy it runs from, and a package runner's copy lives in a cache that can be cleared, which would leave Claude Code pointing at files that are gone. So `install` refuses to run from one and says to install globally ([#455](https://github.com/sakebomb/mcp-recall/issues/455)).

`mcp-recall install` writes the MCP server entry and hooks to `~/.claude.json` and `~/.claude/settings.json`, and adds a short [instruction block](#claude-instructions) to `~/.claude/CLAUDE.md` so Claude knows how to use the recall tools. It's idempotent — safe to re-run after updates. `mcp-recall install --dry-run` prints what it would write and writes nothing; `uninstall --dry-run` does the same for removal.

With `CLAUDE_CONFIG_DIR` set, Claude Code keeps all of these files in that directory, `.claude.json` included, and so do `install`, `uninstall`, `status`, `learn` and `profiles seed`. To use mcp-recall in a second Claude Code config, run install once with that config's `CLAUDE_CONFIG_DIR`: `CLAUDE_CONFIG_DIR=~/.claude-work mcp-recall install`. `status` prints the files it checked.

## Option B — Claude Code plugin marketplace

```bash
claude plugin marketplace add sakebomb/mcp-recall
claude plugin install mcp-recall@mcp-recall
```

Both hooks and the MCP server register automatically; restart Claude Code once to load them. Two things differ from Option A:

- The plugin does not write the [Claude instructions](#claude-instructions) block. Paste it into `~/.claude/CLAUDE.md` yourself.
- The plugin puts no `mcp-recall` command on your `PATH`. Run the CLI steps in [After installing](#after-installing) through `bunx` instead: `bunx mcp-recall status` reports the plugin as the install, and `bunx mcp-recall profiles seed` installs profiles. Don't add Option A on top: it writes its own server entry and hooks beside the plugin's, so mcp-recall would be registered twice, and `status` says so ([#456](https://github.com/sakebomb/mcp-recall/issues/456)).

To check a plugin install, run `/mcp` in Claude Code: the mcp-recall plugin's `recall` server should show as connected.

## Option C — from source

```bash
git clone https://github.com/sakebomb/mcp-recall
cd mcp-recall
bun install
bun run build
./bin/recall install
```

The `mcp-recall` binary is not on PATH for source installs. Add an alias so the CLI works everywhere:

```bash
echo 'alias mcp-recall="bun /path/to/mcp-recall/plugins/mcp-recall/dist/cli.js"' >> ~/.zshrc
source ~/.zshrc
```

Or symlink the clone's `bin/recall`, which follows the link back to the clone:

```bash
mkdir -p ~/.local/bin
ln -sf /path/to/mcp-recall/bin/recall ~/.local/bin/mcp-recall
```

Link `bin/recall`, not `dist/cli.js`: the bundle is not executable and has no `#!` line, so a link to it fails with "Permission denied".

## Option D — standalone binary (no Bun)

One file runs the CLI, both hooks and the MCP server (`mcp-recall serve`), with no Bun or Node installed. On Linux or macOS, one command installs it:

```bash
curl -fsSL https://github.com/sakebomb/mcp-recall/releases/latest/download/install.sh | sh
```

The script is short, so [read it](../install.sh) first if you like. It picks the binary for your OS and CPU and downloads it with the release's `SHA256SUMS`. It refuses to install on a checksum mismatch. When [`gh`](https://cli.github.com) is installed and logged in, it also checks the binary's attestation ([Verifying a download](#verifying-a-download)). Then it installs the binary as `~/.local/bin/mcp-recall` and runs `mcp-recall install`. To install somewhere else, set `RECALL_INSTALL_DIR`. Later, [`mcp-recall update`](#option-d--standalone-binary) upgrades the binary in place.

Releases after 1.17.0 attach a binary for each platform and a `SHA256SUMS`. To install one by hand, or on Windows:

| Platform | File |
|---|---|
| Linux x64 / arm64 | `mcp-recall-linux-x64`, `mcp-recall-linux-arm64` |
| macOS Apple silicon / Intel | `mcp-recall-darwin-arm64`, `mcp-recall-darwin-x64` |
| Windows x64 | `mcp-recall-windows-x64.exe` |

```bash
F=mcp-recall-linux-x64   # pick yours from the table
curl -fLO https://github.com/sakebomb/mcp-recall/releases/latest/download/$F
curl -fLO https://github.com/sakebomb/mcp-recall/releases/latest/download/SHA256SUMS
grep " $F\$" SHA256SUMS | sha256sum -c       # macOS: … | shasum -a 256 -c
mkdir -p ~/.local/bin                        # absent on a default macOS account
install -m 755 $F ~/.local/bin/mcp-recall
~/.local/bin/mcp-recall install              # registers the binary itself as hooks and server
```

The hooks and server use the binary's full path, so they work without `~/.local/bin` on your `PATH`. Add it to `PATH` only to type `mcp-recall` yourself.

To build one from source instead: `bun run build:binary` (this platform) or `bun run build:binary --all`, into `dist/bin/`.

### Verifying a download

A checksum match proves the download is complete and not corrupt. It does not prove where the binary came from, since the binary and `SHA256SUMS` sit side by side on the same release page. Two checks prove that:

- **The release signature.** From 1.24.0, each release's `SHA256SUMS` carries a [minisign](https://jedisct1.github.io/minisign/) signature, `SHA256SUMS.minisig`, made with the maintainer's release key for that tag. `mcp-recall update` checks it every time, with the public key built into the binary you already have, and needs no other tool. Replacing the release files is therefore not enough to get a different binary past `update`. `install.sh` checks it when `minisign` is installed; since `install.sh` is itself a release file, that guards a first install only when the script came from somewhere else, such as the repository at the release's tag.
- **The attestation.** Releases that ship `install.sh` also carry a signed record from GitHub that the file was built by this repository's `publish.yml` from that release's tag. `install.sh` and `mcp-recall update` check it whenever `gh` is installed and logged in.

Both tools say plainly which checks they could not run. **A first install through the one-liner, with neither `gh` nor `minisign`, gets the checksum only**, and is as safe as HTTPS to GitHub, as with any `curl | sh`. Both also require the binary to report the release's own version, and the signature names the tag, so a genuine older release cannot be passed off as a newer one. To check a download yourself:

```bash
minisign -Vm SHA256SUMS -P "$(curl -fsSL https://raw.githubusercontent.com/sakebomb/mcp-recall/vX.Y.Z/install.sh | sed -n 's/^RELEASE_PUBLIC_KEY=//p')"
gh attestation verify mcp-recall-linux-x64 --repo sakebomb/mcp-recall \
  --cert-identity https://github.com/sakebomb/mcp-recall/.github/workflows/publish.yml@refs/tags/vX.Y.Z
```

The first prints the trusted comment, which must read `mcp-recall vX.Y.Z SHA256SUMS`; it takes the key from the repository at that tag, not from the release page.

`RECALL_RELEASES_URL` points `install.sh` or `update` at a copy of the releases on this machine, for testing: an `http://localhost` URL, or a `file://` path for `install.sh`. Any other value is refused, since such a copy has no attestation and the checks are skipped: `update` skips the signature, and `install.sh` skips it when the copy has none. The checksum is still enforced, and both print a warning.

### Size and macOS

A binary is 60–95 MB, since it carries the Bun runtime. Its bundled profiles are inside it, and are copied out once per version to `~/.local/share/mcp-recall/bundled-profiles/`. The hooks name the binary's path, so run `mcp-recall install` again if you move it. CI runs every binary on its own OS. The macOS binaries are not notarized: `curl` leaves them runnable, but Gatekeeper blocks one downloaded through a browser until you clear the quarantine flag with `xattr -d com.apple.quarantine ~/.local/bin/mcp-recall`.

## pi

mcp-recall also runs under [pi](https://pi.dev). Install it with Option A, C or D, and `mcp-recall install` sets up pi as well as Claude Code whenever pi's config dir (`~/.pi/agent`, or `$PI_CODING_AGENT_DIR`) exists. `--agent pi` sets up pi alone, even before pi's config dir exists; `--agent claude` skips it. `--agent` takes a comma-separated list (`--agent claude,pi`). With the plugin (Option B), which covers Claude Code only, add pi from a global install with `mcp-recall install --agent pi`, so Claude Code is not registered a second time.

For pi, install writes one folder, `extensions/mcp-recall/` in pi's config dir: an extension and a `launch.json` naming this install of mcp-recall. The extension runs each MCP and bash result through the same hook Claude Code uses and registers the `recall` MCP server, so pi's `mcp.json` is not edited. pi cuts a large result before extensions see it (an MCP result to about 20 KB, bash output to its last 2,000 lines) and saves the whole output to a temp file. mcp-recall stores that whole output, not the cut, unless it is over 20 MB or is not plainly pi's temp file; then it stores the cut.

Restart pi, or run `/reload`, after installing. `mcp-recall status` lists pi below Claude Code. pi has no `CLAUDE.md`, so the [Claude instructions](#claude-instructions) block does not apply; pi's model finds the `recall__*` tools from the `[recall:…]` header and the tools' own descriptions. The session-start hook records the day and prunes expired items, but pi's model does not get the start-of-session snapshot of pinned items and notes; `recall__context()` returns it.

## OpenCode

mcp-recall also runs under [OpenCode](https://opencode.ai). Install it with Option A, C or D, and `mcp-recall install` sets up OpenCode as well whenever OpenCode's config dir (`~/.config/opencode`, or `$XDG_CONFIG_HOME/opencode`) exists. `--agent opencode` sets up OpenCode alone, even before its config dir exists. With the plugin (Option B), add OpenCode from a global install with `mcp-recall install --agent opencode`.

For OpenCode, install writes two files to its plugins dir: `mcp-recall.ts`, a plugin, and `mcp-recall.launch.json`, naming this install of mcp-recall. The plugin runs each MCP and bash result through the same hook Claude Code uses, and registers the `recall` MCP server itself, so your `opencode.json` is not edited; a `recall` server you defined there yourself is left as it is. OpenCode cuts a large bash result before plugins see it and saves the whole output under its data dir; mcp-recall stores that whole output, not the cut. MCP results reach the plugin whole.

Restart OpenCode after installing. `mcp-recall status` lists OpenCode below Claude Code. In OpenCode the recall tools are named `recall_recall__retrieve` and so on. Their `tool` filter accepts OpenCode's tool names (`github_list_issues`, `bash`) as well as the stored ones (`mcp__github__list_issues`, `Bash`). As under pi, the model does not get the start-of-session snapshot, and `opencode run --pure`, which skips plugins, runs without mcp-recall.

## grok

xAI's `grok` CLI reads Claude Code's setup, so installing mcp-recall for Claude Code also installs it for grok: with Option A, C or D it reads the hooks in `~/.claude/settings.json` and the MCP servers in `~/.claude.json`, and with Option B it loads the Claude Code plugin.

grok runs those hooks only in a folder you have trusted. Elsewhere it still lists the `recall` server but skips the hooks, so nothing is compressed. grok asks about trust when you open a folder, your home directory counts as trusted, and `/hooks-trust` or starting grok with `--trust` grants it later. A headless `grok -p` run counts the folder as trusted for these hooks.

`grok inspect`, run in the folder, lists the hooks it loaded, and lists them under "Hook Load Errors" if something is wrong.

grok's tool names and result shapes differ from Claude Code's. The hook translates them before anything else runs, so the denylist and the summaries treat a grok call the same as a Claude Code call. grok cuts a large result to about 20 KB and saves the whole output under `~/.grok/sessions/` (or `$GROK_HOME/sessions/`). mcp-recall stores that whole output, and passes a cut through unchanged if it cannot check the file against it.

Earlier installs registered a hook matcher that grok's regex engine rejects, so grok ran without the PostToolUse hook. Run `mcp-recall install` again to replace it. A marketplace plugin picks up the new matcher when it updates.

## After installing

1. **Restart Claude Code.** The MCP server and hooks register at startup.
2. **Check the install:** `mcp-recall status` should show every check green. Two yellow lines are optional: `detected, not set up` for pi or OpenCode, and `Profiles: none installed`. A yellow `partial / stale` is a fault: follow the fix line status prints under it (`mcp-recall install` for a CLI install, `--agent <name>` for pi or OpenCode, `claude plugin update` or the instructions block for the plugin). Under "Registered launch", status checks that each file the registered entries run exists, and says so when they belong to another install of mcp-recall than the one you ran. With the plugin (Option B), run `bunx mcp-recall status`; it checks the plugin's files instead of the entries `mcp-recall install` writes. The `Self-test` line runs the registered hook on a sample `git log` against a throwaway store; a red cross there means the hook cannot summarize, and [Troubleshooting](troubleshooting.md#self-test-failed-or-stats-show-zero) explains each reason.
3. **Optional: install compression profiles** for the MCP servers you use. Profiles teach mcp-recall how to summarize a specific server's output.

   ```bash
   mcp-recall profiles seed        # profiles for the MCPs detected in ~/.claude.json
   mcp-recall profiles seed --all  # or the full community catalog
   mcp-recall learn                # generate profiles for MCPs the catalog doesn't cover
   ```

   With the plugin, put `bunx` in front: `bunx mcp-recall profiles seed`.

   See the [profiles quickstart](profiles-quickstart.md) for more.

## Claude instructions

`mcp-recall install` writes the following block to `~/.claude/CLAUDE.md`. If you installed via the plugin marketplace, or want it in a project-level `CLAUDE.md`, paste it yourself:

```markdown
<!-- BEGIN mcp-recall -->
## mcp-recall

Session context from previous sessions is automatically injected at startup (pinned items, notes, recent activity). If it was truncated, call `recall__context()` for the full view.

When a tool output was compressed by mcp-recall (you'll see a `[recall:recall_abc123 · …]` line above a summary), call `recall__retrieve({"id": "recall_abc123"})` for the content behind it, or add a `query` to see the parts that match.

Proactively:
- `recall__note("…")` — save important decisions or context worth keeping across sessions
- `recall__pin("recall_abc123")` — protect frequently-needed items from expiry and eviction
- `recall__search("query")` — find stored outputs by content when you don't have an ID
<!-- END mcp-recall -->
```

The `<!-- BEGIN mcp-recall -->` / `<!-- END mcp-recall -->` markers let `mcp-recall install` and `mcp-recall uninstall` manage the block. If you customize the content, keep the markers: updates replace only what is between them.

## Updating

### Option A — npm / bun global install

```bash
bun update -g mcp-recall && mcp-recall install
```

`mcp-recall install` is idempotent — it updates hook paths and the MCP server entry in place without touching your stored data or config.

### Option B — Claude Code plugin marketplace

```bash
claude plugin update mcp-recall@mcp-recall
```

### Option C — from source

```bash
git pull
bun install
bun run build
mcp-recall install   # re-registers hooks with the new binary path
```

### Option D — standalone binary

```bash
mcp-recall update
```

`update` finds the latest release and stops there if you already have it; it never installs an older version. Otherwise it downloads the binary and checks it the way `install.sh` does: the checksum, and the attestation when `gh` is available. It also checks that the new binary runs and reports the release's version. If any check fails, nothing changes. Then it replaces the binary in place and runs `mcp-recall install`. The hook paths stay the same, but install also refreshes the Claude instructions block and the pi and OpenCode files when the new version changed them. Another Claude Code config that registered the same binary runs the new version at once. Run `CLAUDE_CONFIG_DIR=<dir> mcp-recall install` there to refresh its registration as well.

`update` needs to be able to write to the binary's directory. On Windows, a running binary cannot replace itself, so download the new file over the old one, as in [Option D](#option-d--standalone-binary-no-bun) above, then run `mcp-recall install`. Run from an npm, plugin or source install, `update` prints the command for that install instead.

### After updating

Run `mcp-recall status` to confirm the new version is active and hooks are registered correctly. Then update community profiles to pick up any new or revised ones:

```bash
mcp-recall profiles update
```

## Uninstalling

| Installed with | Uninstall |
|---|---|
| Option A — npm / bun | `mcp-recall uninstall && bun remove -g mcp-recall` (or `npm rm -g mcp-recall`) |
| Option B — plugin marketplace | `claude plugin uninstall mcp-recall@mcp-recall`, then delete the [Claude instructions](#claude-instructions) block if you pasted it |
| Option C — from source | `./bin/recall uninstall` from the clone, then delete the clone and any alias or symlink you added |
| Option D — standalone binary | `mcp-recall uninstall`, then delete the binary |

`mcp-recall uninstall` removes the MCP server entry, both hooks and the `CLAUDE.md` block, and pi's extension folder and OpenCode's two plugin files when they are there (`--agent` limits it to the agents you name, `--dry-run` lists what it would remove). Neither it nor `claude plugin uninstall` touches your stored output (`~/.local/share/mcp-recall/`) or your config (`~/.config/mcp-recall/`); delete those folders too to remove everything.

## Running alongside other tools that rewrite output

Other tools can register a PostToolUse hook that also replaces Bash or MCP output, such as context-mode and rtk's optional pipeline. When two hooks both replace one tool call's output, Claude Code runs them in parallel, each on the original output, and Claude gets the replacement from **whichever finishes last**. The other is discarded. Which one that is varies with the output and the machine, so Claude may get either tool's summary from one call to the next.

`mcp-recall status` lists the other PostToolUse hooks whose matcher covers Bash or MCP tools, from your user `settings.json` and from enabled plugins, with where each is registered. It never runs them. Instead it searches the files a hook runs for the field a hook prints to replace output:

- **replaces output**: a file holds the field.
- **could not tell**: no file holds it, but status could not rule the hook out. A file may not have been readable whole, or a script may hand off to another program (`npx`, `node`, `python3`, `exec`), or a plugin may ship code it does not search, such as `node_modules`.
- A hook whose files were all read, with no field and no hand-off, such as a logger, is left out. That is a judgment from its files, not proof: a script that runs another program directly by name can still replace output. If you know a hook rewrites Bash or MCP output, treat it as listed.

Hooks registered in a project's settings or in managed settings are not listed.

To avoid the race, give each kind of output one owner:

- **To leave some output to the other tool**, add it to mcp-recall's denylist. Its output then passes through mcp-recall untouched and is not stored:

  ```toml
  # ~/.config/mcp-recall/config.toml
  [denylist]
  additional = ["Bash"]            # or one server's tools: "mcp__github__*"
  ```

- **To leave it to mcp-recall**, turn off the other tool's output replacement for that kind of output, in its own settings. For rtk, that setting is below.

---

## Running alongside rtk

[rtk](https://github.com/rtk-ai/rtk)'s default hook rewrites a Bash command before it runs (`cat f` → `rtk read f`, `git diff` → `rtk git diff`), so mcp-recall sees rtk's output, not the command's. Checked with rtk 1.3.0:

- **Reads stay reads.** `rtk read`, `rtk recall` and an rtk-run `git diff` are content reads: delivered whole up to 8 KB, body kept above it.
- **rtk's output gets the shell fallback**, never a handler for the raw command. rtk reshapes output (its `grep` prints a sample under its true total), and a parser for the raw shape would report a wrong count. So an rtk-run command is summarized less finely than mcp-recall alone would: a large `rtk git diff` gets a 25-line head (body kept) rather than a per-file summary.
- **rtk's recovery hints survive.** A summary that cuts a line holding `rtk recall <hash>` or `[full diff: rtk … --no-compact]` appends it.
- **Analytics stay per command**: fingerprints read `rtk git diff`, `rtk read`, not `rtk`.

### With rtk's PostToolUse pipeline

rtk's optional `rtk:posthook` pipeline, enabled in its `pipeline.toml`, registers a second PostToolUse hook, on `Bash|Read|Grep|Glob|WebFetch|WebSearch`. It never touches MCP results, and it leaves output of commands rtk ran alone. On any other Bash command, both hooks rewrite the same output:

- Claude Code runs the two hooks in parallel, each on the original output, and Claude gets the replacement from **whichever finishes last**. The other is discarded.
- Which hook finishes last varies with the output and the machine. When rtk's does, Claude sees rtk's cut without the `[recall:…]` header. mcp-recall has still stored the output, and its stats still count the call as summarized.

To leave Bash output to mcp-recall, turn off the pipeline's rule for commands rtk did not run. rtk's other rules (reads, search, web) stay on:

```toml
# rtk's pipeline.toml (~/.config/rtk/pipeline.toml on Linux)
[pipeline]
extends = ["rtk:posthook"]

[override.term-default]
enabled = false
```

`mcp-recall status` checks this: it runs the rtk hook registered in your user `settings.json` on its self-test output, with rtk's stores pointed at a throwaway directory, and warns when rtk rewrites it. An rtk hook registered in a project's settings is not checked.

---

→ [Configuration](configuration.md) · [Tools](tools.md) · [Troubleshooting](troubleshooting.md)
