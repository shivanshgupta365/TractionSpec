import { NextResponse } from "next/server";
import type { ResearchPolicy } from "@/lib/domain";
import { getResearchPolicy, updateResearchPolicy } from "@/server/store";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  try { return NextResponse.json({ policy: await getResearchPolicy((await params).id) }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Research policy not found." }, { status: 404 }); }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const body = await request.json() as Partial<Omit<ResearchPolicy, "workspaceId" | "updatedAt">>;
    return NextResponse.json({ policy: await updateResearchPolicy((await params).id, body) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid research policy." }, { status: 400 });
  }
}
