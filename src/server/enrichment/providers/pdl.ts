import { getDataProviderKey } from "@/server/data-connections";
import { checkedJson, normalizeDomain, type ContactCandidate, type DiscoveryContext, type PersonCandidate, type ProviderPage } from "@/server/enrichment/types";

const endpoint = "https://api.peopledatalabs.com/v5/person/search";

export async function discoverPeople(context: DiscoveryContext): Promise<ProviderPage<PersonCandidate & { contacts?: ContactCandidate[] }>> {
  const apiKey = await getDataProviderKey("pdl"); if (!apiKey) return { items: [], exhausted: true };
  const domains = context.companyDomains?.slice(0, 100) ?? [];
  const titles = context.criteria.roleSeniorities.slice(0, 20);
  const must: Array<Record<string, unknown>> = [];
  if (domains.length) must.push({ terms: { "job_company_website": domains } });
  if (titles.length) must.push({ bool: { should: titles.map((title) => ({ match_phrase: { "job_title": title } })), minimum_should_match: 1 } });
  const query = { bool: { must: must.length ? must : [{ exists: { field: "job_company_website" } }] } };
  const params = new URLSearchParams({ size: String(Math.min(25, context.limit)), query: JSON.stringify(query), dataset: "all" });
  if (context.cursor) params.set("scroll_token", context.cursor);
  const response = await fetch(`${endpoint}?${params}`, { headers: { Accept: "application/json", "X-Api-Key": apiKey }, signal: AbortSignal.timeout(25_000) });
  const payload = await checkedJson(response, "pdl") as { data?: Array<Record<string, unknown>>; total?: number; scroll_token?: string };
  const observedAt = new Date().toISOString();
  const items = (payload.data ?? []).flatMap((person) => {
    const domain = normalizeDomain(String(person.job_company_website ?? person.job_company_website_url ?? person.job_company_name ?? ""));
    const name = String(person.full_name ?? [person.first_name, person.last_name].filter(Boolean).join(" ")).trim();
    if (!name || !domain) return [];
    const recordId = String(person.id ?? `${domain}:${name}`); const role = String(person.job_title ?? "Role returned by People Data Labs");
    const result: PersonCandidate & { contacts?: ContactCandidate[] } = { provider: "pdl", providerRecordId: recordId, name, firstName: String(person.first_name ?? "") || undefined, lastName: String(person.last_name ?? "") || undefined, role, seniority: String(person.job_title_levels ?? person.job_title_role ?? "") || undefined, companyDomain: domain, profileUrl: String(person.linkedin_url ?? "") || undefined, source: { url: String(person.linkedin_url ?? person.job_company_website ?? `https://${domain}`), excerpt: `Licensed People Data Labs search matched ${name} as ${role} at ${String(person.job_company_name ?? domain)}.`, observedAt, confidence: .72 } };
    const contacts: ContactCandidate[] = [];
    const workEmail = String(person.work_email ?? "").trim();
    if (workEmail.includes("@")) contacts.push({ provider: "pdl", originType: "licensed_provider", providerRecordId: recordId, personRecordId: recordId, companyDomain: domain, personName: name, kind: "work_email", value: workEmail, verification: "unverified", confidence: .66, source: { url: result.profileUrl, excerpt: `Licensed People Data Labs record returned a work email for ${name}.`, observedAt, confidence: .66 } });
    const phoneValues = Array.isArray(person.phone_numbers) ? person.phone_numbers : [];
    for (const phone of phoneValues.slice(0, 1)) { const value = typeof phone === "string" ? phone : String((phone as Record<string, unknown>).number ?? ""); if (value) contacts.push({ provider: "pdl", originType: "licensed_provider", providerRecordId: recordId, personRecordId: recordId, companyDomain: domain, personName: name, kind: "direct_phone", value, verification: "unverified", confidence: .58, source: { url: result.profileUrl, excerpt: `Licensed People Data Labs record returned a phone value for ${name}. It remains a manual handoff.`, observedAt, confidence: .58 } }); }
    result.contacts = contacts; return [result];
  });
  return { items, cursor: payload.scroll_token, exhausted: !payload.scroll_token || items.length === 0 };
}
