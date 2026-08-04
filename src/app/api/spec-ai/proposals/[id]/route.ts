import { NextResponse } from "next/server";
import { getSpecAiProposal, updateSpecAiProposalStatus } from "@/server/spec-ai/repository";

export const runtime = "nodejs";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await request.json() as { workspaceId?: string; decision?: "reject" };
    if (!body.workspaceId) throw new Error("workspaceId is required.");
    if (body.decision !== "reject") throw new Error("Only an explicit reject decision is accepted here.");
    const current = getSpecAiProposal(id); if (!current || current.workspaceId !== body.workspaceId) return NextResponse.json({ error: "Spec AI proposal not found." }, { status: 404 });
    if (current.status !== "pending" && current.status !== "approved") throw new Error(`This proposal is already ${current.status}.`);
    return NextResponse.json({ proposal: updateSpecAiProposalStatus(id, "rejected") });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not reject the Spec AI proposal." }, { status: 400 });
  }
}
