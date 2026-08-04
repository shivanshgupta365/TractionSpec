import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { z } from "zod";
import { getDatabase } from "@/server/store";
import { deleteSecret, getSecret, setSecret } from "@/server/keychain";

export const customCompatibilityModes = ["responses", "chat_completions"] as const;
export type CustomCompatibilityMode = (typeof customCompatibilityModes)[number];
export type CustomModelCapabilities = {
  chat: boolean;
  structuredOutput: boolean;
  toolCalling: boolean;
  streaming: boolean;
  nativeWebSearch: boolean;
};

export type CustomModelConnection = {
  id: string;
  displayName: string;
  baseUrl: string;
  compatibilityMode: CustomCompatibilityMode;
  modelId: string;
  keyHint?: string;
  capabilities: CustomModelCapabilities;
  testedAt?: string;
  live: boolean;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
};

export const customConnectionInputSchema = z.object({
  id: z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  displayName: z.string().trim().min(1).max(120),
  baseUrl: z.string().trim().min(1).max(2_000),
  compatibilityMode: z.enum(customCompatibilityModes),
  modelId: z.string().trim().min(1).max(240),
  apiKey: z.string().trim().max(4_000).optional(),
});

type ConnectionRow = {
  id: string;
  display_name: string;
  base_url: string;
  compatibility_mode: CustomCompatibilityMode;
  model_id: string;
  key_hint: string | null;
  capabilities_json: string;
  tested_at: string | null;
  live: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
};

const emptyCapabilities = (): CustomModelCapabilities => ({
  chat: false,
  structuredOutput: false,
  toolCalling: false,
  streaming: false,
  nativeWebSearch: false,
});

const parseCapabilities = (value: string): CustomModelCapabilities => {
  try { return { ...emptyCapabilities(), ...JSON.parse(value) as Partial<CustomModelCapabilities> }; }
  catch { return emptyCapabilities(); }
};

