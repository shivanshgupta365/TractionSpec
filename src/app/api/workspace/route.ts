import { NextResponse } from "next/server";
import { getActiveWorkspaceId, getWorkspace, listWorkspaces, setActiveWorkspace, updateWorkspace } from "@/server/store";
import type { ProviderName } from "@/lib/domain";
import { audit } from "@/server/gtm";

export async function GET(request: Request) {
  const workspaceId = new URL(request.url).searchParams.get("workspaceId") ?? undefined;
  return NextResponse.json({ workspace: await getWorkspace(workspaceId), workspaces: await listWorkspaces(), activeWorkspaceId: getActiveWorkspaceId() });
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; workspaceName?: string; companyName?: string; objective?: string; selectedProvider?: ProviderName; selectedModel?: string; selectedModelConnectionId?: string | null; outboundStopped?: boolean; active?: boolean };
    const workspace = await updateWorkspace((current) => {
      if (typeof body.workspaceName === "string" && body.workspaceName.trim()) current.workspaceName = body.workspaceName.trim().slice(0, 120);
      if (typeof body.companyName === "string") current.companyName = body.companyName.slice(0, 200);
      if (typeof body.objective === "string") current.objective = body.objective.slice(0, 500);
      if (body.selectedProvider) current.selectedProvider = body.selectedProvider;
      if (typeof body.selectedModel === "string") current.selectedModel = body.selectedModel.slice(0, 160);
      if (body.selectedModelConnectionId === null) delete current.selectedModelConnectionId;
      else if (typeof body.selectedModelConnectionId === "string") current.selectedModelConnectionId = body.selectedModelConnectionId.slice(0, 160);
      if (typeof body.outboundStopped === "boolean" && body.outboundStopped !== current.outboundStopped) {
        current.outboundStopped = body.outboundStopped;
        if (body.outboundStopped) {
          for (const sequence of current.sequences.filter((item) => item.status === "active")) {
            sequence.status = "paused";
            sequence.pauseReason = "Global outbound stop activated by the founder.";
          }
        }
        audit(current, body.outboundStopped ? "outbound.emergency_stop" : "outbound.emergency_stop_cleared", "workspace", current.id, body.outboundStopped ? "Global outbound stop activated; active sequences were paused." : "Global outbound stop cleared; paused sequences remain paused until explicitly reactivated.");
      }
    }, "Workspace updated", body.workspaceId);
    if (body.active && body.workspaceId) await setActiveWorkspace(body.workspaceId);
    return NextResponse.json({ workspace, workspaces: await listWorkspaces(), activeWorkspaceId: getActiveWorkspaceId() });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid workspace update" }, { status: 400 }); }
}
