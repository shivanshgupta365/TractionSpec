import type { WorkspaceState } from "@/lib/domain";
import { getDatabase, getWorkspace } from "@/server/store";
import { searchSpecAiHelp } from "./help";
import type { RetrievedContext, SpecAiThread } from "./types";

function terms(value: string) {
  return [...new Set(value.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])].slice(0, 16);
}

function ftsQuery(value: string) {
  return terms(value).map((term) => `"${term.replaceAll('"', '""')}"*`).join(" OR ");
}

function containsScore(queryTerms: string[], ...values: Array<string | undefined>) {
  const haystack = values.filter(Boolean).join(" ").toLowerCase();
  return queryTerms.reduce((score, term) => score + (haystack.includes(term) ? 1 : 0), 0);
}

async function workspaceFor(id: string) {
  return (getWorkspace as (workspaceId?: string) => Promise<WorkspaceState>)(id);
}

function directSelection(workspace: WorkspaceState, thread: SpecAiThread): RetrievedContext[] {
  if (thread.contextMode !== "selection" || !thread.contextRefId) return [];
  const ref = thread.contextRefId;
  const candidates: Array<{ type: RetrievedContext["sourceType"]; id: string; label: string; excerpt: string }> = [
    ...workspace.truthItems.map((item) => ({ type: "artifact" as const, id: item.id, label: `Truth · ${item.domain}`, excerpt: `${item.status}: ${item.statement}` })),
    ...workspace.artifactVersions.map((item) => ({ type: "artifact" as const, id: item.id, label: `${item.kind} v${item.version}`, excerpt: JSON.stringify(item.content).slice(0, 4_000) })),
    ...workspace.accounts.map((item) => ({ type: "target" as const, id: item.id, label: item.name, excerpt: `${item.domain}. ${item.whyNow}. Score ${item.fitScore}. Evidence ${item.evidenceIds.join(", ")}.` })),
    ...workspace.people.map((item) => ({ type: "target" as const, id: item.id, label: item.name, excerpt: `${item.role}. Priority ${item.priority}. Source evidence ${item.sourceIds.join(", ")}.` })),
    ...workspace.campaigns.map((item) => ({ type: "campaign" as const, id: item.id, label: item.name, excerpt: `${item.goal}. ${item.targetMode}. ${item.status}.` })),
    ...workspace.tasks.map((item) => ({ type: "proof" as const, id: item.id, label: item.title, excerpt: `${item.type}. ${item.status}. ${item.dueAt ?? "No due date"}.` })),
  ];
  return candidates.filter((item) => item.id === ref).map((item) => ({ workspaceId: workspace.id, sourceType: item.type, sourceId: item.id, label: item.label, excerpt: item.excerpt, locator: { selected: true }, score: 100 }));
}