const mapConnection = (row: ConnectionRow): CustomModelConnection => ({
  id: row.id,
  displayName: row.display_name,
  baseUrl: row.base_url,
  compatibilityMode: row.compatibility_mode,
  modelId: row.model_id,
  keyHint: row.key_hint ?? undefined,
  capabilities: parseCapabilities(row.capabilities_json),
  testedAt: row.tested_at ?? undefined,
  live: Boolean(row.live),
  lastError: row.last_error ?? undefined,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

function isLoopbackHostname(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized === "localhost" || normalized.endsWith(".localhost") || normalized === "::1") return true;
  if (isIP(normalized) === 4) return normalized.split(".")[0] === "127";
  return false;
}

function unsafeAddress(address: string) {
  const normalized = address.toLowerCase();
  if (isLoopbackHostname(normalized)) return false;
  if (isIP(normalized) === 4) {
    const [a, b] = normalized.split(".").map(Number);
    return a === 0 || a >= 224 || (a === 169 && b === 254);
  }
  if (isIP(normalized) === 6) {
    return normalized === "::" || normalized.startsWith("fe80:") || normalized.startsWith("ff");
  }
  return false;
}

/**
 * Validate a user-managed OpenAI-compatible endpoint before any request.
 * Public endpoints must use HTTPS. Plain HTTP is deliberately limited to an
 * explicit loopback host so the desktop app cannot become a network pivot.
 */
export function validateCustomBaseUrl(value: string) {
  let url: URL;
  try { url = new URL(value); }
  catch { throw new Error("Enter a valid absolute model API URL."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Custom model endpoints must use HTTPS, or HTTP on localhost.");
  if (url.username || url.password) throw new Error("Do not put credentials in the model API URL. Use the API key field.");
  if (url.hash || url.search) throw new Error("The model API base URL cannot contain a query string or fragment.");
  if (url.protocol === "http:" && !isLoopbackHostname(url.hostname)) throw new Error("Plain HTTP is allowed only for an explicit localhost endpoint.");
  if (unsafeAddress(url.hostname)) throw new Error("Link-local, unspecified, and multicast model endpoints are blocked.");
  url.pathname = url.pathname.replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

/** Revalidate DNS immediately before a network call to block metadata and
 * link-local rebinding. HTTPS endpoints on private networks remain supported. */
export async function assertSafeResolvedEndpoint(baseUrl: string) {
  const url = new URL(validateCustomBaseUrl(baseUrl));
  if (isLoopbackHostname(url.hostname)) return;
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(({ address }) => unsafeAddress(address))) {
    throw new Error("The model endpoint resolved to a blocked network address.");
  }
}

export function customModelEndpoint(connection: Pick<CustomModelConnection, "baseUrl" | "compatibilityMode">) {
  const suffix = connection.compatibilityMode === "responses" ? "responses" : "chat/completions";
  return `${connection.baseUrl.replace(/\/$/, "")}/${suffix}`;
}

export function listCustomModelConnections() {
  const rows = getDatabase().prepare("SELECT * FROM custom_model_connections ORDER BY created_at ASC").all() as ConnectionRow[];
  return rows.map(mapConnection);
}

export function getCustomModelConnection(id: string) {
  const row = getDatabase().prepare("SELECT * FROM custom_model_connections WHERE id=?").get(id) as ConnectionRow | undefined;
  return row ? mapConnection(row) : undefined;
}

export async function saveCustomModelConnection(raw: unknown) {
  const input = customConnectionInputSchema.parse(raw);
  const now = new Date().toISOString();
  const id = input.id ?? `custom_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`;
  const previous = getCustomModelConnection(id);
  const baseUrl = validateCustomBaseUrl(input.baseUrl);
  const keyHint = input.apiKey ? `••••${input.apiKey.slice(-4)}` : previous?.keyHint;
  getDatabase().prepare(`INSERT INTO custom_model_connections(
    id,display_name,base_url,compatibility_mode,model_id,key_hint,capabilities_json,tested_at,live,last_error,created_at,updated_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name,base_url=excluded.base_url,
    compatibility_mode=excluded.compatibility_mode,model_id=excluded.model_id,key_hint=excluded.key_hint,
    capabilities_json='{}',tested_at=NULL,live=0,last_error=NULL,updated_at=excluded.updated_at`).run(
      id, input.displayName, baseUrl, input.compatibilityMode, input.modelId, keyHint ?? null,
      "{}", null, 0, null, previous?.createdAt ?? now, now,
    );
  if (input.apiKey) await setSecret(`custom-model:${id}`, input.apiKey);
  return getCustomModelConnection(id)!;
}

export async function removeCustomModelConnection(id: string) {
  const result = getDatabase().prepare("DELETE FROM custom_model_connections WHERE id=?").run(id);
  await deleteSecret(`custom-model:${id}`);
  return result.changes > 0;
}

export async function customModelHeaders(id: string) {
  const apiKey = await getSecret(`custom-model:${id}`);
  return {
    "content-type": "application/json",
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  };
}

function textFromPayload(payload: unknown) {
  const value = payload as {
    output_text?: string;
    output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }>; name?: string }>;
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }>; tool_calls?: unknown[] } }>;
  };
  if (typeof value.output_text === "string") return value.output_text;
  const responseText = value.output?.flatMap((item) => item.content ?? []).map((item) => item.text ?? "").join("");
  if (responseText) return responseText;
  const content = value.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((item) => item.text ?? "").join("");
  return "";
}

export type CustomModelRunResult = { text: string; raw: unknown; inputTokens?: number; outputTokens?: number };

export async function runCustomModel(input: {
  connectionId: string;
  system: string;
  prompt: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  jsonSchema?: Record<string, unknown>;
  tools?: Array<Record<string, unknown>>;
}): Promise<CustomModelRunResult> {
  const connection = getCustomModelConnection(input.connectionId);
  if (!connection) throw new Error("The selected custom model connection no longer exists.");
  await assertSafeResolvedEndpoint(connection.baseUrl);
  const headers = await customModelHeaders(connection.id);
  const body = connection.compatibilityMode === "responses"
    ? {
        model: connection.modelId,
        instructions: input.system,
        input: input.prompt,
        store: false,
        ...(input.jsonSchema ? { text: { format: { type: "json_schema", name: "tractionspec_output", strict: true, schema: input.jsonSchema } } } : {}),
        ...(input.tools?.length ? { tools: input.tools } : {}),
      }
    : {
        model: connection.modelId,
        messages: [{ role: "system", content: input.system }, { role: "user", content: input.prompt }],
        ...(input.jsonSchema ? { response_format: { type: "json_schema", json_schema: { name: "tractionspec_output", strict: true, schema: input.jsonSchema } } } : {}),
        ...(input.tools?.length ? { tools: input.tools.map((tool) => ({ type: "function", function: tool })) } : {}),
      };
  const timeoutSignal = AbortSignal.timeout(Math.max(1, Math.min(300_000, input.timeoutMs ?? 120_000)));
  const signal = input.signal ? AbortSignal.any([input.signal, timeoutSignal]) : timeoutSignal;
  let response: Response;
  try { response = await fetch(customModelEndpoint(connection), { method: "POST", headers, body: JSON.stringify(body), signal, redirect: "error" }); }
  catch (error) {
    if (timeoutSignal.aborted && !input.signal?.aborted) throw new Error("The custom model request timed out.");
    throw error;
  }
  const rawText = await response.text();
  let payload: unknown;
  try { payload = rawText ? JSON.parse(rawText) : {}; }
  catch { payload = { rawText }; }
  if (!response.ok) {
    const detail = rawText.slice(0, 1_000)
      .replace(/(?:sk|key|token)-[A-Za-z0-9_-]+/gi, "[redacted]")
      .replace(/("?(?:api[_-]?key|authorization|access[_-]?token)"?\s*[:=]\s*")([^"]+)/gi, "$1[redacted]");
    throw new Error(`Custom model request failed (${response.status})${detail ? `: ${detail}` : "."}`);
  }
  const usage = (payload as { usage?: { input_tokens?: number; output_tokens?: number; prompt_tokens?: number; completion_tokens?: number } }).usage;
  return {
    text: textFromPayload(payload),
    raw: payload,
    inputTokens: usage?.input_tokens ?? usage?.prompt_tokens,
    outputTokens: usage?.output_tokens ?? usage?.completion_tokens,
  };
}

