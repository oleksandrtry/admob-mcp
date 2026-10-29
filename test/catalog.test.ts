import { describe, expect, it } from "vitest";
import { validateReportRequest } from "../src/admob/catalog.js";
import { InputError } from "../src/errors.js";

const range = { start: "2026-10-01", end: "2026-10-07" };

describe("validateReportRequest", () => {
  it("accepts a typical request", () => {
    expect(() =>
      validateReportRequest("network", {
        range,
        dimensions: ["DATE", "APP"],
        metrics: ["ESTIMATED_EARNINGS", "IMPRESSIONS"],
        filters: { COUNTRY: ["US"] },
        sort: [{ field: "ESTIMATED_EARNINGS", order: "DESCENDING" }],
      }),
    ).not.toThrow();
  });

  it("rejects more than one time dimension", () => {
    expect(() =>
      validateReportRequest("network", {
        range,
        dimensions: ["DATE", "MONTH"],
        metrics: ["CLICKS"],
      }),
    ).toThrow(/one time dimension/);
  });

  it("rejects AD_TYPE with incompatible metrics", () => {
    expect(() =>
      validateReportRequest("network", {
        range,
        dimensions: ["AD_TYPE"],
        metrics: ["IMPRESSIONS", "AD_REQUESTS"],
      }),
    ).toThrow(/AD_TYPE.*AD_REQUESTS/);
  });

  it("rejects dimensions and metrics from another report type", () => {
    expect(() =>
      validateReportRequest("network", { range, dimensions: ["AD_SOURCE"], metrics: ["CLICKS"] }),
    ).toThrow(InputError);
    expect(() =>
      validateReportRequest("mediation", { range, dimensions: [], metrics: ["IMPRESSION_RPM"] }),
    ).toThrow(/not available in mediation/);
  });

  it("requires sort fields to be part of the request", () => {
    expect(() =>
      validateReportRequest("network", {
        range,
        dimensions: ["APP"],
        metrics: ["CLICKS"],
        sort: [{ field: "IMPRESSIONS", order: "DESCENDING" }],
      }),
    ).toThrow(/Cannot sort by IMPRESSIONS/);
  });

  it("limits campaign reports to 30 days", () => {
    expect(() =>
      validateReportRequest("campaign", {
        range: { start: "2026-09-01", end: "2026-10-01" },
        dimensions: [],
        metrics: ["CLICKS"],
      }),
    ).toThrow(/at most 30 days/);
    expect(() =>
      validateReportRequest("campaign", {
        range: { start: "2026-09-02", end: "2026-10-01" },
        dimensions: [],
        metrics: ["CLICKS"],
      }),
    ).not.toThrow();
  });

  it("rejects empty metrics and duplicates", () => {
    expect(() => validateReportRequest("network", { range, dimensions: [], metrics: [] })).toThrow(
      /metric/,
    );
    expect(() =>
      validateReportRequest("network", { range, dimensions: [], metrics: ["CLICKS", "CLICKS"] }),
    ).toThrow(/Duplicate/);
  });
});
