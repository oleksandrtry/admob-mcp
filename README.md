# admob-mcp

A **read-only** [Model Context Protocol](https://modelcontextprotocol.io) server for **Google AdMob**. It lets Claude Code, Claude Desktop, Cursor, VS Code or any MCP client pull your AdMob data and analyze it with you:

- revenue, eCPM, fill and CTR, broken down by app, ad unit, country, format, platform or version;
- mediation performance per ad network;
- period-over-period drivers;
- anomaly detection.

> "Why did revenue drop yesterday?" → `compare_periods` and `detect_anomalies` show that *Puzzle Quest* lost 48% of earnings, almost all of it volume (impressions −47%), not price (eCPM flat).

## Why this server

- **Read-only by design.** It requests only the `admob.readonly` and `admob.report` scopes, and every tool is annotated `readOnlyHint`.
- **Your credentials, your machine.** It uses your own OAuth client. The token is stored locally with `0600` permissions. There is no telemetry, and the only network calls go to Google.
- **Small and auditable.** Runtime dependencies are the official MCP SDK, `zod` and Google's `google-auth-library`. AdMob REST calls are a ~150-line `fetch` client.
- **Built for agents:**
  - human units (no micros);
  - date presets in the account time zone;
  - request validation with precise errors before calling the API;
  - correct totals for ratio metrics;
  - compact tables plus typed `structuredContent`;
  - CSV export for big reports.
- **Analytics, not just endpoints:** one-call earnings summary, period comparison ranked by contribution, and transparent anomaly detection.

## Quick start

**1. Create a Google OAuth client (once, ~10 min).** Follow **[docs/setup-google-cloud.md](docs/setup-google-cloud.md)**: create a project, enable the AdMob API, publish the consent screen, then create a *Desktop app* client and download its JSON.

**2. Sign in:**

```bash
npx -y admob-mcp auth --client-secret ./client_secret.json
npx -y admob-mcp doctor
```

**3. Connect your client.**

<details open>
<summary><b>Claude Code</b></summary>

```bash
claude mcp add admob --scope user -- npx -y admob-mcp
```

With several AdMob accounts, set a default:

```bash
claude mcp add admob --scope user --env ADMOB_ACCOUNT_ID=pub-1234567890123456 -- npx -y admob-mcp
```

</details>

<details>
<summary><b>Claude Desktop</b></summary>

Add this to `claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "admob": {
      "command": "npx",
      "args": ["-y", "admob-mcp"]
    }
  }
}
```

</details>

<details>
<summary><b>Cursor</b></summary>

Add this to `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "admob": { "command": "npx", "args": ["-y", "admob-mcp"] }
  }
}
```

</details>

<details>
<summary><b>VS Code (GitHub Copilot)</b></summary>

Add this to `.vscode/mcp.json`, or run *MCP: Add Server*:

```json
{
  "servers": {
    "admob": { "type": "stdio", "command": "npx", "args": ["-y", "admob-mcp"] }
  }
}
```

</details>

<details>
<summary><b>Other clients</b></summary>

Any stdio MCP client works. The command is `npx -y admob-mcp`, with optional environment variables from the [configuration](#configuration) table.

</details>

Then ask things like:

- *"How did my apps do last week?"*
- *"Compare this month with the same period last year by country."*
- *"Did anything break in the last 3 days?"*
- *"Which mediation network has the best eCPM for interstitials?"*
- *"Export daily earnings per ad unit for September to september.csv."*

## Tools

| Tool | Purpose |
|---|---|
| `list_accounts` | Publisher accounts, currency, time zone |
| `list_apps` | Apps with IDs, platform, store ID, approval state |
| `list_ad_units` | Ad units with IDs, app, format |
| `list_ad_sources` | Mediation ad sources (networks) |
| `run_network_report` | Flexible AdMob Network report: any dimensions, metrics, filters, sort, CSV export |
| `run_mediation_report` | Mediation report by ad source, instance, mediation group… |
| `run_campaign_report` | House-ad / cross-promo campaign report (≤ 30 days) |
| `get_earnings_summary` | KPIs, daily trend and top contributors in one call |
| `compare_periods` | Period vs baseline, groups ranked by contribution to the change, volume vs price |
| `detect_anomalies` | Recent days vs baseline median, flags drops and spikes per app, country… |

**Prompts** (slash commands in Claude Code: `/mcp__admob__…`): `weekly_revenue_review`, `investigate_revenue_drop`, `mediation_performance_audit`, `country_breakdown`.

See **[docs/tools.md](docs/tools.md)** for parameters, units and the exact anomaly method.

## Configuration

| Variable | Purpose |
|---|---|
| `ADMOB_ACCOUNT_ID` | Default publisher ID (`pub-…`) when the Google user has several accounts |
| `ADMOB_CURRENCY` | Default report currency (ISO 4217), e.g. `USD`. Defaults to the account currency |
| `ADMOB_CLIENT_ID`, `ADMOB_CLIENT_SECRET`, `ADMOB_REFRESH_TOKEN` | Use these instead of the saved credentials file (CI, containers) |
| `ADMOB_CONFIG_DIR` | Directory holding `credentials.json` (default `~/.config/admob-mcp`, `%APPDATA%\admob-mcp` on Windows) |

Credentials are looked up in this order:

1. The environment variables above.
2. `credentials.json`.
3. Google Application Default Credentials.

### CLI

```text
admob-mcp                 Start the MCP server on stdio
admob-mcp auth            Sign in with Google (--client-secret <file>, --no-browser)
admob-mcp doctor          Check credentials and API access
admob-mcp logout          Delete saved credentials
```

## Security and privacy

- **Scopes:** `admob.readonly` and `admob.report` only. The server cannot change apps, ad units or mediation, and it never touches payments.
- **Local token storage:** the refresh token lives in `credentials.json` (mode `0600`, directory `0700`) in Google's `authorized_user` format.
- **No telemetry:** the server makes no network calls other than `oauth2.googleapis.com` and `admob.googleapis.com`.
- **File writes:** the server writes files only when you ask a report tool for `save_csv_path`.
- **Revoking access:** run `admob-mcp logout`, then remove the app at <https://myaccount.google.com/permissions>.

## Troubleshooting

See **[docs/troubleshooting.md](docs/troubleshooting.md)**. Most issues are an expired Testing-mode token (publish the consent screen) or the AdMob API not being enabled in the client's project.

## Development

The project needs Node.js ≥ 20.

```bash
npm install
npm run build        # compile to dist/
npm test             # unit tests (vitest)
npm run typecheck
npm run lint
```

Run your local build in Claude Code:

```bash
claude mcp add admob-dev --scope user -- node /absolute/path/to/admob-mcp/dist/index.js
```

You can also inspect it with the MCP Inspector:

```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

## License

[MIT](LICENSE)

*Not affiliated with Google. AdMob is a trademark of Google LLC.*
