import { describe, expect, it, vi } from "vitest";
import { AdMobClient } from "../src/admob/client.js";
import { AdMobError, apiError, authError, formatError } from "../src/errors.js";

const tokens = { getAccessToken: async () => "tok" };
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

function client(responses: Response[]) {
  const fetch = vi.fn(async () => responses.shift() ?? json({}, 500));
  return {
    fetch,
    api: new AdMobClient({
      tokens,
      fetch: fetch as unknown as typeof globalThis.fetch,
      sleep: async () => {},
    }),
  };
}

describe("AdMobClient", () => {
  it("sends a bearer token and follows pagination", async () => {
    const { fetch, api } = client([
      json({ apps: [{ appId: "a" }], nextPageToken: "p2" }),
      json({ apps: [{ appId: "b" }] }),
    ]);
    const apps = await api.listApps("pub-1");
    expect(apps.map((a) => a.appId)).toEqual(["a", "b"]);
    const [url, init] = fetch.mock.calls[1] as unknown as [string, RequestInit];
    expect(url).toBe("https://admob.googleapis.com/v1/accounts/pub-1/apps?pageToken=p2");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("posts report specs to the right endpoint and version", async () => {
    const { fetch, api } = client([json([]), json({ rows: [] })]);
    const calls = fetch.mock.calls as unknown as Array<[string, RequestInit]>;
    await api.generateReport("network", "pub-1", { dateRange: {} as never, metrics: ["CLICKS"] });
    await api.generateReport("campaign", "pub-1", { dateRange: {} as never, metrics: ["CLICKS"] });
    expect(calls[0]?.[0]).toBe(
      "https://admob.googleapis.com/v1/accounts/pub-1/networkReport:generate",
    );
    expect(calls[1]?.[0]).toBe(
      "https://admob.googleapis.com/v1beta/accounts/pub-1/campaignReport:generate",
    );
    const body = JSON.parse(
      (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    );
    expect(body).toEqual({ reportSpec: { dateRange: {}, metrics: ["CLICKS"] } });
  });

  it("retries 429 and 5xx, then succeeds", async () => {
    const { fetch, api } = client([
      json({ error: { message: "slow down" } }, 429, { "retry-after": "1" }),
      json({ error: { message: "oops" } }, 503),
      json({ account: [{ publisherId: "pub-1" }] }),
    ]);
    expect((await api.listAccounts())[0]?.publisherId).toBe("pub-1");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("does not retry 4xx errors and maps them to hints", async () => {
    const { fetch, api } = client([
      json(
        {
          error: {
            code: 403,
            status: "PERMISSION_DENIED",
            message: "AdMob API has not been used in project 1",
          },
        },
        403,
      ),
    ]);
    const err = await api.listAccounts().catch((e) => e);
    expect(err).toBeInstanceOf(AdMobError);
    expect(err.hint).toMatch(/Enable the AdMob API/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("error mapping", () => {
  it("maps statuses to actionable hints", () => {
    expect(apiError(401, "{}").hint).toMatch(/apps.admob.com/);
    expect(
      apiError(
        403,
        JSON.stringify({ error: { message: "Request had insufficient authentication scopes." } }),
      ).hint,
    ).toMatch(/scopes/);
    expect(
      apiError(403, JSON.stringify({ error: { message: "The caller does not have permission" } }))
        .hint,
    ).toMatch(/account_id/);
    expect(apiError(429, "").hint).toMatch(/quota/);
    expect(apiError(500, "not json").message).toContain("not json");
  });

  it("recognizes expired refresh tokens", () => {
    const err = authError(new Error("invalid_grant: Token has been expired or revoked."));
    expect(err.status).toBe(401);
    expect(formatError(err)).toMatch(/How to fix: .*In production/s);
  });
});

describe("campaign access errors", () => {
  it("explains the linked Google Ads requirement", () => {
    const body = JSON.stringify({
      error: { message: "The querying user does not have access to the linked GoogleAds account." },
    });
    expect(apiError(403, body).hint).toMatch(/Google Ads account/);
  });
});
