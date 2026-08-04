import type { ArtifactKind, TargetMode, TruthStatus, WorkspaceState } from "@/lib/domain";
import { artifactKinds, id, targetModes, truthStatuses } from "@/lib/domain";
import { claimRisk } from "@/lib/scoring";
import { addTask, audit, createCampaign, saveArtifact } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";
import { createDiscoveryJob } from "@/server/discovery/repository";
import { processDiscoveryJob } from "@/server/discovery/worker";
import { createSpecAiProposal, getSpecAiProposal, updateSpecAiProposalStatus } from "./repository";
import { safeSpecAiActionTypes, sensitiveSpecAiActionTypes, type SpecAiActionType, type SpecAiProposal } from "./types";

const safe = new Set<string>(safeSpecAiActionTypes);
const sensitive = new Set<string>(sensitiveSpecAiActionTypes);
const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max = 3_000) => typeof value === "string" ? value.trim().slice(0, max) : undefined;
const strings = (value: unknown, max = 30) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, max) : [];

async function workspaceFor(idValue: string) {
  return (getWorkspace as (workspaceId?: string) => Promise<WorkspaceState>)(idValue);
}

async function updateWorkspaceFor(idValue: string, mutator: (workspace: WorkspaceState) => void, detail: string) {
  return (updateWorkspace as (mutator: (workspace: WorkspaceState) => WorkspaceState | void, detail?: string, workspaceId?: string) => Promise<WorkspaceState>)(mutator, detail, idValue);
}

export async function proposalBefore(workspaceId: string, input: { actionType: SpecAiActionType; targetId?: string }) {
  const workspace = await workspaceFor(workspaceId);
  switch (input.actionType) {
    case "workspace.update": return { workspaceName: workspace.workspaceName, companyName: workspace.companyName, objective: workspace.objective };
    case "campaign.update": return workspace.campaigns.find((item) => item.id === input.targetId);
    case "truth.update": return workspace.truthItems.find((item) => item.id === input.targetId);
    case "target.review": return workspace.accounts.find((item) => item.id === input.targetId) ?? workspace.people.find((item) => item.id === input.targetId);
    case "outreach.draft.update": return workspace.messages.find((item) => item.id === input.targetId);
    case "proof.task.update": return workspace.tasks.find((item) => item.id === input.targetId);
    default: return undefined;
  }
}

export async function proposalFromModel(input: { threadId: string; workspaceId: string; actionType: string; targetType: string; targetId?: string; after: unknown }) {
  if (!safe.has(input.actionType) && !sensitive.has(input.actionType)) throw new Error("Spec AI proposed an unsupported action.");
  const serialized = JSON.stringify(object(input.after));
  if (serialized.length > 20_000) throw new Error("Spec AI proposed a change that is too large to review safely.");
  const actionType = input.actionType as SpecAiActionType;
  return createSpecAiProposal({
    threadId: input.threadId,
    workspaceId: input.workspaceId,
    actionType,
    targetType: input.targetType.slice(0, 80),
    targetId: input.targetId?.slice(0, 160),
    before: await proposalBefore(input.workspaceId, { actionType, targetId: input.targetId }),
    after: JSON.parse(serialized) as Record<string, unknown>,
    requiresConfirmation: sensitive.has(actionType),
  });
}

