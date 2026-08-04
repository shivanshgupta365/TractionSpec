import { NextResponse } from "next/server";
import { searchSpecAiHelp } from "@/server/spec-ai/help";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  return NextResponse.json({ results: searchSpecAiHelp(query, 12) });
}
