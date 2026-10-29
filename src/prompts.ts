import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

function userMessage(text: string) {
  return { messages: [{ role: "user" as const, content: { type: "text" as const, text } }] };
}

const accountHint = (accountId?: string) =>
  accountId
    ? `Use AdMob account ${accountId}.`
    : "If there are several AdMob accounts, ask me which one to use.";

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "weekly_revenue_review",
    {
      title: "Weekly revenue review",
      description:
        "Review last week's AdMob revenue: KPIs, trend, top apps, week-over-week changes and anomalies.",
      argsSchema: z.object({ account_id: z.string().optional() }),
    },
    ({ account_id }) =>
      userMessage(
        [
          `Prepare a weekly AdMob revenue review. ${accountHint(account_id)}`,
          "",
          "Steps:",
          "1. get_earnings_summary for last_7_days grouped by APP.",
          "2. compare_periods for last_7_days vs previous_period by APP, then by COUNTRY.",
          "3. detect_anomalies (metric=earnings, dimension=APP, recent_days=3).",
          "",
          "Write the review as:",
          "- **Headline**: total earnings, change vs previous week, eCPM and impressions trend in one or two sentences.",
          "- **What moved**: the 3-5 biggest contributors to the change, each with whether it was volume (impressions) or price (eCPM).",
          "- **Watch list**: anomalies worth checking, or say there are none.",
          "- **Suggested actions**: concrete, prioritized, only if the data supports them.",
          "Use the account currency, round sensibly, and do not invent numbers that the tools did not return.",
        ].join("\n"),
      ),
  );

  server.registerPrompt(
    "investigate_revenue_drop",
    {
      title: "Investigate a revenue drop",
      description:
        "Drill down into why AdMob earnings dropped: which apps, countries, formats or versions, and whether volume or eCPM fell.",
      argsSchema: z.object({
        account_id: z.string().optional(),
        period: z
          .string()
          .optional()
          .describe(
            "Period to investigate, e.g. 'yesterday', 'last 3 days', '2026-10-01..2026-10-07'.",
          ),
      }),
    },
    ({ account_id, period }) =>
      userMessage(
        [
          `Investigate the AdMob revenue drop${period ? ` for ${period}` : " in the most recent days"}. ${accountHint(account_id)}`,
          "",
          "Work top-down and stop drilling once the cause is clear:",
          "1. compare_periods (previous_period) by APP to find which apps explain most of the drop.",
          "2. compare_periods by COUNTRY, FORMAT, then APP_VERSION_NAME / GMA_SDK_VERSION (a new release or SDK can break ads). For a single app, use run_network_report with an APP filter for both periods.",
          "3. Decompose each drop into requests → match rate → show rate → impressions → eCPM using run_network_report with DATE plus the relevant dimension and filters.",
          "4. If the app uses mediation, run_mediation_report by AD_SOURCE for the same periods to see whether a specific network fell off.",
          "",
          "Conclude with: the most likely cause(s) with supporting numbers, confidence level, what else to check outside AdMob (releases, store traffic, policy issues), and next steps.",
          "Note that the last 1-2 days of AdMob data can still be updating.",
        ].join("\n"),
      ),
  );

  server.registerPrompt(
    "mediation_performance_audit",
    {
      title: "Mediation performance audit",
      description:
        "Compare ad sources (networks) by earnings, eCPM, fill and latency to spot under-performers.",
      argsSchema: z.object({ account_id: z.string().optional(), app_id: z.string().optional() }),
    },
    ({ account_id, app_id }) =>
      userMessage(
        [
          `Audit my AdMob mediation performance${app_id ? ` for app ${app_id}` : ""}. ${accountHint(account_id)}`,
          "",
          "1. run_mediation_report for last_28_days with dimensions [AD_SOURCE] and metrics ESTIMATED_EARNINGS, IMPRESSIONS, OBSERVED_ECPM, AD_REQUESTS, MATCH_RATE, AD_LOAD_LATENCY" +
            (app_id ? `, filtered to APP=${app_id}.` : "."),
          "2. Repeat with dimensions [AD_SOURCE, FORMAT] to see which networks win per format.",
          "3. run_mediation_report with [DATE, AD_SOURCE] for the last 14 days to spot networks whose share is trending down.",
          "",
          "Report: a ranked table of ad sources, their share of earnings, eCPM, match rate and latency; networks that look underused or under-performing; and specific, cautious suggestions (e.g. review floors, check adapter versions). Mention that changes should be A/B tested.",
        ].join("\n"),
      ),
  );

  server.registerPrompt(
    "country_breakdown",
    {
      title: "Country breakdown",
      description: "Where the money comes from: earnings, eCPM and growth by country.",
      argsSchema: z.object({
        account_id: z.string().optional(),
        app_id: z.string().optional(),
      }),
    },
    ({ account_id, app_id }) =>
      userMessage(
        [
          `Break down my AdMob earnings by country${app_id ? ` for app ${app_id}` : ""}. ${accountHint(account_id)}`,
          "",
          "1. get_earnings_summary for last_28_days grouped by COUNTRY (top_n=15).",
          "2. compare_periods for last_28_days vs previous_period by COUNTRY.",
          "3. run_network_report with [COUNTRY, FORMAT] to see which formats monetize best in the top countries" +
            (app_id ? `, filtered to APP=${app_id}.` : "."),
          "",
          "Summarize: concentration (share of top 3/top 10 countries), highest-eCPM markets, fastest growing and declining countries, and format opportunities per region.",
        ].join("\n"),
      ),
  );
}
