import { describe, expect, it, vi } from "vitest";
import { modelNativeSearch, parseAnthropicSearch, parseGeminiSearch, parseOpenAiSearch } from "./model-search";

const observedAt = "2026-07-22T00:00:00Z";

describe("model-native search adapters", () => {
  it("normalizes OpenAI citations and searched queries", () => {
    const result = parseOpenAiSearch({ output: [
      { type: "web_search_call", action: { type: "search", query: "B2B ops startups" } },
      { type: "message", content: [{ type: "output_text", text: "Acme is hiring operations leaders.", annotations: [{ type: "url_citation", start_index: 0, end_index: 32, url: "https://acme.test/news", title: "Acme news" }] }] },
    ], usage: { input_tokens: 12, output_tokens: 8 } }, "B2B ops startups", "gpt-5.6", observedAt);
    expect(result).toMatchObject({ provider: "openai", searchQueries: ["B2B ops startups"], usage: { inputTokens: 12, outputTokens: 8 } });
    expect(result.citations).toEqual([expect.objectContaining({ url: "https://acme.test/news", title: "Acme news", excerpt: "Acme is hiring operations leader" })]);
  });

  it("normalizes Claude and Gemini citation shapes", () => {
    const claude = parseAnthropicSearch({ content: [
      { type: "server_tool_use", name: "web_search", input: { query: "Acme leadership" } },
      { type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://acme.test/team", title: "Team" }] },
      { type: "text", text: "Ada leads operations.", citations: [{ type: "web_search_result_location", url: "https://acme.test/team", title: "Team", cited_text: "Ada Buyer, VP Operations" }] },
    ], usage: { input_tokens: 20, output_tokens: 10, server_tool_use: { web_search_requests: 1 } } }, "Acme leadership", "claude-sonnet-4-6", observedAt);
    const gemini = parseGeminiSearch({ steps: [
      { type: "google_search_call", arguments: { queries: ["Acme launch"] } },
      { type: "model_output", content: [{ type: "text", text: "Acme launched.", annotations: [{ type: "url_citation", url: "https://acme.test/news", title: "News", start_index: 0, end_index: 14 }] }] },
    ] }, "Acme launch", "gemini-3.6-flash", observedAt);
    expect(claude.citations).toEqual([expect.objectContaining({ url: "https://acme.test/team", excerpt: "Ada Buyer, VP Operations" })]);
    expect(claude.usage.searchRequests).toBe(1);
    expect(gemini.searchQueries).toEqual(["Acme launch"]);
    expect(gemini.citations[0]).toMatchObject({ url: "https://acme.test/news", excerpt: "Acme launched." });
  });

  it("uses the connected provider's native search tool and never silently switches providers", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ output: [
      { type: "web_search_call", action: { query: "buyer signals" } },
      { type: "message", content: [{ type: "output_text", text: "Signal", annotations: [{ type: "url_citation", url: "https://signal.test/", title: "Signal" }] }] },
    ] }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    const result = await modelNativeSearch({ provider: "openai", model: "gpt-test", query: "buyer signals", apiKey: "test-key", fetchImpl, observedAt });
    expect(result.provider).toBe("openai");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, request] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(JSON.parse(String(request.body))).toMatchObject({ model: "gpt-test", tools: [{ type: "web_search" }] });
  });

  it("returns an explicit capability error when a model produces no citations", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: "No citations" }] }] }), { status: 200 })) as unknown as typeof fetch;
    await expect(modelNativeSearch({ provider: "openai", model: "gpt-test", query: "buyer signals", apiKey: "test-key", fetchImpl })).rejects.toMatchObject({ code: "native_search_unavailable" });
  });
});
