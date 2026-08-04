import { NextResponse } from "next/server";
import { getPublicGmailOAuthConfig, removeGmailOAuthConfig, saveGmailOAuthConfig } from "@/server/gmail-oauth";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ config: await getPublicGmailOAuthConfig() });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { clientId?: string; clientSecret?: string };
    if (!body.clientId) throw new Error("Google OAuth client ID is required.");
    return NextResponse.json({ config: await saveGmailOAuthConfig(body.clientId, body.clientSecret) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save Gmail OAuth configuration." }, { status: 400 });
  }
}

export async function DELETE() {
  await removeGmailOAuthConfig();
  return NextResponse.json({ config: await getPublicGmailOAuthConfig() });
}
