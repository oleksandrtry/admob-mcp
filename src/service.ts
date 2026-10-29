import { resolveAccount } from "./accounts.js";
import { validateReportRequest } from "./admob/catalog.js";
import type { AdMobApi, ReportKind } from "./admob/client.js";
import { type IsoDate, todayIn } from "./admob/dates.js";
import {
  buildReportSpec,
  filterRows,
  type ParsedReport,
  parseReport,
  type ReportRequest,
} from "./admob/reports.js";
import type { AdSource, AdUnit, App, PublisherAccount } from "./admob/types.js";
import { TtlCache } from "./cache.js";

const INVENTORY_TTL = 10 * 60_000;
const REPORT_TTL = 5 * 60_000;

export interface ServiceOptions {
  api: AdMobApi;
  defaultAccountId?: string;
  defaultCurrency?: string;
  cache?: TtlCache;
  now?: () => Date;
}

/** AdMob API plus caching, account selection and report validation. */
export class AdMobService {
  readonly api: AdMobApi;
  private readonly cache: TtlCache;
  private readonly now: () => Date;

  constructor(private readonly options: ServiceOptions) {
    this.api = options.api;
    this.cache = options.cache ?? new TtlCache();
    this.now = options.now ?? (() => new Date());
  }

  accounts(): Promise<PublisherAccount[]> {
    return this.cache.getOrLoad("accounts", INVENTORY_TTL, () => this.api.listAccounts());
  }

  async account(accountId?: string): Promise<PublisherAccount> {
    return resolveAccount(await this.accounts(), accountId, this.options.defaultAccountId);
  }

  apps(account: PublisherAccount): Promise<App[]> {
    return this.cache.getOrLoad(`apps:${account.publisherId}`, INVENTORY_TTL, () =>
      this.api.listApps(account.publisherId),
    );
  }

  adUnits(account: PublisherAccount): Promise<AdUnit[]> {
    return this.cache.getOrLoad(`adUnits:${account.publisherId}`, INVENTORY_TTL, () =>
      this.api.listAdUnits(account.publisherId),
    );
  }

  adSources(account: PublisherAccount): Promise<AdSource[]> {
    return this.cache.getOrLoad(`adSources:${account.publisherId}`, INVENTORY_TTL, () =>
      this.api.listAdSources(account.publisherId),
    );
  }

  /** Today's date in the account's reporting time zone. */
  today(account: PublisherAccount): IsoDate {
    return todayIn(account.reportingTimeZone || "America/Los_Angeles", this.now());
  }

  async report(
    kind: ReportKind,
    account: PublisherAccount,
    req: ReportRequest,
  ): Promise<ParsedReport> {
    const request = {
      ...req,
      currency: kind === "campaign" ? undefined : (req.currency ?? this.options.defaultCurrency),
    };
    validateReportRequest(kind, request);
    const spec = buildReportSpec(kind, request);
    const key = `report:${kind}:${account.publisherId}:${JSON.stringify(spec)}`;
    const parsed = await this.cache.getOrLoad(key, REPORT_TTL, async () =>
      parseReport(await this.api.generateReport(kind, account.publisherId, spec)),
    );
    const result: ParsedReport = {
      ...parsed,
      currency: parsed.currency ?? request.currency ?? account.currencyCode,
    };
    return kind === "campaign" ? { ...result, rows: filterRows(result.rows, req.filters) } : result;
  }
}
