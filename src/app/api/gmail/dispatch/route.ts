import { NextResponse } from "next/server";
import { sendEligibleMessages } from "@/server/gmail";
import { getWorkspace, saveWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function POST() {
  try { const workspace = await getWorkspace(); const sent = await sendEligibleMessages(workspace); return NextResponse.json({ workspace: await saveWorkspace(workspace), sent }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Gmail dispatch failed." }, { status: 400 }); }
}
