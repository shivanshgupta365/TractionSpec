import { getStoredApiKey } from "@/server/connections";
import type { NativeSearchCitation, NativeSearchProvider, NativeSearchResult } from "./types";

export class ModelNativeSearchError extends Error {
  constructor(message: string, public readonly code: "not_configured" | "unsupported_provider" | "native_search_unavailable" | "rate_limited" | "quota" | "request_failed") {
    super(message); this.name = "ModelNativeSearchError";
  }
}

type Json = Record<string, unknown>;
export type ModelNativeSearchInput = {
  provider: NativeSearchProvider;
  model: string;
  query: string;
  maxSearches?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  apiKey?: string;
  observedAt?: string;
};

const defaultModels: Record<NativeSearchProvider, string> = {
  openai: "gpt-5.6",
  anthropic: "claude-sonnet-4-6",
  gemini: "gemini-3.6-flash",
};

function object(value: unknown): Json | undefined { return value && typeof value === "object" && !Array.isArray(value) ? value as Json : undefined; }
function array(value: unknown) { return Array.isArray(value) ? value : []; }
function text(value: unknown) { return typeof value === "string" ? value : ""; }
function number(value: unknown) { return typeof value === "number" && Number.isFinite(value) ? value : undefined; }

function normalizeCitationUrl(value: unknown) {
  try { const url = new URL(text(value)); return /^https?:$/.test(url.protocol) ? url.toString() : undefined; } catch { return undefined; }
}

function dedupeCitations(citations: NativeSearchCitation[]) {
  const result = new Map<string, NativeSearchCitation>();
  for (const citation of citations) {
    const previous = result.get(citation.url);
    const previousIsPlaceholder = previous?.excerpt.startsWith("Web search result returned by");
    const nextIsPlaceholder = citation.excerpt.startsWith("Web search result returned by");
    if (!previous || (previousIsPlaceholder && !nextIsPlaceholder) || (previousIsPlaceholder === nextIsPlaceholder && citation.excerpt.length > previous.excerpt.length)) result.set(citation.url, citation);
  }
  return [...result.values()];
}

export function parseOpenAiSearch(payload: unknown, query: string, model: string, observedAt: string): NativeSearchResult {
  const root = object(payload) ?? {}; const answerParts: string[] = []; const citations: NativeSearchCitation[] = []; const searchQueries: string[] = [];
  for (const itemValue of array(root.output)) {
    const item = object(itemValue) ?? {};
    if (item.type === "web_search_call") {
      const action = object(item.action); const queryValue = text(action?.query); if (queryValue) searchQueries.push(queryValue);
      for (const value of array(action?.queries)) if (text(value)) searchQueries.push(text(value));
    }
    if (item.type !== "message") continue;
    for (const contentValue of array(item.content)) {
      const content = object(contentValue) ?? {}; const partText = text(content.text); if (partText) answerParts.push(partText);
      for (const annotationValue of array(content.annotations)) {
        const annotation = object(annotationValue) ?? {}; if (annotation.type !== "url_citation") continue;
        const nested = object(annotation.url_citation); const source = nested ?? annotation; const url = normalizeCitationUrl(source.url); if (!url) continue;
        const start = number(source.start_index); const end = number(source.end_index); const excerpt = start !== undefined && end !== undefined && end > start ? partText.slice(start, end) : partText.slice(0, 240);
        citations.push({ provider: "openai", query, url, title: text(source.title) || new URL(url).hostname, excerpt: excerpt.trim().slice(0, 500), observedAt });
      }
    }
  }
  const usage = object(root.usage) ?? {};
  return { provider: "openai", model, query, answer: answerParts.join("\n").trim(), citations: dedupeCitations(citations), searchQueries: [...new Set(searchQueries)], usage: { inputTokens: number(usage.input_tokens), outputTokens: number(usage.output_tokens) } };
}

export function parseAnthropicSearch(payload: unknown, query: string, model: string, observedAt: string): NativeSearchResult {
  const root = object(payload) ?? {}; const answerParts: string[] = []; const citations: NativeSearchCitation[] = []; const searchQueries: string[] = [];
  for (const blockValue of array(root.content)) {
    const block = object(blockValue) ?? {};
    if (block.type === "server_tool_use" && block.name === "web_search") { const used = text(object(block.input)?.query); if (used) searchQueries.push(used); }
    if (block.type === "web_search_tool_result") {
      const content = Array.isArray(block.content) ? block.content : [];
      for (const resultValue of content) {
        const result = object(resultValue) ?? {}; if (result.type !== "web_search_result") continue;
        const url = normalizeCitationUrl(result.url); if (!url) continue;
        citations.push({ provider: "anthropic", query, url, title: text(result.title) || new URL(url).hostname, excerpt: "Web search result returned by the connected Claude model.", observedAt });
      }
    }
    if (block.type !== "text") continue;
    const partText = text(block.text); if (partText) answerParts.push(partText);
    for (const citationValue of array(block.citations)) {
      const citation = object(citationValue) ?? {}; if (citation.type !== "web_search_result_location") continue;
      const url = normalizeCitationUrl(citation.url); if (!url) continue;
      citations.push({ provider: "anthropic", query, url, title: text(citation.title) || new URL(url).hostname, excerpt: text(citation.cited_text).trim().slice(0, 500) || partText.slice(0, 240), observedAt });
    }
  }
  const usage = object(root.usage) ?? {}; const serverUsage = object(usage.server_tool_use) ?? {};
  return { provider: "anthropic", model, query, answer: answerParts.join("\n").trim(), citations: dedupeCitations(citations), searchQueries: [...new Set(searchQueries)], usage: { inputTokens: number(usage.input_tokens), outputTokens: number(usage.output_tokens), searchRequests: number(serverUsage.web_search_requests) } };
}

