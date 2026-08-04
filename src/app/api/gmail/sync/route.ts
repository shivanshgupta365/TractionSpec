import { NextResponse } from "next/server";
import { syncGmailHistory } from "@/server/gmail";
import { getWorkspace, saveWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function POST() {
  try { const workspace = await getWorkspace(); const result = await syncGmailHistory(workspace); await saveWorkspace(workspace, "Gmail history synced"); return NextResponse.json({ workspace, result }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Gmail sync failed." }, { status: 400 }); }
}
