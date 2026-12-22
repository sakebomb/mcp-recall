/**
 * CSV handler — emits a header row, the first 5 data rows as `key=value` pairs,
 * and a row/column count summary. Also exports `looksLikeCsv` for content-based
 * dispatch in the handler index.
 */
import type { CompressionResult, Handler } from "./types";
import { extractText } from "./types";

const MAX_PREVIEW_ROWS = 5;
/** Rows `looksLikeCsv` checks, so detection stays cheap on a large output. */
const DETECT_SAMPLE_ROWS = 50;
/** Share of those rows that must have the header's column count; the rest may be notes. */
const DETECT_MIN_MATCH = 0.8;

/**
 * Splits a single CSV row, handling double-quoted fields with embedded commas.
 */
function splitCsvRow(row: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (const char of row) {
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === "," && !inQuotes) {
      fields.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  fields.push(current.trim());
  return fields;
}

export const csvHandler: Handler = (
  _toolName: string,
  output: unknown
): CompressionResult => {
  const raw = extractText(output);
  const originalSize = Buffer.byteLength(raw, "utf8");

  const lines = raw.split("\n").filter((l) => l.trim().length > 0);

  if (lines.length === 0) {
    return { summary: "(empty CSV)", originalSize };
  }

  const headerCols = splitCsvRow(lines[0]!);
  const dataRows = lines.slice(1);
  const totalRows = dataRows.length;

  const previewLines = dataRows.slice(0, MAX_PREVIEW_ROWS).map((line, i) => {
    const vals = splitCsvRow(line);
    // Show as key: value pairs for readability (up to 5 cols)
    const pairs = headerCols
      .slice(0, 5)
      .map((col, ci) => `${col}=${vals[ci] ?? ""}`)
      .join(", ");
    const overflow = headerCols.length > 5 ? ` [+${headerCols.length - 5} cols]` : "";
    return `  row ${i + 1}: ${pairs}${overflow}`;
  });

  const more =
    totalRows > MAX_PREVIEW_ROWS
      ? `\n[…${totalRows - MAX_PREVIEW_ROWS} more rows]`
      : "";

  const summary = [
    `[${totalRows} rows × ${headerCols.length} cols]`,
    `headers: ${headerCols.slice(0, 10).join(", ")}${headerCols.length > 10 ? ` [+${headerCols.length - 10} more]` : ""}`,
    ...previewLines,
  ].join("\n") + more;

  return { summary, originalSize };
};

/**
 * Returns true if the text looks like a CSV file: at least 3 non-empty lines,
 * 3+ columns in the first, and the same column count in most of the rows after
 * it. Commas in the first line alone also describe prose, which this handler
 * would cut to its first few lines (#532).
 */
export function looksLikeCsv(text: string): boolean {
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length < 3) return false;
  const columns = splitCsvRow(lines[0]!).length;
  if (columns < 3) return false;
  const sample = lines.slice(1, 1 + DETECT_SAMPLE_ROWS);
  const matching = sample.filter((l) => splitCsvRow(l).length === columns).length;
  return matching / sample.length >= DETECT_MIN_MATCH;
}
