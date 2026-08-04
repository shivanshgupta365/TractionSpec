import type { ResearchEvidenceProviderName, ResearchPolicy, TargetCriteria, TargetMode } from "@/lib/domain";
import type { CompanyCandidate, ContactCandidate, PersonCandidate } from "@/server/enrichment/types";
import { companyFingerprint, normalizeDomain } from "@/server/enrichment/types";
import { crawlPublicSources, type PublicCrawlerOptions } from "./crawler";
import { modelNativeSearch, supportsModelNativeSearch, type ModelNativeSearchInput } from "./model-search";
import type { NativeSearchCitation, NativeSearchResult, PublicCrawlResult } from "./types";

export class PublicResearchConfigurationError extends Error {
  constructor(message: string, public readonly code: "seed_urls_required" | "model_search_unavailable" | "no_research_sources" | "no_public_results") {
    super(message); this.name = "PublicResearchConfigurationError";
  }
}

export type PublicDiscoveryInput = {
  policy: ResearchPolicy;
  selectedProvider: string;
  selectedModel: string;
  targetMode: TargetMode;
  criteria: TargetCriteria;
  queries: string[];
  limit: number;
  excludeFingerprints?: string[];
  signal?: AbortSignal;
  crawlerOptions?: Omit<PublicCrawlerOptions, "maxDepth" | "maxPages" | "delayMs" | "signal">;
  nativeSearch?: (input: ModelNativeSearchInput) => Promise<NativeSearchResult>;
  crawl?: typeof crawlPublicSources;
};

export type PublicDiscoveryResult = {
  companies: CompanyCandidate[];
  people: PersonCandidate[];
  contacts: ContactCandidate[];
  citations: NativeSearchCitation[];
  pages: PublicCrawlResult["pages"];
  diagnostics: string[];
  usage: Array<{ provider: ResearchEvidenceProviderName; searchRequests: number; inputTokens?: number; outputTokens?: number; resultCount: number }>;
};

function providerName(provider: string): ResearchEvidenceProviderName {
  if (provider === "openai") return "openai_search";
  if (provider === "anthropic") return "anthropic_search";
  return "gemini_search";
}

function distinctUrls(values: string[]) {
  const result = new Map<string, string>();
  for (const value of values) {
    try { const url = new URL(value); url.hash = ""; if (/^https?:$/.test(url.protocol)) result.set(url.toString(), url.toString()); } catch { /* invalid seeds are rejected by policy updates */ }
  }
  return [...result.values()];
}

function displayName(title: string, domain: string) {
  const cleaned = title.split(/\s+[|–—]\s+|\s+-\s+/)[0].replace(/\b(?:home|official site|homepage)\b/gi, "").trim();
  if (cleaned.length >= 2 && cleaned.length <= 120 && !/^www\./i.test(cleaned)) return cleaned;
  const label = domain.split(".")[0].replace(/[-_]+/g, " "); return label.replace(/\b\w/g, (character) => character.toUpperCase());
}

function materializeCrawl(crawl: PublicCrawlResult, citations: NativeSearchCitation[], campaignLimit: number, excludedFingerprints: ReadonlySet<string>) {
  const companies: CompanyCandidate[] = []; const companyDomains = new Set<string>();
  for (const page of crawl.pages) {
    const domain = normalizeDomain(page.url); if (!domain || companyDomains.has(domain) || excludedFingerprints.has(companyFingerprint(domain))) continue; companyDomains.add(domain);
    const relatedCitation = citations.find((citation) => normalizeDomain(citation.url) === domain);
    companies.push({
      provider: relatedCitation ? providerName(relatedCitation.provider) : "public_crawl",
      providerRecordId: relatedCitation?.url ?? page.url,
      name: displayName(page.title, domain), domain, website: new URL(page.url).origin,
      description: page.excerpt.slice(0, 600), signal: relatedCitation?.excerpt || page.excerpt.slice(0, 400),
      source: { url: page.url, excerpt: [relatedCitation?.excerpt, page.excerpt].filter(Boolean).join("\n\n").slice(0, 1_800), observedAt: page.fetchedAt, confidence: relatedCitation ? .76 : .7 },
    });
    if (companies.length >= campaignLimit) break;
  }
  const people: PersonCandidate[] = crawl.people.flatMap((person) => {
    const companyDomain = normalizeDomain(person.sourceUrl); if (!companyDomain || !person.role) return [];
    return [{ provider: "public_crawl" as const, providerRecordId: person.profileUrl ?? `${person.sourceUrl}#${person.name}`, name: person.name, role: person.role, companyDomain, profileUrl: person.profileUrl, source: { url: person.sourceUrl, excerpt: person.sourceExcerpt, observedAt: person.observedAt, confidence: person.confidence } }];
  }).slice(0, campaignLimit);
  const contacts: ContactCandidate[] = crawl.contacts.flatMap((contact) => {
    const companyDomain = normalizeDomain(contact.sourceUrl); if (!companyDomain) return [];
    return [{ provider: "public_crawl" as const, originType: "public_web" as const, providerRecordId: `${contact.sourceUrl}#${contact.kind}:${contact.value}`, companyDomain, personName: contact.personName, kind: contact.kind, value: contact.value, verification: "public_observed" as const, confidence: contact.confidence, source: { url: contact.sourceUrl, excerpt: contact.sourceExcerpt, observedAt: contact.observedAt, confidence: contact.confidence } }];
  });
  return { companies, people, contacts };
}

