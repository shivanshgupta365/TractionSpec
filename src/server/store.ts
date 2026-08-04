import Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { id, providerNames, researchModes, type DocumentRecord, type ProviderName, type ResearchPolicy, type SourceChunk, type SourceDeleteResult, type SourceRecord, type SourceSpan, type SourceVersion, type TruthItem, type WorkspaceDeleteResult, type WorkspaceState, type WorkspaceSummary } from "@/lib/domain";
import { latestSchemaVersion, runMigrations } from "@/server/db/migrations";

const now = () => new Date().toISOString();
let dataDirectory = process.env.TRACTIONSPEC_DATA_DIR ?? path.join(process.cwd(), "data");
let databasePath = path.join(dataDirectory, "tractionspec.sqlite");
let legacyPath = path.join(dataDirectory, "workspace.json");
let database: Database.Database | undefined;
let catalogReady = false;

export function getDataDirectory() { return dataDirectory; }
export function getDatabasePath() { return databasePath; }

/** Workspaces are isolated local product databases within the same SQLite
 * file. Credentials remain global and are never copied into a workspace. */
export function getDatabase() {
  if (database) return database;
  mkdirSync(dataDirectory, { recursive: true });
  database = new Database(databasePath);
  database.pragma("journal_mode = WAL");
  database.pragma("foreign_keys = ON");
  database.pragma("synchronous = NORMAL");
  database.pragma("busy_timeout = 5000");
  const currentVersion = database.pragma("user_version", { simple: true }) as number;
  if (currentVersion > 0 && currentVersion < latestSchemaVersion && existsSync(databasePath) && statSync(databasePath).size > 0) {
    database.pragma("wal_checkpoint(TRUNCATE)");
    const backupDirectory = path.join(dataDirectory, "migration-backups");
    mkdirSync(backupDirectory, { recursive: true });
    copyFileSync(databasePath, path.join(backupDirectory, `tractionspec-v${currentVersion}-${Date.now()}.sqlite`));
  }
  runMigrations(database);
  return database;
}

export function newWorkspace(input: Partial<Pick<WorkspaceState, "id" | "workspaceName" | "companyName" | "objective" | "selectedProvider" | "selectedModel">> = {}): WorkspaceState {
  const createdAt = now();
  const companyName = input.companyName?.trim() || "Your company";
  return {
    id: input.id ?? "workspace_local",
    workspaceName: input.workspaceName?.trim() || companyName,
    companyName,
    objective: input.objective?.trim() || "Recruit three paid design partners",
    selectedProvider: input.selectedProvider ?? "openai",
    selectedModel: input.selectedModel ?? "gpt-5.6",
    documents: [], sourceSpans: [], truthItems: [], evidence: [], accounts: [], people: [], messages: [], sequences: [], providerRuns: [],
    campaigns: [], targetCriteria: [], researchRuns: [], contactChannels: [], scoreCards: [], tasks: [], deliveryEvents: [], suppressions: [], auditEvents: [], artifactVersions: [],
    gtmSettings: { braveConfigured: Boolean(process.env.BRAVE_SEARCH_API_KEY) },
    outboundStopped: false,
    createdAt,
    updatedAt: createdAt,
  };
}

function hydrate(input: Partial<WorkspaceState>): WorkspaceState {
  const base = newWorkspace({ id: input.id, workspaceName: input.workspaceName, companyName: input.companyName, objective: input.objective, selectedProvider: input.selectedProvider, selectedModel: input.selectedModel });
  const state = { ...base, ...input } as WorkspaceState;
  state.workspaceName = state.workspaceName?.trim() || state.companyName?.trim() || "Company workspace";
  state.companyName = state.companyName?.trim() || "Your company";
  state.createdAt = state.createdAt || state.updatedAt || now();
  // One-time migration from the v1 JSON renderer. Missing engine arrays are
  // data migration, never a silent fake fixture.
  for (const key of ["documents", "sourceSpans", "truthItems", "evidence", "accounts", "people", "messages", "sequences", "providerRuns", "campaigns", "targetCriteria", "researchRuns", "contactChannels", "scoreCards", "tasks", "deliveryEvents", "suppressions", "auditEvents", "artifactVersions"] as const) {
    if (!Array.isArray(state[key])) (state as unknown as Record<string, unknown>)[key] = [];
  }
  state.contactChannels = state.contactChannels.map((channel) => ({ ...channel, originType: channel.originType ?? "public_web", provider: channel.provider ?? "manual", reviewStatus: channel.reviewStatus ?? (channel.approvedAt ? "approved" : "review_required") }));
  state.scoreCards = state.scoreCards.map((card) => {
    const components = { ...card.components, relationship: card.components.relationship ?? 0 };
    const values = card.personId
      ? [components.icpFit, components.workflowPain, components.proofReadiness, components.triggerRecency, components.channelReachability, components.relationship]
      : [components.icpFit, components.workflowPain, components.triggerRecency, components.proofReadiness, components.relationship, components.channelReachability, components.sourceQuality];
    const coverage = card.evidenceCoverage ?? Math.round(values.filter((value) => value > 0).length / values.length * 100);
    const grade = card.grade ?? (coverage >= 60 && card.total >= 85 ? "S" : coverage >= 60 && card.total >= 70 ? "A" : card.total >= 55 ? "B" : "C");
    return { ...card, components, evidenceCoverage: coverage, grade, targetType: card.personId ? "person" : "account" };
  });
  state.gtmSettings = { ...base.gtmSettings, ...(input.gtmSettings ?? {}) };
  return state;
}

