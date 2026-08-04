import { NextResponse } from "next/server";
import { parseUpload } from "@/server/pipeline";
import { addWorkspaceSource, listWorkspaceSources } from "@/server/store";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function GET(_: Request, { params }: Context) {
  try { return NextResponse.json({ sources: await listWorkspaceSources((await params).id) }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not list sources." }, { status: 404 }); }
}

export async function POST(request: Request, { params }: Context) {
  try {
    const body = await request.formData();
    const file = body.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a PDF, Markdown, or text source." }, { status: 400 });
    if (file.size > 20 * 1024 * 1024) return NextResponse.json({ error: "Sources must be 20 MB or smaller." }, { status: 413 });
    const result = await addWorkspaceSource((await params).id, await parseUpload(file));
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not index the source." }, { status: 400 });
  }
}
