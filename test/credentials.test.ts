import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { lazyAuth, resolveAuth } from "../src/auth/credentials.js";
import {
  credentialsPath,
  defaultConfigDir,
  readStoredCredentials,
  writeStoredCredentials,
} from "../src/auth/store.js";

const fakeRefresh = (id: string, secret: string, token: string) => ({
  getAccessToken: async () => `${id}:${secret}:${token}`,
});
const noAdc = async () => undefined;

async function tempFile() {
  const dir = await mkdtemp(join(tmpdir(), "admob-mcp-test-"));
  return credentialsPath(join(dir, "cfg"));
}

describe("resolveAuth", () => {
  it("prefers complete env credentials", async () => {
    const auth = await resolveAuth({
      env: { clientId: "id", clientSecret: "secret", refreshToken: "rt" },
      credentialsFile: await tempFile(),
      fromRefreshToken: fakeRefresh,
      fromAdc: noAdc,
    });
    expect(auth.source).toBe("env");
    expect(await auth.tokens.getAccessToken()).toBe("id:secret:rt");
  });

  it("rejects partial env credentials", async () => {
    await expect(
      resolveAuth({ env: { clientId: "id" }, credentialsFile: await tempFile(), fromAdc: noAdc }),
    ).rejects.toThrow(/Incomplete/);
  });

  it("falls back to the saved file, then ADC", async () => {
    const file = await tempFile();
    const adc = async () => ({
      detail: "adc",
      tokens: { getAccessToken: async () => "adc-token" },
    });

    const viaAdc = await resolveAuth({
      env: {},
      credentialsFile: file,
      fromRefreshToken: fakeRefresh,
      fromAdc: adc,
    });
    expect(viaAdc.source).toBe("adc");

    await writeStoredCredentials(file, {
      type: "authorized_user",
      client_id: "fid",
      client_secret: "fsecret",
      refresh_token: "frt",
    });
    const viaFile = await resolveAuth({
      env: {},
      credentialsFile: file,
      fromRefreshToken: fakeRefresh,
      fromAdc: adc,
    });
    expect(viaFile.source).toBe("file");
    expect(await viaFile.tokens.getAccessToken()).toBe("fid:fsecret:frt");
  });

  it("explains how to sign in when nothing is configured", async () => {
    await expect(
      resolveAuth({ env: {}, credentialsFile: await tempFile(), fromAdc: noAdc }),
    ).rejects.toMatchObject({
      message: "No AdMob credentials found.",
      hint: expect.stringContaining("admob-mcp auth"),
    });
  });

  it("reports a corrupt credentials file", async () => {
    const file = await tempFile();
    await writeStoredCredentials(file, {
      type: "authorized_user",
      client_id: "a",
      client_secret: "b",
      refresh_token: "c",
    });
    await writeFile(file, '{"client_id":"only"}');
    await expect(resolveAuth({ env: {}, credentialsFile: file, fromAdc: noAdc })).rejects.toThrow(
      /Could not read/,
    );
  });
});

describe("credential store", () => {
  it("writes the file with 0600 permissions and reads it back", async () => {
    const file = await tempFile();
    const creds = {
      type: "authorized_user" as const,
      client_id: "a",
      client_secret: "b",
      refresh_token: "c",
    };
    await writeStoredCredentials(file, creds);
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(file, "utf8")).type).toBe("authorized_user");
    expect(await readStoredCredentials(file)).toMatchObject(creds);
  });

  it("returns undefined for a missing file", async () => {
    expect(await readStoredCredentials(await tempFile())).toBeUndefined();
  });

  it("picks the config dir per platform", () => {
    expect(defaultConfigDir({}, "darwin", "/home/u")).toBe("/home/u/.config/admob-mcp");
    expect(defaultConfigDir({ XDG_CONFIG_HOME: "/x" }, "linux", "/home/u")).toBe("/x/admob-mcp");
    expect(defaultConfigDir({ ADMOB_CONFIG_DIR: "/custom" }, "linux", "/home/u")).toBe("/custom");
    expect(defaultConfigDir({ APPDATA: "C:\\AppData" }, "win32", "C:\\Users\\u")).toContain(
      "admob-mcp",
    );
  });
});

describe("lazyAuth", () => {
  it("resolves once, and retries after a failure", async () => {
    let calls = 0;
    const lazy = lazyAuth(async () => {
      calls++;
      if (calls === 1) throw new Error("not yet");
      return { source: "env", detail: "", tokens: { getAccessToken: async () => "t" } };
    });
    await expect(lazy.getAccessToken()).rejects.toThrow("not yet");
    expect(await lazy.getAccessToken()).toBe("t");
    expect(await lazy.getAccessToken()).toBe("t");
    expect(calls).toBe(2);
  });
});
