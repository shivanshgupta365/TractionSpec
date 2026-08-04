import { NextResponse } from "next/server";
import {
  getSpecAiThread,
  listSpecAiCitations,
  listSpecAiMessages,
  listSpecAiProposals,
  updateSpecAiThread,
} from "@/server/spec-ai/repository";
import { specAiContextModes, type SpecAiContextMode } from "@/server/spec-ai/types";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const workspaceId = new URL(request.url).searchParams.get("workspaceId");
  if (!workspaceId) return NextResponse.json({ error: "workspaceId is required." }, { status: 400 });
  const thread = getSpecAiThread(id);
  if (!thread || thread.workspaceId !== workspaceId) return NextResponse.json({ error: "Spec AI thread not found." }, { status: 404 });
  return NextResponse.json({ thread, messages: listSpecAiMessages(id), citations: listSpecAiCitations(id), proposals: listSpecAiProposals(id) });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await request.json() as { workspaceId?: string; title?: string; contextMode?: SpecAiContextMode; contextRefType?: string; contextRefId?: string };
    if (!body.workspaceId) throw new Error("workspaceId is required.");
    const current = getSpecAiThread(id);
    if (!current || current.workspaceId !== body.workspaceId) return NextResponse.json({ error: "Spec AI thread not found." }, { status: 404 });
    if (body.contextMode && !(specAiContextModes as readonly string[]).includes(body.contextMode)) throw new Error("Unknown Spec AI context mode.");
    return NextResponse.json({ thread: updateSpecAiThread(id, body) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update the Spec AI thread." }, { status: 400 });
  }
}
