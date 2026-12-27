import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { playwrightHandler } from "../src/handlers/playwright";
import { githubHandler } from "../src/handlers/github";
import type { Handler } from "../src/handlers/types";
import { gitlabHandler } from "../src/handlers/gitlab";
import { filesystemHandler } from "../src/handlers/filesystem";
import { shellHandler, contentReadHandler, stripAnsi, stripSshNoise } from "../src/handlers/shell";
import { csvHandler, looksLikeCsv } from "../src/handlers/csv";
import { linearHandler } from "../src/handlers/linear";
import { slackHandler } from "../src/handlers/slack";
import { JSON_BUDGET, jsonHandler } from "../src/handlers/json";
import { genericHandler } from "../src/handlers/generic";
import { getHandler, extractText } from "../src/handlers/index";
import { getBashHandler, normalizeCommand, commandFingerprint, bashFingerprint, isBoundedRead, isContentRead, isFileRead, compoundHandler, gitDiffHandler, gitLogHandler, terraformPlanHandler, gitStatusHandler, gitRefsHandler, packageInstallHandler, testRunnerHandler, dockerPsHandler, buildToolHandler, ghHandler, compilerDiagnosticsHandler, grepHandler, lsHandler, findHandler } from "../src/handlers/bash";
import { DIFF_BODY_BYTES } from "../src/handlers/bash-git";
import { tavilyHandler } from "../src/handlers/tavily";
import { databaseHandler } from "../src/handlers/database";
import { sentryHandler } from "../src/handlers/sentry";
import { stripeHandler } from "../src/handlers/stripe";
import { clearProfileCache } from "../src/profiles/loader";
import { tmpdir } from "os";
import { join } from "path";

// Isolate profile loading for routing tests so that installed user/community
// profiles on the developer's machine don't interfere with handler dispatch.
function isolateProfiles() {
  const empty = join(tmpdir(), "nonexistent-recall-profiles");
  beforeEach(() => {
    process.env.RECALL_USER_PROFILES_PATH = empty;
    process.env.RECALL_COMMUNITY_PROFILES_PATH = empty;
    process.env.RECALL_BUNDLED_PROFILES_PATH = empty;
    clearProfileCache();
  });
  afterEach(() => {
    delete process.env.RECALL_USER_PROFILES_PATH;
    delete process.env.RECALL_COMMUNITY_PROFILES_PATH;
    delete process.env.RECALL_BUNDLED_PROFILES_PATH;
    clearProfileCache();
  });
}

// ---------------------------------------------------------------------------
// extractText
// ---------------------------------------------------------------------------

describe("extractText", () => {
  it("returns string as-is", () => {
    expect(extractText("hello")).toBe("hello");
  });

  it("extracts text from MCP content array", () => {
    const output = { content: [{ type: "text", text: "foo" }, { type: "text", text: "bar" }] };
    expect(extractText(output)).toBe("foo\nbar");
  });

  it("ignores non-text content items", () => {
    const output = { content: [{ type: "image", data: "abc" }, { type: "text", text: "hi" }] };
    expect(extractText(output)).toBe("hi");
  });

  it("falls back to JSON.stringify for unknown shapes", () => {
    const output = { foo: 42 };
    expect(extractText(output)).toBe(JSON.stringify(output));
  });

  it("drops image blocks from a top-level MCP content-block array", () => {
    const payload = chromeScreenshotPayload();
    const imageData = chromeImageData(payload);
    const text = extractText(payload);
    expect(text).toContain("ss_135241jnk");
    expect(text).toContain("1419x840");
    expect(text).toContain("jpeg");
    expect(text).toContain("Tab Context");
    expect(text).not.toContain(imageData);
  });

  // Claude Code hands some MCP servers' results to the hook in this shape (Playwright,
  // context7, Sentry). Stringifying it hid every line from the text handlers (#424).
  it("unwraps a text-only top-level content-block array to its text", () => {
    const payload = chromeTextOnlyPayload();
    expect(extractText(payload)).toBe("Scrolled down 400 pixels\n\n\nTab Context:\n- https://example.com/page\n- Title: Page");
    expect(extractText(JSON.stringify(payload))).toBe(extractText(payload));
  });
});

// ---------------------------------------------------------------------------
// playwrightHandler
// ---------------------------------------------------------------------------

describe("playwrightHandler", () => {
  const snapshot = [
    '- document "Page"',
    '  - heading "Welcome"',
    '  - button "Submit"',
    '  - textbox "Email"',
    '  - link "Home"',
    '  - statictext "Some visible text here"',
  ].join("\n");

  it("keeps interactive elements and visible text from a bare tree", () => {
    const { summary } = playwrightHandler("mcp__playwright__browser_snapshot", snapshot);
    for (const line of ['button "Submit"', 'textbox "Email"', 'link "Home"', 'heading "Welcome"', "Some visible text here"]) {
      expect(summary).toContain(line);
    }
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = playwrightHandler("mcp__playwright__browser_snapshot", snapshot);
    expect(originalSize).toBe(Buffer.byteLength(snapshot, "utf8"));
  });

  it("handles MCP content wrapper", () => {
    const output = { content: [{ type: "text", text: snapshot }] };
    expect(playwrightHandler("mcp__playwright__browser_snapshot", output).summary).toContain('button "Submit"');
  });

  it("returns fallback message for empty snapshot", () => {
    const { summary } = playwrightHandler("mcp__playwright__browser_snapshot", "");
    expect(summary).toContain("no interactive elements");
  });

  // The shape Playwright MCP 0.0.68 returns from navigate, click and snapshot, as
  // Claude Code hands it to the hook: a top-level text block array (#424).
  for (const [shape, payload] of [
    ["array", playwrightPagePayload()],
    ["JSON string", JSON.stringify(playwrightPagePayload())],
  ] as const) {
    it(`keeps every post's title, score, comment count and refs (${shape})`, () => {
      const { summary } = playwrightHandler("mcp__playwright__browser_navigate", payload);
      for (const kept of [
        "Page URL: http://forum/f/sports",
        "Page Title: sports",
        "await page.goto('http://forum/f/sports');",
        `heading "'Mission accomplished': Ukrainian peewee hockey team arrives" e61`,
        'link "129 comments" e72 → /f/sports/113275/mission-accomplished',
        "generic e81: 9569",
        'button "Upvote" e76',
        'heading "Iran football legend Daei will not attend World Cup" e92',
        "generic e112: 1266",
        "text: Submitted by",
        "time e68: 4 years ago",
        'searchbox "Search query" e20',
        "article e56",
      ]) {
        expect(summary).toContain(kept);
      }
    });
  }

  it("drops wrappers, cursor flags and nesting, and halves the page at least", () => {
    const payload = playwrightPagePayload();
    const { summary, originalSize } = playwrightHandler("mcp__playwright__browser_navigate", payload);
    expect(summary).not.toContain("[cursor=pointer]");
    expect(summary).not.toContain("/url:");
    expect(summary).not.toMatch(/^generic e\d+$/m);
    expect(summary).not.toMatch(/^\s+\S/m);
    expect(originalSize).toBe(Buffer.byteLength(extractText(payload), "utf8"));
    expect(Buffer.byteLength(summary, "utf8")).toBeLessThan(originalSize / 2);
  });

  it("does not repeat text a parent line already carries", () => {
    const { summary } = playwrightHandler("mcp__playwright__browser_navigate", playwrightPagePayload());
    expect(summary).toContain('link "5221026" e66');
    expect(summary).not.toContain("strong e67: 5221026");
  });

  it("keeps a clickable wrapper's ref even when it has no name or text", () => {
    const text = [
      "### Snapshot",
      "```yaml",
      "- generic [ref=e12] [cursor=pointer]:",
      "  - text: Buy now",
      "- generic [ref=e13]:",
      "  - text: Footer",
      "```",
    ].join("\n");
    const { summary } = playwrightHandler("mcp__playwright__browser_snapshot", [{ type: "text", text }]);
    expect(summary).toMatch(/^generic e12$/m);
    expect(summary).toContain("text: Buy now");
    expect(summary).not.toContain("e13");
  });

  it("keeps an evaluate result whole and caps console events, keeping every error", () => {
    const rows = Array.from({ length: 40 }, (_, i) => `  {"title": "Post ${i}", "votes": ${i * 7}}`);
    const warnings = Array.from({ length: 200 }, (_, i) => `- [WARNING] preload ${i} @ http://forum/search:0`);
    const text = [
      "### Result",
      "[", rows.join(",\n"), "]",
      "### Ran Playwright code",
      "```js",
      "await page.evaluate('() => posts()');",
      "```",
      "### Page",
      "- Page URL: http://forum/search?q=NBA",
      "### Events",
      "- New console entries: .playwright-mcp/console.log#L1-L201",
      ...warnings.slice(0, 100),
      "- [ERROR] Uncaught TypeError: x is undefined @ http://forum/app.js:12",
      ...warnings.slice(100),
    ].join("\n");
    const { summary } = playwrightHandler("mcp__playwright__browser_evaluate", [{ type: "text", text }]);
    for (const row of rows) expect(summary).toContain(row.trim());
    expect(summary).toContain("await page.evaluate('() => posts()');");
    expect(summary).toContain("- Page URL: http://forum/search?q=NBA");
    expect(summary).toContain("- [ERROR] Uncaught TypeError: x is undefined");
    expect(summary).toContain("- [WARNING] preload 0 @");
    expect(summary).not.toContain("- [WARNING] preload 199 @");
    expect(summary).toContain("(+196 more event lines)");
  });

  it("cuts a large result to its head and keeps the sections after it (#434)", () => {
    const rows = Array.from({ length: 2000 }, (_, i) => `  {"id": ${i}, "name": "item ${i}"}`);
    const text = [
      "### Result",
      "[", rows.join(",\n"), "]",
      "### Ran Playwright code",
      "```js",
      "await page.evaluate(() => window.items);",
      "```",
      "### Page",
      "- Page URL: http://shop/items",
    ].join("\n");
    const { summary, originalSize } = playwrightHandler("mcp__playwright__browser_evaluate", [{ type: "text", text }]);
    expect(summary).toContain(rows[0].trim());
    expect(summary).not.toContain(rows[1999].trim());
    expect(summary).toMatch(/… \(\+\d+(\.\d)?KB more in this section\)/);
    expect(summary).toContain("await page.evaluate(() => window.items);");
    expect(summary).toContain("- Page URL: http://shop/items");
    expect(Buffer.byteLength(summary)).toBeLessThan(originalSize / 4);
  });

  it("cuts a result that is one long line (#434)", () => {
    const text = `### Result\n${JSON.stringify(Array.from({ length: 5000 }, (_, i) => ({ id: i })))}`;
    const { summary } = playwrightHandler("mcp__playwright__browser_evaluate", [{ type: "text", text }]);
    expect(summary.startsWith('### Result\n[{"id":0}')).toBe(true);
    expect(summary).toContain("more in this section)");
    expect(Buffer.byteLength(summary)).toBeLessThan(5 * 1024);
  });
});

function playwrightPagePayload(): Array<Record<string, unknown>> {
  const nav = [
    "- generic [active] [ref=e1]:",
    "  - navigation:",
    '    - link "Jump to main content" [ref=e2] [cursor=pointer]:',
    '      - /url: "#main"',
    "  - navigation [ref=e4]:",
    "    - generic [ref=e5]:",
    '      - link "Home" [ref=e7] [cursor=pointer]:',
    "        - /url: /",
    "        - text: Postmill",
    "      - generic [ref=e15]:",
    "        - img [ref=e18]",
    '        - searchbox "Search query" [ref=e20]',
  ];
  // YAML single-quotes a line whose text holds ": " or a quote, doubling inner quotes.
  const q = (line: string) => (/'|: /.test(line) ? `'${line.replace(/'/g, "''")}':` : `${line}:`);
  const post = (r: number, title: string, slug: string, user: string, score: string, comments: number) => [
    `      - article [ref=e${r}]:`,
    `        - generic [ref=e${r + 1}]:`,
    `          - generic [ref=e${r + 2}]:`,
    `            - ${q(`heading "${title}" [level=1] [ref=e${r + 5}]`)}`,
    `              - ${q(`link "${title}" [ref=e${r + 6}] [cursor=pointer]`)}`,
    `                - /url: https://example.com/${slug}`,
    `            - paragraph [ref=e${r + 8}]:`,
    `              - generic [ref=e${r + 9}]:`,
    "                - text: Submitted by",
    `                - link "${user}" [ref=e${r + 10}] [cursor=pointer]:`,
    `                  - /url: /user/${user}`,
    `                  - strong [ref=e${r + 11}]: "${user}"`,
    `                - time [ref=e${r + 12}]: 4 years ago`,
    `          - navigation [ref=e${r + 13}]:`,
    `            - list [ref=e${r + 14}]:`,
    `              - listitem [ref=e${r + 15}]:`,
    `                - link "${comments} comments" [ref=e${r + 16}] [cursor=pointer]:`,
    `                  - /url: /f/sports/113275/${slug}`,
    `                  - strong [ref=e${r + 17}]: ${comments} comments`,
    `        - generic [ref=e${r + 19}]:`,
    `          - button "Upvote" [ref=e${r + 20}] [cursor=pointer]:`,
    `            - img [ref=e${r + 23}]`,
    `          - generic [ref=e${r + 25}]: "${score}"`,
    `          - button "Downvote" [ref=e${r + 26}] [cursor=pointer]:`,
  ];
  const yaml = [
    ...nav,
    "  - main [ref=e50]:",
    ...post(56, "'Mission accomplished': Ukrainian peewee hockey team arrives", "mission-accomplished", "5221026", "9569", 129),
    ...post(87, "Iran football legend Daei will not attend World Cup", "iran-football", "sirbarani", "1266", 40),
  ].join("\n");
  const text = [
    "### Ran Playwright code",
    "```js",
    "await page.goto('http://forum/f/sports');",
    "```",
    "### Page",
    "- Page URL: http://forum/f/sports",
    "- Page Title: sports",
    "- Console: 0 errors, 6 warnings",
    "### Snapshot",
    "```yaml",
    yaml,
    "```",
  ].join("\n");
  return [{ type: "text", text }];
}

// ---------------------------------------------------------------------------
// githubHandler
// ---------------------------------------------------------------------------

describe("githubHandler", () => {
  it("summarises a single issue object", () => {
    const issue = {
      number: 42,
      title: "Fix the thing",
      state: "open",
      html_url: "https://github.com/org/repo/issues/42",
      labels: [{ name: "bug" }, { name: "P1: High" }],
      body: "This is broken.",
    };
    const { summary } = githubHandler("mcp__github__issue_read", JSON.stringify(issue));
    expect(summary).toContain("#42");
    expect(summary).toContain('"Fix the thing"');
    expect(summary).toContain("[open]");
    expect(summary).toContain("bug");
    expect(summary).toContain("This is broken.");
  });

  it("summarises an array of items", () => {
    const issues = [
      { number: 1, title: "First", state: "open" },
      { number: 2, title: "Second", state: "closed" },
    ];
    const { summary } = githubHandler("mcp__github__list_issues", JSON.stringify(issues));
    expect(summary).toContain("#1");
    expect(summary).toContain("#2");
  });

  it("truncates arrays longer than 10 items", () => {
    const items = Array.from({ length: 15 }, (_, i) => ({ number: i + 1, title: `Item ${i + 1}`, state: "open" }));
    const { summary } = githubHandler("mcp__github__list_issues", JSON.stringify(items));
    expect(summary).toContain("5 more");
  });

  it("truncates long body excerpts", () => {
    const issue = { number: 1, title: "T", state: "open", body: "x".repeat(300) };
    const { summary } = githubHandler("mcp__github__issue_read", JSON.stringify(issue));
    expect(summary).toContain("…");
  });

  it("falls back gracefully for non-JSON text", () => {
    const { summary } = githubHandler("mcp__github__get_file_contents", "plain text response");
    expect(summary).toContain("plain text response");
  });

  it("reports originalSize in bytes", () => {
    const raw = JSON.stringify({ number: 1, title: "T", state: "open" });
    const { originalSize } = githubHandler("mcp__github__issue_read", raw);
    expect(originalSize).toBe(Buffer.byteLength(raw, "utf8"));
  });
});

// ---------------------------------------------------------------------------
// filesystemHandler
// ---------------------------------------------------------------------------

describe("filesystemHandler", () => {
  it("includes line count header", () => {
    const content = "line1\nline2\nline3";
    const { summary } = filesystemHandler("mcp__filesystem__read_file", content);
    expect(summary).toContain("3 lines");
  });

  it("shows all lines when under the limit", () => {
    const content = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n");
    const { summary } = filesystemHandler("mcp__filesystem__read_file", content);
    expect(summary).toContain("line 1");
    expect(summary).toContain("line 10");
    expect(summary).not.toContain("…");
  });

  it("truncates and marks when over 50 lines", () => {
    const content = Array.from({ length: 80 }, (_, i) => `line ${i + 1}`).join("\n");
    const { summary } = filesystemHandler("mcp__filesystem__read_file", content);
    expect(summary).toContain("showing first 50");
    expect(summary).toContain("…");
    expect(summary).not.toContain("line 51");
  });

  it("handles single-line content", () => {
    const { summary } = filesystemHandler("mcp__filesystem__read_file", "one line");
    expect(summary).toContain("1 line");
  });

  it("reports originalSize in bytes", () => {
    const content = "hello\nworld";
    const { originalSize } = filesystemHandler("mcp__filesystem__read_file", content);
    expect(originalSize).toBe(Buffer.byteLength(content, "utf8"));
  });
});

// ---------------------------------------------------------------------------
// jsonHandler
// ---------------------------------------------------------------------------

describe("jsonHandler", () => {
  const envelope = (result: unknown) => ({ results: [{ index: 0, status: "success", result }] });
  const repo = (i: number) => ({ type: "repo", path: `owner${i}/dataset-number-${i}`, repo_type: "dataset", private: false, likes: i, updated_at: `2026-10-${String(1 + (i % 28)).padStart(2, "0")}` });

  it("keeps every value of a document within the budget, however deep", () => {
    const obj = envelope({ uri: "hf://datasets/a/b", op: "ls", entries: [{ a: { b: { c: { d: "deep" } } } }] });
    const { summary } = jsonHandler("mcp__some__tool", JSON.stringify(obj));
    expect(JSON.parse(summary)).toEqual(obj);
  });

  it("emits compact, valid JSON", () => {
    const obj = envelope({ entries: Array.from({ length: 300 }, (_, i) => repo(i)) });
    const { summary } = jsonHandler("mcp__some__tool", JSON.stringify(obj));
    expect(summary).not.toContain("\n");
    expect(() => JSON.parse(summary)).not.toThrow();
  });

  it("stays within the budget for a large document", () => {
    const obj = envelope({ entries: Array.from({ length: 300 }, (_, i) => repo(i)), content: "x".repeat(50_000) });
    const { summary } = jsonHandler("mcp__some__tool", JSON.stringify(obj));
    expect(summary.length).toBeLessThanOrEqual(JSON_BUDGET);
  });

  it("cuts a long string under wrapper levels to the budget, keeping its start and the count it cut", () => {
    const content = Array.from({ length: 2000 }, (_, i) => `line ${i} of the dataset card`).join("\n");
    const { summary } = jsonHandler("mcp__hf__hf_fs", JSON.stringify(envelope({ uri: "hf://x/README.md", content })));
    const kept: string = JSON.parse(summary).results[0].result.content;
    const cut = Number(kept.match(/…\[\+(\d+) chars\]$/)?.[1]);
    expect(kept.startsWith("line 0 of the dataset card\nline 1 of")).toBe(true);
    expect(kept.indexOf("…[+") + cut).toBe(content.length);
    expect(summary.length).toBeGreaterThan(JSON_BUDGET * 0.9);
  });

  // Items whose fields differ cannot share one list of columns, so they stay objects.
  const irregular = (i: number) => (i % 2 ? { ...repo(i), gated: true } : repo(i));

  it("shows as many array items as fit and counts the rest", () => {
    const entries = Array.from({ length: 300 }, (_, i) => irregular(i));
    const shown: unknown[] = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify({ entries })).summary).entries;
    const more = shown.at(-1) as string;
    const items = shown.filter((e) => typeof e === "object" && e !== null && "path" in e);
    expect(items.length).toBeGreaterThan(20);
    expect(more).toBe(`…${300 - items.length} more`);
  });

  it("states field names once, as columns, when every item has the same simple fields", () => {
    const rows = Array.from({ length: 65 }, (_, i) => ({ cores: i % 8, mem_bytes: 1e8 + i, name: `guest-${i}`, status: i % 3 ? "running" : "stopped", vmid: String(100 + i) }));
    const { summary } = jsonHandler("mcp__some__tool", JSON.stringify(rows));
    const [columns, ...shown] = JSON.parse(summary);
    expect(columns).toEqual({ "…columns": ["cores", "mem_bytes", "name", "status", "vmid"] });
    expect(shown).toEqual(rows.map((r) => Object.values(r)));
    expect(summary.length).toBeLessThanOrEqual(JSON_BUDGET);
  });

  it("shows whole rows only, and counts the ones that do not fit", () => {
    const entries = Array.from({ length: 300 }, (_, i) => repo(i));
    const { summary } = jsonHandler("mcp__some__tool", JSON.stringify({ entries }));
    const [shared, columns, ...rest] = JSON.parse(summary).entries;
    const more = rest.pop();
    expect(shared).toEqual({ "…each of 300 items has": { type: "repo", repo_type: "dataset", private: false } });
    expect(columns).toEqual({ "…columns": ["path", "likes", "updated_at"] });
    expect(rest).toEqual(entries.slice(0, rest.length).map((e) => [e.path, e.likes, e.updated_at]));
    expect(rest.length).toBeGreaterThan(60);
    expect(more).toBe(`…${300 - rest.length} more`);
    expect(summary.length).toBeLessThanOrEqual(JSON_BUDGET);
  });

  it("puts each value under its own column when items order their fields differently", () => {
    const rows = Array.from({ length: 300 }, (_, i) => (i % 2 ? { id: i, name: `n${i}` } : { name: `n${i}`, id: i }));
    const [columns, first, second] = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify(rows)).summary);
    expect(columns).toEqual({ "…columns": ["name", "id"] });
    expect([first, second]).toEqual([["n0", 0], ["n1", 1]]);
  });

  it("keeps items as objects when rows would not show more of them", () => {
    // Too long for the budget only because of `note`, so every item fits either way.
    const items = Array.from({ length: 5 }, (_, i) => ({ id: i, name: `n${i}` }));
    const shown = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify({ items, note: "x".repeat(50_000) })).summary);
    expect(shown.items).toEqual(items);
    // Five long strings: the array itself is over budget, and cut objects still show all five.
    const long = Array.from({ length: 5 }, (_, i) => ({ id: i, text: `${i} `.repeat(1000) }));
    const cut = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify(long)).summary);
    expect(cut.map((e: { id: number }) => e.id)).toEqual([0, 1, 2, 3, 4]);
    // One long field every item shares: both forms show all five, so objects win the tie.
    const tied = items.map((item) => ({ ...item, schema: "y".repeat(5000) }));
    const [shared, ...rest] = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify(tied)).summary);
    expect(Object.keys(shared)).toEqual(["…each of 5 items has"]);
    expect(rest).toEqual(items);
  });

  it("keeps items as objects when they have equally many but different fields", () => {
    const rows = Array.from({ length: 300 }, (_, i) => (i % 2 ? { a: i, c: "c" } : { a: i, b: "b" }));
    const shown = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify(rows)).summary);
    expect(shown.slice(0, 2)).toEqual([{ a: 0, b: "b" }, { a: 1, c: "c" }]);
  });

  it("keeps fields named like built-in object properties", () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({ constructor: `c${i}`, id: i, kind: "a" }));
    const [shared, columns, first] = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify(rows)).summary);
    expect(shared).toEqual({ "…each of 300 items has": { kind: "a" } });
    expect(columns).toEqual({ "…columns": ["constructor", "id"] });
    expect(first).toEqual(["c0", 0]);
  });

  it("keeps a field named __proto__ in a wide object and in shared fields", () => {
    const fields = Array.from({ length: 600 }, (_, i) => `"field_${i}":"${"v".repeat(20)}"`).join(",");
    const wide = JSON.parse(jsonHandler("mcp__some__tool", `{"__proto__":"kept",${fields}}`).summary);
    expect(Object.entries(wide)[0]).toEqual(["__proto__", "kept"]);
    expect(Object.keys(wide).length - 1 + wide["…more fields"]).toBe(601);
    const rows = Array.from({ length: 300 }, (_, i) => `{"__proto__":"same","id":${i},"name":"item number ${i}"}`);
    const [shared] = JSON.parse(jsonHandler("mcp__some__tool", `[${rows.join(",")}]`).summary);
    expect(Object.entries(shared["…each of 300 items has"])).toEqual([["__proto__", "same"]]);
  });

  it("counts long column names against the budget", () => {
    const names = Array.from({ length: 20 }, (_, i) => `a_rather_long_column_name_${i}`);
    const rows = Array.from({ length: 300 }, (_, r) => Object.fromEntries(names.map((n, c) => [n, r * 20 + c])));
    const { summary } = jsonHandler("mcp__some__tool", JSON.stringify(rows));
    expect(JSON.parse(summary)[0]).toEqual({ "…columns": names });
    expect(summary.length).toBeLessThanOrEqual(JSON_BUDGET);
  });

  it("keeps items with nested values as objects", () => {
    const rows = Array.from({ length: 300 }, (_, i) => ({ id: i, tags: [`t${i}`] }));
    const shown = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify(rows)).summary);
    expect(shown[0]).toEqual({ id: 0, tags: ["t0"] });
  });

  it("states once the fields every item shares, so more items fit", () => {
    const entries = Array.from({ length: 300 }, (_, i) => irregular(i));
    const shown = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify({ entries })).summary).entries;
    expect(shown[0]).toEqual({ "…each of 300 items has": { type: "repo", repo_type: "dataset", private: false } });
    expect(shown[1]).toEqual({ path: "owner0/dataset-number-0", likes: 0, updated_at: "2026-10-01" });
  });

  it("keeps fields every item shares within the budget when they are large", () => {
    const schema = "column definition ".repeat(2000);
    const rows = Array.from({ length: 300 }, (_, i) => ({ id: i, schema }));
    const { summary } = jsonHandler("mcp__some__tool", JSON.stringify({ rows }));
    expect(summary.length).toBeLessThanOrEqual(JSON_BUDGET);
    const shown = JSON.parse(summary).rows;
    expect(shown[0]["…each of 300 items has"].schema).toMatch(/^column definition .*…\[\+\d+ chars\]$/);
    expect(shown[1]).toEqual({ "…columns": ["id"] });
    expect(shown[2]).toEqual([0]);
  });

  it("shows the first fields of an object too wide for the budget, and counts the rest", () => {
    const wide = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`name_${i}`, { id: i, title: `item number ${i}` }]));
    const shown = JSON.parse(jsonHandler("mcp__some__tool", JSON.stringify(wide)).summary);
    expect(shown.name_0).toEqual({ id: 0, title: "item number 0" });
    const fields = Object.keys(shown).filter((k) => k.startsWith("name_")).length;
    expect(fields).toBeGreaterThan(50);
    expect(shown["…more fields"]).toBe(2000 - fields);
  });

  it("preserves a small document unchanged", () => {
    const obj = { items: [1, 2], nested: { list: [{ a: 1 }, { a: 1 }] } };
    const { summary } = jsonHandler("mcp__some__tool", JSON.stringify(obj));
    expect(JSON.parse(summary)).toEqual(obj);
  });

  it("falls back to plain excerpt for non-JSON", () => {
    const { summary } = jsonHandler("mcp__some__tool", "not json at all");
    expect(summary).toContain("not json at all");
  });

  it("reports originalSize in bytes", () => {
    const raw = JSON.stringify({ x: 1 });
    const { originalSize } = jsonHandler("mcp__some__tool", raw);
    expect(originalSize).toBe(Buffer.byteLength(raw, "utf8"));
  });
});

