import { NextResponse } from "next/server";
import { requestDiscoveryCancellation } from "@/server/discovery/repository";

export const runtime = "nodejs";
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { const { id } = await params; return NextResponse.json({ job: requestDiscoveryCancellation(id) }); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not cancel discovery." }, { status: 400 }); }
}