export function parseGeminiSearch(payload: unknown, query: string, model: string, observedAt: string): NativeSearchResult {
  const root = object(payload) ?? {}; const answerParts: string[] = []; const citations: NativeSearchCitation[] = []; const searchQueries: string[] = [];
  for (const stepValue of array(root.steps)) {
    const step = object(stepValue) ?? {};
    if (step.type === "google_search_call") for (const value of array(object(step.arguments)?.queries)) if (text(value)) searchQueries.push(text(value));
    if (step.type !== "model_output") continue;
    for (const blockValue of array(step.content)) {
      const block = object(blockValue) ?? {}; if (block.type !== "text") continue;
      const partText = text(block.text); if (partText) answerParts.push(partText);
      for (const annotationValue of array(block.annotations)) {
        const annotation = object(annotationValue) ?? {}; if (annotation.type !== "url_citation") continue;
        const url = normalizeCitationUrl(annotation.url); if (!url) continue;
        const start = number(annotation.start_index ?? annotation.startIndex); const end = number(annotation.end_index ?? annotation.endIndex); const excerpt = start !== undefined && end !== undefined && end > start ? partText.slice(start, end) : partText.slice(0, 240);
        citations.push({ provider: "gemini", query, url, title: text(annotation.title) || new URL(url).hostname, excerpt: excerpt.trim().slice(0, 500), observedAt });
      }
    }
  }
  const usage = object(root.usage) ?? object(root.usageMetadata) ?? {};
  return { provider: "gemini", model, query, answer: text(root.output_text) || text(root.outputText) || answerParts.join("\n").trim(), citations: dedupeCitations(citations), searchQueries: [...new Set(searchQueries)], usage: { inputTokens: number(usage.input_tokens ?? usage.inputTokenCount ?? usage.promptTokenCount), outputTokens: number(usage.output_tokens ?? usage.outputTokenCount ?? usage.candidatesTokenCount) } };
}

async function configuredApiKey(provider: NativeSearchProvider, explicit?: string) {
  if (explicit) return explicit;
  const environment = provider === "openai" ? process.env.OPENAI_API_KEY : provider === "anthropic" ? process.env.ANTHROPIC_API_KEY : process.env.GEMINI_API_KEY;
  return environment ?? await getStoredApiKey(provider);
}

async function readResponse(response: Response, provider: NativeSearchProvider) {
  const raw = await response.text(); let payload: unknown;
  try { payload = JSON.parse(raw); } catch { payload = { error: { message: raw.slice(0, 500) } }; }
  if (response.ok) return payload;
  const message = text(object(object(payload)?.error)?.message) || `${provider} native web search failed (${response.status}).`;
  if (response.status === 429) throw new ModelNativeSearchError(message, "rate_limited");
  if (response.status === 402 || /quota|credit|billing/i.test(message)) throw new ModelNativeSearchError(message, "quota");
  if (response.status === 400 && /web.?search|tool|not (?:available|supported)|disabled/i.test(message)) throw new ModelNativeSearchError(message, "native_search_unavailable");
  throw new ModelNativeSearchError(message, "request_failed");
}

export async function modelNativeSearch(input: ModelNativeSearchInput): Promise<NativeSearchResult> {
  const query = input.query.trim(); if (!query) throw new ModelNativeSearchError("A search query is required.", "request_failed");
  const key = await configuredApiKey(input.provider, input.apiKey); if (!key) throw new ModelNativeSearchError(`Connect a ${input.provider} API key before using model-native search.`, "not_configured");
  const fetchImpl = input.fetchImpl ?? fetch; const model = input.model && input.model !== "default" ? input.model : defaultModels[input.provider]; const observedAt = input.observedAt ?? new Date().toISOString();
  const timeout = AbortSignal.timeout(60_000); const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout; let response: Response;
  if (input.provider === "openai") response = await fetchImpl("https://api.openai.com/v1/responses", { method: "POST", signal, headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ model, tools: [{ type: "web_search", search_context_size: "low" }], tool_choice: "auto", input: query, store: false }) });
  else if (input.provider === "anthropic") response = await fetchImpl("https://api.anthropic.com/v1/messages", { method: "POST", signal, headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: 1800, messages: [{ role: "user", content: query }], tools: [{ type: "web_search_20250305", name: "web_search", max_uses: Math.max(1, Math.min(5, input.maxSearches ?? 3)) }] }) });
  else response = await fetchImpl("https://generativelanguage.googleapis.com/v1beta/interactions", { method: "POST", signal, headers: { "x-goog-api-key": key, "content-type": "application/json" }, body: JSON.stringify({ model, input: query, tools: [{ type: "google_search" }] }) });
  const payload = await readResponse(response, input.provider);
  const result = input.provider === "openai" ? parseOpenAiSearch(payload, query, model, observedAt) : input.provider === "anthropic" ? parseAnthropicSearch(payload, query, model, observedAt) : parseGeminiSearch(payload, query, model, observedAt);
  if (!result.citations.length) throw new ModelNativeSearchError(`${input.provider} returned no cited public sources for this query. Refine the criteria or add seed URLs.`, "native_search_unavailable");
  return result;
}

export function supportsModelNativeSearch(provider: string): provider is NativeSearchProvider {
  return provider === "openai" || provider === "anthropic" || provider === "gemini";
}