const entitySets: Array<[string, keyof WorkspaceState, (item: unknown) => string | undefined]> = [
  ["campaign", "campaigns", (item) => (item as { id?: string }).id],
  ["target_criteria", "targetCriteria", (item) => (item as { id?: string }).id],
  ["research_run", "researchRuns", (item) => (item as { id?: string }).id],
  ["evidence", "evidence", (item) => (item as { id?: string }).id],
  ["account", "accounts", (item) => (item as { id?: string }).id],
  ["person", "people", (item) => (item as { id?: string }).id],
  ["contact_channel", "contactChannels", (item) => (item as { id?: string }).id],
  ["score_card", "scoreCards", (item) => (item as { id?: string }).id],
  ["task", "tasks", (item) => (item as { id?: string }).id],
  ["message", "messages", (item) => (item as { id?: string }).id],
  ["sequence", "sequences", (item) => (item as { id?: string }).id],
  ["delivery_event", "deliveryEvents", (item) => (item as { id?: string }).id],
  ["suppression", "suppressions", (item) => (item as { id?: string }).id],
  ["audit_event", "auditEvents", (item) => (item as { id?: string }).id],
  ["artifact_version", "artifactVersions", (item) => (item as { id?: string }).id],
];

function campaignIdFor(item: unknown) { return (item as { campaignId?: string }).campaignId ?? null; }

type ExtraWrite = (database: Database.Database, changedAt: string) => void;

function writeState(next: WorkspaceState, eventDetail = "Workspace updated", extraWrite?: ExtraWrite) {
  const database = getDatabase();
  next.updatedAt = now();
  const transaction = database.transaction(() => {
    database.prepare(`INSERT INTO workspaces(
      id,workspace_name,company_name,objective,selected_provider,selected_model,
      selected_model_connection_id,archived_at,created_at,updated_at
    ) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      workspace_name=excluded.workspace_name,company_name=excluded.company_name,
      objective=excluded.objective,selected_provider=excluded.selected_provider,
      selected_model=excluded.selected_model,selected_model_connection_id=excluded.selected_model_connection_id,
      archived_at=excluded.archived_at,updated_at=excluded.updated_at`).run(
      next.id, next.workspaceName, next.companyName, next.objective, next.selectedProvider,
      next.selectedModel, next.selectedModelConnectionId ?? null, next.archivedAt ?? null,
      next.createdAt, next.updatedAt,
    );
    database.prepare(`INSERT OR IGNORE INTO workspace_research_policies(
      workspace_id,mode,seed_urls_json,max_depth,max_pages,crawl_delay_ms,updated_at
    ) VALUES(?, 'hybrid', '[]', 2, 50, 1000, ?)`).run(next.id, next.updatedAt);
    database.prepare("INSERT INTO workspace_snapshots(id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at").run(next.id, JSON.stringify(next), next.updatedAt);
    const existingRows = database.prepare("SELECT type,id,campaign_id,payload FROM gtm_entities WHERE workspace_id=?").all(next.id) as Array<{ type: string; id: string; campaign_id?: string; payload: string }>;
    const existing = new Map(existingRows.map((row) => [`${row.type}:${row.id}`, row]));
    const touched = new Set<string>();
    const upsert = database.prepare("INSERT INTO gtm_entities(type, id, workspace_id, campaign_id, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(type,id) DO UPDATE SET workspace_id=excluded.workspace_id,campaign_id=excluded.campaign_id,payload=excluded.payload,updated_at=excluded.updated_at");
    const version = database.prepare("INSERT INTO gtm_entity_versions(type,entity_id,workspace_id,campaign_id,payload,change_type,changed_at) VALUES(?,?,?,?,?,?,?)");
    for (const [type, key, entityId] of entitySets) {
      const records = next[key] as unknown[];
      for (const record of records) {
        const recordId = entityId(record);
        if (!recordId) continue;
        const recordKey = `${type}:${recordId}`; const payload = JSON.stringify(record); const previous = existing.get(recordKey);
        touched.add(recordKey);
        if (previous?.payload === payload) continue;
        const campaignId = campaignIdFor(record);
        upsert.run(type, recordId, next.id, campaignId, payload, next.updatedAt);
        version.run(type, recordId, next.id, campaignId, payload, previous ? "update" : "create", next.updatedAt);
      }
    }
    const remove = database.prepare("DELETE FROM gtm_entities WHERE type=? AND id=? AND workspace_id=?");
    for (const [recordKey, previous] of existing) {
      if (touched.has(recordKey)) continue;
      remove.run(previous.type, previous.id, next.id);
      version.run(previous.type, previous.id, next.id, previous.campaign_id ?? null, previous.payload, "delete", next.updatedAt);
    }
    extraWrite?.(database, next.updatedAt);
    database.prepare("INSERT INTO local_events(action, detail, created_at) VALUES (?, ?, ?)").run("workspace.save", eventDetail, next.updatedAt);
  });
  transaction();
  return next;
}

