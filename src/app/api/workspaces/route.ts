import { NextResponse } from "next/server";
import type { ProviderName } from "@/lib/domain";
import { createWorkspace, getActiveWorkspaceId, listWorkspaces } from "@/server/store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const includeArchived = new URL(request.url).searchParams.get("includeArchived") === "true";
  return NextResponse.json({ workspaces: await listWorkspaces({ includeArchived }), activeWorkspaceId: getActiveWorkspaceId() });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceName?: string; companyName?: string; objective?: string; selectedProvider?: ProviderName; selectedModel?: string };
    const workspace = await createWorkspace({
      workspaceName: body.workspaceName ?? "",
      companyName: body.companyName ?? "",
      objective: body.objective,
      selectedProvider: body.selectedProvider,
      selectedModel: body.selectedModel,
    });
    return NextResponse.json({ workspace, workspaces: await listWorkspaces(), activeWorkspaceId: getActiveWorkspaceId() }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create workspace." }, { status: 400 });
  }
}
