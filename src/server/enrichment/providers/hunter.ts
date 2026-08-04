import { getDataProviderKey } from "@/server/data-connections";
import { checkedJson, normalizeDomain, type CompanyCandidate, type ContactCandidate, type DiscoveryContext, type PersonCandidate, type ProviderPage } from "@/server/enrichment/types";

const base = "https://api.hunter.io/v2";

async function key() { return getDataProviderKey("hunter"); }

export async function discoverCompanies(context: DiscoveryContext): Promise<ProviderPage<CompanyCandidate>> {
  const apiKey = await key(); if (!apiKey) return { items: [], exhausted: true };
  const offset = Number.parseInt(context.cursor ?? "0", 10) || 0;
  const requestBody: Record<string, unknown> = { query: context.query };
  // Hunter's free tier accepts the default first page but rejects custom
  // pagination. Only send an offset when this is an explicit continuation.
  if (offset > 0) requestBody.offset = offset;
  const response = await fetch(`${base}/discover?api_key=${encodeURIComponent(apiKey)}`, {
    method: "POST", headers: { Accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify(requestBody), signal: AbortSignal.timeout(20_000),
  });
  const payload = await checkedJson(response, "hunter") as { data?: Array<Record<string, unknown>>; meta?: { results?: number; limit?: number; offset?: number } };
  const observedAt = new Date().toISOString();
  const items = (payload.data ?? []).flatMap((item) => {
    const domain = normalizeDomain(String(item.domain ?? item.website ?? "")); if (!domain) return [];
    return [{ provider: "hunter" as const, providerRecordId: String(item.id ?? domain), name: String(item.organization ?? item.name ?? domain), domain, website: `https://${domain}`, description: String(item.description ?? item.keywords ?? ""), industry: String(item.industry ?? "") || undefined, location: String(item.headquarters ?? item.location ?? "") || undefined, headcountBand: String(item.headcount ?? item.company_size ?? "") || undefined, source: { url: `https://${domain}`, excerpt: `Hunter Discover matched ${String(item.organization ?? domain)} to the campaign criteria.`, observedAt, confidence: .76 } }];
  });
  const total = payload.meta?.results ?? items.length;
  const next = offset + items.length;
  return { items, cursor: String(next), exhausted: next >= total || items.length === 0 };
}

type HunterEmail = { value?: string; first_name?: string; last_name?: string; position?: string; seniority?: string; confidence?: number; verification?: { status?: string; date?: string }; sources?: Array<{ uri?: string; domain?: string; extracted_on?: string; last_seen_on?: string }> };

export async function peopleAndContactsForDomain(domainInput: string, limit = 10): Promise<{ people: PersonCandidate[]; contacts: ContactCandidate[]; exhausted: boolean; credits?: number }> {
  const apiKey = await key(); if (!apiKey) return { people: [], contacts: [], exhausted: true };
  const domain = normalizeDomain(domainInput);
  const response = await fetch(`${base}/domain-search?${new URLSearchParams({ domain, limit: String(Math.min(10, limit)), api_key: apiKey })}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  const payload = await checkedJson(response, "hunter") as { data?: { organization?: string; emails?: HunterEmail[] }; meta?: { params?: Record<string, unknown> } };
  const observedAt = new Date().toISOString();
  const people: PersonCandidate[] = []; const contacts: ContactCandidate[] = [];
  for (const email of payload.data?.emails ?? []) {
    if (!email.value) continue;
    const name = [email.first_name, email.last_name].filter(Boolean).join(" ").trim();
    const source = email.sources?.[0];
    const sourceUrl = source?.uri || `https://${domain}`;
    const role = email.position?.trim() || "Publicly observed company contact";
    const personRecordId = name ? `${domain}:${name.toLowerCase()}` : undefined;
    if (name) people.push({ provider: "hunter", providerRecordId: personRecordId, name, firstName: email.first_name, lastName: email.last_name, role, seniority: email.seniority, companyDomain: domain, source: { url: sourceUrl, excerpt: `${name} was returned by Hunter Domain Search as ${role} at ${payload.data?.organization ?? domain}.`, observedAt, confidence: Math.max(.5, Math.min(1, (email.confidence ?? 65) / 100)) } });
    contacts.push({ provider: "hunter", originType: source?.uri ? "public_web" : "licensed_provider", providerRecordId: email.value, personRecordId, companyDomain: domain, personName: name || undefined, kind: name ? "work_email" : "company_email", value: email.value, verification: email.verification?.status === "valid" ? "verified" : "public_observed", confidence: Math.max(.5, Math.min(1, (email.confidence ?? 65) / 100)), source: { url: source?.uri, excerpt: source ? `Hunter reports this address from ${source.uri ?? source.domain ?? domain}; last observed ${source.last_seen_on ?? source.extracted_on ?? "date unavailable"}.` : `Licensed Hunter Domain Search result for ${domain}; no public source URL was returned.`, observedAt, confidence: source ? .82 : .68 } });
  }
  return { people, contacts, exhausted: true };
}

export async function verifyEmail(value: string) {
  const apiKey = await key(); if (!apiKey) throw new Error("Hunter is not connected.");
  const response = await fetch(`${base}/email-verifier?${new URLSearchParams({ email: value, api_key: apiKey })}`, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  const payload = await checkedJson(response, "hunter") as { data?: { status?: string; score?: number; sources?: Array<{ uri?: string }> } };
  return { verification: payload.data?.status === "valid" ? "verified" as const : "unverified" as const, confidence: Math.max(0, Math.min(1, (payload.data?.score ?? 0) / 100)), sourceUrl: payload.data?.sources?.[0]?.uri };
}
