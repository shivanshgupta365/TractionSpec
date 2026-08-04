import { NextResponse } from "next/server";
import { deleteWorkspaceSource } from "@/server/store";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; sourceId: string }> };

export async function DELETE(request: Request, { params }: Context) {
  try {
    const body = await request.json() as { confirmName?: string };
    if (typeof body.confirmName !== "string") throw new Error("Type the exact source name to confirm permanent deletion.");
    const { id: workspaceId, sourceId } = await params;
    return NextResponse.json(await deleteWorkspaceSource(workspaceId, sourceId, body.confirmName));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not delete source." }, { status: 400 });
  }
}
