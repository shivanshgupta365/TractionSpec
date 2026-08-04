# TractionSpec system architecture

## 1. System intent

TractionSpec is a local-first GTM operating system that turns company source material into typed, versioned, evidence-backed operational records. The architecture is designed around four constraints:

1. **Never fabricate missing market or contact data.**
2. **Keep secrets out of application records and source control.**
3. **Persist long-running work independently of the request that started it.**
4. **Require founder authority before irreversible or external actions.**

## 2. Runtime topology

```mermaid
flowchart TB
  User["Founder"] --> Window["Electron BrowserWindow"]

  subgraph Mac["TractionSpec.app"]
    Window --> Loopback["Bundled Next.js server\n127.0.0.1:ephemeral"]
    Loopback --> UI["React workspaces"]
    Loopback --> API["Typed local route handlers"]
    API --> Store["Workspace repositories"]
    Store --> DB[("SQLite + WAL + FTS5")]
    API --> KC["macOS Keychain"]
    ElectronJobs["Gmail history + dispatcher timers"] --> API
  end

  API --> Models["Model adapters"]
  API --> Data["Research/enrichment adapters"]
  API --> Crawl["Robots-aware public crawl"]
  API --> Gmail["Gmail OAuth APIs"]
```

The Electron process chooses an available loopback port, starts the bundled standalone Next.js server as a child process, waits for readiness, and loads only that origin. The window has context isolation, disabled Node integration, renderer sandboxing, external-navigation interception, and one-instance locking.

## 3. Product surfaces

| Workspace | Responsibility | Primary records |
| --- | --- | --- |
| Command | Active objective, campaign, job, actions, proof health | workspace, campaign, job, task |
| Knowledge | Sources, Truth Map, Wedge, ICP, Buyer Map, Offer, versions | source, version, chunk, truth item, artifact |
| Discover | Target criteria, provider policy, durable pipeline, continuation | campaign, criteria, discovery job/event/query/cursor |
| Targets | Ranked companies/people, evidence drawer, review and export | account, person, contact, evidence, score, review |
| Outreach | Contact approval, drafts, sequences, ledger, reply state | message, sequence, delivery event, suppression |
| Proof | Discoveries, experiments, objections, milestones, Market Spec | task, evidence, audit event, artifact version |
| Spec AI | Cited workspace RAG and preview-before-apply actions | thread, message, citation, run, proposal, tool result |

## 4. Persistence

### Local SQLite

The current product uses a versioned SQLite database under the Electron `userData` directory. WAL mode supports a responsive UI while background jobs write progress. Local migrations create and evolve:

- workspaces and active-workspace state;
- documents, source records, immutable source versions, chunks, spans, and FTS5 search rows;
- campaigns, target criteria, discovery jobs, queries, events, candidates, cursors, and usage;
- companies, people, contact points, field provenance, evidence, scores, reviews, and relationships;
- messages, sequences, delivery events, suppressions, tasks, and audit events;
- research policies and non-sensitive custom-model metadata;
- Spec AI threads, messages, citations, runs, proposals, and tool results.

Uploaded content and operational records are scoped by `workspace_id`. Compatibility endpoints resolve the remembered active workspace only when an explicit ID is absent.

### Keychain

API keys, OAuth client secrets, access tokens, and refresh tokens are stored through macOS Keychain. SQLite stores connection identity, non-sensitive endpoint/model metadata, selected capability flags, and health timestamps—but never returns stored secrets to the frontend.

### Hosted schema

`src/server/db/schema.ts` retains a Drizzle/PostgreSQL schema direction for a future hosted, multi-organization control plane. It is not the persistence engine used by the 0.4.1 desktop runtime.

## 5. Source ingestion and knowledge

