import { describe, expect, it } from "vitest";
import {
  addDays,
  previousPeriod,
  rangeLength,
  resolveDateRange,
  samePeriodLastYear,
  toApiDate,
  todayIn,
} from "../src/admob/dates.js";

const TODAY = "2026-10-29";

describe("resolveDateRange", () => {
  it("defaults to last_7_days ending yesterday", () => {
    expect(resolveDateRange({}, TODAY)).toEqual({ start: "2026-10-22", end: "2026-10-28" });
  });

  it.each([
    ["today", "2026-10-29", "2026-10-29"],
    ["yesterday", "2026-10-28", "2026-10-28"],
    ["last_28_days", "2026-10-01", "2026-10-28"],
    ["this_month", "2026-10-01", "2026-10-29"],
    ["last_month", "2026-09-01", "2026-09-30"],
  ] as const)("%s", (preset, start, end) => {
    expect(resolveDateRange({ preset }, TODAY)).toEqual({ start, end });
  });

  it("last_N_days presets have exactly N days", () => {
    for (const n of [7, 14, 28, 30, 90] as const) {
      const range = resolveDateRange({ preset: `last_${n}_days` }, TODAY);
      expect(rangeLength(range)).toBe(n);
    }
  });

  it("handles last_month across a year boundary", () => {
    expect(resolveDateRange({ preset: "last_month" }, "2026-01-15")).toEqual({
      start: "2025-12-01",
      end: "2025-12-31",
    });
  });

  it("accepts explicit dates, end defaulting to today", () => {
    expect(resolveDateRange({ start_date: "2026-10-01" }, TODAY)).toEqual({
      start: "2026-10-01",
      end: TODAY,
    });
  });

  it("rejects invalid, reversed, future or mixed input", () => {
    expect(() =>
      resolveDateRange({ start_date: "2026-02-30", end_date: "2026-03-01" }, TODAY),
    ).toThrow(/valid/);
    expect(() =>
      resolveDateRange({ start_date: "2026-10-10", end_date: "2026-10-01" }, TODAY),
    ).toThrow(/after/);
    expect(() =>
      resolveDateRange({ start_date: "2026-10-01", end_date: "2026-11-01" }, TODAY),
    ).toThrow(/future/);
    expect(() => resolveDateRange({ preset: "today", start_date: "2026-10-01" }, TODAY)).toThrow(
      /either/,
    );
    expect(() => resolveDateRange({ end_date: "2026-10-01" }, TODAY)).toThrow(/start_date/);
  });
});

describe("period helpers", () => {
  it("previousPeriod has the same length and ends the day before", () => {
    expect(previousPeriod({ start: "2026-10-22", end: "2026-10-28" })).toEqual({
      start: "2026-10-15",
      end: "2026-10-21",
    });
    expect(previousPeriod({ start: "2026-03-01", end: "2026-03-31" })).toEqual({
      start: "2026-01-29",
      end: "2026-02-28",
    });
  });

  it("samePeriodLastYear maps Feb 29 to Feb 28", () => {
    expect(samePeriodLastYear({ start: "2028-02-29", end: "2028-03-06" })).toEqual({
      start: "2027-02-28",
      end: "2027-03-06",
    });
  });

  it("addDays crosses months and years", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("todayIn uses the account time zone", () => {
    const instant = new Date("2026-10-29T03:00:00Z");
    expect(todayIn("America/Los_Angeles", instant)).toBe("2026-10-28");
    expect(todayIn("Europe/Kyiv", instant)).toBe("2026-10-29");
  });

  it("toApiDate", () => {
    expect(toApiDate("2026-01-05")).toEqual({ year: 2026, month: 1, day: 5 });
  });
});
