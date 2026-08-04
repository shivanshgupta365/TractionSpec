import { NextResponse } from "next/server";
import type { ProviderName } from "@/lib/domain";
import { buildMarketSpec } from "@/server/pipeline";
import { getWorkspace, saveWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({})) as { workspaceId?: string; provider?: ProviderName; model?: string };
  try {
    const workspace = await getWorkspace(body.workspaceId);
    const provider = body.provider ?? workspace.selectedProvider;
    // Consumer-account CLIs choose from the account's own available models.
    // API model IDs such as gpt-5.6 must never be sent to them.
    const model = provider.endsWith("_cli") ? "default" : body.model ?? workspace.selectedModel;
    workspace.selectedProvider = provider;
    workspace.selectedModel = model;
    await buildMarketSpec(workspace, provider, model, workspace.selectedModelConnectionId);
    return NextResponse.json({ workspace: await saveWorkspace(workspace) });
  } catch (error) {
    const workspace = await getWorkspace(body.workspaceId);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Market Spec build failed.", workspace: await saveWorkspace(workspace) }, { status: 400 });
  }
}
