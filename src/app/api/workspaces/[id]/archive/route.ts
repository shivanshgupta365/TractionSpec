import { NextResponse } from "next/server";
import { archiveWorkspace, getActiveWorkspaceId, getWorkspace, listWorkspaces } from "@/server/store";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function POST(_: Request, { params }: Context) {
  try {
    const archivedWorkspace = await archiveWorkspace((await params).id);
    return NextResponse.json({ archivedWorkspace, workspace: await getWorkspace(), workspaces: await listWorkspaces(), activeWorkspaceId: getActiveWorkspaceId() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not archive workspace." }, { status: 400 });
  }
}