// ---------------------------------------------------------------------------
// genericHandler
// ---------------------------------------------------------------------------

describe("genericHandler", () => {
  it("returns content under 500 chars unchanged", () => {
    const content = "short content";
    const { summary } = genericHandler("mcp__some__tool", content);
    expect(summary).toBe(content);
  });

  it("truncates at 500 chars and appends ellipsis", () => {
    const content = "x".repeat(600);
    const { summary } = genericHandler("mcp__some__tool", content);
    expect(summary.length).toBeLessThanOrEqual(502); // 500 chars + "\n…"
    expect(summary).toContain("…");
  });

  it("reports originalSize in bytes", () => {
    const content = "hello";
    const { originalSize } = genericHandler("mcp__some__tool", content);
    expect(originalSize).toBe(Buffer.byteLength(content, "utf8"));
  });

  it("line-mode: keeps head + tail lines and elides the middle for long multi-line output", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line number ${i} with some filler text here`);
    const { summary } = genericHandler("mcp__x__logs", lines.join("\n"));
    expect(summary).toContain("line number 0 ");   // head
    expect(summary).toContain("line number 29");   // tail
    expect(summary).toContain("elided");           // elision note
    expect(summary).not.toContain("line number 15"); // middle dropped
    expect(summary.length).toBeLessThan(lines.join("\n").length); // actually compresses
  });

  it("surfaces error/warn lines from the elided middle", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `routine log line ${i} padded out a bit`);
    lines[15] = "ERROR: database connection refused";
    const { summary } = genericHandler("mcp__x__logs", lines.join("\n"));
    expect(summary).toContain("ERROR: database connection refused");
  });

  it("block-mode: head + tail window for a long single-block string", () => {
    const content = "START-MARKER " + "a".repeat(600) + " END-MARKER";
    const { summary } = genericHandler("mcp__x__blob", content);
    expect(summary.startsWith("START-MARKER")).toBe(true);
    expect(summary.trimEnd().endsWith("END-MARKER")).toBe(true);
    expect(summary).toContain("…");
    expect(summary.length).toBeLessThan(content.length);
  });

  it("uses block-mode at 10 lines and line-mode at 11 lines (the mode boundary)", () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => `line ${i} ${"z".repeat(55)}`).join("\n");
    const tenLines = genericHandler("mcp__x__t", mk(10)).summary;
    const elevenLines = genericHandler("mcp__x__t", mk(11)).summary;
    expect(tenLines).not.toContain("elided"); // block-mode char window
    expect(tenLines).toContain("…");
    expect(elevenLines).toContain("elided"); // line-mode
  });

  it("caps surfaced error/warn lines at 8", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `plain log line ${i} padded padded padded`);
    for (let i = 10; i <= 25; i++) lines[i] = `error at step ${i} padded padded padded padded`;
    const { summary } = genericHandler("mcp__x__logs", lines.join("\n"));
    expect(summary).toContain("8 error/warn shown");
  });

  it("passes small error-dense logs through in full (summary does not shrink → hook skips)", () => {
    // 11 lines, the single middle line is an error → nothing truly elided.
    const lines = Array.from({ length: 11 }, (_, i) => `log line ${i} ${"y".repeat(45)}`);
    lines[5] = `ERROR at ${"y".repeat(45)}`;
    const input = lines.join("\n");
    const { summary } = genericHandler("mcp__x__logs", input);
    // Documents the intentional no-op: the hook's summary>=original guard then
    // passes the full (small) output through, preserving the error line.
    expect(Buffer.byteLength(summary, "utf8")).toBeGreaterThanOrEqual(Buffer.byteLength(input, "utf8"));
  });
});

// ---------------------------------------------------------------------------
// getHandler dispatcher
// ---------------------------------------------------------------------------

describe("getHandler", () => {
  it("routes any playwright result in the page response shape to the playwright handler (#424)", () => {
    for (const tool of ["mcp__playwright__browser_navigate", "mcp__plugin_playwright_playwright__browser_click"]) {
      expect(getHandler(tool, playwrightPagePayload())).toBe(playwrightHandler);
      expect(getHandler(tool, JSON.stringify(playwrightPagePayload()))).toBe(playwrightHandler);
    }
    const evaluated = [{ type: "text", text: '### Result\n{"posts": 25}\n### Ran Playwright code\n```js\nawait page.evaluate()\n```' }];
    expect(getHandler("mcp__playwright__browser_evaluate", evaluated)).toBe(playwrightHandler);
    expect(getHandler("mcp__playwright__browser_evaluate", '{"posts": 25}')).not.toBe(playwrightHandler);
  });

  it("routes playwright snapshot to playwright handler", () => {
    const h = getHandler("mcp__plugin_playwright_playwright__browser_snapshot", "");
    expect(h).toBe(playwrightHandler);
  });

  it("routes github tools to github handler", () => {
    const h = getHandler("mcp__github__list_issues", "");
    expect(h).toBe(githubHandler);
  });

  it("routes filesystem tools to filesystem handler", () => {
    const h = getHandler("mcp__filesystem__read_file", "");
    expect(h).toBe(filesystemHandler);
  });

  it("routes JSON output to json handler when tool name is unrecognised", () => {
    const h = getHandler("mcp__unknown__tool", '{"key": "value"}');
    expect(h).toBe(jsonHandler);
  });

  it("routes text that only opens with a bracket to generic handler, in every shape", () => {
    const log = Array.from({ length: 200 }, (_, i) => `[WARN] retry ${i} of the upload`).join("\n");
    for (const output of [log, { content: [{ type: "text", text: log }] }, [{ type: "text", text: log }]]) {
      expect(getHandler("mcp__unknown__tool", output)).toBe(genericHandler);
    }
  });

  it("routes plain text to generic handler when tool name is unrecognised", () => {
    const h = getHandler("mcp__unknown__tool", "plain text output");
    expect(h).toBe(genericHandler);
  });

  it("routes linear tools to linear handler", () => {
    const h = getHandler("mcp__linear__get_issue", "");
    expect(h).toBe(linearHandler);
  });

  it("routes slack tools to slack handler", () => {
    const h = getHandler("mcp__slack__get_messages", "");
    expect(h).toBe(slackHandler);
  });

  it("routes csv tools to csv handler by name", () => {
    const h = getHandler("mcp__export__get_csv", "");
    expect(h).toBe(csvHandler);
  });

  it("routes CSV-shaped plain text to csv handler", () => {
    const csv = "col1,col2,col3\nv1,v2,v3\nv4,v5,v6\nv7,v8,v9";
    const h = getHandler("mcp__unknown__tool", csv);
    expect(h).toBe(csvHandler);
  });
});

// ---------------------------------------------------------------------------
// Incompressible image content blocks (#270)
//
// mcp__claude-in-chrome__computer returns a top-level JSON array of MCP
// content blocks. jsonHandler does not truncate strings, so a 30KB+ JPEG
// inside the first items compresses at ~0.3%. The fixture is that shape —
// not a {content:…} wrapper extractText already strips, and not a truncated
// mock jsonHandler would already shrink.
// ---------------------------------------------------------------------------

const CHROME_CAPTURE_TEXT =
  "Successfully captured screenshot (1419x840, jpeg) - ID: ss_135241jnk";
const CHROME_TAB_CONTEXT =
  "\n\nTab Context:\n- https://example.com/dashboard\n- Title: Dashboard";

/** JPEG SOI + APP2/ICC-shaped bytes, ≥30 KB. Base64 of an already-compressed
 *  JPEG is incompressible; jsonHandler would keep this string verbatim. */
function jpegShapedBase64(byteLength: number): string {
  const raw = Buffer.alloc(byteLength);
  raw[0] = 0xff;
  raw[1] = 0xd8;
  raw[2] = 0xff;
  raw[3] = 0xe2;
  Buffer.from("ICC_PROFILE").copy(raw, 4);
  for (let i = 16; i < byteLength; i++) raw[i] = (i * 17 + 31) & 0xff;
  return raw.toString("base64");
}

function chromeScreenshotPayload(): Array<Record<string, unknown>> {
  return [
    { type: "text", text: CHROME_CAPTURE_TEXT },
    { type: "text", text: CHROME_TAB_CONTEXT },
    { type: "image", mimeType: "image/jpeg", data: jpegShapedBase64(32 * 1024) },
  ];
}

function chromeTextOnlyPayload(): Array<Record<string, unknown>> {
  return [
    { type: "text", text: "Scrolled down 400 pixels" },
    { type: "text", text: "\n\nTab Context:\n- https://example.com/page\n- Title: Page" },
  ];
}

function chromeImageData(payload: Array<Record<string, unknown>>): string {
  const image = payload.find((b) => b["type"] === "image");
  if (typeof image?.["data"] !== "string") throw new Error("fixture missing image data");
  return image["data"];
}

// A payload with image blocks never reaches a handler: the hook delivers it whole (#441).
describe("text-only browser payloads", () => {
  it("leaves a text-only scroll/click payload's text intact", () => {
    const payload = chromeTextOnlyPayload();
    const handler = getHandler("mcp__claude-in-chrome__computer", payload);
    const { summary } = handler("mcp__claude-in-chrome__computer", payload);
    expect(summary).toContain("Scrolled down 400 pixels");
    expect(summary).toContain("Tab Context");
  });

  it("routes a text-only payload by its text, which here is plain prose (#424)", () => {
    expect(getHandler("mcp__claude-in-chrome__computer", chromeTextOnlyPayload())).toBe(genericHandler);
  });
});

// ---------------------------------------------------------------------------
// csvHandler
// ---------------------------------------------------------------------------

describe("csvHandler", () => {
  const CSV = [
    "name,age,city,country",
    "Alice,30,London,UK",
    "Bob,25,Paris,France",
    "Carol,35,Berlin,Germany",
  ].join("\n");

  it("includes row and column count in summary", () => {
    const { summary } = csvHandler("mcp__csv__export", CSV);
    expect(summary).toContain("3 rows");
    expect(summary).toContain("4 cols");
  });

  it("includes header column names", () => {
    const { summary } = csvHandler("mcp__csv__export", CSV);
    expect(summary).toContain("name");
    expect(summary).toContain("age");
    expect(summary).toContain("city");
  });

  it("includes preview rows with key=value pairs", () => {
    const { summary } = csvHandler("mcp__csv__export", CSV);
    expect(summary).toContain("Alice");
    expect(summary).toContain("row 1");
  });

  it("shows only first 5 data rows with overflow count", () => {
    const rows = Array.from({ length: 10 }, (_, i) => `v${i},x,y`);
    const input = ["a,b,c", ...rows].join("\n");
    const { summary } = csvHandler("mcp__csv__export", input);
    expect(summary).toContain("5 more rows");
  });

  it("handles quoted fields with embedded commas", () => {
    const input = `name,address\nAlice,"123 Main St, Apt 4"\nBob,456 Oak Ave`;
    const { summary } = csvHandler("mcp__csv__export", input);
    expect(summary).toContain("Alice");
    expect(summary).toContain("2 rows");
  });

  it("handles empty CSV input", () => {
    const { summary } = csvHandler("mcp__csv__export", "");
    expect(summary).toContain("empty");
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = csvHandler("mcp__csv__export", CSV);
    expect(originalSize).toBe(Buffer.byteLength(CSV, "utf8"));
  });

  it("handles MCP content wrapper", () => {
    const { summary } = csvHandler("mcp__csv__export", {
      content: [{ type: "text", text: CSV }],
    });
    expect(summary).toContain("3 rows");
  });
});

// ---------------------------------------------------------------------------
// looksLikeCsv
// ---------------------------------------------------------------------------

describe("looksLikeCsv", () => {
  it("returns true for CSV-shaped text with 3+ lines and 2+ commas in first line", () => {
    expect(looksLikeCsv("a,b,c\n1,2,3\n4,5,6")).toBe(true);
  });

  it("returns false for plain text", () => {
    expect(looksLikeCsv("hello world\nno commas here\nstill no commas")).toBe(false);
  });

  it("returns false for fewer than 3 lines", () => {
    expect(looksLikeCsv("a,b,c\n1,2,3")).toBe(false);
  });

  it("returns false for JSON (handled earlier in dispatcher)", () => {
    expect(looksLikeCsv('{"key": "value"}\n{"a": "b"}\n{"c": "d"}')).toBe(false);
  });

  const PROSE = [
    "Before you start, read this guide, unless you already did: it lists the rules.",
    "# Pages",
    "",
    "A page is one HTML document, served from a private link.",
    "## Rules",
    "- Begin with a doctype.",
    "- Keep every script, style and image inside the page.",
    "- Never link to a local file.",
  ].join("\n");

  it("returns false for prose whose first line has commas", () => {
    expect(looksLikeCsv(PROSE)).toBe(false);
  });

  it("routes prose whose first line has commas to the generic handler", () => {
    expect(getHandler("mcp__unknown__guide", PROSE)).toBe(genericHandler);
  });

  it("counts a quoted field with commas as one column", () => {
    expect(looksLikeCsv('name,address,city\nAlice,"1 Main St, Apt 4",Paris\nBob,"2 Oak Ave, Unit 9",Rome')).toBe(true);
    expect(looksLikeCsv('"one, two, three"\n"four, five, six"\n"seven, eight, nine"')).toBe(false);
  });

  it("returns false for lines that all have a single comma", () => {
    expect(looksLikeCsv("Hello, world\nGoodbye, moon\nWelcome, sun\nFarewell, stars")).toBe(false);
  });

  it("accepts CSV with a trailing note line", () => {
    const rows = Array.from({ length: 9 }, (_, i) => `${i},x,y`);
    expect(looksLikeCsv(["a,b,c", ...rows, "(9 rows)"].join("\n"))).toBe(true);
  });

  it("returns false when fewer than 80% of rows match the header", () => {
    const text = (matching: number) =>
      ["a,b,c", ...Array.from({ length: 10 }, (_, i) => (i < matching ? "1,2,3" : "no columns"))].join("\n");
    expect(looksLikeCsv(text(8))).toBe(true);
    expect(looksLikeCsv(text(7))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// linearHandler
// ---------------------------------------------------------------------------

describe("linearHandler", () => {
  const SINGLE_ISSUE = JSON.stringify({
    identifier: "ENG-123",
    title: "Fix authentication bug",
    state: { name: "In Progress" },
    priority: 2,
    description: "The login form throws a 500 on invalid credentials.",
    url: "https://linear.app/org/issue/ENG-123",
  });

  it("includes identifier and title for a single issue", () => {
    const { summary } = linearHandler("mcp__linear__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("ENG-123");
    expect(summary).toContain("Fix authentication bug");
  });

  it("includes state label", () => {
    const { summary } = linearHandler("mcp__linear__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("[In Progress]");
  });

  it("maps numeric priority to human label", () => {
    const { summary } = linearHandler("mcp__linear__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("Priority: High");
  });

  it("includes description excerpt", () => {
    const { summary } = linearHandler("mcp__linear__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("500 on invalid credentials");
  });

  it("includes URL", () => {
    const { summary } = linearHandler("mcp__linear__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("https://linear.app");
  });

  it("summarises an array of issues with count header", () => {
    const arr = JSON.stringify([
      { identifier: "ENG-1", title: "Issue one", state: { name: "Todo" }, priority: 3 },
      { identifier: "ENG-2", title: "Issue two", state: { name: "Done" }, priority: 4 },
    ]);
    const { summary } = linearHandler("mcp__linear__list_issues", arr);
    expect(summary).toContain("2 Linear issues");
    expect(summary).toContain("ENG-1");
    expect(summary).toContain("ENG-2");
  });

  it("caps list at 10 items with overflow count", () => {
    const arr = JSON.stringify(
      Array.from({ length: 15 }, (_, i) => ({
        identifier: `ENG-${i + 1}`,
        title: `Issue ${i + 1}`,
        state: { name: "Todo" },
        priority: 0,
      }))
    );
    const { summary } = linearHandler("mcp__linear__list_issues", arr);
    expect(summary).toContain("5 more");
  });

  it("handles GraphQL wrapper { data: { issue: {...} } }", () => {
    const gql = JSON.stringify({
      data: { issue: { identifier: "ENG-99", title: "GraphQL issue", state: { name: "Backlog" }, priority: 4 } },
    });
    const { summary } = linearHandler("mcp__linear__get_issue", gql);
    expect(summary).toContain("ENG-99");
  });

  it("handles Relay-style { nodes: [...] } wrapper", () => {
    const relay = JSON.stringify({
      nodes: [
        { identifier: "ENG-10", title: "Node issue", state: { name: "Todo" }, priority: 3 },
      ],
    });
    const { summary } = linearHandler("mcp__linear__list_issues", relay);
    expect(summary).toContain("ENG-10");
  });

  it("falls back gracefully for non-JSON input", () => {
    const { summary } = linearHandler("mcp__linear__get_issue", "not json");
    expect(summary).toContain("not json");
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = linearHandler("mcp__linear__get_issue", SINGLE_ISSUE);
    expect(originalSize).toBe(Buffer.byteLength(SINGLE_ISSUE, "utf8"));
  });
});

// ---------------------------------------------------------------------------
// slackHandler
// ---------------------------------------------------------------------------

describe("slackHandler", () => {
  const MESSAGES_WRAPPER = JSON.stringify({
    ok: true,
    messages: [
      { ts: "1740825600.000000", user: "U12345", text: "Hello team, standup in 5 minutes" },
      { ts: "1740825660.000000", user: "U67890", text: "On my way, be there shortly" },
    ],
    channel: "C_GENERAL",
  });

  it("includes message count in summary", () => {
    const { summary } = slackHandler("mcp__slack__get_messages", MESSAGES_WRAPPER);
    expect(summary).toContain("2 messages");
  });

  it("includes user identifier in output", () => {
    const { summary } = slackHandler("mcp__slack__get_messages", MESSAGES_WRAPPER);
    expect(summary).toContain("U12345");
  });

  it("includes message text excerpt", () => {
    const { summary } = slackHandler("mcp__slack__get_messages", MESSAGES_WRAPPER);
    expect(summary).toContain("standup in 5 minutes");
  });

  it("formats timestamp as readable date", () => {
    const { summary } = slackHandler("mcp__slack__get_messages", MESSAGES_WRAPPER);
    expect(summary).toMatch(/\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\]/);
  });

  it("includes channel identifier when present", () => {
    const { summary } = slackHandler("mcp__slack__get_messages", MESSAGES_WRAPPER);
    expect(summary).toContain("C_GENERAL");
  });

  it("handles bare array of messages", () => {
    const arr = JSON.stringify([
      { ts: "1740825600.000000", user: "alice", text: "bare array message" },
      { ts: "1740825660.000000", user: "bob", text: "another message" },
      { ts: "1740825720.000000", user: "carol", text: "third message" },
    ]);
    const { summary } = slackHandler("mcp__slack__get_messages", arr);
    expect(summary).toContain("3 messages");
    expect(summary).toContain("bare array message");
  });

  it("caps messages at 10 with overflow count", () => {
    const msgs = Array.from({ length: 15 }, (_, i) => ({
      ts: String(1740825600 + i),
      user: "U123",
      text: `message ${i}`,
    }));
    const { summary } = slackHandler("mcp__slack__get_messages", JSON.stringify({ messages: msgs }));
    expect(summary).toContain("5 more messages");
  });

  it("uses display_name from user_profile when available", () => {
    const input = JSON.stringify({
      messages: [{
        ts: "1740825600.000000",
        user: "U12345",
        user_profile: { display_name: "alice_display" },
        text: "hello",
      }],
    });
    const { summary } = slackHandler("mcp__slack__get_messages", input);
    expect(summary).toContain("alice_display");
  });

  it("truncates long message text at 200 chars", () => {
    const input = JSON.stringify({
      messages: [{ ts: "1740825600.000000", user: "U1", text: "x".repeat(300) }],
    });
    const { summary } = slackHandler("mcp__slack__get_messages", input);
    expect(summary).toContain("…");
  });

  it("falls back gracefully for unrecognised JSON shapes", () => {
    const { summary } = slackHandler("mcp__slack__get_messages", '{"unrelated": true}');
    expect(summary).toContain("unrelated");
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = slackHandler("mcp__slack__get_messages", MESSAGES_WRAPPER);
    expect(originalSize).toBe(Buffer.byteLength(MESSAGES_WRAPPER, "utf8"));
  });
});

// ---------------------------------------------------------------------------
// stripAnsi
// ---------------------------------------------------------------------------

describe("stripAnsi", () => {
  it("removes color escape sequences", () => {
    expect(stripAnsi("\x1b[32mhello\x1b[0m")).toBe("hello");
  });

  it("removes bold and reset sequences", () => {
    expect(stripAnsi("\x1b[1mbold\x1b[0m text")).toBe("bold text");
  });

  it("leaves plain text unchanged", () => {
    expect(stripAnsi("plain output")).toBe("plain output");
  });
});

// ---------------------------------------------------------------------------
// shellHandler
// ---------------------------------------------------------------------------

describe("shellHandler", () => {
  isolateProfiles();

  it("includes line count in header for plain output", () => {
    const input = "line1\nline2\nline3";
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("3 lines");
  });

  it("strips ANSI codes from plain output", () => {
    const input = "\x1b[32mgreen text\x1b[0m\nnormal text";
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("green text");
    expect(summary).not.toContain("\x1b[");
  });

  it("truncates at 25 lines with overflow count", () => {
    const input = Array.from({ length: 35 }, (_, i) => `line${i + 1}`).join("\n");
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("line1");
    expect(summary).toContain("+10 more lines");
    expect(summary).not.toContain("line35");
  });

  it("keeps failure lines from past the 25-line head (#358)", () => {
    const input = [
      ...Array.from({ length: 30 }, (_, i) => `systemd[1]: Started session-${i}.scope`),
      "systemd[1]: cups-browsed.service: Main process exited, code=exited, status=1/FAILURE",
      "systemd[1]: cups-browsed.service: Failed with result 'exit-code'.",
      ...Array.from({ length: 10 }, (_, i) => `kernel: usb 1-${i}: new high-speed USB device`),
    ].join("\n");
    const { summary } = shellHandler("mcp__bash__execute", JSON.stringify({ stdout: input, stderr: "", returncode: 0 }));
    expect(summary).toContain("+17 more lines");
    expect(summary).toContain("status=1/FAILURE");
    expect(summary).toContain("Failed with result 'exit-code'");
    expect(summary).not.toContain("usb 1-9");
  });

  it("caps the failure lines surfaced from the cut part (#358)", () => {
    const input = [
      ...Array.from({ length: 25 }, (_, i) => `line${i + 1}`),
      ...Array.from({ length: 20 }, (_, i) => `error: cut failure ${i}`),
    ].join("\n");
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("error: cut failure 7");
    expect(summary).not.toContain("error: cut failure 8");
  });

  it("spends one line of the cap on a repeated failure (#358)", () => {
    const input = [
      ...Array.from({ length: 25 }, (_, i) => `line${i + 1}`),
      ...Array.from({ length: 10 }, () => "error: boom"),
      "error: the other one",
    ].join("\n");
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("error: boom  (×10)");
    expect(summary.split("\n").filter((l) => l.startsWith("error: boom"))).toHaveLength(1);
    expect(summary).toContain("error: the other one");
  });

  it("routes JSON stdout through the JSON handler (structured)", () => {
    const json = JSON.stringify({ id: 1, name: "foo", tags: ["a", "b"] });
    const input = JSON.stringify({ stdout: json, stderr: "", returncode: 0 });
    const { summary } = shellHandler("mcp__bash__execute", input);
    // JSON handler output — not the raw line-count header
    expect(summary).not.toContain("[bash ·");
    expect(summary).toContain('"foo"');
  });

  it("routes JSON stdout through the JSON handler (plain string)", () => {
    const json = JSON.stringify({ status: "ok", count: 42 });
    const { summary } = shellHandler("mcp__bash__execute", json);
    expect(summary).not.toContain("[bash ·");
    expect(summary).toContain('"ok"');
  });

  it("does not misroute invalid JSON-looking output", () => {
    const input = "{ this is not json }";
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("[bash ·");
  });

  it("handles structured stdout/stderr output", () => {
    const input = JSON.stringify({ stdout: "hello world", stderr: "", returncode: 0 });
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("hello world");
    expect(summary).toContain("exit:0");
  });

  it("shows exit code in header", () => {
    const input = JSON.stringify({ stdout: "output", returncode: 1 });
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("exit:1");
  });

  it("shows stderr section when stderr is non-empty", () => {
    const input = JSON.stringify({ stdout: "ok", stderr: "warning: something", returncode: 0 });
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("stderr:");
    expect(summary).toContain("warning: something");
  });

  it("handles alternate output field name", () => {
    const input = JSON.stringify({ output: "result text", exit_code: 0 });
    const { summary } = shellHandler("mcp__bash__execute", input);
    expect(summary).toContain("result text");
    expect(summary).toContain("exit:0");
  });

  it("handles empty output gracefully", () => {
    const { summary } = shellHandler("mcp__bash__execute", "");
    expect(summary).toContain("0 lines");
  });

  it("reports originalSize in bytes", () => {
    const input = "line1\nline2";
    const { originalSize } = shellHandler("mcp__bash__execute", input);
    expect(originalSize).toBe(Buffer.byteLength(input, "utf8"));
  });

  it("routes bash tools to shell handler", () => {
    expect(getHandler("mcp__bash__execute", "output")).toBe(shellHandler);
  });

  it("routes shell tools to shell handler", () => {
    expect(getHandler("mcp__shell__run", "output")).toBe(shellHandler);
  });

  it("routes terminal tools to shell handler", () => {
    expect(getHandler("mcp__terminal__execute", "output")).toBe(shellHandler);
  });

  it("routes ssh_exec tools to shell handler", () => {
    expect(getHandler("mcp__mcp-remote-exec__ssh_exec_command", "output")).toBe(shellHandler);
  });

  it("routes exec_command tools to shell handler", () => {
    expect(getHandler("mcp__mcp-remote-exec__proxmox_container_exec_command", "output")).toBe(shellHandler);
  });

  it("routes remote_exec tools to shell handler", () => {
    expect(getHandler("mcp__remote_exec__run", "output")).toBe(shellHandler);
  });

  it("routes container_exec tools to shell handler", () => {
    expect(getHandler("mcp__docker__container_exec", "output")).toBe(shellHandler);
  });
});

// ---------------------------------------------------------------------------
// stripSshNoise
// ---------------------------------------------------------------------------

describe("stripSshNoise", () => {
  const PQ_WARNING = [
    "** WARNING: connection is not using a post-quantum key exchange algorithm.",
    "** This session may be vulnerable to \"store now, decrypt later\" attacks.",
    "** The server may need to be upgraded. See https://openssh.com/pq.html for details.",
  ].join("\n");

  it("removes post-quantum SSH warning lines", () => {
    const result = stripSshNoise(PQ_WARNING);
    expect(result).toBe("");
  });

  it("preserves real output after the warning block", () => {
    const input = `${PQ_WARNING}\nuid=0(root) gid=0(root) groups=0(root)`;
    const result = stripSshNoise(input);
    expect(result).toBe("uid=0(root) gid=0(root) groups=0(root)");
  });

  it("collapses blank lines left behind by removed noise", () => {
    const input = `${PQ_WARNING}\n\nreal output`;
    const result = stripSshNoise(input);
    expect(result).toBe("real output");
  });

  it("leaves plain output unchanged", () => {
    const input = "uid=0(root) gid=0(root)";
    expect(stripSshNoise(input)).toBe(input);
  });

  it("does not strip lines with ** that are real output", () => {
    // Lines that start with ** followed by a space are stripped; lines that
    // just contain ** or start with ** without a trailing space are kept.
    const input = "**bold text** still present";
    expect(stripSshNoise(input)).toBe(input);
  });

  it("shellHandler strips SSH noise from plain string output", () => {
    const input = `${PQ_WARNING}\nHello, world!`;
    const { summary } = shellHandler("mcp__mcp-remote-exec__ssh_exec_command", input);
    expect(summary).toContain("Hello, world!");
    expect(summary).not.toContain("post-quantum");
  });

  it("shellHandler strips SSH noise from structured stderr", () => {
    const input = JSON.stringify({
      stdout: "Hello, world!",
      stderr: PQ_WARNING,
      returncode: 0,
    });
    const { summary } = shellHandler("mcp__mcp-remote-exec__ssh_exec_command", input);
    // SSH noise in stderr should be stripped — no stderr section should appear
    expect(summary).not.toContain("stderr:");
    expect(summary).not.toContain("post-quantum");
    expect(summary).toContain("Hello, world!");
  });
});

// ---------------------------------------------------------------------------
// Empty stdout with an error on stderr (#326)
// ---------------------------------------------------------------------------

describe("a command that only wrote to stderr keeps its error (#326)", () => {
  const fatal = "fatal: ambiguous argument 'a-long-enough-missing-ref-name': unknown revision or path not in the working tree.";
  const failed = (stderr: string) => JSON.stringify({ stdout: "", stderr, interrupted: false, isImage: false });

  it("uses the shell handler instead of a stdout handler's empty result", () => {
    for (const command of [
      "git diff nosuchref | head -50", "git log nosuchref", "git status", "git branch -a",
      "grep -rn foo /missing/dir", "ls /missing/dir", "find /missing/dir -name x",
      "gh pr view 99999", "docker ps", "terraform plan",
    ]) {
      const handler = getHandler("Bash", failed(fatal), { command });
      expect(handler).toBe(shellHandler);
      expect(handler("Bash", failed(fatal)).summary).toContain("fatal: ambiguous argument");
    }
  });

  it("keeps handlers that report on stderr themselves", () => {
    const bunResults = "(pass) suite > a [0.1ms]\n(fail) suite > b [0.1ms]\n\n 1 pass\n 1 fail\nRan 2 tests across 1 file. [5.00ms]";
    expect(getHandler("Bash", failed(bunResults), { command: "bun test" })).toBe(testRunnerHandler);
    expect(getHandler("Bash", failed("make: *** [all] Error 1"), { command: "make" })).toBe(buildToolHandler);
    expect(getHandler("Bash", failed("error[E0425]: cannot find value `x`"), { command: "cargo build" })).toBe(compilerDiagnosticsHandler);
    expect(getHandler("Bash", failed("npm warn deprecated x@1"), { command: "npm install" })).toBe(packageInstallHandler);
  });

  it("keeps the stdout handler when stderr is empty or stdout has output", () => {
    expect(getHandler("Bash", failed(""), { command: "grep -rn foo src" })).toBe(grepHandler);
    const withWarning = JSON.stringify({ stdout: "src/a.ts:1:foo", stderr: "grep: src/b: Permission denied", interrupted: false, isImage: false });
    expect(getHandler("Bash", withWarning, { command: "grep -rn foo src" })).toBe(grepHandler);
  });
});

// ---------------------------------------------------------------------------
// getBashHandler dispatcher
// ---------------------------------------------------------------------------

describe("getBashHandler", () => {
  it("routes Bash tool to shell handler when no command", () => {
    expect(getHandler("Bash", "output", undefined)).toBe(getBashHandler(undefined));
  });

  it("routes git diff to gitDiffHandler", () => {
    expect(getBashHandler({ command: "git diff HEAD" })).toBe(gitDiffHandler);
  });

  it("routes git show to gitDiffHandler", () => {
    expect(getBashHandler({ command: "git show abc123" })).toBe(gitDiffHandler);
  });

  it("routes git log to gitLogHandler", () => {
    expect(getBashHandler({ command: "git log --oneline -10" })).toBe(gitLogHandler);
  });

  it("routes terraform plan to terraformPlanHandler", () => {
    expect(getBashHandler({ command: "terraform plan -out=tfplan" })).toBe(terraformPlanHandler);
  });

  it("routes git status to gitStatusHandler", () => {
    expect(getBashHandler({ command: "git status" })).toBe(gitStatusHandler);
    expect(getBashHandler({ command: "git status --short" })).toBe(gitStatusHandler);
  });

  it("routes npm/bun/yarn install to packageInstallHandler", () => {
    expect(getBashHandler({ command: "npm install" })).toBe(packageInstallHandler);
    expect(getBashHandler({ command: "bun install" })).toBe(packageInstallHandler);
    expect(getBashHandler({ command: "yarn install --frozen-lockfile" })).toBe(packageInstallHandler);
    expect(getBashHandler({ command: "pip install -r requirements.txt" })).toBe(packageInstallHandler);
    expect(getBashHandler({ command: "pip3 install requests" })).toBe(packageInstallHandler);
  });

  it("routes test runners to testRunnerHandler", () => {
    expect(getBashHandler({ command: "pytest tests/" })).toBe(testRunnerHandler);
    expect(getBashHandler({ command: "jest --coverage" })).toBe(testRunnerHandler);
    expect(getBashHandler({ command: "bun test" })).toBe(testRunnerHandler);
    expect(getBashHandler({ command: "vitest run" })).toBe(testRunnerHandler);
    expect(getBashHandler({ command: "go test ./..." })).toBe(testRunnerHandler);
    expect(getBashHandler({ command: "npx jest" })).toBe(testRunnerHandler);
  });

  it("routes docker ps to dockerPsHandler", () => {
    expect(getBashHandler({ command: "docker ps" })).toBe(dockerPsHandler);
    expect(getBashHandler({ command: "docker ps -a" })).toBe(dockerPsHandler);
    expect(getBashHandler({ command: "docker compose ps" })).toBe(dockerPsHandler);
  });

  it("routes make/just to buildToolHandler", () => {
    expect(getBashHandler({ command: "make build" })).toBe(buildToolHandler);
    expect(getBashHandler({ command: "just test" })).toBe(buildToolHandler);
    expect(getBashHandler({ command: "make" })).toBe(buildToolHandler);
  });

  it("routes unrecognised commands to shellHandler", () => {
    expect(getBashHandler({ command: "npm test" })).toBe(shellHandler);
  });

  it("routes compilers/typecheck/lint to compilerDiagnosticsHandler", () => {
    expect(getBashHandler({ command: "cargo build" })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "cargo check --all-targets" })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "cargo clippy" })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "go build ./..." })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "go vet ./..." })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "tsc --noEmit" })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "npx tsc -p ." })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "eslint src/" })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "ruff check ." })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "bun run typecheck" })).toBe(compilerDiagnosticsHandler);
    expect(getBashHandler({ command: "npm run lint" })).toBe(compilerDiagnosticsHandler);
  });

  it("does NOT route cargo test / go test to the compiler handler", () => {
    // cargo test is deferred to the test-runner batch, not this one.
    expect(getBashHandler({ command: "cargo test" })).toBe(shellHandler);
    expect(getBashHandler({ command: "go test ./..." })).toBe(testRunnerHandler);
  });

  it("routes search/listing commands", () => {
    expect(getBashHandler({ command: "grep -rn foo src/" })).toBe(grepHandler);
    expect(getBashHandler({ command: "rg --no-heading foo" })).toBe(grepHandler);
    expect(getBashHandler({ command: "git grep foo" })).toBe(grepHandler);
    expect(getBashHandler({ command: "ls -la" })).toBe(lsHandler);
    expect(getBashHandler({ command: "find . -name '*.ts'" })).toBe(findHandler);
    expect(getBashHandler({ command: "fd '\\.ts$'" })).toBe(findHandler);
  });

  it("routes git branch/stash list/remote to gitRefsHandler", () => {
    expect(getBashHandler({ command: "git branch -a" })).toBe(gitRefsHandler);
    expect(getBashHandler({ command: "git stash list" })).toBe(gitRefsHandler);
    expect(getBashHandler({ command: "git remote -v" })).toBe(gitRefsHandler);
  });

  it("normalizes git global options so `git --no-pager diff` still routes (the fallback-gap fix)", () => {
    expect(getBashHandler({ command: "git --no-pager diff" })).toBe(gitDiffHandler);
    expect(getBashHandler({ command: "git -C /some/repo diff HEAD~1" })).toBe(gitDiffHandler);
    expect(getBashHandler({ command: "git -c core.pager=cat log --oneline" })).toBe(gitLogHandler);
  });

  it("unwraps a leading `cd <dir> && ` before routing", () => {
    expect(getBashHandler({ command: "cd /home/u/repo && git diff" })).toBe(gitDiffHandler);
    expect(normalizeCommand("cd x && git --no-pager show abc")).toBe("git show abc");
  });

  // #260: the unwrap handled `&&` and `;` but not a newline separator, so a
  // multi-line `cd <dir>` + command — a shape Claude Code emits routinely — fell
  // through every CLI-aware handler to the generic shell fallback. Measured as the
  // largest Bash family in a real store (22% of intercepted Bash bytes at 43.5%
  // reduction, fallback grade).
  it("unwraps a leading `cd <dir>` separated by a newline before routing (#260)", () => {
    expect(getBashHandler({ command: "cd /home/u/repo\ngit diff" })).toBe(gitDiffHandler);
    expect(getBashHandler({ command: "cd /home/u/repo\ngrep -rn foo src/" })).toBe(grepHandler);
    expect(getBashHandler({ command: "cd /home/u/repo\ngh pr list" })).toBe(ghHandler);
    expect(normalizeCommand("cd x\ngit --no-pager show abc")).toBe("git show abc");
  });

  it("unwraps a leading `cd <dir>` whose path contains whitespace (#260)", () => {
    expect(getBashHandler({ command: 'cd "/home/u/my repo" && git diff' })).toBe(gitDiffHandler);
    expect(getBashHandler({ command: "cd '/home/u/my repo' && git log" })).toBe(gitLogHandler);
    expect(getBashHandler({ command: "cd /home/u/my\\ repo && git status" })).toBe(gitStatusHandler);
  });

  it("leaves a bare `cd <dir>` with no following command alone (#260)", () => {
    expect(normalizeCommand("cd /home/u/repo")).toBe("cd /home/u/repo");
    expect(getBashHandler({ command: "cd /home/u/repo" })).toBe(shellHandler);
  });

  // #260 review: the unquoted-directory branch must keep its two alternatives
  // mutually exclusive. When a lone backslash can be consumed either as an escape
  // pair or as a plain char, the group is ambiguous (the `(a|aa)+` shape) and the
  // engine must explore many partitions to PROVE no match — which is exactly what
  // a bare `cd <dir>` (no separator) asks it to do. Measured: the ambiguous form
  // climbs to ~780ms and then plateaus there (V8 caps backtracking, so it is a
  // bounded CPU cost rather than a hang) while the disjoint form is ~0.02ms — four
  // orders of magnitude apart, so a 250ms bound separates them cleanly and stays
  // safe on a slow CI runner. This runs on every intercepted Bash call.
  it("disproves a bare `cd` with many escaped chars without backtracking (#260)", () => {
    const input = "cd /repo" + "\\a".repeat(40);
    const t0 = performance.now();
    expect(normalizeCommand(input)).toBe(input);
    expect(performance.now() - t0).toBeLessThan(250);
  });

  it("unwraps multi-hop `cd` prefixes across mixed separators (#260)", () => {
    expect(normalizeCommand("cd /a && cd /b\ngit diff")).toBe("git diff");
    expect(normalizeCommand("cd /a\ncd /b && git log")).toBe("git log");
  });

  // #302: a `timeout 30` prefix hid the command from routing, so a grep fell to
  // shellHandler (76.3% vs 89.7% in the corpus). Sibling wrappers had the same gap.
  describe("unwraps leading wrappers before routing (#302)", () => {
    const wrapped: [string, string][] = [
      ["timeout 30 ", "timeout"],
      ["timeout 2.5m ", "fractional duration"],
      ["timeout -s KILL 30 ", "timeout -s"],
      ["timeout --kill-after=5 --preserve-status 30s ", "timeout long options"],
      ["time ", "time"],
      ["time -p ", "time -p"],
      ["nice ", "nice"],
      ["nice -n 10 ", "nice -n"],
      ["env ", "env"],
      ["env FOO=1 BAR=x ", "env with assignments"],
      ["FOO=1 ", "assignment"],
      ['FOO="a b" BAR=\'c d\' ', "quoted assignments"],
      ["sudo ", "sudo"],
      ["doas ", "doas"],
      ["cd /repo && timeout 60 ", "cd then timeout"],
      ["timeout 60 env CI=1 ", "chained wrappers"],
    ];
    const targets: [string, Handler][] = [
      ["grep -rn foo src/", grepHandler],
      ["git diff HEAD", gitDiffHandler],
      ["git log --stat", gitLogHandler],
    ];

    for (const [prefix, label] of wrapped) {
      it(`routes through ${label}`, () => {
        for (const [command, handler] of targets) {
          expect(getBashHandler({ command: prefix + command })).toBe(handler);
          expect(normalizeCommand(prefix + command)).toBe(command);
        }
      });
    }

    it("fingerprints the wrapped command, not the wrapper", () => {
      expect(commandFingerprint(normalizeCommand("timeout 30 git diff"))).toBe("git diff");
      expect(commandFingerprint(normalizeCommand("env CI=1 bun test"))).toBe("bun test");
    });

    it("leaves a wrapper with nothing to wrap alone", () => {
      for (const command of ["timeout 30", "env", "env | grep PATH", "time", "nice", "FOO=1"]) {
        expect(normalizeCommand(command)).toBe(command);
      }
    });

    it("leaves a flagged sudo alone: its argument span is not safely parseable", () => {
      expect(normalizeCommand("sudo -u www git diff")).toBe("sudo -u www git diff");
    });

    it("disproves a long unterminated assignment run without backtracking", () => {
      const input = "A=1 ".repeat(200) + 'B="unterminated';
      const t0 = performance.now();
      normalizeCommand(input);
      expect(performance.now() - t0).toBeLessThan(250);
    });
  });

  // #339: routing saw `ssh`/`pct exec`, not the command they run, so every remote
  // command fell to the shell fallback (38% in the as-recorded table, docs/benchmarks.md).
  describe("unwraps commands run elsewhere (#339)", () => {
    const shapes: [string, string, Handler][] = [
      ["ssh h 'git status'", "git status", gitStatusHandler],
      ['ssh -p 22 h "docker ps"', "docker ps", dockerPsHandler],
      ["ssh -p22 h git status", "git status", gitStatusHandler],
      ["ssh -p22 -tt -o StrictHostKeyChecking=no root@10.0.0.5 git log --stat", "git log --stat", gitLogHandler],
      ["ssh -i ~/.ssh/k -J bastion h 'rg foo src'", "rg foo src", grepHandler],
      ["ssh h 'cd /x && git diff'", "git diff", gitDiffHandler],
      ["pct exec 108 -- git status", "git status", gitStatusHandler],
      ["pct exec 108 git log", "git log", gitLogHandler],
      ["pct exec 108 -- bash -c 'git diff HEAD'", "git diff HEAD", gitDiffHandler],
      ["ssh jupiter pct exec 108 -- ls -la /etc", "ls -la /etc", lsHandler],
      ["docker exec -it -u root -w /app web find . -name x", "find . -name x", findHandler],
      ["docker exec --user=root web git status", "git status", gitStatusHandler],
      ["bash -lc 'grep -rn foo src'", "grep -rn foo src", grepHandler],
      ['sh -c "git log \\"--format=%h\\""', 'git log "--format=%h"', gitLogHandler],
      ["timeout 30 ssh h 'git status'", "git status", gitStatusHandler],
    ];

    for (const [command, inner, handler] of shapes) {
      it(`routes ${command}`, () => {
        expect(normalizeCommand(command)).toBe(inner);
        expect(getBashHandler({ command })).toBe(handler);
      });
    }

    it("routes a remote compound command to the compound handler", () => {
      expect(getBashHandler({ command: "ssh h 'git status; uptime'" })).toBe(compoundHandler);
    });

    it("keeps a local pipeline after the quoted remote command", () => {
      expect(normalizeCommand("ssh h 'journalctl -n 500' | grep err")).toBe("journalctl -n 500 | grep err");
    });

    it("leaves ambiguous or commandless shapes as they are", () => {
      for (const command of [
        "ssh h", "ssh -N -L 8080:x:80 h", "ssh -N h sleep 10", "ssh -Z h ls", 'ssh -o "A B" h ls', "ssh h 'unterminated",
        "ssh h 'it'\\''s'", "ssh h 'a' b", "ssh -p", "pct exec", "pct exec abc -- ls", "pct list",
        "docker exec web", "docker exec --rm web ls", "bash script.sh", "bash -c", "sh -c rg",
      ]) {
        expect(() => normalizeCommand(command)).not.toThrow();
        expect(normalizeCommand(command)).toBe(command);
      }
    });

    it("fingerprints the remote wrapper and the command, never the host or id", () => {
      expect(bashFingerprint("ssh -p 22 jupiter 'git status'")).toBe("ssh git status");
      expect(bashFingerprint("pct exec 108 -- journalctl -n 200")).toBe("pct exec journalctl");
      expect(bashFingerprint("ssh jupiter pct exec 108 -- docker ps")).toBe("ssh pct exec docker ps");
      expect(bashFingerprint("docker exec web ls")).toBe("docker exec ls");
      expect(bashFingerprint("bash -c 'rg foo'")).toBe("rg"); // runs locally
      expect(bashFingerprint("timeout 30 git diff")).toBe("git diff");
      expect(bashFingerprint("ssh jupiter")).toBe("ssh");
    });

    it("sees a content read inside a remote command", () => {
      expect(isContentRead("ssh h 'cat /etc/hosts'")).toBe(true);
      expect(isContentRead("ssh h 'journalctl -u x | tail -50'")).toBe(true);
      expect(isContentRead("pct exec 108 -- sed -n 1,40p /etc/x.conf")).toBe(true);
      expect(isContentRead("ssh h 'docker ps'")).toBe(false);
    });

    // A transcript replay found these delivered whole before #339 and summarized
    // after it, once the split respected quotes: a missed read drops lines Claude
    // asked for, so the quote-blind split stays as well.
    it("still sees a read that no unwrap reaches", () => {
      expect(isBoundedRead("sed -n '70,115p;255,300p' src/router.py")).toBe(true);
      expect(isBoundedRead("cd /x && grep -n '' f.ts | sed -n '85,175p;285,345p'")).toBe(true);
      expect(isBoundedRead("for h in a b; do ssh $h 'journalctl -n 500 | tail -20'; done")).toBe(true);
      expect(isBoundedRead(`ssh h 'pct exec 165 -- runuser -u r -- bash -c "free -g | head -2"'`)).toBe(true);
    });

    it("accepts reading a quoted pipe as a read, capped at the passthrough size", () => {
      expect(isContentRead('echo "pipe it | head -5" > notes.txt')).toBe(true);
    });
  });

  // #353: rtk's PreToolUse hook rewrites the command first, so the hook saw `rtk`
  // and lumped every command into one fingerprint, and `rtk read f` was not a read.
  describe("commands rewritten by rtk (#353)", () => {
    // The shapes `rtk rewrite` 1.0.1 produces for cat, head, git, ssh and wrappers.
    const RTK_DIFF = [
      " src/handlers/bash.ts | 12 +++++++-----", " src/handlers/shell.ts |  4 ++--", " 2 files changed, 10 insertions(+), 6 deletions(-)",
      "", "Changes:", "", "src/handlers/bash.ts", "@@ -740,6 +740,9 @@ export function getBashHandler", "-  const command = normalizeCommand(rawCommand);",
      "+  const { command, wrappers } = unwrapCommand(rawCommand);", "  +7 -5", "", "src/handlers/shell.ts", "@@ -64,6 +64,7 @@", "+  const hints = 1;", "  +3 -1",
    ].join("\n");

    it("fingerprints rtk and the command it runs", () => {
      expect(bashFingerprint("rtk git diff HEAD~3")).toBe("rtk git diff");
      expect(bashFingerprint("cd src && rtk git diff")).toBe("rtk git diff");
      expect(bashFingerprint("timeout 30 rtk git log -5")).toBe("rtk git log");
      expect(bashFingerprint("rtk ssh anubis 'git status'")).toBe("rtk ssh git status");
      expect(bashFingerprint("rtk read src/cli.ts --head-lines 40")).toBe("rtk read");
      expect(bashFingerprint("rtk recall 18f9a13f3086")).toBe("rtk recall");
      expect(bashFingerprint("rtk -v cargo test")).toBe("rtk cargo test");
    });

    it("treats rtk's reads and the reads it runs as content reads", () => {
      expect(isContentRead("rtk read src/handlers/collapse.ts")).toBe(true);
      expect(isContentRead("rtk read src/cli.ts --tail-lines 20")).toBe(true);
      expect(isContentRead("rtk recall 18f9a13f3086 --tail 50")).toBe(true);
      expect(isContentRead("rtk git diff HEAD~3")).toBe(true);
      expect(isContentRead("rtk git status")).toBe(false);
    });

    it("routes rtk output to the shell fallback, never a parser for the raw command", () => {
      for (const command of ["rtk git diff HEAD~3", "rtk git log -5", "rtk git status", "rtk grep -rn foo src", "rtk ls -la", "rtk ssh h 'docker ps'", "cd src && rtk git diff"]) {
        expect(getBashHandler({ command })).toBe(shellHandler);
      }
      // A read is the shell summary without failure lines (#358).
      expect(getBashHandler({ command: "rtk read f" })).toBe(contentReadHandler);
      expect(getBashHandler({ command: "rtk git status; rtk git diff" })).toBe(compoundHandler);
    });

    it("claims no count for rtk's header-stripped diff", () => {
      const output = { stdout: RTK_DIFF, stderr: "", exit_code: 0 };
      const { summary } = getBashHandler({ command: "rtk git diff HEAD~3" })("Bash", output);
      expect(summary).toBe(shellHandler("Bash", output).summary);
      expect(summary).not.toMatch(/^git diff —/);
    });

    it("claims no count for rtk's elided grep, which grepHandler would miscount", () => {
      // rtk prints its true total, then a sample and a hint for the rest.
      const shown = Array.from({ length: 200 }, (_, i) => `src/m${i % 43}.ts:${i + 1}:export const f${i} = 1;`);
      const stdout = ["338 matches in 63 files:", "", ...shown, "+20 more files [+138 hidden: rtk recall 207c077f54e0]"].join("\n");
      const output = { stdout, stderr: "", exit_code: 0 };
      expect(grepHandler("Bash", output).summary).toMatch(/^grep — 200 matches in 43 files/); // the false count
      const { summary } = getBashHandler({ command: "rtk grep -rn export src" })("Bash", output);
      expect(summary).not.toMatch(/^grep —/);
      expect(summary).toContain("338 matches in 63 files:");
    });

    it("leaves a command that only mentions rtk alone", () => {
      expect(normalizeCommand("rtk")).toBe("rtk");
      expect(normalizeCommand("rtkx git diff")).toBe("rtkx git diff");
      expect(getBashHandler({ command: "git diff" })).toBe(gitDiffHandler);
    });
  });

  it("routes gh commands to ghHandler", () => {
    expect(getBashHandler({ command: "gh pr list" })).toBe(ghHandler);
    expect(getBashHandler({ command: "gh issue list" })).toBe(ghHandler);
    expect(getBashHandler({ command: "gh pr checks 142" })).toBe(ghHandler);
  });

  it("getHandler routes Bash tool name to bash dispatcher", () => {
    const handler = getHandler("Bash", "output", { command: "git diff HEAD" });
    expect(handler).toBe(gitDiffHandler);
  });

  // #308 dogfooding: `ls …; git check-ignore …; git diff | wc -c` got an ls
  // summary and the other two results vanished. Several commands mean several
  // outputs, so no single command's handler fits them.
  describe("routes compound commands to compoundHandler (#308)", () => {
    it.each([
      "ls -la .claude/; git check-ignore -v x; git diff | wc -c",
      "grep -n a f && grep -n b g",
      "bun test x | tail -4; bun run typecheck | tail -3",
      "git diff\ngit status",
      "make || echo failed",
      "cd /repo && git diff; git status",
    ])("%p", (command) => {
      expect(getBashHandler({ command })).toBe(compoundHandler);
    });

    it.each([
      ["cd /repo && git diff", gitDiffHandler],
      ["git log --oneline | head -5", gitLogHandler],
      ["grep 'a; b' file", grepHandler],
      ['grep "a && b" file', grepHandler],
      ["grep -rn $(echo a; echo b) src", grepHandler],
      ["grep -rn a\\;b src", grepHandler],
      ["git diff HEAD;", gitDiffHandler],
      ["git diff 2>&1 | tail -20", gitDiffHandler],
    ] as [string, Handler][])("not compound: %p", (command, handler) => {
      expect(getBashHandler({ command })).toBe(handler);
    });
  });
});

describe("compoundHandler (#308)", () => {
  const sections = (n: number) =>
    Array.from({ length: n }, (_, i) => `== section ${i}\nresult line for section ${i}`).join("\n");

  it("passes a modest multi-command output through whole", () => {
    const text = sections(20); // 40 lines: every section's result survives
    const { summary, originalSize } = compoundHandler("Bash", { stdout: text, stderr: "" });
    expect(summary).toBe(text);
    expect(originalSize).toBe(Buffer.byteLength(text, "utf8"));
  });

  it("keeps head, tail and middle errors of a long one", () => {
    const lines = Array.from({ length: 300 }, (_, i) => `line ${i}`);
    lines[150] = "error: build failed in the middle";
    const { summary } = compoundHandler("Bash", { stdout: lines.join("\n"), stderr: "" });
    expect(summary).toContain("line 0");
    expect(summary).toContain("line 29");
    expect(summary).toContain("line 299");
    expect(summary).toContain("line 285");
    expect(summary).toContain("error: build failed in the middle");
    expect(summary).not.toContain("line 100\n");
  });
});

// ---------------------------------------------------------------------------
// isBoundedRead (#327)
// ---------------------------------------------------------------------------

describe("isBoundedRead", () => {
  it("recognises a command that limits its own output", () => {
    for (const command of [
      'grep -n "class X" -A 30 src/x.ts | head -40',
      "grep -B2 -A22 foo src/x.ts | head -50",
      "grep -n foo src/x.ts | head -3; sed -n 900,1000p src/x.ts",
      "sed -n '900,1000p' src/x.ts",
      'sed -n "5p" src/x.ts',
      "git log --oneline | head",
      "bun test 2>&1 | tail -30",
      "head -n 80 README.md",
      "tail -20 build.log",
      "grep -rn -C3 foo src",
      "rg -n --context 5 foo src",
      "grep -rnA4 foo src",
      "grep -m 5 foo src/x.ts",
    ]) expect(isBoundedRead(command)).toBe(true);
  });

  it("recognises a sed -n range whose ends the shell computes, or an N,+M range", () => {
    for (const command of [
      'sed -n "$((n-40)),$((n+40))p" src/x.ts',
      'sed -n "${start},${end}p" src/x.ts',
      "sed -n '120,+40p' src/x.ts",
      'sed -n "$start,+75p" src/x.ts',
      "sed -n '30,$p' src/x.ts",
    ]) expect(isBoundedRead(command)).toBe(true);
  });

  it("does not take a sed substitution or every-Nth-line step for a range", () => {
    for (const command of [
      "sed -n 's/^KEY=//p' .env.example",
      'sed -n "s/$pat//p" src/x.ts',
      "sed -n '0~5p' src/x.ts",
    ]) expect(isBoundedRead(command)).toBe(false);
  });

  it("does not mistake other commands for a bound", () => {
    for (const command of [
      "grep -rn foo src",
      "cat header.txt",
      "ls -A 3",
      "ps -A",
      "sed 's/a/b/' src/x.ts",
      "sed -n '/start/,/end/p' src/x.ts",
      "git log --format=%h",
      "./scripts/headless-run.sh",
      "echo head -5",
    ]) expect(isBoundedRead(command)).toBe(false);
  });

  it("sees through cd and wrapper prefixes", () => {
    expect(isBoundedRead("timeout 30 grep -A 30 foo src")).toBe(true);
    expect(isBoundedRead("cd /repo && sudo tail -n 50 /var/log/x")).toBe(true);
  });
});

describe("isContentRead (#332)", () => {
  it("recognises reads of file or diff content", () => {
    for (const command of [
      "cat README.md", "cat -n src/x.py", "git diff", "git diff main -- src/", "git show HEAD~1",
      "git --no-pager diff", "cd /repo && cat a.md", 'echo "=== a"; cat a.md; echo "=== b"; cat b.md',
      "timeout 30 cat big.log", "sed -n 5,20p x.ts", "grep -n foo -A 5 x.ts",
      "git log -p -3 src/x.ts", "git log --patch main..HEAD", "git stash show -p stash@{0}",
    ]) expect(isContentRead(command)).toBe(true);
  });

  it("does not count other commands", () => {
    for (const command of [
      "git log --oneline", "git status", "ls -la", "grep -rn foo src", "./catalog --list",
      "concat a b", "echo cat", "git difftool", "bun test", "git log --oneline -p5x", "git stash show",
      "git log --pretty=%h",
    ]) expect(isContentRead(command)).toBe(false);
  });
});

describe("failure lines from a file read versus a run (#358)", () => {
  // Source that mentions errors past the 25-line head, as a file read sees it.
  const source = [
    ...Array.from({ length: 30 }, (_, i) => `const v${i} = ${i};`),
    'throw new ApiError("validation_error", "Validation failed.");',
  ].join("\n");
  const envelope = { stdout: source, stderr: "", exit_code: 0 };

  it("recognises a pipeline that starts by reading a file", () => {
    for (const command of [
      "cat src/x.ts", "head -n 200 x.log", "tail -n 500 /var/log/syslog", "sed -n 1,400p x.ts",
      "cat x.ts | grep -v '^$'", "rtk read src/x.ts", "ssh host cat /etc/x",
      "cat x.log | grep -v DEBUG | sort | uniq -c | head -50", `cat x.log | grep -E "warn|fail"`,
    ]) expect(isFileRead(command)).toBe(true);
  });

  it("treats a command piped to head, and a file fed to a run, as runs", () => {
    for (const command of [
      "journalctl -b -1 | head -200", "cat <<'EOF' | ssh host bash", "concat a b", "python3 x.py",
      "cat q.sql | psql db", "cat urls | xargs -n1 curl -sS", "head -5 f | python3 x.py",
      "cat x.log | grep ERR | bash",
    ]) expect(isFileRead(command)).toBe(false);
  });

  it("adds failure lines to a file fed to a run", () => {
    const { summary } = getBashHandler({ command: "cat q.sql | psql db" })("Bash", envelope);
    expect(summary).toContain("Validation failed");
  });

  it("adds no failure lines to a file read", () => {
    const { summary } = getBashHandler({ command: "cd /repo && cat src/x.ts" })("Bash", envelope);
    expect(summary).toContain("+6 more lines");
    expect(summary).not.toContain("Validation failed");
  });

  it("adds them to a command piped to head (control)", () => {
    const { summary } = getBashHandler({ command: "journalctl -b -1 | head -200" })("Bash", envelope);
    expect(summary).toContain("Validation failed");
  });
});

// ---------------------------------------------------------------------------
// commandFingerprint (#251 — per-command savings attribution)
// ---------------------------------------------------------------------------

describe("commandFingerprint", () => {
  // #260: fingerprints are derived from the NORMALIZED command, so a newline-
  // separated `cd` prefix mis-attributed the row to the family "cd" and hid the
  // real command from the #251 breakdown.
  it("attributes a newline-separated `cd` prefix to the wrapped command (#260)", () => {
    expect(commandFingerprint(normalizeCommand("cd /repo\ngit diff"))).toBe("git diff");
    expect(commandFingerprint(normalizeCommand("cd /repo\ngrep -rn foo src/"))).toBe("grep");
    expect(commandFingerprint(normalizeCommand('cd "/my repo" && rg foo'))).toBe("rg");
  });

  it("still attributes a bare `cd` with no wrapped command to cd (#260)", () => {
    expect(commandFingerprint(normalizeCommand("cd /repo"))).toBe("cd");
  });

  it("returns the leading verb for a plain command", () => {
    expect(commandFingerprint("rg foobar src/")).toBe("rg");
    expect(commandFingerprint("tsc --noEmit")).toBe("tsc");
    expect(commandFingerprint("cat file.txt")).toBe("cat");
  });

  it("includes the subcommand for dispatcher tools", () => {
    expect(commandFingerprint("git diff HEAD~1")).toBe("git diff");
    expect(commandFingerprint("cargo build --release")).toBe("cargo build");
    expect(commandFingerprint("docker ps -a")).toBe("docker ps");
    expect(commandFingerprint("go test ./...")).toBe("go test");
  });

  it("pairs with normalizeCommand so git global flags don't pollute the fingerprint", () => {
    expect(commandFingerprint(normalizeCommand("git --no-pager diff"))).toBe("git diff");
    expect(commandFingerprint(normalizeCommand("git -C /some/repo diff HEAD~1"))).toBe("git diff");
  });

  it("strips leading env-var assignments (value discarded, never in the fingerprint)", () => {
    expect(commandFingerprint("RECALL_DEBUG=1 bun test")).toBe("bun test");
    expect(commandFingerprint("TOKEN=sk-secret-xyz rg pattern")).toBe("rg");
  });

  // SECRET-SAFETY: an argument or credential must never enter the fingerprint.
  it("never captures an argument, URL, header value, or secret", () => {
    expect(commandFingerprint('curl -H "Authorization: Bearer sk-live-abc123" https://api')).toBe("curl");
    expect(commandFingerprint("psql postgres://user:pw@host:5432/db")).toBe("psql");
    expect(commandFingerprint("aws s3 cp s3://bucket/secret .")).toBe("aws"); // aws not a dispatcher in the set
    expect(commandFingerprint("mysql -uroot -phunter2")).toBe("mysql");
    // git IS a dispatcher, but only the bare subcommand word is taken — never the arg:
    expect(commandFingerprint("git clone https://tok:x@github.com/o/r")).toBe("git clone");
  });

  it("returns '' (unknown) when there is no bare leading token", () => {
    expect(commandFingerprint("./deploy.sh --prod")).toBe("");
    expect(commandFingerprint("$(which node) app.js")).toBe("");
    expect(commandFingerprint("")).toBe("");
  });

  // Shell operators glued to a token without a space still terminate it (#252 review).
  it("terminates a token at a glued shell operator, not just whitespace", () => {
    expect(commandFingerprint("ls;pwd")).toBe("ls");
    expect(commandFingerprint("make&&./run")).toBe("make");
    expect(commandFingerprint("rg foo|wc -l")).toBe("rg");
  });

  // Irregular whitespace between a dispatcher verb and its subcommand (#252 review).
  it("finds the subcommand across irregular whitespace", () => {
    expect(commandFingerprint("git   diff --stat")).toBe("git diff");
    expect(commandFingerprint("git\tdiff")).toBe("git diff");
  });

  // Wrapper prefixes are skipped so the wrapped operation is attributed (#252 review).
  it("skips leading wrapper commands (sudo/time/nice) to the real verb", () => {
    expect(commandFingerprint("sudo systemctl restart pg")).toBe("systemctl");
    expect(commandFingerprint("sudo git diff")).toBe("git diff");
    expect(commandFingerprint("time cargo build")).toBe("cargo build");
    // A flagged wrapper isn't safely parseable → keeps the wrapper name (documented).
    expect(commandFingerprint("sudo -u www git diff")).toBe("sudo");
  });
});

// ---------------------------------------------------------------------------
// ghHandler
// ---------------------------------------------------------------------------

describe("ghHandler", () => {
  isolateProfiles();

  const makeOutput = (stdout: string) =>
    JSON.stringify({ stdout, stderr: "", exit_code: 0 });

  it("compresses gh issue list / pr list tab output", () => {
    const rows = Array.from(
      { length: 12 },
      (_, i) => `#${i + 1}\tIssue title ${i + 1}\tbug\t2026-03-0${(i % 9) + 1}`
    ).join("\n");
    const { summary } = ghHandler("Bash", makeOutput(rows));
    expect(summary).toContain("12 items");
    expect(summary).toContain("#1");
    expect(summary).toContain("… (+2 more)");
  });

  it("compresses gh pr checks tab output", () => {
    const rows = [
      "Test & typecheck\tpass\t14s\thttps://github.com/...",
      "Bundle freshness\tpass\t6s\thttps://github.com/...",
      "Lint\tfail\t2s\thttps://github.com/...",
      "Security scan\tpass\t30s\thttps://github.com/...",
      "Deploy preview\tpass\t45s\thttps://github.com/...",
      "E2E tests\tpass\t90s\thttps://github.com/...",
    ].join("\n");
    const { summary } = ghHandler("Bash", makeOutput(rows));
    expect(summary).toContain("5 pass");
    expect(summary).toContain("1 fail");
    expect(summary).toContain("fail: Lint");
  });

  it("compresses gh pr view / issue view tab metadata", () => {
    const view = [
      "title:\tFix the thing",
      "state:\tOPEN",
      "author:\tsakebomb",
      "labels:\tbug, P1: High",
      "number:\t42",
      "",
      "Some longer body content that goes on for a while.",
      "More body content here.",
    ].join("\n");
    const { summary } = ghHandler("Bash", makeOutput(view));
    expect(summary).toContain("gh view");
    expect(summary).toContain("title: Fix the thing");
    expect(summary).toContain("state: OPEN");
  });

  it("falls back to shellHandler for short output", () => {
    const short = "Pull request #142 was successfully merged.";
    const { summary } = ghHandler("Bash", makeOutput(short));
    // Short output goes through shellHandler which wraps it normally
    expect(summary).toContain("merged");
  });

  it("routes JSON stdout through JSON handler via fallback", () => {
    const json = JSON.stringify({ id: 123, name: "mcp-recall", stars: 7 });
    const { summary } = ghHandler("Bash", makeOutput(json));
    // JSON handler output, not line-count header
    expect(summary).not.toContain("[bash ·");
    expect(summary).toContain('"mcp-recall"');
  });
});

