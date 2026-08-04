import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { unseal } from "@/server/crypto";
import { deleteSecret, getSecret, setSecret } from "@/server/keychain";

export const apiProviders = ["openai", "anthropic", "gemini"] as const;
export const cliProviders = ["codex_cli", "claude_cli", "gemini_cli"] as const;
export type ApiProvider = (typeof apiProviders)[number];
export type CliProvider = (typeof cliProviders)[number];

type StoredConnection = {
  /** Kept only to migrate v1 encrypted JSON entries to Keychain. */
  encryptedApiKey?: string;
  updatedAt: string;
  keyHint: string;
};
type ConnectionFile = { version: 1; providers: Partial<Record<ApiProvider, StoredConnection>> };
export type PublicProviderConnection = { connected: boolean; updatedAt?: string; keyHint?: string };

const dataDirectory = process.env.TRACTIONSPEC_DATA_DIR ?? path.join(process.cwd(), "data");
const connectionPath = path.join(dataDirectory, "provider-connections.json");
const empty = (): ConnectionFile => ({ version: 1, providers: {} });

async function readConnections(): Promise<ConnectionFile> {
  try {
    const parsed = JSON.parse(await readFile(connectionPath, "utf8")) as ConnectionFile;
    return parsed?.version === 1 && parsed.providers ? parsed : empty();
  } catch { return empty(); }
}
async function saveConnections(connections: ConnectionFile) {
  await mkdir(path.dirname(connectionPath), { recursive: true });
  await writeFile(connectionPath, JSON.stringify(connections, null, 2), { encoding: "utf8", mode: 0o600 });
}

export async function saveApiKey(provider: ApiProvider, apiKey: string) {
  const normalized = apiKey.trim();
  if (normalized.length < 12 || normalized.length > 1000) throw new Error("Enter a valid API key.");
  const connections = await readConnections();
  await setSecret(`provider:${provider}`, normalized);
  connections.providers[provider] = {
    updatedAt: new Date().toISOString(),
    keyHint: `••••${normalized.slice(-4)}`,
  };
  await saveConnections(connections);
}

export async function removeApiKey(provider: ApiProvider) {
  const connections = await readConnections();
  delete connections.providers[provider];
  await deleteSecret(`provider:${provider}`);
  await saveConnections(connections);
}

/** Server-only. Never return this value from a route or serialize it to the client. */
export async function getStoredApiKey(provider: ApiProvider) {
  const connections = await readConnections();
  const connection = connections.providers[provider];
  if (!connection) return undefined;
  const keychainValue = await getSecret(`provider:${provider}`);
  if (keychainValue) return keychainValue;
  // One-time upgrade of locally encrypted v1 key material. The next save
  // removes it from the JSON metadata file.
  try {
    if (!connection.encryptedApiKey) return undefined;
    const legacy = unseal(connection.encryptedApiKey);
    await setSecret(`provider:${provider}`, legacy);
    delete connection.encryptedApiKey;
    await saveConnections(connections);
    return legacy;
  }
  catch { throw new Error(`The saved ${provider} API key cannot be read from macOS Keychain. Reconnect this provider.`); }
}

export async function getPublicConnections(): Promise<Record<ApiProvider, PublicProviderConnection>> {
  const connections = await readConnections();
  return Object.fromEntries(apiProviders.map((provider) => {
    const connection = connections.providers[provider];
    return [provider, connection ? { connected: true, updatedAt: connection.updatedAt, keyHint: connection.keyHint } : { connected: false }];
  })) as Record<ApiProvider, PublicProviderConnection>;
}
