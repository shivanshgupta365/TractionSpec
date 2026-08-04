import { dataProviderNames, type DataProviderName } from "@/lib/domain";
import { deleteSecret, getSecret, setSecret } from "@/server/keychain";
import { getDatabase } from "@/server/store";

export type DataConnection = {
  provider: DataProviderName;
  saved: boolean;
  credentialAvailable: boolean;
  testedAt?: string;
  live: boolean;
  keyHint?: string;
  capabilities: string[];
  quota?: Record<string, unknown>;
  lastError?: string;
  updatedAt?: string;
};

const capabilities: Record<DataProviderName, string[]> = {
  brave: ["company_discovery", "public_signals", "public_people"],
  hunter: ["company_discovery", "domain_search", "email_finder", "email_verification", "public_sources"],
  prospeo: ["people_search", "person_enrichment", "work_email", "mobile"],
  apollo: ["people_search", "person_match", "organization_search"],
  pdl: ["people_search", "person_enrichment", "work_email", "phone"],
};

const secretName = (provider: DataProviderName) => `data-provider:${provider}`;

function metadata(provider: DataProviderName) {
  return getDatabase().prepare("SELECT * FROM provider_connections WHERE provider = ?").get(provider) as {
    provider: string; key_hint?: string; credential_available: number; tested_at?: string; live: number;
    capabilities_json: string; quota_json?: string; last_error?: string; updated_at: string;
  } | undefined;
}

function parseRecord(value?: string) {
  if (!value) return undefined;
  try { return JSON.parse(value) as Record<string, unknown>; }
  catch { return undefined; }
}

function parseList(value: string | undefined, fallback: string[]) {
  if (!value) return fallback;
  try { const parsed = JSON.parse(value) as unknown; return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : fallback; }
  catch { return fallback; }
}

export async function saveDataProviderKey(provider: DataProviderName, value: string) {
  const key = value.trim();
  if (key.length < 8 || key.length > 2_000) throw new Error("Enter a valid provider API key.");
  await setSecret(secretName(provider), key);
  const timestamp = new Date().toISOString();
  getDatabase().prepare(`
    INSERT INTO provider_connections(provider,key_hint,credential_available,tested_at,live,capabilities_json,quota_json,last_error,updated_at)
    VALUES(?,?,1,NULL,0,?,NULL,NULL,?)
    ON CONFLICT(provider) DO UPDATE SET key_hint=excluded.key_hint, credential_available=1, tested_at=NULL,
      live=0, capabilities_json=excluded.capabilities_json, quota_json=NULL, last_error=NULL, updated_at=excluded.updated_at
  `).run(provider, `••••${key.slice(-4)}`, JSON.stringify(capabilities[provider]), timestamp);
}

export async function removeDataProviderKey(provider: DataProviderName) {
  await deleteSecret(secretName(provider));
  getDatabase().prepare("DELETE FROM provider_connections WHERE provider = ?").run(provider);
}

export async function getDataProviderKey(provider: DataProviderName) {
  return getSecret(secretName(provider));
}

export async function listDataConnections(): Promise<Record<DataProviderName, DataConnection>> {
  const pairs = await Promise.all(dataProviderNames.map(async (provider) => {
    const row = metadata(provider);
    const credentialAvailable = Boolean(await getDataProviderKey(provider));
    if (row && Boolean(row.credential_available) !== credentialAvailable) {
      getDatabase().prepare("UPDATE provider_connections SET credential_available=?, live=?, last_error=?, updated_at=? WHERE provider=?")
        .run(credentialAvailable ? 1 : 0, credentialAvailable ? row.live : 0, credentialAvailable ? row.last_error ?? null : "Credential is missing from macOS Keychain.", new Date().toISOString(), provider);
    }
    const value: DataConnection = {
      provider,
      saved: Boolean(row),
      credentialAvailable,
      testedAt: row?.tested_at,
      live: credentialAvailable && Boolean(row?.live),
      keyHint: row?.key_hint,
      capabilities: parseList(row?.capabilities_json, capabilities[provider]),
      quota: parseRecord(row?.quota_json),
      lastError: row?.last_error,
      updatedAt: row?.updated_at,
    };
    return [provider, value] as const;
  }));
  return Object.fromEntries(pairs) as Record<DataProviderName, DataConnection>;
}

async function probe(provider: DataProviderName, key: string) {
  const requests: Record<DataProviderName, () => Promise<Response>> = {
    brave: () => fetch("https://api.search.brave.com/res/v1/web/search?q=TractionSpec+connection+test&count=1", { headers: { Accept: "application/json", "X-Subscription-Token": key }, signal: AbortSignal.timeout(10_000) }),
    hunter: () => fetch(`https://api.hunter.io/v2/account?api_key=${encodeURIComponent(key)}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10_000) }),
    prospeo: () => fetch("https://api.prospeo.io/account-information", { headers: { Accept: "application/json", "X-KEY": key }, signal: AbortSignal.timeout(10_000) }),
    apollo: () => fetch("https://api.apollo.io/v1/auth/health", { headers: { Accept: "application/json", "X-Api-Key": key }, signal: AbortSignal.timeout(10_000) }),
    // PDL Autocomplete is explicitly credit-free. It validates authentication
    // without spending a person-search record merely to light up a status UI.
    pdl: () => fetch("https://api.peopledatalabs.com/v5/autocomplete?field=title&text=founder&size=1", { headers: { Accept: "application/json", "X-Api-Key": key }, signal: AbortSignal.timeout(10_000) }),
  };
  const response = await requests[provider]();
  const text = await response.text();
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(text) as Record<string, unknown>; } catch { /* status still explains the probe */ }
  const invalid = response.status === 401 || /invalid.{0,20}(key|api)|unauthorized/i.test(text);
  if (invalid) throw new Error(`${provider} rejected this credential (${response.status}).`);
  if (response.status === 429) throw new Error(`${provider} is rate limited. Try the connection test again shortly.`);
  if (response.status >= 500) throw new Error(`${provider} is temporarily unavailable (${response.status}).`);
  const quotaBlocked = response.status === 402 || /insufficient.{0,20}(credit|quota)|quota.{0,20}(exceeded|empty)/i.test(text);
  if (!quotaBlocked && !response.ok) throw new Error(`${provider} connection test failed (${response.status}).`);
  return { status: response.status, payload };
}

export async function testDataConnection(provider: DataProviderName) {
  const key = await getDataProviderKey(provider);
  if (!key) throw new Error(`Save a ${provider} API key before testing it.`);
  const timestamp = new Date().toISOString();
  try {
    const result = await probe(provider, key);
    const quota = (result.payload.meta ?? result.payload.account ?? result.payload) as Record<string, unknown>;
    getDatabase().prepare("UPDATE provider_connections SET credential_available=1,tested_at=?,live=1,quota_json=?,last_error=NULL,updated_at=? WHERE provider=?")
      .run(timestamp, JSON.stringify(quota).slice(0, 20_000), timestamp, provider);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Connection test failed.";
    getDatabase().prepare("UPDATE provider_connections SET credential_available=1,tested_at=?,live=0,last_error=?,updated_at=? WHERE provider=?")
      .run(timestamp, message, timestamp, provider);
    throw error;
  }
  return (await listDataConnections())[provider];
}
