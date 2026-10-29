import { describe, expect, it } from "vitest";
import { TtlCache } from "../src/cache.js";

describe("TtlCache", () => {
  it("returns cached values until they expire", async () => {
    let now = 0;
    let loads = 0;
    const cache = new TtlCache(() => now);
    const load = async () => ++loads;
    expect(await cache.getOrLoad("k", 100, load)).toBe(1);
    expect(await cache.getOrLoad("k", 100, load)).toBe(1);
    now = 101;
    expect(await cache.getOrLoad("k", 100, load)).toBe(2);
  });

  it("does not cache failures", async () => {
    const cache = new TtlCache();
    await expect(
      cache.getOrLoad("k", 1000, async () => Promise.reject(new Error("x"))),
    ).rejects.toThrow("x");
    expect(await cache.getOrLoad("k", 1000, async () => "ok")).toBe("ok");
  });
});
