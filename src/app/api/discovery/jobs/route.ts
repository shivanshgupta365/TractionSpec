import { NextResponse } from "next/server";
import { targetModes, type TargetMode } from "@/lib/domain";
import { ensureDiscoveryWorkerStarted } from "@/server/discovery/bootstrap";
import { createDiscoveryJob, listDiscoveryJobs } from "@/server/discovery/repository";
import { processDiscoveryJob } from "@/server/discovery/worker";
import { getPublicConnections } from "@/server/connections";
import { listCustomModelConnections } from "@/server/custom-models";
import { listDataConnections } from "@/server/data-connections";
import { calculateResearchReadiness, normalizeDiscoveryQuerySeeds } from "@/server/public-research/readiness";
import { getResearchPolicy, getWorkspace, normalizeResearchSeedUrl, updateResearchPolicy } from "@/server/store";

export const runtime = "nodejs";

export async function GET(request: Request) {
  void ensureDiscoveryWorkerStarted();
  const url = new URL(request.url); const campaignId = url.searchParams.get("campaignId") ?? undefined; const workspace = await getWorkspace(url.searchParams.get("workspaceId") ?? undefined);
  return NextResponse.json({ jobs: listDiscoveryJobs(campaignId, 20, workspace.id) });
}

export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; campaignId?: string; targetMode?: TargetMode; limit?: number; seedUrls?: unknown; querySeeds?: unknown };
    if (!body.campaignId) throw new Error("Choose a campaign before starting discovery.");
    const workspace = await getWorkspace(body.workspaceId); const campaign = workspace.campaigns.find((item) => item.id === body.campaignId);
    if (!campaign) throw new Error("Campaign not found.");
    const targetMode = body.targetMode && (targetModes as readonly string[]).includes(body.targetMode) ? body.targetMode : campaign.targetMode;
    let policy = await getResearchPolicy(workspace.id);
    const submittedSeeds = Array.isArray(body.seedUrls)
      ? body.seedUrls.flatMap((value) => typeof value === "string" && value.trim() ? [normalizeResearchSeedUrl(value)] : [])
      : [];
    if (submittedSeeds.length) policy = await updateResearchPolicy(workspace.id, { seedUrls: [...new Set([...policy.seedUrls, ...submittedSeeds])] });
    const [providers, dataConnections] = await Promise.all([getPublicConnections(), listDataConnections()]);
    const readiness = calculateResearchReadiness({ policy, selectedProvider: workspace.selectedProvider, selectedModelConnectionId: workspace.selectedModelConnectionId, providers, customModels: listCustomModelConnections(), dataConnections });
    if (!readiness.ready) {
      const code = policy.mode === "licensed" ? "no_research_sources" : "seed_urls_required";
      return NextResponse.json({ error: readiness.action, code, action: readiness.action, research: readiness }, { status: 400 });
    }
    const querySeeds = normalizeDiscoveryQuerySeeds(body.querySeeds);
    const job = createDiscoveryJob({ workspaceId: workspace.id, campaignId: campaign.id, targetMode, requestedCount: body.limit ?? 25, querySeeds });
    void processDiscoveryJob(job.id);
    return NextResponse.json({ job, research: { ...readiness, mode: policy.mode, seedCount: policy.seedUrls.length, querySeeds } }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not start discovery." }, { status: 400 });
  }
}