// ---------------------------------------------------------------------------
// compilerDiagnosticsHandler (cargo / go / tsc / eslint / ruff)
// ---------------------------------------------------------------------------

describe("compilerDiagnosticsHandler", () => {
  const makeOutput = (stdout: string, stderr = "", exit_code = 0) =>
    JSON.stringify({ stdout, stderr, exit_code });

  it("compresses tsc errors, surfaces them, and reflects failure", () => {
    const stdout = [
      "src/foo.ts(42,10): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
      "src/bar.ts(7,3): error TS2304: Cannot find name 'baz'.",
      "src/qux.ts(9,1): warning TS6133: 'unused' is declared but its value is never read.",
      "Found 2 errors in 2 files.",
      "",
      "Errors  Files",
      "     1  src/foo.ts:42",
      "     1  src/bar.ts:7",
    ].join("\n");
    const { summary, originalSize } = compilerDiagnosticsHandler("Bash", makeOutput(stdout, "", 2));
    expect(summary).toContain("✗");
    expect(summary).toContain("2 errors");
    expect(summary).toContain("src/foo.ts:42");
    expect(summary).toContain("not assignable");
    // Byte reduction vs original.
    expect(Buffer.byteLength(summary, "utf8")).toBeLessThan(originalSize);
  });

  it("compresses cargo errors and attaches the --> location", () => {
    const stderr = [
      "   Compiling demo v0.1.0 (/home/u/demo)",
      "error[E0308]: mismatched types",
      "  --> src/main.rs:10:20",
      "   |",
      "10 |     let x: u32 = \"hi\";",
      "   |            ---   ^^^^ expected `u32`, found `&str`",
      "   |",
      "error: aborting due to 1 previous error",
      "error: could not compile `demo` (bin \"demo\") due to 1 previous error",
    ].join("\n");
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput("", stderr, 101));
    expect(summary).toContain("✗");
    expect(summary).toContain("1 error");
    expect(summary).toContain("mismatched types");
    expect(summary).toContain("src/main.rs:10:20");
  });

  it("compresses go build errors (file:line:col form)", () => {
    const stderr = [
      "# example.com/m",
      "./main.go:10:6: undefined: doThing",
      "./util.go:3:2: imported and not used: \"fmt\"",
    ].join("\n");
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput("", stderr, 1));
    expect(summary).toContain("✗");
    expect(summary).toContain("main.go:10");
    expect(summary).toContain("undefined: doThing");
  });

  it("compresses eslint stylish output with its problem summary", () => {
    const stdout = [
      "/repo/src/a.ts",
      "  10:5  error    'x' is assigned a value but never used  no-unused-vars",
      "  22:1  warning  Unexpected console statement              no-console",
      "",
      "/repo/src/b.ts",
      "  3:9  error  Missing semicolon  semi",
      "",
      "✖ 3 problems (2 errors, 1 warning)",
    ].join("\n");
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput(stdout, "", 1));
    expect(summary).toContain("✗");
    expect(summary).toContain("2 errors");
    expect(summary).toContain("1 warning");
    expect(summary).toContain("Missing semicolon");
  });

  it("compresses ruff output and its Found-N-errors summary", () => {
    const stdout = [
      "app.py:1:8: F401 [*] `os` imported but unused",
      "app.py:5:1: E402 Module level import not at top of file",
      "Found 2 errors.",
    ].join("\n");
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput(stdout, "", 1));
    expect(summary).toContain("✗");
    expect(summary).toContain("2 errors");
    expect(summary).toContain("app.py:1");
  });

  it("keeps each diagnostic of ruff's default full format with its --> location", () => {
    const stdout = [
      "F401 [*] `os` imported but unused",
      " --> svc/mod0.py:1:8",
      "  |",
      "1 | import os",
      "  |        ^^",
      "help: Remove unused import: `os`",
      "",
      "F821 Undefined name `fallback_0`",
      " --> svc/mod0.py:6:55",
      "  |",
      "6 |     return json.loads(open(path).read()) if path else fallback_0",
      "  |                                                       ^^^^^^^^^^",
      "",
      "Found 2 errors.",
      "[*] 1 fixable with the `--fix` option.",
    ].join("\n");
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput(stdout, "", 1));
    expect(summary).toContain("2 errors");
    expect(summary).toContain("svc/mod0.py:1:8 — F401 [*] `os` imported but unused");
    expect(summary).toContain("svc/mod0.py:6:55 — F821 Undefined name `fallback_0`");
    expect(summary).not.toContain("help:");
    expect(summary).not.toContain("^^");
  });

  it("does not turn a rule-code-shaped line into an error on a run that passed", () => {
    const stdout = ["D100 checks are advisory in this project", "Build finished."].join("\n");
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput(stdout, "", 0));
    expect(summary).not.toContain("D100");
    expect(summary).not.toContain("error");
  });

  it("reports a clean run with only warnings as success", () => {
    const stderr = [
      "warning: unused variable: `y`",
      "  --> src/main.rs:4:9",
      "warning: `demo` (bin \"demo\") generated 1 warning",
    ].join("\n");
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput("", stderr, 0));
    expect(summary).toContain("✓");
    expect(summary).toContain("1 warning");
    expect(summary).not.toContain("✗");
  });

  it("SAFETY: falls back to shell (never fabricates success) when a non-zero exit yields no parseable diagnostics", () => {
    const stderr = "Segmentation fault (core dumped)\nsome unrecognised failure blob\n".repeat(3);
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput("", stderr, 139));
    // Shell fallback header, and the real failure text is preserved, not hidden.
    expect(summary).toContain("[bash ·");
    expect(summary).toContain("Segmentation fault");
    expect(summary).not.toContain("✓");
  });

  it("SAFETY: never shows ✓ when the exit code is non-zero", () => {
    // A diagnostic parses but exit is non-zero — status must be failure.
    const stderr = "warning: something minor\n  --> src/x.rs:1:1";
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput("", stderr, 1));
    expect(summary).toContain("✗");
    expect(summary).not.toContain("✓");
  });

  it("falls back to shell when output has no diagnostics at all", () => {
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput("Compiling...\nDone in 1.2s\n", "", 0));
    expect(summary).toContain("[bash ·");
  });

  it("SAFETY: an incidental host:port line on a clean exit does NOT fabricate a failure", () => {
    // `foo run build` that logs a listening address, exit 0 — must stay ✓.
    const stdout = "Compiling project...\nlocalhost.dev:8080: dev server listening\nBuild finished in 1.2s";
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput(stdout, "", 0));
    expect(summary).toContain("✓");
    expect(summary).not.toContain("✗");
    expect(summary).not.toContain("dev server listening"); // unlabeled line not shown as an error
  });

  it("does not double-list cargo's 'aborting due to N previous error' trailer", () => {
    const stderr = [
      "error[E0308]: mismatched types",
      "  --> src/main.rs:10:20",
      "error: aborting due to 1 previous error",
      "error: could not compile `demo` (bin \"demo\") due to 1 previous error",
    ].join("\n");
    const { summary } = compilerDiagnosticsHandler("Bash", makeOutput("", stderr, 101));
    expect(summary).toContain("1 error");
    expect(summary).toContain("mismatched types");
    expect(summary).not.toContain("aborting due to"); // trailer absorbed, not a diagnostic line
  });
});

