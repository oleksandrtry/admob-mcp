import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  addDays,
  type DateRange,
  previousPeriod,
  rangeLength,
  resolveDateRange,
  samePeriodLastYear,
} from "../admob/dates.js";
import type { ReportRow } from "../admob/reports.js";
import {
  ANOMALY_METRICS,
  type AnomalyMetric,
  DEFAULT_MIN_BASELINE,
  detectAnomalies,
} from "../analytics/anomalies.js";
import { comparePeriods, type RankMetric } from "../analytics/compare.js";
import {
  groupBy,
  KPI_SOURCE_METRICS,
  type Kpis,
  kpisFrom,
  pctChange,
  sumMetrics,
} from "../analytics/summary.js";
import { InputError } from "../errors.js";
import {
  dimensionCell,
  dimensionHeader,
  formatChange,
  formatMetric,
  markdownTable,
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

const GROUP_DIMENSIONS = ["APP", "AD_UNIT", "COUNTRY", "FORMAT", "PLATFORM"] as const;
const COMPARE_DIMENSIONS = [
  ...GROUP_DIMENSIONS,
  "APP_VERSION_NAME",
  "GMA_SDK_VERSION",
  "MOBILE_OS_VERSION",
  "SERVING_RESTRICTION",
] as const;

const kpiSchema = z.object({
  earnings: z.number(),
  impressions: z.number(),
  requests: z.number(),
  matched_requests: z.number(),
  clicks: z.number(),
  ecpm: z.number().nullable(),
  match_rate: z.number().nullable(),
  show_rate: z.number().nullable(),
  ctr: z.number().nullable(),
});

function kpiJson(k: Kpis): z.infer<typeof kpiSchema> {
  return {
    earnings: round(k.earnings),
    impressions: k.impressions,
    requests: k.requests,
    matched_requests: k.matchedRequests,
    clicks: k.clicks,
    ecpm: k.ecpm === null ? null : round(k.ecpm),
    match_rate: k.matchRate,
    show_rate: k.showRate,
    ctr: k.ctr,
  };
}

function round(n: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function pctOrNull(n: number | null): number | null {
  return n === null || !Number.isFinite(n) ? null : round(n);
}

const KPI_ROWS: Array<{
  label: (cur: string) => string;
  get: (k: Kpis) => number | null;
  metric: string;
}> = [
  { label: (c) => `Earnings (${c})`, get: (k) => k.earnings, metric: "ESTIMATED_EARNINGS" },
  { label: () => "Impressions", get: (k) => k.impressions, metric: "IMPRESSIONS" },
  { label: (c) => `eCPM (${c})`, get: (k) => k.ecpm, metric: "IMPRESSION_RPM" },
  { label: () => "Ad requests", get: (k) => k.requests, metric: "AD_REQUESTS" },
  { label: () => "Match rate", get: (k) => k.matchRate, metric: "MATCH_RATE" },
  { label: () => "Show rate", get: (k) => k.showRate, metric: "SHOW_RATE" },
  { label: () => "Clicks", get: (k) => k.clicks, metric: "CLICKS" },
  { label: () => "CTR", get: (k) => k.ctr, metric: "IMPRESSION_CTR" },
];

async function fetchKpiRows(
  service: AdMobService,
  account: Awaited<ReturnType<AdMobService["account"]>>,
  range: DateRange,
  dimensions: string[],
): Promise<{ rows: ReportRow[]; currency: string; warnings: string[] }> {
  const report = await service.report("network", account, {
    range,
    dimensions,
    metrics: [...KPI_SOURCE_METRICS],
  });
  return {
    rows: report.rows,
    currency: report.currency ?? account.currencyCode,
    warnings: report.warnings,
  };
}

export function registerAnalyticsTools(server: McpServer, service: AdMobService): void {
  // ── get_earnings_summary ────────────────────────────────────────────────
  server.registerTool(
    "get_earnings_summary",
    {
      title: "Earnings summary",
      description:
        "One-call overview of AdMob Network performance for a period: KPI totals (earnings, impressions, eCPM, requests, match rate, show rate, CTR), a daily (or weekly, for ranges over 35 days) trend, and the top contributors by app, ad unit, country, format or platform. Best starting point for 'how are we doing?' questions.",
      inputSchema: z.object({
        account_id: accountIdSchema,
        date_range: dateRangeSchema,
        group_by: z
          .enum(GROUP_DIMENSIONS)
          .default("APP")
          .describe("Breakdown for the top-contributors table."),
        top_n: z.number().int().min(1).max(100).default(10),
      }),
      outputSchema: z.object({
        account_id: z.string(),
        start_date: z.string(),
        end_date: z.string(),
        currency: z.string(),
        totals: kpiSchema,
        trend: z.array(
          z.object({
            period: z.string(),
            earnings: z.number(),
            impressions: z.number(),
            ecpm: z.number().nullable(),
          }),
        ),
        top: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            share: z.number().nullable(),
            kpis: kpiSchema,
          }),
        ),
        others: kpiSchema.nullable(),
        warnings: z.array(z.string()),
      }),
      annotations: READ_ONLY,
    },
    async ({ account_id, date_range, group_by, top_n }) =>
      safely(async () => {
        const account = await service.account(account_id);
        const today = service.today(account);
        const range = resolveDateRange(date_range ?? {}, today);
        const timeDim = rangeLength(range) > 35 ? "WEEK" : "DATE";
        const { rows, currency, warnings } = await fetchKpiRows(service, account, range, [
          timeDim,
          group_by,
        ]);

        const totals = kpisFrom(sumMetrics(rows));
        const trend = [...groupBy(rows, timeDim).values()]
          .sort((a, b) => a.key.localeCompare(b.key))
          .map((g) => ({ period: g.key, k: kpisFrom(g.metrics) }));
        const groups = [...groupBy(rows, group_by).values()]
          .map((g) => ({ g, k: kpisFrom(g.metrics) }))
          .sort((a, b) => b.k.earnings - a.k.earnings);
        const top = groups.slice(0, top_n);
        const rest = groups.slice(top_n);
        const others =
          rest.length > 0
            ? kpisFrom(sumMetrics(rest.map((r) => ({ dimensions: {}, metrics: r.g.metrics }))))
            : null;
        const share = (k: Kpis) => (totals.earnings > 0 ? k.earnings / totals.earnings : null);

        const kpiTable = markdownTable(
          ["Metric", "Value"],
          KPI_ROWS.map((r) => [r.label(currency), formatMetric(r.get(totals), r.metric)]),
          new Set([1]),
        );
        const trendTable = markdownTable(
          [
            timeDim === "DATE" ? "Date" : "Week of",
            `Earnings (${currency})`,
            "Impressions",
            `eCPM (${currency})`,
          ],
          trend.map((t) => [
            t.period,
            formatMetric(t.k.earnings, "ESTIMATED_EARNINGS"),
            formatMetric(t.k.impressions, "IMPRESSIONS"),
            formatMetric(t.k.ecpm, "IMPRESSION_RPM"),
          ]),
          new Set([1, 2, 3]),
        );
        const topRows = top.map(({ g, k }) => [
          dimensionCell(g.value, false),
          formatMetric(k.earnings, "ESTIMATED_EARNINGS"),
          formatChange(share(k)).replace("+", ""),
          formatMetric(k.impressions, "IMPRESSIONS"),
          formatMetric(k.ecpm, "IMPRESSION_RPM"),
          formatMetric(k.matchRate, "MATCH_RATE"),
        ]);
        if (others) {
          topRows.push([
            `Other (${rest.length})`,
            formatMetric(others.earnings, "ESTIMATED_EARNINGS"),
            formatChange(share(others)).replace("+", ""),
            formatMetric(others.impressions, "IMPRESSIONS"),
            formatMetric(others.ecpm, "IMPRESSION_RPM"),
            formatMetric(others.matchRate, "MATCH_RATE"),
          ]);
        }
        const topTable = markdownTable(
          [
            dimensionHeader(group_by),
            `Earnings (${currency})`,
            "Share",
            "Impressions",
            "eCPM",
            "Match rate",
          ],
          topRows,
          new Set([1, 2, 3, 4, 5]),
        );

        const notes = [
          ...warnings.map((w) => `⚠️ ${w}`),
          freshnessNote(range, today, addDays(today, -1)),
        ].filter(Boolean);
        const text = [
          `**Earnings summary** · ${account.publisherId} · ${rangeText(range)} (${rangeLength(range)} days, ${account.reportingTimeZone})`,
          "",
          kpiTable,
          "",
          `**Trend (${timeDim === "DATE" ? "daily" : "weekly"})**`,
          "",
          trend.length ? trendTable : "_No data._",
          "",
          `**Top ${top.length} by earnings — ${dimensionHeader(group_by)}**`,
          "",
          top.length ? topTable : "_No data._",
          ...(notes.length ? ["", ...(notes as string[])] : []),
        ].join("\n");

        return ok(text, {
          account_id: account.publisherId,
          start_date: range.start,
          end_date: range.end,
          currency,
          totals: kpiJson(totals),
          trend: trend.map((t) => ({
            period: t.period,
            earnings: round(t.k.earnings),
            impressions: t.k.impressions,
            ecpm: t.k.ecpm === null ? null : round(t.k.ecpm),
          })),
          top: top.map(({ g, k }) => ({
            id: g.key,
            name: g.value.label ?? g.value.value,
            share: pctOrNull(share(k)),
            kpis: kpiJson(k),
          })),
          others: others ? kpiJson(others) : null,
          warnings,
        });
      }),
  );

  // ── compare_periods ────────────────────────────────────────────────────
  server.registerTool(
    "compare_periods",
    {
      title: "Compare two periods",
      description:
        "Compares AdMob Network KPIs between a period and a baseline (previous period, same period last year, or custom), overall and per app / ad unit / country / format / platform / version. Rows are ranked by their absolute contribution to the change, and show whether it came from volume (impressions) or price (eCPM). Use for 'why did revenue change?'.",
      inputSchema: z.object({
        account_id: accountIdSchema,
        date_range: dateRangeSchema.describe("Current period. Defaults to last_7_days."),
        baseline: z
          .enum(["previous_period", "same_period_last_year", "custom"])
          .default("previous_period")
          .describe("previous_period = the same number of days immediately before."),
        baseline_start_date: z.string().optional().describe("YYYY-MM-DD, for baseline=custom."),
        baseline_end_date: z.string().optional().describe("YYYY-MM-DD, for baseline=custom."),
        dimension: z.enum(COMPARE_DIMENSIONS).default("APP"),
        rank_by: z.enum(["earnings", "impressions", "requests", "clicks"]).default("earnings"),
        top_n: z.number().int().min(1).max(100).default(10),
      }),
      outputSchema: z.object({
        account_id: z.string(),
        currency: z.string(),
        current: z.object({ start_date: z.string(), end_date: z.string(), kpis: kpiSchema }),
        baseline: z.object({ start_date: z.string(), end_date: z.string(), kpis: kpiSchema }),
        groups: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            current: kpiSchema,
            baseline: kpiSchema,
            delta: z.number(),
            pct: z.number().nullable(),
            share_of_change: z.number().nullable(),
          }),
        ),
        total_groups: z.number(),
        warnings: z.array(z.string()),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      safely(async () => {
        const account = await service.account(args.account_id);
        const today = service.today(account);
        const current = resolveDateRange(args.date_range ?? {}, today);
        let base: DateRange;
        if (args.baseline === "custom") {
          if (!args.baseline_start_date || !args.baseline_end_date) {
            throw new InputError(
              "baseline=custom requires baseline_start_date and baseline_end_date.",
            );
          }
          base = resolveDateRange(
            { start_date: args.baseline_start_date, end_date: args.baseline_end_date },
            today,
          );
        } else {
          base =
            args.baseline === "previous_period"
              ? previousPeriod(current)
              : samePeriodLastYear(current);
        }

        const [cur, prev] = await Promise.all([
          fetchKpiRows(service, account, current, [args.dimension]),
          fetchKpiRows(service, account, base, [args.dimension]),
        ]);
        const rankBy = args.rank_by as RankMetric;
        const cmp = comparePeriods(cur.rows, prev.rows, args.dimension, rankBy);
        const currency = cur.currency;
        const rankMetric = {
          earnings: "ESTIMATED_EARNINGS",
          impressions: "IMPRESSIONS",
          requests: "AD_REQUESTS",
          clicks: "CLICKS",
        }[rankBy];

        const totalsTable = markdownTable(
          ["Metric", rangeText(current), rangeText(base), "Change"],
          KPI_ROWS.map((r) => [
            r.label(currency),
            formatMetric(r.get(cmp.current), r.metric),
            formatMetric(r.get(cmp.baseline), r.metric),
            formatChange(pctChange(r.get(cmp.current), r.get(cmp.baseline))),
          ]),
          new Set([1, 2, 3]),
        );
        const top = cmp.groups.slice(0, args.top_n);
        const groupTable = markdownTable(
          [
            dimensionHeader(args.dimension),
            "Current",
            "Baseline",
            "Δ",
            "Δ%",
            "Share of Δ",
            "Impr. Δ%",
            "eCPM Δ%",
          ],
          top.map((g) => [
            dimensionCell(g.value, false),
            formatMetric(g.current[rankBy], rankMetric),
            formatMetric(g.baseline[rankBy], rankMetric),
            `${g.delta > 0 ? "+" : ""}${formatMetric(g.delta, rankMetric)}`,
            formatChange(g.pct),
            g.shareOfChange === null ? "—" : `${(g.shareOfChange * 100).toFixed(0)}%`,
            formatChange(pctChange(g.current.impressions, g.baseline.impressions)),
            formatChange(pctChange(g.current.ecpm, g.baseline.ecpm)),
          ]),
          new Set([1, 2, 3, 4, 5, 6, 7]),
        );

        const warnings = [...new Set([...cur.warnings, ...prev.warnings])];
        const notes = [
          ...warnings.map((w) => `⚠️ ${w}`),
          rangeLength(current) !== rangeLength(base)
            ? `Periods have different lengths (${rangeLength(current)} vs ${rangeLength(base)} days); compare daily averages with care.`
            : undefined,
          freshnessNote(current, today, addDays(today, -1)),
        ].filter(Boolean);

        const text = [
          `**Period comparison** · ${account.publisherId} · ${rangeText(current)} vs ${rangeText(base)}`,
          "",
          totalsTable,
          "",
          `**Biggest changes by ${dimensionHeader(args.dimension)}** (ranked by |Δ ${rankBy}|; ${cmp.groups.length} total)`,
          "",
          top.length ? groupTable : "_No data._",
          ...(notes.length ? ["", ...(notes as string[])] : []),
        ].join("\n");

        return ok(text, {
          account_id: account.publisherId,
          currency,
          current: { start_date: current.start, end_date: current.end, kpis: kpiJson(cmp.current) },
          baseline: { start_date: base.start, end_date: base.end, kpis: kpiJson(cmp.baseline) },
          groups: top.map((g) => ({
            id: g.key,
            name: g.value.label ?? g.value.value,
            current: kpiJson(g.current),
            baseline: kpiJson(g.baseline),
            delta: round(g.delta),
            pct: pctOrNull(g.pct),
            share_of_change: pctOrNull(g.shareOfChange),
          })),
          total_groups: cmp.groups.length,
          warnings,
        });
      }),
  );

  // ── detect_anomalies ───────────────────────────────────────────────────
  server.registerTool(
    "detect_anomalies",
    {
      title: "Detect anomalies",
      description:
        "Finds apps / ad units / countries / formats / platforms whose recent daily performance deviates sharply from their own baseline. Method: mean of the last `recent_days` days vs the MEDIAN daily value of the preceding `baseline_days` days; flagged when the change is at least `threshold_pct`. Low-volume groups are skipped. Today is excluded by default because its data is incomplete.",
      inputSchema: z.object({
        account_id: accountIdSchema,
        metric: z.enum(ANOMALY_METRICS).default("earnings"),
        dimension: z.enum(GROUP_DIMENSIONS).default("APP"),
        recent_days: z.number().int().min(1).max(14).default(3),
        baseline_days: z.number().int().min(7).max(90).default(28),
        threshold_pct: z
          .number()
          .min(1)
          .max(1000)
          .default(30)
          .describe("Minimum |change| in percent to flag."),
        direction: z.enum(["drops", "spikes", "both"]).default("both"),
        min_baseline: z
          .number()
          .min(0)
          .optional()
          .describe(
            "Skip groups whose baseline daily median is below this. For eCPM it applies to impressions, for match_rate to requests. Defaults: earnings 1, impressions/requests 100, clicks 5, ecpm/match_rate 1000.",
          ),
        include_today: z.boolean().default(false),
      }),
      outputSchema: z.object({
        account_id: z.string(),
        currency: z.string(),
        metric: z.string(),
        dimension: z.string(),
        recent: z.object({ start_date: z.string(), end_date: z.string() }),
        baseline: z.object({ start_date: z.string(), end_date: z.string() }),
        total: z
          .object({
            baseline_median: z.number(),
            recent_mean: z.number(),
            pct: z.number().nullable(),
          })
          .nullable(),
        evaluated: z.number(),
        skipped_low_volume: z.number(),
        anomalies: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            baseline_median: z.number(),
            recent_mean: z.number(),
            pct: z.number().nullable(),
            impact: z.number().nullable(),
          }),
        ),
      }),
      annotations: READ_ONLY,
    },
    async (args) =>
      safely(async () => {
        const account = await service.account(args.account_id);
        const today = service.today(account);
        const recentEnd = args.include_today ? today : addDays(today, -1);
        const recent = { start: addDays(recentEnd, -(args.recent_days - 1)), end: recentEnd };
        const baselineEnd = addDays(recent.start, -1);
        const baseline = {
          start: addDays(baselineEnd, -(args.baseline_days - 1)),
          end: baselineEnd,
        };

        const { rows, currency } = await fetchKpiRows(
          service,
          account,
          { start: baseline.start, end: recent.end },
          ["DATE", args.dimension],
        );
        const metric = args.metric as AnomalyMetric;
        const result = detectAnomalies(rows, {
          metric,
          dimension: args.dimension,
          baseline,
          recent,
          threshold: args.threshold_pct / 100,
          direction: args.direction,
          minBaseline: args.min_baseline ?? DEFAULT_MIN_BASELINE[metric],
        });

        const metricKey = {
          earnings: "ESTIMATED_EARNINGS",
          impressions: "IMPRESSIONS",
          requests: "AD_REQUESTS",
          clicks: "CLICKS",
          ecpm: "IMPRESSION_RPM",
          match_rate: "MATCH_RATE",
        }[metric];
        const fmt = (v: number | null) => formatMetric(v, metricKey);

        const totalLine = result.total
          ? `Account total: ${fmt(result.total.recentMean)}/day recently vs ${fmt(result.total.baselineMedian)}/day baseline median (${formatChange(result.total.pct)}).`
          : "Account total: not enough data.";
        const table = markdownTable(
          [
            dimensionHeader(args.dimension),
            "Baseline median/day",
            "Recent mean/day",
            "Change",
            "Impact (window)",
          ],
          result.anomalies.map((a) => [
            dimensionCell(a.value, false),
            fmt(a.baselineMedian),
            fmt(a.recentMean),
            formatChange(a.pct),
            a.impact === null ? "—" : `${a.impact > 0 ? "+" : ""}${fmt(a.impact)}`,
          ]),
          new Set([1, 2, 3, 4]),
        );

        const text = [
          `**Anomalies in ${metric}${["earnings", "ecpm"].includes(metric) ? ` (${currency})` : ""} by ${dimensionHeader(args.dimension)}** · ${account.publisherId}`,
          `Recent ${rangeText(recent)} vs baseline ${rangeText(baseline)}; threshold ±${args.threshold_pct}% (${args.direction}).`,
          totalLine,
          "",
          result.anomalies.length
            ? table
            : `_No ${args.dimension.toLowerCase()} crossed the threshold._`,
          "",
          `Evaluated ${result.evaluated} group(s); ${result.skippedLowVolume} skipped as low-volume.`,
          ...(args.include_today
            ? ["Today's data is incomplete, so drops may be overstated."]
            : []),
        ].join("\n");

        return ok(text, {
          account_id: account.publisherId,
          currency,
          metric,
          dimension: args.dimension,
          recent: { start_date: recent.start, end_date: recent.end },
          baseline: { start_date: baseline.start, end_date: baseline.end },
          total: result.total
            ? {
                baseline_median: round(result.total.baselineMedian),
                recent_mean: round(result.total.recentMean),
                pct: pctOrNull(result.total.pct),
              }
            : null,
          evaluated: result.evaluated,
          skipped_low_volume: result.skippedLowVolume,
          anomalies: result.anomalies.map((a) => ({
            id: a.key,
            name: a.value.label ?? a.value.value,
            baseline_median: round(a.baselineMedian),
            recent_mean: round(a.recentMean),
            pct: pctOrNull(a.pct),
            impact: a.impact === null ? null : round(a.impact),
          })),
        });
      }),
  );
}