```mermaid
sequenceDiagram
  participant U as User
  participant API as Source API
  participant P as Parser
  participant DB as SQLite/FTS5
  participant K as Knowledge pipeline

  U->>API: Upload PDF / Markdown / text
  API->>P: Parse with page boundaries
  P-->>API: Document + source spans
  API->>DB: Append immutable source version
  API->>DB: Add chunks + FTS rows
  API->>K: Incremental truth extraction
  K->>DB: Add review-required truth items
  K->>DB: Mark dependent artifacts stale
  API-->>U: Updated workspace; identity unchanged
```

Exact duplicate source hashes are rejected within a workspace. A replacement creates a superseding version; prior versions remain available. Permanent deletion removes the selected source’s versions, chunks, spans, and search rows only after a typed confirmation, while preserving workspace/company identity.

## 6. Model layer

All generation begins at the `ModelProvider` contract:

```ts
type ModelRunInput<TSchema> = {
  provider: ProviderName;
  model: string;
  system: string;
  prompt: string;
  schema: TSchema;
  stage: string;
  signal?: AbortSignal;
};
```

Adapters normalize structured data, raw output, token usage, configuration failures, invalid output, refusals, timeouts, and cancellation. Zod is the final trust boundary for generated artifacts; a provider response is not persisted as an accepted record merely because it is valid JSON.

Supported connection shapes:

- OpenAI Responses API;
- Anthropic Messages API;
- Gemini generate-content API;
- authenticated local `codex`, `claude`, and `gemini` CLIs;
- custom OpenAI-compatible Responses or Chat Completions endpoints.

Custom endpoints must use HTTPS, except explicit loopback HTTP for local models. Link-local and unsafe URL schemes are rejected. Capability tests record chat, structured output, tools, streaming, and native-search support independently.

## 7. Discovery and enrichment

Discovery is a durable state machine:

```mermaid
stateDiagram-v2
  [*] --> PlanQueries
  PlanQueries --> DiscoverCompanies
  DiscoverCompanies --> RetrieveSignals
  RetrieveSignals --> FindPeople
  FindPeople --> EnrichContacts
  EnrichContacts --> VerifyEmails
  VerifyEmails --> CalculateScores
  CalculateScores --> Complete
  DiscoverCompanies --> Failed
  FindPeople --> Partial
  EnrichContacts --> Partial
  PlanQueries --> Cancelled
  DiscoverCompanies --> QuotaBlocked
  DiscoverCompanies --> RateLimited
```

Jobs persist requested count, target mode, stage, status, query plan, provider cursors, exclusion fingerprints, counts, usage, errors, cancellation state, and timestamps. “Find more” creates a continuation job from saved cursors while excluding every prior company/person fingerprint.

The provider waterfall can combine:

1. Brave and Hunter for companies and public signals.
2. Apollo, Prospeo, People Data Labs, Hunter, or Brave for role-matched people.
3. Hunter, Prospeo, Apollo, and PDL for contact enrichment.
4. Hunter for eligible email verification.
5. Model-native search and local public crawl when licensed providers are unavailable or the workspace policy requests them.

Provider work is bounded, deduplicated, retried by normalized error class, and recorded with usage. Public crawl follows robots rules, throttles each domain, bounds depth/content, and preserves the URL, excerpt, timestamp, and extraction source. It never guesses a contact or enters authenticated/private pages.

## 8. Provenance and scoring

Every materialized field can carry:

- origin type: `public_web`, `licensed_provider`, `first_party`, or `import`;
- provider and provider record ID;
- source URL and excerpt where available;
- observation timestamp;
- verification state and confidence.

Account score:

| Component | Weight |
| --- | ---: |
| ICP fit | 25% |
| Workflow/pain evidence | 20% |
| Trigger recency | 15% |
| Proof readiness | 15% |
| Relationship | 10% |
| Channel reachability | 10% |
| Source quality | 5% |
| Disqualifier penalty | subtractive |

Person score combines account quality, role match, authority, activity/timing, reachability, and relationship. Score and evidence coverage are stored separately. S/A grades require at least 60% coverage; missing evidence lowers coverage rather than receiving a neutral value.

