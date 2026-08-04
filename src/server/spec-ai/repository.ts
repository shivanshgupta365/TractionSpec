import { id } from "@/lib/domain";
import { getDatabase } from "@/server/store";
import type { SpecAiCitation, SpecAiContextMode, SpecAiMessage, SpecAiProposal, SpecAiThread } from "./types";

const now = () => new Date().toISOString();
const json = <T>(value: string | null, fallback: T): T => { try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } };

type ThreadRow = { id: string; workspace_id: string; title: string; context_mode: SpecAiContextMode; context_ref_type: string | null; context_ref_id: string | null; created_at: string; updated_at: string };
type MessageRow = { id: string; thread_id: string; role: "user" | "assistant"; content: string; provider: string | null; model: string | null; usage_json: string | null; status: SpecAiMessage["status"]; error: string | null; created_at: string };
type CitationRow = { id: string; message_id: string; workspace_id: string; source_type: SpecAiCitation["sourceType"]; source_id: string; label: string; excerpt: string; locator_json: string | null; created_at: string };
type ProposalRow = { id: string; thread_id: string; workspace_id: string; action_type: SpecAiProposal["actionType"]; target_type: string; target_id: string | null; before_json: string | null; after_json: string; status: SpecAiProposal["status"]; requires_confirmation: number; created_at: string; decided_at: string | null; applied_at: string | null };

const mapThread = (row: ThreadRow): SpecAiThread => ({ id: row.id, workspaceId: row.workspace_id, title: row.title, contextMode: row.context_mode, contextRefType: row.context_ref_type ?? undefined, contextRefId: row.context_ref_id ?? undefined, createdAt: row.created_at, updatedAt: row.updated_at });
const mapMessage = (row: MessageRow): SpecAiMessage => ({ id: row.id, threadId: row.thread_id, role: row.role, content: row.content, provider: row.provider ?? undefined, model: row.model ?? undefined, usage: row.usage_json ? json(row.usage_json, {}) : undefined, status: row.status, error: row.error ?? undefined, createdAt: row.created_at });
const mapCitation = (row: CitationRow): SpecAiCitation => {
  const locator = row.locator_json ? json<Record<string, unknown>>(row.locator_json, {}) : undefined;
  return { id: row.id, messageId: row.message_id, workspaceId: row.workspace_id, sourceType: row.source_type, sourceId: row.source_id, label: row.label, excerpt: row.excerpt, locator, url: typeof locator?.url === "string" ? locator.url : undefined, page: typeof locator?.page === "number" ? locator.page : undefined, createdAt: row.created_at };
};
const mapProposal = (row: ProposalRow): SpecAiProposal => ({ id: row.id, threadId: row.thread_id, workspaceId: row.workspace_id, actionType: row.action_type, targetType: row.target_type, targetId: row.target_id ?? undefined, before: row.before_json ? json(row.before_json, null) : undefined, after: json(row.after_json, {}), status: row.status, requiresConfirmation: Boolean(row.requires_confirmation), createdAt: row.created_at, decidedAt: row.decided_at ?? undefined, appliedAt: row.applied_at ?? undefined });

