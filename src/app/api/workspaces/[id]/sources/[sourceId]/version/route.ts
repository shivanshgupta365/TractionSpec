import { NextResponse } from "next/server";
import { parseUpload } from "@/server/pipeline";
import { addWorkspaceSource } from "@/server/store";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; sourceId: string }> };

export async function POST(request: Request, { params }: Context) {
  try {
    const body = await request.formData();
    const file = body.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a replacement source version." }, { status: 400 });
    if (file.size > 20 * 1024 * 1024) return NextResponse.json({ error: "Sources must be 20 MB or smaller." }, { status: 413 });
    const { id: workspaceId, sourceId } = await params;
    return NextResponse.json(await addWorkspaceSource(workspaceId, await parseUpload(file), sourceId), { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not index the source version." }, { status: 400 });
  }
}
