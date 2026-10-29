/**
 * Errors that carry a human-readable hint. Tool handlers turn them into
 * `isError` results so the agent can explain the problem and the fix.
 */
export class AdMobError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "AdMobError";
  }
}

/** Invalid tool input that we detect before calling the API. */
export class InputError extends AdMobError {
  constructor(message: string, hint?: string) {
    super(message, hint);
    this.name = "InputError";
  }
}

export const REAUTH_HINT =
  "Run `npx admob-mcp auth` in a terminal to sign in again, then retry. If this keeps happening every ~7 days, your OAuth consent screen is in 'Testing' mode: publish it ('In production') as described in docs/setup-google-cloud.md.";

interface GoogleErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<{ reason?: string; "@type"?: string }>;
  };
}

/** Maps a non-2xx AdMob API response to an AdMobError with a useful hint. */
export function apiError(status: number, bodyText: string): AdMobError {
  let body: GoogleErrorBody | undefined;
  try {
    body = JSON.parse(bodyText) as GoogleErrorBody;
  } catch {
    body = undefined;
  }
  const message = body?.error?.message ?? (bodyText.slice(0, 500) || `HTTP ${status}`);
  const reasons = (body?.error?.details ?? []).map((d) => d.reason ?? "");
  const text = `AdMob API error ${status}${body?.error?.status ? ` ${body.error.status}` : ""}: ${message}`;

  if (status === 401) {
    // Expired tokens fail at refresh time (authError); a 401 here usually means the
    // token is valid but the Google user has no AdMob access.
    return new AdMobError(
      text,
      "The signed-in Google account is probably not an AdMob user. Run `npx admob-mcp auth` and pick the Google account you use at https://apps.admob.com (it must have accepted the AdMob terms). If you did, re-running auth also fixes revoked tokens.",
      status,
    );
  }
  if (status === 403) {
    if (/Google ?Ads/i.test(message)) {
      return new AdMobError(
        text,
        "Campaign reports need access to both the AdMob account and its linked Google Ads account. If you don't run AdMob campaigns (house ads / cross-promotion), you can ignore this.",
        status,
      );
    }
    if (reasons.includes("SERVICE_DISABLED") || /has not been used|is disabled/i.test(message)) {
      return new AdMobError(
        text,
        "Enable the AdMob API in the Google Cloud project that owns your OAuth client: https://console.cloud.google.com/apis/library/admob.googleapis.com",
        status,
      );
    }
    if (reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || /scope/i.test(message)) {
      return new AdMobError(
        text,
        "The token is missing AdMob scopes. Run `npx admob-mcp auth` and approve all requested permissions.",
        status,
      );
    }
    return new AdMobError(
      text,
      "The signed-in Google user may not have access to this AdMob account. Check the account_id (use list_accounts) and the user's role in AdMob.",
      status,
    );
  }
  if (status === 429) {
    return new AdMobError(
      text,
      "AdMob API quota exceeded. Wait a minute, or narrow the request (shorter date range, fewer dimensions).",
      status,
    );
  }
  if (status === 400) {
    return new AdMobError(
      text,
      "Check the dimensions, metrics, filters and dates in the request.",
      status,
    );
  }
  return new AdMobError(text, undefined, status);
}

/** Converts token-refresh failures from google-auth-library into AdMobErrors. */
export function authError(err: unknown): AdMobError {
  if (err instanceof AdMobError) return err;
  const message = err instanceof Error ? err.message : String(err);
  if (/invalid_grant|expired|revoked/i.test(message)) {
    return new AdMobError(`Google rejected the saved credentials (${message}).`, REAUTH_HINT, 401);
  }
  if (/invalid_client|unauthorized_client/i.test(message)) {
    return new AdMobError(
      `Google rejected the OAuth client (${message}).`,
      "Check ADMOB_CLIENT_ID / ADMOB_CLIENT_SECRET or re-run `npx admob-mcp auth --client-secret <file>` with the JSON downloaded from Google Cloud.",
      401,
    );
  }
  return new AdMobError(`Could not obtain an access token: ${message}`, REAUTH_HINT);
}

export function formatError(err: unknown): string {
  if (err instanceof AdMobError) {
    return err.hint ? `${err.message}\n\nHow to fix: ${err.hint}` : err.message;
  }
  return err instanceof Error ? err.message : String(err);
}
