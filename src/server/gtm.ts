import { id, type Account, type ContactChannel, type GtmTask, type ScoreComponents, type TargetMode, type WorkspaceState } from "@/lib/domain";
import { calculateEvidenceScore, claimRisk, evidenceCoverage, explainScore, scoreGrade } from "@/lib/scoring";

const timestamp = () => new Date().toISOString();

export function audit(workspace: WorkspaceState, action: string, entityType: string, entityId: string, detail: string) {
  workspace.auditEvents.unshift({ id: id("audit"), action, entityType, entityId, detail, createdAt: timestamp() });
}

export function defaultComponents(overrides: Partial<ScoreComponents> = {}): ScoreComponents {
  return { icpFit: 0, workflowPain: 0, triggerRecency: 0, proofReadiness: 0, relationship: 0, channelReachability: 0, sourceQuality: 0, disqualifierPenalty: 0, ...overrides };
}

export function makeScore(workspace: WorkspaceState, target: { accountId?: string; personId?: string }, evidenceIds: string[], components: ScoreComponents) {
  const targetType = target.personId ? "person" as const : "account" as const;
  const coverage = evidenceCoverage(components, targetType);
  const total = calculateEvidenceScore(components, targetType);
  const card = { id: id("score"), ...target, total, grade: scoreGrade(total, coverage), evidenceCoverage: coverage, targetType, components, evidenceIds, explanation: explainScore(components), calculatedAt: timestamp() };
  workspace.scoreCards = workspace.scoreCards.filter((item) => (target.accountId ? item.accountId !== target.accountId : item.personId !== target.personId));
  workspace.scoreCards.unshift(card);
  return card;
}

export function createCampaign(workspace: WorkspaceState, input: { name: string; goal: string; targetMode: TargetMode; geographies?: string[]; verticals?: string[]; companySizes?: string[]; signals?: string[]; roleSeniorities?: string[]; desiredProof?: string; exclusions?: string[]; owner?: string }) {
  const createdAt = timestamp();
  const campaign = { id: id("campaign"), name: input.name.trim(), goal: input.goal.trim(), targetMode: input.targetMode, status: "draft" as const, owner: input.owner?.trim() || "Founder", createdAt, updatedAt: createdAt };
  const criteria = { id: id("criteria"), campaignId: campaign.id, targetMode: input.targetMode, geographies: input.geographies ?? [], verticals: input.verticals ?? [], companySizes: input.companySizes ?? [], signals: input.signals ?? [], roleSeniorities: input.roleSeniorities ?? [], desiredProof: input.desiredProof?.trim() || input.goal.trim(), exclusions: input.exclusions ?? [], createdAt, updatedAt: createdAt };
  workspace.campaigns.unshift(campaign); workspace.targetCriteria.unshift(criteria);
  audit(workspace, "campaign.created", "campaign", campaign.id, `${campaign.targetMode} targets; proof: ${criteria.desiredProof}`);
  return { campaign, criteria };
}

export function addPublicEvidence(workspace: WorkspaceState, input: { title: string; url: string; excerpt: string; interpretation?: string; confidence?: number; sourceType?: "company_site" | "public_source" | "customer_note" | "document" }) {
  new URL(input.url);
  const evidence = { id: id("evidence"), title: input.title.trim(), url: input.url, excerpt: input.excerpt.trim(), sourceType: input.sourceType ?? "public_source" as const, retrievedAt: timestamp(), interpretation: input.interpretation?.trim() || "Public observation pending founder review.", confidence: Math.max(0, Math.min(1, input.confidence ?? .65)) };
  workspace.evidence.unshift(evidence); audit(workspace, "evidence.ingested", "evidence", evidence.id, evidence.url ?? evidence.title);
  return evidence;
}

