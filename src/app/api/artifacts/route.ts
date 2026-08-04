import { NextResponse } from "next/server";
import type { ArtifactKind, TruthStatus } from "@/lib/domain";
import { audit, saveArtifact } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

const kinds: ArtifactKind[] = ["truth_map", "wedge", "icp", "buyer_map", "partner_offer", "account_spec", "outreach_playbook", "evidence_notebook", "proof_plan", "market_spec"];
export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; kind?: ArtifactKind; content?: unknown; sourceIds?: string[]; status?: "draft" | "reviewed" | "accepted" | "rejected" };
    if (!body.kind || !kinds.includes(body.kind)) throw new Error("A valid artifact kind is required.");
    const workspace = await updateWorkspace((current) => { saveArtifact(current, body.kind!, body.content ?? {}, Array.isArray(body.sourceIds) ? body.sourceIds : [], body.status ?? "draft"); }, "Artifact version saved", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save artifact." }, { status: 400 }); }
}
export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; truthId?: string; statement?: string; status?: TruthStatus; review?: "accept" | "reject"; artifactId?: string; artifactStatus?: "draft" | "reviewed" | "accepted" | "rejected" };
    const workspace = await updateWorkspace((current) => {
      if (body.truthId) {
        const item = current.truthItems.find((value) => value.id === body.truthId); if (!item) throw new Error("Truth item not found.");
        if (typeof body.statement === "string") item.statement = body.statement.slice(0, 3_000);
        if (body.status) item.status = body.status;
        if (body.review === "accept") item.needsReview = false;
        if (body.review === "reject") { item.needsReview = false; item.status = "unknown"; }
        audit(current, `truth.${body.review ?? "edited"}`, "truth_item", item.id, item.statement.slice(0, 180));
        saveArtifact(current, "truth_map", current.truthItems, item.sourceIds, body.review === "accept" ? "accepted" : "reviewed");
      }
      if (body.artifactId) { const artifact = current.artifactVersions.find((value) => value.id === body.artifactId); if (!artifact) throw new Error("Artifact not found."); if (body.artifactStatus) artifact.status = body.artifactStatus; artifact.updatedAt = new Date().toISOString(); audit(current, "artifact.reviewed", "artifact", artifact.id, artifact.status); }
    }, "Review decision saved", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not save review." }, { status: 400 }); }
}