function chunksForPage(text: string, maxCharacters = 1800, overlap = 180) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];
  const chunks: string[] = [];
  let offset = 0;
  while (offset < normalized.length) {
    let end = Math.min(offset + maxCharacters, normalized.length);
    if (end < normalized.length) {
      const breakAt = normalized.lastIndexOf(" ", end);
      if (breakAt > offset + Math.floor(maxCharacters * .65)) end = breakAt;
    }
    chunks.push(normalized.slice(offset, end));
    if (end >= normalized.length) break;
    offset = Math.max(offset + 1, end - overlap);
  }
  return chunks;
}

function truthItemsForDocument(document: DocumentRecord, spans: SourceSpan[]): TruthItem[] {
  const seen = new Set<string>();
  const results: TruthItem[] = [];
  for (const page of document.pages) {
    const pageSpans = spans.filter((span) => span.page === page.page);
    const statements = page.text
      .replace(/^#{1,6}\s+/gm, "")
      .split(/(?:\n{2,}|(?<=[.!?])\s+(?=[A-Z]))/)
      .map((value) => value.replace(/\s+/g, " ").trim())
      .filter((value) => value.length >= 20 && value.length <= 1_200);
    for (const statement of statements) {
      const fingerprint = statement.toLowerCase();
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      const prohibited = /\b(do not claim|must not claim|never claim|cannot claim|unsupported claim)\b/i.test(statement);
      const gap = /\b(not available|not yet available|neither is available|currently unavailable|does not (?:yet )?support|current gap)\b/i.test(statement);
      const target = /\b(wants? to|goal is|target is|recruit\s+\w+\s+(?:paid )?design partners?|aims? to)\b/i.test(statement);
      const hypothesis = /\b(roadmap|planned|plan to|future|hypoth(?:esis|eses)|test whether|requiring .{0,30} evidence)\b/i.test(statement);
      const status: TruthItem["status"] = prohibited ? "prohibited_claim" : gap ? "current_gap" : target ? "internal_target" : hypothesis ? "hypothesis" : "verified_document";
      const domain: TruthItem["domain"] = prohibited || gap ? "risk" : /\b(roadmap|planned|future|not available|not yet)\b/i.test(statement) ? "roadmap" : /\b(paid|price|pilot|design partner|commercial)\b/i.test(statement) ? "commercial" : "product";
      const source = pageSpans.find((span) => span.excerpt.toLowerCase().includes(statement.slice(0, 80).toLowerCase())) ?? pageSpans[0];
      results.push({ id: id("truth"), domain, statement: statement.slice(0, 3_000), status, confidence: prohibited || gap ? .9 : status === "verified_document" ? .78 : .7, sourceIds: source ? [source.id] : [], needsReview: true });
    }
  }
  return results.slice(0, 200);
}

function writeSourceRows(database: Database.Database, workspaceId: string, source: SourceRecord, version: SourceVersion, chunks: SourceChunk[]) {
  database.prepare(`INSERT INTO workspace_sources(id,workspace_id,name,mime_type,current_version_id,archived_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,mime_type=excluded.mime_type,current_version_id=excluded.current_version_id,updated_at=excluded.updated_at`)
    .run(source.id, workspaceId, source.name, source.mimeType, source.currentVersionId, source.archivedAt ?? null, source.createdAt, source.updatedAt);
  database.prepare(`INSERT OR IGNORE INTO source_versions(id,source_id,workspace_id,document_id,version,name,mime_type,sha256,uploaded_at,supersedes_version_id,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(version.id, version.sourceId, workspaceId, version.documentId, version.version, version.name, version.mimeType, version.sha256, version.uploadedAt, version.supersedesVersionId ?? null, version.createdAt);
  const insertChunk = database.prepare(`INSERT OR IGNORE INTO source_chunks(id,source_version_id,workspace_id,document_id,page,chunk_index,text,source_span_id,created_at)
    VALUES(?,?,?,?,?,?,?,?,?)`);
  const insertFts = database.prepare("INSERT INTO source_chunks_fts(chunk_id,workspace_id,text) SELECT ?,?,? WHERE NOT EXISTS(SELECT 1 FROM source_chunks_fts WHERE chunk_id=?)");
  for (const chunk of chunks) {
    insertChunk.run(chunk.id, chunk.sourceVersionId, workspaceId, chunk.documentId, chunk.page, chunk.chunkIndex, chunk.text, chunk.sourceSpanId, chunk.createdAt);
    insertFts.run(chunk.id, workspaceId, chunk.text, chunk.id);
  }
}

function sourceRowsForDocument(workspaceId: string, document: DocumentRecord, sourceId = document.sourceId ?? id("source"), versionNumber = document.sourceVersion ?? 1, supersedesVersionId?: string) {
  const createdAt = document.uploadedAt || now();
  const versionId = document.sourceVersionId ?? id("source_version");
  const spans: SourceSpan[] = [];
  const chunks: SourceChunk[] = [];
  for (const page of document.pages) {
    chunksForPage(page.text).forEach((text, chunkIndex) => {
      const spanId = id("src");
      spans.push({ id: spanId, documentId: document.id, page: page.page, excerpt: text.slice(0, 500) });
      chunks.push({ id: id("chunk"), sourceVersionId: versionId, workspaceId, documentId: document.id, page: page.page, chunkIndex, text, sourceSpanId: spanId, createdAt });
    });
  }
  const source: SourceRecord = { id: sourceId, workspaceId, name: document.name, mimeType: document.mimeType, currentVersionId: versionId, versionCount: versionNumber, createdAt, updatedAt: createdAt };
  const version: SourceVersion = { id: versionId, sourceId, workspaceId, documentId: document.id, version: versionNumber, name: document.name, mimeType: document.mimeType, sha256: document.sha256, uploadedAt: document.uploadedAt, supersedesVersionId, createdAt };
  return { source, version, chunks, spans };
}

function ensureWorkspaceCatalog() {
  if (catalogReady) return;
  const database = getDatabase();
  const snapshots = database.prepare("SELECT id,payload,updated_at FROM workspace_snapshots").all() as Array<{ id: string; payload: string; updated_at: string }>;
  const transaction = database.transaction(() => {
    for (const row of snapshots) {
      const state = hydrate(JSON.parse(row.payload) as Partial<WorkspaceState>);
      let snapshotExpanded = false;
      database.prepare(`INSERT INTO workspaces(id,workspace_name,company_name,objective,selected_provider,selected_model,selected_model_connection_id,archived_at,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).run(state.id, state.workspaceName, state.companyName, state.objective, state.selectedProvider, state.selectedModel, state.selectedModelConnectionId ?? null, state.archivedAt ?? null, state.createdAt, row.updated_at);
      database.prepare("INSERT OR IGNORE INTO workspace_research_policies(workspace_id,mode,seed_urls_json,max_depth,max_pages,crawl_delay_ms,updated_at) VALUES(?,'hybrid','[]',2,50,1000,?)").run(state.id, row.updated_at);
      for (const document of state.documents) {
        if (database.prepare("SELECT id FROM source_versions WHERE document_id=? AND workspace_id=?").get(document.id, state.id)) continue;
        const rows = sourceRowsForDocument(state.id, document);
        writeSourceRows(database, state.id, rows.source, rows.version, rows.chunks);
        Object.assign(document, { sourceId: rows.source.id, sourceVersionId: rows.version.id, sourceVersion: rows.version.version });
        state.sourceSpans.push(...rows.spans);
        snapshotExpanded = true;
      }
      if (snapshotExpanded) database.prepare("UPDATE workspace_snapshots SET payload=? WHERE id=?").run(JSON.stringify(state), state.id);
    }
    const active = database.prepare("SELECT value FROM app_settings WHERE key='active_workspace_id'").get() as { value: string } | undefined;
    const activeExists = active && database.prepare("SELECT id FROM workspaces WHERE id=? AND archived_at IS NULL").get(active.value);
    if (!activeExists) {
      const fallback = database.prepare("SELECT id FROM workspaces WHERE archived_at IS NULL ORDER BY CASE WHEN id='workspace_local' THEN 0 ELSE 1 END,created_at LIMIT 1").get() as { id: string } | undefined;
      if (fallback) database.prepare("INSERT INTO app_settings(key,value,updated_at) VALUES('active_workspace_id',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").run(fallback.id, now());
    }
  });
  transaction();
  catalogReady = true;
}

