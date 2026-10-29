import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { SCOPES } from "../config.js";
import type { StoredCredentials } from "./store.js";

export interface OAuthClientConfig {
  clientId: string;
  clientSecret: string;
}

/**
 * Reads the JSON downloaded from Google Cloud Console
 * (APIs & Services → Credentials → OAuth client → Download JSON).
 */
export async function readClientSecretFile(path: string): Promise<OAuthClientConfig> {
  const raw = JSON.parse(await readFile(path, "utf8")) as Record<string, unknown>;
  const section = (raw.installed ?? raw.web ?? raw) as Record<string, unknown>;
  const clientId = section.client_id;
  const clientSecret = section.client_secret;
  if (typeof clientId !== "string" || typeof clientSecret !== "string") {
    throw new Error(
      `${path} does not look like an OAuth client file (expected "installed.client_id" and "installed.client_secret").`,
    );
  }
  if (raw.web) {
    process.stderr.write(
      'Warning: this is a "Web application" client. A "Desktop app" client is recommended; web clients need http://127.0.0.1 registered as a redirect URI.\n',
    );
  }
  return { clientId, clientSecret };
}

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url.replace(/&/g, "^&")]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(cmd, args as string[], { stdio: "ignore", detached: true });
    child.on("error", () => {});
    child.unref();
  } catch {
    // The URL is printed as well, so a missing opener is not fatal.
  }
}

const SUCCESS_HTML = `<!doctype html><meta charset="utf-8"><title>admob-mcp</title>
<body style="font-family:system-ui;max-width:32rem;margin:4rem auto;line-height:1.5">
<h1>✅ Signed in</h1><p>admob-mcp saved your AdMob credentials. You can close this tab and return to the terminal.</p></body>`;

const FAILURE_HTML = (msg: string) => `<!doctype html><meta charset="utf-8"><title>admob-mcp</title>
<body style="font-family:system-ui;max-width:32rem;margin:4rem auto;line-height:1.5">
<h1>❌ Sign-in failed</h1><p>${msg.replace(/[<>&]/g, "")}</p><p>Return to the terminal for details.</p></body>`;

export interface LoginOptions extends OAuthClientConfig {
  open?: boolean;
  timeoutMs?: number;
  log?: (line: string) => void;
}

/**
 * Installed-app OAuth flow: a one-shot HTTP listener on 127.0.0.1 receives
 * the authorization code (with PKCE and a state check), which is exchanged
 * for a refresh token.
 */
export async function runLogin(options: LoginOptions): Promise<StoredCredentials> {
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const state = randomBytes(16).toString("hex");

  let server: Server | undefined;
  try {
    const codePromise = new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
      server = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        if (url.pathname !== "/") {
          res.writeHead(404).end();
          return;
        }
        const error = url.searchParams.get("error");
        const code = url.searchParams.get("code");
        if (error) {
          res
            .writeHead(400, { "content-type": "text/html; charset=utf-8" })
            .end(FAILURE_HTML(error));
          reject(new Error(`Google returned an error: ${error}`));
          return;
        }
        if (!code || url.searchParams.get("state") !== state) {
          res
            .writeHead(400, { "content-type": "text/html; charset=utf-8" })
            .end(FAILURE_HTML("Invalid response."));
          return;
        }
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(SUCCESS_HTML);
        const { port } = (server as Server).address() as AddressInfo;
        resolve({ code, redirectUri: `http://127.0.0.1:${port}` });
      });
      server.on("error", reject);
    });

    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const { port } = (server as Server).address() as AddressInfo;
    const redirectUri = `http://127.0.0.1:${port}`;

    const client = new OAuth2Client({
      clientId: options.clientId,
      clientSecret: options.clientSecret,
      redirectUri,
    });
    const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
    const authUrl = client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: [...SCOPES],
      state,
      code_challenge_method: CodeChallengeMethod.S256,
      code_challenge: codeChallenge,
    });

    log("Opening your browser to sign in with Google…");
    log(`If it does not open, visit this URL:\n\n  ${authUrl}\n`);
    if (options.open !== false) openBrowser(authUrl);

    const timeoutMs = options.timeoutMs ?? 5 * 60_000;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Timed out waiting for the browser sign-in.")),
        timeoutMs,
      );
    });
    const { code } = await Promise.race([codePromise, timeout]).finally(() => clearTimeout(timer));

    const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri });
    if (!tokens.refresh_token) {
      throw new Error(
        "Google did not return a refresh token. Remove admob-mcp from https://myaccount.google.com/permissions and run `admob-mcp auth` again.",
      );
    }
    const granted = tokens.scope?.split(" ") ?? [];
    const missing = SCOPES.filter((s) => !granted.includes(s));
    if (granted.length > 0 && missing.length > 0) {
      throw new Error(
        `Not all permissions were granted (missing: ${missing.join(", ")}). Run \`admob-mcp auth\` again and tick every checkbox on the consent screen.`,
      );
    }

    return {
      type: "authorized_user",
      client_id: options.clientId,
      client_secret: options.clientSecret,
      refresh_token: tokens.refresh_token,
      scopes: granted.length > 0 ? granted : [...SCOPES],
      created_at: new Date().toISOString(),
    };
  } finally {
    server?.close();
  }
}
