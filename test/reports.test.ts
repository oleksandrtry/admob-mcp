import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NETWORK_METRICS } from "../src/admob/catalog.js";
import {
  buildReportSpec,
  filterRows,
  parseReport,
  sortRows,
  totalsFor,
  withComponentMetrics,
} from "../src/admob/reports.js";
import type { RawReportResponse } from "../src/admob/types.js";
import { row } from "./helpers.js";

const fixture = JSON.parse(
  readFileSync(new URL("./fixtures/network-report.json", import.meta.url), "utf8"),
) as RawReportResponse;

describe("parseReport", () => {
  const report = parseReport(fixture);

  it("reads header, rows and footer", () => {
    expect(report.currency).toBe("USD");
    expect(report.timeZone).toBe("America/Los_Angeles");
    expect(report.matchingRowCount).toBe(2);
    expect(report.warnings).toEqual(["Some data is delayed."]);
    expect(report.rows).toHaveLength(2);
  });

  it("converts micros, integers and doubles", () => {
    expect(report.rows[0]?.metrics).toEqual({
      ESTIMATED_EARNINGS: 12.345678,
      IMPRESSIONS: 4000,
      CLICKS: 40,
      IMPRESSION_CTR: 0.01,
      IMPRESSION_RPM: 3.086419,
    });
  });

  it("normalizes dates and keeps display labels", () => {
    expect(report.rows[0]?.dimensions).toEqual({
      DATE: { value: "2026-10-27" },
      APP: { value: "ca-app-pub-1~111", label: "Puzzle Quest" },
    });
  });

  it("handles MONTH values and the campaign { rows } shape", () => {
    const campaign = parseReport({
      rows: [
        {
          dimensionValues: { MONTH: { value: "202610" } },
          metricValues: { ESTIMATED_COST: { microsValue: "2500000" } },
        },
      ],
    });
    expect(campaign.rows[0]).toEqual({
      dimensions: { MONTH: { value: "2026-10" } },
      metrics: { ESTIMATED_COST: 2.5 },
    });
  });

  it("handles an empty report", () => {
    expect(parseReport([{ header: {} }, { footer: { matchingRowCount: "0" } }]).rows).toEqual([]);
  });
});

describe("totalsFor", () => {
  const report = parseReport(fixture);

  it("sums additive metrics and recomputes ratios from components", () => {
    const totals = totalsFor(report.rows, [
      "ESTIMATED_EARNINGS",
      "IMPRESSIONS",
      "IMPRESSION_CTR",
      "IMPRESSION_RPM",
    ]);
    expect(totals.ESTIMATED_EARNINGS).toBeCloseTo(20);
    expect(totals.IMPRESSIONS).toBe(10_000);
    expect(totals.IMPRESSION_CTR).toBeCloseTo(70 / 10_000);
    expect(totals.IMPRESSION_RPM).toBeCloseTo(2);
  });

  it("returns null for ratios whose components are missing", () => {
    const rows = [row({}, { MATCH_RATE: 0.5 })];
    expect(totalsFor(rows, ["MATCH_RATE"]).MATCH_RATE).toBeNull();
  });
});

describe("buildReportSpec", () => {
  const range = { start: "2026-10-01", end: "2026-10-07" };

  it("maps filters, sort and currency", () => {
    expect(
      buildReportSpec("network", {
        range,
        dimensions: ["APP"],
        metrics: ["ESTIMATED_EARNINGS"],
        filters: { COUNTRY: ["US", "DE"] },
        sort: [
          { field: "ESTIMATED_EARNINGS", order: "DESCENDING" },
          { field: "APP", order: "ASCENDING" },
        ],
        currency: "EUR",
      }),
    ).toEqual({
      dateRange: {
        startDate: { year: 2026, month: 10, day: 1 },
        endDate: { year: 2026, month: 10, day: 7 },
      },
      dimensions: ["APP"],
      metrics: ["ESTIMATED_EARNINGS"],
      dimensionFilters: [{ dimension: "COUNTRY", matchesAny: { values: ["US", "DE"] } }],
      sortConditions: [
        { metric: "ESTIMATED_EARNINGS", order: "DESCENDING" },
        { dimension: "APP", order: "ASCENDING" },
      ],
      localizationSettings: { currencyCode: "EUR" },
    });
  });

  it("only sends supported fields for campaign reports", () => {
    expect(
      buildReportSpec("campaign", {
        range,
        dimensions: ["COUNTRY"],
        metrics: ["CLICKS"],
        filters: { COUNTRY: ["US"] },
        currency: "EUR",
      }),
    ).toEqual({
      dateRange: {
        startDate: { year: 2026, month: 10, day: 1 },
        endDate: { year: 2026, month: 10, day: 7 },
      },
      dimensions: ["COUNTRY"],
      metrics: ["CLICKS"],
      languageCode: "en-US",
    });
  });
});

describe("sortRows / filterRows", () => {
  const rows = [
    row({ DATE: "2026-10-02", COUNTRY: "US" }, { CLICKS: 1 }),
    row({ DATE: "2026-10-01", COUNTRY: "DE" }, { CLICKS: 5 }),
    row({ DATE: "2026-10-03", COUNTRY: "FR" }, { CLICKS: 3 }),
  ];

  it("defaults to time ascending when a time dimension is present", () => {
    const sorted = sortRows(rows, { dimensions: ["DATE"], metrics: ["CLICKS"] });
    expect(sorted.map((r) => r.dimensions.DATE?.value)).toEqual([
      "2026-10-01",
      "2026-10-02",
      "2026-10-03",
    ]);
  });

  it("defaults to first metric descending otherwise", () => {
    const sorted = sortRows(rows, { dimensions: ["COUNTRY"], metrics: ["CLICKS"] });
    expect(sorted.map((r) => r.metrics.CLICKS)).toEqual([5, 3, 1]);
  });

  it("honours explicit sort", () => {
    const sorted = sortRows(rows, {
      dimensions: ["COUNTRY"],
      metrics: ["CLICKS"],
      sort: [{ field: "COUNTRY", order: "ASCENDING" }],
    });
    expect(sorted.map((r) => r.dimensions.COUNTRY?.value)).toEqual(["DE", "FR", "US"]);
  });

  it("filters by value or label", () => {
    const labelled = [row({ APP: ["ca~1", "Alpha"] }, {}), row({ APP: ["ca~2", "Beta"] }, {})];
    expect(filterRows(labelled, { APP: ["Beta"] })).toHaveLength(1);
    expect(filterRows(labelled, { APP: ["ca~1", "ca~2"] })).toHaveLength(2);
    expect(filterRows(labelled, undefined)).toHaveLength(2);
  });
});

describe("withComponentMetrics", () => {
  it("adds ratio components that exist in the report type", () => {
    expect(withComponentMetrics(["ESTIMATED_EARNINGS", "MATCH_RATE"], NETWORK_METRICS)).toEqual([
      "ESTIMATED_EARNINGS",
      "MATCH_RATE",
      "MATCHED_REQUESTS",
      "AD_REQUESTS",
    ]);
    expect(withComponentMetrics(["IMPRESSIONS", "CLICKS"], NETWORK_METRICS)).toEqual([
      "IMPRESSIONS",
      "CLICKS",
    ]);
    expect(withComponentMetrics(["AD_LOAD_LATENCY"], NETWORK_METRICS)).toEqual(["AD_LOAD_LATENCY"]);
  });
});
