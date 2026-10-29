import { GoogleAuth, OAuth2Client } from "google-auth-library";
import { type EnvConfig, SCOPES } from "../config.js";
import { AdMobError, authError } from "../errors.js";
import { readStoredCredentials } from "./store.js";

export interface TokenProvider {
  getAccessToken(): Promise<string>;
}

export type CredentialSource = "env" | "file" | "adc";

export interface ResolvedAuth {
  source: CredentialSource;
  /** Human-readable description, e.g. the file path that was used. */
  detail: string;
  tokens: TokenProvider;
}

export interface ResolveAuthOptions {
  env: EnvConfig;
  credentialsFile: string;
  fromRefreshToken?: (
    clientId: string,
    clientSecret: string,
    refreshToken: string,
  ) => TokenProvider;
  fromAdc?: () => Promise<{ tokens: TokenProvider; detail: string } | undefined>;
}

export function refreshTokenProvider(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): TokenProvider {
  const client = new OAuth2Client({ clientId, clientSecret });
  client.setCredentials({ refresh_token: refreshToken });
  return {
    async getAccessToken() {
      try {
        const { token } = await client.getAccessToken();
        if (!token) throw new Error("empty access token");
        return token;
      } catch (err) {
        throw authError(err);
      }
    },
  };
}

/** Application Default Credentials (e.g. `gcloud auth application-default login`). */
export async function adcProvider(): Promise<
  { tokens: TokenProvider; detail: string } | undefined
> {
  const auth = new GoogleAuth({ scopes: [...SCOPES] });
  try {
    await auth.getClient();
  } catch {
    return undefined;
  }
  return {
    detail: process.env.GOOGLE_APPLICATION_CREDENTIALS
      ? `GOOGLE_APPLICATION_CREDENTIALS=${process.env.GOOGLE_APPLICATION_CREDENTIALS}`
      : "gcloud application default credentials",
    tokens: {
      async getAccessToken() {
        try {
          const token = await auth.getAccessToken();
          if (!token) throw new Error("empty access token");
          return token;
        } catch (err) {
          throw authError(err);
        }
      },
    },
  };
}

/**
 * Finds credentials in priority order:
 * 1. ADMOB_CLIENT_ID + ADMOB_CLIENT_SECRET + ADMOB_REFRESH_TOKEN
 * 2. credentials.json written by `admob-mcp auth`
 * 3. Google Application Default Credentials
 */
export async function resolveAuth(options: ResolveAuthOptions): Promise<ResolvedAuth> {
  const { env, credentialsFile } = options;
  const fromRefreshToken = options.fromRefreshToken ?? refreshTokenProvider;
  const fromAdc = options.fromAdc ?? adcProvider;

  const envValues = [env.clientId, env.clientSecret, env.refreshToken];
  if (envValues.some(Boolean)) {
    if (!env.clientId || !env.clientSecret || !env.refreshToken) {
      throw new AdMobError(
        "Incomplete credentials in environment variables.",
        "Set all three of ADMOB_CLIENT_ID, ADMOB_CLIENT_SECRET and ADMOB_REFRESH_TOKEN, or unset them to use `npx admob-mcp auth`.",
      );
    }
    return {
      source: "env",
      detail: "ADMOB_CLIENT_ID / ADMOB_CLIENT_SECRET / ADMOB_REFRESH_TOKEN",
      tokens: fromRefreshToken(env.clientId, env.clientSecret, env.refreshToken),
    };
  }

  let stored: Awaited<ReturnType<typeof readStoredCredentials>>;
  try {
    stored = await readStoredCredentials(credentialsFile);
  } catch (err) {
    throw new AdMobError(
      `Could not read ${credentialsFile}: ${err instanceof Error ? err.message : String(err)}`,
      "Run `npx admob-mcp auth` to recreate it.",
    );
  }
  if (stored) {
    return {
      source: "file",
      detail: credentialsFile,
      tokens: fromRefreshToken(stored.client_id, stored.client_secret, stored.refresh_token),
    };
  }

  const adc = await fromAdc();
  if (adc) return { source: "adc", ...adc };

  throw new AdMobError(
    "No AdMob credentials found.",
    "Run `npx admob-mcp auth --client-secret ./client_secret.json` in a terminal (see docs/setup-google-cloud.md for creating the OAuth client).",
  );
}

/**
 * Resolves credentials on first use and caches the result, so the server can
 * start (and list its tools) before the user has signed in. A failed
 * resolution is retried on the next call.
 */
export function lazyAuth(resolve: () => Promise<ResolvedAuth>): TokenProvider & {
  describe(): Promise<ResolvedAuth>;
} {
  let pending: Promise<ResolvedAuth> | undefined;
  const get = () => {
    pending ??= resolve().catch((err) => {
      pending = undefined;
      throw err;
    });
    return pending;
  };
  return {
    describe: get,
    async getAccessToken() {
      return (await get()).tokens.getAccessToken();
    },
  };
}
