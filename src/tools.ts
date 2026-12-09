/**
 * Tool handler logic for all recall__* MCP tools.
 * Pure functions that take a DB + args and return a formatted text response.
 * Server.ts wires these to the MCP SDK.
 */

export const CONTEXT_EMPTY_RESPONSE =
  "[recall: no context available yet — use recall tools to build up your context store]";

import type { Database } from "bun:sqlite";
import {
  retrieveOutput,
  retrieveSnippet,
  retrieveMatchWindow,
  retrievePeek,
  recordAccess,
  pinOutput,
  searchOutputs,
  listOutputs,
  forgetOutputs,
  foreignKeyBreakdown,
  getStats,
  getToolBreakdown,
  hasCallCounts,
  getCallBreakdown,
  CALL_OUTCOMES,
  type CallOutcome,
  getBashCommandBreakdown,
  getHandlerBreakdown,
  countUnrecordedHandler,
  getSuggestions,
  getSessionDays,
  getSessionSummary,
  getContext,
  storeOutput,
  localDay,
  type StoredOutput,
  type ForgetOptions,
  type SessionSample,
} from "./db/index";
import { loadConfig } from "./config";
import { findSecrets } from "./secrets";
import { formatBytes, formatRelativeTime } from "./format";

// ---------------------------------------------------------------------------
// Display constants
// ---------------------------------------------------------------------------

const PIN_BUDGET_WARN_PCT = 80;  // warn in recall__stats when pinned bytes reach this % of max_pinned_mb
const SEARCH_EXCERPT_LEN  = 120; // chars shown per result in recall__search
const NOTE_EXCERPT_LEN    = 200; // chars shown in recall__note store confirmation
const CONTEXT_EXCERPT_LEN = 100; // chars shown per item in recall__context
const SNIPPET_MAX         = 150; // max chars of FTS snippet shown in search results
const LIST_TOOL_COL_WIDTH = 40;  // tool name column in recall__list_stored
const LIST_ID_COL_WIDTH   = 16;  // id column in recall__list_stored header

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The local date of a stored row, the day recall__session_summary files it under. */
function formatDate(unixSecs: number): string {
  return localDay(new Date(unixSecs * 1000));
}

/**
 * Resolves an optional explicit `project_key` override for recall__forget /
 * recall__list_stored (#237). Omitting it targets the current project. A
 * supplied-but-blank key is rejected rather than silently falling back, so an
 * operator can never widen scope by accident. There is deliberately no
 * "all projects" wildcard — the override always names exactly one key.
 */
function resolveScopeKey(
  currentKey: string,
  override?: string
): { key: string } | { error: string } {
  if (override === undefined) return { key: currentKey };
  const trimmed = override.trim();
  if (trimmed === "") {
    return {
      error: `[recall: project_key must be a non-empty key — omit it to target the current project]`,
    };
  }
  return { key: trimmed };
}

/**
 * Builds a one-line footer naming rows stored under foreign project keys, so an
 * operator can discover and target them (#237). Empty when none exist.
 */
function foreignKeyFooter(db: Database, currentKey: string): string {
  const breakdown = foreignKeyBreakdown(db, currentKey);
  if (breakdown.length === 0) return "";
  const total = breakdown.reduce((n, b) => n + b.count, 0);
  const keys = breakdown.map((b) => `${b.project_key} (${b.count})`).join(", ");
  const plural = breakdown.length === 1 ? "" : "s";
  // The delete example is intentionally complete (all + confirmed): recall__forget
  // needs a selector, so a project_key-only call would silently match nothing (#241 review).
  return `[recall: ${total} item${total === 1 ? "" : "s"} under other project key${plural}: ${keys} — inspect with recall__list_stored project_key=…, delete with recall__forget project_key=… all=true confirmed=true]`;
}

function reductionPct(original: number, summary: number): string {
  if (original === 0) return "0%";
  return `${((1 - summary / original) * 100).toFixed(0)}%`;
}

function itemHeader(item: StoredOutput): string {
  return `[recall:${item.id} · ${item.tool_name} · ${formatDate(item.created_at)} · ${formatBytes(item.original_size)}→${formatBytes(item.summary_size)}]`;
}

// ---------------------------------------------------------------------------
// recall__retrieve
// ---------------------------------------------------------------------------

export type RetrieveMode = "summary" | "peek" | "full";

export interface RetrieveArgs {
  id?: string;
  /** Agents read `[recall:recall_…]` and name the parameter after it. */
  recall_id?: string;
  query?: string;
  max_bytes?: number;
  mode?: RetrieveMode;
}