async function applySafeProposal(proposal: SpecAiProposal) {
  return updateWorkspaceFor(proposal.workspaceId, (workspace) => {
    const after = object(proposal.after);
    switch (proposal.actionType) {
      case "workspace.update": {
        const workspaceName = text(after.workspaceName, 120); const companyName = text(after.companyName, 200); const objective = text(after.objective, 500);
        if (workspaceName) workspace.workspaceName = workspaceName;
        if (companyName) workspace.companyName = companyName;
        if (objective) workspace.objective = objective;
        audit(workspace, "spec_ai.workspace.updated", "workspace", workspace.id, "Applied founder-reviewed workspace settings proposal.");
        break;
      }
      case "campaign.create": {
        const name = text(after.name, 160); const goal = text(after.goal, 1_000);
        const mode = targetModes.includes(after.targetMode as TargetMode) ? after.targetMode as TargetMode : "both";
        if (!name || !goal) throw new Error("Campaign proposals require a name and proof goal.");
        createCampaign(workspace, { name, goal, targetMode: mode, geographies: strings(after.geographies), verticals: strings(after.verticals), companySizes: strings(after.companySizes), signals: strings(after.signals), roleSeniorities: strings(after.roleSeniorities), desiredProof: text(after.desiredProof, 1_000), exclusions: strings(after.exclusions), owner: text(after.owner, 100) });
        break;
      }
      case "campaign.update": {
        const campaign = workspace.campaigns.find((item) => item.id === proposal.targetId); if (!campaign) throw new Error("Campaign not found.");
        const name = text(after.name, 160); const goal = text(after.goal, 1_000); const owner = text(after.owner, 100);
        if (name) campaign.name = name; if (goal) campaign.goal = goal; if (owner) campaign.owner = owner;
        const localStatuses = ["draft", "researching", "review", "ready", "paused", "complete"] as const;
        if (typeof after.status === "string" && (localStatuses as readonly string[]).includes(after.status)) campaign.status = after.status as typeof localStatuses[number];
        campaign.updatedAt = new Date().toISOString();
        audit(workspace, "spec_ai.campaign.updated", "campaign", campaign.id, "Applied founder-reviewed campaign proposal; activation remains separately gated.");
        break;
      }
      case "truth.update": {
        const item = workspace.truthItems.find((value) => value.id === proposal.targetId); if (!item) throw new Error("Truth item not found.");
        const statement = text(after.statement, 3_000); if (statement) item.statement = statement;
        if (typeof after.status === "string" && (truthStatuses as readonly string[]).includes(after.status)) item.status = after.status as TruthStatus;
        if (typeof after.needsReview === "boolean") item.needsReview = after.needsReview;
        audit(workspace, "spec_ai.truth.updated", "truth_item", item.id, item.statement.slice(0, 180));
        break;
      }
      case "artifact.create": {
        if (typeof after.kind !== "string" || !(artifactKinds as readonly string[]).includes(after.kind)) throw new Error("A valid artifact kind is required.");
        saveArtifact(workspace, after.kind as ArtifactKind, after.content ?? {}, strings(after.sourceIds, 100), "draft");
        break;
      }
      case "target.review": {
        const account = workspace.accounts.find((item) => item.id === proposal.targetId);
        if (!account) throw new Error("Only persisted company targets can currently receive a review state from Spec AI.");
        const stage = text(after.stage, 40); const allowed = ["candidate", "qualified", "disqualified"];
        if (!stage || !allowed.includes(stage)) throw new Error("Target review must be candidate, qualified, or disqualified.");
        account.stage = stage as "candidate" | "qualified" | "disqualified";
        if (typeof after.owner === "string") account.owner = after.owner.trim().slice(0, 100);
        audit(workspace, "spec_ai.target.reviewed", "account", account.id, account.stage);
        break;
      }
      case "outreach.draft.create": {
        const accountId = text(after.accountId, 160); const account = workspace.accounts.find((item) => item.id === accountId); if (!account) throw new Error("Choose a persisted account for this outreach draft.");
        const personId = text(after.personId, 160); const person = personId ? workspace.people.find((item) => item.id === personId && item.accountId === account.id) : undefined;
        const body = text(after.body, 20_000); if (!body) throw new Error("Outreach draft body is required.");
        const evidenceIds = strings(after.evidenceIds, 100).filter((evidenceId) => workspace.evidence.some((item) => item.id === evidenceId) || workspace.truthItems.some((item) => item.id === evidenceId));
        if (!evidenceIds.length) throw new Error("Spec AI cannot create outreach without persisted evidence references.");
        const createdAt = new Date().toISOString();
        workspace.messages.unshift({ id: id("message"), accountId: account.id, personId: person?.id, campaignId: text(after.campaignId, 160) ?? account.campaignId, subject: text(after.subject, 300) || `A bounded proof plan for ${account.name}`, body, evidenceIds, claimRisk: claimRisk(workspace.truthItems, body), status: "draft", createdAt });
        audit(workspace, "spec_ai.outreach.drafted", "message", workspace.messages[0].id, "Draft only; approval and sending remain blocked.");
        break;
      }
      case "outreach.draft.update": {
        const message = workspace.messages.find((item) => item.id === proposal.targetId); if (!message) throw new Error("Outreach draft not found.");
        if (message.status !== "draft") throw new Error("Spec AI can edit draft outreach only. Approved or scheduled messages require manual review.");
        const subject = text(after.subject, 300); const body = text(after.body, 20_000);
        if (subject) message.subject = subject; if (body) { message.body = body; message.claimRisk = claimRisk(workspace.truthItems, body); }
        audit(workspace, "spec_ai.outreach.updated", "message", message.id, "Draft updated; approval remains separate.");
        break;
      }
      case "proof.task.create": {
        const title = text(after.title, 300); if (!title) throw new Error("Proof task title is required.");
        addTask(workspace, { campaignId: text(after.campaignId, 160), accountId: text(after.accountId, 160), personId: text(after.personId, 160), type: "research", title, owner: text(after.owner, 100) || "Founder", dueAt: text(after.dueAt, 50) });
        break;
      }
      case "proof.task.update": {
        const task = workspace.tasks.find((item) => item.id === proposal.targetId); if (!task) throw new Error("Proof task not found.");
        const title = text(after.title, 300); const owner = text(after.owner, 100); if (title) task.title = title; if (owner) task.owner = owner;
        if (typeof after.status === "string" && ["open", "in_progress", "complete", "cancelled"].includes(after.status)) task.status = after.status as typeof task.status;
        if (typeof after.dueAt === "string") task.dueAt = after.dueAt.slice(0, 50);
        audit(workspace, "spec_ai.proof_task.updated", "task", task.id, task.status);
        break;
      }
      default: throw new Error("This action requires a separate explicit confirmation flow.");
    }
  }, `Spec AI applied ${proposal.actionType}`);
}

