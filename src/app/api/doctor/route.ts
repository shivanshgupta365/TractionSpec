import { NextResponse } from "next/server";
import { getPublicConnections } from "@/server/connections";
import { listCustomModelConnections } from "@/server/custom-models";
import { listDataConnections } from "@/server/data-connections";
import { listDiscoveryJobs } from "@/server/discovery/repository";
import { calculateResearchReadiness } from "@/server/public-research/readiness";
import { doctorStore, getResearchPolicy, getWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function GET() {
  try {
    const workspace = await getWorkspace();
    const [store, providers, dataConnections, researchPolicy] =
      await Promise.all([
        doctorStore(),
        getPublicConnections(),
        listDataConnections(),
        getResearchPolicy(workspace.id),
      ]);
    const customModels = listCustomModelConnections();
    const blocked: string[] = [];
    if (!workspace.documents.length)
      blocked.push("Upload a Company Spec to build product truth.");
    const readiness = calculateResearchReadiness({ policy: researchPolicy, selectedProvider: workspace.selectedProvider, selectedModelConnectionId: workspace.selectedModelConnectionId, providers, customModels, dataConnections });
    if (!readiness.ready && readiness.action) blocked.push(readiness.action);
    if (!workspace.gmail?.email)
      blocked.push("Connect a verified Gmail sender to activate a cadence.");
    if (workspace.outboundStopped)
      blocked.push("Global emergency stop is active.");
    return NextResponse.json({
      ok:
        store.integrity === "ok" &&
        store.schemaVersion === store.latestSchemaVersion,
      store,
      workspace: {
        id: workspace.id,
        name: workspace.workspaceName,
        company: workspace.companyName,
      },
      providers,
      customModels,
      dataConnections,
      research: {
        policy: researchPolicy,
        ...readiness,
      },
      discovery: { recentJobs: listDiscoveryJobs(undefined, 5, workspace.id) },
      gmail: {
        connected: Boolean(workspace.gmail?.email),
        email: workspace.gmail?.email,
        lastSyncedAt: workspace.gtmSettings.gmailLastSyncedAt,
      },
      senderLimits: { defaultDailyNewRecipients: 30, perDomainDefault: 3 },
      blocked,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Doctor failed.",
      },
      { status: 500 },
    );
  }
}