// ---------------------------------------------------------------------------
// grep / ls / find / git refs (search + VCS listing handlers)
// ---------------------------------------------------------------------------

describe("grepHandler", () => {
  const out = (stdout: string) => JSON.stringify({ stdout, stderr: "", exit_code: 0 });
  const utf8 = (s: string) => Buffer.byteLength(s, "utf8");

  it("summarises match count + files and caps the sample without dropping the count", () => {
    // Long match bodies so the 40×100-char sample is smaller than 25 full
    // lines and the MAX_SAMPLE cap remains visible (#262).
    const lines = Array.from({ length: 90 }, (_, i) =>
      `src/mod${i % 6}/file.ts:${i + 1}:  ${"x".repeat(200)} const x = doThing(${i})`);
    const { summary, originalSize } = grepHandler("Bash", out(lines.join("\n")));
    expect(summary).toMatch(/grep — 90 matches in 6 files/);
    expect(summary).toContain("+50 more matches"); // 90 - 40 cap
    expect(utf8(summary)).toBeLessThan(originalSize);
  });

  it("reports no matches on empty output", () => {
    expect(grepHandler("Bash", out("")).summary).toContain("no matches");
  });

  it("falls back to shell when output is not file:line:content", () => {
    const prose = Array.from({ length: 30 }, () => "just some prose without the colon-number shape").join("\n");
    expect(grepHandler("Bash", out(prose)).summary).toContain("[bash ·");
  });

  it("summary is never larger than shellHandler for grep-shaped output", () => {
    const counts = [1, 8, 24, 25, 26, 40, 41, 90, 200];
    const pads = [0, 20, 80, 160];
    for (const n of counts) {
      for (const pad of pads) {
        const lines = Array.from({ length: n }, (_, i) =>
          `src/f${i}.ts:${i + 1}:${"x".repeat(pad)} match ${i}`);
        const input = out(lines.join("\n"));
        const specialised = grepHandler("Bash", input);
        const fallback = shellHandler("Bash", input);
        expect(utf8(specialised.summary)).toBeLessThanOrEqual(utf8(fallback.summary));
      }
    }
  });

  it("keeps the match-count header when shrinking the sample to fit the shell cap", () => {
    const lines = Array.from({ length: 90 }, (_, i) => `src/f.ts:${i + 1}: x`);
    const input = out(lines.join("\n"));
    const { summary } = grepHandler("Bash", input);
    expect(summary).toMatch(/grep — 90 matches/);
    expect(utf8(summary)).toBeLessThanOrEqual(utf8(shellHandler("Bash", input).summary));
  });

  it("keeps every match when output is under the shell line cap", () => {
    const lines = Array.from({ length: 8 }, (_, i) =>
      `src/a.ts:${i + 1}: unique_token_${i}_here`);
    const { summary } = grepHandler("Bash", out(lines.join("\n")));
    for (let i = 0; i < 8; i++) {
      expect(summary).toContain(`unique_token_${i}_here`);
    }
  });

  it("keeps high reduction on a large long-line match list", () => {
    const lines = Array.from({ length: 200 }, (_, i) =>
      `src/mod${i % 6}/file.ts:${i + 1}: ${"body ".repeat(50)} match ${i}`);
    const input = out(lines.join("\n"));
    const { summary, originalSize } = grepHandler("Bash", input);
    expect(summary).toMatch(/grep — 200 matches in 6 files/);
    expect(utf8(summary) / originalSize).toBeLessThan(0.15);
    expect(utf8(summary)).toBeLessThanOrEqual(utf8(shellHandler("Bash", input).summary));
  });
});

