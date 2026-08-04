import { NextResponse } from "next/server";
import { providerNames, type ProviderName } from "@/lib/domain";
import { audit } from "@/server/gtm";
import { deleteWorkspacePermanently, getActiveWorkspaceId, getWorkspace, listWorkspaces, setActiveWorkspace, updateWorkspace } from "@/server/store";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  try { return NextResponse.json({ workspace: await getWorkspace((await params).id) }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Workspace not found." }, { status: 404 }); }
}

export async function PATCH(request: Request, { params }: Context) {
  try {
    const workspaceId = (await params).id;
    const body = await request.json() as { workspaceName?: string; companyName?: string; objective?: string; selectedProvider?: ProviderName; selectedModel?: string; selectedModelConnectionId?: string | null; outboundStopped?: boolean; active?: boolean };
    if (body.selectedProvider && !(providerNames as readonly string[]).includes(body.selectedProvider)) throw new Error("Unsupported model provider.");
    const workspace = await updateWorkspace((current) => {
      if (typeof body.workspaceName === "string") {
        const value = body.workspaceName.trim().slice(0, 120);
        if (!value) throw new Error("Workspace name cannot be empty.");
        current.workspaceName = value;
      }
      if (typeof body.companyName === "string") {
        const value = body.companyName.trim().slice(0, 200);
        if (!value) throw new Error("Company name cannot be empty.");
        current.companyName = value;
      }
      if (typeof body.objective === "string") current.objective = body.objective.trim().slice(0, 500);
      if (body.selectedProvider) current.selectedProvider = body.selectedProvider;
      if (typeof body.selectedModel === "string") current.selectedModel = body.selectedModel.trim().slice(0, 160);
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
        audit(
          current,
          body.outboundStopped ? "outbound.emergency_stop" : "outbound.emergency_stop_cleared",
          "workspace",
          current.id,
          body.outboundStopped
            ? "Global outbound stop activated; active sequences were paused."
            : "Global outbound stop cleared; paused sequences remain paused until explicitly reactivated.",
        );
      }
    }, "Workspace settings updated", workspaceId);
    if (body.active) await setActiveWorkspace(workspaceId);
    return NextResponse.json({ workspace, workspaces: await listWorkspaces(), activeWorkspaceId: getActiveWorkspaceId() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid workspace update." }, { status: 400 });
  }
}

export async function DELETE(request: Request, { params }: Context) {
  try {
    const body = await request.json() as { confirmName?: string };
    if (typeof body.confirmName !== "string") throw new Error("Type the exact workspace name to confirm permanent deletion.");
    const result = await deleteWorkspacePermanently((await params).id, body.confirmName);
    return NextResponse.json({ ...result, workspaces: await listWorkspaces(), activeWorkspaceId: getActiveWorkspaceId() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not delete workspace." }, { status: 400 });
  }
}
