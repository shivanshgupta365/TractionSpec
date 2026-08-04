import { NextResponse } from "next/server";
import { addPublicEvidence } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; title?: string; url?: string; excerpt?: string; interpretation?: string; confidence?: number; sourceType?: "company_site" | "public_source" | "customer_note" | "document" };
    if (!body.title || !body.url || !body.excerpt) throw new Error("Evidence title, source URL, and excerpt are required.");
    const workspace = await updateWorkspace((current) => { addPublicEvidence(current, { title: body.title!, url: body.url!, excerpt: body.excerpt!, interpretation: body.interpretation, confidence: body.confidence, sourceType: body.sourceType }); }, "Evidence added", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not add evidence." }, { status: 400 }); }
}
