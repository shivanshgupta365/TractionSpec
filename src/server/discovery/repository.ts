import { id, type DataProviderName, type DiscoveryEvent, type DiscoveryJob, type DiscoveryStage, type DiscoveryStatus, type ResearchEvidenceProviderName, type TargetMode } from "@/lib/domain";
import { getDatabase } from "@/server/store";

type JobRow = {
  id: string; workspace_id?: string; campaign_id: string; parent_job_id?: string; target_mode: TargetMode; status: DiscoveryStatus; stage: DiscoveryStage;
  requested_count: number; query_plan_json: string; cursors_json: string; exclusions_json: string; counts_json: string;
  provider_usage_json: string; error_code?: string; error_message?: string; cancel_requested: number;
  created_at: string; updated_at: string; completed_at?: string;
};

const parse = <T>(value: string, fallback: T): T => { try { return JSON.parse(value) as T; } catch { return fallback; } };
const timestamp = () => new Date().toISOString();

function mapJob(row: JobRow): DiscoveryJob {
  return {
    id: row.id, workspaceId: row.workspace_id, campaignId: row.campaign_id, parentJobId: row.parent_job_id, targetMode: row.target_mode,
    status: row.status, stage: row.stage, requestedCount: row.requested_count,
    queryPlan: parse(row.query_plan_json, []), cursors: parse(row.cursors_json, {}), exclusionFingerprints: parse(row.exclusions_json, []),
    counts: parse(row.counts_json, { companies: 0, people: 0, contacts: 0, evidence: 0 }), providerUsage: parse(row.provider_usage_json, {}),
    errorCode: row.error_code, errorMessage: row.error_message, cancelRequested: Boolean(row.cancel_requested),
    createdAt: row.created_at, updatedAt: row.updated_at, completedAt: row.completed_at,
  };
}

