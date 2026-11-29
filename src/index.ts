#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { sep } from "node:path";
import { parseArgs } from "node:util";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { AdMobClient } from "./admob/client.js";
import { addDays } from "./admob/dates.js";
import { totalsFor } from "./admob/reports.js";
import { lazyAuth, resolveAuth } from "./auth/credentials.js";
import { readClientSecretFile, runLogin } from "./auth/login.js";
import {
  credentialsPath,
  defaultConfigDir,
  deleteStoredCredentials,
  readStoredCredentials,
  writeStoredCredentials,
} from "./auth/store.js";
import { readEnv, VERSION } from "./config.js";
import { formatError } from "./errors.js";
import { formatMetric } from "./format/table.js";
import { createServer } from "./server.js";
import { AdMobService } from "./service.js";

const HELP = `admob-mcp ${VERSION} — read-only MCP server for Google AdMob

Usage:
  admob-mcp                         Start the MCP server on stdio (what MCP clients run)
  admob-mcp auth [options]          Sign in with Google and save credentials
      --client-secret <file>        OAuth client JSON downloaded from Google Cloud
                                    (or set ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET)
      --no-browser                  Print the sign-in URL instead of opening a browser
  admob-mcp doctor                  Check credentials and API access
  admob-mcp logout                  Delete saved credentials
  admob-mcp --version | --help

Environment:
  ADMOB_ACCOUNT_ID       Default publisher ID (pub-…) when you have several accounts
  ADMOB_CURRENCY         Default report currency (ISO 4217), e.g. USD
  ADMOB_CLIENT_ID, ADMOB_CLIENT_SECRET, ADMOB_REFRESH_TOKEN
                         Use these credentials instead of the saved file
  ADMOB_CONFIG_DIR       Where credentials.json is stored (default: ~/.config/admob-mcp)

Docs: https://github.com/oleksandrtry/admob-mcp`;

const out = (line = "") => process.stderr.write(`${line}\n`);

function paths() {
  const env = readEnv();
  const configDir = env.configDir ?? defaultConfigDir();
  return { env, configDir, file: credentialsPath(configDir) };
}

async function serve(): Promise<void> {
  const { env, file } = paths();
  const tokens = lazyAuth(() => resolveAuth({ env, credentialsFile: file }));
  const service = new AdMobService({
    api: new AdMobClient({ tokens }),
    defaultAccountId: env.accountId,
    defaultCurrency: env.currency,
  });
  serveStdio(() => createServer(service), {
    onerror: (err) => out(`[admob-mcp] ${err.message}`),
  });
}

async function auth(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      "client-secret": { type: "string" },
      "no-browser": { type: "boolean", default: false },
    },
  });
  const { env, file } = paths();

  let client: { clientId: string; clientSecret: string } | undefined;
  if (values["client-secret"]) {
    client = await readClientSecretFile(values["client-secret"]);
  } else if (env.clientId && env.clientSecret) {
    client = { clientId: env.clientId, clientSecret: env.clientSecret };
  } else {
    const existing = await readStoredCredentials(file).catch(() => undefined);
    if (existing) client = { clientId: existing.client_id, clientSecret: existing.client_secret };
  }
  if (!client) {
    out("No OAuth client found. Create a Desktop OAuth client in Google Cloud and pass its JSON:");
    out("");
    out("  admob-mcp auth --client-secret ./client_secret.json");
    out("");
    out(
      "Step-by-step guide: https://github.com/oleksandrtry/admob-mcp/blob/main/docs/setup-google-cloud.md",
    );
    process.exitCode = 1;
    return;
  }

  const creds = await runLogin({ ...client, open: !values["no-browser"] });
  await writeStoredCredentials(file, creds);
  out(`✔ Saved credentials to ${file} (readable only by you).`);
  out("");
  out("Next: run `admob-mcp doctor` to verify access.");
}

/** How MCP clients should launch this server: via GitHub npx if run via npx, else this file. */
function launchCommand(): string {
  const entry = process.argv[1] ? realpathSync(process.argv[1]) : "";
  if (!entry || entry.includes(`${sep}_npx${sep}`)) {
    return "npx -y github:oleksandrtry/admob-mcp";
  }
  return `node ${/\s/.test(entry) ? `"${entry}"` : entry}`;
}

async function doctor(): Promise<void> {
  const { env, file } = paths();
  let failed = false;
  const step = (okay: boolean, text: string) => {
    out(`${okay ? "✔" : "✖"} ${text}`);
    if (!okay) failed = true;
  };

  out(`admob-mcp ${VERSION} · Node ${process.versions.node}`);
  try {
    const resolved = await resolveAuth({ env, credentialsFile: file });
    step(true, `Credentials: ${resolved.source} (${resolved.detail})`);
    await resolved.tokens.getAccessToken();
    step(true, "Access token obtained");

    const service = new AdMobService({
      api: new AdMobClient({ tokens: resolved.tokens }),
      defaultAccountId: env.accountId,
      defaultCurrency: env.currency,
    });
    const accounts = await service.accounts();
    step(
      accounts.length > 0,
      `AdMob accounts: ${accounts.map((a) => a.publisherId).join(", ") || "none"}`,
    );

    for (const account of accounts) {
      const yesterday = addDays(service.today(account), -1);
      const report = await service.report("network", account, {
        range: { start: yesterday, end: yesterday },
        dimensions: [],
        metrics: ["ESTIMATED_EARNINGS", "IMPRESSIONS"],
      });
      const totals = totalsFor(report.rows, ["ESTIMATED_EARNINGS", "IMPRESSIONS"]);
      step(
        true,
        `${account.publisherId}: yesterday (${yesterday}) earned ${formatMetric(totals.ESTIMATED_EARNINGS, "ESTIMATED_EARNINGS")} ${report.currency ?? account.currencyCode} from ${formatMetric(totals.IMPRESSIONS, "IMPRESSIONS")} impressions`,
      );
    }
    if (accounts.length > 1 && !env.accountId) {
      out(
        "  Tip: set ADMOB_ACCOUNT_ID to pick a default account, or pass account_id in each call.",
      );
    }
  } catch (err) {
    step(false, formatError(err));
  }

  out("");
  if (failed) {
    out("Some checks failed. See docs/troubleshooting.md.");
    process.exitCode = 1;
    return;
  }
  out("All good. Add the server to Claude Code with:");
  out("");
  out(`  claude mcp add admob --scope user -- ${launchCommand()}`);
}

async function logout(): Promise<void> {
  const { file } = paths();
  const removed = await deleteStoredCredentials(file);
  out(removed ? `✔ Deleted ${file}` : `Nothing to delete (${file} does not exist).`);
  out("To also revoke access, remove the app at https://myaccount.google.com/permissions");
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case undefined:
    case "serve":
      return serve();
    case "auth":
    case "login":
      return auth(rest);
    case "doctor":
      return doctor();
    case "logout":
      return logout();
    case "--version":
    case "-v":
      process.stdout.write(`${VERSION}\n`);
      return;
    case "--help":
    case "-h":
    case "help":
      out(HELP);
      return;
    default:
      out(`Unknown command: ${command}\n`);
      out(HELP);
      process.exitCode = 1;
  }
}

main().catch((err) => {
  out(formatError(err));
  process.exitCode = 1;
});
