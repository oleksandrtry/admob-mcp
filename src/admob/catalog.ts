import { InputError } from "../errors.js";
import type { ReportKind } from "./client.js";
import { type DateRange, rangeLength } from "./dates.js";

// Enums mirror the AdMob API discovery document (revision 20261028).

export const NETWORK_DIMENSIONS = [
  "DATE",
  "MONTH",
  "WEEK",
  "AD_UNIT",
  "APP",
  "AD_TYPE",
  "COUNTRY",
  "FORMAT",
  "PLATFORM",
  "MOBILE_OS_VERSION",
  "GMA_SDK_VERSION",
  "APP_VERSION_NAME",
  "SERVING_RESTRICTION",
] as const;

export const NETWORK_METRICS = [
  "AD_REQUESTS",
  "CLICKS",
  "ESTIMATED_EARNINGS",
  "IMPRESSIONS",
  "IMPRESSION_CTR",
  "IMPRESSION_RPM",
  "MATCHED_REQUESTS",
  "MATCH_RATE",
  "SHOW_RATE",
] as const;

export const MEDIATION_DIMENSIONS = [
  "DATE",
  "MONTH",
  "WEEK",
  "AD_SOURCE",
  "AD_SOURCE_INSTANCE",
  "AD_UNIT",
  "APP",
  "MEDIATION_GROUP",
  "COUNTRY",
  "FORMAT",
  "PLATFORM",
  "MOBILE_OS_VERSION",
  "GMA_SDK_VERSION",
  "APP_VERSION_NAME",
  "SERVING_RESTRICTION",
] as const;

export const MEDIATION_METRICS = [
  "AD_REQUESTS",
  "CLICKS",
  "ESTIMATED_EARNINGS",
  "IMPRESSIONS",
  "IMPRESSION_CTR",
  "MATCHED_REQUESTS",
  "MATCH_RATE",
  "OBSERVED_ECPM",
  "AD_LOAD_LATENCY",
] as const;

export const CAMPAIGN_DIMENSIONS = [
  "DATE",
  "CAMPAIGN_ID",
  "CAMPAIGN_NAME",
  "AD_ID",
  "AD_NAME",
  "PLACEMENT_ID",
  "PLACEMENT_NAME",
  "PLACEMENT_PLATFORM",
  "COUNTRY",
  "FORMAT",
] as const;

export const CAMPAIGN_METRICS = [
  "IMPRESSIONS",
  "CLICKS",
  "CLICK_THROUGH_RATE",
  "INSTALLS",
  "ESTIMATED_COST",
  "AVERAGE_CPI",
  "INTERACTIONS",
] as const;

export type NetworkDimension = (typeof NETWORK_DIMENSIONS)[number];
export type NetworkMetric = (typeof NETWORK_METRICS)[number];

export const CATALOG: Record<
  ReportKind,
  { dimensions: readonly string[]; metrics: readonly string[] }
> = {
  network: { dimensions: NETWORK_DIMENSIONS, metrics: NETWORK_METRICS },
  mediation: { dimensions: MEDIATION_DIMENSIONS, metrics: MEDIATION_METRICS },
  campaign: { dimensions: CAMPAIGN_DIMENSIONS, metrics: CAMPAIGN_METRICS },
};

export const TIME_DIMENSIONS = new Set(["DATE", "MONTH", "WEEK"]);

export type MetricKind = "money" | "count" | "ratio" | "seconds";

export const METRIC_INFO: Record<string, { label: string; kind: MetricKind }> = {
  AD_REQUESTS: { label: "Requests", kind: "count" },
  CLICKS: { label: "Clicks", kind: "count" },
  ESTIMATED_EARNINGS: { label: "Earnings", kind: "money" },
  IMPRESSIONS: { label: "Impressions", kind: "count" },
  IMPRESSION_CTR: { label: "CTR", kind: "ratio" },
  IMPRESSION_RPM: { label: "eCPM", kind: "money" },
  MATCHED_REQUESTS: { label: "Matched requests", kind: "count" },
  MATCH_RATE: { label: "Match rate", kind: "ratio" },
  SHOW_RATE: { label: "Show rate", kind: "ratio" },
  OBSERVED_ECPM: { label: "Observed eCPM", kind: "money" },
  AD_LOAD_LATENCY: { label: "Ad load latency (s)", kind: "seconds" },
  CLICK_THROUGH_RATE: { label: "CTR", kind: "ratio" },
  INSTALLS: { label: "Installs", kind: "count" },
  ESTIMATED_COST: { label: "Cost", kind: "money" },
  AVERAGE_CPI: { label: "Avg CPI", kind: "money" },
  INTERACTIONS: { label: "Interactions", kind: "count" },
};