function importLegacyIfNeeded() {
  const database = getDatabase();
  if (!database.prepare("SELECT id FROM workspace_snapshots LIMIT 1").get()) {
    let state = newWorkspace();
    if (existsSync(legacyPath)) {
      try {
        state = hydrate(JSON.parse(readFileSync(legacyPath, "utf8")) as Partial<WorkspaceState>);
        // Preserve a recoverable copy instead of treating an update as a delete.
        renameSync(legacyPath, `${legacyPath}.imported-${Date.now()}`);
      } catch {
        // A malformed legacy file remains available for manual recovery.
      }
    }
    writeState(state, "Imported or initialized local workspace");
  }
  ensureWorkspaceCatalog();
}

export function getActiveWorkspaceId() {
  importLegacyIfNeeded();
  const row = getDatabase().prepare("SELECT value FROM app_settings WHERE key='active_workspace_id'").get() as { value: string } | undefined;
  if (!row) throw new Error("No active workspace is available.");
  return row.value;
}

export async function setActiveWorkspace(workspaceId: string) {
  importLegacyIfNeeded();
  const database = getDatabase();
  const exists = database.prepare("SELECT id FROM workspaces WHERE id=? AND archived_at IS NULL").get(workspaceId);
  if (!exists) throw new Error("Workspace not found or archived.");
  database.prepare("INSERT INTO app_settings(key,value,updated_at) VALUES('active_workspace_id',?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").run(workspaceId, now());
  database.prepare("INSERT INTO local_events(action,detail,created_at) VALUES('workspace.activate',?,?)").run(workspaceId, now());
  return getWorkspace(workspaceId);
}

