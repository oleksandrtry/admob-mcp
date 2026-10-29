import { describe, expect, it, vi } from "vitest";
import type { AdMobApi } from "../src/admob/client.js";
import { AdMobService } from "../src/service.js";

const account = {
  name: "accounts/pub-1",
  publisherId: "pub-1",
  currencyCode: "EUR",
  reportingTimeZone: "Europe/Kyiv",
};

function fakeApi(): AdMobApi & { calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const count = (k: string) => {
    calls[k] = (calls[k] ?? 0) + 1;
  };
  return {
    calls,
    listAccounts: async () => {
      count("accounts");
      return [account];
    },
    listApps: async () => {
      count("apps");
      return [];
    },
    listAdUnits: async () => [],
    listAdSources: async () => [],
    generateReport: vi.fn(async (kind) => {
      count(`report:${kind}`);
      const r = (country: string, clicks: number) => ({
        dimensionValues: { COUNTRY: { value: country } },
        metricValues: { CLICKS: { integerValue: String(clicks) } },
      });
      return kind === "campaign" ? { rows: [r("US", 1), r("DE", 2)] } : [{ row: r("US", 1) }];
    }),
  };
}

const range = { start: "2026-10-01", end: "2026-10-07" };

describe("AdMobService", () => {
  it("caches inventory and identical reports", async () => {
    const api = fakeApi();
    const service = new AdMobService({ api });
    const acc = await service.account();
    await service.account();
    await service.apps(acc);
    await service.apps(acc);
    const req = { range, dimensions: ["COUNTRY"], metrics: ["CLICKS"] };
    await service.report("network", acc, req);
    await service.report("network", acc, req);
    expect(api.calls).toEqual({ accounts: 1, apps: 1, "report:network": 1 });
  });

  it("validates before calling the API", async () => {
    const api = fakeApi();
    const service = new AdMobService({ api });
    await expect(
      service.report("network", account, {
        range,
        dimensions: ["DATE", "WEEK"],
        metrics: ["CLICKS"],
      }),
    ).rejects.toThrow(/one time dimension/);
    expect(api.generateReport).not.toHaveBeenCalled();
  });

  it("applies the default currency and falls back to the account currency", async () => {
    const api = fakeApi();
    const service = new AdMobService({ api, defaultCurrency: "USD" });
    const report = await service.report("network", account, {
      range,
      dimensions: [],
      metrics: ["CLICKS"],
    });
    const spec = (api.generateReport as ReturnType<typeof vi.fn>).mock.calls[0]?.[2];
    expect(spec.localizationSettings).toEqual({ currencyCode: "USD" });
    expect(report.currency).toBe("USD");
  });

  it("filters campaign reports client-side", async () => {
    const service = new AdMobService({ api: fakeApi() });
    const report = await service.report("campaign", account, {
      range,
      dimensions: ["COUNTRY"],
      metrics: ["CLICKS"],
      filters: { COUNTRY: ["DE"] },
    });
    expect(report.rows.map((r) => r.dimensions.COUNTRY?.value)).toEqual(["DE"]);
  });

  it("computes today in the account time zone", () => {
    const service = new AdMobService({
      api: fakeApi(),
      now: () => new Date("2026-10-28T22:30:00Z"),
    });
    expect(service.today(account)).toBe("2026-10-29");
  });
});
