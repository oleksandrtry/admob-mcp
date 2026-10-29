import { normalizeAccountId } from "./admob/client.js";
import type { PublisherAccount } from "./admob/types.js";
import { AdMobError } from "./errors.js";

function describe(accounts: PublisherAccount[]): string {
  return accounts
    .map((a) => `${a.publisherId} (${a.currencyCode}, ${a.reportingTimeZone})`)
    .join(", ");
}

/**
 * Picks the publisher account for a call:
 * explicit `account_id` → ADMOB_ACCOUNT_ID → the only account → error.
 */
export function resolveAccount(
  accounts: PublisherAccount[],
  requested: string | undefined,
  envDefault: string | undefined,
): PublisherAccount {
  if (accounts.length === 0) {
    throw new AdMobError(
      "The signed-in Google user has no AdMob accounts.",
      "Sign in with the Google account that owns your AdMob account (`npx admob-mcp auth`).",
    );
  }

  const wanted = requested ?? envDefault;
  if (wanted) {
    const id = normalizeAccountId(wanted);
    const match = accounts.find((a) => a.publisherId === id);
    if (!match) {
      const source = requested ? "account_id" : "ADMOB_ACCOUNT_ID";
      throw new AdMobError(
        `AdMob account ${id} (from ${source}) is not accessible to the signed-in user.`,
        `Accessible accounts: ${describe(accounts)}.`,
      );
    }
    return match;
  }

  if (accounts.length === 1) return accounts[0] as PublisherAccount;

  throw new AdMobError(
    `This Google user has ${accounts.length} AdMob accounts; specify which one to use.`,
    `Pass account_id (one of: ${describe(accounts)}) or set ADMOB_ACCOUNT_ID.`,
  );
}
