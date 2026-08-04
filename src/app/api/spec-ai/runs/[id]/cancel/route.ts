import { NextResponse } from "next/server";
import { cancelSpecAiRun } from "@/server/spec-ai/runtime";
import { getSpecAiThread, specAiRunStatus } from "@/server/spec-ai/repository";

export const runtime = "nodejs";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await request.json() as { workspaceId?: string };
    if (!body.workspaceId) throw new Error("workspaceId is required.");
    const run = specAiRunStatus(id);
    const thread = run ? getSpecAiThread(run.thread_id) : undefined;
    if (!run || !thread || thread.workspaceId !== body.workspaceId) return NextResponse.json({ error: "Spec AI run not found." }, { status: 404 });
    return NextResponse.json(cancelSpecAiRun(id));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not cancel the Spec AI run." }, { status: 400 });
  }
}
