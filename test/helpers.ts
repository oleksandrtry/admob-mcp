import type { ReportRow } from "../src/admob/reports.js";

/** Builds a parsed report row: dims as "value" or ["value", "label"]. */
export function row(
  dims: Record<string, string | [string, string]>,
  metrics: Record<string, number>,
): ReportRow {
  const dimensions: ReportRow["dimensions"] = {};
  for (const [k, v] of Object.entries(dims)) {
    dimensions[k] = Array.isArray(v) ? { value: v[0], label: v[1] } : { value: v };
  }
  return { dimensions, metrics };
}
