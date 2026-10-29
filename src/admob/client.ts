import type { TokenProvider } from "../auth/credentials.js";
import { VERSION } from "../config.js";
import { AdMobError, apiError } from "../errors.js";
import type {
  AdSource,
  AdUnit,
  App,
  PublisherAccount,
  RawReportResponse,
  ReportSpec,
} from "./types.js";

export type ReportKind = "network" | "mediation" | "campaign";

/** Everything the tools need from AdMob. Implemented over REST; faked in tests. */
export interface AdMobApi {
  listAccounts(): Promise<PublisherAccount[]>;
  listApps(account: string): Promise<App[]>;
  listAdUnits(account: string): Promise<AdUnit[]>;
  listAdSources(account: string): Promise<AdSource[]>;
  generateReport(kind: ReportKind, account: string, spec: ReportSpec): Promise<RawReportResponse>;
}

export interface AdMobClientOptions {
  tokens: TokenProvider;
  fetch?: typeof fetch;
  baseUrl?: string;
  maxRetries?: number;
  sleep?: (ms: number) => Promise<void>;
}

const RETRYABLE = new Set([429, 500, 502, 503, 504]);

/** Thin REST client for admob.googleapis.com. Read-only by construction. */
export class AdMobClient implements AdMobApi {
  private readonly fetch: typeof fetch;
  private readonly baseUrl: string;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: AdMobClientOptions) {
    this.fetch = options.fetch ?? globalThis.fetch;
    this.baseUrl = options.baseUrl ?? "https://admob.googleapis.com";
    this.maxRetries = options.maxRetries ?? 3;
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async listAccounts(): Promise<PublisherAccount[]> {
    return this.paginate<PublisherAccount>("v1/accounts", "account");
  }

  async listApps(account: string): Promise<App[]> {
    return this.paginate<App>(`v1/${accountName(account)}/apps`, "apps");
  }

  async listAdUnits(account: string): Promise<AdUnit[]> {
    return this.paginate<AdUnit>(`v1/${accountName(account)}/adUnits`, "adUnits");
  }

  async listAdSources(account: string): Promise<AdSource[]> {
    return this.paginate<AdSource>(`v1beta/${accountName(account)}/adSources`, "adSources");
  }

  async generateReport(
    kind: ReportKind,
    account: string,
    spec: ReportSpec,
  ): Promise<RawReportResponse> {
    const version = kind === "campaign" ? "v1beta" : "v1";
    const path = `${version}/${accountName(account)}/${kind}Report:generate`;
    return this.request<RawReportResponse>("POST", path, { reportSpec: spec });
  }

  private async paginate<T>(path: string, key: string): Promise<T[]> {
    const items: T[] = [];
    let pageToken: string | undefined;
    do {
      const query = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : "";
      const page = await this.request<Record<string, unknown>>("GET", `${path}${query}`);
      items.push(...((page[key] as T[] | undefined) ?? []));
      pageToken = page.nextPageToken as string | undefined;
    } while (pageToken);
    return items;
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.options.tokens.getAccessToken();
      let res: Response;
      try {
        res = await this.fetch(`${this.baseUrl}/${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            "user-agent": `admob-mcp/${VERSION}`,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (err) {
        if (attempt < this.maxRetries) {
          await this.sleep(backoff(attempt));
          continue;
        }
        throw new AdMobError(
          `Network error calling AdMob API: ${err instanceof Error ? err.message : String(err)}`,
          "Check your internet connection.",
        );
      }

      if (res.ok) return (await res.json()) as T;

      const text = await res.text();
      if (RETRYABLE.has(res.status) && attempt < this.maxRetries) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await this.sleep(
          Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoff(attempt),
        );
        continue;
      }
      throw apiError(res.status, text);
    }
  }
}

function backoff(attempt: number): number {
  return Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

/** Accepts "pub-123", "accounts/pub-123" or a bare "123". */
export function accountName(account: string): string {
  const id = normalizeAccountId(account);
  return `accounts/${id}`;
}

export function normalizeAccountId(account: string): string {
  const trimmed = account.trim().replace(/^accounts\//, "");
  return /^\d+$/.test(trimmed) ? `pub-${trimmed}` : trimmed;
}
