import { NextResponse } from "next/server";
import type { ContactKind } from "@/lib/domain";
import { addContactChannel, addPublicEvidence, addPublicPerson, approveContact } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

const kinds: ContactKind[] = ["company_email", "work_email", "public_email", "switchboard", "company_phone", "direct_phone", "social", "contact_form"];
export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    const workspace = await updateWorkspace((current) => {
      if (body.action === "person") {
        if (typeof body.accountId !== "string" || typeof body.name !== "string" || typeof body.role !== "string" || typeof body.sourceUrl !== "string" || typeof body.sourceExcerpt !== "string") throw new Error("Account, name, role, source URL, and public excerpt are required.");
        const evidence = addPublicEvidence(current, { title: `${body.name} public role`, url: body.sourceUrl, excerpt: body.sourceExcerpt, interpretation: "Publicly observed role; do not assume it remains current.", confidence: typeof body.confidence === "number" ? body.confidence : .65 });
        addPublicPerson(current, { accountId: body.accountId, name: body.name, role: body.role, sourceId: evidence.id, profileUrl: typeof body.profileUrl === "string" ? body.profileUrl : undefined, seniority: typeof body.seniority === "string" ? body.seniority : undefined, campaignId: typeof body.campaignId === "string" ? body.campaignId : undefined });
      } else {
        if (typeof body.kind !== "string" || !kinds.includes(body.kind as ContactKind) || typeof body.value !== "string" || typeof body.sourceUrl !== "string" || typeof body.sourceExcerpt !== "string") throw new Error("Contact type, value, public URL, and excerpt are required.");
        addContactChannel(current, { accountId: typeof body.accountId === "string" ? body.accountId : undefined, personId: typeof body.personId === "string" ? body.personId : undefined, kind: body.kind as ContactKind, value: body.value, sourceUrl: body.sourceUrl, sourceExcerpt: body.sourceExcerpt, confidence: typeof body.confidence === "number" ? body.confidence : .65, verification: "public_observed" });
      }
    }, "Public contact added", typeof body.workspaceId === "string" ? body.workspaceId : undefined);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not add public contact." }, { status: 400 }); }
}
export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; id?: string; action?: "approve" | "reject" | "suppress" };
    if (!body.id || !body.action) throw new Error("Contact and action are required.");
    const channelId = body.id;
    const workspace = await updateWorkspace((current) => {
      const channel = current.contactChannels.find((item) => item.id === channelId); if (!channel) throw new Error("Contact channel not found.");
      if (body.action === "approve") approveContact(current, channelId, true);
      if (body.action === "reject") approveContact(current, channelId, false);
      if (body.action === "suppress") { channel.suppressedAt = new Date().toISOString(); current.suppressions.unshift({ id: `suppression_${crypto.randomUUID().slice(0, 8)}`, value: channel.value, scope: "global", reason: "manual", createdAt: new Date().toISOString() }); }
    }, "Contact review updated", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update contact." }, { status: 400 }); }
}
