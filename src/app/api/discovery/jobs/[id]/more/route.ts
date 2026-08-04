import { NextResponse } from "next/server";
import { campaignFingerprints, createDiscoveryJob, discoveryContinuationInput, getDiscoveryJob } from "@/server/discovery/repository";
import { processDiscoveryJob } from "@/server/discovery/worker";
import { normalizeDiscoveryQuerySeeds } from "@/server/public-research/readiness";
import { getResearchPolicy, normalizeResearchSeedUrl, updateResearchPolicy } from "@/server/store";

export const runtime = "nodejs";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params; const parent = getDiscoveryJob(id); if (!parent) throw new Error("Discovery job not found.");
    const body = await request.json().catch(() => ({})) as { limit?: number; seedUrls?: unknown; querySeeds?: unknown };
    if (parent.workspaceId && Array.isArray(body.seedUrls)) {
      const current = await getResearchPolicy(parent.workspaceId);
      const submitted = body.seedUrls.flatMap((value) => typeof value === "string" && value.trim() ? [normalizeResearchSeedUrl(value)] : []);
      if (submitted.length) await updateResearchPolicy(parent.workspaceId, { seedUrls: [...new Set([...current.seedUrls, ...submitted])] });
    }
    const continuation = discoveryContinuationInput(parent, campaignFingerprints(parent.campaignId), body.limit ?? 25);
    const submittedQueries = normalizeDiscoveryQuerySeeds(body.querySeeds);
    const job = createDiscoveryJob({ ...continuation, querySeeds: submittedQueries.length ? [...new Set([...parent.queryPlan, ...submittedQueries])] : continuation.querySeeds });
    void processDiscoveryJob(job.id); return NextResponse.json({ job }, { status: 202 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not continue discovery." }, { status: 400 }); }
}
