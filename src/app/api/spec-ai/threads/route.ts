import { NextResponse } from "next/server";
import type { WorkspaceState } from "@/lib/domain";
import { getWorkspace } from "@/server/store";
import { createSpecAiThread, listSpecAiThreads } from "@/server/spec-ai/repository";
import { specAiContextModes, type SpecAiContextMode } from "@/server/spec-ai/types";

export const runtime = "nodejs";

async function workspaceFor(id: string) {
  return (getWorkspace as (workspaceId?: string) => Promise<WorkspaceState>)(id);
}

export async function GET(request: Request) {
  try {
    const workspaceId = new URL(request.url).searchParams.get("workspaceId");
    if (!workspaceId) throw new Error("workspaceId is required.");
    await workspaceFor(workspaceId);
    return NextResponse.json({ threads: listSpecAiThreads(workspaceId) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not list Spec AI threads." }, { status: 400 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; title?: string; contextMode?: SpecAiContextMode; contextRefType?: string; contextRefId?: string };
    if (!body.workspaceId) throw new Error("workspaceId is required.");
    await workspaceFor(body.workspaceId);
    const contextMode = body.contextMode && (specAiContextModes as readonly string[]).includes(body.contextMode) ? body.contextMode : "workspace";
    return NextResponse.json({ thread: createSpecAiThread({ workspaceId: body.workspaceId, title: body.title, contextMode, contextRefType: body.contextRefType, contextRefId: body.contextRefId }) }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create a Spec AI thread." }, { status: 400 });
  }
}
