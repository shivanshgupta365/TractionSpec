import { NextResponse } from "next/server";
import { id } from "@/lib/domain";
import { canStartSequence, channelEligibility, hasDelivery, isSuppressed } from "@/lib/scoring";
import { audit } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; messageIds?: string[]; campaignId?: string; name?: string; senderIdentity?: string; dailyLimit?: number; perDomainLimit?: number };
    if (!body.messageIds?.length) throw new Error("Add approved messages before creating a sequence.");
    const workspace = await updateWorkspace((current) => {
      const messages = current.messages.filter((item) => body.messageIds!.includes(item.id)); if (messages.length !== body.messageIds!.length) throw new Error("One or more selected messages are missing.");
      if (messages.some((message) => message.status !== "approved" || message.claimRisk !== "clear")) throw new Error("Only approved, clear-claim messages can enter a sequence.");
      current.sequences.unshift({ id: id("sequence"), name: body.name?.trim() || "High-intent partner motion", messageIds: body.messageIds!, campaignId: body.campaignId ?? messages[0]?.campaignId, senderIdentity: body.senderIdentity?.trim() || current.gmail?.email, status: "draft", dailyLimit: Math.min(30, Math.max(1, body.dailyLimit ?? 30)), perDomainLimit: Math.min(10, Math.max(1, body.perDomainLimit ?? 3)), sentToday: 0 });
    }, "Sequence created", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create sequence" }, { status: 400 }); }
}
export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; id?: string; action?: "confirm" | "start" | "pause" | "stop" };
    if (!body.id || !body.action) throw new Error("Sequence id and action are required.");
    const workspace = await updateWorkspace((current) => {
      const sequence = current.sequences.find((candidate) => candidate.id === body.id); if (!sequence) throw new Error("Sequence not found.");
      if (body.action === "confirm") { sequence.campaignConfirmedAt = new Date().toISOString(); if (sequence.campaignId) { const campaign = current.campaigns.find((item) => item.id === sequence.campaignId); if (campaign) campaign.confirmedAt = sequence.campaignConfirmedAt; } }
      if (body.action === "pause" || body.action === "stop") { sequence.status = body.action === "stop" ? "stopped" : "paused"; sequence.pauseReason = body.action === "stop" ? "Stopped by founder." : "Paused by founder."; }
      if (body.action === "start") {
        const gate = canStartSequence(sequence, current.messages, current.accounts, current.outboundStopped); if (!gate.ok) throw new Error(gate.reason);
        if (!current.gmail?.email) throw new Error("Connect and verify a Gmail sender before activating a cadence.");
        if (sequence.campaignId) { const campaign = current.campaigns.find((item) => item.id === sequence.campaignId); if (!campaign?.confirmedAt) throw new Error("Founder confirmation is required at the campaign level."); campaign.status = "active"; campaign.updatedAt = new Date().toISOString(); }
        for (const message of current.messages.filter((item) => sequence.messageIds.includes(item.id))) {
          const channel = current.contactChannels.find((item) => item.id === message.channelId); if (!channel) throw new Error(`Select an approved public email channel for “${message.subject}”.`);
          const eligibility = channelEligibility(channel); if (!eligibility.ok || eligibility.delivery !== "email") throw new Error(eligibility.ok ? "Only approved email channels can join Gmail automation." : eligibility.reason);
          if (isSuppressed(channel.value, current.suppressions, sequence.campaignId)) throw new Error(`${channel.value} is suppressed.`);
          if (hasDelivery(channel.value, current.deliveryEvents)) throw new Error(`${channel.value} has already received a delivery.`);
          const account = current.accounts.find((item) => item.id === message.accountId); if (!account || account.stage === "disqualified") throw new Error("Every recipient must be attached to an eligible account.");
          message.status = "scheduled"; message.scheduledAt = new Date().toISOString();
          const domain = channel.value.split("@")[1]?.toLowerCase() ?? "unknown";
          current.deliveryEvents.unshift({ id: id("delivery"), messageId: message.id, sequenceId: sequence.id, recipient: channel.value, domain, type: "scheduled", occurredAt: new Date().toISOString(), detail: "Founder-approved Gmail cadence." });
        }
        sequence.status = "active"; sequence.startedAt = new Date().toISOString(); sequence.pauseReason = undefined;
      }
      audit(current, `sequence.${body.action}`, "sequence", sequence.id, sequence.name);
    }, "Sequence updated", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update sequence" }, { status: 400 }); }
}
