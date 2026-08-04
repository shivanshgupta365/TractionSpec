import type Database from "better-sqlite3";

type Migration = { version: number; sql: string };

const migrations: Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS workspace_snapshots (id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS gtm_entities (
        type TEXT NOT NULL,
        id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        campaign_id TEXT,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (type, id)
      );
      CREATE INDEX IF NOT EXISTS gtm_entities_workspace_idx ON gtm_entities(workspace_id, type);
      CREATE INDEX IF NOT EXISTS gtm_entities_campaign_idx ON gtm_entities(campaign_id, type);
      CREATE TABLE IF NOT EXISTS local_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        action TEXT NOT NULL,
        detail TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    sql: `
      CREATE TABLE IF NOT EXISTS discovery_jobs (
        id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL,
        parent_job_id TEXT,
        target_mode TEXT NOT NULL CHECK(target_mode IN ('companies','people','both')),
        status TEXT NOT NULL,
        stage TEXT NOT NULL,
        requested_count INTEGER NOT NULL,
        query_plan_json TEXT NOT NULL DEFAULT '[]',
        cursors_json TEXT NOT NULL DEFAULT '{}',
        exclusions_json TEXT NOT NULL DEFAULT '[]',
        counts_json TEXT NOT NULL DEFAULT '{"companies":0,"people":0,"contacts":0,"evidence":0}',
        provider_usage_json TEXT NOT NULL DEFAULT '{}',
        error_code TEXT,
        error_message TEXT,
        cancel_requested INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS discovery_jobs_campaign_idx ON discovery_jobs(campaign_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS discovery_jobs_status_idx ON discovery_jobs(status, updated_at);

      CREATE TABLE IF NOT EXISTS discovery_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_id TEXT NOT NULL REFERENCES discovery_jobs(id) ON DELETE CASCADE,
        stage TEXT NOT NULL,
        type TEXT NOT NULL,
        message TEXT NOT NULL,
        payload_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS discovery_events_job_idx ON discovery_events(job_id, id);

      CREATE TABLE IF NOT EXISTS discovery_queries (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES discovery_jobs(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        stage TEXT NOT NULL,
        query_text TEXT NOT NULL,
        cursor_before TEXT,
        cursor_after TEXT,
        status TEXT NOT NULL,
        result_count INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS discovery_queries_job_idx ON discovery_queries(job_id, created_at);

      CREATE TABLE IF NOT EXISTS provider_connections (
        provider TEXT PRIMARY KEY,
        key_hint TEXT,
        credential_available INTEGER NOT NULL DEFAULT 0,
        tested_at TEXT,
        live INTEGER NOT NULL DEFAULT 0,
        capabilities_json TEXT NOT NULL DEFAULT '[]',
        quota_json TEXT,
        last_error TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS provider_usage (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES discovery_jobs(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        operation TEXT NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 1,
        credits REAL,
        result_count INTEGER NOT NULL DEFAULT 0,
        latency_ms INTEGER,
        status TEXT NOT NULL,
        error_code TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS provider_usage_job_idx ON provider_usage(job_id, provider);

      CREATE TABLE IF NOT EXISTS discovery_candidates (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES discovery_jobs(id) ON DELETE CASCADE,
        candidate_type TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        account_id TEXT,
        person_id TEXT,
        provider TEXT NOT NULL,
        provider_record_id TEXT,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(job_id, candidate_type, fingerprint)
      );
      CREATE INDEX IF NOT EXISTS discovery_candidates_fingerprint_idx ON discovery_candidates(candidate_type, fingerprint);

      CREATE TABLE IF NOT EXISTS enrichment_attempts (
        id TEXT PRIMARY KEY,
        job_id TEXT NOT NULL REFERENCES discovery_jobs(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        provider TEXT NOT NULL,
        operation TEXT NOT NULL,
        status TEXT NOT NULL,
        input_fingerprint TEXT NOT NULL,
        output_count INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS enrichment_attempts_job_idx ON enrichment_attempts(job_id, provider);

      CREATE TABLE IF NOT EXISTS field_provenance (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        field_name TEXT NOT NULL,
        value_text TEXT NOT NULL,
        origin_type TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_record_id TEXT,
        source_url TEXT,
        excerpt TEXT,
        observed_at TEXT NOT NULL,
        verification TEXT NOT NULL,
        confidence REAL NOT NULL,
        supersedes_id TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS field_provenance_entity_idx ON field_provenance(entity_type, entity_id, field_name, observed_at DESC);

      CREATE TABLE IF NOT EXISTS target_scores (
        id TEXT PRIMARY KEY,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        total INTEGER NOT NULL,
        grade TEXT NOT NULL,
        evidence_coverage INTEGER NOT NULL,
        components_json TEXT NOT NULL,
        evidence_ids_json TEXT NOT NULL,
        calculated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS target_scores_target_idx ON target_scores(target_type, target_id, calculated_at DESC);

      CREATE TABLE IF NOT EXISTS relationship_edges (
        id TEXT PRIMARY KEY,
        person_id TEXT,
        account_id TEXT,
        source TEXT NOT NULL,
        strength INTEGER NOT NULL,
        interaction_count INTEGER NOT NULL,
        last_interaction_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS relationship_edges_person_idx ON relationship_edges(person_id, strength DESC);
      CREATE INDEX IF NOT EXISTS relationship_edges_account_idx ON relationship_edges(account_id, strength DESC);
    `,
  },
  {
    version: 3,
    sql: `
      CREATE TABLE IF NOT EXISTS gtm_entity_versions (
        version_id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        campaign_id TEXT,
        payload TEXT NOT NULL,
        change_type TEXT NOT NULL CHECK(change_type IN ('create','update','delete')),
        changed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS gtm_entity_versions_entity_idx
        ON gtm_entity_versions(type, entity_id, version_id DESC);
      CREATE INDEX IF NOT EXISTS gtm_entity_versions_workspace_idx
        ON gtm_entity_versions(workspace_id, changed_at DESC);
    `,
  },
  {
    version: 4,
    sql: `
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        workspace_name TEXT NOT NULL,
        company_name TEXT NOT NULL,
        objective TEXT NOT NULL,
        selected_provider TEXT NOT NULL,
        selected_model TEXT NOT NULL,
        selected_model_connection_id TEXT,
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS workspaces_archived_idx ON workspaces(archived_at, updated_at DESC);

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_research_policies (
        workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
        mode TEXT NOT NULL CHECK(mode IN ('licensed','model_search','public_crawl','hybrid')),
        seed_urls_json TEXT NOT NULL DEFAULT '[]',
        max_depth INTEGER NOT NULL DEFAULT 2 CHECK(max_depth BETWEEN 0 AND 3),
        max_pages INTEGER NOT NULL DEFAULT 50 CHECK(max_pages BETWEEN 1 AND 100),
        crawl_delay_ms INTEGER NOT NULL DEFAULT 1000 CHECK(crawl_delay_ms >= 1000),
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workspace_sources (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        current_version_id TEXT,
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS workspace_sources_workspace_idx ON workspace_sources(workspace_id, archived_at, updated_at DESC);

      CREATE TABLE IF NOT EXISTS source_versions (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL REFERENCES workspace_sources(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL,
        version INTEGER NOT NULL CHECK(version > 0),
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        uploaded_at TEXT NOT NULL,
        supersedes_version_id TEXT REFERENCES source_versions(id),
        created_at TEXT NOT NULL,
        UNIQUE(source_id, version)
      );
      CREATE INDEX IF NOT EXISTS source_versions_workspace_idx ON source_versions(workspace_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS source_versions_document_idx ON source_versions(document_id);

      CREATE TABLE IF NOT EXISTS source_chunks (
        id TEXT PRIMARY KEY,
        source_version_id TEXT NOT NULL REFERENCES source_versions(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL,
        page INTEGER NOT NULL CHECK(page > 0),
        chunk_index INTEGER NOT NULL CHECK(chunk_index >= 0),
        text TEXT NOT NULL,
        source_span_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(source_version_id, page, chunk_index)
      );
      CREATE INDEX IF NOT EXISTS source_chunks_workspace_idx ON source_chunks(workspace_id, source_version_id, page, chunk_index);
      CREATE VIRTUAL TABLE IF NOT EXISTS source_chunks_fts USING fts5(
        chunk_id UNINDEXED,
        workspace_id UNINDEXED,
        text,
        tokenize='unicode61'
      );

      INSERT OR IGNORE INTO workspaces(
        id, workspace_name, company_name, objective, selected_provider,
        selected_model, selected_model_connection_id, archived_at, created_at, updated_at
      )
      SELECT
        id,
        COALESCE(NULLIF(json_extract(payload, '$.workspaceName'), ''), NULLIF(json_extract(payload, '$.companyName'), ''), 'Company workspace'),
        COALESCE(NULLIF(json_extract(payload, '$.companyName'), ''), 'Your company'),
        COALESCE(NULLIF(json_extract(payload, '$.objective'), ''), 'Recruit three paid design partners'),
        COALESCE(NULLIF(json_extract(payload, '$.selectedProvider'), ''), 'openai'),
        COALESCE(NULLIF(json_extract(payload, '$.selectedModel'), ''), 'gpt-5.6'),
        json_extract(payload, '$.selectedModelConnectionId'),
        json_extract(payload, '$.archivedAt'),
        COALESCE(NULLIF(json_extract(payload, '$.createdAt'), ''), updated_at),
        updated_at
      FROM workspace_snapshots;

      INSERT OR IGNORE INTO workspace_research_policies(workspace_id, mode, seed_urls_json, max_depth, max_pages, crawl_delay_ms, updated_at)
      SELECT id, 'hybrid', '[]', 2, 50, 1000, updated_at FROM workspaces;

      INSERT OR IGNORE INTO app_settings(key, value, updated_at)
      SELECT 'active_workspace_id', id, updated_at
      FROM workspaces
      WHERE archived_at IS NULL
      ORDER BY CASE WHEN id='workspace_local' THEN 0 ELSE 1 END, created_at
      LIMIT 1;

      ALTER TABLE discovery_jobs ADD COLUMN workspace_id TEXT;
      UPDATE discovery_jobs
      SET workspace_id = COALESCE(
        (SELECT workspace_id FROM gtm_entities WHERE type='campaign' AND id=discovery_jobs.campaign_id LIMIT 1),
        (SELECT value FROM app_settings WHERE key='active_workspace_id')
      )
      WHERE workspace_id IS NULL;
      CREATE INDEX IF NOT EXISTS discovery_jobs_workspace_idx ON discovery_jobs(workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS custom_model_connections (
        id TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        base_url TEXT NOT NULL,
        compatibility_mode TEXT NOT NULL CHECK(compatibility_mode IN ('responses','chat_completions')),
        model_id TEXT NOT NULL,
        key_hint TEXT,
        capabilities_json TEXT NOT NULL DEFAULT '{}',
        tested_at TEXT,
        live INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS spec_ai_threads (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        context_mode TEXT NOT NULL,
        context_ref_type TEXT,
        context_ref_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS spec_ai_threads_workspace_idx ON spec_ai_threads(workspace_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS spec_ai_messages (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES spec_ai_threads(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        provider TEXT,
        model TEXT,
        usage_json TEXT,
        status TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS spec_ai_messages_thread_idx ON spec_ai_messages(thread_id, created_at);

      CREATE TABLE IF NOT EXISTS spec_ai_citations (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL REFERENCES spec_ai_messages(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        label TEXT NOT NULL,
        excerpt TEXT NOT NULL,
        locator_json TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS spec_ai_citations_message_idx ON spec_ai_citations(message_id);

      CREATE TABLE IF NOT EXISTS spec_ai_runs (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES spec_ai_threads(id) ON DELETE CASCADE,
        message_id TEXT REFERENCES spec_ai_messages(id) ON DELETE SET NULL,
        status TEXT NOT NULL,
        provider TEXT,
        model TEXT,
        usage_json TEXT,
        error TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS spec_ai_runs_thread_idx ON spec_ai_runs(thread_id, started_at DESC);

      CREATE TABLE IF NOT EXISTS spec_ai_proposals (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL REFERENCES spec_ai_threads(id) ON DELETE CASCADE,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        action_type TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT,
        before_json TEXT,
        after_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','approved','applied','rejected')),
        requires_confirmation INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        decided_at TEXT,
        applied_at TEXT
      );
      CREATE INDEX IF NOT EXISTS spec_ai_proposals_workspace_idx ON spec_ai_proposals(workspace_id, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS spec_ai_help (
        id TEXT PRIMARY KEY,
        section TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        version TEXT NOT NULL
      );
    `,
  },
];

export function runMigrations(database: Database.Database) {
  database.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = new Set((database.prepare("SELECT version FROM schema_migrations").all() as Array<{ version: number }>).map((row) => row.version));
  const pending = migrations.filter((migration) => !applied.has(migration.version));
  for (const migration of pending) {
    const apply = database.transaction(() => {
      database.exec(migration.sql);
      database.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(migration.version, new Date().toISOString());
      database.pragma(`user_version = ${migration.version}`);
    });
    apply();
  }
  return { applied: pending.map((item) => item.version), current: migrations.at(-1)?.version ?? 0 };
}

export const latestSchemaVersion = migrations.at(-1)?.version ?? 0;
