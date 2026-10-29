import { addDays, type DateRange, type IsoDate } from "../admob/dates.js";
import type { DimensionValue, ReportRow } from "../admob/reports.js";
import { type Kpis, kpisFrom, median, pctChange } from "./summary.js";

export const ANOMALY_METRICS = [
  "earnings",
  "impressions",
  "requests",
  "clicks",
  "ecpm",
  "match_rate",
] as const;
export type AnomalyMetric = (typeof ANOMALY_METRICS)[number];

export interface AnomalyOptions {
  metric: AnomalyMetric;
  /** Dimension to split by, or undefined for the account total only. */
  dimension?: string;
  baseline: DateRange;
  recent: DateRange;
  /** Minimum |relative change| to flag, e.g. 0.3 for 30%. */
  threshold: number;
  direction: "drops" | "spikes" | "both";
  /**
   * Minimum baseline median for the metric itself (additive metrics), or of the
   * denominator (impressions for eCPM, requests for match rate).
   */
  minBaseline: number;
}

export interface Anomaly {
  key: string;
  value: DimensionValue;
  baselineMedian: number;
  recentMean: number;
  pct: number;
  /** Additive metrics: total shortfall/excess over the recent window vs the baseline median. */
  impact: number | null;
}

export interface AnomalyResult {
  evaluated: number;
  skippedLowVolume: number;
  anomalies: Anomaly[];
  /** The same check for the whole account (always computed). */
  total: Omit<Anomaly, "key" | "value"> | null;
}

/** Default volume floors per metric; see AnomalyOptions.minBaseline. */
export const DEFAULT_MIN_BASELINE: Record<AnomalyMetric, number> = {
  earnings: 1,
  impressions: 100,
  requests: 100,
  clicks: 5,
  ecpm: 1000,
  match_rate: 1000,
};

function metricOf(k: Kpis, metric: AnomalyMetric): number | null {
  switch (metric) {
    case "earnings":
      return k.earnings;
    case "impressions":
      return k.impressions;
    case "requests":
      return k.requests;
    case "clicks":
      return k.clicks;
    case "ecpm":
      return k.ecpm;
    case "match_rate":
      return k.matchRate;
  }
}

function volumeOf(k: Kpis, metric: AnomalyMetric): number {
  if (metric === "ecpm") return k.impressions;
  if (metric === "match_rate") return k.requests;
  return metricOf(k, metric) ?? 0;
}

function dates(range: DateRange): IsoDate[] {
  const out: IsoDate[] = [];
  for (let d = range.start; d <= range.end; d = addDays(d, 1)) out.push(d);
  return out;
}

const isAdditive = (metric: AnomalyMetric) => metric !== "ecpm" && metric !== "match_rate";

function evaluate(
  daily: Map<IsoDate, Record<string, number>>,
  opts: AnomalyOptions,
): { result: Omit<Anomaly, "key" | "value"> | null; lowVolume: boolean } {
  const kpisFor = (d: IsoDate) => kpisFrom(daily.get(d) ?? {});
  const baseDays = dates(opts.baseline).map(kpisFor);
  const recentDays = dates(opts.recent).map(kpisFor);

  // Missing days count as zero for additive metrics; ratios skip days without volume.
  const values = (days: Kpis[]) =>
    days.map((k) => metricOf(k, opts.metric)).filter((v): v is number => v !== null);
  const baseValues = values(baseDays);
  const recentValues = values(recentDays);

  const volume = median(baseDays.map((k) => volumeOf(k, opts.metric))) ?? 0;
  if (volume < opts.minBaseline) return { result: null, lowVolume: true };

  const baselineMedian = median(baseValues);
  if (baselineMedian === null || recentValues.length === 0)
    return { result: null, lowVolume: false };
  const recentMean = recentValues.reduce((a, b) => a + b, 0) / recentValues.length;
  const pct = pctChange(recentMean, baselineMedian);
  if (pct === null) return { result: null, lowVolume: false };

  return {
    lowVolume: false,
    result: {
      baselineMedian,
      recentMean,
      pct,
      impact: isAdditive(opts.metric) ? (recentMean - baselineMedian) * recentValues.length : null,
    },
  };
}

function flagged(pct: number, opts: AnomalyOptions): boolean {
  if (opts.direction === "drops") return pct <= -opts.threshold;
  if (opts.direction === "spikes") return pct >= opts.threshold;
  return Math.abs(pct) >= opts.threshold;
}

/**
 * Flags groups whose recent-window daily mean deviates from the median daily
 * value of the baseline window by at least `threshold`.
 * Rows must include the DATE dimension (and `dimension`, if set).
 */
export function detectAnomalies(rows: ReportRow[], opts: AnomalyOptions): AnomalyResult {
  const totals = new Map<IsoDate, Record<string, number>>();
  const perGroup = new Map<
    string,
    { value: DimensionValue; daily: Map<IsoDate, Record<string, number>> }
  >();

  const add = (
    target: Map<IsoDate, Record<string, number>>,
    date: IsoDate,
    metrics: Record<string, number>,
  ) => {
    const day = target.get(date) ?? {};
    for (const [name, v] of Object.entries(metrics)) day[name] = (day[name] ?? 0) + v;
    target.set(date, day);
  };

  for (const row of rows) {
    const date = row.dimensions.DATE?.value;
    if (!date) continue;
    add(totals, date, row.metrics);
    if (opts.dimension) {
      const value = row.dimensions[opts.dimension] ?? { value: "(not set)" };
      let group = perGroup.get(value.value);
      if (!group) {
        group = { value, daily: new Map() };
        perGroup.set(value.value, group);
      }
      add(group.daily, date, row.metrics);
    }
  }

  const anomalies: Anomaly[] = [];
  let skippedLowVolume = 0;
  for (const [key, group] of perGroup) {
    const { result, lowVolume } = evaluate(group.daily, opts);
    if (lowVolume) skippedLowVolume++;
    if (result && flagged(result.pct, opts)) anomalies.push({ key, value: group.value, ...result });
  }
  anomalies.sort((a, b) =>
    a.impact !== null && b.impact !== null
      ? Math.abs(b.impact) - Math.abs(a.impact)
      : Math.abs(b.pct) - Math.abs(a.pct),
  );

  return {
    evaluated: perGroup.size,
    skippedLowVolume,
    anomalies,
    total: evaluate(totals, { ...opts, minBaseline: 0 }).result,
  };
}