export async function getWorkspace(workspaceId?: string): Promise<WorkspaceState> {
  importLegacyIfNeeded();
  const resolvedId = workspaceId ?? getActiveWorkspaceId();
  const row = getDatabase().prepare("SELECT payload FROM workspace_snapshots WHERE id = ?").get(resolvedId) as { payload: string } | undefined;
  if (!row) throw new Error("Workspace not found.");
  return hydrate(JSON.parse(row.payload) as Partial<WorkspaceState>);
}

export async function saveWorkspace(next: WorkspaceState, eventDetail?: string) { return writeState(hydrate(next), eventDetail); }

// Serializing read-modify-write transitions avoids lost updates from parallel
// UI requests in the local Next server.
let updateChain: Promise<unknown> = Promise.resolve();
export async function updateWorkspace(mutator: (workspace: WorkspaceState) => WorkspaceState | void, eventDetail?: string, workspaceId?: string) {
  let result!: WorkspaceState;
  const run = updateChain.then(async () => {
    const workspace = await getWorkspace(workspaceId);
    result = await saveWorkspace(mutator(workspace) ?? workspace, eventDetail);
  });
  updateChain = run.catch(() => undefined);
  await run;
  return result;
}

export async function listWorkspaces(options: { includeArchived?: boolean } = {}): Promise<WorkspaceSummary[]> {
  importLegacyIfNeeded();
  const activeWorkspaceId = getActiveWorkspaceId();
  const rows = getDatabase().prepare(`SELECT w.*,(SELECT COUNT(*) FROM workspace_sources s WHERE s.workspace_id=w.id AND s.archived_at IS NULL) source_count
    FROM workspaces w ${options.includeArchived ? "" : "WHERE w.archived_at IS NULL"} ORDER BY w.updated_at DESC`).all() as Array<Record<string, unknown>>;
  return rows.map((row) => ({
    id: String(row.id), workspaceName: String(row.workspace_name), companyName: String(row.company_name), objective: String(row.objective),
    selectedProvider: String(row.selected_provider) as ProviderName, selectedModel: String(row.selected_model),
    selectedModelConnectionId: row.selected_model_connection_id ? String(row.selected_model_connection_id) : undefined,
    sourceCount: Number(row.source_count), archivedAt: row.archived_at ? String(row.archived_at) : undefined,
    createdAt: String(row.created_at), updatedAt: String(row.updated_at), active: row.id === activeWorkspaceId,
  }));
}

export type CreateWorkspaceInput = {
  workspaceName: string;
  companyName: string;
  objective?: string;
  selectedProvider?: ProviderName;
  selectedModel?: string;
};

export async function createWorkspace(input: CreateWorkspaceInput) {
  const workspaceName = input.workspaceName.trim().slice(0, 120);
  const companyName = input.companyName.trim().slice(0, 200);
  if (!workspaceName) throw new Error("Workspace name is required.");
  if (!companyName) throw new Error("Company name is required.");
  if (input.selectedProvider && !(providerNames as readonly string[]).includes(input.selectedProvider)) throw new Error("Unsupported model provider.");
  const workspace = newWorkspace({ id: id("workspace"), workspaceName, companyName, objective: input.objective?.slice(0, 500), selectedProvider: input.selectedProvider, selectedModel: input.selectedModel?.slice(0, 160) });
  writeState(workspace, "Workspace created");
  await setActiveWorkspace(workspace.id);
  return workspace;
}