const MISSING_ID =
  '[recall: pass "id": the recall_… value from the [recall:recall_… · …] line above a summary, ' +
  'e.g. recall__retrieve({"id": "recall_1a2b3c4d"}). recall__list_stored lists stored ids.]';

/**
 * The id as given or as `recall_id` (the first that is not blank), or the
 * recall_… id inside a pasted header line such as `[recall:recall_1a2b · 3KB]`.
 * Stored ids are lowercase, so a matched id is lowercased.
 */
function retrieveId(args: RetrieveArgs): string {
  const given = [args.id, args.recall_id].map((v) => v?.trim() ?? "").find(Boolean) ?? "";
  return given.match(/recall_[0-9a-f]+/i)?.[0].toLowerCase() ?? given;
}

/**
 * Graduated retrieval across three tiers:
 * - `summary` — the compressed summary, which the header already delivered.
 * - `peek`    — a bounded context window (top matching chunks with a query,
 *               head chunks without) — the default, far smaller than full.
 * - `full`    — the verbatim content, capped at `max_bytes`.
 *
 * With no `mode`, a call peeks: an id alone used to return the summary the agent
 * already had, so a retry taught it nothing.
 */
export function toolRetrieve(db: Database, args: RetrieveArgs): string {
  const config = loadConfig();
  const cap = args.max_bytes ?? config.retrieve.default_max_bytes;

  const id = retrieveId(args);
  if (!id) return MISSING_ID;
  const item = retrieveOutput(db, id);
  if (!item) {
    return `[recall: no item found with id "${id}"]`;
  }

  recordAccess(db, id);
  const header = itemHeader(item);

  const mode: RetrieveMode = args.mode ?? "peek";

  // Summary-only rows (store.retention) have no verbatim body or chunks. Return
  // the summary with an explicit note instead of an empty/misleading result, so
  // full/peek never silently yields nothing.
  if (item.full_retained === 0 && mode !== "summary") {
    return (
      `${header}\n${item.summary}\n` +
      `[recall: full body was not retained for this output (summary-only) — ` +
      `re-run the command for current output, or set store.retention="full" to keep future bodies]`
    );
  }

  const fullCapped = (): string => {
    const content = item.full_content.slice(0, cap);
    const truncated =
      item.full_content.length > cap ? `\n…(truncated at ${formatBytes(cap)})` : "";
    return `${header}\n${content}${truncated}`;
  };

  if (mode === "summary") return `${header}\n${item.summary}`;
  if (mode === "full") return fullCapped();

  // mode === "peek": bounded context window, with graceful fallbacks.
  const peek = retrievePeek(db, id, args.query);
  if (peek) return `${header}\n${peek}`;
  // Pre-chunking items with a query: legacy single-snippet path.
  if (args.query) {
    const snippet = retrieveSnippet(db, id, args.query);
    if (snippet) return `${header}\n${snippet}`;
  }
  // Nothing to peek at (no chunks / no match): fall back to full content.
  return fullCapped();
}

// ---------------------------------------------------------------------------
// recall__search
// ---------------------------------------------------------------------------

export interface SearchArgs {
  query: string;
  tool?: string;
  limit?: number;
}

export function toolSearch(
  db: Database,
  projectKey: string,
  args: SearchArgs
): string {
  const limit = args.limit ?? 5;

  // Tool filter: substring match (case-insensitive) via post-filter since FTS handles content
  const results = searchOutputs(db, args.query, {
    project_key: projectKey,
    limit: limit * 3, // over-fetch to allow tool filtering
  });

  const filtered = args.tool
    ? results.filter((r) =>
        r.tool_name.toLowerCase().includes(args.tool!.toLowerCase())
      )
    : results;

  const items = filtered.slice(0, limit);

  if (items.length === 0) {
    return `[recall: no results for "${args.query}"]`;
  }

  const lines = items.map((item, i) => {
    const excerpt = item.summary.slice(0, SEARCH_EXCERPT_LEN).replace(/\n/g, " ");
    const ellipsis = item.summary.length > SEARCH_EXCERPT_LEN ? "…" : "";
    const summaryLine = `${i + 1}. ${item.id} · ${item.tool_name} · ${formatDate(item.created_at)}\n   ${excerpt}${ellipsis}`;

    const match = retrieveMatchWindow(db, item.id, args.query, SNIPPET_MAX);
    if (!match) return summaryLine;

    const snipText = match.text.replace(/\n/g, " ").trim();
    return `${summaryLine}\n   > ${match.cutStart ? "…" : ""}${snipText}${match.cutEnd ? "…" : ""}`;
  });

  return `Found ${items.length} result${items.length === 1 ? "" : "s"} for "${args.query}":\n\n${lines.join("\n\n")}`;
}

