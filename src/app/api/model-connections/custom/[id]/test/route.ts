import { NextResponse } from "next/server";
import { testCustomModelConnection } from "@/server/custom-models";

export const runtime = "nodejs";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    return NextResponse.json({ connection: await testCustomModelConnection(id) });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not test the custom model connection." }, { status: 400 });
  }
}
