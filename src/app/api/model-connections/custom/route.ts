import { NextResponse } from "next/server";
import {
  listCustomModelConnections,
  removeCustomModelConnection,
  saveCustomModelConnection,
} from "@/server/custom-models";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ connections: listCustomModelConnections() });
}

export async function POST(request: Request) {
  try {
    const connection = await saveCustomModelConnection(await request.json());
    return NextResponse.json({ connection });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save the custom model connection." }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  try {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new Error("Connection id is required.");
    if (!await removeCustomModelConnection(id)) return NextResponse.json({ error: "Connection not found." }, { status: 404 });
    return NextResponse.json({ removed: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not remove the custom model connection." }, { status: 400 });
  }
}
