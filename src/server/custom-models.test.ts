import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

let directory = "";
const priorDirectory = process.env.TRACTIONSPEC_DATA_DIR;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "tractionspec-custom-model-"));
  process.env.TRACTIONSPEC_DATA_DIR = directory;
  vi.resetModules();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  const { closeStore } = await import("@/server/store");
  closeStore();
  if (priorDirectory === undefined) delete process.env.TRACTIONSPEC_DATA_DIR; else process.env.TRACTIONSPEC_DATA_DIR = priorDirectory;
  await rm(directory, { recursive: true, force: true });
});

describe("custom OpenAI-compatible model connections", () => {
  it("allows HTTPS and explicit loopback HTTP while blocking unsafe endpoints", async () => {
    const { validateCustomBaseUrl } = await import("./custom-models");
    expect(validateCustomBaseUrl("https://models.example/v1/")).toBe("https://models.example/v1");
    expect(validateCustomBaseUrl("http://127.0.0.1:11434/v1")).toBe("http://127.0.0.1:11434/v1");
    expect(() => validateCustomBaseUrl("http://models.example/v1")).toThrow(/localhost/i);
    expect(() => validateCustomBaseUrl("https://169.254.169.254/latest")).toThrow(/blocked/i);
    expect(() => validateCustomBaseUrl("file:///tmp/model")).toThrow(/HTTPS/i);
    expect(() => validateCustomBaseUrl("https://user:secret@models.example/v1")).toThrow(/credentials/i);
  });

  it("runs and capability-tests a keyless localhost Responses endpoint", async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { stream?: boolean; tools?: unknown[]; text?: unknown };
      if (body.stream) return new Response("data: {\"type\":\"response.output_text.delta\",\"delta\":\"OK\"}\n\n", { status: 200, headers: { "content-type": "text/event-stream" } });
      if (body.tools) return new Response(JSON.stringify({ output: [{ type: "function_call", name: "connection_test", arguments: "{}" }], usage: { input_tokens: 2, output_tokens: 1 } }), { status: 200 });
      if (body.text) return new Response(JSON.stringify({ output_text: "{\"ok\":true}", usage: { input_tokens: 2, output_tokens: 2 } }), { status: 200 });
      return new Response(JSON.stringify({ output_text: "OK", usage: { input_tokens: 2, output_tokens: 1 } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const { saveCustomModelConnection, testCustomModelConnection, runCustomModel } = await import("./custom-models");
    const saved = await saveCustomModelConnection({ displayName: "Local model", baseUrl: "http://localhost:11434/v1", compatibilityMode: "responses", modelId: "free-local" });
    const tested = await testCustomModelConnection(saved.id);
    expect(tested).toMatchObject({ live: true, keyHint: undefined, capabilities: { chat: true, structuredOutput: true, toolCalling: true, streaming: true, nativeWebSearch: false } });
    const result = await runCustomModel({ connectionId: saved.id, system: "test", prompt: "hello" });
    expect(result.text).toBe("OK");
    expect(fetchMock.mock.calls.every((call) => !(call[1].headers as Record<string, string>).authorization)).toBe(true);
  });

  it("normalizes a keyless Chat Completions response", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: "Hello from local chat" } }], usage: { prompt_tokens: 4, completion_tokens: 5 } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { saveCustomModelConnection, runCustomModel } = await import("./custom-models");
    const saved = await saveCustomModelConnection({ displayName: "Local chat", baseUrl: "http://127.0.0.1:1234/v1", compatibilityMode: "chat_completions", modelId: "local-chat" });
    const result = await runCustomModel({ connectionId: saved.id, system: "System context", prompt: "Hello" });
    expect(fetchMock.mock.calls[0][0]).toBe("http://127.0.0.1:1234/v1/chat/completions");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ model: "local-chat", messages: [{ role: "system", content: "System context" }, { role: "user", content: "Hello" }] });
    expect(result).toMatchObject({ text: "Hello from local chat", inputTokens: 4, outputTokens: 5 });
  });

  it("normalizes a custom endpoint timeout", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new DOMException("Timed out", "TimeoutError")), { once: true });
    })));
    const { saveCustomModelConnection, runCustomModel } = await import("./custom-models");
    const saved = await saveCustomModelConnection({ displayName: "Slow local", baseUrl: "http://localhost:11434/v1", compatibilityMode: "responses", modelId: "slow" });
    await expect(runCustomModel({ connectionId: saved.id, system: "test", prompt: "test", timeoutMs: 5 })).rejects.toThrow(/timed out/i);
  });
});
