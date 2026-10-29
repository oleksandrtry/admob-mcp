import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { name: string; version: string };

export const PACKAGE_NAME = pkg.name;
export const VERSION = pkg.version;

/**
 * OAuth scopes requested by this server. Both are read-only:
 * - admob.readonly: accounts, apps, ad units, ad sources and reports
 * - admob.report: reports (network, mediation, campaign)
 */
export const SCOPES = [
  "https://www.googleapis.com/auth/admob.readonly",
  "https://www.googleapis.com/auth/admob.report",
] as const;

export interface EnvConfig {
  /** Default publisher account, e.g. "pub-1234567890123456". */
  accountId?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  /** Overrides the directory that holds credentials.json. */
  configDir?: string;
  /** Default report currency (ISO 4217). Falls back to the account currency. */
  currency?: string;
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function readEnv(env: NodeJS.ProcessEnv = process.env): EnvConfig {
  return {
    accountId: clean(env.ADMOB_ACCOUNT_ID),
    clientId: clean(env.ADMOB_CLIENT_ID),
    clientSecret: clean(env.ADMOB_CLIENT_SECRET),
    refreshToken: clean(env.ADMOB_REFRESH_TOKEN),
    configDir: clean(env.ADMOB_CONFIG_DIR),
    currency: clean(env.ADMOB_CURRENCY)?.toUpperCase(),
  };
}