async function probe(input: Parameters<typeof runCustomModel>[0]) {
  try { return await runCustomModel(input); }
  catch { return undefined; }
}

async function probeStreaming(connection: CustomModelConnection) {
  try {
    await assertSafeResolvedEndpoint(connection.baseUrl);
    const headers = await customModelHeaders(connection.id);
    const body = connection.compatibilityMode === "responses"
      ? { model: connection.modelId, input: "Reply with OK.", stream: true, store: false }
      : { model: connection.modelId, messages: [{ role: "user", content: "Reply with OK." }], stream: true };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(customModelEndpoint(connection), { method: "POST", headers, body: JSON.stringify(body), signal: controller.signal, redirect: "error" });
      const contentType = response.headers.get("content-type") ?? "";
      const reader = response.body?.getReader();
      const first = await reader?.read();
      await reader?.cancel().catch(() => undefined);
      return response.ok && contentType.includes("text/event-stream") && Boolean(first && !first.done);
    } finally { clearTimeout(timeout); }
  } catch { return false; }
}

/** Extended probes are intentionally explicit: they may consume a handful of
 * provider tokens and are only run when the user clicks Test connection. */
export async function testCustomModelConnection(id: string) {
  const connection = getCustomModelConnection(id);
  if (!connection) throw new Error("Custom model connection not found.");
  const now = new Date().toISOString();
  try {
    const chat = await runCustomModel({ connectionId: id, system: "You are a connection test.", prompt: "Reply with exactly OK.", timeoutMs: 20_000 });
    if (!chat.text.trim()) throw new Error("The endpoint returned no assistant text.");
    const structured = await probe({
      connectionId: id,
      system: "Return the requested JSON.",
      prompt: "Return {\"ok\":true}.",
      timeoutMs: 20_000,
      jsonSchema: { type: "object", additionalProperties: false, properties: { ok: { type: "boolean" } }, required: ["ok"] },
    });
    const tool = await probe({
      connectionId: id,
      system: "Call the supplied function.",
      prompt: "Call connection_test now.",
      timeoutMs: 20_000,
      tools: [{ name: "connection_test", description: "Connection capability probe", parameters: { type: "object", additionalProperties: false, properties: {}, required: [] } }],
    });
    const streaming = await probeStreaming(connection);
    let structuredOutput = false;
    try { structuredOutput = JSON.parse(structured?.text ?? "null")?.ok === true; } catch { /* unsupported */ }
    const capabilities: CustomModelCapabilities = {
      chat: true,
      structuredOutput,
      toolCalling: Boolean(tool && JSON.stringify(tool.raw).includes("connection_test")),
      streaming,
      // Web search is not part of the OpenAI-compatible baseline. It is only
      // enabled by a future explicit provider-specific capability probe.
      nativeWebSearch: false,
    };
    getDatabase().prepare("UPDATE custom_model_connections SET capabilities_json=?,tested_at=?,live=1,last_error=NULL,updated_at=? WHERE id=?")
      .run(JSON.stringify(capabilities), now, now, id);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Connection test failed.";
    getDatabase().prepare("UPDATE custom_model_connections SET capabilities_json='{}',tested_at=?,live=0,last_error=?,updated_at=? WHERE id=?")
      .run(now, message.slice(0, 1_000), now, id);
  }
  return getCustomModelConnection(id)!;
}
