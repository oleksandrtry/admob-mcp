/** Subset of AdMob API resources used by this server (see the AdMob API discovery document). */

export interface PublisherAccount {
  name: string; // "accounts/pub-123"
  publisherId: string; // "pub-123"
  reportingTimeZone: string; // IANA TZ, e.g. "America/Los_Angeles"
  currencyCode: string; // ISO 4217
}

export interface App {
  name: string;
  appId: string; // "ca-app-pub-123~456"
  platform?: string; // "ANDROID" | "IOS"
  manualAppInfo?: { displayName?: string };
  linkedAppInfo?: { appStoreId?: string; displayName?: string };
  appApprovalState?: string;
}

export interface AdUnit {
  name: string;
  adUnitId: string; // "ca-app-pub-123/789"
  appId: string;
  displayName?: string;
  adFormat?: string;
  adTypes?: string[];
}

export interface AdSource {
  name: string;
  adSourceId: string;
  title: string;
}

export interface ApiDate {
  year: number;
  month: number;
  day: number;
}

export interface ReportSpec {
  dateRange: { startDate: ApiDate; endDate: ApiDate };
  dimensions?: string[];
  metrics: string[];
  dimensionFilters?: Array<{ dimension: string; matchesAny: { values: string[] } }>;
  sortConditions?: Array<{
    dimension?: string;
    metric?: string;
    order: "ASCENDING" | "DESCENDING";
  }>;
  localizationSettings?: { currencyCode?: string; languageCode?: string };
  maxReportRows?: number;
  timeZone?: string;
  /** Campaign reports only. */
  languageCode?: string;
}

export interface RawReportRow {
  dimensionValues?: Record<string, { value?: string; displayLabel?: string }>;
  metricValues?: Record<
    string,
    { integerValue?: string; microsValue?: string; doubleValue?: number }
  >;
}

export interface RawReportHeader {
  dateRange?: { startDate?: ApiDate; endDate?: ApiDate };
  localizationSettings?: { currencyCode?: string; languageCode?: string };
  reportingTimeZone?: string;
}

export interface RawReportFooter {
  matchingRowCount?: string;
  warnings?: Array<{ type?: string; description?: string }>;
}

/** networkReport/mediationReport stream an array of these; campaignReport returns `{ rows }`. */
export type RawReportResponse =
  | Array<{ header?: RawReportHeader; row?: RawReportRow; footer?: RawReportFooter }>
  | { rows?: RawReportRow[] };
