import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { markdownTable } from "../format/table.js";
import type { AdMobService } from "../service.js";
import { accountIdSchema, ok, READ_ONLY, safely } from "./common.js";

function appName(app: {
  manualAppInfo?: { displayName?: string };
  linkedAppInfo?: { displayName?: string };
}) {
  return app.linkedAppInfo?.displayName ?? app.manualAppInfo?.displayName ?? "(unnamed)";
}

export function registerInventoryTools(server: McpServer, service: AdMobService): void {
  server.registerTool(
    "list_accounts",
    {
      title: "List AdMob accounts",
      description:
        "Lists the AdMob publisher accounts the signed-in Google user can access, with their currency and reporting time zone. Call this first if you are unsure which account_id to use.",
      inputSchema: z.object({}),
      outputSchema: z.object({
        accounts: z.array(
          z.object({ publisher_id: z.string(), currency: z.string(), time_zone: z.string() }),
        ),
      }),
      annotations: READ_ONLY,
    },
    async () =>
      safely(async () => {
        const accounts = await service.accounts();
        const rows = accounts.map((a) => [a.publisherId, a.currencyCode, a.reportingTimeZone]);
        const text =
          accounts.length === 0
            ? "No AdMob accounts are accessible to the signed-in user."
            : markdownTable(["Publisher ID", "Currency", "Time zone"], rows);
        return ok(text, {
          accounts: accounts.map((a) => ({
            publisher_id: a.publisherId,
            currency: a.currencyCode,
            time_zone: a.reportingTimeZone,
          })),
        });
      }),
  );

  server.registerTool(
    "list_apps",
    {
      title: "List apps",
      description:
        "Lists apps in an AdMob account with their app IDs (ca-app-pub-…~…), platform, store ID and approval state. App IDs can be used as APP filter values in reports.",
      inputSchema: z.object({
        account_id: accountIdSchema,
        platform: z.enum(["ANDROID", "IOS"]).optional().describe("Only apps on this platform."),
        search: z
          .string()
          .optional()
          .describe("Case-insensitive substring match on the app name or store ID."),
      }),
      outputSchema: z.object({
        account_id: z.string(),
        apps: z.array(
          z.object({
            app_id: z.string(),
            name: z.string(),
            platform: z.string().nullable(),
            store_id: z.string().nullable(),
            approval_state: z.string().nullable(),
          }),
        ),
      }),
      annotations: READ_ONLY,
    },
    async ({ account_id, platform, search }) =>
      safely(async () => {
        const account = await service.account(account_id);
        const needle = search?.toLowerCase();
        const apps = (await service.apps(account))
          .filter((a) => !platform || a.platform === platform)
          .filter(
            (a) =>
              !needle ||
              appName(a).toLowerCase().includes(needle) ||
              (a.linkedAppInfo?.appStoreId ?? "").toLowerCase().includes(needle),
          )
          .map((a) => ({
            app_id: a.appId,
            name: appName(a),
            platform: a.platform ?? null,
            store_id: a.linkedAppInfo?.appStoreId ?? null,
            approval_state: a.appApprovalState ?? null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        const text =
          apps.length === 0
            ? `No apps found in ${account.publisherId}.`
            : `${apps.length} app(s) in ${account.publisherId}:\n\n${markdownTable(
                ["App", "App ID", "Platform", "Store ID", "Approval"],
                apps.map((a) => [
                  a.name,
                  a.app_id,
                  a.platform ?? "—",
                  a.store_id ?? "—",
                  a.approval_state ?? "—",
                ]),
              )}`;
        return ok(text, { account_id: account.publisherId, apps });
      }),
  );

  server.registerTool(
    "list_ad_units",
    {
      title: "List ad units",
      description:
        "Lists ad units (ca-app-pub-…/…) with their app and format. Ad unit IDs can be used as AD_UNIT filter values in reports.",
      inputSchema: z.object({
        account_id: accountIdSchema,
        app_id: z.string().optional().describe("Only ad units of this app (ca-app-pub-…~…)."),
        format: z
          .string()
          .optional()
          .describe(
            "Only this ad format, e.g. BANNER, INTERSTITIAL, REWARDED, REWARDED_INTERSTITIAL, NATIVE, APP_OPEN.",
          ),
      }),
      outputSchema: z.object({
        account_id: z.string(),
        ad_units: z.array(
          z.object({
            ad_unit_id: z.string(),
            name: z.string(),
            app_id: z.string(),
            app_name: z.string().nullable(),
            format: z.string().nullable(),
          }),
        ),
      }),
      annotations: READ_ONLY,
    },
    async ({ account_id, app_id, format }) =>
      safely(async () => {
        const account = await service.account(account_id);
        const [units, apps] = await Promise.all([service.adUnits(account), service.apps(account)]);
        const names = new Map(apps.map((a) => [a.appId, appName(a)]));
        const adUnits = units
          .filter((u) => !app_id || u.appId === app_id)
          .filter((u) => !format || u.adFormat?.toUpperCase() === format.toUpperCase())
          .map((u) => ({
            ad_unit_id: u.adUnitId,
            name: u.displayName ?? "(unnamed)",
            app_id: u.appId,
            app_name: names.get(u.appId) ?? null,
            format: u.adFormat ?? null,
          }))
          .sort(
            (a, b) =>
              (a.app_name ?? "").localeCompare(b.app_name ?? "") || a.name.localeCompare(b.name),
          );
        const text =
          adUnits.length === 0
            ? `No ad units found in ${account.publisherId}.`
            : `${adUnits.length} ad unit(s) in ${account.publisherId}:\n\n${markdownTable(
                ["Ad unit", "Ad unit ID", "App", "Format"],
                adUnits.map((u) => [u.name, u.ad_unit_id, u.app_name ?? u.app_id, u.format ?? "—"]),
              )}`;
        return ok(text, { account_id: account.publisherId, ad_units: adUnits });
      }),
  );

  server.registerTool(
    "list_ad_sources",
    {
      title: "List mediation ad sources",
      description:
        "Lists the mediation ad sources (ad networks) available to the account, e.g. AdMob Network, Meta Audience Network. IDs match the AD_SOURCE dimension of mediation reports.",
      inputSchema: z.object({ account_id: accountIdSchema }),
      outputSchema: z.object({
        account_id: z.string(),
        ad_sources: z.array(z.object({ ad_source_id: z.string(), title: z.string() })),
      }),
      annotations: READ_ONLY,
    },
    async ({ account_id }) =>
      safely(async () => {
        const account = await service.account(account_id);
        const sources = (await service.adSources(account))
          .map((s) => ({ ad_source_id: s.adSourceId, title: s.title }))
          .sort((a, b) => a.title.localeCompare(b.title));
        const text =
          sources.length === 0
            ? "No ad sources returned."
            : markdownTable(
                ["Ad source", "Ad source ID"],
                sources.map((s) => [s.title, s.ad_source_id]),
              );
        return ok(text, { account_id: account.publisherId, ad_sources: sources });
      }),
  );
}