export function createSpecAiThread(input: { workspaceId: string; title?: string; contextMode?: SpecAiContextMode; contextRefType?: string; contextRefId?: string }) {
  const createdAt = now();
  const thread: SpecAiThread = {
    id: id("thread"), workspaceId: input.workspaceId, title: input.title?.trim().slice(0, 160) || "New GTM intelligence thread",
    contextMode: input.contextMode ?? "workspace", contextRefType: input.contextRefType?.slice(0, 80), contextRefId: input.contextRefId?.slice(0, 160), createdAt, updatedAt: createdAt,
  };
  getDatabase().prepare("INSERT INTO spec_ai_threads(id,workspace_id,title,context_mode,context_ref_type,context_ref_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(thread.id, thread.workspaceId, thread.title, thread.contextMode, thread.contextRefType ?? null, thread.contextRefId ?? null, createdAt, createdAt);
  return thread;
}

export function listSpecAiThreads(workspaceId: string) {
  return (getDatabase().prepare("SELECT * FROM spec_ai_threads WHERE workspace_id=? ORDER BY updated_at DESC").all(workspaceId) as ThreadRow[]).map(mapThread);
}

export function getSpecAiThread(idValue: string) {
  const row = getDatabase().prepare("SELECT * FROM spec_ai_threads WHERE id=?").get(idValue) as ThreadRow | undefined;
  return row ? mapThread(row) : undefined;
}

export function updateSpecAiThread(idValue: string, patch: { title?: string; contextMode?: SpecAiContextMode; contextRefType?: string; contextRefId?: string }) {
  const current = getSpecAiThread(idValue); if (!current) throw new Error("Spec AI thread not found.");
  const updatedAt = now();
  const next = { ...current, ...patch, title: patch.title?.trim().slice(0, 160) || current.title, updatedAt };
  getDatabase().prepare("UPDATE spec_ai_threads SET title=?,context_mode=?,context_ref_type=?,context_ref_id=?,updated_at=? WHERE id=?")
    .run(next.title, next.contextMode, next.contextRefType ?? null, next.contextRefId ?? null, updatedAt, idValue);
  return getSpecAiThread(idValue)!;
}

export function createSpecAiMessage(input: { threadId: string; role: "user" | "assistant"; content: string; provider?: string; model?: string; status?: SpecAiMessage["status"] }) {
  const createdAt = now();
  const message: SpecAiMessage = { id: id("chatmsg"), threadId: input.threadId, role: input.role, content: input.content.slice(0, 100_000), provider: input.provider, model: input.model, status: input.status ?? "completed", createdAt };
  const database = getDatabase();
  database.transaction(() => {
    database.prepare("INSERT INTO spec_ai_messages(id,thread_id,role,content,provider,model,status,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .run(message.id, message.threadId, message.role, message.content, message.provider ?? null, message.model ?? null, message.status, createdAt);
    database.prepare("UPDATE spec_ai_threads SET updated_at=? WHERE id=?").run(createdAt, message.threadId);
  })();
  return message;
}

export function finishSpecAiMessage(idValue: string, patch: { content?: string; usage?: SpecAiMessage["usage"]; status: SpecAiMessage["status"]; error?: string }) {
  getDatabase().prepare("UPDATE spec_ai_messages SET content=COALESCE(?,content),usage_json=?,status=?,error=? WHERE id=?")
    .run(patch.content?.slice(0, 100_000) ?? null, patch.usage ? JSON.stringify(patch.usage) : null, patch.status, patch.error?.slice(0, 2_000) ?? null, idValue);
  const row = getDatabase().prepare("SELECT * FROM spec_ai_messages WHERE id=?").get(idValue) as MessageRow | undefined;
  if (!row) throw new Error("Spec AI message not found.");
  return mapMessage(row);
}

export function listSpecAiMessages(threadId: string) {
  return (getDatabase().prepare("SELECT * FROM spec_ai_messages WHERE thread_id=? ORDER BY created_at ASC").all(threadId) as MessageRow[]).map(mapMessage);
}

export function createSpecAiRun(input: { threadId: string; messageId: string; provider?: string; model?: string }) {
  const run = { id: id("airun"), ...input, status: "running" as const, startedAt: now() };
  getDatabase().prepare("INSERT INTO spec_ai_runs(id,thread_id,message_id,status,provider,model,started_at) VALUES(?,?,?,?,?,?,?)")
    .run(run.id, run.threadId, run.messageId, run.status, run.provider ?? null, run.model ?? null, run.startedAt);
  return run;
}

export function finishSpecAiRun(idValue: string, patch: { status: "completed" | "failed" | "cancelled"; usage?: SpecAiMessage["usage"]; error?: string }) {
  const completedAt = now();
  getDatabase().prepare("UPDATE spec_ai_runs SET status=?,usage_json=?,error=?,completed_at=? WHERE id=?")
    .run(patch.status, patch.usage ? JSON.stringify(patch.usage) : null, patch.error?.slice(0, 2_000) ?? null, completedAt, idValue);
  return { id: idValue, ...patch, completedAt };
}

export function specAiRunStatus(idValue: string) {
  return getDatabase().prepare("SELECT id,status,thread_id,message_id FROM spec_ai_runs WHERE id=?").get(idValue) as { id: string; status: string; thread_id: string; message_id: string } | undefined;
}

export function saveSpecAiCitations(messageId: string, citations: Array<Omit<SpecAiCitation, "id" | "messageId" | "createdAt">>) {
  const insert = getDatabase().prepare("INSERT INTO spec_ai_citations(id,message_id,workspace_id,source_type,source_id,label,excerpt,locator_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)");
  const createdAt = now();
  const records = citations.map((citation) => ({ ...citation, id: id("cite"), messageId, createdAt, url: typeof citation.locator?.url === "string" ? citation.locator.url : undefined, page: typeof citation.locator?.page === "number" ? citation.locator.page : undefined }));
  getDatabase().transaction(() => {
    for (const citation of records) insert.run(citation.id, citation.messageId, citation.workspaceId, citation.sourceType, citation.sourceId, citation.label, citation.excerpt.slice(0, 4_000), citation.locator ? JSON.stringify(citation.locator) : null, citation.createdAt);
  })();
  return records;
}

export function listSpecAiCitations(threadId: string) {
  return (getDatabase().prepare("SELECT c.* FROM spec_ai_citations c JOIN spec_ai_messages m ON m.id=c.message_id WHERE m.thread_id=? ORDER BY c.created_at ASC").all(threadId) as CitationRow[]).map(mapCitation);
}

export function createSpecAiProposal(input: Omit<SpecAiProposal, "id" | "status" | "createdAt" | "decidedAt" | "appliedAt">) {
  const proposal: SpecAiProposal = { ...input, id: id("proposal"), status: "pending", createdAt: now() };
  getDatabase().prepare("INSERT INTO spec_ai_proposals(id,thread_id,workspace_id,action_type,target_type,target_id,before_json,after_json,status,requires_confirmation,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run(proposal.id, proposal.threadId, proposal.workspaceId, proposal.actionType, proposal.targetType, proposal.targetId ?? null, proposal.before === undefined ? null : JSON.stringify(proposal.before), JSON.stringify(proposal.after), proposal.status, proposal.requiresConfirmation ? 1 : 0, proposal.createdAt);
  return proposal;
}

export function getSpecAiProposal(idValue: string) {
  const row = getDatabase().prepare("SELECT * FROM spec_ai_proposals WHERE id=?").get(idValue) as ProposalRow | undefined;
  return row ? mapProposal(row) : undefined;
}

export function updateSpecAiProposalStatus(idValue: string, status: SpecAiProposal["status"]) {
  const timestamp = now();
  getDatabase().prepare("UPDATE spec_ai_proposals SET status=?,decided_at=CASE WHEN ? IN ('approved','rejected','applied') THEN COALESCE(decided_at,?) ELSE decided_at END,applied_at=CASE WHEN ?='applied' THEN ? ELSE applied_at END WHERE id=?")
    .run(status, status, timestamp, status, timestamp, idValue);
  const proposal = getSpecAiProposal(idValue); if (!proposal) throw new Error("Spec AI proposal not found.");
  return proposal;
}

export function listSpecAiProposals(threadId: string) {
  return (getDatabase().prepare("SELECT * FROM spec_ai_proposals WHERE thread_id=? ORDER BY created_at ASC").all(threadId) as ProposalRow[]).map(mapProposal);
}
