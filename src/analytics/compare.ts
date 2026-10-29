import type { DimensionValue, ReportRow } from "../admob/reports.js";
import { groupBy, type Kpis, kpisFrom, pctChange, sumMetrics } from "./summary.js";

export interface ComparedGroup {
  key: string;
  value: DimensionValue;
  current: Kpis;
  baseline: Kpis;
  /** Absolute change of the ranking metric. */
  delta: number;
  pct: number | null;
  /** This group's share of the total change of the ranking metric (can exceed ±1). */
  shareOfChange: number | null;
}

export interface PeriodComparison {
  current: Kpis;
  baseline: Kpis;
  groups: ComparedGroup[];
}

export type RankMetric = "earnings" | "impressions" | "requests" | "clicks";

/**
 * Compares two periods overall and per value of `dimension`, ranking groups by
 * the absolute change of `rankBy` so the biggest contributors come first.
 */
export function comparePeriods(
  currentRows: ReportRow[],
  baselineRows: ReportRow[],
  dimension: string,
  rankBy: RankMetric = "earnings",
): PeriodComparison {
  const current = kpisFrom(sumMetrics(currentRows));
  const baseline = kpisFrom(sumMetrics(baselineRows));
  const totalDelta = current[rankBy] - baseline[rankBy];

  const cur = groupBy(currentRows, dimension);
  const base = groupBy(baselineRows, dimension);
  const keys = new Set([...cur.keys(), ...base.keys()]);

  const groups: ComparedGroup[] = [];
  for (const key of keys) {
    const c = cur.get(key);
    const b = base.get(key);
    const currentKpis = kpisFrom(c?.metrics ?? {});
    const baselineKpis = kpisFrom(b?.metrics ?? {});
    const delta = currentKpis[rankBy] - baselineKpis[rankBy];
    groups.push({
      key,
      // Prefer the newest label (apps can be renamed).
      value: c?.value ?? (b?.value as DimensionValue),
      current: currentKpis,
      baseline: baselineKpis,
      delta,
      pct: pctChange(currentKpis[rankBy], baselineKpis[rankBy]),
      shareOfChange: totalDelta === 0 ? null : delta / totalDelta,
    });
  }
  groups.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return { current, baseline, groups };
}
