import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * Saved credentials use Google's "authorized_user" format, the same shape as
 * gcloud's application_default_credentials.json, so the file also works with
 * GOOGLE_APPLICATION_CREDENTIALS.
 */
export interface StoredCredentials {
  type: "authorized_user";
  client_id: string;
  client_secret: string;
  refresh_token: string;
  /** Extra metadata written by `admob-mcp auth`; ignored by Google libraries. */
  scopes?: string[];
  created_at?: string;
}

export function defaultConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  if (env.ADMOB_CONFIG_DIR?.trim()) return env.ADMOB_CONFIG_DIR.trim();
  if (platform === "win32") {
    return join(env.APPDATA ?? join(home, "AppData", "Roaming"), "admob-mcp");
  }
  return join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "admob-mcp");
}

export function credentialsPath(configDir: string): string {
  return join(configDir, "credentials.json");
}

export async function readStoredCredentials(path: string): Promise<StoredCredentials | undefined> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
  const parsed = JSON.parse(raw) as Partial<StoredCredentials>;
  if (!parsed.client_id || !parsed.client_secret || !parsed.refresh_token) {
    throw new Error(
      `${path} is missing client_id, client_secret or refresh_token. Run \`npx admob-mcp auth\` again.`,
    );
  }
  return {
    type: "authorized_user",
    client_id: parsed.client_id,
    client_secret: parsed.client_secret,
    refresh_token: parsed.refresh_token,
    scopes: parsed.scopes,
    created_at: parsed.created_at,
  };
}

/** Writes credentials readable only by the current user (0600, dir 0700). */
export async function writeStoredCredentials(
  path: string,
  creds: StoredCredentials,
): Promise<void> {
  const dir = join(path, "..");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(creds, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  // writeFile's mode only applies to new files; tighten an existing one too.
  await chmod(path, 0o600);
}

export async function deleteStoredCredentials(path: string): Promise<boolean> {
  try {
    await rm(path);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
}