// ---------------------------------------------------------------------------
// recall__pin
// ---------------------------------------------------------------------------

export interface PinArgs {
  id: string;
  pinned?: boolean; // defaults to true
}

export function toolPin(
  db: Database,
  projectKey: string,
  args: PinArgs
): string {
  const pinned = args.pinned ?? true;
  const outcome = pinOutput(db, args.id, projectKey, pinned, loadConfig().store.max_pinned_mb);
  if (outcome.ok) {
    return `[recall: ${pinned ? "pinned" : "unpinned"} ${args.id}]`;
  }
  if (outcome.reason === "not_found") {
    return `[recall: no item found with id "${args.id}"]`;
  }
  return (
    `[recall: cannot pin ${args.id} — pinned data would reach ` +
    `${formatBytes(outcome.pinnedBytes + outcome.itemBytes)}, over the ` +
    `${formatBytes(outcome.capBytes)} store.max_pinned_mb cap. Pinned items are exempt ` +
    `from eviction, so this cap bounds them separately from store.max_size_mb. Unpin an ` +
    `item, raise store.max_pinned_mb, or recall__forget to reclaim space.]`
  );
}

// ---------------------------------------------------------------------------
// recall__note
// ---------------------------------------------------------------------------

export interface NoteArgs {
  text: string;
  title?: string;
}

export function toolNote(
  db: Database,
  projectKey: string,
  args: NoteArgs
): string {
  // `recall__note` reaches storage without passing through the PostToolUse hook —
  // `mcp__recall__*` is excluded from interception, so the hook's secret scan
  // (hooks/post-tool-use.ts) never sees note text. Scan here or nothing does (#271).
  // Refuse rather than redact: a note is user-authored text, and silently altering
  // it would be worse than declining it. Pattern names only, never the matched value.
  const secretNames = findSecrets(`${args.title ?? ""}\n${args.text}`);
  if (secretNames.length > 0) {
    return `[recall: note NOT stored — detected ${secretNames.join(", ")}. Remove the credential and retry, or store a reference to it instead of the value.]`;
  }

  const title = args.title ?? "(note)";
  const excerpt = args.text.slice(0, NOTE_EXCERPT_LEN);
  const ellipsis = args.text.length > NOTE_EXCERPT_LEN ? "…" : "";
  const summary = `${title}: ${excerpt}${ellipsis}`;
  const originalSize = Buffer.byteLength(args.text, "utf8");
  const sessionId = localDay();

  const stored = storeOutput(db, {
    project_key: projectKey,
    session_id: sessionId,
    tool_name: "recall__note",
    summary,
    full_content: args.text,
    original_size: originalSize,
  });

  return `[recall: note stored as ${stored.id}]`;
}

// ---------------------------------------------------------------------------
// recall__export
// ---------------------------------------------------------------------------

export function toolExport(db: Database, projectKey: string): string {
  const items = db
    .prepare(
      `SELECT * FROM stored_outputs WHERE project_key = ? ORDER BY created_at ASC`
    )
    .all(projectKey) as StoredOutput[];

  if (items.length === 0) {
    return `[recall: no items to export]`;
  }

  return JSON.stringify(items, null, 2);
}

// ---------------------------------------------------------------------------
// recall__forget
// ---------------------------------------------------------------------------

export interface ForgetArgs {
  id?: string;
  tool?: string;
  session_id?: string;
  older_than_days?: number;
  all?: boolean;
  confirmed?: boolean;
  force?: boolean;
  project_key?: string;
}