export function createDiscoveryJob(input: { workspaceId?: string; campaignId: string; targetMode: TargetMode; requestedCount?: number; parentJobId?: string; cursors?: Partial<Record<DataProviderName, string>>; exclusions?: string[]; querySeeds?: string[] }) {
  const createdAt = timestamp();
  const job: DiscoveryJob = {
    id: id("job"), workspaceId: input.workspaceId, campaignId: input.campaignId, parentJobId: input.parentJobId, targetMode: input.targetMode,
    status: "queued", stage: "plan_queries", requestedCount: Math.max(1, Math.min(100, input.requestedCount ?? 25)), queryPlan: [...new Set((input.querySeeds ?? []).map((value) => value.trim()).filter(Boolean))].slice(0, 12),
    cursors: input.cursors ?? {}, exclusionFingerprints: [...new Set(input.exclusions ?? [])],
    counts: { companies: 0, people: 0, contacts: 0, evidence: 0 }, providerUsage: {}, cancelRequested: false,
    createdAt, updatedAt: createdAt,
  };
  getDatabase().prepare(`INSERT INTO discovery_jobs(
    id,workspace_id,campaign_id,parent_job_id,target_mode,status,stage,requested_count,query_plan_json,cursors_json,exclusions_json,counts_json,provider_usage_json,cancel_requested,created_at,updated_at
  ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    job.id, job.workspaceId ?? null, job.campaignId, job.parentJobId ?? null, job.targetMode, job.status, job.stage, job.requestedCount,
    JSON.stringify(job.queryPlan), JSON.stringify(job.cursors), JSON.stringify(job.exclusionFingerprints), JSON.stringify(job.counts), "{}", 0, createdAt, createdAt,
  );
  addDiscoveryEvent(job.id, "plan_queries", "status", "Discovery job queued.", { requestedCount: job.requestedCount, targetMode: job.targetMode });
  return job;
}

export function getDiscoveryJob(jobId: string) {
  const row = getDatabase().prepare("SELECT * FROM discovery_jobs WHERE id=?").get(jobId) as JobRow | undefined;
  return row ? mapJob(row) : undefined;
}

export function listDiscoveryJobs(campaignId?: string, limit = 20, workspaceId?: string) {
  const rows = campaignId
    ? getDatabase().prepare(`SELECT * FROM discovery_jobs WHERE campaign_id=? ${workspaceId ? "AND workspace_id=?" : ""} ORDER BY created_at DESC LIMIT ?`).all(...(workspaceId ? [campaignId, workspaceId, limit] : [campaignId, limit]))
    : workspaceId
      ? getDatabase().prepare("SELECT * FROM discovery_jobs WHERE workspace_id=? ORDER BY created_at DESC LIMIT ?").all(workspaceId, limit)
      : getDatabase().prepare("SELECT * FROM discovery_jobs ORDER BY created_at DESC LIMIT ?").all(limit);
  return (rows as JobRow[]).map(mapJob);
}

export function updateDiscoveryJob(jobId: string, patch: Partial<Pick<DiscoveryJob, "status" | "stage" | "queryPlan" | "cursors" | "exclusionFingerprints" | "counts" | "providerUsage" | "errorCode" | "errorMessage" | "cancelRequested" | "completedAt">>) {
  const current = getDiscoveryJob(jobId); if (!current) throw new Error("Discovery job not found.");
  const next = { ...current, ...patch, updatedAt: timestamp() };
  getDatabase().prepare(`UPDATE discovery_jobs SET status=?,stage=?,query_plan_json=?,cursors_json=?,exclusions_json=?,counts_json=?,provider_usage_json=?,error_code=?,error_message=?,cancel_requested=?,updated_at=?,completed_at=? WHERE id=?`).run(
    next.status, next.stage, JSON.stringify(next.queryPlan), JSON.stringify(next.cursors), JSON.stringify(next.exclusionFingerprints), JSON.stringify(next.counts), JSON.stringify(next.providerUsage),
    next.errorCode ?? null, next.errorMessage ?? null, next.cancelRequested ? 1 : 0, next.updatedAt, next.completedAt ?? null, jobId,
  );
  return next;
}

export function requestDiscoveryCancellation(jobId: string) {
  const job = updateDiscoveryJob(jobId, { cancelRequested: true });
  addDiscoveryEvent(jobId, job.stage, "warning", "Cancellation requested. The current provider request will finish before the job stops.");
  return job;
}

export function addDiscoveryEvent(jobId: string, stage: DiscoveryStage, type: DiscoveryEvent["type"], message: string, payload?: Record<string, unknown>) {
  const createdAt = timestamp();
  const result = getDatabase().prepare("INSERT INTO discovery_events(job_id,stage,type,message,payload_json,created_at) VALUES(?,?,?,?,?,?)")
    .run(jobId, stage, type, message, payload ? JSON.stringify(payload) : null, createdAt);
  return { id: Number(result.lastInsertRowid), jobId, stage, type, message, payload, createdAt } satisfies DiscoveryEvent;
}

export function listDiscoveryEvents(jobId: string, after = 0) {
  const rows = getDatabase().prepare("SELECT * FROM discovery_events WHERE job_id=? AND id>? ORDER BY id ASC LIMIT 500").all(jobId, after) as Array<{ id: number; job_id: string; stage: DiscoveryStage; type: DiscoveryEvent["type"]; message: string; payload_json?: string; created_at: string }>;
  return rows.map((row) => ({ id: row.id, jobId: row.job_id, stage: row.stage, type: row.type, message: row.message, payload: row.payload_json ? parse(row.payload_json, {}) : undefined, createdAt: row.created_at }));
}

export function addQueryRecord(input: { jobId: string; provider: DataProviderName; stage: DiscoveryStage; query: string; cursorBefore?: string }) {
  const queryId = id("query");
  getDatabase().prepare("INSERT INTO discovery_queries(id,job_id,provider,stage,query_text,cursor_before,status,created_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(queryId, input.jobId, input.provider, input.stage, input.query, input.cursorBefore ?? null, "running", timestamp());
  return queryId;
}

export function finishQueryRecord(queryId: string, input: { status: "complete" | "failed"; resultCount: number; cursorAfter?: string; error?: string }) {
  getDatabase().prepare("UPDATE discovery_queries SET status=?,result_count=?,cursor_after=?,error=?,completed_at=? WHERE id=?")
    .run(input.status, input.resultCount, input.cursorAfter ?? null, input.error ?? null, timestamp(), queryId);
}

export function recordCandidate(input: { jobId: string; type: "company" | "person" | "contact"; fingerprint: string; accountId?: string; personId?: string; provider: ResearchEvidenceProviderName; providerRecordId?: string; payload: unknown }) {
  getDatabase().prepare(`INSERT OR IGNORE INTO discovery_candidates(id,job_id,candidate_type,fingerprint,account_id,person_id,provider,provider_record_id,payload_json,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(id("candidate"), input.jobId, input.type, input.fingerprint, input.accountId ?? null, input.personId ?? null, input.provider, input.providerRecordId ?? null, JSON.stringify(input.payload), timestamp());
}

export function campaignFingerprints(campaignId: string) {
  const rows = getDatabase().prepare(`SELECT DISTINCT c.fingerprint FROM discovery_candidates c JOIN discovery_jobs j ON j.id=c.job_id WHERE j.campaign_id=?`).all(campaignId) as Array<{ fingerprint: string }>;
  return rows.map((row) => row.fingerprint);
}

/** Build a continuation from a persisted job without dropping any provider
 * cursor or previously observed fingerprint. Kept pure so CLI, HTTP and tests
 * all use the same continuation contract. */
export function discoveryContinuationInput(parent: DiscoveryJob, campaignExclusions: string[], requestedCount = 25) {
  return {
    workspaceId: parent.workspaceId,
    campaignId: parent.campaignId,
    parentJobId: parent.id,
    targetMode: parent.targetMode,
    requestedCount: Math.max(1, Math.min(100, requestedCount)),
    querySeeds: [...parent.queryPlan],
    cursors: { ...parent.cursors },
    exclusions: [...new Set([...parent.exclusionFingerprints, ...campaignExclusions])],
  };
}

export function recordUsage(input: { jobId: string; provider: ResearchEvidenceProviderName; operation: string; resultCount: number; latencyMs: number; status: string; credits?: number; errorCode?: string }) {
  const database = getDatabase();
  database.transaction(() => {
    database.prepare(`INSERT INTO provider_usage(id,job_id,provider,operation,request_count,credits,result_count,latency_ms,status,error_code,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id("usage"), input.jobId, input.provider, input.operation, 1, input.credits ?? null, input.resultCount, input.latencyMs, input.status, input.errorCode ?? null, timestamp());
    const row = database.prepare("SELECT provider_usage_json FROM discovery_jobs WHERE id=?").get(input.jobId) as { provider_usage_json?: string } | undefined;
    if (!row) return;
    const usage = parse<DiscoveryJob["providerUsage"]>(row.provider_usage_json ?? "{}", {});
    const previous = usage[input.provider] ?? { requests: 0 };
    usage[input.provider] = {
      requests: previous.requests + 1,
      credits: (previous.credits ?? 0) + (input.credits ?? 0),
      lastError: input.status === "failed" ? input.errorCode ?? "provider_error" : previous.lastError,
    };
    database.prepare("UPDATE discovery_jobs SET provider_usage_json=?, updated_at=? WHERE id=?")
      .run(JSON.stringify(usage), timestamp(), input.jobId);
  })();
}

export function recoverInterruptedJobs(workspaceId?: string) {
  const jobs = (workspaceId
    ? getDatabase().prepare("SELECT * FROM discovery_jobs WHERE workspace_id=? AND status IN ('queued','running') ORDER BY created_at").all(workspaceId)
    : getDatabase().prepare("SELECT * FROM discovery_jobs WHERE status IN ('queued','running') ORDER BY created_at").all()) as JobRow[];
  return jobs.map(mapJob);
}
