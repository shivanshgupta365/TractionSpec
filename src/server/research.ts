import { id, type ResearchRun, type TargetMode, type WorkspaceState } from "@/lib/domain";
import { addPublicEvidence, audit } from "@/server/gtm";
import { getSecret, setSecret } from "@/server/keychain";
import { crawlPublicSources } from "@/server/public-research/crawler";

const BRAVE_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
type BraveResult = { title?: string; url?: string; description?: string; profile?: { long_name?: string } };

export async function saveBraveKey(key: string) {
  const normalized = key.trim(); if (normalized.length < 12) throw new Error("Enter a valid Brave Search API key.");
  await setSecret("research:brave", normalized);
}
export async function braveConfigured() { return Boolean(process.env.BRAVE_SEARCH_API_KEY || await getSecret("research:brave")); }
async function braveKey() { return process.env.BRAVE_SEARCH_API_KEY || await getSecret("research:brave"); }

function compact(values: string[]) { return values.map((value) => value.trim()).filter(Boolean).slice(0, 4).join(" "); }
export function buildResearchQueries(criteria: WorkspaceState["targetCriteria"][number]) {
  const location = compact(criteria.geographies);
  const vertical = compact(criteria.verticals);
  const signals = compact(criteria.signals);
  const role = compact(criteria.roleSeniorities);
  const base = [vertical, location, signals].filter(Boolean).join(" ").trim() || "B2B company";
  const queries = [`${base} ${criteria.desiredProof}`.trim()];
  if (criteria.targetMode !== "companies") queries.push(`${base} ${role || "VP OR Director OR Head"} contact`);
  return [...new Set(queries)].slice(0, 3);
}

export async function retrievePublicPage(url: string) {
  try {
    const result = await crawlPublicSources([url], { maxDepth: 0, maxPages: 1, delayMs: 1_000 }); const page = result.pages[0];
    if (page) return { url: page.url, excerpt: page.excerpt || "Public page contained no readable text.", sourceQuality: page.excerpt ? .7 : .35, skipped: false };
    const denied = result.skipped.find((item) => item.reason === "robots_denied");
    return { url, excerpt: denied ? "Retrieval skipped because this public site disallows the TractionSpec research agent in robots.txt." : result.errors[0]?.message ?? "Public page was not readable.", sourceQuality: denied ? .2 : .25, skipped: true };
  } catch (error) { return { url, excerpt: error instanceof Error ? `Public retrieval skipped: ${error.message}` : "Public page was unreachable during this research run.", sourceQuality: .25, skipped: true }; }
}

async function search(query: string): Promise<BraveResult[]> {
  const key = await braveKey(); if (!key) throw new Error("Connect Brave Search in Research settings before launching public research.");
  const response = await fetch(`${BRAVE_ENDPOINT}?${new URLSearchParams({ q: query, count: "8", text_decorations: "false" })}`, { headers: { Accept: "application/json", "X-Subscription-Token": key }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`Brave Search failed (${response.status}). Check the API key and rate limit.`);
  return ((await response.json()) as { web?: { results?: BraveResult[] } }).web?.results ?? [];
}

/** Stores queries, result excerpts, fetch time, and retrieval separately.
 * It does not infer private emails, "current" job titles, or deliverability. */
export async function runPublicResearch(workspace: WorkspaceState, campaignId: string, targetMode?: TargetMode) {
  const campaign = workspace.campaigns.find((item) => item.id === campaignId); if (!campaign) throw new Error("Campaign not found.");
  const criteria = workspace.targetCriteria.find((item) => item.campaignId === campaignId); if (!criteria) throw new Error("Campaign target criteria are missing.");
  const mode = targetMode ?? criteria.targetMode; const startedAt = new Date().toISOString();
  const run: ResearchRun = { id: id("research"), campaignId, targetMode: mode, status: "running", provider: "brave", queries: buildResearchQueries({ ...criteria, targetMode: mode }), resultCount: 0, sourceCount: 0, startedAt };
  workspace.researchRuns.unshift(run); campaign.status = "researching"; campaign.updatedAt = startedAt;
  try {
    const resultMap = new Map<string, BraveResult>();
    for (const query of run.queries) for (const result of await search(query)) if (result.url?.startsWith("http")) resultMap.set(result.url, result);
    const results = [...resultMap.values()].slice(0, 16);
    run.resultCount = results.length;
    for (const result of results) {
      const retrieved = await retrievePublicPage(result.url!);
      const excerpt = retrieved.excerpt.length > 40 ? retrieved.excerpt : (result.description ?? retrieved.excerpt);
      if (!excerpt) continue;
      addPublicEvidence(workspace, { title: result.title ?? new URL(result.url!).hostname, url: result.url!, excerpt: excerpt.slice(0, 1_800), interpretation: `Brave query evidence for campaign “${campaign.name}”. ${retrieved.skipped ? "Page content was not used." : "Public page retrieval completed."}`, confidence: retrieved.sourceQuality });
      run.sourceCount += 1;
    }
    run.status = run.sourceCount ? "complete" : "partial"; run.completedAt = new Date().toISOString(); campaign.status = run.sourceCount ? "review" : "draft"; campaign.updatedAt = run.completedAt;
    audit(workspace, "research.completed", "research_run", run.id, `${run.sourceCount} source records from ${run.queries.length} Brave queries`);
  } catch (error) {
    run.status = "failed"; run.error = error instanceof Error ? error.message : "Public research failed."; run.completedAt = new Date().toISOString(); campaign.status = "draft"; campaign.updatedAt = run.completedAt;
    audit(workspace, "research.failed", "research_run", run.id, run.error);
    throw error;
  }
  return run;
}
