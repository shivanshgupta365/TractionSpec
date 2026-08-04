import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

let directory = "";
const priorDirectory = process.env.TRACTIONSPEC_DATA_DIR;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "tractionspec-spec-ai-"));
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

describe("Spec AI persistence, RAG, and preview-then-apply", () => {
  it("keeps retrieval isolated and cites a page-aware source chunk", async () => {
    const store = await import("@/server/store");
    const first = await store.createWorkspace({ workspaceName: "Alpha GTM", companyName: "Alpha" });
    await store.addWorkspaceSource(first.id, { id: "doc_alpha", name: "alpha.md", mimeType: "text/markdown", sha256: "a".repeat(64), uploadedAt: new Date().toISOString(), pages: [{ page: 1, text: "Alpha replaces weekly spreadsheet reconciliation for revenue operations teams." }] });
    const second = await store.createWorkspace({ workspaceName: "Beta GTM", companyName: "Beta" });
    await store.addWorkspaceSource(second.id, { id: "doc_beta", name: "beta.md", mimeType: "text/markdown", sha256: "b".repeat(64), uploadedAt: new Date().toISOString(), pages: [{ page: 1, text: "Beta schedules field service inspections for utilities." }] });
    const { createSpecAiThread } = await import("./repository");
    const { retrieveSpecAiContext } = await import("./rag");
    const thread = createSpecAiThread({ workspaceId: first.id, contextMode: "workspace" });
    const context = await retrieveSpecAiContext(thread, "spreadsheet reconciliation revenue operations");
    expect(context).toEqual(expect.arrayContaining([expect.objectContaining({ sourceType: "document", label: "alpha.md · page 1", locator: expect.objectContaining({ page: 1 }) })]));
    expect(context.some((item) => item.excerpt.includes("field service"))).toBe(false);
  });

  it("persists a cited proposal and applies only after explicit review", async () => {
    const store = await import("@/server/store");
    const workspace = await store.createWorkspace({ workspaceName: "Evidence GTM", companyName: "Evidence Co", objective: "Find three design partners" });
    await store.addWorkspaceSource(workspace.id, { id: "doc_truth", name: "truth.md", mimeType: "text/markdown", sha256: "c".repeat(64), uploadedAt: new Date().toISOString(), pages: [{ page: 1, text: "The product reduces manual onboarding handoffs for operations teams." }] });
    const custom = await import("@/server/custom-models");
    const connection = await custom.saveCustomModelConnection({ displayName: "Local Spec AI", baseUrl: "http://localhost:11434/v1", compatibilityMode: "responses", modelId: "local-gtm" });
    store.getDatabase().prepare("UPDATE custom_model_connections SET live=1,capabilities_json=? WHERE id=?").run(JSON.stringify({ chat: true, structuredOutput: true, toolCalling: true, streaming: false, nativeWebSearch: false }), connection.id);
    await store.updateWorkspace((current) => { current.selectedModelConnectionId = connection.id; }, "Select custom model", workspace.id);
    const chunk = store.getDatabase().prepare("SELECT id FROM source_chunks WHERE workspace_id=? LIMIT 1").get(workspace.id) as { id: string };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ output_text: JSON.stringify({ answer: "Focus the objective on operations design partners.", citationIds: [chunk.id], proposal: { actionType: "workspace.update", targetType: "workspace", targetId: workspace.id, after: { objective: "Recruit three operations design partners" } } }), usage: { input_tokens: 100, output_tokens: 40 } }), { status: 200 })));
    const repository = await import("./repository");
    const runtime = await import("./runtime");
    const actions = await import("./actions");
    const thread = repository.createSpecAiThread({ workspaceId: workspace.id, contextMode: "workspace" });
    const result = await runtime.runSpecAiMessage({ threadId: thread.id, content: "Sharpen our objective using the product source." });
    expect(result.citations).toEqual([expect.objectContaining({ sourceId: chunk.id, workspaceId: workspace.id })]);
    expect(result.proposal).toMatchObject({ status: "pending", before: { objective: "Find three design partners" }, after: { objective: "Recruit three operations design partners" }, requiresConfirmation: false });
    expect((await store.getWorkspace(workspace.id)).objective).toBe("Find three design partners");
    await actions.applySpecAiProposal(result.proposal!.id);
    expect((await store.getWorkspace(workspace.id)).objective).toBe("Recruit three operations design partners");
  });

  it("blocks provider-spend proposals without a separate confirmation", async () => {
    const store = await import("@/server/store");
    const workspace = await store.createWorkspace({ workspaceName: "Spend Gate", companyName: "Spend Gate" });
    const repository = await import("./repository");
    const actions = await import("./actions");
    const thread = repository.createSpecAiThread({ workspaceId: workspace.id });
    const proposal = await actions.proposalFromModel({ threadId: thread.id, workspaceId: workspace.id, actionType: "research.start", targetType: "campaign", targetId: "campaign_missing", after: { campaignId: "campaign_missing", limit: 25 } });
    await expect(actions.applySpecAiProposal(proposal.id)).rejects.toThrow(/confirm/i);
    expect(repository.getSpecAiProposal(proposal.id)?.status).toBe("pending");
  });

  it("persists malformed structured output as a recoverable failed run", async () => {
    const store = await import("@/server/store");
    const workspace = await store.createWorkspace({ workspaceName: "Failure Test", companyName: "Failure Test" });
    const custom = await import("@/server/custom-models");
    const connection = await custom.saveCustomModelConnection({ displayName: "Malformed model", baseUrl: "http://localhost:11434/v1", compatibilityMode: "responses", modelId: "malformed" });
    store.getDatabase().prepare("UPDATE custom_model_connections SET live=1,capabilities_json=? WHERE id=?").run(JSON.stringify({ chat: true, structuredOutput: true, toolCalling: true, streaming: false, nativeWebSearch: false }), connection.id);
    await store.updateWorkspace((current) => { current.selectedModelConnectionId = connection.id; }, "Select malformed model", workspace.id);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ output_text: "not valid JSON" }), { status: 200 })));
    const repository = await import("./repository");
    const runtime = await import("./runtime");
    const thread = repository.createSpecAiThread({ workspaceId: workspace.id });
    await expect(runtime.runSpecAiMessage({ threadId: thread.id, content: "What should we prove?" })).rejects.toThrow(/malformed/i);
    expect(repository.listSpecAiMessages(thread.id).at(-1)).toMatchObject({ role: "assistant", status: "failed", error: expect.stringMatching(/malformed/i) });
  });

  it("cancels an in-flight model run and records the cancellation", async () => {
    const store = await import("@/server/store");
    const workspace = await store.createWorkspace({ workspaceName: "Cancel Test", companyName: "Cancel Test" });
    const custom = await import("@/server/custom-models");
    const connection = await custom.saveCustomModelConnection({ displayName: "Slow model", baseUrl: "http://localhost:11434/v1", compatibilityMode: "responses", modelId: "slow" });
    store.getDatabase().prepare("UPDATE custom_model_connections SET live=1,capabilities_json=? WHERE id=?").run(JSON.stringify({ chat: true, structuredOutput: true, toolCalling: true, streaming: false, nativeWebSearch: false }), connection.id);
    await store.updateWorkspace((current) => { current.selectedModelConnectionId = connection.id; }, "Select slow model", workspace.id);
    vi.stubGlobal("fetch", vi.fn().mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      if (init.signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
      init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    })));
    const repository = await import("./repository");
    const runtime = await import("./runtime");
    const thread = repository.createSpecAiThread({ workspaceId: workspace.id });
    let runId = "";
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    const run = runtime.runSpecAiMessage({ threadId: thread.id, content: "Wait for cancellation", onRun: (value) => { runId = value.runId; started(); } });
    await ready;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(runtime.cancelSpecAiRun(runId)).toMatchObject({ cancelled: true });
    await expect(run).rejects.toMatchObject({ name: "AbortError" });
    expect(repository.listSpecAiMessages(thread.id).at(-1)).toMatchObject({ role: "assistant", status: "cancelled" });
  });
});
