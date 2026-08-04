import { NextResponse } from "next/server";
import { addAccountWithEvidence, addPublicEvidence, audit, defaultComponents, makeScore } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; name?: string; domain?: string; sourceUrl?: string; sourceExcerpt?: string; campaignId?: string; industry?: string; location?: string; headcountBand?: string; components?: Partial<ReturnType<typeof defaultComponents>> };
    if (!body.name || !body.domain || !body.sourceUrl || !body.sourceExcerpt) throw new Error("Company name, domain, public URL, and evidence excerpt are required.");
    const workspace = await updateWorkspace((current) => {
      const evidence = addPublicEvidence(current, { title: `${body.name} public evidence`, url: body.sourceUrl!, excerpt: body.sourceExcerpt!, interpretation: "Founder-added public evidence; review its fit and timing before outreach.", confidence: .72 });
      addAccountWithEvidence(current, { name: body.name!, domain: body.domain!, evidenceId: evidence.id, whyNow: body.sourceExcerpt!, campaignId: body.campaignId, industry: body.industry, location: body.location, headcountBand: body.headcountBand, components: body.components });
    }, "Account added from public evidence", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid account" }, { status: 400 }); }
}
export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; id?: string; stage?: "candidate" | "qualified" | "contacted" | "replying" | "partner" | "disqualified"; owner?: string; components?: Partial<ReturnType<typeof defaultComponents>> };
    if (!body.id) throw new Error("Account id is required.");
    const workspace = await updateWorkspace((current) => {
      const account = current.accounts.find((item) => item.id === body.id); if (!account) throw new Error("Account not found.");
      if (body.stage) account.stage = body.stage;
      if (typeof body.owner === "string") account.owner = body.owner.slice(0, 100);
      if (body.components) { const components = defaultComponents({ sourceQuality: Math.round((account.sourceQuality ?? .6) * 100), ...body.components }); const card = makeScore(current, { accountId: account.id }, account.evidenceIds, components); account.fitScore = card.total; }
      audit(current, "account.reviewed", "account", account.id, body.stage ?? "score updated");
    }, "Account review updated", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update account" }, { status: 400 }); }
}
