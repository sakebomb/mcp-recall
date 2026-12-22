# Changelog

All notable changes to mcp-recall are documented here. Format based on [Keep a Changelog](https://keepachangelog.com/).

---

## [Unreleased]

### Fixed

- **Prose is no longer summarized as a CSV table**
  ([#532](https://github.com/sakebomb/mcp-recall/issues/532)). Output from
  an MCP tool with no handler or profile of its own was treated as CSV when its
  first line had two commas, so a guide or a written answer was cut to its
  first few lines. Most rows must now
  have the first line's column count. Other text gets the general summary,
  which keeps the start, the end and any error lines.
- **JSON lists show more of their items**
  ([#527](https://github.com/sakebomb/mcp-recall/issues/527)). When every item
  has the same simple fields, the summary can state the field names once and
  give each item as a row of values, so more items fit in the same size. It
  does so only when that shows more of the list. Fields named like built-in
  object properties, such as `constructor`, are no longer dropped from lists.

## [1.24.1] — 2026-12-23

### Fixed

- **"Today" is your local date everywhere**
  ([#506](https://github.com/sakebomb/mcp-recall/issues/506)). The session-start
  hook, `recall__session_summary`, `recall__context`, note dates and the item
  dates in tool output now turn over at your midnight, as the call counts and
  status line already did. Before, they used UTC, so between UTC midnight and
  yours (the evening across the Americas) they could name a different day. A
  `recall__session_summary` date now covers that local day, including one that
  daylight saving shortens or lengthens.

## [1.24.0] — 2026-12-09

### Added

- **`mcp-recall status` warns when rtk's PostToolUse hook also rewrites Bash
  output** ([#517](https://github.com/sakebomb/mcp-recall/issues/517)). Claude
  Code runs both hooks in parallel on the original output and keeps whichever
  replacement finishes last, so Claude could get either summary. status runs
  rtk's registered hook on its self-test output, with rtk's stores pointed at
  a throwaway directory, and names the one-line rtk setting that leaves Bash
  output to mcp-recall.
- **Releases sign `SHA256SUMS`, and `mcp-recall update` checks the signature
  with no other tool** ([#513](https://github.com/sakebomb/mcp-recall/issues/513)).
  Each release carries `SHA256SUMS.minisig`, a minisign signature made with the
  maintainer's release key for that tag. `update` checks it with the public key
  built into the binary, so replacing the release files is no longer enough to
  get a different binary past it, with or without `gh`. `install.sh` checks it
  too when `minisign` is installed. A signature for another release is refused.
- **`mcp-recall status` lists other PostToolUse hooks on the same output**
  ([#521](https://github.com/sakebomb/mcp-recall/issues/521)). Any hook whose
  matcher covers Bash or MCP tools, from user `settings.json` or an enabled
  plugin, is named with where it is registered: if it rewrites that output,
  Claude gets whichever summary finishes last. They are listed, not run. The
  install guide says how to give each kind of output one owner, including
  mcp-recall's denylist to hand it to the other tool.

### Changed

- **Running alongside rtk is checked against rtk 1.3.0**, including its
  optional `rtk:posthook` pipeline ([docs/install.md](docs/install.md#running-alongside-rtk)).

## [1.23.0] — 2026-12-03

### Added

- **`mcp-recall stats`** ([#495](https://github.com/sakebomb/mcp-recall/issues/495)).
  Shows what has been summarized and how much smaller, with a table by tool,
  for this project or with `--all` for every store, without asking Claude. The
  totals match `recall__stats`, and stores are opened read-only.
- **Every intercepted call is counted, including those passed through**
  ([#495](https://github.com/sakebomb/mcp-recall/issues/495)). `mcp-recall
  stats` and `recall__stats` now show calls that were too small to summarize,
  reused a cached summary, or were short reads, not only the ones stored. Counts
  go to a `<store>.calls` file beside the store and are folded in on writes
  that already happen, so a call costs no extra database write.
- **`mcp-recall status` runs the hook on a sample output**
  ([#495](https://github.com/sakebomb/mcp-recall/issues/495)). A new
  `Self-test` line runs the registered PostToolUse command on a synthetic
  `git log`, as Claude Code would, against a throwaway store, and prints the
  reduction or why it failed. It gives up after 10 seconds, so a hung hook
  cannot hang `status`.
- **`mcp-recall statusline`** ([#495](https://github.com/sakebomb/mcp-recall/issues/495)).
  One line for Claude Code's status line, such as
  `recall: 2.4MB kept out today · 31 calls`, for the project the session
  started in. It always exits 0 and prints nothing if the store cannot be read,
  so it never blanks the rest of a status line. `install` does not set it up;
  the FAQ gives the settings snippet.
- **`mcp-recall install` says what happens next**
  ([#496](https://github.com/sakebomb/mcp-recall/issues/496)). Install now ends
  with a short note: the store starts empty, large output is summarized from the
  first call, and `stats` and `statusline` show what it has done. It also sorts
  your user-scope MCP servers by whether a handler or profile covers some of
  their tools, or says to expect savings mainly on large Bash output when there
  are none. The check is offline.
- **One-line install and `mcp-recall update` for the standalone binary**
  ([#497](https://github.com/sakebomb/mcp-recall/issues/497)). On Linux and macOS,
  `curl -fsSL https://github.com/sakebomb/mcp-recall/releases/latest/download/install.sh | sh`
  picks the right binary, checks it, installs it to `~/.local/bin` and runs
  `mcp-recall install`. `mcp-recall update` upgrades a binary install in place
  and never downgrades. Both refuse a checksum mismatch, and both refuse a
  binary that does not run or whose version is not the release's. If any
  check fails, nothing changes.
  Run from an npm, plugin or source install, `update` prints the command that
  updates that install.
- **Release binaries carry a build-provenance attestation**
  ([#497](https://github.com/sakebomb/mcp-recall/issues/497)). A checksum only
  catches a corrupt download, since it sits beside the binary on the same page.
  The attestation is a signed record that the file was built by this
  repository's `publish.yml` from the release's tag. `install.sh` and `update`
  check it when `gh` is installed and logged in, and say when they could not.
  `docs/install.md` gives the `gh attestation verify` command. The release job
  that signs and uploads runs no code from the repository.

### Fixed

- **`install`, `status`, `learn` and `profiles seed` honour `CLAUDE_CONFIG_DIR`**
  ([#494](https://github.com/sakebomb/mcp-recall/issues/494)). Claude Code keeps
  its whole config, `.claude.json` included, in `CLAUDE_CONFIG_DIR` when it is
  set, but these commands always wrote to `~/.claude`, so a second config got no
  recall server or hooks. They now use that directory, and `status` names the
  files it actually read.
- **A store opened only by tool calls records its project path**
  ([#488](https://github.com/sakebomb/mcp-recall/issues/488)). Only the
  session-start hook recorded the path, and a subagent working in its own
  worktree fires no `SessionStart`, so its store stayed pathless. Once the
  worktree was deleted, `mcp-recall gc` could not see the store as orphaned and
  listed it as `legacy` until the 90-day staleness rule. The tool hook now
  records the path when the store has none, with the same real-directory check.
  Stores already pathless still age out on the staleness rule.
- **`mcp-recall uninstall --dry-run` no longer uninstalls**
  ([#490](https://github.com/sakebomb/mcp-recall/issues/490)). `install`
  honoured `--dry-run` but `uninstall` ignored it and removed everything. It now
  reports what it would remove and writes nothing, and `--help` lists the flag
  for both commands.
- **`mcp-recall status` no longer shows optional things as failures**
  ([#490](https://github.com/sakebomb/mcp-recall/issues/490)). No profiles is a
  yellow warning, not a red cross. pi or OpenCode present but never set up is
  one yellow `detected, not set up` line naming
  `mcp-recall install --agent <name>`, instead of a red section whose bare
  `mcp-recall install` would also register Claude Code a second time beside a
  plugin install.
- **The install docs match what the commands do**
  ([#492](https://github.com/sakebomb/mcp-recall/issues/492)). The
  from-source symlink pointed at `dist/cli.js`, which is not executable, so the
  command failed with "Permission denied"; it now links `bin/recall`. The
  stale-install check used `--version`, which shows the CLI on `PATH`, not what
  Claude Code runs; it now uses `status`. "Hook not firing" covered only the
  plugin layout. The pi section gives pi's real cut and path, and the docs name
  `--dry-run`, the `--agent` list form, and how a plugin user adds pi or
  OpenCode.
- **A summary of very large Bash output arrives whole**
  ([#499](https://github.com/sakebomb/mcp-recall/issues/499)). When Bash output
  is large enough for Claude Code to save it to a file (about 50 KB), Claude
  Code shows the model only the first 2 KB of the summary, so a longer one lost
  its closing lines: the totals, failures or `+N more` footer. Such a summary is
  now fitted to that preview by dropping lines from its middle, with a line
  saying how many went. The head and the last lines stay. The fitted summary is
  the one stored, so `recall__retrieve` in summary mode returns it too; the full
  output is stored as before.

## [1.22.0] — 2026-11-18

### Added

- **OpenCode support** ([#474](https://github.com/sakebomb/mcp-recall/issues/474)).
  `mcp-recall install` now also installs into [OpenCode](https://opencode.ai)
  when OpenCode's config dir exists, or with `--agent opencode`. It writes a
  plugin that runs each MCP and bash result through the same hook Claude Code
  uses and registers the `recall` server itself, so `opencode.json` is not
  edited. Large bash output is stored whole from the file OpenCode saves it to.
  A `tool` filter on `recall__search`, `recall__list_stored` or `recall__forget`
  accepts OpenCode's own tool names, such as `github_list_issues` and `bash`
  ([#483](https://github.com/sakebomb/mcp-recall/issues/483)).
  `uninstall` and `status` cover OpenCode too.

### Fixed

- **`recall__forget` describes its `tool` filter correctly**
  ([#484](https://github.com/sakebomb/mcp-recall/issues/484)). The description
  the model reads called it a substring match, but `forget` deletes only on the
  exact stored name, so a model passing part of a name deleted nothing. The
  description now asks for the exact name `recall__list_stored` shows. The
  match stays exact, the safer choice for a delete.
- **`mcp-recall install` refuses to run from a package runner's cache**
  ([#455](https://github.com/sakebomb/mcp-recall/issues/455)). Run through
  `npx`, `bunx` or `pnpm dlx`, install registered the server and hooks inside
  that runner's cache, so cleaning the cache left Claude Code silently running
  without mcp-recall. It now stops, names the runner and says to install
  globally first. Other commands still run through a package runner.
- **`mcp-recall status` recognizes a plugin marketplace install**
  ([#456](https://github.com/sakebomb/mcp-recall/issues/456)). A plugin
  install writes no `mcpServers.recall` entry and no `settings.json` hooks, so
  `status` reported it as not installed. It now finds the plugin in Claude
  Code's plugin registry, checks the plugin's own files, says when the plugin
  is disabled, and warns when the plugin and a CLI install are both
  registered. The install docs tell plugin users to run `status` and
  `profiles seed` through `bunx`.
- **The plugin marketplace install works**
  ([#465](https://github.com/sakebomb/mcp-recall/issues/465)). The documented
  `claude plugin marketplace add` command passed two arguments where Claude
  Code takes one source, and the repo had no `.claude-plugin/marketplace.json`,
  so the marketplace could not be added and the plugin could not be installed.
  The repo now ships the manifest, and the install docs give
  `claude plugin marketplace add sakebomb/mcp-recall`.
- **The plugin's hooks run when the plugin's path contains a space**
  ([#468](https://github.com/sakebomb/mcp-recall/issues/468)). The hook
  commands left `${CLAUDE_PLUGIN_ROOT}` unquoted, so a path such as
  `/Users/first last/…` split into several words, both hooks failed, and the
  plugin stopped compressing without saying so. The commands now quote it.
- **The install docs say grok runs mcp-recall's hooks only in trusted folders**
  ([#471](https://github.com/sakebomb/mcp-recall/issues/471)). They said grok
  needed no step of its own, but grok skips all user hooks in a folder you
  have not trusted, so it ran there without compression. The FAQ also wrongly
  said the plugin install doesn't cover grok.

## [1.21.0] — 2026-11-11

### Added

- **pi support** ([#458](https://github.com/sakebomb/mcp-recall/issues/458)).
  `mcp-recall install` now also installs into [pi](https://pi.dev) when pi is
  present: it writes an extension to `~/.pi/agent/extensions/mcp-recall/` that
  runs pi's MCP and bash results through the same hook Claude Code uses and
  registers the `recall` MCP server. pi cuts a large result before extensions
  see it, so the extension stores the full output pi saved to disk. `--agent
  claude` or `--agent pi` limits install and uninstall to one agent;
  `mcp-recall status` reports pi when it is installed.
- **grok support** ([#459](https://github.com/sakebomb/mcp-recall/issues/459)).
  xAI's `grok` CLI runs Claude Code's hooks. The PostToolUse hook now
  translates grok's tool names (`run_terminal_command`, `<server>__<tool>`)
  and result shapes, so the denylist and handlers see what they would under
  Claude Code. grok cuts a large result to about 20 KB before the hook runs;
  the hook stores the full output grok saved under its sessions directory.

### Security

- **smol-toml 1.9.1** fixes a TOML parser denial-of-service advisory
  (GHSA-r4xh-jqrq-34v2). mcp-recall parses community profiles fetched from
  the network with it. The MCP SDK moves to 1.32.2 as well.

### Changed

- **`recall__note` no longer calls itself project memory.** Its description
  now says a note is a short per-project marker that `recall__context` shows
  at the start of a session, matching the README and ROADMAP: mcp-recall is
  not a memory layer.

### Fixed

- **The PostToolUse hook loads in grok.** Its matcher used a look-ahead to
  skip recall's own tools, and grok's regex engine rejects look-around, so
  grok ran without the hook. The matcher is now `mcp__.*|Bash`; the hook
  already skips `mcp__recall__*` through the denylist. `mcp-recall install`
  rewrites the old matcher in place (#459).
- **The plugin's MCP server starts again** (#445). Since 1.19.0 the bundled
  `dist/server.js`, which a plugin-marketplace install runs, crashed on load
  (`undefined is not a constructor`), so those installs had no `recall__*`
  tools; the hooks still ran. The npm install and the standalone binary were
  not affected. A test now starts the bundled server and lists its tools.
- **Claude sees its screenshots again** (#441). A result carrying an image,
  such as a Claude in Chrome screenshot, was replaced with its text: the
  capture ID and dimensions reached Claude, the picture did not. Such a
  result now passes through unchanged and is not stored. So does one with
  audio or an embedded resource: the handlers read only text blocks, so
  compressing it would drop what the block holds. The content-block handler
  that stripped images (#270) is gone.

## [1.20.0] — 2026-11-04

### Changed

- **Licensed under Apache-2.0.** Releases from this one on are
  Apache-2.0, which adds a patent grant and a NOTICE file to MIT's terms.
  Releases up to 1.19.0 were published under MIT and stay under it.
  Contributions now need a `Signed-off-by` line (the Developer
  Certificate of Origin), checked in CI; see CONTRIBUTING.md.

- **`recall__retrieve` peeks by default** (#430). With no `mode`, an id
  alone returned the summary, which the `[recall:…]` header had already
  delivered, so the call showed the agent nothing new. It now returns the
  head of the stored content; `mode: "summary"` still returns the summary.
  For a summary-only row (`store.retention`) it returns the summary with
  the note that the full body was not kept, as `peek` always has.

### Fixed

- **Search hints name content, not structure** (#428). The `search:` hints
  in the recall header ranked words by frequency, so structure repeated once
  per record won: `ref`, `cursor` and `pointer` on a browser page, JSON keys
  such as `timeZone` and `folderId`, `https` and `www`, and generated ids.
  Keys, `[key=value]` attributes, page-snapshot roles, URL schemes and the
  domain parts `www`, `com`, `org` and `net` no longer count, and hex and
  long letter-and-digit ids are skipped. The filter runs on all output, not
  only browser pages, so a lowercase `[word]` such as `[error]` no longer
  counts either. A word
  that is a key in one place and a value in another still counts as a value.

- **`recall__retrieve` takes the ids agents copy** (#430). `recall_id` is
  accepted for `id` (`id` wins when both are given), an id copied with the
  header's `recall:` prefix, in uppercase, or inside a whole pasted header
  line is found, and a call with no id returns a note saying where the id is instead of a
  schema validation error. The CLAUDE.md block written by `install` shows
  the call with its parameter name; an existing install keeps its old block
  until `mcp-recall install` runs again.

- **Standalone binaries record real handler names** (#425). The binary was
  built with identifier minification, and the store records each handler's
  function name, so a binary install stored names such as `KQ` and `discover`
  and per-handler stats could not tell handlers apart. The binary now keeps
  identifiers (Bun's `--keep-names` did not keep them), at 0.2 MB more.
  Rows stored by an earlier binary keep their old names.

- **Playwright output keeps the page** (#424). Claude Code hands Playwright
  results to the hook as a top-level array of text blocks, and the hook
  serialized that array to JSON, so the handler never saw a line of the page:
  every `browser_snapshot` came back as "no interactive elements or visible
  text extracted". Navigate, click and evaluate never reached the Playwright
  handler, so the generic fallback kept their first 4 KB: mostly site
  navigation for a page, and a JSON-escaped head of an evaluate's result.
  Any tool whose result arrives in that shape, Context7, Sentry and Claude
  in Chrome among them, is now stored and summarized as its text instead of
  that JSON, so the first repeat of a call made before upgrading is stored
  again rather than deduplicated. Every Playwright page response now goes
  to the Playwright handler, which outlines the snapshot one line per
  element (role, name, ref, states, text and link target) and keeps the
  result, the code that ran and the page URL as they are up to 4 KB per
  section; a larger section, such as a big evaluate or network result, is
  cut to its head with a note of how much was cut, and the full output stays
  stored for `recall__retrieve` (#434). It keeps every name,
  text, link target and clickable element's ref; the refs it drops belong to
  wrappers and to labels that repeat the element above them. Separately,
  text that only opens with `[` or `{`, such as a `[WARN]` log, now goes to
  the generic handler instead of being cut to 500 characters by the JSON
  handler.

## [1.19.0] — 2026-10-30

### Security

- **zod 4.6.7, so the MCP SDK validates messages with the patched core**
  (#409, CVE-2023-54404). Before 4.6.6, zod parsed every element of an array,
  set or map before checking its declared size limit, so an oversized input
  built one validation issue per element and could exhaust memory. The MCP SDK
  validates JSON-RPC messages with zod's v4 core, and mcp-recall pinned zod
  3.25.76, which installed the vulnerable core for it. The SDK now shares a
  single zod 4.6.7. Exposure was local: only Claude Code on the same machine
  talks to the server. The patch only covers arrays with a declared size
  limit; see `import` below for the one unbounded array a user can feed in.
  zod 4 starts more slowly, which on its own made each hook call about 10 ms
  slower. The hook now loads zod only when a config file exists or a
  user-facing command needs it, and imports it in a form the bundler can trim
  (#416), so hook time is unchanged: median 33.7 ms with zod 3 against 33.8 ms
  now, over 40 alternating runs of one Bash event. The hook bundle grows from
  420 KB to 502 KB.

### Added

- **A rerunnable quality benchmark** (#390, first part). `bun run quality`
  runs a checked-in corpus through mcp-recall's real hook and three baselines
  on the same bytes: the head cut to the same size, the first line alone, and
  pass-through. For each command family it scores the facts kept (paths,
  changed lines, commits, error lines, merge state), extracted from the raw
  output by rules that share no code with the handlers. It also counts false
  claims. The run fails if pass-through loses a fact, or if the first line is
  not below mcp-recall in every family. CI fails when `benchmark/results.md`
  differs from what the corpus produces. The corpus has two kinds of case.
  Scripted cases reproduce shapes that can hide a failure: git status, diff
  and log, pytest (failures and a collection error), cargo test, black, ruff,
  a Python crash after a long log, and grep. A public sample adds 92 real
  shell outputs from other people's agent runs (SWE-Hero, CC BY 4.0, from
  MIT, Apache-2.0 and BSD repositories, credited in
  `benchmark/ATTRIBUTION.md`), drawn by fixed rules before any scoring. On
  its 68 pytest outputs mcp-recall keeps 75.8% of the facts, against 17.4% for
  a head cut to the same size. Eight MCP results captured from public sources
  with no credentials (`scripts/quality-mcp.ts`, credited in
  `benchmark/ATTRIBUTION-MCP.md`) cover Hugging Face's `hf_fs` JSON and GitHub
  API responses. A recovery column scores, for each fact a summary cut, whether
  one `recall__search` for it lists the stored output and whether it shows the
  fact.

### Changed

- **The bench reports facts kept beside bytes saved.** `bun run bench` now
  checks each fixture's listed facts (an error count, the last file, an added
  line) against its summary, and the README table carries the column. Two
  fixtures keep one of their two facts: `tsc` and `find`.
- **Removed the comparison with another tool** (`docs/rtk.md`,
  `scripts/compare-rtk.ts`, and the `--rtk` option of `bun run fidelity`).
  mcp-recall's own claims will be measured against built-in baselines instead.
  Running mcp-recall alongside rtk is still supported and documented.

### Fixed

- **`ruff check` summaries keep each diagnostic** (#397). Ruff's default
  output format puts the rule code and message on one line and the location on
  a ` --> ` line under it. mcp-recall parsed only the one-line
  `path:line:col: CODE message` form, so a run with 90 diagnostics was
  summarized to its error count alone. Each diagnostic is now listed with its
  location and rule code. On the quality benchmark's ruff case, facts kept go
  from 0.0% to 22.8%, against 9.8% for a head cut to the same size.

- **JSON summaries keep values, not just keys** (#403). The JSON fallback kept
  structure to depth 3 and replaced everything deeper with `…`, so an MCP
  envelope (`results` → item → `result`) kept its keys and no values: a
  dataset search lost every name, a README `cat` its whole content. It now
  spends a 4,096-character budget over the document. Wrapper levels cost only
  their keys. A long string is cut, not dropped, and says how many characters
  went. An array shows as many items as fit and counts the rest. Fields every
  item shares are stated once. On the quality benchmark's Hugging Face cases,
  facts kept go from 0.0% to 35.0%, against 33.3% for a head cut to the same
  size. The README case alone stays below the head (70.6% against 74.1%): a cut
  string has no structure to exploit, and the head arm also gets the recall
  header's bytes. Large JSON from Bash (`gh api`, `curl`) gets the same
  summary.

- **Large MCP results are stored, not the notice that replaces them** (#391).
  Above 25,000 tokens or 50,000 characters, Claude Code saves an MCP result to
  the session's `tool-results` directory and hands the hook a notice naming
  the file. mcp-recall stored and summarized that notice, so the largest MCP
  outputs never reached the store, and its summary cut Claude Code's
  instructions for reading the file. It now reads the file back when the path
  is in a `tool-results` directory and the file holds exactly the number of
  characters the notice states, and of lines when it gives them, as Claude
  Code 2.1.305 does (#401). It then summarizes and stores the real
  result. Otherwise the notice passes through whole. The README and ROADMAP no
  longer say Claude Code discards MCP output above 25k tokens: it saves it to
  a file.

- **`git status` summaries keep the paths Claude acts on** (#387). In short
  format, an entry whose staged column is blank (` M file`, the most common)
  was dropped, so a summary could list one untracked directory over a tree
  with a dozen modified files. Every porcelain entry is now parsed, conflicts
  by their status code; up to 50 paths per category are listed instead of 5;
  and the branch, upstream and ahead/behind lines are kept. On one developer's
  transcripts, `bun run fidelity` puts `git status` recall at 100%, from
  85.5%; the cost is a lower reduction on that command, 15.6% from 17.0%.

- **`git diff` and `git show` summaries keep the changed lines** (#389). A
  diff over 8 KB was summarized as a list of files with +/- counts, which kept
  5 of the 49 added lines Claude went on to quote. The summary now delivers up
  to 4 KB of hunks, shared across files so one large file cannot crowd out the
  rest. It drops the `index` and `---`/`+++` lines, keeps `git show`'s commit
  header, and names what was cut per file. On one developer's transcripts,
  `bun run fidelity` puts compressed `git diff` recall at 61.8%, from 31.5%,
  above a same-size head (60.2%). The cost is a lower reduction on that
  command, 30.2% from 37.5%.

- **`recall__search` shows the line that matched** (#405). A result's snippet
  was the first 150 characters of the best chunk, so it named the right output
  without printing the match, and the agent needed a second call to see it.
  The snippet is now placed on the match: it covers the most distinct query
  terms, then the tightest run of them, and falls back to the whole document
  when the terms span a chunk boundary. On the quality benchmark's recovery
  column, the share of cut facts a search prints goes from 23.6% to 98.9% on
  MCP JSON, 17.0% to 82.0% on GitHub API results, and 14.9% to 70.1% on
  `git diff`.

- **`mcp-recall import` stops at the first few bad rows** (#411). It
  validated the whole dump at once and recorded an issue for every bad row
  before printing five, so a large file that was not a dump could run out of
  memory instead of saying so: a 10 MB file of numbers peaked at 2.0 GB. Rows
  are now checked one at a time and validation stops at the five it reports
  (191 MB, the same message). A valid dump imports as before.

## [1.18.1] — 2026-10-22

### Fixed

- **1.18.0's release, retried as 1.18.1.** 1.18.0 never reached npm: its publish failed
  (E404) because npm no longer accepts tokens that bypass 2FA, so its
  release page has no binaries either. 1.18.1 carries the same code; the
  1.18.0 notes below describe what it contains.

### Changed

- **Releases are staged on npm and approved with 2FA** (#382). The publish
  workflow authenticates through npm trusted publishing and runs
  `npm stage publish`; no npm token exists. A version reaches npm only after
  a maintainer approves it with 2FA, which CI cannot do.

## [1.18.0] — 2026-10-21

### Added

- **A standalone binary, with no Bun needed at run time** (#361).
  `bun run build:binary` compiles one executable that runs the CLI, both hooks
  and the MCP server, through a new `mcp-recall serve`. The bundled profiles
  are inside it and are copied out once per version. `mcp-recall install` run
  from the binary registers the binary itself (`<binary> post-tool-use`,
  `<binary> serve`), and replaces an npm install's entries rather than adding
  beside them. `--all` cross-compiles Linux, macOS and Windows. It is about
  90 MB, since it carries the Bun runtime.
- **Releases attach the binaries** (#361), for Linux x64/arm64, macOS
  arm64/x64 and Windows x64, with a `SHA256SUMS`: README Option D. They are
  built and attached by a separate job after npm publish succeeds, which holds
  no npm credentials. CI builds the Linux x64 binary on every PR and runs the
  packaged-CLI checks against it with Bun removed from `PATH`, then `install`,
  `status` and the registered MCP server.
- **Every binary is tested on its own OS** (#367). CI cross-compiles the five
  release targets once and runs each on a GitHub-hosted Linux x64/arm64,
  macOS arm64/Intel or Windows runner. The checks now also run the registered
  hook through a shell, as Claude Code does, and switch an install from npm to
  the binary and back with user edits in place. On macOS, CI
  records Gatekeeper's verdict on a quarantined copy and checks the README's
  workaround. `bun run sandbox:binary` runs the same checks locally in an
  offline Docker container.

### Fixed

- **`install` and `uninstall` keep a symlinked config a symlink, and keep its
  mode** (#373). They replaced the file with a temp file, so a dotfiles-managed
  `settings.json` or `CLAUDE.md` link became a plain file, and a `~/.claude.json`
  set to 600 became readable by others. They now write to the link's target and
  copy the old file's mode.
- **A failure past the shell fallback's 25-line head is shown** (#358). The
  fallback kept the first 25 lines and counted the rest, so a unit failing at
  line 31 of `journalctl -b -1` was neither shown nor, under `balanced`
  retention, retrievable. Up to 8 error/warn lines from the cut part now follow
  the count, as the generic handler already does. A file read (`cat`, `head`,
  `tail`, `sed -n`) does not get them: an `error` there is source or prose, and
  its body is kept. `discover` reports those reads as `contentReadHandler`.
- **`mcp-recall install` keeps your edits to recall's entries** (#365). When
  the launch changed, as on any switch between npm and the binary, install
  replaced them whole: an `env` on `mcpServers.recall` was lost, and a raised
  hook `timeout` went back to 10. It now changes only the command. It also
  finds recall's hook when it is not first in its entry, where it used to
  rewrite a hook it should have left alone.
- **`mcp-recall status` checks what is registered, not itself** (#364). It
  used to check the files of the install running it, so with the binary
  registered and then deleted, `status` from npm still said "installed" while
  every hook failed. It now reads the registered server and hook commands and
  checks the files they run (the binary, or bun and its script), under a
  "Registered launch" heading that replaces "Build artifacts". When the
  registered install is not the one running `status`, it says which is which.
- **A binary renamed without "recall" in its path is recognised** (#366).
  Recall's hooks were found only by that word, so installing such a binary
  twice added a second set of hooks, and `uninstall` removed the server but
  left every hook behind. Hooks are now also recognised as this install's
  launch, or the binary the registered server names. `install` removes
  duplicates an earlier version left, `uninstall` removes every copy, and
  both keep a hook you grouped into recall's entry.

## [1.17.0] — 2026-10-19

### Added

- **`mcp-recall discover`: where a new handler would pay** (#341). Each stored
  output now records the handler that produced its summary. `discover` ranks
  the tools and Bash command families routed to a fallback handler (generic,
  JSON or shell) by bytes, with their reduction and retrieval rate. The
  retrieval rate is the share fetched at least once with `recall__retrieve`,
  and a high one means the summary dropped something needed. `--all` covers
  every project's store, `--since YYYY-MM-DD` limits the window, and
  `--limit N` sets the rows shown. It opens stores read-only. `recall__stats`
  gains a `By handler` section with the same rates.
  Items stored before this release have no recorded handler. They are
  counted, never attributed to one.
- **[docs/rtk.md](docs/rtk.md): a measured comparison with rtk** (#351). Both
  tools on the same bytes, where each one loses, and what running both does.
  Every table is printed by `bun scripts/compare-rtk.ts`: the bench fixtures
  with a check of which facts each output kept, your own Bash history
  (`--transcripts`, totals only), or real commands run both ways (`--both`).

### Changed

- **Remote commands reach the handler for the command they run** (#339).
  `ssh host 'git status'`, `pct exec 108 -- journalctl`, `docker exec ctr ls`
  and `bash -c '…'` used to go to the shell fallback, because routing saw only
  the wrapper. Wrappers now unwrap like `cd` and `timeout`, including nested
  ones (`ssh h pct exec 108 -- …`, `ssh h 'cd /x && git diff'`). A remote
  content read (`ssh h 'cat f'`) passes through whole like a local one. Shapes
  that are not unambiguous (an unknown option, `ssh -N`, `'\''` quoting) keep
  the old routing. The command fingerprint keeps the wrapper (`ssh git
  status`), never the host or id. A routed summary keeps more detail and can
  be larger: a remote `git diff` keeps each file's changes instead of 25
  lines, 68% smaller in the bench where the fallback was 91%.
- **The shell and generic fallbacks collapse repeated lines before they
  truncate** (#340). A retry loop's 300 copies become one line with
  `(×300, until <last timestamp>)`, so the 25-line budget reaches the lines
  that differ: in the new `journalctl` bench fixture the summary now shows the
  final `FATAL` line, which used to be cut. Only a log line, one that opens
  with a timestamp, is compared with its timestamps, PIDs, UUIDs, hex ids and
  durations masked; any other line must repeat exactly, so a table of time
  slots or a list of commits never merges. Interleaved repeats keep their order.

### Fixed

- **`git log` no longer claims `0 commits` for a format it can't parse**
  (#350). Only `--oneline` and the default `commit <hash>` blocks were
  understood, so `--format="%H%n%B%n---"`, `--oneline --name-only` or an error
  message was summarized as an empty log. A count is now stated only when
  commits were parsed; anything else goes to the shell fallback with its lines.
  On a month of recorded calls, 9 of 32 `git log` summaries made the false claim.
- **One huge line no longer passes through whole** (#349). Summaries capped
  how many lines they keep, never how wide, so a minified bundle hit by `grep`
  or a serialized blob arrived verbatim (a 900 KB line gave a 900 KB summary).
  The shell, generic and compound paths now cut a line at 4,000 chars with
  `… (+N chars)`, and a summary that cut one keeps its body under `balanced`
  retention, so the rest stays retrievable. On a month of recorded Bash calls,
  37 outputs over 8 KB that were delivered whole (2.9 MB) now arrive as 0.4 MB,
  and no output of 8 KB or less changes. The bench gains a 180 KB minified
  `grep` line: 97.9% smaller.
- **Running alongside rtk is no longer worse than mcp-recall alone** (#353).
  rtk rewrites a command before it runs, so the hook saw `rtk read f` or
  `rtk git diff` and treated neither as a read: a 4.7 KB `rtk read` arrived
  as a 25-line summary with no body kept, and every rtk command shared the
  fingerprint `rtk`. `rtk <cmd>` now unwraps like `ssh` for retention and the
  fingerprint (`rtk git diff`), and `rtk read`/`rtk recall` are content reads.
  rtk's output always gets the shell fallback, since a parser for the raw
  command would misread it (its `grep` sample of 200 lines under a true total
  of 338 would be reported as 200 matches). A summary that cuts one of rtk's
  recovery hints (`rtk recall <hash>`) now appends it. README: "Running
  alongside rtk".

## [1.16.1] — 2026-10-19

### Fixed

- **Bulk pins no longer flood `recall__context` or the session-start
  snapshot** (#337, #269). The pinned section listed every pinned item and
  read each one's full content. A store with 11,084 pins from two note-sync
  backends returned all of them into Claude's context, and the snapshot
  survived only by being cut, which dropped the user's own pins. The section
  now shows at most 10 pins, at most 3 from any one session, dealt so every
  session gets a slot before any gets a second. A closing line counts what
  was left out per session (`+10,673 more from memoree-sync`) and names the
  tools to browse or clear it. On that store, context went to 7 pins in
  1,347 characters.
- **`recall__session_summary` is bounded the same way** (#338, #336). A day's
  pinned items and notes were listed in full: 4,522 rows on one day, shown
  twice. Both lists now use the same sampling as `recall__context`. A summary
  for a single `session_id` gives that session all 10 slots.
- **A pinned note is listed once in `recall__session_summary`** (#343), under
  pinned items rather than also under notes, as `recall__context` already did.
- **A `sed -n` read with a range the shell computes is delivered whole**
  (#344). `sed -n "$((n-40)),$((n+40))p" f`, `sed -n "${a},${b}p" f` and
  `sed -n '120,+40p' f` are reads Claude bounded itself, but they were
  summarised, so getting the requested lines back took a retrieve. They now
  pass through at 8 KB or less, like a literal `sed -n 900,1000p`. Reads
  wrapped in `ssh` or `pct exec` are not yet recognised (#339).

## [1.16.0] — 2026-10-13

### Changed

Bash output Claude explicitly reads now reaches it whole, or stays
retrievable, instead of being summarised. Expect lower Bash savings than in
1.15.2: the bytes given up were mostly lines that could not be recovered.

- **A read you already bounded is delivered whole** (#327). Output from
  `grep -A 30 … | head -40` or `sed -n 900,1000p` is what Claude asked for,
  yet a summary cut it to about 25 lines. Under `balanced` retention the cut
  lines could not be retrieved, only re-run. A Bash command that limits its own
  output (`head`, `tail`, a `sed -n` line range, grep `-A/-B/-C N` or `-m N`)
  now passes through untouched when the output is 8 KB or less. In a replay of
  80 real grep commands, the 11 outputs that were summarised were all such
  reads; all 11 now arrive whole.
- **File and diff content you read is delivered whole or kept retrievable**
  (#332). A `git diff` summary keeps only file stats, and a `cat` summary only
  the head and tail of the file, while `balanced` retention stored neither
  body: a 1 KB diff arrived as `1 file changed, +6 -0` and could not be
  retrieved. `cat`, `git diff`/`show`, `git log -p` and the bounded reads
  above now pass through untouched at 8 KB or less. Above that they are summarised, and
  `balanced` keeps their body so `recall__retrieve` returns the content. This
  stores more on disk under `balanced`; `store.max_size_mb` and eviction still
  apply. The bounded-read check also sees past `cd`, `timeout` and `sudo`
  prefixes now.
- **A summary must save at least 25% to replace an output** (#319 part 2).
  Before, any saving counted, so a 1.4 KB `gh issue view` had the middle of the
  issue body cut to save 150 B. In a replay of recorded `gh` and `cd …` chain
  results, summaries saving under 25% were about a fifth of the replacements but
  2–3% of the bytes saved, and most could not be retrieved. Those outputs now
  pass through untouched. The dedup cache and `bun run measure` apply the same
  rule.

### Fixed

- **Re-running a command no longer returns its earlier result** (#324). The
  dedup cache matched on input alone, so running the same command again, with
  the same description, delivered the first run's summary even after the output
  changed: a test run fixed in between still read `FAIL`. It also reused a
  summary across commands whose output was byte-identical, so `git log` could be
  answered with `[git diff — no changes]`. A cached summary is now used only for
  identical output from the same tool and command family. Since 1.15.2 delivers
  Bash summaries (#305), re-run tests and CI polls were the calls most exposed.
- **Tests run through `just` or `make` keep their failing names and counts**
  (#325). The make/just summary kept only recipe and compiler errors, so
  `just test` reduced six pytest `FAILED` lines and `6 failed, 69 passed` to
  ``error: Recipe `test` failed``. A recipe whose output holds a test result is
  now summarised as a test run, with any other errors kept below it, since a
  later step can fail after the tests pass.
- **An error that went only to stderr is no longer reported as an empty
  result** (#326). A command that fails inside a pipeline exits 0, so the hook
  still summarises it. The grep, ls, find, git, gh, docker and terraform
  handlers read only stdout, so `git diff nosuchref | head` came back as
  `[git diff — no changes]`, and `git status` outside a repository as a clean
  working tree. When stdout is empty and stderr is not, the shell summary,
  which keeps stderr, is used instead. Test runners, compilers and `make` are
  exempt, since they report on stderr (`bun test` prints its results there).
- **A summary is used only when it is smaller than the output, header
  included** (#319). The hook compared the summary alone with the original, then
  added the `[recall:…]` header (60–140 B). Since 1.15.2 delivers Bash
  summaries, small outputs could reach Claude larger than they were: a 373 B
  test-runner output arrived as 450 B, with the header reporting a 15%
  reduction. The check now sizes what Claude receives, and the dedup cache,
  which can replay rows stored under the old rule, applies the same check.
  `bun run measure` uses the same rule.
- **Test-runner summaries keep what a failure differs by** (#320). Failing test
  names were cut at 120 characters from the end, and bun names run
  `describe > it`, so parameterised cases came out as identical lines. Only
  bun's generic `error: expect(received).toBe(expected)` line was kept, not the
  diff after it. Long names are now clipped in the middle, keeping the end. Up
  to four `Expected`/`Received` or `-`/`+` diff lines are kept after a bun
  `error:` or a jest `●` failure. When the 20-line list is full, failure names
  take priority over detail.
- **Savings figures count the header Claude receives** (#319). `recall__stats`,
  the session summary, the per-tool and per-command breakdowns, and
  `bun run measure` counted only the summary as delivered, leaving out the
  `[recall:…]` header (60–140 B per call). New rows record the bytes Claude
  received in a new `delivered_size` column, an additive migration applied
  when a store is next opened. Rows stored earlier have no such figure and
  still count the summary alone; `measure` reports how many rows have the
  exact figure. Its MCP replay now includes the header too, which lowers that
  figure from 97.0% to 96.5% on the maintainer's store.

## [1.15.2] — 2026-10-07

### Security

- **The secret scan now sees Bash output as printed** (#313). Up to 1.15.1 it
  ran on the JSON-escaped Bash result (#306), where each newline is the two
  characters `\n` and each `"` is `\"`. A key at the start of a line then
  followed an `n` and failed its left-boundary guard, so **Anthropic,
  OpenRouter, Stripe and Twilio keys that began a line, and GCP service-account
  key files, were stored** instead of skipped: in the summary, the search hints,
  and the body where retention kept it. Patterns without a boundary guard, such
  as GitHub tokens and private-key headers, were still caught. These copies sit
  in the local store and left it only on request: before 1.15.2 a Bash summary
  never replaced the output Claude saw (#304), but `recall__search`,
  `recall__retrieve` and `recall__export` return stored rows. Claude saw the
  printed key in the command's own output either way; what recall added is a
  copy that outlives the session. Existing stores are not rescanned. If a Bash
  command may have printed one of those keys, drop the old Bash rows with
  `recall__forget` (`tool: "Bash"`, per project) and rotate the key.

### Fixed

- **Bash summaries now reach Claude's context.** 1.15.1 delivered MCP summaries,
  but Bash output still arrived in full. Claude Code checks a built-in tool's
  replacement against that tool's output shape and, on a mismatch, silently
  delivers the original. The hook returned a plain string, which never matches
  Bash's output object. It now returns the Bash response with `stdout` replaced
  by the summary (stderr is already in the summary, so it is cleared). Verified
  live on Claude Code 2.1.292: a 23.4 KB output was delivered as a 989 B
  summary. Bash is about 99% of intercepted calls, so this is most of the
  savings. (#304)
- **Bash output is stored, sized and searched as the command's output, not its
  response object** (#306). The hook stringified Claude Code's whole Bash result,
  so field names such as `isImage` and `noOutputExpected` crowded out real search
  hints, escaped newlines produced words like `nshape`, and `originalSize` counted
  the wrapper. When a command edited files, the result also carried a
  `bashEditDiff` of those edits, which was stored and hinted as if the command had
  printed it: a `git switch` with one line of output was recorded as 24.4 KB. Bash
  now stores, hints and sizes stdout followed by stderr, in both the object and
  JSON-string shapes. Recorded Bash savings drop to honest figures from this
  release on; earlier rows are unchanged.
- **Wrapped Bash commands route to their real handler** (#302). A leading
  `timeout 30` hid the command from routing, so `timeout 30 grep -rn …` got the
  generic shell summary (76.3% vs 89.7% for a plain grep across 2,620 real
  outputs). The same gap covered `time`, `nice`, `env`, `VAR=value`, `sudo` and
  `doas`. They are now unwrapped alongside `cd … &&`, so routing, per-command
  savings attribution and retention (`timeout 30 curl …` keeps its body) all see
  the wrapped command. A wrapper whose arguments are not safely parseable, such
  as `sudo -u www …` or `env | grep`, is left as it is.
- **Test-runner summaries keep why a test failed, and no longer misreport the
  result** (#308). The summary listed failing test names but not the bun
  `error: …` or pytest `E   assert …` line that says why. It could also print
  `pass` beside a list of failures when no count line survived (output cut by
  `tail`, or grepped), and it invented a total from whichever counts it saw.
  pytest's own summary line puts failures first (`1 failed, 2 passed in 0.12s`),
  and the parser read only the passes, so a failing pytest run was reported as
  passing; a warning was also counted as a skipped test. The summary now keeps
  those message lines, reports FAIL whenever a failing test is named, takes
  bun's total from its `Ran N tests` line, counts `(pass)`/`(fail)` lines when
  no count line is present, and reads pytest's counts in any order. Error lines
  printed by a passing run are not reported as failures.
- **Several commands in one Bash call no longer lose all but the first result**
  (#308). A call such as `ls -la x; git check-ignore -v y; git diff | wc -c` was
  summarised by the first command's handler, so only the `ls` result survived
  and the other two vanished. Commands joined by `;`, `&&`, `||` or a newline
  (outside quotes and `$( … )`, after `cd` unwrapping) now get a compound
  summary: up to 45 lines pass through whole, and longer output keeps its first
  30 and last 15 lines plus the error lines between. Pipes still route by their
  first command, since a pipe yields one output.
- **Bash output over about 50 KB is summarised whole, not from its first 50 KB**
  (#316). Claude Code hands the hook a cut copy of a large output, with no
  marker in it, and saves the full output to a file it names alongside. The
  summary described only the cut: `git log --stat -60` read as "38 commits" at
  48.8 KB, inside Claude Code's own notice that the output was 108 KB. The hook
  now reads that file back, so the summary, the stored size and body, and the
  secret scan all cover the real output. Files over 20 MB are left cut.

## [1.15.1] — 2026-10-06

### Added

- **Bundled profile for Cloudflare docs search (`mcp__cloudflare__docs`).** It was
  the worst-compressing MCP tool in a measured store: 36.8% across 14 real calls,
  because the generic JSON handler kept most of each result's 1.4-5 KB text. The
  profile keeps title, URL and a 200-character excerpt per result; on the same 14
  calls it reaches 89.4%, with the full text still retrievable.

### Fixed

- **MCP summaries now reach Claude's context.** The hook returned its summary in
  a top-level `updatedMCPToolOutput` field that current Claude Code no longer
  reads, so every output was stored and searchable but Claude still received it
  in full: no context was saved. The hook now returns
  `hookSpecificOutput.updatedToolOutput`, and keeps the legacy field. MCP
  summaries were verified live on Claude Code 2.1.291. **Bash summaries are not
  yet delivered:** in the same live test the hook stored and summarized Bash
  output, but Claude Code still passed the full output to Claude. Bash output
  remains stored and searchable. (#298)
- **`gc --vacuum` and the 1.15.0 migration now actually free the disk while a
  session is running.** Stores run in WAL mode, and a session's MCP server keeps
  its store open, so the WAL is never deleted. Every page reclaim (`gc --vacuum`,
  the #263 migration, and the reclaim after bulk deletes) wrote the compacted
  pages into a WAL as large as the database: on a 107-database store, 423.5 MB
  of database sat behind 427.6 MB of WAL, and `gc --vacuum` reported `reclaimed
  0B` for every store. Each reclaim now ends with a truncating WAL checkpoint,
  which works with other connections open. (#292)
- **Context7 calls no longer compress to an empty list.** Context7 returns
  markdown in a text block. The profile engine parsed the text blocks themselves
  as JSON, found none of the profile's fields, and summarized every call as
  `1 item:\n1. ` (11 bytes), dropping the library IDs Claude needs for the next
  call. Profiles now read the text inside text blocks, and a `json_extract`
  profile that matches no field falls back to an excerpt instead of empty items.
  That covers any profile guessed by `mcp-recall learn` that does not fit its
  tool. The bundled Context7 profiles keep a typical library list intact and the
  top 2,000 characters of documentation. If `learn` generated a profile for
  Context7 on your machine, remove it (`~/.config/mcp-recall/profiles/mcp__context7/`)
  so the bundled one applies. (#299)
- **A handler that does not recognize an output can no longer deliver an empty
  summary.** The claude.ai Sentry connector returns markdown, which the Sentry
  handler (built for JSON events) turned into an empty string. Because an empty
  summary is always "smaller", the hook stored it, and Claude received only the
  recall header: every Sentry call in a 39k-call store was affected. An empty or
  whitespace summary now falls back to the generic handler. (#296)

## [1.15.0] — 2026-10-05

### Changed

- **Stores are about a third smaller: the search index no longer keeps a second
  copy of every stored output.** `outputs_fts` was a self-contained FTS5 table,
  so SQLite kept a verbatim copy of all indexed text alongside `stored_outputs`:
  34% of the bytes across a 69-database store. It is now an external-content
  table that reads the text through from `stored_outputs`. Search results and
  excerpts are unchanged. Existing stores migrate once, the first time they are
  opened: about 1 s on a 120 MB store, which then shrinks to about 80 MB. The
  migration runs in one transaction and ends with an integrity check, so an
  interrupted or failed migration leaves the store on its old, working index and
  retries on the next open. Stores created without incremental auto-vacuum, and
  stores you no longer open, are migrated and shrunk by `mcp-recall gc --vacuum`,
  which now also checks the index after vacuuming. (#263)

## [1.14.5] — 2026-09-18

### Fixed

- **`grep`/`ls`/`find` summaries are never larger than the generic shell fallback.**
  `grepHandler` was compressing at 33.9% against a 69-database store while the
  shell handler it replaced did 37.5% on the rows it still got — because
  `MAX_SAMPLE = 40` clipped matches is a ~4 KB budget, looser than the fallback's
  25-line cap, so the dedicated handler was a no-op (or a loss) on the 90% of
  rows under 4 KB. The sample now shrinks until the summary fits under the
  shell cap, and small outputs that shell already showed in full defer to it
  so matches stay visible. `lsHandler` and `findHandler` share the same
  budget. (#262)

## [1.14.4] — 2026-09-18

### Fixed

- **Screenshot and other image content blocks are no longer stored verbatim.**
  `mcp__claude-in-chrome__computer` (and any unmatched tool that returns an MCP
  content-block array) was the worst-compressing family in a 69-database store:
  0.3% reduction, because `jsonHandler` does not truncate strings and a
  base64 JPEG is incompressible. Non-text blocks are now dropped; the text
  (capture ID, dimensions, format, tab context) is kept. `originalSize` still
  counts the pre-strip payload, so the PostToolUse skip-if-not-smaller guard
  replaces the screenshot in the model window instead of passing it through.
  Scroll/click results in the same family, which are text-only, are unchanged.
  (#270)

- **Secret patterns no longer match ordinary Bearer documentation or fused Stripe slugs.**
  `Bearer [A-Za-z0-9\-._~+/]{32,}` flagged any 32+ character hyphenated or
  slash-separated phrase after the word "Bearer" — `use Bearer
  authentication-for-all-internal-endpoints` was refused as a credential. The
  Stripe entry had the same missing left boundary #274 closed for `sk-`, so
  `risk_live_…` / `network_test_…` / `work_test_…` fused into `sk_live_` /
  `rk_test_`. Since #271 a match is a user-facing refusal. Bearer now has two
  arms: a JWT discriminator (`eyJ` + three base64url segments — the analogue of
  the OpenAI `T3BlbkFJ` watermark) and a hyphen-free, slash-free opaque token.
  Stripe gets the proven `(?<![A-Za-z0-9_-])` lookbehind; its body was already
  hyphen-free. `npm_` and the GCP JSON shape were checked in the same pass and
  left as is: a fused `npm_` needs 36 consecutive alphanumerics, and
  `"type": "service_account"` is the discriminator every real key file carries.
  (#280)

- **`mcp-recall import` withholds dump rows that contain secrets.**
  `import` writes through its own INSERT, bypassing both the PostToolUse hook
  and `storeOutput` — the only two places a secret scan lived after #271. A
  matching row is withheld and the rest of the dump imports normally; the run
  reports the count and pattern names, never matched values. `--dry-run`
  predicts the same withhold. (#273)

- **`sk-` as a standalone token in filenames and ticket names is no longer
  treated as an OpenAI key.** #274's left boundary killed fused slugs
  (`risk-`/`task-`/`disk-`) but not `sk-project-notes-draft-…` or
  `sk-1042-add-retry-…`. Since #271 a match is a user-facing refusal. OpenAI
  detection now has three arms: the `T3BlbkFJ` watermark (any prefix, including
  unknown future ones), the known-prefix list with a permissive body, and
  legacy hyphen-free `sk-`. The two #276 slugs store; a watermarked
  unknown-prefix key is still caught. (#276)

## [1.14.3] — 2026-09-09

### Fixed

- **Secret patterns no longer match ordinary hyphenated slugs.** `/sk-(?!ant-)[\w-]{32,}/`
  flagged any text containing `risk-`, `task-` or `disk-` followed by 32+ characters —
  `docs/risk-based-pr-splitting-and-continuous-review.md` was reported as an OpenAI API key.
  Against a 7,244-file corpus of ordinary engineering notes: 36 matches, 35 of them slugs, a
  97% false-positive rate. The cause is a missing left boundary, not a permissive body: in
  `ri|sk-` both neighbouring characters are word characters, so no boundary exists, while a
  real key is always preceded by whitespace, `=` or a quote. A `(?<![A-Za-z0-9_-])` lookbehind
  removes the entire class. The same guard was applied to the Anthropic entry, which had the
  identical defect (`risk-ant-…`). Latent while it only made the `PostToolUse` hook silently
  decline to store such output; #271 gave it a path that *refused* legitimate notes. (#274)

- **OpenAI service-account, admin and project keys are detected again.** The key body must stay
  permissive: `sk-proj-`, `sk-svcacct-`, `sk-admin-` and legacy `sk-None-` keys carry a
  base64url body containing `-` and `_`, so any hyphen-free pattern fails open on every current
  OpenAI key shape. The patterns now keep a `[A-Za-z0-9_-]` body and rely on the boundary above
  for precision. (#274)

- **OpenRouter keys are now detected deliberately rather than by accident.** `sk-or-v1-…` keys
  matched only because the OpenAI pattern was loose enough to swallow them, and were mislabelled
  "OpenAI API key" when they did. They now have their own entry and unambiguous label. (#274)

- **`recall__note` now scans for credentials before storing.** `findSecrets` had exactly one
  call site — the `PostToolUse` interception hook — and `mcp__recall__*` is excluded from
  interception by design, so note text reached storage unscreened on every path. A note whose
  text *or title* matches a `SECRET_PATTERNS` entry is now refused, and the message names the
  matched pattern without echoing the value. This mattered more than a transient leak because
  notes are the thing users are told to keep: `recall__pin` exempts an item from expiry and
  decay eviction, `recall__export` dumps every item, and `recall__context` re-surfaces note
  text at session start. Notes containing no secret are stored unchanged. Remediating
  already-stored secrets is separate — see #269. (#271)

- **`gc` now reports the current project's database honestly.** The active project's DB was
  short-circuited before the probe that reads every other row's identity, so it always
  rendered as `0 items · (no recorded path)` no matter what it held — on the reporting
  machine, a real 88.7 MB store with 11,544 items and a recorded path. The row a user is
  most likely reading was the one row showing neither its size nor which project it belonged
  to. It is now probed like any other database; only its `current` status is forced, so it
  stays non-deletable and non-vacuumed even when the probe cannot read it. Report-only —
  no deletion policy changed. (#265)

## [1.14.2] — 2026-09-08

### Fixed

- **A leading `cd <dir>` followed by a newline no longer defeats Bash handler routing.**
  `normalizeCommand` unwrapped the `cd <dir> &&` and `cd <dir> ;` shapes but not a bare
  newline separator — the shape a multi-line Bash call takes — so `cd /repo` + newline +
  `git diff` fell through *every* CLI-aware handler (git diff/log/status/branch, grep/rg,
  `gh`, test runners, compiler diagnostics, `docker ps`) to the generic shell fallback.
  Measured on a real 69-database store, `cd` was the **largest** Bash command family:
  7,977 rows and 9.43 MB (22% of all intercepted Bash bytes) compressing at 43.5%,
  fallback grade, while commands that did reach a handler ran 68–75%. A directory
  argument containing whitespace (quoted or backslash-escaped) was also not unwrapped,
  and chained hops are now unwrapped across mixed separators. The same normalisation
  feeds the `command_fp` attribution added in #251, so the "By Bash command" breakdown
  was hiding its own largest bucket behind the wrapper name; it now reports the real
  family. A bare `cd <dir>` with no following command is still left intact. This is the
  same bug class as the `git --no-pager diff` leak fixed in 1.13.0 — a sibling input
  shape of an already-handled wrapper (#260)
- **A network fetch behind a newline-separated `cd` no longer loses its stored body.**
  `src/retention.ts` kept its *own* copy of the `cd`-unwrap pattern that understood only
  `&&`/`;`, so under the default `balanced` retention `cd /repo` + newline + `curl …`
  (or `wget`, `gh api`) failed both the unwrap and the network-command match, was
  classified as reproducible Bash, and had its verbatim body dropped — discarding
  output that by definition cannot be reproduced. Unwrapping now delegates to the one
  shared normaliser used by handler routing, so every separator shape classifies
  identically. Found in review of #260 (#260)

## [1.14.1] — 2026-09-05

### Fixed

- `mcp-recall gc` can now reclaim databases whose recorded project path is un-rootable
  (relative or empty) — previously classified `unverifiable`, they occupied disk with no
  route to reclamation. Such a database is now kept while fresh (`unrooted-fresh`) and
  becomes a deletion candidate only once untouched past `--stale-days` (`unrooted-stale`),
  the same conservative staleness rule already used for pathless legacy databases. An
  un-rootable path is still never deleted on a deleted-project inference, and an absolute
  path whose whole volume is unmounted stays `unverifiable` and is never deleted at any
  age (#214).

## [1.14.0] — 2026-08-20

### Added

- `recall__stats` now includes a **By Bash command** breakdown that attributes the aggregate
  Bash compression figure to command families (`git diff`, `rg`, `cat`, …), so low-reduction
  families — the compression leaks — are visible. Families come from a privacy-safe fingerprint
  stored per row (the leading command verb/subcommand only; arguments and secrets are never
  captured). Rows written before this feature fold into an `unknown` bucket (#251).

### Changed

- `store.max_size_mb` eviction and the `store.max_pinned_mb` pin budget now count each
  item's **effective** stored size — a summary-only row (written under `store.retention`)
  costs its summary size, not its original size. Lowering `store.retention` now genuinely
  raises the number of items the store holds before eviction fires, not just bytes-on-disk
  (#247). Savings figures in `recall__stats` still report original size (the context saved).

## [1.13.0] — 2026-08-10

### Added

- **Command-aware Bash compression for compilers, typecheckers, and linters.** `cargo build`/`check`/`clippy`, `go build`/`vet`, `tsc`, `eslint`, `ruff`, and `npm`/`pnpm`/`yarn`/`bun run typecheck`/`lint`/`build` now route to a diagnostics handler that collapses verbose build output to a headline error/warning count plus the individual diagnostics (errors first, capped, with `file:line` locations) — measured at ~94% byte reduction on a large `tsc` run — while the full output stays retrievable via `recall__*`. Pass/fail is driven by the command's exit code when available, so it never reports success on a non-zero exit *and* never fabricates a failure on a clean one (an incidental `host:port: message` line on a passing `*run build` won't read as an error); it falls back to the raw shell handler whenever it cannot recognise any diagnostics, so an unparsed failure is shown head/tail rather than hidden.
- **Command-aware Bash compression for search and VCS-listing commands.** `grep`/`rg`/`git grep` → match count + file count + a capped sample; `ls` (`-l` long / `-R` recursive) → entry and directory counts; `find`/`fd` → path count + sample; `git branch`/`stash list`/`remote` → ref counts. These commands' bulk is length, not structure, so the handlers always report the total count and show a generous capped sample with an explicit overflow line — items are never dropped silently — and fall back to the shell handler on an unexpected shape. Chosen from real-store measurement: ~88% of intercepted Bash bytes were hitting the generic 50-line fallback at only ~39% reduction, dominated by these commands. File-content dumps (`cat`/heredoc) are deliberately left intact. The full output stays retrievable via `recall__*`.
- **Bash command routing normalises wrappers.** A leading `cd <dir> && …` is unwrapped and git global options (`--no-pager`, `-C <path>`, `-c <k=v>`, `--paginate`, `-P`) are stripped before matching, so `git --no-pager diff` and `cd repo && git diff` now reach the git-diff handler instead of leaking to the generic fallback (measured at 0.65MB of un-compressed diff output in one store, recovered at ~97%).
- **`store.retention` controls which intercepted outputs keep a retrievable verbatim body vs. summary-only.** Three levels: `full` (keep every body — the prior behavior), `balanced` (**new default**: keep MCP/web/API results and network-fetch Bash like `curl`/`wget`/`gh api`; store reproducible Bash — git, tests, `ls`, `grep`, `cat`, `docker ps`, build/lint — summary-only), and `minimal` (drop every intercepted body). Notes stored via `recall__note` always keep their body regardless. Motivated by measurement: retrieval of stored bodies was ~0% in practice, because most tool output is either trivially reproducible (`git diff`, `cat` — the file still exists) or *misleadingly stale* if read back later (you want current state, so you re-run). `recall__retrieve` on a summary-only row returns the summary with a note to re-run rather than an empty result; dedup still works (the content hash is retained even when the body is dropped); FTS search still matches on the summary.

### Changed

- **Default retention is now `balanced`, not full-body-for-everything.** On upgrade, reproducible Bash/git/test output is stored summary-only. This only affects *future* writes — existing stored bodies are untouched — and is reversible for future writes by setting `store.retention = "full"` (content that keeps deduplicating against an existing summary-only row stays summary-only until it actually changes). Set `minimal` to reclaim the most disk. Note: `store.max_size_mb` and eviction account for each item's *original* size, so lowering retention shrinks bytes-on-disk but not the logical item budget before eviction fires.

### Fixed

- **`stderr` is no longer dropped from Bash tool output.** Native Bash responses arrive as a JSON string (`{exit_code, stdout, stderr}`), but the shared `extractStderr` helper only handled the object shape and returned `""` for the string form — so every CLI-aware Bash handler (build, package-install, test-runner) silently lost `stderr`, where compilers and many tools write their errors. It now parses the JSON-string shape symmetrically with `extractStdout`. Relatedly, `buildToolHandler`'s ✓/✗ status marker read `exit_code` directly off the (string) payload and was always blank in production; it now uses the shared `extractExitCode`.
- **`recall__stats` no longer lets stored `recall__note` memory inflate the interception savings figure.** The savings headline (item count, sizes, reduction %, tokens saved) and `compression_ratio` are computed over *intercepted tool output only*; `recall__note` items — including bulk backends such as memoree-sync that write thousands of pinned notes under one project key — are excluded from those figures and reported on a separate `Notes/memory` line. Previously a project sharing its key with such a backend reported a reduction dominated by the notes: on one real store the headline read "91.3% reduction across 13,565 items" while the actual interception was 49.5% over 2,581 items. Pin-budget accounting (`pinned_items`/`pinned_bytes`, used for the `store.max_pinned_mb` warning) stays store-wide, since notes are pinned and do consume that budget. The reported reduction number may now look lower — it reflects real interception rather than mixed-in memory. `Stats` gains `note_items`/`note_bytes`; `total_*` now count interception only (the `Items stored` line is relabelled `Intercepted items`).

## [1.12.0] — 2026-08-02

### Added

- **`recall__forget` and `recall__list_stored` accept a `project_key` override to reach rows stranded under a foreign key.** The removed `import --keep-project-key` flag (#226) could leave rows stamped with a foreign project key; every `forget`/`list_stored` branch is scoped to the current key, so those rows were only reachable via raw `sqlite3`. Both tools now take an optional explicit `project_key` that retargets the operation to that one key, and a default `recall__list_stored` appends a footer naming any foreign keys present (with row counts) so they can be discovered. The override requires a non-empty explicit key — there is no all-projects wildcard — must be paired with a selector (`all`+`confirmed`, or `id`/`tool`/`session_id`/`older_than_days`) rather than silently no-opping, and `all: true` still requires `confirmed: true` under it, so scope can never be widened by accident. A foreign-key operation that matches nothing names the keys that do exist, so a mistyped key isn't mistaken for "nothing there". Default current-project deletes and listings are unchanged; the only default-path change is the new discovery footer, shown solely when foreign-keyed rows are present (#237)
- **`store.max_pinned_mb` bounds pinned data (default: half of `max_size_mb`).** Pinned items are exempt from eviction, so without a separate cap an unbounded number of pins silently voids `store.max_size_mb` — observed in dogfooding when a store reached 99% pinned. `recall__pin` now enforces this cap *at pin time*: a pin that would push total pinned bytes past `max_pinned_mb` is refused with a message naming what to do (unpin, raise the cap, or `recall__forget`), and the bound holds even if the caller ignores the error, since the row is never marked pinned. Unpinning and re-pinning an already-pinned item are never budget-checked. The cap defaults to half of the effective `max_size_mb` (so lowering the total cap alone never creates a contradiction) and must not exceed it (a config that sets it higher is rejected to defaults). Existing over-cap pins are never auto-deleted; `recall__stats` reports pinned usage against the new cap (#205)

### Fixed

- **`eviction_half_life_days = inf` no longer silently disables decay eviction.** `inf` is legal TOML and passed the bare `z.number().positive()` check (since `Infinity > 0`), so the loader accepted it; `Math.max(1, Infinity)` then made every recency factor `1`, quietly degrading eviction from recency-weighted to plain LFU with no error. The config schema now rejects non-finite values (`.finite()`), so such a config falls back to the default `7`, and `evictIfNeeded` guards its half-life with `Number.isFinite` as defense in depth against a direct caller passing `Infinity` or `NaN` (#228)

## [1.11.0] — 2026-08-01

### Changed

- **BREAKING (non-default mode): `verify_signature = "error"` now hard-fails when signature verification cannot run.** `error` previously governed only how a *failed* signature was handled — if `gh` was absent from `PATH`, or too old for the flags we verify with, it wrote a line to stderr and proceeded against an **unverified** manifest, the opposite of what a user setting `error` to guarantee verification expects. `error` now means verification must *succeed*: a missing or unusable `gh` is fatal for `profiles install/seed/update`, with a message distinct from a signature failure (an unusable tool is not evidence of tampering) that names `--skip-verify` as the escape hatch. `warn` (the default) and `skip` are unchanged. If you run `error` in an environment without a usable `gh` (a slim container image, for instance) and intend to proceed, pass `--skip-verify` or set `verify_signature = "warn"` (#208)

### Fixed

- **`mcp-recall profiles info` no longer masks a verification failure as being offline.** `info` fetches the community manifest to enrich its output and wrapped the fetch in a bare `catch` that reported *any* failure as "(offline — showing local data only)". Because the fetch also verifies the manifest's signature, that `catch` swallowed verification throws too: with `verify_signature = "error"`, `info` never hard-failed — a signature that did not verify, or (after #208) verification that could not run, both collapsed into the same "offline" line as a genuine network error, so a user relying on `error` got no signal that verification had failed on this path and could not tell tampering from being offline. Verification failures now propagate (hard-failing in `error` mode, consistent with `install/seed/update`) via a typed `ManifestVerificationError`, while a real network/fetch error still degrades to the local-only view. `info` installs nothing, so the exposure was lower than the write commands — hence a distinct, lower-severity fix from #208 (#234)
- **`mcp-recall import --keep-project-key` is rejected instead of silently stranding data.** The flag stamped each imported row with the dump's original project key but still wrote the rows to the *current* project's database. Because every project-scoped path (`search`, `list_stored`, `stats`, `suggest`, `recall__forget`, and the `store.max_size_mb` accounting) filters on the current key, those rows were readable only by `recall__retrieve`-by-id and otherwise inert — invisible to discovery, undeletable through the tool layer, and never evicted — while the CLI reported success and even suggested `recall__search` to verify. `import` now errors on the flag, explaining that the store is always the current project and pointing at a recovery procedure; a plain `import` re-stamps rows with the current key so they are reachable and deletable as normal. To clean up rows already stranded by the old flag, see [Recovering rows stranded by the old import flag](docs/troubleshooting.md#recovering-rows-stranded-by-the-old-import-flag) in the troubleshooting guide (#226)
- **The recorded project path is now always absolute.** `session-start` stores a `project_path` that `mcp-recall gc` uses to classify each project database, but it was taken verbatim from the hook payload's `cwd`, which is never validated — so a relative or empty value could be stored. `gc` cannot root such a path, so it classified those databases `unverifiable`: never deleted, but also never reclaimable, even by `--vacuum`. The path is now absolutised at its source, and one that does not resolve to a real directory is not recorded at all rather than recorded as a guess, so this can no longer happen for newly recorded paths. Nothing rewrites an existing one: a database that already recorded a relative path keeps it, stays `unverifiable`, and must be removed by hand. Note for anyone whose hook payload supplied a *relative* `cwd`: the project key is a hash of this value, so it changes — that project starts a new database and its earlier history becomes unreachable (nothing is deleted). Claude Code supplies an absolute `cwd`, so this is not expected in normal use (#213)

## [1.10.1] — 2026-07-28

### Fixed

- **The `mcp-recall` CLI works again when installed from npm.** `bin/recall` located `src/cli.ts` with `dirname "$0"`, which does not follow symlinks — and npm and bun install a `bin` entry as a symlink, so `npx mcp-recall`, `bunx mcp-recall`, and a global install all failed with `Module not found .../node_modules/.bin/../src/cli.ts` while a direct call to `bin/recall` worked. Since `mcp-recall install` is how hooks and the MCP server get registered, npm users could not complete setup. Present in 1.9.0 and 1.10.0 (#216)

## [1.10.0] — 2026-07-28

### Added

- **`mcp-recall gc` command** — reclaims disk from the per-project database store. Lists every project DB with a status (active / orphaned / legacy) and its reclaimable size; deletes orphaned DBs (recorded project path no longer exists on disk) and stale legacy DBs on `--force`. Defaults to a dry run. Flags: `--force`, `--stale-days N` (default 90), `--vacuum` (full-VACUUM survivors to reclaim free pages and upgrade legacy `auto_vacuum=NONE` databases). The active project's DB is never a deletion candidate (#200)
- **Project-path metadata** — session start records the resolved project path in a per-DB `meta` table, enabling orphan detection in `gc` (#200)
- **Pin-budget awareness in `recall__stats`** — reports pinned item count and pinned bytes, and warns when pinned data (which is exempt from eviction) reaches a high fraction of the `store.max_size_mb` cap (#200)
- **Store-maintenance reminder** — when the on-disk store grows past `store.gc_reminder_mb` (default 2048; 0 disables), session start injects a one-line hint to run `mcp-recall gc`, and `mcp-recall status` shows the store's total size and database count. Detection is a cheap `stat` (no databases opened); nothing is ever deleted automatically (#200)

### Changed

- **An outdated `gh` no longer looks like a tampered manifest.** A `gh` too old to support the flags we verify with — or, older still, with no `attestation` subcommand at all — exits non-zero exactly as a bad signature does; that case is now reported as a skipped verification telling you to upgrade `gh`, instead of a signature failure (which in `error` mode would have hard-failed `profiles install/seed/update`) (#202)

### Fixed

- **Free pages are now reclaimed after automatic deletes** — `evictIfNeeded` and the session-start prune invoke `incremental_vacuum` (previously only manual `recall__forget` did), so routine eviction returns disk to the OS on `auto_vacuum=INCREMENTAL` databases (#200)

### Security

- **Manifest verification now pins the exact signing identity.** Previously the attestation was verified with repo scope only, so an attestation from *any* workflow in the profiles repository was accepted as a valid trust root. Verification now enforces `--cert-identity`, requiring the specific workflow *and* ref that regenerates and attests the manifest. (`--signer-workflow` alone was insufficient: it compiles to a prefix-anchored match that stops short of the `@ref` suffix, so an attestation signed from any branch would still have matched.) (#202)
- **Manifest attestation is signed again.** Between 2026-04-08 and 2026-07-27 the published community manifest carried **no attestation at all**, so `profiles install / seed / update / available` printed `signature verification failed` and then proceeded against an unverified trust root. The signing workflow ran on the human commit and attested the manifest *before* a bot regenerated it — and pushes made with the default `GITHUB_TOKEN` cannot trigger workflows, so the regenerated file was never signed. Fixed in the profiles repository by attesting inside the job that regenerates and commits the manifest ([profiles#10](https://github.com/sakebomb/mcp-recall-profiles/pull/10)). No client upgrade is needed for this part — verification of the live manifest works again on 1.9.0 too. Per-profile SHA256 checks were unaffected throughout, but they validate *against* the manifest, which was the unverified root.

---

## [1.9.0] — 2026-07-23

### Added

- **Retrieval hints in the recall header** — each compressed result's header now ends with a few salient `search:` terms extracted from the stored content, so Claude's first `recall__search` lands instead of guessing keywords. Deterministic, no LLM (#193)
- **Graduated retrieval** — `recall__retrieve` gains a `mode` parameter (`summary` | `peek` | `full`). `peek` returns a bounded context window (top matching chunks, or head chunks without a query) — a middle tier between the search index and full content. Backward-compatible: with no `mode`, a query still defaults to a focused excerpt (#194)
- **Content-hash output dedup** — a `sha256(content)` (`output_hash`) is stored and checked alongside the input hash, so identical output from a different call — or a call with no `tool_input` to hash — reuses the stored item instead of duplicating (#196)
- **`store.eviction_half_life_days`** config option (default 7) controlling decay-based eviction (#195)
- **`recall__suggest` tool** — surfaces pin candidates (frequently accessed) and stale items (never accessed) with actionable commands (#174)
- **HTTP/SSE transport support** in `mcp-recall learn` (#175)
- **`mcp-recall import` command** — restore from a `recall__export` dump; flags `--overwrite`, `--keep-project-key`, `--dry-run` (#176)
- **Claude Code GitHub Action** (keyless WIF auth) for automated PR review (#180)

### Changed

- **Eviction is now recency-weighted (decay)** instead of pure LFU: items are scored by `(access_count + 1)` decayed on an exponential half-life over time since last access, so a steadily-used recent item outranks one hit many times long ago. Pinned items remain exempt (#195)
- **Structure-aware fallback compression** — the generic (last-resort) handler now summarizes long multi-line output as head + tail lines with error/warn lines surfaced from the elided middle, and long single-block output as a head + tail window, instead of a blind first-500-chars truncation. Deterministic, no LLM. Small error-dense logs pass through in full (#198, closes #187)
- **Compact generic-JSON summaries** — the JSON fallback emits its truncated summary without pretty-print indentation (smaller payload, still fully readable; keys kept verbatim) (#196)
- **README repositioned** around mcp-recall's MCP-specific niche, with accurate framing against Claude's native context tooling (Claude Code microcompaction; API context editing, compaction, memory tool) (#192)
- `src/db/index.ts` (899 lines) split into five focused modules (`types`, `schema`, `chunking`, `queries`, `analytics`); barrel re-export, callers unchanged (#170)
- `src/profiles/commands.ts` (901 lines) split into `shared` / `cmd-local` / `cmd-catalog` / `cmd-test` with a thin dispatcher; callers unchanged
- `src/handlers/bash.ts` (699 lines) split into focused per-tool modules (#177, #179)
- Replaced magic numbers and weak error types across the codebase (#178)
- `CLAUDE.md` updated to reflect current architecture (`log.ts`, `format.ts`, `tools.ts`, `install/`, `learn/`, `profiles/`) and CLI commands
- CI pins Bun to 1.3.14 for reproducibility (#181)

### Docs

- Design specs recorded for the deferred/decided roadmap items: #187 (shipped as the fallback change above), #188 (Anthropic memory-tool backend — deferred), #189 (hybrid FTS + embeddings — deferred) (#197)

---

## [1.8.0] — 2026-04-08

### Added

- Bash handler: `gh` CLI routing — list output compressed to count + first 10 rows, check output to pass/fail summary, view output to key-value metadata (#143)
- Bash handler: JSON stdout detection — any command whose stdout is valid JSON is routed through the JSON handler instead of the generic shell cap (#143)
- Six new secret detection patterns: GCP service account key, Azure storage connection string, Stripe secret/restricted key, SendGrid API key, Twilio Account SID, npm publish token (#158)
- `src/log.ts` — unified `log.info/warn/error/debug` interface writing to stderr with consistent `[mcp-recall] level:` prefix; `log.debug` is gated on `RECALL_DEBUG=1` (#159)
- Concurrent DB access tests covering two-writer data integrity, reader-during-delete non-blocking, and busy timeout behaviour (#162)
- Stress tests for 1,000 item eviction, 2 MB payload chunking, 500-item dedup, and near-zero size cap — gated behind `RECALL_STRESS=1` (#163)

### Changed

- Handler dispatch refactored from a 13-branch `if/else` chain to a `HANDLER_REGISTRY` array — adding a new handler is now a single entry, priority is explicit via array order (#161)
- `PRAGMA busy_timeout=5000` added to `getDb()` — writers now retry for up to 5 s under lock contention instead of failing immediately with `SQLITE_BUSY` (#162)

### Fixed

- Guard hook handlers against malformed or empty JSON input — hooks that receive bad JSON now fail open (empty `{}` response) rather than crashing (#156)
- Hardened error handling in DB migrations, VACUUM, install, and MCP server exit — stale lock files cleaned up on exit (#157)
- Diagnostic log format standardised across all call sites — replaced ad-hoc `process.stderr.write('[recall] ...')` calls with `log.*` (#159)
- `PRAGMA auto_vacuum=INCREMENTAL` set at DB open; bulk deletes now call `PRAGMA incremental_vacuum` instead of blocking `VACUUM` (#160)

---

## [1.7.0] — 2026-03-13

### Fixed

- Renamed `saveToCommunitDir` → `saveToCommunityDir` (typo)
- Corrected community profile path in `docs/profile-schema.md` (`<id>.toml` → `<id>/default.toml`) (#135)

### Added

- `mcp-recall install` now writes a `<!-- BEGIN mcp-recall -->` instruction block to `~/.claude/CLAUDE.md` so Claude knows to call `recall__context()`, `recall__retrieve()`, `recall__search()`, `recall__note()`, and `recall__pin()` appropriately (#136)
- `mcp-recall uninstall` removes the CLAUDE.md block cleanly (#136)
- `mcp-recall status` shows a `~/.claude/CLAUDE.md` row and includes it in the fully-installed check (#136)
- New `docs/quickstart.md` — 2-minute getting-started guide with manual CLAUDE.md snippet for marketplace installs (#136)
- `README.md`: `mcp-recall status` output example; new Updating section; `[profiles] verify_signature` config block; `recall__` prefix convention explained; quickstart link (#135, #136, #137)
- `docs/profile-schema.md`: `description` as required field; numeric ceiling limits; Manifest signature verification section for `profiles.verify_signature` and `--skip-verify` (#135)
- `docs/profiles-quickstart.md`: `--skip-verify` examples (#135)
- `docs/troubleshooting.md`: new entry for stale binary path after upgrade (#135)

---

## [1.6.0] — 2026-03-12

### Added

- Five new Bash tool handlers: git status, package install (npm/bun/yarn/pnpm/pip), test runners (pytest, jest, bun test, vitest, go test), docker ps, and build tools (make/just) — compressed output instead of raw terminal walls (#119)
- `profiles info <name>` — full metadata for any profile: version, description, mcp_pattern, author, mcp_url, source tier, file path; manifest-first with local fallback for offline use (#122)
- `profiles available` — lists community catalog with install status and optional `--verbose` for mcp_url (#122)
- Friendly short names throughout: `profiles list`, `profiles install`, `profiles remove` all accept short names (e.g. `grafana` instead of `mcp__grafana`); TTY-aware picker on ambiguous match (#122)
- `--help` and `--version` flags, `completions` subcommand, `profiles list --machine-readable` (#123)
- `--all` flag for `profiles seed` (#125)
- Profile seeding discoverability improvements (#126)
- `recall__context` output now includes generated-at timestamp (#128)

---

## [1.5.1] — 2026-03-10

### Security

- Profile install now validates `id` and `file` fields from manifest against strict patterns — prevents path traversal and URL injection (#111)
- `profiles test` now checks denylist before processing — denylist-protected tools can no longer be passed to `getHandler` (#111)
- TOML strategy numeric fields (`max_depth`, `max_items`, `max_array_items`, `max_chars`, `max_chars_per_field`, `fallback_chars`) now enforce upper bounds at load time — prevents stack overflow or heap exhaustion via crafted profiles (#111)
- Terminal output in `profiles list` now strips ANSI escape sequences and control characters — prevents escape injection via malicious profile metadata (#111)
- Downloaded profile content verified against SHA256 hashes in manifest before writing to disk (#111)

### Fixed

- AWS secret regex used PCRE `(?i:...)` syntax that silently never matched in JavaScript — now uses `/i` flag (#103)
- MCP server tool handlers now catch errors and return text instead of crashing (#103)
- FTS5 queries sanitized to prevent syntax errors from user input (#103)
- `PRAGMA optimize` moved from DB open (no-op) to close (#103)
- MCP server version synced with package.json (was hardcoded 1.0.0) (#103)

### Changed

- README: new tagline — "Your context window is finite. MCP tool outputs aren't. mcp-recall bridges the gap." (#110)
- README: new "The full context stack" section positions mcp-recall in the broader MCP ecosystem (#110)
- README: simplified *How it works* diagram — 4-node overview with detailed pipeline in collapsible section (#110)
- Denylist regex patterns cached — eliminated ~17 compilations per hook call (#103)
- `getProjectKey` result cached — eliminated `spawnSync` per hook call (#103)
- Store + chunk inserts wrapped in a transaction for atomicity and write perf (#103)
- Deduplicated `formatBytes` into shared `src/format.ts` (#103)
- Secret scan consolidated from two passes to one (#103)

---

## [1.5.0] — 2026-03-03

### `mcp-recall install` / `uninstall` / `status`

Removes the biggest install friction — no more manually editing `~/.claude.json` and `~/.claude/settings.json`.

```bash
mcp-recall install [--dry-run]   # write MCP server + hooks, idempotent
mcp-recall uninstall             # remove all entries, leave other hooks intact
mcp-recall status                # verify config entries + build artifacts exist
```

Writes are atomic (temp file → rename). Existing hooks from other tools are never touched. Re-running after a `bun run build` updates stale paths in place.

### Stripe compression handler

New TypeScript handler for all `mcp__stripe__*` tools. Formats amounts correctly — Stripe stores values in the smallest currency unit (`250000` = **$2,500.00**, not `250000`). Zero-decimal currencies (JPY, KRW, etc.) handled separately.

Per-tool routing: customers, invoices, payment intents, subscriptions, products, prices, disputes, payment links, balance, account info. Mixed `search_stripe_resources` results routed per item by `object` field. Handles both Stripe list responses (`{ object: "list", data: [...] }`) and single-object responses from create/update/cancel tools.

---

## [1.4.0] — 2026-03-03

### Three new TypeScript compression handlers

**GitLab** (`mcp__gitlab__*`) — mirrors the GitHub handler with GitLab field names: `iid` (internal ID), `title`, `state`, `description` excerpt (200 chars), `labels` (plain string array), `web_url`. Single items and arrays (first 10 + overflow count).

**Database query results** (tool name contains `postgres`, `mysql`, `sqlite`, or `database`) — handles three common response shapes: node-postgres `{rows, fields}`, bare array of row objects, and `{results}` wrapper. Emits row/column count header, column names, and first 10 rows as `col=value` pairs.

**Sentry error events** (tool name contains `sentry`) — extracts exception type + message, level, environment, release, and abbreviated event ID. Shows the last 8 stack frames (innermost/most relevant). Drops breadcrumbs, SDK metadata, and full request headers — typically reduces 15–50 KB events by 95%+.

---

## [1.3.0] — 2026-03-03

### `mcp-recall profiles test`

New subcommand to apply a profile to real input and inspect the result — completes the contributor loop.

```bash
mcp-recall profiles test mcp__jira__search_issues --stored recall_abc123
mcp-recall profiles test mcp__stripe__list_customers --input fixture.json
```

Shows which profile matched (ID, tier, pattern, file, strategy), input and output sizes, compression percentage, and the full summary as Claude would receive it. Accepts input from a stored item (`--stored <id>`) or a local file (`--input <file>`).

### Password manager denylist hardening

Eight additional password managers added to the built-in denylist: `mcp__bitwarden__*`, `mcp__lastpass__*`, `mcp__dashlane__*`, `mcp__keeper__*`, `mcp__hashicorp_vault__*`, `mcp__vault__*`, `mcp__doppler__*`, `mcp__infisical__*`. These use tool names like `get_item`, `list_logins`, and `vault read` that don't contain `*secret*`/`*credential*` keywords — explicit entries ensure they're always blocked.

---

## [1.2.0] — 2026-03-03

### Hot cache in `recall__context`

The context snapshot injected at session start now includes a **"Hot from last session"** section: the top accessed items from the previous session, ordered by access count. Items already in pinned, notes, or recent are excluded so nothing appears twice. Helps orient Claude toward the output it retrieved most heavily in the previous session.

### Per-tool breakdown in `recall__stats`

`recall__stats` now includes a **"By tool"** table sorted by original size, showing item count, raw → compressed sizes, and reduction percentage for every tool in the store. Makes it easy to see which MCPs are generating the most context pressure.

### `mcp-recall profiles retrain`

New subcommand: scans stored session data and suggests field paths to add to existing `json_extract` profiles, using frequency analysis across real tool outputs.

```bash
mcp-recall profiles retrain            # dry-run — print suggestions
mcp-recall profiles retrain --apply    # append new fields to matching profiles
mcp-recall profiles retrain --depth 4  # scan deeper (default: 3 levels, a.b.c)
mcp-recall profiles retrain jira       # limit to tools matching "jira"
```

Suggestions require ≥3 stored outputs. Fields appearing in ≥50% of outputs are shown with frequency percentages. `--apply` is additive (never removes existing fields) and bumps the patch version automatically.

Per-profile depth override: add `[retrain] max_depth = N` to any profile TOML.

→ [Full retrain guide](docs/retrain.md)

### Community profiles

Three new profiles added to [sakebomb/mcp-recall-profiles](https://github.com/sakebomb/mcp-recall-profiles): **Vercel**, **HubSpot**, **Google Calendar**. Total: 9 profiles.

### Stats

431 tests, 0 failures (+35 new tests).

---

## [1.1.0] — 2026-03-03

### TOML profile system

Declarative TOML profiles extend compression to any MCP — no TypeScript required. Three strategies: `json_extract` (extract specific fields), `json_truncate` (depth-limited rendering), `text_truncate` (character cap). Priority chain: user → community → bundled → TypeScript handlers → generic.

User profiles: `~/.config/mcp-recall/profiles/<id>/default.toml`

### `mcp-recall profiles` CLI

Seven subcommands for managing profiles:

```bash
mcp-recall profiles list              # show all installed profiles
mcp-recall profiles seed              # install community profiles for detected MCPs
mcp-recall profiles install <id>      # install a specific community profile
mcp-recall profiles update            # update all installed community profiles
mcp-recall profiles remove <id>       # remove a community profile
mcp-recall profiles feed profile.toml # contribute a profile to the community
mcp-recall profiles check             # detect pattern conflicts
```

### `mcp-recall learn`

Auto-generates TOML profile templates by spawning each MCP server, calling `tools/list`, and inferring field names from tool names and descriptions.

```bash
mcp-recall learn            # generate profiles for all MCPs in ~/.claude.json
mcp-recall learn --dry-run  # preview without writing
mcp-recall learn jira       # generate for a specific server
```

### Bundled Jira profile

`profiles/mcp__jira/default.toml` ships with mcp-recall — Jira compression works with no install step.

### Community profiles repo

Shared profiles at [sakebomb/mcp-recall-profiles](https://github.com/sakebomb/mcp-recall-profiles). Launch profiles: Jira (bundled), Confluence, Gmail, AWS, GCP, Figma.

### Stats

396 tests, 0 failures (+51 new tests).

---

## [1.0.0] — 2026-03-02

Initial public release.

### Hook pipeline

- **PostToolUse hook** intercepts all `mcp__*` tool outputs and the native `Bash` tool. Compresses, stores full content in SQLite, and returns a brief summary to Claude. Deduplicates identical calls via `sha256(tool_name + input)` — repeated calls return a `[cached]` header without re-compression.
- **SessionStart hook** records each active day, prunes expired entries, and injects a compact context snapshot before the first message (pinned items, notes, recently accessed items). Capped at 2000 chars with a truncation notice.
- **Denylist** — built-in glob patterns block credential tools (`*secret*`, `*token*`, `*password*`, `*key*`, `*auth*`, `mcp__1password__*`, etc.). Configurable via `denylist.additional` and `denylist.override_defaults`.
- **Secret detection** — 10 patterns (PEM headers, SSH private keys, GitHub PATs, OpenAI, Anthropic, AWS, Bearer tokens). Outputs matching any pattern are skipped and logged.
- **Project key** — stable 16-char SHA256 hash of the git root path; falls back to CWD.
- **Config** — TOML at `~/.config/mcp-recall/config.toml` (Zod-validated); override via `RECALL_CONFIG_PATH`.

### Compression handlers

| Handler | Matches | Strategy |
|---------|---------|----------|
| Bash | native `Bash` tool | CLI-aware: git diff → file-level stats; git log → 20-commit cap; terraform plan → resource actions; fallback → shell |
| Playwright | `playwright` + `snapshot` in tool name | Interactive elements, visible text, headings. Drops aria noise. |
| GitHub | `mcp__github__*` | Number, title, state, body (200 chars), labels, URL. First 10 + overflow. |
| Shell | `bash`, `shell`, `terminal`, `run_command`, `ssh_exec`, `exec_command`, `remote_exec`, `container_exec` | ANSI + SSH noise stripping. Structured JSON support. 50-line stdout cap, 20-line stderr cap. |
| Linear | `linear` in tool name | Identifier, title, state, priority, description (200 chars), URL. |
| Slack | `slack` in tool name | Channel, timestamp, user, message text (200 chars). First 10 + overflow. |
| Tavily | `tavily` in tool name | Query, synthesized answer, per-result title/URL/150-char snippet. Drops raw_content/score. First 10 + overflow. |
| Filesystem | `mcp__filesystem__*` or `read_file`/`get_file` | Line count + first 50 lines. |
| CSV | `csv` in tool name or content-based | Headers + first 5 data rows + row/col count. |
| Generic JSON | Unmatched JSON output | Depth-3 limit, arrays capped at 3 items. |
| Generic text | Everything else | First 500 chars. |

### MCP server tools

Ten `recall__*` tools available in every Claude session:

- **`recall__retrieve`** — fetch stored content by ID; pass `query` for an FTS excerpt focused on the relevant section
- **`recall__search`** — FTS search (BM25) across all stored outputs; each result includes a content snippet
- **`recall__forget`** — delete by id / tool / session / age / all; `force: true` overrides pin protection
- **`recall__list_stored`** — paginated browse; sortable by recent, accessed count, or size
- **`recall__stats`** — aggregate efficiency report with pin suggestions and stale item alerts
- **`recall__pin`** — pin/unpin items; pinned items are exempt from expiry and LFU eviction
- **`recall__note`** — store arbitrary text as project memory; searchable like any stored item
- **`recall__export`** — JSON dump of all stored items, oldest-first
- **`recall__session_summary`** — per-session digest: tool breakdown, top accessed, pinned items, notes
- **`recall__context`** — session orientation: pinned items, notes, recently accessed, last session headline

### Storage

- SQLite + FTS5 at `~/.local/share/mcp-recall/<project-key>.db`
- FTS chunking — content split into overlapping 512-char chunks for precise snippet retrieval on long documents
- Access tracking — `access_count` and `last_accessed` per item; LFU eviction when store exceeds `max_size_mb`
- Session-day expiry — counts active Claude Code days, not calendar days; vacations don't drain your stored context

---

[Unreleased]: https://github.com/sakebomb/mcp-recall/compare/v1.24.1...HEAD
[1.24.1]: https://github.com/sakebomb/mcp-recall/compare/v1.24.0...v1.24.1
[1.24.0]: https://github.com/sakebomb/mcp-recall/compare/v1.23.0...v1.24.0
[1.23.0]: https://github.com/sakebomb/mcp-recall/compare/v1.22.0...v1.23.0
[1.22.0]: https://github.com/sakebomb/mcp-recall/compare/v1.21.0...v1.22.0
[1.21.0]: https://github.com/sakebomb/mcp-recall/compare/v1.20.0...v1.21.0
[1.20.0]: https://github.com/sakebomb/mcp-recall/compare/v1.19.0...v1.20.0
[1.19.0]: https://github.com/sakebomb/mcp-recall/compare/v1.18.1...v1.19.0
[1.18.1]: https://github.com/sakebomb/mcp-recall/compare/v1.18.0...v1.18.1
[1.18.0]: https://github.com/sakebomb/mcp-recall/compare/v1.17.0...v1.18.0
[1.17.0]: https://github.com/sakebomb/mcp-recall/compare/v1.16.1...v1.17.0
[1.16.1]: https://github.com/sakebomb/mcp-recall/compare/v1.16.0...v1.16.1
[1.16.0]: https://github.com/sakebomb/mcp-recall/compare/v1.15.2...v1.16.0
[1.15.2]: https://github.com/sakebomb/mcp-recall/compare/v1.15.1...v1.15.2
[1.15.1]: https://github.com/sakebomb/mcp-recall/compare/v1.15.0...v1.15.1
[1.15.0]: https://github.com/sakebomb/mcp-recall/compare/v1.14.5...v1.15.0
[1.14.5]: https://github.com/sakebomb/mcp-recall/compare/v1.14.4...v1.14.5
[1.14.4]: https://github.com/sakebomb/mcp-recall/compare/v1.14.3...v1.14.4
[1.14.3]: https://github.com/sakebomb/mcp-recall/compare/v1.14.2...v1.14.3
[1.14.2]: https://github.com/sakebomb/mcp-recall/compare/v1.14.1...v1.14.2
[1.14.1]: https://github.com/sakebomb/mcp-recall/compare/v1.14.0...v1.14.1
[1.14.0]: https://github.com/sakebomb/mcp-recall/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/sakebomb/mcp-recall/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/sakebomb/mcp-recall/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/sakebomb/mcp-recall/compare/v1.10.1...v1.11.0
[1.10.1]: https://github.com/sakebomb/mcp-recall/compare/v1.10.0...v1.10.1
[1.10.0]: https://github.com/sakebomb/mcp-recall/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/sakebomb/mcp-recall/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/sakebomb/mcp-recall/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/sakebomb/mcp-recall/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/sakebomb/mcp-recall/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/sakebomb/mcp-recall/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/sakebomb/mcp-recall/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/sakebomb/mcp-recall/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/sakebomb/mcp-recall/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/sakebomb/mcp-recall/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/sakebomb/mcp-recall/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/sakebomb/mcp-recall/releases/tag/v1.0.0
