import { describe, expect, it } from "vitest";
import type { DataProviderName, ResearchPolicy } from "@/lib/domain";
import { calculateResearchReadiness, normalizeDiscoveryQuerySeeds } from "./readiness";

const policy = (mode: ResearchPolicy["mode"], seedUrls: string[] = []): ResearchPolicy => ({ workspaceId: "workspace_1", mode, seedUrls, maxDepth: 2, maxPages: 25, crawlDelayMs: 1000, updatedAt: "2026-07-22T00:00:00Z" });
const providers = { openai: { connected: false }, anthropic: { connected: true }, gemini: { connected: false } };
const dataConnections = Object.fromEntries((["brave", "hunter", "prospeo", "apollo", "pdl"] as DataProviderName[]).map((provider) => [provider, { credentialAvailable: false }])) as Record<DataProviderName, { credentialAvailable: boolean }>;

describe("research readiness", () => {
  it("does not treat a different connected model as native search for the selected model", () => {
    const result = calculateResearchReadiness({ policy: policy("model_search"), selectedProvider: "openai", providers, customModels: [], dataConnections });
    expect(result).toMatchObject({ ready: false, nativeSearchCandidate: false, nativeSearchReady: false, crawlReady: false });
    expect(result.action).toMatch(/seed domains/i);
  });

  it("allows keyless seeded crawl fallback without claiming native model search", () => {
    const result = calculateResearchReadiness({ policy: policy("hybrid", ["https://acme.test/"]), selectedProvider: "codex_cli", providers, customModels: [], dataConnections });
    expect(result).toMatchObject({ ready: true, nativeSearchCandidate: false, nativeSearchReady: false, crawlReady: true });
  });

  it("labels an authenticated built-in API as a search candidate until the live model call succeeds", () => {
    const result = calculateResearchReadiness({ policy: policy("model_search"), selectedProvider: "anthropic", providers, customModels: [], dataConnections });
    expect(result).toMatchObject({ ready: true, nativeSearchCandidate: true, nativeSearchReady: false, selectedSearchProvider: "anthropic" });
  });

  it("normalizes and bounds run-specific research prompts", () => {
    expect(normalizeDiscoveryQuerySeeds(["  hiring   VP Ops  ", "hiring VP Ops", 2, "x".repeat(300)])).toEqual(["hiring VP Ops", "x".repeat(240)]);
  });
});
