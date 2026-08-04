import { NextResponse } from "next/server";
import { parseUpload } from "@/server/pipeline";
import { addWorkspaceSource, getActiveWorkspaceId } from "@/server/store";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const body = await request.formData(); const file = body.get("file");
    if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
    if (file.size > 20 * 1024 * 1024) return NextResponse.json({ error: "Files must be 20 MB or smaller in this local build." }, { status: 413 });
    const document = await parseUpload(file);
    const workspaceId = String(body.get("workspaceId") || getActiveWorkspaceId());
    const sourceId = body.get("sourceId");
    const result = await addWorkspaceSource(workspaceId, document, typeof sourceId === "string" && sourceId ? sourceId : undefined);
    return NextResponse.json({ ...result, document: { id: document.id, pages: document.pages.length } });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not parse the document." }, { status: 400 }); }
}
