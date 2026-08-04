import { NextResponse } from "next/server";
import { id } from "@/lib/domain";
import { claimRisk } from "@/lib/scoring";
import { audit } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

function assertChannelOwnership(
  current: Awaited<ReturnType<typeof getWorkspace>>,
  input: { accountId: string; personId?: string; channelId: string },
) {
  const account = current.accounts.find((candidate) => candidate.id === input.accountId);
  if (!account) throw new Error("Choose a source-backed account before selecting an outreach channel.");
  const person = input.personId
    ? current.people.find((candidate) => candidate.id === input.personId && candidate.accountId === account.id)
    : undefined;
  if (input.personId && !person) throw new Error("The selected person does not belong to this account.");
  const channel = current.contactChannels.find((candidate) => candidate.id === input.channelId);
  if (!channel) throw new Error("The selected public channel was not found.");

  if (person) {
    if (channel.personId !== person.id || (channel.accountId && channel.accountId !== account.id)) {
      throw new Error("The selected public channel does not belong to this person.");
    }
  } else if (channel.personId || channel.accountId !== account.id) {
    throw new Error("Choose the channel's person explicitly before drafting person-specific outreach.");
  }
  return channel;
}

export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; accountId?: string; personId?: string; channelId?: string; campaignId?: string; subject?: string; body?: string };
    const workspace = await updateWorkspace((current) => {
      const account = current.accounts.find((candidate) => candidate.id === body.accountId); if (!account) throw new Error("Choose a source-backed account before drafting outreach.");
      const person = current.people.find((candidate) => candidate.id === body.personId && candidate.accountId === account.id);
      if (body.personId && !person) throw new Error("The selected person does not belong to this account.");
      const channel = body.channelId
        ? assertChannelOwnership(current, { accountId: account.id, personId: person?.id, channelId: body.channelId })
        : undefined;
      const firstName = person?.name ? ` ${person.name.split(" ")[0]}` : "";
      const draft = body.body?.trim() || `Hi${firstName},\n\nI came across ${account.whyNow}\n\nWe are inviting a small number of teams to test a bounded, paid design-partner scope around this workflow. The work begins with a shared baseline and ends with a clear decision; it is not an open-ended implementation.\n\nWould a 20-minute working conversation be useful?\n\nBest,\n${current.companyName}`;
      const message = { id: id("message"), accountId: account.id, personId: person?.id, channelId: channel?.id, campaignId: body.campaignId ?? account.campaignId, subject: body.subject?.trim() || `A bounded proof plan for ${account.name}`, body: draft, evidenceIds: [...new Set([...account.evidenceIds, ...(person?.sourceIds ?? [])])], claimRisk: claimRisk(current.truthItems, draft), status: "draft" as const, createdAt: new Date().toISOString() };
      current.messages.unshift(message); audit(current, "message.drafted", "message", message.id, `Evidence-linked draft for ${account.name}`);
    }, "Outreach draft created", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not draft outreach" }, { status: 400 }); }
}
export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; id?: string; action?: "approve" | "schedule" | "pause"; subject?: string; content?: string; channelId?: string };
    if (!body.id) throw new Error("Message id is required.");
    const workspace = await updateWorkspace((current) => {
      const message = current.messages.find((item) => item.id === body.id); if (!message) throw new Error("Message not found.");
      if (typeof body.subject === "string") message.subject = body.subject.slice(0, 300);
      if (typeof body.content === "string") { message.body = body.content.slice(0, 20_000); message.claimRisk = claimRisk(current.truthItems, message.body); }
      if (body.channelId) {
        assertChannelOwnership(current, {
          accountId: message.accountId,
          personId: message.personId,
          channelId: body.channelId,
        });
        message.channelId = body.channelId;
      }
      if (body.action === "approve") { if (message.claimRisk !== "clear") throw new Error("Resolve the claim-risk lint before approval."); if (!message.evidenceIds.length) throw new Error("Approved outreach must cite source evidence."); message.status = "approved"; message.approvedAt = new Date().toISOString(); }
      if (body.action === "schedule") { if (message.status !== "approved") throw new Error("Approve the message before scheduling it."); message.status = "scheduled"; message.scheduledAt = new Date().toISOString(); }
      if (body.action === "pause") message.status = "paused";
      audit(current, `message.${body.action ?? "edited"}`, "message", message.id, message.subject);
    }, "Outreach message updated", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update outreach" }, { status: 400 }); }
}