async function applySensitiveProposal(proposal: SpecAiProposal) {
  if (proposal.actionType !== "research.start") {
    throw new Error("This sensitive action must be completed in its dedicated screen so TractionSpec can enforce all approval and delivery gates.");
  }
  const workspace = await workspaceFor(proposal.workspaceId);
  const after = object(proposal.after);
  const campaignId = text(after.campaignId, 160) ?? proposal.targetId;
  const campaign = workspace.campaigns.find((item) => item.id === campaignId); if (!campaign) throw new Error("Campaign not found in this workspace.");
  const limit = typeof after.limit === "number" ? Math.max(1, Math.min(100, Math.round(after.limit))) : 25;
  const job = createDiscoveryJob({ workspaceId: workspace.id, campaignId: campaign.id, targetMode: campaign.targetMode, requestedCount: limit });
  void processDiscoveryJob(job.id);
  return { workspace, job };
}

export async function applySpecAiProposal(idValue: string, input: { confirmSensitive?: boolean } = {}) {
  const proposal = getSpecAiProposal(idValue); if (!proposal) throw new Error("Spec AI proposal not found.");
  if (proposal.status !== "pending" && proposal.status !== "approved") throw new Error(`This proposal is already ${proposal.status}.`);
  if (proposal.requiresConfirmation && !input.confirmSensitive) throw new Error("Confirm this provider-spend or external action explicitly before applying it.");
  try {
    const result = proposal.requiresConfirmation ? await applySensitiveProposal(proposal) : { workspace: await applySafeProposal(proposal) };
    return { proposal: updateSpecAiProposalStatus(proposal.id, "applied"), ...result };
  } catch (error) {
    // A failed proposal remains pending, reviewable, and retryable. It is
    // never marked approved or applied when an underlying safety gate rejects.
    throw error;
  }
}
