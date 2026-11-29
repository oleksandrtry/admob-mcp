# Set up Google Cloud for admob-mcp

The AdMob API only accepts OAuth 2.0 user credentials; service accounts are not supported. You create your own OAuth client in a Google Cloud project you control. This is a one-time setup and takes about 10 minutes.

> **Prefer a guided version?** From a clone of this repo, run `./scripts/setup-google-cloud.sh`. It opens each page, tells you what to click, signs you in, runs `doctor` and can add the server to Claude Code.

Your data never passes through a third party: admob-mcp talks only to `oauth2.googleapis.com` and `admob.googleapis.com`, and your refresh token stays on your machine.

## 1. Create (or pick) a Google Cloud project

1. Open <https://console.cloud.google.com/projectcreate>.
2. Name it, for example `admob-mcp`, and click **Create**.
3. Make sure the new project is selected in the top bar for every step below.

## 2. Enable the AdMob API

1. Open <https://console.cloud.google.com/apis/library/admob.googleapis.com>.
2. Click **Enable**.

## 3. Configure the OAuth consent screen

Open **Google Auth Platform** at <https://console.cloud.google.com/auth/overview> and click **Get started** if prompted.

1. **App information**: set the app name (for example `admob-mcp (personal)`) and your email as the support email.
2. **Audience**: choose **External**. "Internal" is only available to Google Workspace organizations, and works too if you have one.
3. **Contact information**: enter your email.
4. Accept the policy and click **Create**.

Then add the scopes:

1. Go to **Data Access** and click **Add or remove scopes**.
2. Filter for `admob` and tick both scopes:
   - `https://www.googleapis.com/auth/admob.readonly`
   - `https://www.googleapis.com/auth/admob.report`
3. Click **Update**, then **Save**.

### Publish the app (important)

In **Audience**, the publishing status starts as **Testing**. Refresh tokens for apps in Testing **expire after 7 days**, so you would have to sign in again every week.

Click **Publish app** and confirm.

- You do **not** need to submit for verification for personal use.
- When you sign in, Google will show a "Google hasn't verified this app" warning. That is expected for your own client: click **Advanced → Go to … (unsafe)**. You are granting access to your own project.
- If you prefer to stay in Testing, add your Google account under **Test users** and expect to re-run `admob-mcp auth` weekly.

## 4. Create a Desktop OAuth client

1. Go to **Clients** (<https://console.cloud.google.com/auth/clients>) and click **Create client**.
2. Set **Application type** to **Desktop app** and give it a name, for example `admob-mcp`.
3. Click **Create**, then **Download JSON**.
4. Save the file somewhere private, for example `~/.config/admob-mcp/client_secret.json`. Do not commit it to git.

## 5. Sign in

If you installed `admob-mcp` globally (`npm install -g github:oleksandrtry/admob-mcp` or `npm link`), run:

```bash
admob-mcp auth --client-secret ~/.config/admob-mcp/client_secret.json
```

Or from a cloned repository (`node dist/index.js` instead of `admob-mcp`):

```bash
node dist/index.js auth --client-secret ~/.config/admob-mcp/client_secret.json
```

Your browser opens, and then:

1. Pick the Google account that has access to your AdMob account.
2. Approve **both** AdMob permissions.

The refresh token is saved to `~/.config/admob-mcp/credentials.json` (on Windows, `%APPDATA%\admob-mcp\credentials.json`) with permissions readable only by you. On a machine without a browser, add `--no-browser` and open the printed URL yourself. The redirect goes to `127.0.0.1`, so the browser must run on the same machine.

## 6. Verify

```bash
admob-mcp doctor
# or, from a local clone: node dist/index.js doctor
```

You should see ✔ lines for credentials, the access token, your AdMob account(s) and yesterday's earnings. The command ends by printing the `claude mcp add` line to connect the server.

---

## Alternatives

### Environment variables (CI, containers, shared machines)

Instead of `credentials.json` you can provide all three values:

```bash
ADMOB_CLIENT_ID=…apps.googleusercontent.com
ADMOB_CLIENT_SECRET=…
ADMOB_REFRESH_TOKEN=1//…
```

The values are in `credentials.json` after you run `admob-mcp auth` once.

### gcloud Application Default Credentials

If you already use `gcloud`, you can log in with your own OAuth client. The default gcloud client is blocked for AdMob scopes, so you must pass yours:

```bash
gcloud auth application-default login \
  --client-id-file=client_secret.json \
  --scopes=https://www.googleapis.com/auth/admob.readonly,https://www.googleapis.com/auth/admob.report,https://www.googleapis.com/auth/cloud-platform
```

admob-mcp uses ADC when no environment variables and no `credentials.json` are found.

## Credential lookup order

1. `ADMOB_CLIENT_ID` + `ADMOB_CLIENT_SECRET` + `ADMOB_REFRESH_TOKEN`
2. `credentials.json` in `ADMOB_CONFIG_DIR` (default `~/.config/admob-mcp`)
3. Google Application Default Credentials

## Revoking access

- Run `admob-mcp logout` (or `node dist/index.js logout` from a local clone) to delete the saved token.
- Remove the app at <https://myaccount.google.com/permissions> to revoke it on Google's side.