export function toolForget(
  db: Database,
  projectKey: string,
  args: ForgetArgs
): string {
  const scope = resolveScopeKey(projectKey, args.project_key);
  if ("error" in scope) return scope.error;
  const usingOverride = scope.key !== projectKey;

  const hasSelector =
    args.all ||
    args.id !== undefined ||
    args.tool !== undefined ||
    args.session_id !== undefined ||
    args.older_than_days !== undefined;

  // A project_key override with no selector matches no branch in forgetOutputs and
  // would silently no-op, reading as "nothing there". Reject it explicitly so the
  // footer's suggested recovery command can't mislead (#241 review).
  if (args.project_key !== undefined && !hasSelector) {
    return `[recall: project_key needs a selector — add all: true (with confirmed: true), or id / tool / session_id / older_than_days]`;
  }

  if (args.all && !args.confirmed) {
    return `[recall: clearing all stored items requires confirmed: true]`;
  }

  if (args.older_than_days !== undefined && args.older_than_days < 1) {
    return `[recall: older_than_days must be at least 1 — use all: true with confirmed: true to delete everything]`;
  }

  const options: ForgetOptions = {
    id: args.id,
    tool: args.tool,
    session_id: args.session_id,
    older_than_days: args.older_than_days,
    all: args.all,
    force: args.force,
  };

  const deleted = forgetOutputs(db, scope.key, options);

  if (deleted === 0) {
    // Under an override, a zero match may just be a mistyped key — name the keys
    // that do exist so a typo isn't indistinguishable from "nothing there" (#241 review).
    const hint = usingOverride ? foreignKeyFooter(db, projectKey) : "";
    return hint
      ? `[recall: no items matched under project key ${scope.key} — nothing deleted]\n${hint}`
      : `[recall: no items matched — nothing deleted]`;
  }

  const scopeNote = usingOverride ? ` under project key ${scope.key}` : "";
  return `[recall: deleted ${deleted} item${deleted === 1 ? "" : "s"}${scopeNote}]`;
}

// ---------------------------------------------------------------------------
// recall__list_stored
// ---------------------------------------------------------------------------

export interface ListStoredArgs {
  limit?: number;
  offset?: number;
  tool?: string;
  sort?: "recent" | "accessed" | "size";
  project_key?: string;
}

export function toolListStored(
  db: Database,
  projectKey: string,
  args: ListStoredArgs
): string {
  const scope = resolveScopeKey(projectKey, args.project_key);
  if ("error" in scope) return scope.error;

  const limit = args.limit ?? 10;
  const offset = args.offset ?? 0;

  const order =
    args.sort === "size"
      ? "original_size DESC"
      : args.sort === "accessed"
      ? "access_count DESC, last_accessed DESC NULLS LAST, created_at DESC"
      : "created_at DESC";

  const sql = `
    SELECT * FROM stored_outputs
    WHERE project_key = ?
    ${args.tool ? "AND tool_name LIKE ?" : ""}
    ORDER BY ${order}
    LIMIT ? OFFSET ?
  `;
  const params: Array<string | number> = [scope.key];
  if (args.tool) params.push(`%${args.tool}%`);
  params.push(limit, offset);
  const items = db.prepare(sql).all(...params) as ReturnType<typeof listOutputs>;

  // Discovery footer only on the default (current-project) scope, first page —
  // not when already listing an explicit foreign key.
  const usingOverride = scope.key !== projectKey;
  const footer = !usingOverride && offset === 0 ? foreignKeyFooter(db, projectKey) : "";
  const footerSuffix = footer ? `\n${footer}` : "";

  if (!items || items.length === 0) {
    if (offset > 0) return `[recall: no more items]`;
    if (usingOverride) {
      // A zero-row override may be a mistyped key — name the keys that exist (#241 review).
      const hint = foreignKeyFooter(db, projectKey);
      const base = `[recall: no stored items under project key ${scope.key}]`;
      return hint ? `${base}\n${hint}` : base;
    }
    return `[recall: no stored items]${footerSuffix}`;
  }

  const rows = items.map((item) => {
    const reduction = reductionPct(item.original_size, item.summary_size);
    const pin = item.pinned ? " 📌" : "";
    return `${item.id}  ${item.tool_name.padEnd(LIST_TOOL_COL_WIDTH)}  ${formatDate(item.created_at)}  ${formatBytes(item.original_size).padStart(7)}→${formatBytes(item.summary_size).padEnd(8)}  ${reduction}${pin}`;
  });

  const header = `${"ID".padEnd(LIST_ID_COL_WIDTH)}  ${"Tool".padEnd(LIST_TOOL_COL_WIDTH)}  ${"Date".padEnd(10)}  ${"Size".padStart(7)} ${"→".padEnd(9)}  Red.`;
  const separator = "-".repeat(header.length);

  return `${[header, separator, ...rows].join("\n")}${footerSuffix}`;
}

// ---------------------------------------------------------------------------
// recall__context
// ---------------------------------------------------------------------------

export interface ContextArgs {
  days?: number;
  limit?: number;
}

const OVERFLOW_SESSIONS = 3; // sessions named in a sample's overflow line

/** A sample's count for a section heading: "7", or "10 of 4,522" when rows were left out. */
function formatSampleCount(sample: SessionSample): string {
  return sample.overflow.length > 0
    ? `${sample.items.length} of ${sample.total.toLocaleString("en-US")}`
    : `${sample.items.length}`;
}

