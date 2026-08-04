import type { Account, ContactChannel, DeliveryEvent, MessageDraft, ScoreComponents, Sequence, Suppression, TruthItem } from "./domain";

export function scoreSegment(factors: { pain: number; urgency: number; access: number; proof: number; complexity: number }) {
  const raw = factors.pain * 0.28 + factors.urgency * 0.24 + factors.access * 0.2 + factors.proof * 0.2 + (10 - factors.complexity) * 0.08;
  return Math.round(Math.max(0, Math.min(100, raw * 10)));
}

export function scoreAccount(input: { fit: number; trigger: number; access: number; disqualifier: boolean }) {
  if (input.disqualifier) return 0;
  return Math.round(Math.max(0, Math.min(100, input.fit * 0.5 + input.trigger * 0.3 + input.access * 0.2)));
}

export function calculateEvidenceScore(components: ScoreComponents, targetType: "account" | "person" = "account") {
  const value = (input: number) => Math.max(0, Math.min(100, Number.isFinite(input) ? input : 0));
  const weighted = targetType === "account"
    ? value(components.icpFit) * .25 + value(components.workflowPain) * .2 + value(components.triggerRecency) * .15 + value(components.proofReadiness) * .15 + value(components.relationship) * .1 + value(components.channelReachability) * .1 + value(components.sourceQuality) * .05 - value(components.disqualifierPenalty)
    : value(components.icpFit) * .3 + value(components.workflowPain) * .25 + value(components.proofReadiness) * .15 + value(components.triggerRecency) * .1 + value(components.channelReachability) * .1 + value(components.relationship) * .1 - value(components.disqualifierPenalty);
  return Math.round(Math.max(0, Math.min(100, weighted)));
}

export function evidenceCoverage(components: ScoreComponents, targetType: "account" | "person" = "account") {
  const fields = targetType === "account"
    ? [components.icpFit, components.workflowPain, components.triggerRecency, components.proofReadiness, components.relationship, components.channelReachability, components.sourceQuality]
    : [components.icpFit, components.workflowPain, components.proofReadiness, components.triggerRecency, components.channelReachability, components.relationship];
  return Math.round(fields.filter((value) => value > 0).length / fields.length * 100);
}

export function scoreGrade(total: number, coverage: number): "S" | "A" | "B" | "C" {
  if (coverage >= 60 && total >= 85) return "S";
  if (coverage >= 60 && total >= 70) return "A";
  if (total >= 55) return "B";
  return "C";
}

export function explainScore(components: ScoreComponents) {
  const parts = [
    ["ICP fit", components.icpFit], ["workflow evidence", components.workflowPain], ["trigger recency", components.triggerRecency],
    ["proof readiness", components.proofReadiness], ["relationship", components.relationship], ["channel reachability", components.channelReachability], ["source quality", components.sourceQuality],
  ].map(([label, value]) => `${label} ${value}/100`);
  if (components.disqualifierPenalty) parts.push(`disqualifier penalty -${components.disqualifierPenalty}`);
  return parts.join(" · ");
}

export function channelEligibility(channel: ContactChannel) {
  if (channel.suppressedAt) return { ok: false as const, reason: "This public channel has been suppressed." };
  if (!channel.approvedAt) return { ok: false as const, reason: "A founder must approve the public contact before outreach." };
  if (channel.kind === "company_email" || channel.kind === "work_email" || channel.kind === "public_email") return { ok: true as const, delivery: "email" as const };
  if (channel.kind === "company_phone" || channel.kind === "direct_phone" || channel.kind === "switchboard") return { ok: true as const, delivery: "phone_handoff" as const };
  if (channel.kind === "social" || channel.kind === "contact_form") return { ok: true as const, delivery: "manual_handoff" as const };
  return { ok: false as const, reason: "Unsupported contact channel." };
}

export function normalizeRecipient(value: string) { return value.trim().toLowerCase(); }
export function isSuppressed(value: string, suppressions: Suppression[], campaignId?: string) {
  const normalized = normalizeRecipient(value);
  return suppressions.some((entry) => normalizeRecipient(entry.value) === normalized && (entry.scope === "global" || entry.campaignId === campaignId));
}
export function hasDelivery(value: string, events: DeliveryEvent[]) {
  const normalized = normalizeRecipient(value);
  return events.some((event) => normalizeRecipient(event.recipient) === normalized && ["sent", "reply", "bounce", "unsubscribe"].includes(event.type));
}
export function allowedForDomain(domain: string, events: DeliveryEvent[], dailyLimit = 3) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  return events.filter((event) => event.domain === domain && event.occurredAt >= since && event.type === "sent").length < dailyLimit;
}

export function claimRisk(truth: TruthItem[], body: string): MessageDraft["claimRisk"] {
  const lower = body.toLowerCase();
  const blocked = truth.some((item) => item.status === "prohibited_claim" && lower.includes(item.statement.toLowerCase().slice(0, 16)));
  if (blocked) return "blocked";
  const unsupportedOutcome = /\b(cut|save|reduce|guarantee|increase)\b/.test(lower) && !truth.some((item) => item.status === "customer_reported");
  return unsupportedOutcome ? "review" : "clear";
}

export function canStartSequence(sequence: Sequence, messages: MessageDraft[], accounts: Account[], outboundStopped: boolean) {
  if (outboundStopped) return { ok: false, reason: "The global outbound stop is active." };
  if (!sequence.campaignConfirmedAt) return { ok: false, reason: "Founder confirmation is required before automation starts." };
  if (sequence.dailyLimit > 30) return { ok: false, reason: "Daily send limit exceeds the high-intent operating cap." };
  const selected = messages.filter((message) => sequence.messageIds.includes(message.id));
  if (selected.length !== sequence.messageIds.length) return { ok: false, reason: "A sequence message is missing." };
  for (const message of selected) {
    const account = accounts.find((candidate) => candidate.id === message.accountId);
    if (!account || account.stage === "disqualified") return { ok: false, reason: "Every recipient must belong to a qualified account." };
    if (message.claimRisk !== "clear") return { ok: false, reason: "Messages with claim risk cannot be automated." };
    if (message.evidenceIds.length === 0) return { ok: false, reason: "Every message must cite source evidence." };
  }
  return { ok: true as const };
}
