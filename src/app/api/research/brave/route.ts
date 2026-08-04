import { NextResponse } from "next/server";
import { braveConfigured, saveBraveKey } from "@/server/research";
import { saveDataProviderKey } from "@/server/data-connections";
import { getWorkspace, updateWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function GET() { return NextResponse.json({ configured: await braveConfigured() }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as { apiKey?: string }; if (!body.apiKey) throw new Error("A Brave Search API key is required.");
    await Promise.all([saveBraveKey(body.apiKey), saveDataProviderKey("brave", body.apiKey)]);
    const workspace = await updateWorkspace((current) => { current.gtmSettings.braveConfigured = true; }, "Brave Search connected");
    return NextResponse.json({ workspace, configured: true });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not connect Brave Search." }, { status: 400 }); }
}
