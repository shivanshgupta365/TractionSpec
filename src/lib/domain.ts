import { z } from "zod";

export const truthStatuses = [
  "verified_document",
  "customer_reported",
  "internal_target",
  "hypothesis",
  "vision",
  "current_gap",
  "prohibited_claim",
  "unknown",
] as const;
export type TruthStatus = (typeof truthStatuses)[number];

export const artifactKinds = [
  "truth_map", "wedge", "icp", "buyer_map", "partner_offer", "account_spec",
  "outreach_playbook", "evidence_notebook", "proof_plan", "market_spec",
] as const;
export type ArtifactKind = (typeof artifactKinds)[number];

export const sourceSpanSchema = z.object({
  id: z.string(),
  documentId: z.string(),
  page: z.number().int().positive(),
  excerpt: z.string().min(1),
  start: z.number().int().nonnegative().optional(),
  end: z.number().int().nonnegative().optional(),
});
export type SourceSpan = z.infer<typeof sourceSpanSchema>;

export const truthItemSchema = z.object({
  id: z.string(),
  domain: z.enum(["product", "customer", "market", "commercial", "risk", "roadmap"]),
  statement: z.string().min(1),
  status: z.enum(truthStatuses),
  confidence: z.number().min(0).max(1),
  sourceIds: z.array(z.string()),
  needsReview: z.boolean(),
});
export type TruthItem = z.infer<typeof truthItemSchema>;

export const evidenceSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string().url().optional(),
  excerpt: z.string(),
  sourceType: z.enum(["company_site", "public_source", "customer_note", "document"]),
  retrievedAt: z.string(),
  interpretation: z.string(),
  confidence: z.number().min(0).max(1),
});
export type Evidence = z.infer<typeof evidenceSchema>;

export const wedgeSchema = z.object({
  segment: z.string(),
  workflow: z.string(),
  buyer: z.string(),
  trigger: z.string(),
  rationale: z.string(),
  score: z.number().min(0).max(100),
  sourceIds: z.array(z.string()),
});
export type Wedge = z.infer<typeof wedgeSchema>;

export const marketSpecSchema = z.object({
  title: z.string(),
  objective: z.string(),
  generatedAt: z.string(),
  wedge: wedgeSchema,
  alternatives: z.array(wedgeSchema).min(2).max(3),
  icp: z.object({
    summary: z.string(),
    signals: z.array(z.string()).min(3),
    disqualifiers: z.array(z.string()).min(2),
  }),
  buyerMap: z.array(z.object({ role: z.string(), job: z.string(), concern: z.string(), influence: z.string() })).min(3),
  partnerOffer: z.object({
    name: z.string(),
    scope: z.string(),
    duration: z.string(),
    successMetric: z.string(),
    commercialShape: z.string(),
    exclusions: z.array(z.string()),
  }),
  accountCriteria: z.array(z.string()).min(3),
  proofPlan: z.array(z.object({ hypothesis: z.string(), evidence: z.string(), decision: z.string() })).min(3),
  sprint: z.array(z.object({ day: z.string(), action: z.string(), proof: z.string() })).min(5),
  claimRules: z.array(z.string()).min(3),
});
export type MarketSpec = z.infer<typeof marketSpecSchema>;

export const accountSchema = z.object({
  id: z.string(),
  name: z.string(),
  domain: z.string(),
  fitScore: z.number().min(0).max(100),
  stage: z.enum(["candidate", "qualified", "contacted", "replying", "partner", "disqualified"]),
  evidenceIds: z.array(z.string()),
  whyNow: z.string(),
  campaignId: z.string().optional(),
  industry: z.string().optional(),
  location: z.string().optional(),
  headcountBand: z.string().optional(),
  owner: z.string().optional(),
  sourceQuality: z.number().min(0).max(1).optional(),
});
export type Account = z.infer<typeof accountSchema>;

export const personSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  name: z.string(),
  role: z.string(),
  email: z.string().email().optional(),
  sourceIds: z.array(z.string()),
  priority: z.number().min(0).max(100),
  campaignId: z.string().optional(),
  profileUrl: z.string().url().optional(),
  seniority: z.string().optional(),
  reviewStatus: z.enum(["review_required", "qualified", "hold", "rejected"]).optional(),
  owner: z.string().optional(),
});
export type Person = z.infer<typeof personSchema>;

