import { NextResponse } from "next/server";
import { addContactChannel, addPublicEvidence, addPublicPerson } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; accountId?: string; name?: string; role?: string; email?: string; sourceUrl?: string; sourceExcerpt?: string; profileUrl?: string; campaignId?: string };
    if (!body.accountId || !body.name || !body.role || !body.sourceUrl || !body.sourceExcerpt) throw new Error("Account, name, role, public source URL, and source excerpt are required.");
    if (body.email && !/^\S+@\S+\.\S+$/.test(body.email)) throw new Error("Enter a valid email address.");
    const workspace = await updateWorkspace((current) => {
      const evidence = addPublicEvidence(current, { title: `${body.name} public profile`, url: body.sourceUrl!, excerpt: body.sourceExcerpt!, interpretation: "Publicly observed role; it must be reviewed before assuming this is current.", confidence: .65 });
      const person = addPublicPerson(current, { accountId: body.accountId!, name: body.name!, role: body.role!, sourceId: evidence.id, profileUrl: body.profileUrl, campaignId: body.campaignId });
      if (body.email) addContactChannel(current, { accountId: person.accountId, personId: person.id, kind: "public_email", value: body.email, sourceUrl: body.sourceUrl!, sourceExcerpt: body.sourceExcerpt!, confidence: .6, verification: "public_observed" });
    }, "Person added from public evidence", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid person" }, { status: 400 }); }
}
