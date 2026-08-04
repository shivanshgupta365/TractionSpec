import { NextResponse } from "next/server";
import { cliProviderDetails, syncCliConnection, type CliProvider } from "@/server/cli-auth";

export const runtime = "nodejs";
const isCliProvider = (value: unknown): value is CliProvider => typeof value === "string" && value in cliProviderDetails;

export async function POST(request: Request) {
  try {
    const body = await request.json() as { provider?: unknown };
    if (!isCliProvider(body.provider)) return NextResponse.json({ error: "Unknown account connection." }, { status: 400 });
    return NextResponse.json({ connection: await syncCliConnection(body.provider) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not sync this account." }, { status: 500 });
  }
}
