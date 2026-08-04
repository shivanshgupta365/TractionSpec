import { NextResponse } from "next/server";
import { dataProviderNames, type DataProviderName } from "@/lib/domain";
import { listDataConnections, removeDataProviderKey, saveDataProviderKey, testDataConnection } from "@/server/data-connections";

export const runtime = "nodejs";
const isProvider = (value: unknown): value is DataProviderName => typeof value === "string" && (dataProviderNames as readonly string[]).includes(value);

export async function GET() {
  return NextResponse.json({ connections: await listDataConnections() });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { provider?: unknown; apiKey?: unknown; action?: unknown };
    if (!isProvider(body.provider)) throw new Error("Choose Brave, Hunter, Prospeo, Apollo, or People Data Labs.");
    if (body.action === "test") {
      return NextResponse.json({ connection: await testDataConnection(body.provider), connections: await listDataConnections() });
    }
    if (typeof body.apiKey !== "string") throw new Error("An API key is required.");
    await saveDataProviderKey(body.provider, body.apiKey);
    return NextResponse.json({ connections: await listDataConnections() });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save this data connection." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  const provider = new URL(request.url).searchParams.get("provider");
  if (!isProvider(provider)) return NextResponse.json({ error: "Unknown data provider." }, { status: 400 });
  await removeDataProviderKey(provider);
  return NextResponse.json({ connections: await listDataConnections() });
}
