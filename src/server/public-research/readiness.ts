import type { DataProviderName, ProviderName, ResearchPolicy } from "@/lib/domain";

type BuiltInConnectionMap = Record<"openai" | "anthropic" | "gemini", { connected: boolean }>;
type DataConnectionMap = Record<DataProviderName, { credentialAvailable: boolean }>;
type CustomSearchConnection = { id: string; live: boolean; capabilities: { nativeWebSearch: boolean } };

export type ResearchReadiness = {
  ready: boolean;
  licensedReady: boolean;
  nativeSearchCandidate: boolean;
  nativeSearchReady: boolean;
  crawlReady: boolean;
  selectedSearchProvider?: "openai" | "anthropic" | "gemini" | "custom";
  action?: string;
};

/**
 * A model is not web-search capable merely because an unrelated provider is
 * connected. This calculation follows the workspace's exact model selection.
 * Built-in API availability is still a capability candidate: the live call can
 * reject a model that does not support its provider's web-search tool, in which
 * case the worker falls back to saved public seeds or returns an actionable
 * error.
 */
export function calculateResearchReadiness(input: {
  policy: ResearchPolicy;
  selectedProvider: ProviderName;
  selectedModelConnectionId?: string;
  providers: BuiltInConnectionMap;
  customModels: CustomSearchConnection[];
  dataConnections: DataConnectionMap;
}): ResearchReadiness {
  const licensedReady = input.dataConnections.brave.credentialAvailable || input.dataConnections.hunter.credentialAvailable;
  const crawlReady = input.policy.seedUrls.length > 0;
  const selectedBuiltIn = input.selectedModelConnectionId
    ? undefined
    : (["openai", "anthropic", "gemini"] as const).find((provider) => provider === input.selectedProvider);
  const selectedCustom = input.selectedModelConnectionId
    ? input.customModels.find((connection) => connection.id === input.selectedModelConnectionId)
    : undefined;
  const customSearchReady = Boolean(selectedCustom?.live && selectedCustom.capabilities.nativeWebSearch);
  const nativeSearchCandidate = selectedBuiltIn ? input.providers[selectedBuiltIn].connected : customSearchReady;
  // Built-in keys are tested for authentication, not for a specific model's
  // web-search tool. Only a capability-tested custom connection is called
  // ready before the first research run.
  const nativeSearchReady = customSearchReady;
  const selectedSearchProvider = selectedBuiltIn ?? (customSearchReady ? "custom" : undefined);
  const ready = input.policy.mode === "licensed"
    ? licensedReady
    : input.policy.mode === "public_crawl"
      ? crawlReady
      : input.policy.mode === "model_search"
        ? nativeSearchCandidate || crawlReady
        : licensedReady || nativeSearchCandidate || crawlReady;
  const action = ready ? undefined
    : input.policy.mode === "licensed"
      ? "Connect Brave or Hunter, or change the workspace research mode."
      : input.policy.mode === "public_crawl"
        ? "Add at least one public company domain or source URL in Discover."
        : input.policy.mode === "model_search"
          ? "Select a tested model API with native web search, or add public seed domains for crawl fallback."
          : "Add a public company domain in Discover, connect Brave or Hunter, or select a tested model API with native web search.";
  return { ready, licensedReady, nativeSearchCandidate, nativeSearchReady, crawlReady, selectedSearchProvider, action };
}

export function normalizeDiscoveryQuerySeeds(values: unknown) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.flatMap((value) => typeof value === "string" ? [value.trim().replace(/\s+/g, " ")] : []).filter(Boolean))]
    .map((value) => value.slice(0, 240))
    .slice(0, 6);
}
