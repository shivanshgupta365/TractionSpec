import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DocumentRecord } from "@/lib/domain";
import {
  addWorkspaceSource, archiveWorkspace, closeStore, createWorkspace, deleteWorkspacePermanently, deleteWorkspaceSource, getActiveWorkspaceId, getDatabase,
  getResearchPolicy, getWorkspace, listWorkspaceSources, listWorkspaces, newWorkspace,
  resetStoreForTests, setActiveWorkspace, updateResearchPolicy, updateWorkspace,
} from "./store";
import { createDiscoveryJob } from "./discovery/repository";

let directory = "";

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "tractionspec-workspaces-"));
  resetStoreForTests(directory);
});

afterEach(() => {
  closeStore();
  rmSync(directory, { recursive: true, force: true });
});

const document = (id: string, text: string, sha256 = id): DocumentRecord => ({
  id, name: `${id}.md`, mimeType: "text/markdown", sha256, uploadedAt: "2026-07-21T00:00:00.000Z", pages: [{ page: 1, text }],
});

describe("multi-workspace store", () => {
  it("imports workspace_local losslessly and catalogs its existing sources", async () => {
    const legacy = newWorkspace({ companyName: "Legacy Co", workspaceName: "Legacy launch" });
    legacy.objective = "Prove the first workflow";
    legacy.documents.push(document("doc_legacy", "Legacy Co provides a documented operational workflow for testing."));
    legacy.campaigns.push({ id: "campaign_legacy", name: "Legacy campaign", goal: "Three calls", targetMode: "both", status: "draft", owner: "Founder", createdAt: legacy.createdAt, updatedAt: legacy.updatedAt });
    writeFileSync(path.join(directory, "workspace.json"), JSON.stringify(legacy));

    const migrated = await getWorkspace();
    expect(migrated).toMatchObject({ id: "workspace_local", workspaceName: "Legacy launch", companyName: "Legacy Co", objective: "Prove the first workflow" });
    expect(migrated.documents).toHaveLength(1);
    expect(migrated.documents[0]).toMatchObject({ sourceVersion: 1 });
    expect(migrated.sourceSpans.length).toBeGreaterThan(0);
    expect(migrated.campaigns[0]?.id).toBe("campaign_legacy");
    expect((await listWorkspaceSources(migrated.id))[0]).toMatchObject({ name: "doc_legacy.md", versionCount: 1 });
    expect((getDatabase().prepare("SELECT COUNT(*) count FROM source_chunks_fts WHERE workspace_id=?").get(migrated.id) as { count: number }).count).toBeGreaterThan(0);
    expect(getDatabase().pragma("user_version", { simple: true })).toBe(4);
  });

  it("keeps identity, sources, and active selection isolated across workspaces", async () => {
    const first = await getWorkspace();
    const second = await createWorkspace({ workspaceName: "Beta launch", companyName: "Beta", objective: "Recruit two partners" });
    expect(getActiveWorkspaceId()).toBe(second.id);

    const indexed = await addWorkspaceSource(second.id, document("doc_beta", "Beta operates a recurring procurement workflow that needs review.", "beta-v1"));
    await addWorkspaceSource(second.id, document("doc_beta_v2", "Beta operates a revised procurement workflow with a named owner.", "beta-v2"), indexed.source.id);
    const sources = await listWorkspaceSources(second.id);
    expect(sources).toHaveLength(1);
    expect(sources[0]?.versions.map((item) => item.version)).toEqual([2, 1]);
    expect((await getWorkspace(second.id))).toMatchObject({ workspaceName: "Beta launch", companyName: "Beta" });
    expect((await getWorkspace(first.id)).documents).toHaveLength(0);

    await setActiveWorkspace(first.id);
    expect((await getWorkspace()).id).toBe(first.id);
    expect((await listWorkspaces()).filter((item) => item.active).map((item) => item.id)).toEqual([first.id]);
  });

  it("persists bounded public-research policy and moves active state on archive", async () => {
    const first = await getWorkspace();
    const second = await createWorkspace({ workspaceName: "Research", companyName: "Research Co" });
    const policy = await updateResearchPolicy(second.id, { mode: "public_crawl", seedUrls: ["example.com/start#section"], maxDepth: 3, maxPages: 25, crawlDelayMs: 1500 });
    expect(policy).toMatchObject({ mode: "public_crawl", seedUrls: ["https://example.com/start"], maxDepth: 3, maxPages: 25, crawlDelayMs: 1500 });
    await expect(updateResearchPolicy(second.id, { crawlDelayMs: 200 })).rejects.toThrow(/one request/i);
    await archiveWorkspace(second.id);
    expect(getActiveWorkspaceId()).toBe(first.id);
    expect((await getResearchPolicy(first.id)).mode).toBe("hybrid");
  });

  it("deletes one source and its index without changing workspace identity", async () => {
    const workspace = await getWorkspace();
    const indexed = await addWorkspaceSource(workspace.id, document("doc_delete", "Delete Co has a documented workflow and a named operating owner.", "delete-v1"));
    await addWorkspaceSource(workspace.id, document("doc_delete_v2", "Delete Co revised the documented workflow and kept the same owner.", "delete-v2"), indexed.source.id);
    const withSource = await getWorkspace(workspace.id);
    const currentSource = (await listWorkspaceSources(workspace.id))[0]!;
    const sourceSpanId = withSource.sourceSpans.find((span) => withSource.documents.some((item) => item.sourceId === indexed.source.id && item.id === span.documentId))!.id;
    await updateWorkspace((current) => {
      current.artifactVersions.push({ id: "artifact_delete", kind: "wedge", version: 1, content: { segment: "Test" }, sourceIds: [sourceSpanId], status: "accepted", createdAt: current.updatedAt, updatedAt: current.updatedAt });
    }, "Test source dependency", workspace.id);

    await expect(deleteWorkspaceSource(workspace.id, indexed.source.id, "wrong.md")).rejects.toThrow(/exact source name/i);
    const result = await deleteWorkspaceSource(workspace.id, indexed.source.id, currentSource.name);
    expect(result).toMatchObject({ deletedSourceId: indexed.source.id, deletedVersionCount: 2 });
    expect(result.workspace).toMatchObject({ id: workspace.id, workspaceName: workspace.workspaceName, companyName: workspace.companyName });
    expect(result.workspace.documents.some((item) => item.sourceId === indexed.source.id)).toBe(false);
    expect(result.workspace.sourceSpans.some((item) => item.id === sourceSpanId)).toBe(false);
    expect(result.workspace.artifactVersions.find((item) => item.id === "artifact_delete")).toMatchObject({ status: "stale", sourceIds: [] });
    expect(result.workspace.auditEvents[0]).toMatchObject({ action: "source.delete", entityId: indexed.source.id });
    expect((await listWorkspaceSources(workspace.id))).toHaveLength(0);
    expect((getDatabase().prepare("SELECT COUNT(*) count FROM source_chunks_fts WHERE workspace_id=?").get(workspace.id) as { count: number }).count).toBe(0);
  });

  it("deletes only the confirmed workspace and refuses removal of the last live workspace", async () => {
    const first = await getWorkspace();
    await updateWorkspace((current) => { current.accounts.push({ id: "account_first", name: "First", domain: "first.example", fitScore: 50, stage: "candidate", evidenceIds: [], whyNow: "Retained" }); }, "First target", first.id);
    const second = await createWorkspace({ workspaceName: "Delete this workspace", companyName: "Delete Co" });
    await addWorkspaceSource(second.id, document("doc_workspace_delete", "Delete Co has a public workflow and a target operator."));
    await updateWorkspace((current) => {
      current.campaigns.push({ id: "campaign_delete", name: "Delete campaign", goal: "Delete test", targetMode: "both", status: "draft", owner: "Founder", createdAt: current.updatedAt, updatedAt: current.updatedAt });
      current.accounts.push({ id: "account_delete", name: "Delete target", domain: "delete.example", fitScore: 50, stage: "candidate", evidenceIds: [], whyNow: "Delete" });
    }, "Workspace delete fixtures", second.id);
    createDiscoveryJob({ workspaceId: second.id, campaignId: "campaign_delete", targetMode: "both" });
    getDatabase().prepare("INSERT INTO field_provenance(id,entity_type,entity_id,field_name,value_text,origin_type,provider,observed_at,verification,confidence,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run("provenance_delete", "company", "account_delete", "name", "Delete target", "public_web", "manual", first.createdAt, "observed", .8, first.createdAt);

    await expect(deleteWorkspacePermanently(second.id, "Delete this")).rejects.toThrow(/exact workspace name/i);
    const result = await deleteWorkspacePermanently(second.id, second.workspaceName);
    expect(result).toMatchObject({ deletedWorkspaceId: second.id, activeWorkspaceId: first.id });
    expect(result.workspace.accounts.some((item) => item.id === "account_first")).toBe(true);
    expect(getDatabase().prepare("SELECT id FROM workspaces WHERE id=?").get(second.id)).toBeUndefined();
    expect((getDatabase().prepare("SELECT COUNT(*) count FROM gtm_entities WHERE workspace_id=?").get(second.id) as { count: number }).count).toBe(0);
    expect((getDatabase().prepare("SELECT COUNT(*) count FROM discovery_jobs WHERE workspace_id=?").get(second.id) as { count: number }).count).toBe(0);
    expect(getDatabase().prepare("SELECT id FROM field_provenance WHERE id='provenance_delete'").get()).toBeUndefined();
    expect((getDatabase().prepare("SELECT COUNT(*) count FROM source_chunks_fts WHERE workspace_id=?").get(second.id) as { count: number }).count).toBe(0);
    expect(getDatabase().prepare("SELECT id FROM workspace_snapshots WHERE id=?").get(second.id)).toBeUndefined();
    expect(getDatabase().prepare("SELECT id FROM local_events WHERE action='workspace.delete'").get()).toBeDefined();
    await expect(deleteWorkspacePermanently(first.id, first.workspaceName)).rejects.toThrow(/last live workspace/i);
  });
});