export async function archiveWorkspace(workspaceId: string) {
  importLegacyIfNeeded();
  const live = getDatabase().prepare("SELECT COUNT(*) count FROM workspaces WHERE archived_at IS NULL").get() as { count: number };
  if (live.count <= 1) throw new Error("Create another workspace before archiving the only active workspace.");
  const workspace = await getWorkspace(workspaceId);
  if (workspace.archivedAt) return workspace;
  workspace.archivedAt = now();
  writeState(workspace, "Workspace archived");
  if (getActiveWorkspaceId() === workspaceId) {
    const fallback = getDatabase().prepare("SELECT id FROM workspaces WHERE archived_at IS NULL ORDER BY updated_at DESC LIMIT 1").get() as { id: string };
    await setActiveWorkspace(fallback.id);
  }
  return workspace;
}

export async function deleteWorkspacePermanently(workspaceId: string, confirmName: string): Promise<WorkspaceDeleteResult> {
  let result!: WorkspaceDeleteResult;
  const run = updateChain.then(async () => {
    importLegacyIfNeeded();
    const database = getDatabase();
    const row = database.prepare("SELECT workspace_name,archived_at FROM workspaces WHERE id=?").get(workspaceId) as { workspace_name: string; archived_at?: string } | undefined;
    if (!row) throw new Error("Workspace not found.");
    if (confirmName !== row.workspace_name) throw new Error(`Type the exact workspace name “${row.workspace_name}” to delete it.`);
    if (!row.archived_at) {
      const live = database.prepare("SELECT COUNT(*) count FROM workspaces WHERE archived_at IS NULL").get() as { count: number };
      if (live.count <= 1) throw new Error("The last live workspace cannot be deleted. Create another workspace first.");
    }
    const activeBefore = getActiveWorkspaceId();
    const fallback = activeBefore === workspaceId
      ? database.prepare("SELECT id FROM workspaces WHERE id<>? AND archived_at IS NULL ORDER BY updated_at DESC LIMIT 1").get(workspaceId) as { id: string } | undefined
      : { id: activeBefore };
    if (!fallback) throw new Error("A live fallback workspace is required before deletion.");
    const deletedAt = now();
    database.transaction(() => {
      database.prepare("DELETE FROM source_chunks_fts WHERE workspace_id=?").run(workspaceId);
      database.prepare("DELETE FROM field_provenance WHERE entity_id IN (SELECT id FROM gtm_entities WHERE workspace_id=?)").run(workspaceId);
      database.prepare("DELETE FROM target_scores WHERE target_id IN (SELECT id FROM gtm_entities WHERE workspace_id=?)").run(workspaceId);
      database.prepare(`DELETE FROM relationship_edges WHERE
        account_id IN (SELECT id FROM gtm_entities WHERE workspace_id=? AND type='account') OR
        person_id IN (SELECT id FROM gtm_entities WHERE workspace_id=? AND type='person')`).run(workspaceId, workspaceId);
      database.prepare("DELETE FROM discovery_jobs WHERE workspace_id=? OR campaign_id IN (SELECT id FROM gtm_entities WHERE workspace_id=? AND type='campaign')").run(workspaceId, workspaceId);
      database.prepare("DELETE FROM gtm_entity_versions WHERE workspace_id=?").run(workspaceId);
      database.prepare("DELETE FROM gtm_entities WHERE workspace_id=?").run(workspaceId);
      database.prepare("DELETE FROM workspace_snapshots WHERE id=?").run(workspaceId);
      database.prepare("DELETE FROM workspaces WHERE id=?").run(workspaceId);
      if (activeBefore === workspaceId) database.prepare("UPDATE app_settings SET value=?,updated_at=? WHERE key='active_workspace_id'").run(fallback.id, deletedAt);
      database.prepare("INSERT INTO local_events(action,detail,created_at) VALUES('workspace.delete',?,?)").run(JSON.stringify({ workspaceId, workspaceName: row.workspace_name }), deletedAt);
    })();
    result = { deletedWorkspaceId: workspaceId, activeWorkspaceId: fallback.id, workspace: await getWorkspace(fallback.id) };
  });
  updateChain = run.catch(() => undefined);
  await run;
  return result;
}

export async function getResearchPolicy(workspaceId?: string): Promise<ResearchPolicy> {
  const resolvedId = workspaceId ?? getActiveWorkspaceId();
  await getWorkspace(resolvedId);
  const row = getDatabase().prepare("SELECT * FROM workspace_research_policies WHERE workspace_id=?").get(resolvedId) as Record<string, unknown> | undefined;
  if (!row) throw new Error("Research policy not found.");
  return { workspaceId: resolvedId, mode: String(row.mode) as ResearchPolicy["mode"], seedUrls: JSON.parse(String(row.seed_urls_json)) as string[], maxDepth: Number(row.max_depth), maxPages: Number(row.max_pages), crawlDelayMs: Number(row.crawl_delay_ms), updatedAt: String(row.updated_at) };
}

