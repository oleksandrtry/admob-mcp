import { describe, expect, it } from "vitest";
import { addDays } from "../src/admob/dates.js";
import { detectAnomalies } from "../src/analytics/anomalies.js";
import { comparePeriods } from "../src/analytics/compare.js";
import { kpisFrom, median, pctChange } from "../src/analytics/summary.js";
import { row } from "./helpers.js";

describe("summary helpers", () => {
  it("derives KPIs from additive metrics", () => {
    const k = kpisFrom({
      ESTIMATED_EARNINGS: 20,
      IMPRESSIONS: 10_000,
      AD_REQUESTS: 20_000,
      MATCHED_REQUESTS: 15_000,
      CLICKS: 100,
    });
    expect(k.ecpm).toBeCloseTo(2);
    expect(k.matchRate).toBeCloseTo(0.75);
    expect(k.showRate).toBeCloseTo(10_000 / 15_000);
    expect(k.ctr).toBeCloseTo(0.01);
    expect(kpisFrom({}).ecpm).toBeNull();
  });

  it("median and pctChange", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(pctChange(150, 100)).toBeCloseTo(0.5);
    expect(pctChange(5, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(pctChange(0, 0)).toBeNull();
  });
});

describe("comparePeriods", () => {
  const current = [
    row({ APP: ["a", "Alpha"] }, { ESTIMATED_EARNINGS: 50, IMPRESSIONS: 10_000 }),
    row({ APP: ["b", "Beta"] }, { ESTIMATED_EARNINGS: 45, IMPRESSIONS: 9_000 }),
    row({ APP: ["c", "Gamma"] }, { ESTIMATED_EARNINGS: 5, IMPRESSIONS: 1_000 }),
  ];
  const baseline = [
    row({ APP: ["a", "Alpha (old name)"] }, { ESTIMATED_EARNINGS: 100, IMPRESSIONS: 10_000 }),
    row({ APP: ["b", "Beta"] }, { ESTIMATED_EARNINGS: 40, IMPRESSIONS: 8_000 }),
  ];
  const cmp = comparePeriods(current, baseline, "APP");

  it("computes totals", () => {
    expect(cmp.current.earnings).toBe(100);
    expect(cmp.baseline.earnings).toBe(140);
  });

  it("ranks groups by absolute contribution to the change", () => {
    expect(cmp.groups.map((g) => g.key)).toEqual(["a", "b", "c"]);
    const alpha = cmp.groups[0];
    expect(alpha?.delta).toBe(-50);
    expect(alpha?.pct).toBeCloseTo(-0.5);
    expect(alpha?.shareOfChange).toBeCloseTo(50 / 40);
    expect(alpha?.value.label).toBe("Alpha");
  });

  it("marks new groups", () => {
    const gamma = cmp.groups.find((g) => g.key === "c");
    expect(gamma?.pct).toBe(Number.POSITIVE_INFINITY);
    expect(gamma?.baseline.earnings).toBe(0);
  });
});

describe("detectAnomalies", () => {
  const baseline = { start: "2026-10-01", end: "2026-10-28" };
  const recent = { start: "2026-10-29", end: "2026-10-31" };

  function series(app: string, daily: (date: string, i: number) => number, impressions = 10_000) {
    const rows = [];
    for (let i = 0, d = baseline.start; d <= recent.end; i++, d = addDays(d, 1)) {
      rows.push(
        row(
          { DATE: d, APP: [app, app.toUpperCase()] },
          { ESTIMATED_EARNINGS: daily(d, i), IMPRESSIONS: impressions },
        ),
      );
    }
    return rows;
  }

  const rows = [
    ...series("steady", () => 10),
    ...series("crash", (d) => (d >= recent.start ? 4 : 10)),
    ...series("spike", (d) => (d >= recent.start ? 20 : 10)),
    ...series("tiny", (d) => (d >= recent.start ? 0.01 : 0.5)),
  ];

  const base = {
    metric: "earnings" as const,
    dimension: "APP",
    baseline,
    recent,
    threshold: 0.3,
    minBaseline: 1,
  };

  it("flags drops and spikes ranked by impact, skipping low volume", () => {
    const result = detectAnomalies(rows, { ...base, direction: "both" });
    expect(result.anomalies.map((a) => a.key)).toEqual(["spike", "crash"]);
    const crash = result.anomalies.find((a) => a.key === "crash");
    expect(crash?.baselineMedian).toBe(10);
    expect(crash?.recentMean).toBe(4);
    expect(crash?.pct).toBeCloseTo(-0.6);
    expect(crash?.impact).toBeCloseTo(-18);
    expect(result.evaluated).toBe(4);
    expect(result.skippedLowVolume).toBe(1);
  });

  it("respects direction", () => {
    expect(
      detectAnomalies(rows, { ...base, direction: "drops" }).anomalies.map((a) => a.key),
    ).toEqual(["crash"]);
    expect(
      detectAnomalies(rows, { ...base, direction: "spikes" }).anomalies.map((a) => a.key),
    ).toEqual(["spike"]);
  });

  it("is robust to a single outlier day in the baseline (median)", () => {
    const outlier = series("outlier", (_, i) => (i === 3 ? 500 : 10));
    expect(detectAnomalies(outlier, { ...base, direction: "both" }).anomalies).toEqual([]);
  });

  it("treats missing days as zero for additive metrics", () => {
    const gone = series("gone", () => 10).filter(
      (r) => (r.dimensions.DATE?.value ?? "") < recent.start,
    );
    const result = detectAnomalies(gone, { ...base, direction: "drops" });
    expect(result.anomalies[0]?.recentMean).toBe(0);
    expect(result.anomalies[0]?.pct).toBe(-1);
  });

  it("computes ratio metrics with a volume floor on the denominator", () => {
    const result = detectAnomalies(
      series("ecpm", (d) => (d >= recent.start ? 5 : 10)),
      {
        ...base,
        metric: "ecpm",
        direction: "drops",
        minBaseline: 1000,
      },
    );
    expect(result.anomalies[0]?.baselineMedian).toBeCloseTo(1);
    expect(result.anomalies[0]?.recentMean).toBeCloseTo(0.5);
    expect(result.anomalies[0]?.impact).toBeNull();
  });

  it("reports the account total", () => {
    const result = detectAnomalies(rows, { ...base, direction: "both" });
    expect(result.total?.baselineMedian).toBeCloseTo(30.5);
  });
});