/** The local GTM engine is deliberately explicit about what was observed,
 * what was inferred, and which action is allowed next. These records are
 * persisted in the local SQLite workspace, not reconstructed UI state. */
export const targetModes = ["companies", "people", "both"] as const;
export type TargetMode = (typeof targetModes)[number];
export const dataProviderNames = ["brave", "hunter", "prospeo", "apollo", "pdl"] as const;
export type DataProviderName = (typeof dataProviderNames)[number];
/** Evidence-producing sources that do not require a separately connected data
 * provider. Kept separate from dataProviderNames so they never appear as API
 * credential cards or inherit licensed-provider behavior. */
export type ResearchEvidenceProviderName = DataProviderName | "public_crawl" | "openai_search" | "anthropic_search" | "gemini_search";
export const originTypes = ["public_web", "licensed_provider", "first_party", "import"] as const;
export type OriginType = (typeof originTypes)[number];
export const discoveryStages = [
  "plan_queries", "discover_companies", "retrieve_signals", "find_people",
  "enrich_contacts", "verify_emails", "calculate_scores", "complete",
] as const;
export type DiscoveryStage = (typeof discoveryStages)[number];
export const discoveryStatuses = ["queued", "running", "complete", "partial", "failed", "cancelled", "exhausted", "quota_blocked", "rate_limited"] as const;
export type DiscoveryStatus = (typeof discoveryStatuses)[number];
export const contactKinds = ["company_email", "work_email", "public_email", "switchboard", "company_phone", "direct_phone", "social", "contact_form"] as const;
export type ContactKind = (typeof contactKinds)[number];

export type TargetCriteria = {
  id: string;
  campaignId: string;
  targetMode: TargetMode;
  geographies: string[];
  verticals: string[];
  companySizes: string[];
  signals: string[];
  roleSeniorities: string[];
  desiredProof: string;
  exclusions: string[];
  createdAt: string;
  updatedAt: string;
};