describe("lsHandler", () => {
  const out = (stdout: string) => JSON.stringify({ stdout, stderr: "", exit_code: 0 });
  const utf8 = (s: string) => Buffer.byteLength(s, "utf8");

  it("counts dirs vs files for long format", () => {
    const rows = [
      "total 40",
      "drwxr-xr-x 2 u g 4096 Jan 1 00:00 src",
      "drwxr-xr-x 2 u g 4096 Jan 1 00:00 tests",
      "-rw-r--r-- 1 u g  100 Jan 1 00:00 README.md",
      "-rw-r--r-- 1 u g  200 Jan 1 00:00 package.json",
    ];
    const { summary } = lsHandler("Bash", out(rows.join("\n")));
    expect(summary).toMatch(/ls — 4 entries \(2 dirs, 2 files\)/);
    expect(summary).toContain("README.md");
  });

  it("collapses recursive -R output to directory counts", () => {
    const rows = [
      "./src:", "a.ts", "b.ts", "",
      "./src/lib:", "c.ts", "",
      "./tests:", "x.test.ts",
    ];
    const { summary } = lsHandler("Bash", out(rows.join("\n")));
    expect(summary).toMatch(/ls -R — 3 directories/);
  });

  it("does NOT misread a plain listing with colon-suffixed names as recursive", () => {
    // No blank-line group separators → not `ls -R`; filenames must not be hidden.
    const rows = ["notes:", "todo:", "readme.md", "package.json"];
    const { summary } = lsHandler("Bash", out(rows.join("\n")));
    expect(summary).not.toContain("ls -R");
    expect(summary).toContain("readme.md");
    expect(summary).toContain("package.json");
  });

  it("summary is never larger than shellHandler for a long plain listing", () => {
    const counts = [2, 10, 24, 25, 40, 80];
    for (const n of counts) {
      const rows = Array.from({ length: n }, (_, i) => `file${i}.ts`);
      const input = out(rows.join("\n"));
      const specialised = lsHandler("Bash", input);
      const fallback = shellHandler("Bash", input);
      expect(utf8(specialised.summary)).toBeLessThanOrEqual(utf8(fallback.summary));
    }
  });

  it("keeps every name when the listing is under the shell line cap", () => {
    const rows = Array.from({ length: 8 }, (_, i) => `unique_ls_${i}.ts`);
    const { summary } = lsHandler("Bash", out(rows.join("\n")));
    for (let i = 0; i < 8; i++) {
      expect(summary).toContain(`unique_ls_${i}.ts`);
    }
  });
});

