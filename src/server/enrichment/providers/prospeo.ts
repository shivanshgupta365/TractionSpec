import { getDataProviderKey } from "@/server/data-connections";
import { checkedJson, normalizeDomain, type ContactCandidate, type DiscoveryContext, type PersonCandidate, type ProviderPage } from "@/server/enrichment/types";

const base = "https://api.prospeo.io";

export async function discoverPeople(context: DiscoveryContext): Promise<ProviderPage<PersonCandidate>> {
  const apiKey = await getDataProviderKey("prospeo"); if (!apiKey) return { items: [], exhausted: true };
  const page = Number.parseInt(context.cursor ?? "1", 10) || 1;
  const filters: Record<string, unknown> = {};
  if (context.companyDomains?.length) filters.company = { websites: { include: context.companyDomains.slice(0, 500) } };
  if (context.criteria.roleSeniorities.length) filters.person_job_title = { include: context.criteria.roleSeniorities.slice(0, 25) };
  const response = await fetch(`${base}/search-person`, { method: "POST", headers: { Accept: "application/json", "content-type": "application/json", "X-KEY": apiKey }, body: JSON.stringify({ page, filters }), signal: AbortSignal.timeout(25_000) });
  const payload = await checkedJson(response, "prospeo") as { results?: Array<{ person?: Record<string, unknown>; company?: Record<string, unknown> }>; pagination?: { current_page?: number; total_page?: number }; free?: boolean };
  const observedAt = new Date().toISOString();
  const items = (payload.results ?? []).flatMap((row) => {
    const person = row.person ?? {}; const company = row.company ?? {};
    const name = String(person.full_name ?? person.name ?? [person.first_name, person.last_name].filter(Boolean).join(" ")).trim();
    const domain = normalizeDomain(String(company.website ?? company.domain ?? ""));
    if (!name || !domain) return [];
    const role = String(person.current_job_title ?? person.job_title ?? person.title ?? "Role returned by Prospeo");
    const jobs = Array.isArray(person.job_history) ? person.job_history as Array<Record<string, unknown>> : [];
    const currentJobKey = String(person.current_job_key ?? "");
    const currentJob = jobs.find((job) => currentJobKey && String(job.job_key ?? "") === currentJobKey) ?? jobs.find((job) => job.current === true);
    const seniority = String(currentJob?.seniority ?? person.seniority ?? "") || undefined;
    return [{ provider: "prospeo" as const, providerRecordId: String(person.person_id ?? person.id ?? `${domain}:${name}`), name, firstName: String(person.first_name ?? "") || undefined, lastName: String(person.last_name ?? "") || undefined, role, seniority, companyDomain: domain, profileUrl: String(person.linkedin_url ?? person.linkedin ?? "") || undefined, source: { url: String(person.linkedin_url ?? company.website ?? `https://${domain}`), excerpt: `Licensed Prospeo Search matched ${name} as ${role} at ${String(company.name ?? domain)}. Contact values require a separate enrichment step.`, observedAt, confidence: .74 } }];
  });
  const current = payload.pagination?.current_page ?? page; const total = payload.pagination?.total_page ?? current;
  return { items, cursor: String(current + 1), exhausted: current >= total, credits: payload.free ? 0 : items.length ? 1 : 0 };
}

export async function enrichPerson(person: PersonCandidate): Promise<ContactCandidate[]> {
  const apiKey = await getDataProviderKey("prospeo"); if (!apiKey || !person.providerRecordId) return [];
  const response = await fetch(`${base}/enrich-person`, { method: "POST", headers: { Accept: "application/json", "content-type": "application/json", "X-KEY": apiKey }, body: JSON.stringify({ only_verified_email: true, data: { person_id: person.providerRecordId } }), signal: AbortSignal.timeout(25_000) });
  const payload = await checkedJson(response, "prospeo") as { person?: Record<string, unknown>; error?: boolean };
  const result = payload.person ?? {};
  const observedAt = new Date().toISOString(); const contacts: ContactCandidate[] = [];
  const emailRecord = result.email && typeof result.email === "object" ? result.email as Record<string, unknown> : undefined;
  const email = String(emailRecord?.email ?? "").trim();
  const emailStatus = String(emailRecord?.status ?? "").toUpperCase();
  if (email.includes("@") && !email.includes("*")) contacts.push({ provider: "prospeo", originType: "licensed_provider", providerRecordId: person.providerRecordId, personRecordId: person.providerRecordId, companyDomain: person.companyDomain, personName: person.name, kind: "work_email", value: email, verification: emailStatus === "VERIFIED" ? "verified" : "unverified", confidence: emailStatus === "VERIFIED" ? .84 : .68, source: { url: person.profileUrl, excerpt: `Licensed Prospeo enrichment returned a work email for ${person.name}. No independent public source URL was returned.`, observedAt, confidence: .7 } });
  return contacts;
}
