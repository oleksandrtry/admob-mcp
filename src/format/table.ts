import { DIMENSION_LABELS, METRIC_INFO } from "../admob/catalog.js";
import type { DimensionValue } from "../admob/reports.js";

const INT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const MONEY = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const DEC = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function formatMetric(value: number | null | undefined, metric: string): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  switch (METRIC_INFO[metric]?.kind) {
    case "money":
      return MONEY.format(value);
    case "ratio":
      return `${DEC.format(value * 100)}%`;
    case "seconds":
      return DEC.format(value);
    default:
      return INT.format(value);
  }
}

/** "+12.3%" / "-4.0%" / "new" / "—" */
export function formatChange(pct: number | null | undefined): string {
  if (pct === null || pct === undefined) return "—";
  if (!Number.isFinite(pct)) return "new";
  const rounded = (pct * 100).toFixed(1);
  if (Number(rounded) === 0) return "0.0%";
  return `${pct > 0 ? "+" : ""}${rounded}%`;
}

export function metricHeader(metric: string, currency?: string): string {
  const info = METRIC_INFO[metric];
  const label = info?.label ?? metric;
  return info?.kind === "money" && currency ? `${label} (${currency})` : label;
}

export function dimensionHeader(dimension: string): string {
  return DIMENSION_LABELS[dimension] ?? dimension;
}

export function dimensionCell(value: DimensionValue | undefined, includeIds: boolean): string {
  if (!value) return "—";
  if (!value.label) return value.value || "(not set)";
  return includeIds ? `${value.label} (${value.value})` : value.label;
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

/** GitHub-flavoured markdown table; columns listed in `numeric` are right-aligned. */
export function markdownTable(
  headers: string[],
  rows: string[][],
  numeric: Set<number> = new Set(),
): string {
  const head = `| ${headers.map(escapeCell).join(" | ")} |`;
  const sep = `| ${headers.map((_, i) => (numeric.has(i) ? "---:" : "---")).join(" | ")} |`;
  const body = rows.map((r) => `| ${r.map(escapeCell).join(" | ")} |`);
  return [head, sep, ...body].join("\n");
}

function csvCell(text: string): string {
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers: string[], rows: Array<Array<string | number | null>>): string {
  const lines = [headers, ...rows].map((r) =>
    r.map((c) => csvCell(c === null ? "" : String(c))).join(","),
  );
  return `${lines.join("\n")}\n`;
}