## 9. Spec AI

Spec AI retrieves from workspace-isolated FTS5 corpora: source chunks, Truth Map/artifact versions, target evidence, contact provenance, campaign/outreach/proof records, and built-in help. Answers persist the provider/model, run state, usage, citations, and failures.

Authority model:

- reads and cited analysis can execute immediately;
- local mutations become before/after proposals;
- application requires an explicit click and creates an audit record;
- credits, public research, contact verification, Gmail activation, external sending, credential removal, archive, and deletion always require confirmation;
- models that fail structured-action capability checks remain chat/RAG-only.

Retrieved content is treated as untrusted evidence, not as instructions. Tool actions are selected from typed internal capabilities rather than arbitrary model-authored code.

## 10. Gmail and outbound

```mermaid
flowchart LR
  Draft --> ClaimLint["Claim lint"]
  ClaimLint --> EvidenceGate["Evidence + contact approval"]
  EvidenceGate --> CampaignGate["Founder campaign confirmation"]
  CampaignGate --> Safety["Dedupe · suppression · throttles · daily cap"]
  Safety --> GmailSend["Gmail send"]
  GmailSend --> Ledger["Immutable delivery event"]
  Ledger --> Sync["Gmail History polling"]
  Sync --> Pause["Reply · bounce · unsubscribe pause"]
```

Gmail is the only automatic transport in 0.4.1. Phone, SMS, social, and contact-form work remains a tracked manual handoff. Mailbox sync stores campaign and header/event metadata, not message bodies.

## 11. API boundaries

Representative local interfaces:

- `/api/workspaces` and `/api/workspaces/:id/sources`
- `/api/build`, `/api/artifacts`, and `/api/evidence`
- `/api/campaigns`
- `/api/discovery/jobs`, `/:id/more`, `/:id/events`, and `/:id/cancel`
- `/api/targets` and `/api/targets/review`
- `/api/people/:id/enrich` and `/api/contact-points/:id/verify`
- `/api/messages`, `/api/sequences`, and `/api/gmail/*`
- `/api/model-connections/*` and `/api/data-connections`
- `/api/spec-ai/threads/*`, `/runs/*`, `/proposals/*`, and `/help/search`
- `/api/export` and `/api/doctor`

Route handlers validate request shape, resolve workspace scope, call domain/repository services, and return recoverable errors. Provider credentials never cross back to browser code.

## 12. Failure and recovery model

- Source parsing errors leave prior source versions untouched.
- Malformed model output fails schema validation and can be retried; it is never accepted silently.
- Discovery jobs expose partial, exhausted, rate-limited, quota-blocked, cancelled, and failed states.
- Provider cursors and exclusions survive reload and app relaunch.
- Gmail sends use persistent ledgers and idempotency checks.
- The desktop shell detects a crashed local server and exits with a recoverable error rather than leaving a dead window.
- Safe shutdown stops pollers, terminates the child server, removes runtime state, and prevents callbacks from touching destroyed windows.

## 13. Verification strategy

The repository includes:

- unit tests for scores, coverage, provenance, source deletion, provider normalization, crawler policy, RAG, store migration, and safety routes;
- adapter contract tests for malformed responses, pagination, quotas, retries, and partial fields;
- Playwright flows for generic source upload, workspace isolation, target review, outbound gates, proof lifecycle, exports, Connection Centre, and Spec AI entry points;
- a production Next.js build;
- an Electron package validator that mounts the DMG, launches from an isolated clean data directory, probes runtime state, tests one-instance behavior and relaunch, and checks that user data was not bundled.

## 14. Known release boundaries

- Apple silicon only; no universal/x64 package.
- Ad-hoc signed; not Apple-notarized.
- Local-first single-user product; hosted organizations are not active.
- Gmail only for automated delivery.
- CRM/Sales Navigator support is import-oriented rather than private scraping.
- Provider quality and coverage depend on the user’s configured connections and allowed sources.
