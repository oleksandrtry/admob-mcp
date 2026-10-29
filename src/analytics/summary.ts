import { type DimensionValue, type ReportRow, ratio } from "../admob/reports.js";

/** Additive network-report metrics fetched by the analytics tools; ratios are derived from them. */
export const KPI_SOURCE_METRICS = [
  "ESTIMATED_EARNINGS",
  "IMPRESSIONS",
  "AD_REQUESTS",
  "MATCHED_REQUESTS",
  "CLICKS",
] as const;

export interface Kpis {
  earnings: number;
  impressions: number;
  requests: number;
  matchedRequests: number;
  clicks: number;
  /** Earnings per 1000 impressions. */
  ecpm: number | null;
  matchRate: number | null;
  showRate: number | null;
  ctr: number | null;
}

export function kpisFrom(metrics: Record<string, number>): Kpis {
  const earnings = metrics.ESTIMATED_EARNINGS ?? 0;
  const impressions = metrics.IMPRESSIONS ?? 0;
  const requests = metrics.AD_REQUESTS ?? 0;
  const matchedRequests = metrics.MATCHED_REQUESTS ?? 0;
  const clicks = metrics.CLICKS ?? 0;
  return {
    earnings,
    impressions,
    requests,
    matchedRequests,
    clicks,
    ecpm: ratio(earnings, impressions, 1000),
    matchRate: ratio(matchedRequests, requests),
    showRate: ratio(impressions, matchedRequests),
    ctr: ratio(clicks, impressions),
  };
}

export function sumMetrics(rows: ReportRow[]): Record<string, number> {
  const sums: Record<string, number> = {};
  for (const row of rows) {
    for (const [name, value] of Object.entries(row.metrics)) sums[name] = (sums[name] ?? 0) + value;
  }
  return sums;
}

export interface Group {
  key: string;
  value: DimensionValue;
  metrics: Record<string, number>;
}

/** Sums metrics per value of `dimension` (rows missing the dimension are grouped as "(not set)"). */
export function groupBy(rows: ReportRow[], dimension: string): Map<string, Group> {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const value = row.dimensions[dimension] ?? { value: "(not set)" };
    const key = value.value;
    let group = groups.get(key);
    if (!group) {
      group = { key, value, metrics: {} };
      groups.set(key, group);
    }
    for (const [name, v] of Object.entries(row.metrics))
      group.metrics[name] = (group.metrics[name] ?? 0) + v;
  }
  return groups;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/** Relative change; Infinity when growing from zero, null when both are zero/unknown. */
export function pctChange(current: number | null, baseline: number | null): number | null {
  if (current === null || baseline === null) return null;
  if (baseline === 0) return current === 0 ? null : Number.POSITIVE_INFINITY;
  return (current - baseline) / Math.abs(baseline);
}
