import { NextResponse } from "next/server";
import { getWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams; const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1); const pageSize = Math.max(1, Math.min(100, Number.parseInt(params.get("pageSize") ?? "25", 10) || 25));
  const type = params.get("type") ?? "both"; const campaignId = params.get("campaignId"); const query = (params.get("q") ?? "").toLowerCase(); const grade = params.get("grade"); const stage = params.get("stage"); const minScore = Number(params.get("minScore") ?? 0); const minCoverage = Number(params.get("minCoverage") ?? 0);
  const workspace = await getWorkspace(params.get("workspaceId") ?? undefined);
  const rows: Array<Record<string, unknown>> = [];
  if (type !== "people") for (const account of workspace.accounts) {
    if (campaignId && account.campaignId !== campaignId) continue; if (stage && account.stage !== stage) continue;
    const score = workspace.scoreCards.find((item) => item.accountId === account.id); if (grade && score?.grade !== grade) continue; if ((score?.total ?? account.fitScore) < minScore || (score?.evidenceCoverage ?? 0) < minCoverage) continue;
    if (query && !`${account.name} ${account.domain} ${account.industry ?? ""} ${account.whyNow}`.toLowerCase().includes(query)) continue;
    const people = workspace.people.filter((item) => item.accountId === account.id); const contacts = workspace.contactChannels.filter((item) => item.accountId === account.id || people.some((person) => item.personId === person.id));
    rows.push({ type: "company", id: account.id, accountId: account.id, name: account.name, domain: account.domain, role: null, industry: account.industry, location: account.location, stage: account.stage, owner: account.owner, score: score?.total ?? account.fitScore, grade: score?.grade ?? "C", evidenceCoverage: score?.evidenceCoverage ?? 0, scoreComponents: score?.components, scoreExplanation: score?.explanation, evidenceIds: account.evidenceIds, contactCount: contacts.length, verifiedContactCount: contacts.filter((item) => item.verification === "verified").length, reviewStatus: account.stage === "candidate" ? "review_required" : account.stage, whyNow: account.whyNow });
  }
  if (type !== "companies") for (const person of workspace.people) {
    const account = workspace.accounts.find((item) => item.id === person.accountId); if (campaignId && person.campaignId !== campaignId && account?.campaignId !== campaignId) continue;
    const score = workspace.scoreCards.find((item) => item.personId === person.id); if (grade && score?.grade !== grade) continue; if ((score?.total ?? person.priority) < minScore || (score?.evidenceCoverage ?? 0) < minCoverage) continue;
    if (query && !`${person.name} ${person.role} ${account?.name ?? ""}`.toLowerCase().includes(query)) continue;
    const contacts = workspace.contactChannels.filter((item) => item.personId === person.id);
    rows.push({ type: "person", id: person.id, personId: person.id, accountId: person.accountId, name: person.name, domain: account?.domain, company: account?.name, role: person.role, stage: account?.stage ?? "candidate", owner: person.owner ?? account?.owner, score: score?.total ?? person.priority, grade: score?.grade ?? "C", evidenceCoverage: score?.evidenceCoverage ?? 0, scoreComponents: score?.components, scoreExplanation: score?.explanation, evidenceIds: person.sourceIds, contactCount: contacts.length, verifiedContactCount: contacts.filter((item) => item.verification === "verified").length, reviewStatus: person.reviewStatus ?? (contacts.some((item) => item.reviewStatus === "approved") ? "approved_contact" : "review_required"), profileUrl: person.profileUrl });
  }
  rows.sort((a, b) => Number(b.score ?? 0) - Number(a.score ?? 0) || Number(b.evidenceCoverage ?? 0) - Number(a.evidenceCoverage ?? 0));
  const start = (page - 1) * pageSize;
  return NextResponse.json({ targets: rows.slice(start, start + pageSize), pagination: { page, pageSize, total: rows.length, totalPages: Math.max(1, Math.ceil(rows.length / pageSize)) }, facets: { companies: workspace.accounts.length, people: workspace.people.length, contacts: workspace.contactChannels.length } });
}
