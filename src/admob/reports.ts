import { METRIC_INFO, type ReportRequestShape, TIME_DIMENSIONS } from "./catalog.js";
import type { ReportKind } from "./client.js";
import { toApiDate } from "./dates.js";
import type { RawReportResponse, RawReportRow, ReportSpec } from "./types.js";

export interface DimensionValue {
  value: string;
  label?: string;
}

export interface ReportRow {
  dimensions: Record<string, DimensionValue>;
  /** Money in currency units (micros already divided), ratios as 0..1 fractions. */
  metrics: Record<string, number>;
}

export interface ParsedReport {
  rows: ReportRow[];
  currency?: string;
  timeZone?: string;
  matchingRowCount?: number;
  warnings: string[];
}

export interface ReportRequest extends ReportRequestShape {
  currency?: string;
  maxRows?: number;
}

export function buildReportSpec(kind: ReportKind, req: ReportRequest): ReportSpec {
  const dateRange = { startDate: toApiDate(req.range.start), endDate: toApiDate(req.range.end) };

  // The campaign report spec only supports dates, dimensions, metrics and language;
  // filtering, sorting and row limits are applied client-side for it.
  if (kind === "campaign") {
    return { dateRange, dimensions: req.dimensions, metrics: req.metrics, languageCode: "en-US" };
  }

  const spec: ReportSpec = { dateRange, dimensions: req.dimensions, metrics: req.metrics };
  const filters = Object.entries(req.filters ?? {});
  if (filters.length > 0) {
    spec.dimensionFilters = filters.map(([dimension, values]) => ({
      dimension,
      matchesAny: { values },
    }));
  }
  if (req.sort?.length) {
    spec.sortConditions = req.sort.map((s) =>
      req.metrics.includes(s.field)
        ? { metric: s.field, order: s.order }
        : { dimension: s.field, order: s.order },
    );
  }
  if (req.currency) spec.localizationSettings = { currencyCode: req.currency };
  if (req.maxRows) spec.maxReportRows = req.maxRows;
  return spec;
}

function normalizeDimensionValue(dimension: string, value: string): string {
  if ((dimension === "DATE" || dimension === "WEEK") && /^\d{8}$/.test(value)) {
    return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  }
  if (dimension === "MONTH" && /^\d{6}$/.test(value))
    return `${value.slice(0, 4)}-${value.slice(4, 6)}`;
  return value;
}

function parseRow(raw: RawReportRow): ReportRow {
  const dimensions: Record<string, DimensionValue> = {};
  for (const [name, v] of Object.entries(raw.dimensionValues ?? {})) {
    const value = normalizeDimensionValue(name, v.value ?? "");
    dimensions[name] =
      v.displayLabel && v.displayLabel !== value ? { value, label: v.displayLabel } : { value };
  }
  const metrics: Record<string, number> = {};
  for (const [name, v] of Object.entries(raw.metricValues ?? {})) {
    if (v.microsValue !== undefined) metrics[name] = Number(v.microsValue) / 1_000_000;
    else if (v.integerValue !== undefined) metrics[name] = Number(v.integerValue);
    else if (v.doubleValue !== undefined) metrics[name] = v.doubleValue;
  }
  return { dimensions, metrics };
}

/** Parses both the streamed array (network/mediation) and the `{ rows }` (campaign) shapes. */
export function parseReport(raw: RawReportResponse): ParsedReport {
  const report: ParsedReport = { rows: [], warnings: [] };
  if (!Array.isArray(raw)) {
    report.rows = (raw.rows ?? []).map(parseRow);
    return report;
  }
  for (const chunk of raw) {
    if (chunk.header) {
      report.currency = chunk.header.localizationSettings?.currencyCode;
      report.timeZone = chunk.header.reportingTimeZone;
    }
    if (chunk.row) report.rows.push(parseRow(chunk.row));
    if (chunk.footer) {
      if (chunk.footer.matchingRowCount !== undefined) {
        report.matchingRowCount = Number(chunk.footer.matchingRowCount);
      }
      for (const w of chunk.footer.warnings ?? []) {
        report.warnings.push(w.description ?? w.type ?? "Unknown warning");
      }
    }
  }
  return report;
}