export type Campaign = {
  id: string;
  name: string;
  goal: string;
  targetMode: TargetMode;
  status: "draft" | "researching" | "review" | "ready" | "active" | "paused" | "complete";
  owner: string;
  confirmedAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type ResearchRun = {
  id: string;
  campaignId: string;
  targetMode: TargetMode;
  status: "queued" | "running" | "complete" | "partial" | "failed";
  provider: "brave" | "manual";
  queries: string[];
  resultCount: number;
  sourceCount: number;
  error?: string;
  startedAt: string;
  completedAt?: string;
};

export type DiscoveryJob = {
  id: string;
  /** Optional only for rows created before the multi-workspace migration. */
  workspaceId?: string;
  campaignId: string;
  parentJobId?: string;
  targetMode: TargetMode;
  status: DiscoveryStatus;
  stage: DiscoveryStage;
  requestedCount: number;
  queryPlan: string[];
  cursors: Partial<Record<DataProviderName, string>>;
  exclusionFingerprints: string[];
  counts: { companies: number; people: number; contacts: number; evidence: number };
  providerUsage: Partial<Record<ResearchEvidenceProviderName, { requests: number; credits?: number; lastError?: string }>>;
  errorCode?: string;
  errorMessage?: string;
  cancelRequested: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
};

export type DiscoveryEvent = {
  id: number;
  jobId: string;
  stage: DiscoveryStage;
  type: "status" | "progress" | "result" | "warning" | "error";
  message: string;
  payload?: Record<string, unknown>;
  createdAt: string;
};

export type FieldProvenance = {
  id: string;
  entityType: "company" | "person" | "contact";
  entityId: string;
  fieldName: string;
  value: string;
  originType: OriginType;
  provider: ResearchEvidenceProviderName | "manual" | "csv";
  providerRecordId?: string;
  sourceUrl?: string;
  excerpt?: string;
  observedAt: string;
  verification: "observed" | "verified" | "inferred" | "unverified";
  confidence: number;
};

export type RelationshipEdge = {
  id: string;
  personId?: string;
  accountId?: string;
  source: "gmail_metadata" | "google_contacts" | "calendar" | "crm_import" | "csv_import";
  strength: number;
  interactionCount: number;
  lastInteractionAt?: string;
  createdAt: string;
  updatedAt: string;
};

export type ContactChannel = {
  id: string;
  accountId?: string;
  personId?: string;
  kind: ContactKind;
  value: string;
  sourceUrl: string;
  sourceExcerpt: string;
  observedAt: string;
  confidence: number;
  verification: "public_observed" | "verified" | "unverified";
  originType?: OriginType;
  provider?: ResearchEvidenceProviderName | "manual" | "csv";
  providerRecordId?: string;
  reviewStatus?: "review_required" | "approved" | "rejected";
  approvedAt?: string;
  suppressedAt?: string;
};

export type ScoreComponents = {
  icpFit: number;
  workflowPain: number;
  triggerRecency: number;
  proofReadiness: number;
  relationship: number;
  channelReachability: number;
  sourceQuality: number;
  disqualifierPenalty: number;
};
export type ScoreCard = {
  id: string;
  accountId?: string;
  personId?: string;
  total: number;
  grade: "S" | "A" | "B" | "C";
  evidenceCoverage: number;
  targetType: "account" | "person";
  components: ScoreComponents;
  evidenceIds: string[];
  explanation: string;
  calculatedAt: string;
};

export type GtmTask = {
  id: string;
  campaignId?: string;
  accountId?: string;
  personId?: string;
  channelId?: string;
  type: "research" | "review_contact" | "call" | "sms" | "social" | "approve_outreach" | "follow_up";
  title: string;
  status: "open" | "in_progress" | "complete" | "cancelled";
  owner: string;
  dueAt?: string;
  createdAt: string;
};

export type DeliveryEvent = {
  id: string;
  messageId: string;
  sequenceId?: string;
  recipient: string;
  domain: string;
  providerMessageId?: string;
  gmailThreadId?: string;
  type: "scheduled" | "sent" | "reply" | "bounce" | "unsubscribe" | "failed" | "paused";
  occurredAt: string;
  detail?: string;
};

export type Suppression = {
  id: string;
  value: string;
  scope: "global" | "campaign";
  campaignId?: string;
  reason: "opt_out" | "bounce" | "manual" | "duplicate";
  createdAt: string;
};

export type AuditEvent = {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  createdAt: string;
};

export type ArtifactVersion = {
  id: string;
  kind: ArtifactKind;
  version: number;
  content: unknown;
  sourceIds: string[];
  status: "draft" | "reviewed" | "accepted" | "rejected" | "stale";
  createdAt: string;
  updatedAt: string;
};

export const messageSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  personId: z.string().optional(),
  subject: z.string(),
  body: z.string(),
  evidenceIds: z.array(z.string()).min(1),
  claimRisk: z.enum(["clear", "review", "blocked"]),
  status: z.enum(["draft", "approved", "scheduled", "sent", "paused"]),
  createdAt: z.string(),
  campaignId: z.string().optional(),
  channelId: z.string().optional(),
  approvedAt: z.string().optional(),
  scheduledAt: z.string().optional(),
});
export type MessageDraft = z.infer<typeof messageSchema>;

export const sequenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  messageIds: z.array(z.string()).min(1),
  status: z.enum(["draft", "active", "paused", "stopped", "complete"]),
  dailyLimit: z.number().int().min(1).max(100),
  sentToday: z.number().int().min(0),
  startedAt: z.string().optional(),
  pauseReason: z.string().optional(),
  campaignConfirmedAt: z.string().optional(),
  campaignId: z.string().optional(),
  senderIdentity: z.string().optional(),
  perDomainLimit: z.number().int().min(1).max(20).optional(),
});
export type Sequence = z.infer<typeof sequenceSchema>;

export const providerNames = ["openai", "anthropic", "gemini", "codex_cli", "claude_cli", "gemini_cli"] as const;
export type ProviderName = (typeof providerNames)[number];

