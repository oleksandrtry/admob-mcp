import { describe, expect, it } from "vitest";
import {
  dimensionCell,
  formatChange,
  formatMetric,
  markdownTable,
  metricHeader,
  toCsv,
} from "../src/format/table.js";

describe("formatting", () => {
  it("formats metrics by kind", () => {
    expect(formatMetric(1234.5, "ESTIMATED_EARNINGS")).toBe("1,234.50");
    expect(formatMetric(0.12345, "MATCH_RATE")).toBe("12.35%");
    expect(formatMetric(1234567, "IMPRESSIONS")).toBe("1,234,567");
    expect(formatMetric(null, "IMPRESSIONS")).toBe("—");
  });

  it("formats changes", () => {
    expect(formatChange(0.123)).toBe("+12.3%");
    expect(formatChange(-0.5)).toBe("-50.0%");
    expect(formatChange(Number.POSITIVE_INFINITY)).toBe("new");
    expect(formatChange(null)).toBe("—");
    expect(formatChange(-0.0001)).toBe("0.0%");
  });

  it("labels money headers with the currency", () => {
    expect(metricHeader("ESTIMATED_EARNINGS", "USD")).toBe("Earnings (USD)");
    expect(metricHeader("IMPRESSIONS", "USD")).toBe("Impressions");
  });

  it("renders dimension cells with optional IDs", () => {
    expect(dimensionCell({ value: "ca~1", label: "Alpha" }, false)).toBe("Alpha");
    expect(dimensionCell({ value: "ca~1", label: "Alpha" }, true)).toBe("Alpha (ca~1)");
    expect(dimensionCell({ value: "" }, false)).toBe("(not set)");
  });

  it("renders a markdown table and escapes pipes", () => {
    expect(markdownTable(["A", "B"], [["x|y", "1"]], new Set([1]))).toBe(
      "| A | B |\n| --- | ---: |\n| x\\|y | 1 |",
    );
  });

  it("renders CSV with quoting", () => {
    expect(
      toCsv(
        ["a", "b"],
        [
          ['he said "hi"', 1],
          ["x,y", null],
        ],
      ),
    ).toBe('a,b\n"he said ""hi""",1\n"x,y",\n');
  });
});
