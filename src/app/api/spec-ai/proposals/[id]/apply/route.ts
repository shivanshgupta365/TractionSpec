import { NextResponse } from "next/server";
import { applySpecAiProposal } from "@/server/spec-ai/actions";
import { getSpecAiProposal, updateSpecAiProposalStatus } from "@/server/spec-ai/repository";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({})) as { workspaceId?: string; confirmSensitive?: boolean };
    if (!body.workspaceId) throw new Error("workspaceId is required.");
    const current = getSpecAiProposal(id);
    if (!current || current.workspaceId !== body.workspaceId) return NextResponse.json({ error: "Spec AI proposal not found." }, { status: 404 });
    return NextResponse.json(await applySpecAiProposal(id, { confirmSensitive: body.confirmSensitive === true }));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not apply the Spec AI proposal." }, { status: 400 });
  }
}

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
