import { NextResponse } from "next/server";
import type { TargetMode } from "@/lib/domain";
import { createCampaign } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

const modes: TargetMode[] = ["companies", "people", "both"];
const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean).slice(0, 20) : [];

export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.name !== "string" || !body.name.trim() || typeof body.goal !== "string" || !body.goal.trim()) throw new Error("Campaign name and proof goal are required.");
    const targetMode = typeof body.targetMode === "string" && modes.includes(body.targetMode as TargetMode) ? body.targetMode as TargetMode : "both";
    const workspace = await updateWorkspace((current) => {
      createCampaign(current, { name: body.name as string, goal: body.goal as string, targetMode, geographies: strings(body.geographies), verticals: strings(body.verticals), companySizes: strings(body.companySizes), signals: strings(body.signals), roleSeniorities: strings(body.roleSeniorities), desiredProof: typeof body.desiredProof === "string" ? body.desiredProof : undefined, exclusions: strings(body.exclusions), owner: typeof body.owner === "string" ? body.owner : undefined });
    }, "Campaign created", typeof body.workspaceId === "string" ? body.workspaceId : undefined);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create campaign." }, { status: 400 }); }
}
export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; id?: string; action?: "activate" | "pause" | "complete" | "confirm"; owner?: string };
    if (!body.id) throw new Error("Campaign id is required.");
    const workspace = await updateWorkspace((current) => {
      const campaign = current.campaigns.find((item) => item.id === body.id); if (!campaign) throw new Error("Campaign not found.");
      if (typeof body.owner === "string") campaign.owner = body.owner.slice(0, 100);
      if (body.action === "confirm") campaign.confirmedAt = new Date().toISOString();
      if (body.action === "activate") { if (!campaign.confirmedAt) throw new Error("Confirm this campaign before activating automation."); campaign.status = "active"; }
      if (body.action === "pause") campaign.status = "paused";
      if (body.action === "complete") campaign.status = "complete";
      campaign.updatedAt = new Date().toISOString();
    }, "Campaign updated", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update campaign." }, { status: 400 }); }
}
