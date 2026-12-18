# Contributing to mcp-recall

Issues and PRs welcome. For significant changes, open an issue first to discuss the approach.

New here? [docs/architecture.md](docs/architecture.md) explains how the system fits together — the capture pipeline, module map, and the invariants a change must not break. This file has the step-by-step recipes.

## Setup

```bash
git clone https://github.com/sakebomb/mcp-recall
cd mcp-recall
bun install        # installs deps and wires the pre-commit hook via 'prepare'
bun test           # verify everything passes
```

**Prerequisites**: [Bun](https://bun.sh) ≥ 1.1.0.

## Development workflow

- `bun test` — run all tests
- `bun test --watch` — watch mode
- `bun run typecheck` — `tsc --noEmit`
- `bun run build` — bundle `src/` → `plugins/mcp-recall/dist/` (required before commit if you change `src/`)
- `bun run dev` — MCP server in watch mode

The pre-commit hook (`bun install` wires it automatically) detects staged `src/` changes and runs `bun run build` + stages the updated `dist/` files. You won't need to run it manually.

## Branch naming

| Prefix | Use |
|--------|-----|
| `feat/` | New feature |
| `fix/` | Bug fix |
| `refactor/` | Code change with no behaviour change |
| `test/` | Test-only change |
| `chore/` | Tooling, docs, config |

## Signing off commits (DCO)

mcp-recall is licensed under Apache-2.0, and contributions are accepted under the same licence. Every commit in a PR needs a `Signed-off-by` line naming its author, which certifies the [Developer Certificate of Origin](https://developercertificate.org/): you wrote the change, or otherwise have the right to submit it under the project's licence.

`git commit -s` adds the line. The `DCO` check fails a PR with a commit that lacks it, or whose sign-off names someone other than the commit's author. To fix the last commit, run `git commit --amend -s --no-edit`; to fix all of them, `git rebase --signoff main`. Then force-push. Commits by bot accounts, such as Dependabot, are exempt.

## Testing

- New features require tests. Bug fixes require regression tests.
- Test files: `tests/<module>.test.ts` using Bun's native test runner.
- Name tests: `"<what> <expected>"` — e.g. `"storeOutput returns hydrated row"`.
- All tests must pass before opening a PR (`bun test`).
- Call `resetConfig()` in `afterEach` for config tests to prevent cache bleed.
- Use `":memory:"` for DB tests and call `closeDb()` in `afterEach`.

### Judging a compression change

Bytes saved rewards dropping content, so judge a change to what Claude receives with `bun run fidelity` as well (#352). It replays the Bash results in your transcripts and scores how much of what Claude went on to use each summary still contains, beside bytes saved, per command family. It prints totals only. To compare two revisions, check each out in a worktree and pass `--root <worktree>`. The run fails if its controls do: pass-through must score 100% and the first line alone must score low.

`bun run quality` is the public counterpart (#390): the same question, asked over a checked-in corpus in `benchmark/corpus/` rather than your transcripts, so anyone gets the same table. When a change moves it, `bun test` fails until you run `bun run quality --write` and commit `benchmark/results.md` and `docs/benchmarks.md`, whose results block it regenerates, so the quality effect shows in the PR diff. [docs/benchmarks.md](docs/benchmarks.md) explains the method and how to read the table. The corpus cases are built by `scripts/quality-corpus.ts`; rerun it only to add or change a case, and say which tool version made it.

## Error contract

mcp-recall must never break a tool call under any failure condition. Every new code path that can fail must degrade gracefully to the original uncompressed output. See the [Error contract](README.md#error-contract) in the README.

## PR checklist

- [ ] Every commit is signed off (`git commit -s`)
- [ ] `bun test` passes
- [ ] `bun run typecheck` passes
- [ ] `bun run build` run if any `src/` files changed (pre-commit hook does this automatically)
- [ ] New tests added for new behaviour
- [ ] PR title < 70 characters
- [ ] PR body includes `## Summary` and `## Test plan`

## Releases

Fixes merge to `main` any day; releases ship on a weekly train.

- **Cutoff:** whatever is on `main` by Tuesday night goes in that week's release.
- **Release:** Wednesday morning, US Eastern, and only when something user-facing changed. A release is the maintainer's call; nothing publishes on its own.
- **Hotfix:** any day, but only for a security fix or a broken install or hook. Everything else waits for Wednesday.

Release-morning steps:

1. Dry-run the binaries job: `gh workflow run publish.yml --ref main`. It builds every target, smoke-tests the linux-x64 binary, keeps them as a 7-day workflow artifact, and publishes nothing. Its binaries report `<version>-dryrun.<sha>`, so they cannot pass for a release, and `install.sh` refuses that version by design: `install.sh` and `update` are checked by `ci.yml` on each PR, and again by the release run itself.
2. Open the release PR: bump `package.json` and both `plugin.json` files, date the `CHANGELOG.md` section, rebuild.
3. After it merges, tag the merge commit with a signed tag, then create the GitHub release from that tag. Without a pushed tag, `gh release create` makes an unsigned one itself, so `--verify-tag` refuses to go on without yours:

   ```bash
   git fetch origin
   sha="$(gh pr view <release-pr> --json mergeCommit --jq .mergeCommit.oid)"   # not main's tip: another PR may have merged since
   git tag -s v<version> "$sha" -m "v<version>"   # signed with your commit-signing key
   git -c gpg.ssh.allowedSignersFile=.github/allowed_signers tag -v v<version>   # must pass before pushing
   git push origin v<version>
   gh release create v<version> --verify-tag --title v<version> --notes-file notes.md
   ```

   `notes.md` is the release's dated `CHANGELOG.md` section, copied into a file.

   Tag from your own terminal, not from a Claude session or a `!` command: a session signs with its agent key, which GitHub also shows as Verified. `.github/allowed_signers` holds only the maintainer key, so the check above and `verify-release.yml` refuse any other signer from v1.25.0 on.

   `git config tag.gpgsign true` makes every `git tag -a` sign as well. The release runs `publish.yml`, which checks the tag matches `package.json` and stages the package on npm. Its `sign` job then waits for your approval of the `release-signing` environment, and signs `SHA256SUMS` with the release key ([Release signing key](#release-signing-key)). Only then does it attest the binaries and `install.sh` and attach them with `SHA256SUMS` and its signature.
4. Approve the staged version with 2FA: `npm stage list mcp-recall`, then `npm stage approve <stage-id>`, or approve it on npmjs.com. Nothing reaches npm until then. CI cannot approve, and the trusted publisher is stage-only, so CI cannot publish directly either.
5. Verify from a real download: `gh workflow run verify-release.yml`. It checks that the release tag is signed. On each platform's own runner, it then:
   - downloads the release's binaries and checks them against `SHA256SUMS`
   - checks the signature on `SHA256SUMS` with the code `mcp-recall update` uses
   - verifies their attestation
   - runs the one-line `install.sh` and install Option D
   - runs the binary checks and the macOS Gatekeeper workaround

   It also installs the npm package in a clean project and checks its provenance. Run it after approval, since the npm job fails until the version is live.

### Release signing key

Each release's `SHA256SUMS` is signed with one [minisign](https://jedisct1.github.io/minisign/) key (#513). Its public half is `RELEASE_PUBLIC_KEY` in `src/update/index.ts` and in `install.sh`; a test keeps the two equal. Its secret half is the `MINISIGN_SECRET_KEY` secret of the `release-signing` environment, which requires the maintainer's approval and is limited to release tags, so no other workflow run can sign.

The secret is stored without a password (`minisign -G -W`), since the job cannot type one: the environment's approval and secret storage protect it instead. Keep an offline copy of the secret key, since losing it forces a rotation.

**Rotating the key.** `mcp-recall update` goes straight to the latest release, so a user may skip any number of releases. A release signed with a new key is refused by every binary that holds only the old one. A rotation therefore needs `RELEASE_PUBLIC_KEY` to become a list holding both keys, shipped in a release signed with the old key, and then enough time for users to update through it. Until then, users on older binaries must reinstall. Rotate only if the secret key may have leaked.

## Contributing a profile

The easier contribution path — declarative TOML, no TypeScript, no clone of this repo needed. Profiles live in [sakebomb/mcp-recall-profiles](https://github.com/sakebomb/mcp-recall-profiles).

### Option A — use `retrain` to generate suggestions from your own usage data

If you've been using an MCP with mcp-recall already, it likely has stored outputs you can analyse:

```bash
mcp-recall profiles retrain          # see what fields appear frequently
mcp-recall profiles retrain --apply  # append suggestions to matching profiles
```

Verify the updated profile compresses as expected:

```bash
mcp-recall profiles test mcp__myservice__some_tool --stored <recall_id>
```

Then prepare for submission:

```bash
mcp-recall profiles feed ~/.config/mcp-recall/profiles/mcp__myservice/default.toml
```

→ [Full retrain guide](docs/retrain.md)

### Option B — write a profile from scratch

See [docs/profile-schema.md](docs/profile-schema.md) for the full schema and [sakebomb/mcp-recall-profiles/CONTRIBUTING.md](https://github.com/sakebomb/mcp-recall-profiles/blob/main/CONTRIBUTING.md) for the submission checklist.

---

## Adding a compression handler

Handlers are the best way to contribute. Each one targets a specific MCP tool (or family of tools) and reduces its output to an actionable summary. Check the [open issues](https://github.com/sakebomb/mcp-recall/issues?q=is%3Aopen+label%3Afeature) for handler requests, or open one yourself. Comment on an issue to claim it before starting.

> **Profiles first**: before writing a TypeScript handler, check whether a TOML profile would suffice. See [docs/profile-schema.md](docs/profile-schema.md#when-to-write-a-profile-vs-a-typescript-handler) for the decision table. Profiles are easier to write, review, and maintain.

### The contract

```ts
// src/handlers/types.ts
export interface CompressionResult {
  summary: string;     // what Claude sees instead of the full output
  originalSize: number; // byte size of the full content (always from extractText)
}

export type Handler = (toolName: string, output: unknown) => CompressionResult;
```

A handler receives the raw MCP `output` (which may be a `{ content: [{ type: "text", text: "..." }] }` wrapper or a plain string) and returns a compressed `summary` plus the `originalSize`.

**Rules:**
- Always call `extractText(output)` first and use its result for `originalSize`. Never measure the raw `output` object. A result with image or other non-text blocks never reaches a handler: the hook delivers it unchanged, because a text summary cannot carry the image (#441).
- **Never throw.** If `JSON.parse()` fails, a field is missing, or the shape is unexpected — return a graceful fallback (e.g. `{ summary: raw.slice(0, 500), originalSize }`). The handler is called inside a live hook; an unhandled exception breaks the tool call for the user.
- Return a result for every code path — no `undefined`, no `null`.
- Keep `summary` under ~1 KB for typical inputs. The goal is to give Claude enough to reason with, not a full reproduction.
- The function must be a named `const` export (e.g. `export const jiraHandler: Handler = ...`). The name shows up in `[recall:debug]` logs.

### Step 1 — Create the handler file

Use `src/handlers/slack.ts` as your reference — it's the simplest real-world example.

```ts
// src/handlers/jira.ts
/**
 * Jira handler — summarises issue and search results from the Jira MCP.
 * Extracts key, summary, status, assignee, and priority. Discards
 * description bodies, comment threads, and raw field metadata.
 */
import type { CompressionResult, Handler } from "./types";
import { extractText } from "./types";

const MAX_ISSUES = 10;

export const jiraHandler: Handler = (
  _toolName: string,
  output: unknown
): CompressionResult => {
  const raw = extractText(output);
  const originalSize = Buffer.byteLength(raw, "utf8");

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON — fall back to a plain text excerpt
    return { summary: raw.slice(0, 500), originalSize };
  }

  // ... extract the fields you care about ...

  return { summary: "...", originalSize };
};
```

### Step 2 — Register in the dispatcher

Open `src/handlers/index.ts`. Add your import, then add an entry to the `HANDLER_REGISTRY` array. Entries are matched top-to-bottom, first match wins — put more specific matches above generic ones.

```ts
// import
import { jiraHandler } from "./jira";

// add to HANDLER_REGISTRY, ordered by specificity:
const HANDLER_REGISTRY: HandlerMatcher[] = [
  // ... existing entries ...
  {
    match: (t) => t.includes("jira"),
    handler: jiraHandler,
  },
];
```

`match` receives the tool name and returns a boolean. The registry is only one step of dispatch — user and community TOML profiles are checked *before* it, and bundled profiles *after* it. That order is documented canonically in the JSDoc above `getHandler()`; read it there and keep it in sync if you change the dispatch.

### Step 3 — Capture a real fixture

The easiest way to write tests is to capture a real tool output first.

```bash
# Start Claude with debug logging
RECALL_DEBUG=1 claude

# Run the MCP tool you're targeting (e.g. ask Claude to search Jira)
# The hook logs will show: [recall:debug] intercepted mcp__jira__search_issues · 14.2KB
# If it falls through to genericHandler, the output isn't being matched yet

# Alternatively: add a temporary console.log in the handler during dev,
# or paste a real API response from the MCP tool's docs into a fixture file.
```

Save the captured output as a `const` in your test file — see the `LARGE_GITHUB_RESPONSE` fixture in `tests/hooks.test.ts` as a pattern.

### Step 4 — Write tests

Add a `describe` block to `tests/handlers.test.ts`. Aim for at least 5 tests:

```ts
import { jiraHandler } from "../src/handlers/jira";
import { getHandler } from "../src/handlers/index";

const JIRA_ISSUE = JSON.stringify({
  issues: [
    { key: "PROJ-1", fields: { summary: "Fix login bug", status: { name: "In Progress" }, assignee: { displayName: "Alice" }, priority: { name: "High" } } },
    { key: "PROJ-2", fields: { summary: "Add dark mode", status: { name: "Todo" }, assignee: null, priority: { name: "Medium" } } },
  ],
  total: 2,
});

describe("jiraHandler", () => {
  it("extracts issue key and summary", () => {
    const { summary } = jiraHandler("mcp__jira__search_issues", JIRA_ISSUE);
    expect(summary).toContain("PROJ-1");
    expect(summary).toContain("Fix login bug");
  });

  it("includes status and assignee", () => {
    const { summary } = jiraHandler("mcp__jira__search_issues", JIRA_ISSUE);
    expect(summary).toContain("In Progress");
    expect(summary).toContain("Alice");
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = jiraHandler("mcp__jira__search_issues", JIRA_ISSUE);
    expect(originalSize).toBe(Buffer.byteLength(JIRA_ISSUE, "utf8"));
  });

  it("handles MCP content wrapper", () => {
    const output = { content: [{ type: "text", text: JIRA_ISSUE }] };
    const { summary } = jiraHandler("mcp__jira__search_issues", output);
    expect(summary).toContain("PROJ-1");
  });

  it("returns fallback for non-JSON output", () => {
    const { summary } = jiraHandler("mcp__jira__search_issues", "plain text output");
    expect(typeof summary).toBe("string");
    expect(summary.length).toBeGreaterThan(0);
  });

  it("is routed by getHandler for mcp__jira__ tools", () => {
    const handler = getHandler("mcp__jira__search_issues", JIRA_ISSUE);
    expect(handler).toBe(jiraHandler);
  });
});
```

### Step 5 — Update the handler reference

Add a row to the handler table in [`docs/handlers.md`](docs/handlers.md) — a markdown table with three columns (handler name, what it matches, and the compression strategy):

```markdown
| Jira | tool name contains `jira` | Key, summary, status, assignee, priority. Lists: first 10 + overflow count. |
```

### PR checklist for handlers

- [ ] `bun test` passes
- [ ] `bun run typecheck` passes
- [ ] Handler is a named `const` export
- [ ] `extractText` used for `originalSize`
- [ ] No throws — every code path returns a `CompressionResult`
- [ ] ≥ 5 tests including: basic extraction, MCP wrapper, `originalSize`, fallback, dispatcher routing
- [ ] Row added to the handler table in `docs/handlers.md`
- [ ] Issue number referenced in PR title (e.g. `feat: Jira compression handler (#49)`)