describe("findHandler", () => {
  const out = (stdout: string) => JSON.stringify({ stdout, stderr: "", exit_code: 0 });
  const utf8 = (s: string) => Buffer.byteLength(s, "utf8");

  it("reports path count and caps the sample", () => {
    // Paths longer than the 120-char clip so 40 clipped samples beat 25 full
    // lines and the MAX_SAMPLE cap remains visible (#262).
    const paths = Array.from({ length: 120 }, (_, i) =>
      `./src/${"deep/".repeat(40)}file${i}.ts`);
    const { summary, originalSize } = findHandler("Bash", out(paths.join("\n")));
    expect(summary).toContain("find — 120 paths");
    expect(summary).toContain("+80 more paths");
    expect(utf8(summary)).toBeLessThan(originalSize);
  });

  it("falls back when output is mostly find errors, not paths", () => {
    const errs = Array.from({ length: 20 }, (_, i) => `find: '/root/x${i}': Permission denied`).join("\n");
    expect(findHandler("Bash", out(errs)).summary).toContain("[bash ·");
  });

  it("summary is never larger than shellHandler for path lists", () => {
    const counts = [1, 8, 24, 25, 40, 80, 120];
    const pads = [0, 40, 160];
    for (const n of counts) {
      for (const pad of pads) {
        const paths = Array.from({ length: n }, (_, i) =>
          `./src/${"x".repeat(pad)}/file${i}.ts`);
        const input = out(paths.join("\n"));
        const specialised = findHandler("Bash", input);
        const fallback = shellHandler("Bash", input);
        expect(utf8(specialised.summary)).toBeLessThanOrEqual(utf8(fallback.summary));
      }
    }
  });

  it("keeps every path when output is under the shell line cap", () => {
    const paths = Array.from({ length: 8 }, (_, i) => `./src/unique_find_${i}.ts`);
    const { summary } = findHandler("Bash", out(paths.join("\n")));
    for (let i = 0; i < 8; i++) {
      expect(summary).toContain(`unique_find_${i}.ts`);
    }
  });
});

describe("gitRefsHandler", () => {
  const out = (stdout: string) => JSON.stringify({ stdout, stderr: "", exit_code: 0 });

  it("summarises git branch with current + local/remote counts", () => {
    const rows = ["* main", "  feat/a", "  feat/b", "  remotes/origin/main", "  remotes/origin/feat/a"];
    const { summary } = gitRefsHandler("Bash", out(rows.join("\n")));
    expect(summary).toMatch(/git branch — 3 local, 2 remote \(on main\)/);
  });

  it("summarises git stash list entries", () => {
    const rows = ["stash@{0}: WIP on main: abc123 msg", "stash@{1}: On feat: def456 other"];
    expect(gitRefsHandler("Bash", out(rows.join("\n"))).summary).toContain("git stash — 2 entries");
  });

  it("summarises git remote -v", () => {
    const rows = ["origin\tgit@github.com:x/y.git (fetch)", "origin\tgit@github.com:x/y.git (push)"];
    const { summary } = gitRefsHandler("Bash", out(rows.join("\n")));
    expect(summary).toContain("git remote — 1 remote");
  });

  it("shows an overflow line when git remote exceeds the cap (never drops silently)", () => {
    const rows = Array.from({ length: 30 }, (_, i) =>
      [`r${i}\tgit@github.com:o/r${i}.git (fetch)`, `r${i}\tgit@github.com:o/r${i}.git (push)`]).flat();
    const { summary } = gitRefsHandler("Bash", out(rows.join("\n")));
    expect(summary).toContain("git remote — 30 remotes");
    expect(summary).toContain("+5 more");
  });
});

// ---------------------------------------------------------------------------
// gitDiffHandler
// ---------------------------------------------------------------------------

const SAMPLE_DIFF = `diff --git a/src/foo.ts b/src/foo.ts
index abc123..def456 100644
--- a/src/foo.ts
+++ b/src/foo.ts
@@ -10,7 +10,7 @@ function doThing() {
 context line
-old line
+new line
 context line
@@ -50,3 +50,5 @@
 more context
+added line 1
+added line 2
diff --git a/src/bar.ts b/src/bar.ts
index 111111..222222 100644
--- a/src/bar.ts
+++ b/src/bar.ts
@@ -1,3 +1,2 @@
 keep
-remove this
`;

describe("gitDiffHandler", () => {
  it("shows file count and line stats in header", () => {
    const { summary } = gitDiffHandler("Bash", { stdout: SAMPLE_DIFF, stderr: "", exit_code: 0 });
    expect(summary).toContain("2 files changed");
    expect(summary).toContain("+3");
    expect(summary).toContain("-2");
  });

  it("lists each changed file with per-file stats", () => {
    const { summary } = gitDiffHandler("Bash", { stdout: SAMPLE_DIFF, stderr: "", exit_code: 0 });
    expect(summary).toContain("src/foo.ts");
    expect(summary).toContain("src/bar.ts");
  });

  it("lists per-file hunk counts only when the body was cut", () => {
    expect(gitDiffHandler("Bash", { stdout: SAMPLE_DIFF, stderr: "", exit_code: 0 }).summary).not.toContain("2 hunks");
    const stdout = `${bigFile("src/a.ts", 40)}\n${SAMPLE_DIFF}`;
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    expect(summary).toContain("(40 hunks)");
    expect(summary).toContain("(2 hunks)");
    expect(summary).toContain("(1 hunk)");
  });

  it("returns no-changes message for empty diff", () => {
    const { summary } = gitDiffHandler("Bash", { stdout: "", stderr: "", exit_code: 0 });
    expect(summary).toContain("no changes");
  });

  it("reports originalSize correctly", () => {
    const output = { stdout: SAMPLE_DIFF, stderr: "", exit_code: 0 };
    const { originalSize } = gitDiffHandler("Bash", output);
    expect(originalSize).toBeGreaterThan(0);
  });

  it("keeps the changed and context lines under their hunk header", () => {
    const { summary } = gitDiffHandler("Bash", { stdout: SAMPLE_DIFF, stderr: "", exit_code: 0 });
    expect(summary).toContain("@@ -10,7 +10,7 @@ function doThing() {\n context line\n-old line\n+new line");
    expect(summary).toContain("-remove this");
  });

  it("drops the index and ---/+++ lines the file header already names", () => {
    const { summary } = gitDiffHandler("Bash", { stdout: SAMPLE_DIFF, stderr: "", exit_code: 0 });
    expect(summary).not.toContain("index abc123");
    expect(summary).not.toContain("+++ b/src/foo.ts");
  });

  // A file of `hunks` hunks, each `width` added lines naming the file and hunk.
  const bigFile = (path: string, hunks: number, width = 20) => [
    `diff --git a/${path} b/${path}`, "index 1111111..2222222 100644", `--- a/${path}`, `+++ b/${path}`,
    ...Array.from({ length: hunks }, (_, h) => [`@@ -${h * 100},3 +${h * 100},${width} @@`,
      ...Array.from({ length: width }, (_, i) => `+const ${path.replace(/\W/g, "_")}_h${h}_l${i} = "a line long enough to cost bytes";`)]).flat(),
  ].join("\n");

  it("stays within the body budget and names what it elided", () => {
    const stdout = bigFile("src/a.ts", 40);
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    const bytes = Buffer.byteLength(summary, "utf8");
    expect(bytes).toBeLessThan(DIFF_BODY_BYTES + 1024);
    // The share left after whole hunks goes to the next one's head, not to waste.
    expect(bytes).toBeGreaterThan(DIFF_BODY_BYTES * 0.95);
    expect(summary).toContain("src_a_ts_h0_l0");
    expect(summary).toMatch(/… \d+ more hunks? \(\+\d+ -0\) in src\/a\.ts/);
  });

  it("shares the budget so a large first file cannot crowd out a later one", () => {
    const stdout = `${bigFile("src/a.ts", 40)}\n${bigFile("src/b.ts", 1, 3)}`;
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    expect(summary).toContain("src_b_ts_h0_l2");
    expect(summary).toContain("src_a_ts_h0_l0");
  });

  it("costs no more per file than the overview line once the budget is spent", () => {
    const stdout = Array.from({ length: 200 }, (_, i) => bigFile(`src/f${i}.ts`, 2)).join("\n");
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    const overview = summary.split("\n").filter((l) => /\(\d+ hunks?\)$/.test(l));
    expect(overview).toHaveLength(200);
    const overviewBytes = Buffer.byteLength(overview.join("\n"), "utf8");
    expect(Buffer.byteLength(summary, "utf8")).toBeLessThan(overviewBytes + DIFF_BODY_BYTES + 1024);
  });

  it("budgets changed lines that arrive without a hunk header", () => {
    const stdout = "diff --git a/f b/f\n" + "+added line\n".repeat(1000);
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    expect(Buffer.byteLength(summary, "utf8")).toBeLessThan(DIFF_BODY_BYTES + 1024);
    expect(summary).toContain("+1000 -0");
  });

  it("keeps a --binary patch's data out of the summary and the counts", () => {
    const data = Array.from({ length: 300 }, (_, i) => `zcmV+${i}-Q8bXa+dk-P${"x".repeat(60)}`).join("\n");
    const stdout = `diff --git a/logo.png b/logo.png\nindex 1111111..2222222 100644\nGIT binary patch\nliteral 9000\n${data}\n\n${SAMPLE_DIFF}`;
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    expect(summary).not.toContain("zcmV+");
    expect(summary).toContain("GIT binary patch");
    expect(summary).toContain("3 files changed, +3 -2");
  });

  it("names the commit header lines it cut", () => {
    const message = Array.from({ length: 30 }, (_, i) => `    body line ${i}`).join("\n");
    const stdout = `commit 9540379abcdef\nAuthor: A <a@b.c>\n\n${message}\n\n${SAMPLE_DIFF}`;
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    expect(summary).toContain("body line 0");
    expect(summary).not.toContain("body line 29");
    expect(summary).toMatch(/… \d+ more commit header lines/);
  });

  it("keeps the commit header git show prints before the diff", () => {
    const stdout = `commit 9540379abcdef\nAuthor: A <a@b.c>\nDate:   Thu Oct 23 2026\n\n    fix: store the saved result\n\n${SAMPLE_DIFF}`;
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    expect(summary).toContain("commit 9540379abcdef");
    expect(summary).toContain("fix: store the saved result");
  });

  it("clips an over-wide diff line", () => {
    const stdout = `diff --git a/x.min.js b/x.min.js\n@@ -1 +1 @@\n+${"x".repeat(20_000)}`;
    const { summary } = gitDiffHandler("Bash", { stdout, stderr: "", exit_code: 0 });
    expect(summary).toMatch(/… \(\+\d+ chars\)/);
  });
});

// ---------------------------------------------------------------------------
// gitLogHandler
// ---------------------------------------------------------------------------

const ONELINE_LOG = `abc1234 Fix authentication bug in login flow
def5678 Add new user profile feature
7890abc Update dependencies to latest versions
`;

const FULL_LOG = `commit abc1234567890abcdef
Author: Jane Dev <jane@example.com>
Date:   Sun Mar 2 10:00:00 2026 -0800

    Fix authentication bug in login flow

    More details about the fix.

commit def5678901234abcde
Author: John Dev <john@example.com>
Date:   Sat Mar 1 09:00:00 2026 -0800

    Add new user profile feature
`;

describe("gitLogHandler", () => {
  it("handles --oneline format with commit count header", () => {
    const { summary } = gitLogHandler("Bash", { stdout: ONELINE_LOG, stderr: "", exit_code: 0 });
    expect(summary).toContain("3 commits");
    expect(summary).toContain("Fix authentication bug");
  });

  it("handles full format and extracts subject lines", () => {
    const { summary } = gitLogHandler("Bash", { stdout: FULL_LOG, stderr: "", exit_code: 0 });
    expect(summary).toContain("2 commits");
    expect(summary).toContain("Fix authentication bug in login flow");
    expect(summary).toContain("Add new user profile feature");
  });

  it("truncates at 20 commits with overflow count", () => {
    const manyCommits = Array.from({ length: 25 }, (_, i) => `abc${String(i).padStart(4, "0")} commit ${i}`).join("\n");
    const { summary } = gitLogHandler("Bash", { stdout: manyCommits, stderr: "", exit_code: 0 });
    expect(summary).toContain("+5 more commits");
  });

  it("returns no-commits message for empty log", () => {
    const { summary } = gitLogHandler("Bash", { stdout: "", stderr: "", exit_code: 0 });
    expect(summary).toContain("no commits");
  });

  it("falls back to the shell handler for a custom format it cannot parse", () => {
    // git log -3 --format="%H%n%B%n---": neither oneline nor "commit <hash>" blocks (#350)
    const custom = [
      "3af300f0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6", "feat: record handler per output", "", "---",
      "ea341eb0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6", "chore: release v1.16.1", "", "---",
      "c0cce410c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6", "fix(bash): recognise a sed -n range", "", "---",
    ].join("\n");
    const output = { stdout: custom, stderr: "", exit_code: 0 };
    const { summary } = gitLogHandler("Bash", output);
    expect(summary).not.toContain("0 commits");
    expect(summary).toContain("chore: release v1.16.1");
    expect(summary).toBe(shellHandler("Bash", output).summary);
  });
});

// ---------------------------------------------------------------------------
// terraformPlanHandler
// ---------------------------------------------------------------------------

const SAMPLE_PLAN = `
Terraform used the selected providers to generate the following execution
plan. Resource actions are indicated with the following symbols:
  + create
  ~ update in-place
  - destroy

Terraform will perform the following actions:

  # aws_instance.web will be created
  + resource "aws_instance" "web" {
      + ami = "ami-12345678"
    }

  # aws_security_group.main will be updated in-place
  ~ resource "aws_security_group" "main" {
      ~ ingress = []
    }

  # aws_s3_bucket.old will be destroyed
  - resource "aws_s3_bucket" "old" {}

Plan: 2 to add, 1 to change, 1 to destroy.
`;

describe("terraformPlanHandler", () => {
  it("includes the Plan: summary line", () => {
    const { summary } = terraformPlanHandler("Bash", { stdout: SAMPLE_PLAN, stderr: "", exit_code: 0 });
    expect(summary).toContain("Plan: 2 to add, 1 to change, 1 to destroy");
  });

  it("lists each resource with action symbol", () => {
    const { summary } = terraformPlanHandler("Bash", { stdout: SAMPLE_PLAN, stderr: "", exit_code: 0 });
    expect(summary).toContain("+ aws_instance.web");
    expect(summary).toContain("~ aws_security_group.main");
    expect(summary).toContain("- aws_s3_bucket.old");
  });

  it("falls back to shell handler for non-plan output", () => {
    const plainOutput = { stdout: "Initializing the backend...\nSuccess!", stderr: "", exit_code: 0 };
    const { summary } = terraformPlanHandler("Bash", plainOutput);
    // Falls back to shellHandler — no terraform-specific content, just plain output
    expect(summary).toContain("lines");
  });
});

// ---------------------------------------------------------------------------
// gitStatusHandler
// ---------------------------------------------------------------------------

const GIT_STATUS_LONG = `On branch feat/foo
Your branch is up to date with 'origin/feat/foo'.

Changes to be committed:
  (use "git restore --staged <file>..." to unstage)
	modified:   src/tools.ts
	new file:   src/format.ts

Changes not staged for commit:
  (use "git add <file>..." to update an unstaged file)
	modified:   README.md

Untracked files:
  (use "git add <file>..." to include in what will be committed)
	docs/new-guide.md
	tmp/scratch.ts
`;

const GIT_STATUS_SHORT = `M  src/tools.ts
A  src/format.ts
 M README.md
?? docs/new-guide.md
`;

describe("gitStatusHandler", () => {
  it("reports staged files count and names (long format)", () => {
    const { summary } = gitStatusHandler("Bash", { stdout: GIT_STATUS_LONG, stderr: "", exit_code: 0 });
    expect(summary).toContain("staged");
    expect(summary).toContain("src/tools.ts");
  });

  it("reports unstaged files (long format)", () => {
    const { summary } = gitStatusHandler("Bash", { stdout: GIT_STATUS_LONG, stderr: "", exit_code: 0 });
    expect(summary).toContain("unstaged");
    expect(summary).toContain("README.md");
  });

  it("reports untracked files (long format)", () => {
    const { summary } = gitStatusHandler("Bash", { stdout: GIT_STATUS_LONG, stderr: "", exit_code: 0 });
    expect(summary).toContain("untracked");
    expect(summary).toContain("docs/new-guide.md");
  });

  it("parses porcelain (short) format", () => {
    const { summary } = gitStatusHandler("Bash", { stdout: GIT_STATUS_SHORT, stderr: "", exit_code: 0 });
    expect(summary).toContain("staged");
    expect(summary).toContain("untracked");
  });

  it("returns clean message for empty output", () => {
    const { summary } = gitStatusHandler("Bash", { stdout: "", stderr: "", exit_code: 0 });
    expect(summary).toContain("clean working tree");
  });

  it("reports originalSize correctly", () => {
    const output = { stdout: GIT_STATUS_LONG, stderr: "", exit_code: 0 };
    const { originalSize } = gitStatusHandler("Bash", output);
    expect(originalSize).toBeGreaterThan(0);
  });

  const status = (stdout: string) => gitStatusHandler("Bash", { stdout, stderr: "", exit_code: 0 }).summary;

  it("keeps a short-format entry whose staged column is blank", () => {
    expect(status(GIT_STATUS_SHORT)).toContain("unstaged (1): M README.md");
  });

  it("lists every entry when all short-format lines start with a space", () => {
    const summary = status(" M apps/admin/src/api.ts\n M apps/api/src/db/schema.ts\n D apps/old.ts\n?? tasks/\n");
    expect(summary).toContain("unstaged (3): M apps/admin/src/api.ts, M apps/api/src/db/schema.ts, D apps/old.ts");
    expect(summary).toContain("untracked (1): tasks/");
  });

  it("keeps the -sb branch line", () => {
    expect(status("## feat/x...origin/feat/x [ahead 2]\n M a.ts\n")).toContain("## feat/x...origin/feat/x [ahead 2]");
  });

  it("keeps the branch and tracking lines (long format)", () => {
    const summary = status(GIT_STATUS_LONG);
    expect(summary).toContain("On branch feat/foo");
    expect(summary).toContain("Your branch is up to date with 'origin/feat/foo'.");
  });

  it("keeps a detached HEAD line", () => {
    expect(status("HEAD detached at 1a2b3c4\nChanges not staged for commit:\n\tmodified:   a.ts\n")).toContain("HEAD detached at 1a2b3c4");
  });

  it("lists up to 50 paths per category, then counts the rest", () => {
    const files = Array.from({ length: 60 }, (_, i) => `?? src/file-${i}.ts`).join("\n");
    const summary = status(files);
    expect(summary).toContain("src/file-49.ts");
    expect(summary).not.toContain("src/file-50.ts");
    expect(summary).toContain("+10 more");
  });

  it("reports every conflict kind, short and long", () => {
    expect(status("UU src/a.ts\nAA src/b.ts\nDU src/c.ts\n M src/d.ts\n")).toContain("conflicts (3): UU src/a.ts, AA src/b.ts, DU src/c.ts");
    const long = status("Unmerged paths:\n\tboth modified:   src/a.ts\n\tdeleted by them: src/b.ts\n\tadded by us:     src/c.ts\n");
    expect(long).toContain("conflicts (3)");
    expect(long).toContain("src/b.ts");
    expect(long).toContain("src/c.ts");
  });

  it("keeps unstaged renames and type changes (long format)", () => {
    const summary = status("Changes not staged for commit:\n\trenamed:    old.ts -> new.ts\n\ttypechange: link.ts\n");
    expect(summary).toContain("old.ts -> new.ts");
    expect(summary).toContain("link.ts");
  });

  it("keeps both paths of a short-format rename", () => {
    expect(status("R  src/old.ts -> src/new.ts\n")).toContain("src/old.ts -> src/new.ts");
  });
});

