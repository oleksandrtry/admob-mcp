import { describe, expect, it } from "vitest";
import { resolveAccount } from "../src/accounts.js";
import { accountName, normalizeAccountId } from "../src/admob/client.js";

const acc = (id: string) => ({
  name: `accounts/${id}`,
  publisherId: id,
  currencyCode: "USD",
  reportingTimeZone: "America/Los_Angeles",
});

describe("resolveAccount", () => {
  it("auto-selects the only account", () => {
    expect(resolveAccount([acc("pub-1")], undefined, undefined).publisherId).toBe("pub-1");
  });

  it("prefers explicit id over env default", () => {
    expect(resolveAccount([acc("pub-1"), acc("pub-2")], "pub-2", "pub-1").publisherId).toBe(
      "pub-2",
    );
    expect(resolveAccount([acc("pub-1"), acc("pub-2")], undefined, "pub-1").publisherId).toBe(
      "pub-1",
    );
  });

  it("accepts accounts/ prefix and bare digits", () => {
    expect(resolveAccount([acc("pub-123")], "accounts/pub-123", undefined).publisherId).toBe(
      "pub-123",
    );
    expect(resolveAccount([acc("pub-123")], "123", undefined).publisherId).toBe("pub-123");
  });

  it("errors with the list of accounts when ambiguous or unknown", () => {
    expect(() => resolveAccount([acc("pub-1"), acc("pub-2")], undefined, undefined)).toThrow(
      /2 AdMob accounts/,
    );
    expect(() => resolveAccount([acc("pub-1")], "pub-9", undefined)).toThrow(/not accessible/);
    expect(() => resolveAccount([], undefined, undefined)).toThrow(/no AdMob accounts/);
  });
});

describe("account ids", () => {
  it("normalizes", () => {
    expect(normalizeAccountId(" 42 ")).toBe("pub-42");
    expect(accountName("pub-42")).toBe("accounts/pub-42");
    expect(accountName("accounts/pub-42")).toBe("accounts/pub-42");
  });
});
