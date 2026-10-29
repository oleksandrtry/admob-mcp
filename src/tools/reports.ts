import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  CAMPAIGN_DIMENSIONS,
  CAMPAIGN_METRICS,
  MEDIATION_DIMENSIONS,
  MEDIATION_METRICS,
  METRIC_INFO,
  NETWORK_DIMENSIONS,
  NETWORK_METRICS,
} from "../admob/catalog.js";
import type { ReportKind } from "../admob/client.js";
import { addDays, resolveDateRange } from "../admob/dates.js";
import { type ReportRow, sortRows, totalsFor, withComponentMetrics } from "../admob/reports.js";
import {
  dimensionCell,
  dimensionHeader,
  formatMetric,
  markdownTable,
  metricHeader,
  toCsv,
} from "../format/table.js";
import type { AdMobService } from "../service.js";
import {
  accountIdSchema,
  dateRangeSchema,
  freshnessNote,
  ok,
  READ_ONLY,
  rangeText,
  safely,
} from "./common.js";

const reportOutputSchema = z.object({
  report: z.string(),
  account_id: z.string(),
  start_date: z.string(),
  end_date: z.string(),
  currency: z.string().nullable(),
  time_zone: z.string().nullable(),
  row_count: z.number(),
  rows_shown: z.number(),
  totals: z.record(z.string(), z.number().nullable()),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()]))),
  warnings: z.array(z.string()),
  csv_path: z.string().nullable(),
});

/** Flat row for structuredContent / CSV: DIM, DIM_label, METRIC… */
function flatRow(
  row: ReportRow,
  dimensions: string[],
  metrics: string[],
): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const d of dimensions) {
    const v = row.dimensions[d];
    out[d] = v?.value ?? null;
    if (v?.label) out[`${d}_label`] = v.label;
  }
  for (const m of metrics) out[m] = row.metrics[m] ?? null;
  return out;
}

/** AD_UNIT implicitly adds APP; include every dimension that is actually present in the rows. */
function effectiveDimensions(requested: string[], rows: ReportRow[]): string[] {
  const dims = [...requested];
  const extra = new Set<string>();
  for (const row of rows.slice(0, 50)) for (const d of Object.keys(row.dimensions)) extra.add(d);
  for (const d of extra) if (!dims.includes(d)) dims.unshift(d);
  return dims;
}

interface ReportToolConfig {
  kind: ReportKind;
  name: string;
  title: string;
  description: string;
  dimensions: readonly [string, ...string[]];
  metrics: readonly [string, ...string[]];
  defaultMetrics: string[];
  supportsCurrency: boolean;
}

