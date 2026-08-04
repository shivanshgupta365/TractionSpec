import { NextResponse } from "next/server";
import { id } from "@/lib/domain";
import { getDatabase } from "@/server/store";

export const runtime = "nodejs";
const sources = ["gmail_metadata", "google_contacts", "calendar", "crm_import", "csv_import"] as const;
export async function POST(request: Request) {
  try {
    const body = await request.json() as { edges?: Array<{ personId?: string; accountId?: string; source?: typeof sources[number]; strength?: number; interactionCount?: number; lastInteractionAt?: string }> };
    const edges = Array.isArray(body.edges) ? body.edges.slice(0, 5_000) : []; const timestamp = new Date().toISOString(); let saved = 0;
    const insert = getDatabase().prepare("INSERT INTO relationship_edges(id,person_id,account_id,source,strength,interaction_count,last_interaction_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)");
    const transaction = getDatabase().transaction(() => { for (const edge of edges) { if (!edge.personId && !edge.accountId) continue; const source = edge.source && sources.includes(edge.source) ? edge.source : "csv_import"; insert.run(id("relationship"), edge.personId ?? null, edge.accountId ?? null, source, Math.max(0, Math.min(100, edge.strength ?? 0)), Math.max(0, edge.interactionCount ?? 0), edge.lastInteractionAt ?? null, timestamp, timestamp); saved += 1; } }); transaction();
    return NextResponse.json({ saved, retainedEmailBodies: false });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not sync relationship metadata." }, { status: 400 }); }
}
