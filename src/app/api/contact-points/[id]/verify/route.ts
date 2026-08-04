import { NextResponse } from "next/server";
import { verifyEmail } from "@/server/enrichment/providers/hunter";
import { audit } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const body = await request.json().catch(() => ({})) as { workspaceId?: string };
    const { id } = await params; const workspace = await getWorkspace(body.workspaceId); const channel = workspace.contactChannels.find((item) => item.id === id); if (!channel) throw new Error("Contact point not found.");
    if (!/email/.test(channel.kind)) throw new Error("Only email contact points can be verified automatically in v1.");
    const result = await verifyEmail(channel.value);
    const next = await updateWorkspace((current) => { const target = current.contactChannels.find((item) => item.id === id); if (!target) throw new Error("Contact point not found."); target.verification = result.verification; target.confidence = Math.max(target.confidence, result.confidence); audit(current, "contact.verified", "contact_channel", target.id, `${target.verification} via Hunter`); }, `Contact ${id} verified`, body.workspaceId);
    return NextResponse.json({ workspace: next, verification: result });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not verify contact." }, { status: 400 }); }
}