export function normalizeResearchSeedUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) throw new Error("Seed URLs cannot be empty.");
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(candidate);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error("Seed URLs must be public HTTP or HTTPS URLs without credentials.");
  if (!url.hostname || /\s/.test(url.hostname)) throw new Error("Enter a company domain or public source URL.");
  url.hash = "";
  return url.toString();
}

export async function updateResearchPolicy(workspaceId: string, patch: Partial<Omit<ResearchPolicy, "workspaceId" | "updatedAt">>) {
  const current = await getResearchPolicy(workspaceId);
  const mode = patch.mode ?? current.mode;
  if (!(researchModes as readonly string[]).includes(mode)) throw new Error("Unsupported research mode.");
  const seedUrls = (patch.seedUrls ?? current.seedUrls).map(normalizeResearchSeedUrl);
  const maxDepth = Math.trunc(patch.maxDepth ?? current.maxDepth);
  const maxPages = Math.trunc(patch.maxPages ?? current.maxPages);
  const crawlDelayMs = Math.trunc(patch.crawlDelayMs ?? current.crawlDelayMs);
  if (maxDepth < 0 || maxDepth > 3) throw new Error("Crawl depth must be between 0 and 3.");
  if (maxPages < 1 || maxPages > 100) throw new Error("Page limit must be between 1 and 100.");
  if (crawlDelayMs < 1000) throw new Error("Public crawling is limited to at most one request per domain per second.");
  const updatedAt = now();
  getDatabase().prepare(`UPDATE workspace_research_policies SET mode=?,seed_urls_json=?,max_depth=?,max_pages=?,crawl_delay_ms=?,updated_at=? WHERE workspace_id=?`)
    .run(mode, JSON.stringify([...new Set(seedUrls)]), maxDepth, maxPages, crawlDelayMs, updatedAt, workspaceId);
  return getResearchPolicy(workspaceId);
}

export async function listWorkspaceSources(workspaceId: string): Promise<Array<SourceRecord & { versions: SourceVersion[] }>> {
  await getWorkspace(workspaceId);
  const database = getDatabase();
  const sources = database.prepare(`SELECT s.*,(SELECT COUNT(*) FROM source_versions v WHERE v.source_id=s.id) version_count
    FROM workspace_sources s WHERE s.workspace_id=? AND s.archived_at IS NULL ORDER BY s.updated_at DESC`).all(workspaceId) as Array<Record<string, unknown>>;
  const versionsStatement = database.prepare("SELECT * FROM source_versions WHERE source_id=? ORDER BY version DESC");
  return sources.map((row) => ({
    id: String(row.id), workspaceId: String(row.workspace_id), name: String(row.name), mimeType: String(row.mime_type), currentVersionId: String(row.current_version_id), versionCount: Number(row.version_count), createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    versions: (versionsStatement.all(row.id) as Array<Record<string, unknown>>).map((version) => ({ id: String(version.id), sourceId: String(version.source_id), workspaceId: String(version.workspace_id), documentId: String(version.document_id), version: Number(version.version), name: String(version.name), mimeType: String(version.mime_type), sha256: String(version.sha256), uploadedAt: String(version.uploaded_at), supersedesVersionId: version.supersedes_version_id ? String(version.supersedes_version_id) : undefined, createdAt: String(version.created_at) })),
  }));
}

export async function addWorkspaceSource(workspaceId: string, inputDocument: DocumentRecord, sourceId?: string) {
  let result!: { workspace: WorkspaceState; source: SourceRecord; version: SourceVersion };
  const run = updateChain.then(async () => {
    const workspace = await getWorkspace(workspaceId);
    if (workspace.archivedAt) throw new Error("Archived workspaces cannot accept new sources.");
    const database = getDatabase();
    const existing = sourceId ? database.prepare("SELECT * FROM workspace_sources WHERE id=? AND workspace_id=? AND archived_at IS NULL").get(sourceId, workspaceId) as Record<string, unknown> | undefined : undefined;
    if (sourceId && !existing) throw new Error("Source not found in this workspace.");
    if (!sourceId && database.prepare("SELECT id FROM source_versions WHERE workspace_id=? AND sha256=?").get(workspaceId, inputDocument.sha256)) throw new Error("This exact source version is already indexed in the workspace.");
    const nextVersion = existing ? Number((database.prepare("SELECT COALESCE(MAX(version),0)+1 next FROM source_versions WHERE source_id=?").get(sourceId) as { next: number }).next) : 1;
    const rows = sourceRowsForDocument(workspaceId, inputDocument, sourceId, nextVersion, existing?.current_version_id ? String(existing.current_version_id) : undefined);
    if (existing?.created_at) rows.source.createdAt = String(existing.created_at);
    const document: DocumentRecord = { ...inputDocument, sourceId: rows.source.id, sourceVersionId: rows.version.id, sourceVersion: rows.version.version };
    workspace.documents.push(document);
    workspace.sourceSpans.push(...rows.spans);
    workspace.truthItems.push(...truthItemsForDocument(document, rows.spans));
    workspace.artifactVersions = workspace.artifactVersions.map((artifact) => artifact.status === "rejected" ? artifact : { ...artifact, status: "stale" as const, updatedAt: now() });
    const saved = writeState(workspace, sourceId ? "Source version indexed" : "Source indexed", (db) => writeSourceRows(db, workspaceId, rows.source, rows.version, rows.chunks));
    result = { workspace: saved, source: rows.source, version: rows.version };
  });
  updateChain = run.catch(() => undefined);
  await run;
  return result;
}