export const providerRunSchema = z.object({
  id: z.string(),
  // Custom OpenAI-compatible connections have durable, user-defined ids.
  // Preserve that exact routing identity instead of pretending the run used
  // one of the built-in providers.
  provider: z.string().min(1),
  model: z.string(),
  stage: z.string(),
  status: z.enum(["queued", "running", "completed", "failed", "cancelled"]),
  promptVersion: z.string(),
  schemaVersion: z.string(),
  inputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  costUsd: z.number().optional(),
  error: z.string().optional(),
  createdAt: z.string(),
});
export type ProviderRun = z.infer<typeof providerRunSchema>;

export type DocumentPage = { page: number; text: string };
export type DocumentRecord = {
  id: string;
  name: string;
  mimeType: string;
  sha256: string;
  uploadedAt: string;
  pages: DocumentPage[];
  sourceId?: string;
  sourceVersionId?: string;
  sourceVersion?: number;
};

export const researchModes = ["licensed", "model_search", "public_crawl", "hybrid"] as const;
export type ResearchMode = (typeof researchModes)[number];

export type ResearchPolicy = {
  workspaceId: string;
  mode: ResearchMode;
  seedUrls: string[];
  maxDepth: number;
  maxPages: number;
  crawlDelayMs: number;
  updatedAt: string;
};

export type WorkspaceSummary = {
  id: string;
  workspaceName: string;
  companyName: string;
  objective: string;
  selectedProvider: ProviderName;
  selectedModel: string;
  selectedModelConnectionId?: string;
  sourceCount: number;
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
  active: boolean;
};

export type SourceRecord = {
  id: string;
  workspaceId: string;
  name: string;
  mimeType: string;
  currentVersionId: string;
  versionCount: number;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
};

export type SourceVersion = {
  id: string;
  sourceId: string;
  workspaceId: string;
  documentId: string;
  version: number;
  name: string;
  mimeType: string;
  sha256: string;
  uploadedAt: string;
  supersedesVersionId?: string;
  createdAt: string;
};

export type SourceChunk = {
  id: string;
  sourceVersionId: string;
  workspaceId: string;
  documentId: string;
  page: number;
  chunkIndex: number;
  text: string;
  sourceSpanId: string;
  createdAt: string;
};

export type WorkspaceDeleteResult = {
  deletedWorkspaceId: string;
  activeWorkspaceId: string;
  workspace: WorkspaceState;
};

export type SourceDeleteResult = {
  deletedSourceId: string;
  deletedVersionCount: number;
  workspace: WorkspaceState;
};

export type WorkspaceState = {
  id: string;
  workspaceName: string;
  companyName: string;
  objective: string;
  selectedProvider: ProviderName;
  selectedModel: string;
  selectedModelConnectionId?: string;
  documents: DocumentRecord[];
  sourceSpans: SourceSpan[];
  truthItems: TruthItem[];
  evidence: Evidence[];
  marketSpec?: MarketSpec;
  accounts: Account[];
  people: Person[];
  messages: MessageDraft[];
  sequences: Sequence[];
  providerRuns: ProviderRun[];
  campaigns: Campaign[];
  targetCriteria: TargetCriteria[];
  researchRuns: ResearchRun[];
  contactChannels: ContactChannel[];
  scoreCards: ScoreCard[];
  tasks: GtmTask[];
  deliveryEvents: DeliveryEvent[];
  suppressions: Suppression[];
  auditEvents: AuditEvent[];
  artifactVersions: ArtifactVersion[];
  /** Non-sensitive status only. Tokens are held in the macOS Keychain. */
  gtmSettings: { braveConfigured: boolean; gmailHistoryId?: string; gmailLastSyncedAt?: string };
  gmail?: { email?: string; /** v1 migration only; Gmail refresh token is now in macOS Keychain. */ encryptedRefreshToken?: string; connectedAt: string; watchExpiration?: string };
  outboundStopped: boolean;
  createdAt: string;
  archivedAt?: string;
  updatedAt: string;
};

export const id = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll("-", "").slice(0, 14)}`;