export async function discoverFromPublicResearch(input: PublicDiscoveryInput): Promise<PublicDiscoveryResult> {
  if (input.policy.mode === "licensed") return { companies: [], people: [], contacts: [], citations: [], pages: [], diagnostics: ["Research policy is licensed-provider only."], usage: [] };
  const diagnostics: string[] = []; const searches: NativeSearchResult[] = []; const search = input.nativeSearch ?? modelNativeSearch;
  if (input.policy.mode === "model_search" || input.policy.mode === "hybrid") {
    if (!supportsModelNativeSearch(input.selectedProvider)) diagnostics.push("The selected model connection does not expose a supported native web-search API.");
    else {
      const rawQueries = input.targetMode === "companies" ? input.queries.slice(0, 1) : input.queries.slice(0, 2);
      for (const rawQuery of rawQueries) {
        const query = `${rawQuery}\nReturn current, relevant B2B targets. Prefer official company websites and official leadership/team pages. Cite every website. Do not invent names, roles, domains, emails, or phone numbers.`;
        try { searches.push(await search({ provider: input.selectedProvider, model: input.selectedModel, query, maxSearches: 4, signal: input.signal })); }
        catch (error) { diagnostics.push(error instanceof Error ? error.message : "Model-native search failed."); }
      }
    }
  }
  const citations = [...new Map(searches.flatMap((result) => result.citations).map((citation) => [citation.url, citation])).values()];
  const crawlSeeds = distinctUrls([...input.policy.seedUrls, ...citations.map((citation) => citation.url)]);
  if (!crawlSeeds.length) {
    if (input.policy.mode === "public_crawl") throw new PublicResearchConfigurationError("Public-crawl mode needs at least one public seed URL. Add company domains or source URLs in Discover.", "seed_urls_required");
    if (input.policy.mode === "model_search") throw new PublicResearchConfigurationError(`The selected model produced no cited public URLs. Add a public company domain in Discover for crawl fallback, or select an API/model with native search. ${diagnostics.join(" ")}`.trim(), "model_search_unavailable");
    throw new PublicResearchConfigurationError(`No licensed results, model-search citations, or seed URLs are available. Add a public company domain in Discover, connect Brave or Hunter, or select a model API with native search. ${diagnostics.join(" ")}`.trim(), "no_research_sources");
  }
  const crawl = input.crawl ?? crawlPublicSources;
  const crawled = await crawl(crawlSeeds, { ...input.crawlerOptions, maxDepth: input.policy.maxDepth, maxPages: input.policy.maxPages, delayMs: input.policy.crawlDelayMs, signal: input.signal });
  diagnostics.push(...crawled.skipped.map((item) => `${item.url}: ${item.reason}`), ...crawled.errors.map((item) => `${item.url}: ${item.message}`));
  const materialized = materializeCrawl(crawled, citations, input.limit, new Set(input.excludeFingerprints ?? []));
  if (!materialized.companies.length) throw new PublicResearchConfigurationError(`Public research completed without a materializable company page. ${diagnostics.join(" ")}`.trim(), "no_public_results");
  const usage = [
    ...searches.map((result) => ({ provider: providerName(result.provider), searchRequests: result.usage.searchRequests ?? Math.max(1, result.searchQueries.length), inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, resultCount: result.citations.length })),
    { provider: "public_crawl" as const, searchRequests: crawled.pages.length, resultCount: crawled.pages.length },
  ];
  return { ...materialized, citations, pages: crawled.pages, diagnostics, usage };
}
