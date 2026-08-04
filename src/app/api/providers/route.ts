import { NextResponse } from "next/server";
import { apiProviders, getPublicConnections, removeApiKey, saveApiKey, type ApiProvider } from "@/server/connections";
import { readCliConnections } from "@/server/cli-auth";

export const runtime = "nodejs";
const isProvider = (value: unknown): value is ApiProvider => typeof value === "string" && (apiProviders as readonly string[]).includes(value);

export async function GET() {
  return NextResponse.json({ connections: await getPublicConnections(), cliConnections: await readCliConnections() });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { provider?: unknown; apiKey?: unknown };
    if (!isProvider(body.provider)) return NextResponse.json({ error: "Choose OpenAI, Claude, or Gemini." }, { status: 400 });
    if (typeof body.apiKey !== "string") return NextResponse.json({ error: "An API key is required." }, { status: 400 });
    await saveApiKey(body.provider, body.apiKey);
    return NextResponse.json({ connections: await getPublicConnections(), cliConnections: await readCliConnections() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save this API key." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const provider = searchParams.get("provider");
  if (!isProvider(provider)) return NextResponse.json({ error: "Unknown provider." }, { status: 400 });
  await removeApiKey(provider);
  return NextResponse.json({ connections: await getPublicConnections(), cliConnections: await readCliConnections() });
}