export async function retrieveSpecAiContext(thread: SpecAiThread, query: string, limit = 12) {
  const workspace = await workspaceFor(thread.workspaceId);
  const queryTerms = terms(query);
  const results: RetrievedContext[] = directSelection(workspace, thread);
  const match = ftsQuery(query);
  if (match) {
    try {
      const rows = getDatabase().prepare(`SELECT c.id,c.document_id,c.page,c.text,c.source_span_id,s.name,bm25(source_chunks_fts) AS rank
        FROM source_chunks_fts
        JOIN source_chunks c ON c.id=source_chunks_fts.chunk_id
        JOIN source_versions s ON s.id=c.source_version_id
        WHERE source_chunks_fts.workspace_id=? AND source_chunks_fts MATCH ?
        ORDER BY rank LIMIT ?`).all(thread.workspaceId, match, Math.max(1, Math.min(30, limit))) as Array<{ id: string; document_id: string; page: number; text: string; source_span_id: string; name: string; rank: number }>;
      results.push(...rows.map((row) => ({ workspaceId: thread.workspaceId, sourceType: "document" as const, sourceId: row.id, label: `${row.name} · page ${row.page}`, excerpt: row.text.slice(0, 4_000), locator: { documentId: row.document_id, page: row.page, sourceSpanId: row.source_span_id }, score: Math.max(1, 50 - Math.abs(row.rank)) })));
    } catch {
      // A workspace imported before chunk indexing can still use its existing
      // source spans and operational records below.
    }
  }

  const operational: RetrievedContext[] = [
    ...workspace.sourceSpans.map((item) => ({ workspaceId: workspace.id, sourceType: "document" as const, sourceId: item.id, label: `Company source · page ${item.page}`, excerpt: item.excerpt, locator: { documentId: item.documentId, page: item.page }, score: containsScore(queryTerms, item.excerpt) })),
    ...workspace.evidence.map((item) => ({ workspaceId: workspace.id, sourceType: "evidence" as const, sourceId: item.id, label: item.title, excerpt: `${item.excerpt}\nInterpretation: ${item.interpretation}`, locator: item.url ? { url: item.url, retrievedAt: item.retrievedAt } : { retrievedAt: item.retrievedAt }, score: containsScore(queryTerms, item.title, item.excerpt, item.interpretation) })),
    ...workspace.truthItems.map((item) => ({ workspaceId: workspace.id, sourceType: "artifact" as const, sourceId: item.id, label: `Truth · ${item.domain}`, excerpt: `${item.status}: ${item.statement}`, locator: { status: item.status, sourceIds: item.sourceIds }, score: containsScore(queryTerms, item.domain, item.status, item.statement) })),
    ...workspace.artifactVersions.slice(0, 30).map((item) => ({ workspaceId: workspace.id, sourceType: "artifact" as const, sourceId: item.id, label: `${item.kind} v${item.version}`, excerpt: JSON.stringify(item.content).slice(0, 4_000), locator: { kind: item.kind, version: item.version, sourceIds: item.sourceIds }, score: containsScore(queryTerms, item.kind, JSON.stringify(item.content)) })),
    ...workspace.accounts.map((item) => ({ workspaceId: workspace.id, sourceType: "target" as const, sourceId: item.id, label: item.name, excerpt: `${item.domain}. ${item.whyNow}. Score ${item.fitScore}.`, locator: { evidenceIds: item.evidenceIds }, score: containsScore(queryTerms, item.name, item.domain, item.whyNow) })),
    ...workspace.people.map((item) => ({ workspaceId: workspace.id, sourceType: "target" as const, sourceId: item.id, label: item.name, excerpt: `${item.role}. Priority ${item.priority}.`, locator: { accountId: item.accountId, sourceIds: item.sourceIds }, score: containsScore(queryTerms, item.name, item.role) })),
    ...workspace.campaigns.map((item) => ({ workspaceId: workspace.id, sourceType: "campaign" as const, sourceId: item.id, label: item.name, excerpt: `${item.goal}. ${item.targetMode}. ${item.status}.`, locator: { status: item.status }, score: containsScore(queryTerms, item.name, item.goal, item.status) })),
    ...workspace.tasks.map((item) => ({ workspaceId: workspace.id, sourceType: "proof" as const, sourceId: item.id, label: item.title, excerpt: `${item.type}. ${item.status}.`, locator: { status: item.status }, score: containsScore(queryTerms, item.title, item.type, item.status) })),
  ];
  results.push(...operational.filter((item) => (item.score ?? 0) > 0));
  results.push(...searchSpecAiHelp(query, limit).map((item) => ({ workspaceId: thread.workspaceId, sourceType: "help" as const, sourceId: item.id, label: item.title, excerpt: item.body, locator: { section: item.section, version: item.version }, score: item.score })));

  const distinct = new Map<string, RetrievedContext>();
  for (const item of results.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    const key = `${item.sourceType}:${item.sourceId}`;
    if (!distinct.has(key)) distinct.set(key, item);
  }
  return [...distinct.values()].slice(0, Math.max(1, Math.min(30, limit)));
}