// ---------------------------------------------------------------------------
// packageInstallHandler
// ---------------------------------------------------------------------------

const BUN_INSTALL_OUTPUT = `bun install v1.1.0
  + express@4.19.2
  + typescript@5.4.3
  120 packages installed [1.23s]
`;

const NPM_INSTALL_OUTPUT = `
added 42 packages, and audited 43 packages in 3s

2 packages are looking for funding
  run \`npm fund\` for details

found 0 vulnerabilities
`;

const PIP_INSTALL_OUTPUT = `
Collecting requests>=2.28
  Downloading requests-2.31.0-py3-none-any.whl (62 kB)
Successfully installed certifi-2024.2.2 charset-normalizer-3.3.2 requests-2.31.0
`;

describe("packageInstallHandler", () => {
  it("extracts bun package count", () => {
    const { summary } = packageInstallHandler("Bash", { stdout: BUN_INSTALL_OUTPUT, stderr: "", exit_code: 0 });
    expect(summary).toContain("120 packages installed");
  });

  it("extracts npm added count", () => {
    const { summary } = packageInstallHandler("Bash", { stdout: NPM_INSTALL_OUTPUT, stderr: "", exit_code: 0 });
    expect(summary).toContain("added 42 packages");
  });

  it("extracts pip install count", () => {
    const { summary } = packageInstallHandler("Bash", { stdout: PIP_INSTALL_OUTPUT, stderr: "", exit_code: 0 });
    expect(summary).toContain("pip: 3 packages installed");
  });

  it("surfaces errors from stderr", () => {
    const output = {
      stdout: "",
      stderr: "error: Cannot find module 'missing-package'\nnpm error Exit status 1",
      exit_code: 1,
    };
    const { summary } = packageInstallHandler("Bash", output);
    expect(summary).toContain("error:");
  });

  it("surfaces stderr when the Bash payload arrives as a JSON string (extractStderr fix)", () => {
    // Production shape: the Bash tool delivers a JSON *string*, not an object.
    // Before the extractStderr fix this stderr was silently dropped for every
    // CLI-aware Bash handler — this guards the blast-radius claim.
    const output = JSON.stringify({
      stdout: "",
      stderr: "npm error code E404\nnpm error 404 Not Found - missing-package",
      exit_code: 1,
    });
    const { summary } = packageInstallHandler("Bash", output);
    expect(summary).toContain("error:");
    expect(summary).toContain("E404");
  });

  it("reports originalSize correctly", () => {
    const output = { stdout: BUN_INSTALL_OUTPUT, stderr: "", exit_code: 0 };
    const { originalSize } = packageInstallHandler("Bash", output);
    expect(originalSize).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// testRunnerHandler
// ---------------------------------------------------------------------------

const BUN_TEST_PASS = `
 tests/tools.test.ts:
   ✓ forget guard rejects older_than_days = 0

 543 pass
 0 fail
 Ran 543 tests across 15 files. [923.00ms]
`;

const PYTEST_OUTPUT = `
=========================== test session starts ============================
collected 47 items

tests/test_api.py ...........
tests/test_models.py ...

=============================== 3 passed, 1 warning in 0.45s ===============
`;

const JEST_FAIL_OUTPUT = `
  ● AuthService › login fails with invalid creds

Tests: 1 failed, 4 passed, 5 total
`;

const GO_TEST_OUTPUT = `
ok  	github.com/user/repo/pkg/auth	0.043s
ok  	github.com/user/repo/pkg/db	0.112s
FAIL	github.com/user/repo/pkg/api	0.034s
--- FAIL: TestHandleRequest (0.00s)
`;

describe("testRunnerHandler", () => {
  it("summarises bun test pass result", () => {
    const { summary } = testRunnerHandler("Bash", { stdout: BUN_TEST_PASS, stderr: "", exit_code: 0 });
    expect(summary).toContain("pass");
    expect(summary).toContain("543 passed");
  });

  it("summarises pytest pass result", () => {
    const { summary } = testRunnerHandler("Bash", { stdout: PYTEST_OUTPUT, stderr: "", exit_code: 0 });
    expect(summary).toContain("3 passed");
  });

  it("shows FAIL status and failure details for jest failures", () => {
    const { summary } = testRunnerHandler("Bash", { stdout: JEST_FAIL_OUTPUT, stderr: "", exit_code: 1 });
    expect(summary).toContain("FAIL");
    expect(summary).toContain("1 failed");
    expect(summary).toContain("4 passed");
  });

  it("handles go test output with per-package results", () => {
    const { summary } = testRunnerHandler("Bash", { stdout: GO_TEST_OUTPUT, stderr: "", exit_code: 1 });
    expect(summary).toContain("FAIL");
    expect(summary).toContain("--- FAIL: TestHandleRequest");
  });

  it("reports originalSize correctly", () => {
    const output = { stdout: BUN_TEST_PASS, stderr: "", exit_code: 0 };
    const { originalSize } = testRunnerHandler("Bash", output);
    expect(originalSize).toBeGreaterThan(0);
  });

  // #308 dogfooding: these summaries dropped or misstated what a follow-up needed.
  describe("keeps what a failing run needs (#308)", () => {
    const BUN_TEST_FAIL = [
      "bun test v1.3.14 (0d9b296a)",
      "",
      "tests/hooks.test.ts:",
      "851 |       expect(run(shape).row?.full_content).toBe(text);",
      "                                                 ^",
      "error: expect(received).toBe(expected)",
      "",
      'Expected: "shape value 0"',
      'Received: ""',
      "",
      "      at <anonymous> (tests/hooks.test.ts:851:44)",
      "(fail) Bash envelope > stores stdout + stderr for the object shape [2.26ms]",
      "",
      " 4 pass",
      " 54 filtered out",
      " 1 fail",
      " 12 expect() calls",
      "Ran 5 tests across 1 file. [68.00ms]",
    ].join("\n");

    it("keeps a bun failure's error message next to its name", () => {
      const { summary } = testRunnerHandler("Bash", { stdout: "", stderr: BUN_TEST_FAIL });
      expect(summary).toContain("error: expect(received).toBe(expected)");
      expect(summary).toContain("(fail) Bash envelope > stores stdout + stderr for the object shape");
    });

    it("takes bun's total from its Ran line, not from the counts it happened to see", () => {
      // `| tail -4` cut the pass line: the old summary said "1 failed (1 total)".
      const tail = " 1 fail\n 12 expect() calls\nRan 5 tests across 1 file. [68.00ms]";
      const { summary } = testRunnerHandler("Bash", { stdout: tail, stderr: "" });
      expect(summary).toContain("(5 total)");
      expect(summary).not.toContain("(1 total)");
    });

    it("never reports pass while it lists failures", () => {
      const failLines = "(fail) a > one [1ms]\n(fail) a > two [1ms]";
      const { summary } = testRunnerHandler("Bash", { stdout: failLines, stderr: "" });
      expect(summary).toStartWith("test runner — FAIL");
      expect(summary).toContain("2 failed");
      // A runner without per-test count lines: only the failure name says FAIL.
      const jest = testRunnerHandler("Bash", { stdout: "  ✕ adds numbers (3 ms)", stderr: "" });
      expect(jest.summary).toStartWith("test runner — FAIL: no counts in output");
    });

    it("reads pytest's failed-first summary line", () => {
      // pytest prints "1 failed, 2 passed in 0.12s"; the old parser kept only "2 passed".
      const { summary } = testRunnerHandler("Bash", { stdout: "1 failed, 2 passed, 1 skipped in 0.12s", stderr: "" });
      expect(summary).toStartWith("test runner — FAIL");
      expect(summary).toContain("2 passed, 1 failed, 1 skipped");
    });

    it("counts (pass) lines when no count line is present", () => {
      const lines = "(pass) a > one [1ms]\n(pass) a > two [1ms]\n(fail) a > three [1ms]";
      const { summary } = testRunnerHandler("Bash", { stdout: lines, stderr: "" });
      expect(summary).toContain("2 passed");
      expect(summary).toContain("1 failed");
    });

    it("does not turn console noise in a passing run into failures", () => {
      const out = "error: retrying connection (expected in this test)\n\n 12 pass\n 0 fail\nRan 12 tests across 1 file.";
      const { summary } = testRunnerHandler("Bash", { stdout: out, stderr: "" });
      expect(summary).toStartWith("test runner — pass");
      expect(summary).not.toContain("failures:");
    });

    // #320: bun names are `describe > it`, so a cut from the end removed what
    // told parameterised cases apart, and the diff after `error:` was dropped.
    const longSuite = "handlePostToolUse — Bash output cut at ~50 KB (#316) > sizes, stores and summarises the persisted output for the";
    const bunDiffFailure = (shape: string) => [
      "5 |       expect(a).toBe(b);",
      "                ^",
      "error: expect(received).toBe(expected)",
      "",
      '  "persisted row 1',
      '- persisted row 2"',
      "+ persisted row 2",
      '+ "',
      "",
      "- Expected  - 1",
      "+ Received  + 2",
      "",
      "      at <anonymous> (tests/hooks.test.ts:957:52)",
      `(fail) ${longSuite} ${shape} shape [0.11ms]`,
    ];
    const BUN_TWO_DIFFS = [...bunDiffFailure("object"), ...bunDiffFailure("JSON string"), "", " 4 pass", " 2 fail"].join("\n");

    it("keeps the end of a long failure name, where cases differ", () => {
      const { summary } = testRunnerHandler("Bash", { stdout: BUN_TWO_DIFFS, stderr: "" });
      expect(summary).toContain("for the object shape");
      expect(summary).toContain("for the JSON string shape");
      // Past the line limit the middle goes, not the end.
      const deep = `(fail) ${"outer suite > ".repeat(20)}case for the JSON string shape [3ms]`;
      const clipped = testRunnerHandler("Bash", { stdout: `${deep}\n 0 pass\n 1 fail`, stderr: "" }).summary;
      const nameLine = clipped.split("\n").find(l => l.includes("(fail)"))!;
      expect(nameLine).toContain(" … ");
      expect(nameLine).toContain("case for the JSON string shape");
      expect(nameLine.trim().length).toBeLessThanOrEqual(160);
    });

    it("keeps a bun failure's diff lines, not the diff legend", () => {
      const { summary } = testRunnerHandler("Bash", { stdout: BUN_TWO_DIFFS, stderr: "" });
      expect(summary).toContain('- persisted row 2"');
      expect(summary).toContain("+ persisted row 2");
      expect(summary).not.toContain("- Expected  - 1");
    });

    it("keeps bun's Expected and Received lines", () => {
      const { summary } = testRunnerHandler("Bash", { stdout: "", stderr: BUN_TEST_FAIL });
      expect(summary).toContain('Expected: "shape value 0"');
      expect(summary).toContain('Received: ""');
    });

    it("keeps jest's Expected and Received lines after the failure name", () => {
      const out = "  ● math › adds\n\n    expect(received).toBe(expected)\n\n    Expected: 4\n    Received: 3\n\nTests: 1 failed, 2 passed, 3 total";
      const { summary } = testRunnerHandler("Bash", { stdout: out, stderr: "" });
      expect(summary).toContain("● math › adds");
      expect(summary).toContain("Expected: 4");
      expect(summary).toContain("Received: 3");
    });

    it("lists every failure name before spending the cap on detail", () => {
      const many = Array.from({ length: 12 }, (_, i) => [
        "error: expect(received).toBe(expected)", "", `Expected: ${i}`, `Received: ${i + 1}`, "",
        `(fail) suite > case ${i} [1ms]`,
      ].join("\n")).join("\n") + "\n 0 pass\n 12 fail";
      const { summary } = testRunnerHandler("Bash", { stdout: many, stderr: "" });
      for (let i = 0; i < 12; i++) expect(summary).toContain(`(fail) suite > case ${i}`);
      expect(summary).toContain("Expected: 0");
      expect(summary.split("\n").length).toBeLessThanOrEqual(24);
    });

    it("keeps pytest assertion lines", () => {
      const out = "FAILED tests/test_x.py::test_add - assert 3 == 4\nE       assert 3 == 4\n1 failed, 2 passed in 0.12s";
      const { summary } = testRunnerHandler("Bash", { stdout: out, stderr: "" });
      expect(summary).toContain("E       assert 3 == 4");
    });
  });
});

// ---------------------------------------------------------------------------
// dockerPsHandler
// ---------------------------------------------------------------------------

const DOCKER_PS_OUTPUT = `CONTAINER ID   IMAGE              COMMAND                  CREATED        STATUS          PORTS                    NAMES
a1b2c3d4e5f6   nginx:latest       "/docker-entrypoint.…"   2 hours ago    Up 2 hours      0.0.0.0:80->80/tcp       web
b2c3d4e5f6a1   postgres:16        "docker-entrypoint.s…"   2 hours ago    Up 2 hours      0.0.0.0:5432->5432/tcp   db
c3d4e5f6a1b2   redis:7-alpine     "docker-entrypoint.s…"   2 hours ago    Up 2 hours      6379/tcp                 cache
`;

describe("dockerPsHandler", () => {
  it("shows container count in header", () => {
    const { summary } = dockerPsHandler("Bash", { stdout: DOCKER_PS_OUTPUT, stderr: "", exit_code: 0 });
    expect(summary).toContain("3 containers");
  });

  it("includes container names", () => {
    const { summary } = dockerPsHandler("Bash", { stdout: DOCKER_PS_OUTPUT, stderr: "", exit_code: 0 });
    expect(summary).toContain("web");
    expect(summary).toContain("db");
    expect(summary).toContain("cache");
  });

  it("includes status info", () => {
    const { summary } = dockerPsHandler("Bash", { stdout: DOCKER_PS_OUTPUT, stderr: "", exit_code: 0 });
    expect(summary).toContain("Up");
  });

  it("returns no-containers message for empty output", () => {
    const { summary } = dockerPsHandler("Bash", { stdout: "", stderr: "", exit_code: 0 });
    expect(summary).toContain("no containers");
  });

  it("returns no-running message for header-only output", () => {
    const headerOnly = `CONTAINER ID   IMAGE   COMMAND   CREATED   STATUS   PORTS   NAMES\n`;
    const { summary } = dockerPsHandler("Bash", { stdout: headerOnly, stderr: "", exit_code: 0 });
    expect(summary).toContain("no containers running");
  });

  it("reports originalSize correctly", () => {
    const output = { stdout: DOCKER_PS_OUTPUT, stderr: "", exit_code: 0 };
    const { originalSize } = dockerPsHandler("Bash", output);
    expect(originalSize).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// buildToolHandler
// ---------------------------------------------------------------------------

const MAKE_SUCCESS_OUTPUT = `make[1]: Nothing to be done for 'all'.
`;

const MAKE_ERROR_OUTPUT = `make[1]: Entering directory '/home/user/project'
cc -Wall -o main main.c
main.c:42:10: error: 'undefined_var' undeclared (first use in this function)
main.c:42:10: note: each undeclared identifier is reported only once
make[1]: *** [Makefile:15: main] Error 1
make[1]: Leaving directory '/home/user/project'
`;

const JUST_ERROR_OUTPUT = `error: recipe \`build\` failed with exit code 1
justfile:12
`;

describe("buildToolHandler", () => {
  it("shows success for clean make output", () => {
    const { summary } = buildToolHandler("Bash", { stdout: MAKE_SUCCESS_OUTPUT, stderr: "", exit_code: 0 });
    expect(summary).toContain("build");
    expect(summary).toContain("completed successfully");
  });

  it("shows compiler error lines", () => {
    const { summary } = buildToolHandler("Bash", { stdout: MAKE_ERROR_OUTPUT, stderr: "", exit_code: 2 });
    expect(summary).toContain("error");
    expect(summary).toContain("undefined_var");
  });

  it("shows make error summary line", () => {
    const { summary } = buildToolHandler("Bash", { stdout: MAKE_ERROR_OUTPUT, stderr: "", exit_code: 2 });
    expect(summary).toContain("Error 1");
  });

  it("handles just error output", () => {
    const { summary } = buildToolHandler("Bash", { stdout: JUST_ERROR_OUTPUT, stderr: "", exit_code: 1 });
    expect(summary).toContain("error");
  });

  it("reports originalSize correctly", () => {
    const output = { stdout: MAKE_SUCCESS_OUTPUT, stderr: "", exit_code: 0 };
    const { originalSize } = buildToolHandler("Bash", output);
    expect(originalSize).toBeGreaterThan(0);
  });

  describe("a recipe that runs tests keeps what the tests report (#325)", () => {
    const failedNames = Array.from({ length: 6 }, (_, i) => `FAILED app/tests/test_api.py::test_case_${i} - AssertionError: expected ${i}`);
    const pytestViaJust = [
      ...Array.from({ length: 69 }, (_, i) => `app/tests/test_api.py::test_ok_${i} PASSED`),
      ...failedNames,
      "=================== 6 failed, 69 passed in 3.21s ===================",
      "error: Recipe `test` failed on line 3 with exit code 1",
    ].join("\n");

    it("summarises pytest output from just as a test run with every failing name", () => {
      const { summary } = buildToolHandler("Bash", { stdout: pytestViaJust, stderr: "" });
      expect(summary).toContain("FAIL: 69 passed, 6 failed");
      for (const name of failedNames) expect(summary).toContain(name.slice(0, 60));
      expect(summary).toContain("error: Recipe `test` failed");
    });

    it("shows the recipe error once when the test summary already carries it", () => {
      const { summary } = buildToolHandler("Bash", { stdout: pytestViaJust, stderr: "" });
      expect(summary.split("error: Recipe `test` failed").length - 1).toBe(1);
    });

    it("summarises bun output from make, keeping make's error from stderr", () => {
      const stdout = [
        ...Array.from({ length: 40 }, (_, i) => `(pass) suite > case ${i} [0.10ms]`),
        "(fail) suite > the broken one [0.20ms]",
        "", " 40 pass", " 1 fail", "Ran 41 tests across 1 file. [1.00s]",
      ].join("\n");
      const payload = JSON.stringify({ stdout, stderr: "make: *** [Makefile:3: test] Error 1", interrupted: false, isImage: false });
      const { summary } = buildToolHandler("Bash", payload);
      expect(summary).toContain("FAIL: 40 passed, 1 failed");
      expect(summary).toContain("(fail) suite > the broken one");
      expect(summary).toContain("make: *** [Makefile:3: test] Error 1");
    });

    it("keeps a later step's error when the tests passed", () => {
      const stdout = [
        ...Array.from({ length: 40 }, (_, i) => `(pass) suite > case ${i} [0.10ms]`),
        "", " 40 pass", " 0 fail", "Ran 40 tests across 1 file. [1.00s]",
        "src/app.ts:3:5: error: 'unused' is declared but never read",
        "error: Recipe `ci` failed on line 7 with exit code 1",
      ].join("\n");
      const { summary } = buildToolHandler("Bash", { stdout, stderr: "" });
      expect(summary).toContain("pass: 40 passed");
      expect(summary).toContain("src/app.ts:3:5: error: 'unused'");
      expect(summary).toContain("error: Recipe `ci` failed");
    });
  });
});

// ---------------------------------------------------------------------------
// tavilyHandler
// ---------------------------------------------------------------------------

const TAVILY_SEARCH = JSON.stringify({
  query: "bun runtime benchmarks",
  answer: "Bun is a fast all-in-one JavaScript runtime. Benchmarks show it is 3x faster than Node.js for many workloads.",
  results: [
    {
      title: "Bun vs Node.js Performance",
      url: "https://example.com/bun-benchmarks",
      content: "Bun achieves significant speed improvements over Node.js in HTTP throughput and startup time.",
      raw_content: "FULL PAGE CONTENT ".repeat(500),
      score: 0.98,
    },
    {
      title: "Runtime Comparison 2026",
      url: "https://example.com/comparison",
      content: "Comparing Bun, Deno, and Node.js across a variety of workloads including I/O and CPU tasks.",
      raw_content: "FULL PAGE CONTENT ".repeat(500),
      score: 0.91,
    },
  ],
  response_time: 1.23,
});

describe("tavilyHandler", () => {
  it("includes the query in the summary", () => {
    const { summary } = tavilyHandler("mcp__tavily__tavily_search", TAVILY_SEARCH);
    expect(summary).toContain("bun runtime benchmarks");
  });

  it("includes the synthesized answer in full", () => {
    const { summary } = tavilyHandler("mcp__tavily__tavily_search", TAVILY_SEARCH);
    expect(summary).toContain("3x faster than Node.js");
  });

  it("includes result titles and URLs", () => {
    const { summary } = tavilyHandler("mcp__tavily__tavily_search", TAVILY_SEARCH);
    expect(summary).toContain("Bun vs Node.js Performance");
    expect(summary).toContain("https://example.com/bun-benchmarks");
  });

  it("includes a content snippet for each result", () => {
    const { summary } = tavilyHandler("mcp__tavily__tavily_search", TAVILY_SEARCH);
    expect(summary).toContain("significant speed improvements");
  });

  it("drops raw_content and score — summary is much smaller than original", () => {
    const { summary, originalSize } = tavilyHandler("mcp__tavily__tavily_search", TAVILY_SEARCH);
    expect(Buffer.byteLength(summary, "utf8")).toBeLessThan(originalSize * 0.1);
  });

  it("truncates content snippets at 150 characters", () => {
    const longContent = "x".repeat(300);
    const input = JSON.stringify({
      query: "test",
      results: [{ title: "T", url: "https://example.com", content: longContent, raw_content: "", score: 1 }],
    });
    const { summary } = tavilyHandler("mcp__tavily__tavily_search", input);
    expect(summary).toContain("…");
  });

  it("caps results at 10 with overflow count", () => {
    const manyResults = Array.from({ length: 15 }, (_, i) => ({
      title: `Result ${i}`,
      url: `https://example.com/${i}`,
      content: `Content for result ${i}`,
      raw_content: "",
      score: 0.9,
    }));
    const input = JSON.stringify({ query: "test", results: manyResults });
    const { summary } = tavilyHandler("mcp__tavily__tavily_search", input);
    expect(summary).toContain("5 more");
    expect(summary).not.toContain("Result 14");
  });

  it("works without an answer field", () => {
    const input = JSON.stringify({
      query: "no answer",
      results: [{ title: "T", url: "https://example.com", content: "some content", raw_content: "", score: 1 }],
    });
    const { summary } = tavilyHandler("mcp__tavily__tavily_search", input);
    expect(summary).toContain("no answer");
    expect(summary).toContain("some content");
  });

  it("falls back gracefully for non-JSON output", () => {
    const { summary } = tavilyHandler("mcp__tavily__tavily_search", "plain text response");
    expect(summary).toContain("plain text response");
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = tavilyHandler("mcp__tavily__tavily_search", TAVILY_SEARCH);
    expect(originalSize).toBe(Buffer.byteLength(TAVILY_SEARCH, "utf8"));
  });

  it("routes tavily tools to tavily handler", () => {
    expect(getHandler("mcp__tavily__tavily_search", "{}")).toBe(tavilyHandler);
    expect(getHandler("mcp__tavily__tavily_research", "{}")).toBe(tavilyHandler);
    expect(getHandler("mcp__tavily__tavily_extract", "{}")).toBe(tavilyHandler);
  });
});

// ---------------------------------------------------------------------------
// gitlabHandler
// ---------------------------------------------------------------------------

describe("gitlabHandler", () => {
  const SINGLE_ISSUE = JSON.stringify({
    iid: 12,
    title: "Fix the pipeline",
    state: "opened",
    web_url: "https://gitlab.com/org/repo/-/issues/12",
    labels: ["bug", "P1"],
    description: "The pipeline fails on merge requests targeting the main branch.",
  });

  it("summarises a single issue with iid", () => {
    const { summary } = gitlabHandler("mcp__gitlab__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("!12");
    expect(summary).toContain('"Fix the pipeline"');
    expect(summary).toContain("[opened]");
  });

  it("includes web_url", () => {
    const { summary } = gitlabHandler("mcp__gitlab__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("https://gitlab.com/org/repo/-/issues/12");
  });

  it("includes labels as plain strings", () => {
    const { summary } = gitlabHandler("mcp__gitlab__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("bug");
    expect(summary).toContain("P1");
  });

  it("includes description excerpt", () => {
    const { summary } = gitlabHandler("mcp__gitlab__get_issue", SINGLE_ISSUE);
    expect(summary).toContain("pipeline fails on merge requests");
  });

  it("truncates long descriptions with ellipsis", () => {
    const item = JSON.stringify({ iid: 1, title: "T", state: "opened", description: "x".repeat(300) });
    const { summary } = gitlabHandler("mcp__gitlab__get_issue", item);
    expect(summary).toContain("…");
  });

  it("summarises an array of items", () => {
    const arr = JSON.stringify([
      { iid: 1, title: "First MR", state: "merged" },
      { iid: 2, title: "Second MR", state: "opened" },
    ]);
    const { summary } = gitlabHandler("mcp__gitlab__list_merge_requests", arr);
    expect(summary).toContain("!1");
    expect(summary).toContain("!2");
  });

  it("truncates arrays longer than 10 items", () => {
    const items = Array.from({ length: 15 }, (_, i) => ({ iid: i + 1, title: `Item ${i + 1}`, state: "opened" }));
    const { summary } = gitlabHandler("mcp__gitlab__list_issues", JSON.stringify(items));
    expect(summary).toContain("5 more");
  });

  it("falls back gracefully for non-JSON text", () => {
    const { summary } = gitlabHandler("mcp__gitlab__get_file", "plain text response");
    expect(summary).toContain("plain text response");
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = gitlabHandler("mcp__gitlab__get_issue", SINGLE_ISSUE);
    expect(originalSize).toBe(Buffer.byteLength(SINGLE_ISSUE, "utf8"));
  });

  it("routes gitlab tools to gitlab handler", () => {
    expect(getHandler("mcp__gitlab__list_issues", "{}")).toBe(gitlabHandler);
    expect(getHandler("mcp__gitlab__get_merge_request", "{}")).toBe(gitlabHandler);
  });
});

// ---------------------------------------------------------------------------
// databaseHandler
// ---------------------------------------------------------------------------

describe("databaseHandler", () => {
  const NODE_PG = JSON.stringify({
    rows: [
      { id: 1, name: "Alice", email: "alice@example.com" },
      { id: 2, name: "Bob", email: "bob@example.com" },
    ],
    fields: [{ name: "id" }, { name: "name" }, { name: "email" }],
    rowCount: 2,
  });

  const BARE_ARRAY = JSON.stringify([
    { id: 1, status: "active", amount: 100 },
    { id: 2, status: "closed", amount: 200 },
    { id: 3, status: "active", amount: 300 },
  ]);

  const RESULTS_WRAPPER = JSON.stringify({
    results: [
      { user_id: 10, score: 99 },
      { user_id: 11, score: 88 },
    ],
  });

  it("handles node-postgres shape with fields array", () => {
    const { summary } = databaseHandler("mcp__postgres__query", NODE_PG);
    expect(summary).toContain("2 rows");
    expect(summary).toContain("3 cols");
    expect(summary).toContain("id");
    expect(summary).toContain("Alice");
  });

  it("handles bare array of row objects", () => {
    const { summary } = databaseHandler("mcp__postgres__query", BARE_ARRAY);
    expect(summary).toContain("3 rows");
    expect(summary).toContain("status");
    expect(summary).toContain("active");
  });

  it("handles results wrapper shape", () => {
    const { summary } = databaseHandler("mcp__mysql__execute", RESULTS_WRAPPER);
    expect(summary).toContain("2 rows");
    expect(summary).toContain("user_id");
    expect(summary).toContain("99");
  });

  it("includes column names header", () => {
    const { summary } = databaseHandler("mcp__postgres__query", NODE_PG);
    expect(summary).toContain("headers:");
    expect(summary).toContain("name");
    expect(summary).toContain("email");
  });

  it("returns empty result set message for zero rows", () => {
    const empty = JSON.stringify({ rows: [], fields: [{ name: "id" }] });
    const { summary } = databaseHandler("mcp__postgres__query", empty);
    expect(summary).toContain("0 rows");
    expect(summary).toContain("empty result set");
  });

  it("caps preview at 10 rows with overflow count", () => {
    const rows = Array.from({ length: 15 }, (_, i) => ({ id: i + 1, val: `v${i}` }));
    const input = JSON.stringify({ rows, fields: [{ name: "id" }, { name: "val" }] });
    const { summary } = databaseHandler("mcp__postgres__query", input);
    expect(summary).toContain("5 more rows");
  });

  it("falls back gracefully for non-JSON text", () => {
    const { summary } = databaseHandler("mcp__postgres__query", "ERROR: relation not found");
    expect(summary).toContain("ERROR: relation not found");
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = databaseHandler("mcp__postgres__query", NODE_PG);
    expect(originalSize).toBe(Buffer.byteLength(NODE_PG, "utf8"));
  });

  it("routes postgres tools to database handler", () => {
    expect(getHandler("mcp__postgres__query", "{}")).toBe(databaseHandler);
    expect(getHandler("mcp__postgres-fitgait__query", "{}")).toBe(databaseHandler);
  });

  it("routes mysql tools to database handler", () => {
    expect(getHandler("mcp__mysql__execute", "{}")).toBe(databaseHandler);
  });

  it("routes sqlite tools to database handler", () => {
    expect(getHandler("mcp__sqlite__run_query", "{}")).toBe(databaseHandler);
  });
});

// ---------------------------------------------------------------------------
// sentryHandler
// ---------------------------------------------------------------------------

const SENTRY_EVENT = JSON.stringify({
  event_id: "abc123def456",
  level: "error",
  environment: "production",
  release: "app@2.1.0",
  exception: {
    values: [
      {
        type: "TypeError",
        value: "Cannot read properties of undefined (reading 'id')",
        stacktrace: {
          frames: [
            { filename: "node_modules/express/lib/router.js", function: "next", lineno: 136 },
            { filename: "src/middleware/auth.ts", function: "verifyToken", lineno: 42 },
            { filename: "src/routes/users.ts", function: "getUser", lineno: 88 },
            { filename: "src/controllers/user.ts", function: "fetchById", lineno: 23 },
          ],
        },
      },
    ],
  },
  breadcrumbs: { values: Array.from({ length: 100 }, (_, i) => ({ message: `breadcrumb ${i}` })) },
  sdk: { name: "sentry.javascript.node", version: "7.0.0", packages: [] },
  request: { headers: { "x-forwarded-for": "1.2.3.4", authorization: "Bearer token123" } },
});

describe("sentryHandler", () => {
  it("includes exception type and value", () => {
    const { summary } = sentryHandler("mcp__sentry__get_issue", SENTRY_EVENT);
    expect(summary).toContain("TypeError");
    expect(summary).toContain("Cannot read properties of undefined");
  });

  it("includes level, environment, and release", () => {
    const { summary } = sentryHandler("mcp__sentry__get_issue", SENTRY_EVENT);
    expect(summary).toContain("[error]");
    expect(summary).toContain("env:production");
    expect(summary).toContain("release:app@2.1.0");
  });

  it("includes abbreviated event_id", () => {
    const { summary } = sentryHandler("mcp__sentry__get_issue", SENTRY_EVENT);
    expect(summary).toContain("id:abc123de");
  });

  it("includes stack frame filenames and line numbers", () => {
    const { summary } = sentryHandler("mcp__sentry__get_issue", SENTRY_EVENT);
    expect(summary).toContain("src/routes/users.ts");
    expect(summary).toContain(":88");
    expect(summary).toContain("getUser");
  });

  it("drops breadcrumbs and SDK info — summary is much smaller than original", () => {
    const { summary, originalSize } = sentryHandler("mcp__sentry__get_issue", SENTRY_EVENT);
    expect(Buffer.byteLength(summary, "utf8")).toBeLessThan(originalSize * 0.2);
  });

  it("caps stack frames at MAX_FRAMES showing last (innermost) frames", () => {
    const manyFrames = Array.from({ length: 20 }, (_, i) => ({
      filename: `src/file${i}.ts`,
      function: `fn${i}`,
      lineno: i * 10,
    }));
    const input = JSON.stringify({
      level: "error",
      exception: {
        values: [{ type: "Error", value: "boom", stacktrace: { frames: manyFrames } }],
      },
    });
    const { summary } = sentryHandler("mcp__sentry__get_issue", input);
    // Should show last 8 frames (indices 12-19)
    expect(summary).toContain("src/file19.ts");
    expect(summary).toContain("src/file12.ts");
    expect(summary).not.toContain("src/file11.ts");
  });

  it("handles array of events", () => {
    const arr = JSON.stringify([
      { level: "error", exception: { values: [{ type: "TypeError", value: "msg 1", stacktrace: { frames: [] } }] } },
      { level: "warning", exception: { values: [{ type: "RangeError", value: "msg 2", stacktrace: { frames: [] } }] } },
    ]);
    const { summary } = sentryHandler("mcp__sentry__list_issues", arr);
    expect(summary).toContain("TypeError");
    expect(summary).toContain("RangeError");
  });

  it("falls back gracefully for non-JSON text", () => {
    const { summary } = sentryHandler("mcp__sentry__get_issue", "plain error text");
    expect(summary).toContain("plain error text");
  });

  it("reports originalSize in bytes", () => {
    const { originalSize } = sentryHandler("mcp__sentry__get_issue", SENTRY_EVENT);
    expect(originalSize).toBe(Buffer.byteLength(SENTRY_EVENT, "utf8"));
  });

  it("routes sentry tools to sentry handler", () => {
    expect(getHandler("mcp__sentry__get_issue", "{}")).toBe(sentryHandler);
    expect(getHandler("mcp__sentry__list_issues", "{}")).toBe(sentryHandler);
  });
});

// ---------------------------------------------------------------------------
// stripeHandler
// ---------------------------------------------------------------------------

const STRIPE_CUSTOMERS = JSON.stringify({
  object: "list",
  data: [
    { id: "cus_JW2RJx1dRFf8kZ", name: "Daniel Sheena", email: "daniel@sabanahome.com", phone: "+15168847383" },
    { id: "cus_JJXYpwnDxyf1QS", name: "Mazak Optonics", email: "dcreekmur@mazaklaser.com", phone: null },
  ],
});

const STRIPE_INVOICES = JSON.stringify({
  object: "list",
  data: [
    {
      id: "in_1It0i5Gvh8VjBGyd8Z04Lk55",
      status: "open",
      amount_due: 250000,
      amount_paid: 0,
      currency: "usd",
      customer_name: "Daniel Sheena",
      billing_reason: "manual",
    },
    {
      id: "in_1It0MrGvh8VjBGydGmuXRvFS",
      status: "draft",
      amount_due: 0,
      amount_paid: 0,
      currency: "usd",
      customer_name: "Daniel Sheena",
      billing_reason: "manual",
    },
  ],
});

const STRIPE_PAYMENT_INTENTS = JSON.stringify({
  object: "list",
  data: [
    { id: "pi_1It0j3Gvh8VjBGydhyPkvVKe", amount: 250000, currency: "usd", status: "requires_payment_method", customer: "cus_JW2RJx1dRFf8kZ" },
    { id: "pi_1IQGk6Gvh8VjBGydTy5c9A4O", amount: 40000,  currency: "usd", status: "succeeded", customer: null },
  ],
});

const STRIPE_BALANCE = JSON.stringify({
  object: "balance",
  available: [{ amount: 50000, currency: "usd" }],
  pending:   [{ amount: 10000, currency: "usd" }],
});

describe("stripeHandler", () => {
  isolateProfiles();

  it("formats customer list with name and email", () => {
    const { summary } = stripeHandler("mcp__stripe__list_customers", STRIPE_CUSTOMERS);
    expect(summary).toContain("cus_JW2RJx1dRFf8kZ");
    expect(summary).toContain("Daniel Sheena");
    expect(summary).toContain("daniel@sabanahome.com");
  });

  it("formats invoice amounts as dollars, not cents", () => {
    const { summary } = stripeHandler("mcp__stripe__list_invoices", STRIPE_INVOICES);
    expect(summary).toContain("$2,500.00");
    expect(summary).not.toContain("250000");
  });

  it("formats payment intent amounts as dollars", () => {
    const { summary } = stripeHandler("mcp__stripe__list_payment_intents", STRIPE_PAYMENT_INTENTS);
    expect(summary).toContain("$2,500.00");
    expect(summary).toContain("$400.00");
    expect(summary).not.toContain("250000");
  });

  it("shows invoice status and billing reason", () => {
    const { summary } = stripeHandler("mcp__stripe__list_invoices", STRIPE_INVOICES);
    expect(summary).toContain("[open]");
    expect(summary).toContain("due: $2,500.00");
  });

  it("formats balance with dollar amounts", () => {
    const { summary } = stripeHandler("mcp__stripe__retrieve_balance", STRIPE_BALANCE);
    expect(summary).toContain("available: $500.00");
    expect(summary).toContain("pending: $100.00");
  });

  it("handles empty list gracefully", () => {
    const { summary } = stripeHandler("mcp__stripe__list_subscriptions", JSON.stringify({ object: "list", data: [] }));
    expect(summary).toBe("No items.");
  });

  it("handles bare empty array", () => {
    const { summary } = stripeHandler("mcp__stripe__list_subscriptions", "[]");
    expect(summary).toBe("No items.");
  });

  it("handles single object (create_customer response)", () => {
    const single = JSON.stringify({ id: "cus_new123", name: "New User", email: "new@example.com" });
    const { summary } = stripeHandler("mcp__stripe__create_customer", single);
    expect(summary).toContain("cus_new123");
    expect(summary).toContain("New User");
  });

  it("formats JPY amounts without decimal (zero-decimal currency)", () => {
    const jpy = JSON.stringify({
      object: "list",
      data: [{ id: "pi_jpy", amount: 1500, currency: "jpy", status: "succeeded" }],
    });
    const { summary } = stripeHandler("mcp__stripe__list_payment_intents", jpy);
    expect(summary).toContain("¥1,500");
    expect(summary).not.toContain("¥15.00");
  });

  it("returns overflow count for more than 10 items", () => {
    const items = Array.from({ length: 13 }, (_, i) => ({
      id: `cus_${i}`, name: `Customer ${i}`, email: `c${i}@example.com`,
    }));
    const { summary } = stripeHandler("mcp__stripe__list_customers", JSON.stringify({ object: "list", data: items }));
    expect(summary).toContain("…and 3 more");
  });

  it("routes mcp__stripe__* to stripeHandler", () => {
    expect(getHandler("mcp__stripe__list_customers", "{}")).toBe(stripeHandler);
    expect(getHandler("mcp__stripe__list_invoices", "{}")).toBe(stripeHandler);
    expect(getHandler("mcp__stripe__retrieve_balance", "{}")).toBe(stripeHandler);
  });
});

// ---------------------------------------------------------------------------
// Bash originalSize counts the command output, not the response envelope (#306)
// ---------------------------------------------------------------------------

describe("Bash handlers size the output, not the envelope (#306)", () => {
  const stdout = Array.from({ length: 200 }, (_, i) => `src/file${i}.ts:${i}: shape value ${i}`).join("\n");
  const stderr = "warning: something went sideways";
  const envelope = { stdout, stderr, interrupted: false, isImage: false, noOutputExpected: false };
  const expected = Buffer.byteLength(`${stdout}\n${stderr}`, "utf8");

  const commands = [
    "git grep shape", "git diff HEAD", "git log -20", "git status", "git branch -a",
    "terraform plan", "bun install", "bun test", "docker ps", "make build", "gh pr list",
    "tsc --noEmit", "grep -rn shape src", "ls -la", "find . -name x", "echo unrouted",
  ];

  for (const shape of ["object", "JSON string"] as const) {
    const response = shape === "object" ? envelope : JSON.stringify(envelope);
    for (const command of commands) {
      it(`${command} (${shape}) reports originalSize as stdout + stderr bytes`, () => {
        const { originalSize } = getHandler("Bash", response, { command })("Bash", response);
        expect(originalSize).toBe(expected);
      });
    }
  }
});
