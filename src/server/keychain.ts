import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { seal, unseal } from "@/server/crypto";
import { getDataDirectory } from "@/server/store";

const service = "com.tractionspec.desktop";
const fallbackPath = path.join(getDataDirectory(), "non-macos-secrets.json");

async function macKeytar() {
  if (process.platform !== "darwin") return undefined;
  // Dynamic import means browser bundles never receive the native module.
  return import("keytar");
}

async function fallback() {
  try { return JSON.parse(await readFile(fallbackPath, "utf8")) as Record<string, string>; }
  catch { return {}; }
}
async function saveFallback(values: Record<string, string>) {
  await mkdir(path.dirname(fallbackPath), { recursive: true });
  await writeFile(fallbackPath, JSON.stringify(values), { encoding: "utf8", mode: 0o600 });
}

/** macOS production uses Keychain. The encrypted file is only a non-macOS
 * test/development fallback so the same local APIs can run in CI. */
export async function setSecret(account: string, value: string) {
  const keytar = await macKeytar();
  if (keytar) { await keytar.setPassword(service, account, value); return; }
  const values = await fallback(); values[account] = seal(value); await saveFallback(values);
}
export async function getSecret(account: string) {
  const keytar = await macKeytar();
  if (keytar) return keytar.getPassword(service, account);
  const value = (await fallback())[account];
  return value ? unseal(value) : null;
}
export async function deleteSecret(account: string) {
  const keytar = await macKeytar();
  if (keytar) { await keytar.deletePassword(service, account); return; }
  const values = await fallback(); delete values[account]; await saveFallback(values);
}