function registerReportTool(server: McpServer, service: AdMobService, cfg: ReportToolConfig): void {
  const dimEnum = z.enum(cfg.dimensions);
  const metricEnum = z.enum(cfg.metrics);
  const fieldEnum = z.enum([...cfg.dimensions, ...cfg.metrics] as [string, ...string[]]);

  const inputSchema = z.object({
    account_id: accountIdSchema,
    date_range: dateRangeSchema,
    dimensions: z
      .array(dimEnum)
      .default([])
      .describe("Row breakdown. Empty = one total row. At most one of DATE / MONTH / WEEK."),
    metrics: z
      .array(metricEnum)
      .min(1)
      .default(cfg.defaultMetrics)
      .describe(`Metrics to return. Default: ${cfg.defaultMetrics.join(", ")}.`),
    filters: z
      .array(z.object({ dimension: dimEnum, values: z.array(z.string()).min(1) }))
      .optional()
      .describe(
        "Keep only rows whose dimension matches any of the values, e.g. [{dimension: 'COUNTRY', values: ['US','DE']}]. Use IDs for APP / AD_UNIT (see list_apps, list_ad_units).",
      ),
    sort: z
      .array(
        z.object({
          field: fieldEnum,
          order: z.enum(["ASCENDING", "DESCENDING"]).default("DESCENDING"),
        }),
      )
      .optional()
      .describe(
        "Sort order; field must be a requested dimension or metric. Default: by time, else first metric desc.",
      ),
    max_rows: z
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(50)
      .describe("Rows to show in the response (totals always cover all rows)."),
    ...(cfg.supportsCurrency
      ? {
          currency: z
            .string()
            .regex(/^[A-Za-z]{3}$/)
            .optional()
            .describe(
              "ISO 4217 currency for money metrics, e.g. USD. Defaults to the account currency.",
            ),
        }
      : {}),
    include_ids: z
      .boolean()
      .default(false)
      .describe("Show IDs next to names (e.g. app and ad unit IDs) in the table."),
    save_csv_path: z
      .string()
      .optional()
      .describe(
        "If set, also write ALL rows as CSV to this file path (relative to the server's working directory).",
      ),
  });

  server.registerTool(
    cfg.name,
    {
      title: cfg.title,
      description: cfg.description,
      inputSchema,
      outputSchema: reportOutputSchema,
      annotations: READ_ONLY,
    },
    async (args) =>
      safely(async () => {
        const account = await service.account(args.account_id);
        const today = service.today(account);
        const range = resolveDateRange(args.date_range ?? {}, today);
        const filters = args.filters?.length
          ? Object.fromEntries(args.filters.map((f) => [f.dimension, f.values]))
          : undefined;
        const request = {
          range,
          dimensions: args.dimensions,
          // Hidden component metrics make ratio totals exact; only requested metrics are shown.
          metrics: withComponentMetrics(args.metrics, cfg.metrics),
          filters,
          sort: args.sort,
          currency:
            "currency" in args ? (args.currency as string | undefined)?.toUpperCase() : undefined,
        };

        const report = await service.report(cfg.kind, account, request);
        const rows = sortRows(report.rows, request);
        const totals = totalsFor(rows, args.metrics);
        const dims = effectiveDimensions(args.dimensions, rows);
        const shown = rows.slice(0, args.max_rows);
        const currency = report.currency ?? null;

        let csvPath: string | null = null;
        if (args.save_csv_path) {
          csvPath = resolve(args.save_csv_path);
          const flat = rows.map((r) => flatRow(r, dims, args.metrics));
          const headers = [...new Set(flat.flatMap((r) => Object.keys(r)))];
          await writeFile(
            csvPath,
            toCsv(
              headers,
              flat.map((r) => headers.map((h) => r[h] ?? null)),
            ),
            "utf8",
          );
        }

        const headers = [
          ...dims.map(dimensionHeader),
          ...args.metrics.map((m) => metricHeader(m, currency ?? undefined)),
        ];
        const numeric = new Set(args.metrics.map((_, i) => dims.length + i));
        const body = shown.map((r) => [
          ...dims.map((d) => dimensionCell(r.dimensions[d], args.include_ids)),
          ...args.metrics.map((m) => formatMetric(r.metrics[m], m)),
        ]);
        if (dims.length > 0 && rows.length > 1) {
          body.push([
            "**Total**",
            ...dims.slice(1).map(() => ""),
            ...args.metrics.map((m) => `**${formatMetric(totals[m], m)}**`),
          ]);
        }

        const lines = [
          `**${cfg.title}** · ${account.publisherId} · ${rangeText(range)}${report.timeZone ? ` (${report.timeZone})` : ""}${currency ? ` · ${currency}` : ""}`,
          rows.length > shown.length
            ? `${rows.length} rows; showing the first ${shown.length} (raise max_rows or use save_csv_path for all).`
            : `${rows.length} row(s).`,
          "",
          rows.length === 0
            ? "_No data for this range and filters._"
            : markdownTable(headers, body, numeric),
        ];
        const notes = [
          ...report.warnings.map((w) => `⚠️ ${w}`),
          freshnessNote(range, today, addDays(today, -1)),
          rows.length > 1 && args.metrics.some((m) => totals[m] === null)
            ? `No meaningful total for ${args.metrics
                .filter((m) => totals[m] === null)
                .map((m) => METRIC_INFO[m]?.label ?? m)
                .join(", ")} (shown as —).`
            : undefined,
          csvPath ? `CSV with all ${rows.length} rows saved to ${csvPath}` : undefined,
        ].filter(Boolean);
        if (notes.length > 0) lines.push("", ...(notes as string[]));

        return ok(lines.join("\n"), {
          report: cfg.kind,
          account_id: account.publisherId,
          start_date: range.start,
          end_date: range.end,
          currency,
          time_zone: report.timeZone ?? account.reportingTimeZone ?? null,
          row_count: rows.length,
          rows_shown: shown.length,
          totals,
          rows: shown.map((r) => flatRow(r, dims, args.metrics)),
          warnings: report.warnings,
          csv_path: csvPath,
        });
      }),
  );
}

export function registerReportTools(server: McpServer, service: AdMobService): void {
  registerReportTool(server, service, {
    kind: "network",
    name: "run_network_report",
    title: "AdMob Network report",
    description:
      "Runs an AdMob Network report: earnings and performance of ads served by the AdMob Network, broken down by any dimensions (date, app, ad unit, country, format, platform, versions…). Use for most revenue questions. Money is in currency units (not micros); eCPM = IMPRESSION_RPM.",
    dimensions: NETWORK_DIMENSIONS,
    metrics: NETWORK_METRICS,
    defaultMetrics: [
      "ESTIMATED_EARNINGS",
      "IMPRESSIONS",
      "IMPRESSION_RPM",
      "AD_REQUESTS",
      "MATCH_RATE",
    ],
    supportsCurrency: true,
  });

  registerReportTool(server, service, {
    kind: "mediation",
    name: "run_mediation_report",
    title: "AdMob Mediation report",
    description:
      "Runs an AdMob Mediation report: performance per ad source (network), ad source instance and mediation group, alongside app / ad unit / country breakdowns. Use to compare networks in your waterfall/bidding setup. OBSERVED_ECPM is the third-party network's estimated eCPM.",
    dimensions: MEDIATION_DIMENSIONS,
    metrics: MEDIATION_METRICS,
    defaultMetrics: [
      "ESTIMATED_EARNINGS",
      "IMPRESSIONS",
      "OBSERVED_ECPM",
      "AD_REQUESTS",
      "MATCH_RATE",
    ],
    supportsCurrency: true,
  });

  registerReportTool(server, service, {
    kind: "campaign",
    name: "run_campaign_report",
    title: "AdMob Campaign report",
    description:
      "Runs an AdMob Campaign report for house-ad / cross-promotion campaigns (impressions, clicks, installs, cost). Date range is limited to 30 days. Filtering and sorting are applied after fetching.",
    dimensions: CAMPAIGN_DIMENSIONS,
    metrics: CAMPAIGN_METRICS,
    defaultMetrics: ["IMPRESSIONS", "CLICKS", "CLICK_THROUGH_RATE", "INSTALLS"],
    supportsCurrency: false,
  });
}