export const DIMENSION_LABELS: Record<string, string> = {
  DATE: "Date",
  MONTH: "Month",
  WEEK: "Week",
  AD_UNIT: "Ad unit",
  APP: "App",
  AD_TYPE: "Ad type",
  COUNTRY: "Country",
  FORMAT: "Format",
  PLATFORM: "Platform",
  MOBILE_OS_VERSION: "OS version",
  GMA_SDK_VERSION: "SDK version",
  APP_VERSION_NAME: "App version",
  SERVING_RESTRICTION: "Serving restriction",
  AD_SOURCE: "Ad source",
  AD_SOURCE_INSTANCE: "Ad source instance",
  MEDIATION_GROUP: "Mediation group",
  CAMPAIGN_ID: "Campaign ID",
  CAMPAIGN_NAME: "Campaign",
  AD_ID: "Ad ID",
  AD_NAME: "Ad",
  PLACEMENT_ID: "Placement ID",
  PLACEMENT_NAME: "Placement",
  PLACEMENT_PLATFORM: "Placement platform",
};

/** Network-report metrics the API rejects together with the AD_TYPE dimension. */
const AD_TYPE_INCOMPATIBLE = ["AD_REQUESTS", "MATCH_RATE", "IMPRESSION_RPM"];

export const CAMPAIGN_MAX_DAYS = 30;

export interface ReportRequestShape {
  dimensions: string[];
  metrics: string[];
  filters?: Record<string, string[]>;
  sort?: Array<{ field: string; order: "ASCENDING" | "DESCENDING" }>;
  range: DateRange;
}

/**
 * Checks a request against the documented API rules so the agent gets a
 * precise error instead of a generic 400.
 */
export function validateReportRequest(kind: ReportKind, req: ReportRequestShape): void {
  const { dimensions: validDims, metrics: validMetrics } = CATALOG[kind];

  if (req.metrics.length === 0) throw new InputError("At least one metric is required.");

  for (const d of req.dimensions) {
    if (!validDims.includes(d)) {
      throw new InputError(
        `Dimension ${d} is not available in ${kind} reports. Valid: ${validDims.join(", ")}.`,
      );
    }
  }
  for (const m of req.metrics) {
    if (!validMetrics.includes(m)) {
      throw new InputError(
        `Metric ${m} is not available in ${kind} reports. Valid: ${validMetrics.join(", ")}.`,
      );
    }
  }
  if (new Set(req.dimensions).size !== req.dimensions.length)
    throw new InputError("Duplicate dimensions.");
  if (new Set(req.metrics).size !== req.metrics.length) throw new InputError("Duplicate metrics.");

  const timeDims = req.dimensions.filter((d) => TIME_DIMENSIONS.has(d));
  if (timeDims.length > 1) {
    throw new InputError(
      `Use at most one time dimension (DATE, MONTH or WEEK); got ${timeDims.join(", ")}.`,
    );
  }

  if (kind === "network" && req.dimensions.includes("AD_TYPE")) {
    const bad = req.metrics.filter((m) => AD_TYPE_INCOMPATIBLE.includes(m));
    if (bad.length > 0) {
      throw new InputError(
        `The AD_TYPE dimension cannot be combined with ${bad.join(", ")}. Remove AD_TYPE or those metrics.`,
      );
    }
  }

  for (const [dim, values] of Object.entries(req.filters ?? {})) {
    if (!validDims.includes(dim)) {
      throw new InputError(`Cannot filter by ${dim}: not a ${kind} report dimension.`);
    }
    if (values.length === 0) throw new InputError(`Filter for ${dim} has no values.`);
  }

  for (const s of req.sort ?? []) {
    if (!req.dimensions.includes(s.field) && !req.metrics.includes(s.field)) {
      throw new InputError(
        `Cannot sort by ${s.field}: it must be one of the requested dimensions or metrics.`,
      );
    }
  }

  if (kind === "campaign" && rangeLength(req.range) > CAMPAIGN_MAX_DAYS) {
    throw new InputError(
      `Campaign reports support at most ${CAMPAIGN_MAX_DAYS} days; requested ${rangeLength(req.range)} days (${req.range.start}..${req.range.end}).`,
    );
  }
}
