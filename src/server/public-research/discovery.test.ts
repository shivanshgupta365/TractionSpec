import { describe, expect, it, vi } from "vitest";
import type { ResearchPolicy, TargetCriteria } from "@/lib/domain";
import { discoverFromPublicResearch, PublicResearchConfigurationError } from "./discovery";

const policy = (mode: ResearchPolicy["mode"], seedUrls: string[] = []): ResearchPolicy => ({ workspaceId: "workspace_1", mode, seedUrls, maxDepth: 2, maxPages: 25, crawlDelayMs: 1000, updatedAt: "2026-07-22T00:00:00Z" });
const criteria: TargetCriteria = { id: "criteria_1", campaignId: "campaign_1", targetMode: "both", geographies: [], verticals: ["operations"], companySizes: [], signals: ["hiring"], roleSeniorities: ["VP"], desiredProof: "paid pilot", exclusions: [], createdAt: "2026-07-22T00:00:00Z", updatedAt: "2026-07-22T00:00:00Z" };

describe("public research discovery policy", () => {
  it("falls from model citations into a provenance-preserving crawl", async () => {
    const nativeSearch = vi.fn(async () => ({ provider: "openai" as const, model: "gpt", query: "q", answer: "Acme", searchQueries: ["Acme"], usage: {}, citations: [{ provider: "openai" as const, query: "q", url: "https://acme.test/", title: "Acme", excerpt: "Acme is hiring an operations leader.", observedAt: "2026-07-22T00:00:00Z" }] }));
    const crawl = vi.fn(async () => ({ seeds: ["https://acme.test/"], pages: [{ url: "https://acme.test/", title: "Acme | Operations", excerpt: "Acme is hiring. sales@acme.test", contentType: "text/html", depth: 0, fetchedAt: "2026-07-22T00:00:01Z", links: [], contacts: [{ kind: "company_email" as const, value: "sales@acme.test", sourceUrl: "https://acme.test/", sourceExcerpt: "sales@acme.test", observedAt: "2026-07-22T00:00:01Z", confidence: .7 }], people: [] }], contacts: [{ kind: "company_email" as const, value: "sales@acme.test", sourceUrl: "https://acme.test/", sourceExcerpt: "sales@acme.test", observedAt: "2026-07-22T00:00:01Z", confidence: .7 }], people: [], skipped: [], errors: [], exhausted: true }));
    const result = await discoverFromPublicResearch({ policy: policy("model_search"), selectedProvider: "openai", selectedModel: "gpt", targetMode: "both", criteria, queries: ["operations hiring"], limit: 25, nativeSearch, crawl });
    expect(result.companies[0]).toMatchObject({ provider: "openai_search", name: "Acme", domain: "acme.test" });
    expect(result.contacts[0]).toMatchObject({ provider: "public_crawl", value: "sales@acme.test", verification: "public_observed" });
    expect(crawl).toHaveBeenCalledWith(["https://acme.test/"], expect.objectContaining({ maxDepth: 2, maxPages: 25, delayMs: 1000 }));
  });

  it("requires seeds when no selected model search is available", async () => {
    await expect(discoverFromPublicResearch({ policy: policy("public_crawl"), selectedProvider: "codex_cli", selectedModel: "default", targetMode: "companies", criteria, queries: ["q"], limit: 25 })).rejects.toMatchObject({ code: "seed_urls_required" });
    await expect(discoverFromPublicResearch({ policy: policy("model_search"), selectedProvider: "codex_cli", selectedModel: "default", targetMode: "companies", criteria, queries: ["q"], limit: 25 })).rejects.toMatchObject({ code: "model_search_unavailable" });
    await expect(discoverFromPublicResearch({ policy: policy("hybrid"), selectedProvider: "codex_cli", selectedModel: "default", targetMode: "companies", criteria, queries: ["q"], limit: 25 })).rejects.toMatchObject({ code: "no_research_sources" });
  });

  it("uses saved public seeds when the selected model has no native search", async () => {
    const crawl = vi.fn(async () => ({ seeds: ["https://seed.test/"], pages: [{ url: "https://seed.test/", title: "Seed Systems", excerpt: "Seed Systems has a B2B operations team.", contentType: "text/html", depth: 0, fetchedAt: "2026-07-22T00:00:01Z", links: [], contacts: [], people: [] }], contacts: [], people: [], skipped: [], errors: [], exhausted: true }));
    const result = await discoverFromPublicResearch({ policy: policy("model_search", ["https://seed.test/"]), selectedProvider: "codex_cli", selectedModel: "default", targetMode: "companies", criteria, queries: ["q"], limit: 25, crawl });
    expect(result.companies).toEqual([expect.objectContaining({ domain: "seed.test", provider: "public_crawl" })]);
    expect(result.diagnostics).toContain("The selected model connection does not expose a supported native web-search API.");
  });

  it("applies continuation exclusions before the public result limit", async () => {
    const crawl = vi.fn(async () => ({ seeds: ["https://a.test/", "https://b.test/"], pages: [
      { url: "https://a.test/", title: "A", excerpt: "A operations", contentType: "text/html", depth: 0, fetchedAt: "2026-07-22T00:00:01Z", links: [], contacts: [], people: [] },
      { url: "https://b.test/", title: "B", excerpt: "B operations", contentType: "text/html", depth: 0, fetchedAt: "2026-07-22T00:00:02Z", links: [], contacts: [], people: [] },
    ], contacts: [], people: [], skipped: [], errors: [], exhausted: true }));
    const result = await discoverFromPublicResearch({ policy: policy("public_crawl", ["https://a.test/", "https://b.test/"]), selectedProvider: "codex_cli", selectedModel: "default", targetMode: "companies", criteria, queries: ["q"], limit: 1, excludeFingerprints: ["company:a.test"], crawl });
    expect(result.companies).toEqual([expect.objectContaining({ domain: "b.test" })]);
  });

  it("does not call keyless sources in licensed-only mode", async () => {
    const nativeSearch = vi.fn(); const crawl = vi.fn();
    const result = await discoverFromPublicResearch({ policy: policy("licensed", ["https://acme.test/"]), selectedProvider: "openai", selectedModel: "gpt", targetMode: "companies", criteria, queries: ["q"], limit: 25, nativeSearch, crawl });
    expect(result.companies).toEqual([]); expect(nativeSearch).not.toHaveBeenCalled(); expect(crawl).not.toHaveBeenCalled();
  });

  it("exposes stable configuration error codes", () => {
    expect(new PublicResearchConfigurationError("missing", "seed_urls_required")).toMatchObject({ code: "seed_urls_required" });
  });
});
