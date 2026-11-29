# Troubleshooting

Run `admob-mcp doctor` first (or `node dist/index.js doctor` from a local clone). It checks every step and prints the exact error.

## "No AdMob credentials found"

You haven't signed in yet, or the server runs with a different `ADMOB_CONFIG_DIR` or `HOME` than your terminal. To fix it:

1. Run `admob-mcp auth --client-secret ./client_secret.json` (see [setup-google-cloud.md](setup-google-cloud.md)).
2. If your MCP client runs the server under another user or with a custom environment, set `ADMOB_CONFIG_DIR` in the server config to the folder that holds `credentials.json`.

## "Google rejected the saved credentials (invalid_grant)"

The refresh token expired or was revoked. Common causes:

- **The consent screen is in Testing mode.** Tokens expire after 7 days. Publish the app ("In production") as described in the setup guide, then run `admob-mcp auth` again.
- **You revoked access** at myaccount.google.com/permissions, or changed your Google password.
- **The token was unused for 6 months.**
- **There are more than 100 refresh tokens for the same client and user.** The oldest one gets revoked.

Run `admob-mcp auth` again in every case. It reuses the saved client, so you don't need the JSON file again.

## "Google did not return a refresh token"

Google only issues a refresh token on the first consent. Remove the app at <https://myaccount.google.com/permissions> and run `admob-mcp auth` again.

## 403 "AdMob API has not been used in project … or it is disabled"

Enable the AdMob API in the **same** project that owns your OAuth client: <https://console.cloud.google.com/apis/library/admob.googleapis.com>. It can take a few minutes to propagate.

## 403 "insufficient authentication scopes"

You unticked a permission on the consent screen. Run `admob-mcp auth` again and approve both AdMob permissions.

## 403 "The caller does not have permission"

The signed-in Google user has no access to that AdMob account. Two things to check:

- Run `list_accounts` and confirm the `account_id`.
- In AdMob → Settings → Users, confirm the user's role.

## "This app is blocked" when using gcloud

The default gcloud OAuth client isn't allowed to request AdMob scopes. Use `--client-id-file` with your own client (see setup guide), or use `admob-mcp auth`.

## "Google hasn't verified this app"

This is expected for your own, unverified OAuth client. Click **Advanced → Go to … (unsafe)**: you are granting access to your own Cloud project.

## 429 RESOURCE_EXHAUSTED

You hit an AdMob API quota limit. The limits are per Cloud project, about 900 report requests a minute, plus internal cost limits for very large reports. The server already retries with backoff. If it persists, narrow the date range, use fewer dimensions, or wait a minute.

## Numbers differ from the AdMob UI

- **Time zone.** Make sure you compare the same time zone. Reports use the account's reporting time zone.
- **Today and yesterday** are still being finalized and change for up to ~48h.
- **Network vs mediation.** The analytics tools use the Network report, which covers AdMob Network demand. Third-party mediation earnings appear in `run_mediation_report`.
- **Currency.** If you pass `currency` (or set `ADMOB_CURRENCY`) and it differs from the account currency, AdMob converts it and adds a warning.

## The server doesn't show up in Claude Code

- Run `claude mcp list` to see whether it is connected.
- Run `claude mcp get admob` to see its configuration.
- Check that `admob-mcp --version` (or `node /absolute/path/to/admob-mcp/dist/index.js --version`) works in the same shell.
- With `nvm` or other per-shell Node setups, use an absolute path to `admob-mcp` or `node` in the config.

## Logs

The server writes diagnostics to **stderr**, because stdout is reserved for the MCP protocol. In Claude Code, run `claude --debug` to see server stderr.
