import { getDataProviderKey } from "@/server/data-connections";
import { checkedJson, normalizeDomain, type CompanyCandidate, type DiscoveryContext, type PersonCandidate, type ProviderPage } from "@/server/enrichment/types";

const endpoint = "https://api.search.brave.com/res/v1/web/search";
const excludedHosts = new Set(["linkedin.com", "facebook.com", "instagram.com", "x.com", "twitter.com", "youtube.com", "crunchbase.com", "g2.com", "capterra.com", "wikipedia.org"]);

type BraveResult = { title?: string; url?: string; description?: string };

async function search(query: string, count: number, offset: number) {
  const key = await getDataProviderKey("brave") ?? process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return { results: [] as BraveResult[], exhausted: true };
  const response = await fetch(`${endpoint}?${new URLSearchParams({ q: query, count: String(Math.min(20, count)), offset: String(offset), text_decorations: "false", safesearch: "moderate" })}`, {
    headers: { Accept: "application/json", "X-Subscription-Token": key }, signal: AbortSignal.timeout(15_000),
  });
  const payload = await checkedJson(response, "brave") as { web?: { results?: BraveResult[] } };
  const results = payload.web?.results ?? [];
  return { results, exhausted: results.length < Math.min(20, count) };
}

function companyName(title: string, domain: string) {
  const part = title.split(/\s+[|–—-]\s+/)[0]?.trim();
  if (part && part.length <= 100) return part;
  return domain.split(".")[0].replace(/(^|[-_])\w/g, (value) => value.replace(/[-_]/, " ").toUpperCase());
}

export async function discoverCompanies(context: DiscoveryContext): Promise<ProviderPage<CompanyCandidate>> {
  const offset = Number.parseInt(context.cursor ?? "0", 10) || 0;
  const query = `${context.query} official company`;
  const { results, exhausted } = await search(query, context.limit, offset);
  const observedAt = new Date().toISOString();
  const items = results.flatMap((result) => {
    if (!result.url) return [];
    const domain = normalizeDomain(result.url);
    if (!domain || excludedHosts.has(domain) || [...excludedHosts].some((host) => domain.endsWith(`.${host}`))) return [];
    return [{
      provider: "brave" as const,
      providerRecordId: result.url,
      name: companyName(result.title ?? "", domain),
      domain,
      website: result.url,
      description: result.description,
      signal: result.description,
      source: { url: result.url, excerpt: result.description?.trim() || `Brave returned ${result.title ?? domain} for “${context.query}”.`, observedAt, confidence: .62 },
    }];
  });
  return { items, cursor: String(offset + results.length), exhausted };
}

export async function discoverPeople(context: DiscoveryContext): Promise<ProviderPage<PersonCandidate>> {
  const offset = Number.parseInt(context.cursor ?? "0", 10) || 0;
  const role = context.criteria.roleSeniorities.join(" OR ") || "VP OR Head OR Director OR Founder";
  const domains = context.companyDomains?.slice(0, 8).map((domain) => `site:linkedin.com/in \"${domain}\"`).join(" OR ");
  const query = domains ? `(${domains}) (${role})` : `${context.query} (${role}) decision maker`;
  const { results, exhausted } = await search(query, context.limit, offset);
  const observedAt = new Date().toISOString();
  const items = results.flatMap((result) => {
    if (!result.url || !result.title || !/linkedin\.com\/in\//i.test(result.url)) return [];
    const parts = result.title.split(/\s+[|–—-]\s+/).map((part) => part.trim()).filter(Boolean);
    const name = parts[0]; const roleText = parts[1] ?? "Publicly listed decision maker";
    if (!name || name.length > 100) return [];
    const description = result.description ?? result.title;
    const domain = context.companyDomains?.find((candidate) => description.toLowerCase().includes(candidate.split(".")[0]));
    // A search snippet is not enough to infer an employer. If the result does
    // not identify one of the requested companies, leave it unresolved rather
    // than attaching the person to the first domain in the batch.
    if (!domain) return [];
    return [{ provider: "brave" as const, providerRecordId: result.url, name, role: roleText, companyDomain: domain, profileUrl: result.url, source: { url: result.url, excerpt: description, observedAt, confidence: .5 } }];
  });
  return { items, cursor: String(offset + results.length), exhausted };
}