export function addAccountWithEvidence(workspace: WorkspaceState, input: { name: string; domain: string; evidenceId: string; whyNow: string; campaignId?: string; industry?: string; location?: string; headcountBand?: string; components?: Partial<ScoreComponents> }) {
  const evidence = workspace.evidence.find((item) => item.id === input.evidenceId);
  if (!evidence) throw new Error("Attach public evidence before adding an account.");
  const existing = workspace.accounts.find((item) => item.domain.toLowerCase() === input.domain.toLowerCase());
  if (existing) throw new Error("This company is already in Account Radar.");
  const components = defaultComponents({ sourceQuality: Math.round(evidence.confidence * 100), workflowPain: Math.round(evidence.confidence * 100), ...input.components });
  const score = calculateEvidenceScore(components);
  const account: Account = { id: id("account"), name: input.name.trim(), domain: input.domain.replace(/^https?:\/\//, "").replace(/\/$/, "").toLowerCase(), fitScore: score, stage: "candidate", evidenceIds: [evidence.id], whyNow: input.whyNow.trim(), campaignId: input.campaignId, industry: input.industry, location: input.location, headcountBand: input.headcountBand, sourceQuality: evidence.confidence };
  workspace.accounts.unshift(account); makeScore(workspace, { accountId: account.id }, account.evidenceIds, components);
  audit(workspace, "account.added", "account", account.id, `Public-source candidate ${account.domain}`);
  return account;
}

export function addPublicPerson(workspace: WorkspaceState, input: { accountId: string; name: string; role: string; sourceId: string; profileUrl?: string; seniority?: string; campaignId?: string }) {
  const account = workspace.accounts.find((item) => item.id === input.accountId); if (!account) throw new Error("Choose an existing Account Radar company.");
  if (!workspace.evidence.some((item) => item.id === input.sourceId)) throw new Error("People must retain a public evidence record.");
  const person = { id: id("person"), accountId: input.accountId, name: input.name.trim(), role: input.role.trim(), sourceIds: [input.sourceId], priority: 0, campaignId: input.campaignId, profileUrl: input.profileUrl, seniority: input.seniority };
  workspace.people.unshift(person); makeScore(workspace, { personId: person.id }, person.sourceIds, defaultComponents({ icpFit: account.fitScore, workflowPain: Math.min(100, account.fitScore), sourceQuality: Math.round((account.sourceQuality ?? 0) * 100) }));
  audit(workspace, "person.added", "person", person.id, `Publicly observed role at ${account.name}`);
  return person;
}

export function addContactChannel(workspace: WorkspaceState, input: Omit<ContactChannel, "id" | "observedAt" | "verification"> & { verification?: ContactChannel["verification"] }) {
  if (!input.accountId && !input.personId) throw new Error("Attach the contact channel to a company or person.");
  if (!input.sourceUrl || !input.sourceExcerpt) throw new Error("Every public channel needs a source URL and excerpt.");
  new URL(input.sourceUrl);
  const normalized = input.value.trim().toLowerCase();
  const duplicate = workspace.contactChannels.find((channel) => channel.value.trim().toLowerCase() === normalized);
  if (duplicate) throw new Error("This public contact channel is already recorded.");
  const channel: ContactChannel = { id: id("contact"), ...input, value: input.value.trim(), observedAt: timestamp(), verification: input.verification ?? "public_observed", reviewStatus: input.reviewStatus ?? "review_required", confidence: Math.max(0, Math.min(1, input.confidence)) };
  workspace.contactChannels.unshift(channel);
  const task: GtmTask = { id: id("task"), accountId: channel.accountId, personId: channel.personId, channelId: channel.id, type: "review_contact", title: `Review ${channel.kind.replaceAll("_", " ")} contact`, status: "open", owner: "Founder", createdAt: timestamp() };
  workspace.tasks.unshift(task); audit(workspace, "contact.observed", "contact_channel", channel.id, `${channel.kind} from ${channel.sourceUrl}`);
  return channel;
}

export function approveContact(workspace: WorkspaceState, channelId: string, approved: boolean) {
  const channel = workspace.contactChannels.find((item) => item.id === channelId); if (!channel) throw new Error("Contact channel not found.");
  channel.approvedAt = approved ? timestamp() : undefined;
  channel.reviewStatus = approved ? "approved" : "rejected";
  const task = workspace.tasks.find((item) => item.channelId === channelId && item.type === "review_contact");
  if (task) task.status = approved ? "complete" : "cancelled";
  audit(workspace, approved ? "contact.approved" : "contact.rejected", "contact_channel", channel.id, channel.value);
  return channel;
}

export function addTask(workspace: WorkspaceState, input: Omit<GtmTask, "id" | "createdAt" | "status"> & { status?: GtmTask["status"] }) {
  const task = { id: id("task"), ...input, status: input.status ?? "open", createdAt: timestamp() };
  workspace.tasks.unshift(task); audit(workspace, "task.created", "task", task.id, task.title); return task;
}

export function saveArtifact(workspace: WorkspaceState, kind: WorkspaceState["artifactVersions"][number]["kind"], content: unknown, sourceIds: string[], status: WorkspaceState["artifactVersions"][number]["status"] = "draft") {
  const versions = workspace.artifactVersions.filter((item) => item.kind === kind);
  const created = { id: id("artifact"), kind, version: Math.max(0, ...versions.map((item) => item.version)) + 1, content, sourceIds, status, createdAt: timestamp(), updatedAt: timestamp() };
  workspace.artifactVersions.unshift(created); audit(workspace, "artifact.versioned", "artifact", created.id, `${kind} v${created.version}`); return created;
}
