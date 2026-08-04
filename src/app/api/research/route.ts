import { NextResponse } from "next/server";
import type { TargetMode } from "@/lib/domain";
import { createDiscoveryJob } from "@/server/discovery/repository";
import { processDiscoveryJob } from "@/server/discovery/worker";
import { getWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function GET() { return NextResponse.json({ workspace: await getWorkspace() }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; campaignId?: string; targetMode?: TargetMode };
    if (!body.campaignId) throw new Error("Choose a campaign before launching research.");
    const workspace = await getWorkspace(body.workspaceId); const campaign = workspace.campaigns.find((item) => item.id === body.campaignId);
    if (!campaign) throw new Error("Campaign not found.");
    const job = createDiscoveryJob({ workspaceId: workspace.id, campaignId: campaign.id, targetMode: body.targetMode ?? campaign.targetMode, requestedCount: 25 });
    void processDiscoveryJob(job.id);
    return NextResponse.json({ workspace, runId: job.id, job }, { status: 202 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Research could not start." }, { status: 400 }); }
}
