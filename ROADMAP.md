# Roadmap

What mcp-recall is aiming at, what it is deliberately *not* becoming, and where the
two long-horizon ideas sit. This is a statement of **direction**, not a
dated plan — a solo open-source project makes no delivery promises. For detailed
per-phase status, see the phase table in [CLAUDE.md](CLAUDE.md); for the shape of
the system, [docs/architecture.md](docs/architecture.md).

## Status: works alongside what users already run (since 2026-12-03)

The pipeline is settled and maintained: beyond the fixes listed below, no
changes are planned to what mcp-recall summarizes, stores or retrieves.
Reporting on what it does is in scope. The work now is fitting into setups
people already have: the other tools in their hooks, the coding agent they use,
and how they verify what they download. Releases ship on the weekly train
([CONTRIBUTING.md](CONTRIBUTING.md#releases)).

The previous focus, adoption and visible effect, ended on 2026-12-03 when its
last issue closed: `mcp-recall stats`, a self-test and status line, a "what
happens next" install message, and a one-line install script all shipped in
1.23.0. This one, like that one, rests on the maintainer's judgment, not on a
study: someone who already runs other tools adopts one more only if it adds to
them without breaking them.

It ends when the open issues labelled
[`alongside`](https://github.com/sakebomb/mcp-recall/labels/alongside) are closed.
The project then returns to fixes only, with other coding agents still added on
request.

Three kinds of work are in scope, beyond the fixes listed under
[What always gets fixed](#what-always-gets-fixed):

- **Other tools in the same hooks.** mcp-recall must not fight a tool that also
  rewrites output. rtk is checked against 1.3.0, and `mcp-recall status` warns
  when rtk's PostToolUse hook also rewrites Bash output
  ([#517](https://github.com/sakebomb/mcp-recall/issues/517),
  [install guide](docs/install.md#running-alongside-rtk)).
- **Verifying a download without `gh`.** A release binary should be checkable
  with a signature that does not depend on the release host
  ([#513](https://github.com/sakebomb/mcp-recall/issues/513)).
- **Running under other coding agents**, begun in
  [#458](https://github.com/sakebomb/mcp-recall/issues/458). The same hook
  pipeline serves each agent through a thin adapter that translates shapes and
  adds no logic: pi, grok and OpenCode so far. An agent qualifies only if it can
  rewrite a tool's output before the model sees it;
  [#473](https://github.com/sakebomb/mcp-recall/issues/473) records which others
  do, and the README's [Where it runs](README.md#where-it-runs) table gives each
  agent's status. An agent whose documented hooks qualify but that no maintainer
  can test, such as Copilot CLI, is built on request. An agent whose hooks do
  not qualify yet, such as Codex CLI, does not hold this focus open: #473 closes
  once every qualifying agent has an adapter or an on-request issue, and the
  wait on Codex's upstream hooks is tracked in
  [#519](https://github.com/sakebomb/mcp-recall/issues/519).

Beyond the fixes in [What always gets fixed](#what-always-gets-fixed), changes
to what is summarized, stored or retrieved are not planned. That follows the paired task-success studies in
[#414](https://github.com/sakebomb/mcp-recall/issues/414), with an exit rule
agreed before they ran. Where sessions were long enough to compact, mcp-recall
made them compact less often, and on Haiku it made them cheaper. No study found a
change in solved tasks that could be told apart from chance, in either
direction. The one apparent harm signal, in the first pilot, did not recur.
Agents almost never called a `recall__*` tool to fetch stored output. The summaries do the work; the
retrieval side has not shown that it earns more investment.

## The bet

mcp-recall occupies one specific gap: **layer ③ of the context stack** (see the
[README](README.md#how-it-compares)). Claude Code delivers an **MCP** result
below its limit (25,000 tokens or 50,000 characters) into the window whole. A
larger one is saved to a file that Claude must read in chunks. Neither is
searchable in a later session. mcp-recall intercepts MCP (and Bash) output
*before* it reaches the window. It delivers a summary instead, stores the full
payload locally, and keeps it retrievable by full-text search across sessions.

Everything below is judged against that bet. A change that sharpens the
MCP-output-capture-and-retrieval story is in scope; a change that turns the
project into a different kind of tool is not — however useful that other tool
might be.

## What always gets fixed

Whatever the focus, work lands in these areas. Anything outside them and outside
the three kinds of work above is not planned.

- **Robustness & store lifecycle** — the store must be safe to leave running for
  months: correct eviction, disk reclamation (`gc`), dedup, and no silent
  data-loss edges. Correctness of the delete path outranks everything else.
- **Summary quality** — a summary is judged on what Claude can still act on, not
  on bytes saved. A handler that keeps less of what Claude went on to use than a
  same-size cut of the raw output (`bun run fidelity`, `bun run quality`,
  [docs/benchmarks.md](docs/benchmarks.md)) is a bug to fix, not a feature to add.
  A new or improved handler counts as a summary-quality fix when it beats that
  same baseline, keeping more of what Claude uses than a same-size cut of the
  raw output; open an issue first if unsure.
- **Compatibility** — keeping up with Claude Code's hook and tool-output formats,
  Bun, and the MCP servers whose output the handlers parse.
- **Docs accuracy** — the docs should never overstate what the code does.
- **Profiles** — community profiles are data in their own repository, so new and
  corrected profiles stay welcome.

## On the horizon (not planned)

Two filed ideas are genuine extensions of the bet. Both add to the pipeline, so
neither is being built; if one ever ships, it ships as described here.

- **Anthropic memory-tool backend** ([#188](https://github.com/sakebomb/mcp-recall/issues/188))
  — expose mcp-recall's verbatim + FTS store as a backend behind the API memory
  tool. A natural fit: the memory tool is a model-managed *summary* scratchpad with
  no verbatim retrieval, which is exactly what mcp-recall already provides. Deferred
  on effort, not on scope.
- **Optional local hybrid FTS + embeddings**
  ([#189](https://github.com/sakebomb/mcp-recall/issues/189)) — semantic recall
  alongside the deterministic FTS index. **Opt-in only, never a default
  requirement** — the default retrieval path stays zero-heavy-dependency (see
  non-goal 4). If it lands, it is a flag, not a baseline.

## Non-goals

The boundaries that keep the project focused. Each is a door deliberately left
closed; reopening one is a direction change, not a feature request.

1. **Not conversational or semantic memory.** mcp-recall stores *raw tool outputs*
   verbatim — it does not distill a model of the conversation, build a knowledge
   graph, or summarize what happened. That is a different product (mem0, Letta,
   Zep, and similar occupy it). Keeping to raw-output capture is what makes
   verbatim retrieval and secret-safe storage tractable. `recall__note`,
   `recall__pin` and `recall__context` stay as they are: small per-project
   markers beside the stored output, not a memory layer. Long-term memory
   belongs in a dedicated memory tool, and these will not grow toward one.
2. **Won't intercept the built-in `Read` / `Grep` / `Glob` tools.** Claude Code's
   `PostToolUse` output-replacement only supports MCP tools and `Bash`; the other
   built-ins can't be intercepted, and Claude Code already manages their output
   natively. Scope is MCP + Bash, by platform and by design — mcp-recall does not try
   to beat the native path for built-ins.
3. **No cloud, hosted service, telemetry, or accounts.** Local-first, per-project
   SQLite, no server to run and no phone-home. There is no plan for a sync backend
   or a hosted tier; your stored output stays on your disk.
4. **The default retrieval path stays zero-heavy-dependency.** Deterministic
   SQLite FTS5, no required embeddings model or ML runtime to install or run. Any
   semantic-search support (see #189) is opt-in and additive — it never becomes a
   precondition for using mcp-recall.

## Proposing a change of direction

A non-goal is not permanent, but changing one is a deliberate decision, not a
drive-by PR. Open an issue that names the non-goal and argues why the bet has
changed. The same goes for a change to what is summarized, stored or retrieved:
bring evidence the studies in #414 did not have. Fixes inside what always gets fixed,
and work on the three kinds in scope, are welcome without ceremony; see
[CONTRIBUTING.md](CONTRIBUTING.md).
