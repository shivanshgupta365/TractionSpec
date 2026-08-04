import { getDataProviderKey } from "@/server/data-connections";
import { checkedJson, normalizeDomain, type ContactCandidate, type DiscoveryContext, type PersonCandidate, type ProviderPage } from "@/server/enrichment/types";

const base = "https://api.apollo.io/api/v1";

export async function discoverPeople(context: DiscoveryContext): Promise<ProviderPage<PersonCandidate>> {
  const apiKey = await getDataProviderKey("apollo"); if (!apiKey) return { items: [], exhausted: true };
  const page = Number.parseInt(context.cursor ?? "1", 10) || 1;
  const response = await fetch(`${base}/mixed_people/api_search`, { method: "POST", headers: { Accept: "application/json", "content-type": "application/json", "X-Api-Key": apiKey }, body: JSON.stringify({ page, per_page: Math.min(25, context.limit), person_titles: context.criteria.roleSeniorities, q_organization_domains_list: context.companyDomains?.slice(0, 100) }), signal: AbortSignal.timeout(25_000) });
  const payload = await checkedJson(response, "apollo") as { people?: Array<Record<string, unknown>>; pagination?: { page?: number; total_pages?: number } };
  const observedAt = new Date().toISOString();
  const items = (payload.people ?? []).flatMap((person) => {
    const organization = (person.organization ?? {}) as Record<string, unknown>;
    const domain = normalizeDomain(String(organization.primary_domain ?? organization.website_url ?? person.organization_domain ?? ""));
    const name = String(person.name ?? [person.first_name, person.last_name].filter(Boolean).join(" ")).trim();
    if (!name || !domain) return [];
    const role = String(person.title ?? "Role returned by Apollo");
    return [{ provider: "apollo" as const, providerRecordId: String(person.id ?? `${domain}:${name}`), name, firstName: String(person.first_name ?? "") || undefined, lastName: String(person.last_name ?? "") || undefined, role, seniority: String(person.seniority ?? "") || undefined, companyDomain: domain, profileUrl: String(person.linkedin_url ?? "") || undefined, source: { url: String(person.linkedin_url ?? organization.website_url ?? `https://${domain}`), excerpt: `Licensed Apollo People Search matched ${name} as ${role} at ${String(organization.name ?? domain)}. Search does not itself authorize or verify outreach.`, observedAt, confidence: .72 } }];
  });
  const current = payload.pagination?.page ?? page; const total = payload.pagination?.total_pages ?? current;
  return { items, cursor: String(current + 1), exhausted: current >= total };
}

export async function enrichPerson(person: PersonCandidate): Promise<ContactCandidate[]> {
  const apiKey = await getDataProviderKey("apollo"); if (!apiKey || !person.providerRecordId) return [];
  const response = await fetch(`${base}/people/match`, { method: "POST", headers: { Accept: "application/json", "content-type": "application/json", "X-Api-Key": apiKey }, body: JSON.stringify({ id: person.providerRecordId, reveal_personal_emails: false, reveal_phone_number: false }), signal: AbortSignal.timeout(25_000) });
  const payload = await checkedJson(response, "apollo") as { person?: Record<string, unknown> };
  const result = payload.person ?? {}; const email = String(result.email ?? "").trim();
  if (!email.includes("@")) return [];
  const observedAt = new Date().toISOString();
  return [{ provider: "apollo", originType: "licensed_provider", providerRecordId: person.providerRecordId, personRecordId: person.providerRecordId, companyDomain: person.companyDomain, personName: person.name, kind: "work_email", value: email, verification: String(result.email_status ?? "").toLowerCase() === "verified" ? "verified" : "unverified", confidence: String(result.email_status ?? "").toLowerCase() === "verified" ? .84 : .65, source: { url: person.profileUrl, excerpt: `Licensed Apollo person match returned a work email for ${person.name}. It remains review-required until founder approval.`, observedAt, confidence: .7 } }];
}