export async function deleteWorkspaceSource(workspaceId: string, sourceId: string, confirmName: string): Promise<SourceDeleteResult> {
  let result!: SourceDeleteResult;
  const run = updateChain.then(async () => {
    const workspace = await getWorkspace(workspaceId);
    if (workspace.archivedAt) throw new Error("Archived workspaces cannot be changed.");
    const database = getDatabase();
    const source = database.prepare("SELECT id,name FROM workspace_sources WHERE id=? AND workspace_id=? AND archived_at IS NULL").get(sourceId, workspaceId) as { id: string; name: string } | undefined;
    if (!source) throw new Error("Source not found in this workspace.");
    if (confirmName !== source.name) throw new Error(`Type the exact source name “${source.name}” to delete it.`);
    const versions = database.prepare("SELECT id,document_id FROM source_versions WHERE source_id=? ORDER BY version").all(sourceId) as Array<{ id: string; document_id: string }>;
    const documentIds = new Set(versions.map((item) => item.document_id));
    const spanRows = database.prepare("SELECT source_span_id FROM source_chunks WHERE source_version_id IN (SELECT id FROM source_versions WHERE source_id=?)").all(sourceId) as Array<{ source_span_id: string }>;
    const spanIds = new Set(spanRows.map((item) => item.source_span_id));
    workspace.documents = workspace.documents.filter((document) => !documentIds.has(document.id));
    workspace.sourceSpans = workspace.sourceSpans.filter((span) => !spanIds.has(span.id) && !documentIds.has(span.documentId));
    workspace.truthItems = workspace.truthItems.flatMap((item) => {
      const referencedDeletedSource = item.sourceIds.some((sourceSpanId) => spanIds.has(sourceSpanId));
      if (!referencedDeletedSource) return [item];
      const sourceIds = item.sourceIds.filter((sourceSpanId) => !spanIds.has(sourceSpanId));
      return sourceIds.length ? [{ ...item, sourceIds, needsReview: true }] : [];
    });
    workspace.artifactVersions = workspace.artifactVersions.map((artifact) => {
      if (!artifact.sourceIds.some((sourceSpanId) => spanIds.has(sourceSpanId))) return artifact;
      return { ...artifact, sourceIds: artifact.sourceIds.filter((sourceSpanId) => !spanIds.has(sourceSpanId)), status: "stale" as const, updatedAt: now() };
    });
    workspace.auditEvents.unshift({ id: id("audit"), action: "source.delete", entityType: "source", entityId: sourceId, detail: `${source.name}; ${versions.length} immutable version${versions.length === 1 ? "" : "s"} deleted after typed confirmation.`, createdAt: now() });
    const saved = writeState(workspace, "Source permanently deleted", (db) => {
      db.prepare("DELETE FROM source_chunks_fts WHERE chunk_id IN (SELECT id FROM source_chunks WHERE source_version_id IN (SELECT id FROM source_versions WHERE source_id=?))").run(sourceId);
      db.prepare("DELETE FROM workspace_sources WHERE id=? AND workspace_id=?").run(sourceId, workspaceId);
    });
    result = { deletedSourceId: sourceId, deletedVersionCount: versions.length, workspace: saved };
  });
  updateChain = run.catch(() => undefined);
  await run;
  return result;
}

export async function doctorStore() {
  const database = getDatabase();
  importLegacyIfNeeded();
  const integrity = database.pragma("integrity_check", { simple: true }) as string;
  const migrations = database.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get() as { count: number };
  return { path: databasePath, integrity, migrations: migrations.count, schemaVersion: database.pragma("user_version", { simple: true }) as number, latestSchemaVersion, wal: true };
}

export function closeStore() {
  if (!database) return;
  try { database.pragma("wal_checkpoint(TRUNCATE)"); } catch { /* best effort during shutdown */ }
  database.close();
  database = undefined;
  catalogReady = false;
}

/** Test-only storage isolation. Product code must use the update-safe app data
 * directory selected at process startup. */
export function resetStoreForTests(directory: string) {
  if (process.env.NODE_ENV !== "test") throw new Error("Store reset is only available in tests.");
  closeStore();
  dataDirectory = directory;
  databasePath = path.join(dataDirectory, "tractionspec.sqlite");
  legacyPath = path.join(dataDirectory, "workspace.json");
  updateChain = Promise.resolve();
}