/** One line naming where a sample's left-out rows live, largest session first. */
function formatSampleOverflow(overflow: SessionSample["overflow"]): string {
  const named = overflow
    .slice(0, OVERFLOW_SESSIONS)
    .map((o) => `+${o.count.toLocaleString("en-US")} more from ${o.session_id}`);
  const rest = overflow.slice(OVERFLOW_SESSIONS);
  if (rest.length > 0) {
    const restCount = rest.reduce((sum, o) => sum + o.count, 0);
    named.push(`+${restCount.toLocaleString("en-US")} more from ${rest.length} other sessions`);
  }
  return (
    `  ${named.join(" · ")}\n` +
    `    (recall__list_stored to browse; recall__forget session_id clears a session, force: true for pinned)`
  );
}

export function toolContext(
  db: Database,
  projectKey: string,
  args: ContextArgs
): string {
  const data = getContext(db, projectKey, args);
  const now = Date.now();
  const today = localDay(new Date(now));

  const isEmpty =
    data.pinned.items.length === 0 &&
    data.notes.length === 0 &&
    data.recent.length === 0 &&
    data.hot.length === 0 &&
    data.last_session === null;

  if (isEmpty) {
    return CONTEXT_EMPTY_RESPONSE;
  }

  const lines: string[] = [
    `Context — ${today}`,
    "═".repeat(36),
    `Generated ${formatRelativeTime(Date.now() - now)}`,
  ];

  if (data.pinned.items.length > 0) {
    lines.push("", `Pinned (${formatSampleCount(data.pinned)}):`);
    for (const item of data.pinned.items) {
      const excerpt = item.summary.slice(0, CONTEXT_EXCERPT_LEN).replace(/\n/g, " ");
      const ellipsis = item.summary.length > CONTEXT_EXCERPT_LEN ? "…" : "";
      lines.push(`  📌 ${item.id}  ${item.tool_name.padEnd(LIST_TOOL_COL_WIDTH)}  ${formatDate(item.created_at)}`);
      lines.push(`    ${excerpt}${ellipsis}`);
    }
    if (data.pinned.overflow.length > 0) lines.push(formatSampleOverflow(data.pinned.overflow));
  }

  if (data.notes.length > 0) {
    lines.push("", `Notes (${data.notes.length}):`);
    for (const note of data.notes) {
      const excerpt = note.summary.slice(0, 100).replace(/\n/g, " ");
      const ellipsis = note.summary.length > 100 ? "…" : "";
      lines.push(`  ${note.id}  ${formatDate(note.created_at)}`);
      lines.push(`    ${excerpt}${ellipsis}`);
    }
  }

  if (data.recent.length > 0) {
    const days = args.days ?? 7;
    lines.push("", `Recently accessed (last ${days} day${days === 1 ? "" : "s"}, ${data.recent.length} item${data.recent.length === 1 ? "" : "s"}):`);
    for (const item of data.recent) {
      const excerpt = item.summary.slice(0, CONTEXT_EXCERPT_LEN).replace(/\n/g, " ");
      const ellipsis = item.summary.length > CONTEXT_EXCERPT_LEN ? "…" : "";
      lines.push(`  ${item.id}  ${item.tool_name.padEnd(LIST_TOOL_COL_WIDTH)}  ${formatDate(item.created_at)}  ×${item.access_count}`);
      lines.push(`    ${excerpt}${ellipsis}`);
    }
  }

  if (data.hot.length > 0) {
    const date = data.last_session?.date ?? "";
    lines.push("", `Hot from last session (${date}, ${data.hot.length} item${data.hot.length === 1 ? "" : "s"}):`);
    for (const item of data.hot) {
      const excerpt = item.summary.slice(0, CONTEXT_EXCERPT_LEN).replace(/\n/g, " ");
      const ellipsis = item.summary.length > CONTEXT_EXCERPT_LEN ? "…" : "";
      lines.push(`  ${item.id}  ${item.tool_name.padEnd(LIST_TOOL_COL_WIDTH)}  ${formatDate(item.created_at)}  ×${item.access_count}`);
      lines.push(`    ${excerpt}${ellipsis}`);
    }
  }

  if (data.last_session) {
    const s = data.last_session;
    const reductionStr = reductionPct(s.total_original_bytes, s.total_summary_bytes);
    lines.push("", `Last session (${s.date}):`);
    lines.push(`  ${s.stored_count} item${s.stored_count === 1 ? "" : "s"} stored · ${formatBytes(s.total_original_bytes)} → ${formatBytes(s.total_summary_bytes)} (${reductionStr} reduction)`);
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// recall__session_summary
// ---------------------------------------------------------------------------

export interface SessionSummaryArgs {
  session_id?: string;
  date?: string;
}

export function toolSessionSummary(
  db: Database,
  projectKey: string,
  args: SessionSummaryArgs
): string {
  const data = getSessionSummary(db, projectKey, args);

  if (data.stored_count === 0) {
    return `[recall: no items stored for ${data.label}]`;
  }

  const reductionStr = reductionPct(data.total_original_bytes, data.total_summary_bytes);

  const lines: string[] = [
    `Session Summary — ${data.label}`,
    "─".repeat(36),
    `Stored: ${data.stored_count} item${data.stored_count === 1 ? "" : "s"} · ${formatBytes(data.total_original_bytes)} → ${formatBytes(data.total_summary_bytes)} (${reductionStr} reduction)`,
    `Retrieved: ${data.accessed_count} item${data.accessed_count === 1 ? "" : "s"} · ${data.total_accesses} total access${data.total_accesses === 1 ? "" : "es"}`,
    "",
    "Tools stored:",
  ];

  const TOP_TOOLS = 5;
  for (const t of data.tool_counts.slice(0, TOP_TOOLS)) {
    lines.push(`  ${t.tool_name.padEnd(44)}×${t.count}`);
  }
  if (data.tool_counts.length > TOP_TOOLS) {
    lines.push(`  + ${data.tool_counts.length - TOP_TOOLS} more`);
  }

  if (data.top_accessed.length > 0) {
    lines.push("", "Most accessed:");
    for (const item of data.top_accessed) {
      const excerpt = item.summary.slice(0, CONTEXT_EXCERPT_LEN).replace(/\n/g, " ");
      const ellipsis = item.summary.length > CONTEXT_EXCERPT_LEN ? "…" : "";
      lines.push(`  ${item.id} (×${item.access_count}) ${item.tool_name}`);
      lines.push(`    ${excerpt}${ellipsis}`);
    }
  }

  if (data.pinned.items.length > 0) {
    lines.push("", `Pinned: ${formatSampleCount(data.pinned)}`);
    for (const item of data.pinned.items) {
      const excerpt = item.summary.slice(0, CONTEXT_EXCERPT_LEN).replace(/\n/g, " ");
      const ellipsis = item.summary.length > CONTEXT_EXCERPT_LEN ? "…" : "";
      lines.push(`  📌 ${item.id}  ${item.tool_name}`);
      lines.push(`    ${excerpt}${ellipsis}`);
    }
    if (data.pinned.overflow.length > 0) lines.push(formatSampleOverflow(data.pinned.overflow));
  }

  if (data.notes.items.length > 0) {
    lines.push("", `Notes: ${formatSampleCount(data.notes)}`);
    for (const note of data.notes.items) {
      const excerpt = note.summary.slice(0, 100).replace(/\n/g, " ");
      const ellipsis = note.summary.length > 100 ? "…" : "";
      lines.push(`  ${note.id} — ${excerpt}${ellipsis}`);
    }
    if (data.notes.overflow.length > 0) lines.push(formatSampleOverflow(data.notes.overflow));
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// recall__stats
// ---------------------------------------------------------------------------

export interface StatsArgs {
  /** Access-count threshold for pin candidates (default: config or 5). */
  pin_threshold?: number;
  /** Days without any access before an item is flagged as stale (default: config or 3). */
  stale_days?: number;
}

/**
 * One line on every intercepted call since counting began, passed through or
 * not (#495), or null when none is counted.
 */
function callsSeenLine(db: Database, projectKey: string): string | null {
  if (!hasCallCounts(db)) return null;
  const { rows, since } = getCallBreakdown(db, projectKey);
  if (since === null) return null;
  const n = (o: CallOutcome) => rows.reduce((sum, r) => sum + r.calls[o], 0);
  const seen = CALL_OUTCOMES.reduce((sum, o) => sum + n(o), 0);
  return (
    `  Calls seen:        ${seen} since ${since} (${n("summarized")} summarized, ${n("cached")} reused, ` +
    `${n("too_small")} passed through as too small to summarize, ${n("content_read")} short file reads passed through)`
  );
}

export function toolStats(
  db: Database,
  projectKey: string,
  args: StatsArgs = {}
): string {
  const stats = getStats(db, projectKey);
  const sessionDays = getSessionDays(db);
  const callsSeen = callsSeenLine(db, projectKey);

  // A project whose every call passed through has counted calls and no rows (#495).
  if (stats.total_items === 0 && stats.note_items === 0 && callsSeen === null) {
    return `[recall: no data stored for this project yet]`;
  }

  // Savings figures cover intercepted tool output only; recall__note memory is
  // reported on its own line so a bulk note backend can't inflate/dilute them.
  const lines = [`Session stats for current project:`];
  if (stats.total_items > 0) {
    const saved = stats.total_original_bytes - stats.total_summary_bytes;
    const reductionPctVal = ((1 - stats.compression_ratio) * 100).toFixed(1);
    const tokensSaved = Math.floor(saved / 4); // rough: ~4 bytes per token
    lines.push(
      `  Intercepted items: ${stats.total_items}`,
      `  Original size:     ${formatBytes(stats.total_original_bytes)}`,
      `  Delivered size:    ${formatBytes(stats.total_summary_bytes)}`,
      `  Saved:             ${formatBytes(saved)} (${reductionPctVal}% reduction)`,
      `  ~Tokens saved:     ~${tokensSaved.toLocaleString()}`,
    );
  } else {
    lines.push(`  Intercepted items: 0 (no tool output compressed yet)`);
  }
  lines.push(`  Session days:      ${sessionDays.length}`);
  if (stats.note_items > 0) {
    lines.push(
      `  Notes/memory:      ${stats.note_items} item${stats.note_items === 1 ? "" : "s"}` +
        ` (${formatBytes(stats.note_bytes)}) — stored memory, not interception`
    );
  }

  // Pin-budget awareness: pinned items are exempt from eviction and bounded
  // separately by store.max_pinned_mb, which recall__pin enforces at pin time.
  // Report usage against that cap (an existing store may already be over it).
  if (stats.pinned_items > 0) {
    const maxPinnedMb = loadConfig().store.max_pinned_mb;
    const maxBytes = maxPinnedMb * 1024 * 1024;
    const capPct = maxBytes > 0 ? (stats.pinned_bytes / maxBytes) * 100 : 0;
    lines.push(
      `  Pinned:            ${stats.pinned_items} item${stats.pinned_items === 1 ? "" : "s"}` +
        ` (${formatBytes(stats.pinned_bytes)}, ${capPct.toFixed(0)}% of max_pinned_mb)`
    );
    if (capPct >= PIN_BUDGET_WARN_PCT) {
      lines.push(
        `  ⚠ Pinned data is ${capPct.toFixed(0)}% of the ${maxPinnedMb} MB store.max_pinned_mb cap.` +
          ` New pins are refused once it is full — unpin or raise the cap to make room.`
      );
    }
  }

  if (callsSeen !== null) lines.push(callsSeen);

  // Per-tool breakdown. recall__note rows are memory, not compressed output: a
  // note's "reduction" would be meaningless here.
  const breakdown = getToolBreakdown(db, projectKey).filter((r) => r.tool_name !== "recall__note");
  if (breakdown.length > 0) {
    lines.push("", "By tool (sorted by original size):");
    const colW = Math.min(40, Math.max(...breakdown.map((r) => r.tool_name.length)));
    for (const row of breakdown) {
      const reduction =
        row.original_bytes > 0
          ? `${((1 - row.summary_bytes / row.original_bytes) * 100).toFixed(0)}%`
          : " —";
      lines.push(
        `  ${row.tool_name.padEnd(colW)}  ${String(row.items).padStart(4)} item${row.items === 1 ? " " : "s"}` +
          `  ${formatBytes(row.original_bytes).padStart(8)} → ${formatBytes(row.summary_bytes).padEnd(8)}  ${reduction.padStart(4)}`
      );
    }
  }

  // Per-command breakdown for Bash — attributes the aggregate Bash figure to
  // command families so low-reduction rows (the compression leaks) are visible (#251).
  const cmdBreakdown = getBashCommandBreakdown(db, projectKey);
  if (cmdBreakdown.length > 0) {
    lines.push("", "By Bash command (sorted by original size):");
    const colW = Math.min(40, Math.max(...cmdBreakdown.map((r) => r.command_fp.length)));
    for (const row of cmdBreakdown) {
      const reduction =
        row.original_bytes > 0
          ? `${((1 - row.summary_bytes / row.original_bytes) * 100).toFixed(0)}%`
          : " —";
      lines.push(
        `  ${row.command_fp.padEnd(colW)}  ${String(row.items).padStart(4)} item${row.items === 1 ? " " : "s"}` +
          `  ${formatBytes(row.original_bytes).padStart(8)} → ${formatBytes(row.summary_bytes).padEnd(8)}  ${reduction.padStart(4)}`
      );
    }
  }

  // Per-handler retrieval rate (#341): a handler whose summaries are often
  // retrieved is dropping something Claude needed. Rows stored before handlers
  // were recorded are counted, never attributed.
  const handlerBreakdown = getHandlerBreakdown(db, projectKey);
  if (handlerBreakdown.length > 0) {
    lines.push("", "By handler (sorted by original size):");
    const colW = Math.min(40, Math.max(...handlerBreakdown.map((r) => r.handler.length)));
    for (const row of handlerBreakdown) {
      const reduction =
        row.original_bytes > 0
          ? `${((1 - row.summary_bytes / row.original_bytes) * 100).toFixed(0)}%`
          : " —";
      const retrieved = `${((row.retrieved / row.items) * 100).toFixed(0)}% retrieved`;
      lines.push(
        `  ${row.handler.padEnd(colW)}  ${String(row.items).padStart(4)} item${row.items === 1 ? " " : "s"}` +
          `  ${formatBytes(row.original_bytes).padStart(8)} → ${formatBytes(row.summary_bytes).padEnd(8)}  ${reduction.padStart(4)}` +
          `  ${retrieved}`
      );
    }
    const unrecorded = countUnrecordedHandler(db, projectKey);
    if (unrecorded > 0) {
      lines.push(`  (${unrecorded} older item${unrecorded === 1 ? "" : "s"} stored before handlers were recorded are not included)`);
    }
  }

  const suggestions = getSuggestions(db, projectKey, {
    pin_threshold: args.pin_threshold,
    stale_days: args.stale_days,
  });

  const hasSuggestions =
    suggestions.pin_candidates.length > 0 || suggestions.stale_candidates.length > 0;

  if (hasSuggestions) {
    lines.push("", "Suggestions:");

    if (suggestions.pin_candidates.length > 0) {
      lines.push("  📌 Consider pinning:");
      for (const item of suggestions.pin_candidates) {
        lines.push(`     ${item.id}  ${item.tool_name.padEnd(LIST_TOOL_COL_WIDTH)}  accessed ${item.access_count}×`);
      }
    }

    if (suggestions.stale_candidates.length > 0) {
      if (suggestions.pin_candidates.length > 0) lines.push("");
      lines.push("  🗑  Never accessed (consider forgetting):");
      const now = Math.floor(Date.now() / 1000);
      for (const item of suggestions.stale_candidates) {
        const ageDays = Math.floor((now - item.created_at) / 86400);
        lines.push(`     ${item.id}  ${item.tool_name.padEnd(LIST_TOOL_COL_WIDTH)}  created ${ageDays} day${ageDays === 1 ? "" : "s"} ago`);
      }
    }
  }

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// recall__suggest
// ---------------------------------------------------------------------------

export interface SuggestArgs {
  pin_threshold?: number;
  stale_days?: number;
  limit?: number;
}

export function toolSuggest(
  db: Database,
  projectKey: string,
  args: SuggestArgs = {}
): string {
  const config = loadConfig();
  const suggestions = getSuggestions(db, projectKey, {
    pin_threshold: args.pin_threshold ?? config.store.pin_recommendation_threshold,
    stale_days: args.stale_days ?? config.store.stale_item_days,
    limit: args.limit,
  });

  const hasPin = suggestions.pin_candidates.length > 0;
  const hasStale = suggestions.stale_candidates.length > 0;

  if (!hasPin && !hasStale) {
    return "[recall: no suggestions — no frequently accessed unpinned items and no stale items]";
  }

  const lines: string[] = ["Recall suggestions:"];

  if (hasPin) {
    lines.push("", "Pin candidates (frequently accessed, not yet pinned):");
    for (const item of suggestions.pin_candidates) {
      const excerpt = item.summary.slice(0, 80).replace(/\n/g, " ");
      const ellipsis = item.summary.length > 80 ? "…" : "";
      lines.push(`  ${item.id}  (accessed ${item.access_count}×)  ${item.tool_name}`);
      lines.push(`    ${excerpt}${ellipsis}`);
      lines.push(`    → recall__pin id="${item.id}"`);
    }
  }

  if (hasStale) {
    lines.push("", "Stale items (never accessed, consider forgetting):");
    const now = Math.floor(Date.now() / 1000);
    for (const item of suggestions.stale_candidates) {
      const ageDays = Math.floor((now - item.created_at) / 86400);
      const excerpt = item.summary.slice(0, 80).replace(/\n/g, " ");
      const ellipsis = item.summary.length > 80 ? "…" : "";
      lines.push(`  ${item.id}  (${ageDays} day${ageDays === 1 ? "" : "s"} old)  ${item.tool_name}`);
      lines.push(`    ${excerpt}${ellipsis}`);
      lines.push(`    → recall__forget id="${item.id}"`);
    }
  }

  return lines.join("\n");
}
