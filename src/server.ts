import { McpServer } from "@modelcontextprotocol/server";
import { VERSION } from "./config.js";
import { registerPrompts } from "./prompts.js";
import type { AdMobService } from "./service.js";
import { registerAnalyticsTools } from "./tools/analytics.js";
import { registerInventoryTools } from "./tools/inventory.js";
import { registerReportTools } from "./tools/reports.js";

const INSTRUCTIONS = `Read-only access to Google AdMob.
- Start with get_earnings_summary for overviews, compare_periods for "why did it change", detect_anomalies for "what broke".
- Use run_network_report / run_mediation_report / run_campaign_report for custom breakdowns.
- Money values are already converted from micros to the account currency. Ratios (CTR, match rate) are fractions shown as %.
- Dates are in the account's reporting time zone; last_N_days presets exclude today. The last 1-2 days may still be updating.
- If a call fails with an authentication error, tell the user to run \`npx admob-mcp auth\` in a terminal.`;

export function createServer(service: AdMobService): McpServer {
  const server = new McpServer(
    { name: "admob-mcp", title: "AdMob", version: VERSION },
    { capabilities: { tools: {}, prompts: {} }, instructions: INSTRUCTIONS },
  );
  registerInventoryTools(server, service);
  registerReportTools(server, service);
  registerAnalyticsTools(server, service);
  registerPrompts(server);
  return server;
}