/** Ratio metrics recomputed from their additive components when totalling rows. */
const DERIVED: Record<string, { num: string; den: string; scale: number }> = {
  IMPRESSION_CTR: { num: "CLICKS", den: "IMPRESSIONS", scale: 1 },
  CLICK_THROUGH_RATE: { num: "CLICKS", den: "IMPRESSIONS", scale: 1 },
  IMPRESSION_RPM: { num: "ESTIMATED_EARNINGS", den: "IMPRESSIONS", scale: 1000 },
  OBSERVED_ECPM: { num: "ESTIMATED_EARNINGS", den: "IMPRESSIONS", scale: 1000 },
  MATCH_RATE: { num: "MATCHED_REQUESTS", den: "AD_REQUESTS", scale: 1 },
  SHOW_RATE: { num: "IMPRESSIONS", den: "MATCHED_REQUESTS", scale: 1 },
  AVERAGE_CPI: { num: "ESTIMATED_COST", den: "INSTALLS", scale: 1 },
};

/**
 * Appends the components of any requested ratio metric (e.g. MATCHED_REQUESTS
 * and AD_REQUESTS for MATCH_RATE) so totals can always be recomputed.
 */
export function withComponentMetrics(metrics: string[], available: readonly string[]): string[] {
  const out = [...metrics];
  for (const m of metrics) {
    const d = DERIVED[m];
    if (!d) continue;
    for (const c of [d.num, d.den]) if (available.includes(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

export function isAdditive(metric: string): boolean {
  const kind = METRIC_INFO[metric]?.kind;
  return (kind === "count" || kind === "money") && !(metric in DERIVED);
}

export function ratio(num: number | undefined, den: number | undefined, scale = 1): number | null {
  if (num === undefined || den === undefined || den === 0) return null;
  return (num / den) * scale;
}

/**
 * Totals across rows. Additive metrics are summed; ratios are recomputed from
 * their components if those were requested, otherwise reported as null.
 */
export function totalsFor(rows: ReportRow[], metrics: string[]): Record<string, number | null> {
  const sums: Record<string, number> = {};
  for (const row of rows) {
    for (const [name, value] of Object.entries(row.metrics)) {
      if (isAdditive(name)) sums[name] = (sums[name] ?? 0) + value;
    }
  }
  const totals: Record<string, number | null> = {};
  for (const m of metrics) {
    if (isAdditive(m)) totals[m] = sums[m] ?? 0;
    else {
      const d = DERIVED[m];
      totals[m] = d ? ratio(sums[d.num], sums[d.den], d.scale) : null;
    }
  }
  return totals;
}

/**
 * Sorts rows client-side. Without explicit sort: time dimension ascending if
 * present, otherwise the first metric descending.
 */
export function sortRows(
  rows: ReportRow[],
  req: Pick<ReportRequestShape, "dimensions" | "metrics" | "sort">,
): ReportRow[] {
  let sort = req.sort;
  if (!sort?.length) {
    const time = req.dimensions.find((d) => TIME_DIMENSIONS.has(d));
    sort = time
      ? [{ field: time, order: "ASCENDING" as const }]
      : req.metrics[0]
        ? [{ field: req.metrics[0], order: "DESCENDING" as const }]
        : [];
  }
  const conditions = sort;
  return [...rows].sort((a, b) => {
    for (const { field, order } of conditions) {
      const dir = order === "ASCENDING" ? 1 : -1;
      const av = field in a.metrics ? a.metrics[field] : a.dimensions[field]?.value;
      const bv = field in b.metrics ? b.metrics[field] : b.dimensions[field]?.value;
      if (av === bv) continue;
      if (av === undefined) return 1;
      if (bv === undefined) return -1;
      return (av < bv ? -1 : 1) * dir;
    }
    return 0;
  });
}

/** Client-side equivalent of dimensionFilters (used for campaign reports). */
export function filterRows(
  rows: ReportRow[],
  filters: Record<string, string[]> | undefined,
): ReportRow[] {
  const entries = Object.entries(filters ?? {});
  if (entries.length === 0) return rows;
  return rows.filter((row) =>
    entries.every(([dim, values]) => {
      const v = row.dimensions[dim];
      return (
        v !== undefined &&
        (values.includes(v.value) || (v.label !== undefined && values.includes(v.label)))
      );
    }),
  );
}
