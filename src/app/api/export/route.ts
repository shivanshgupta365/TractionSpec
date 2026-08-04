import { NextResponse } from "next/server";
import { getWorkspace } from "@/server/store";

function markdown(workspace: Awaited<ReturnType<typeof getWorkspace>>) {
  const spec = workspace.marketSpec; if (!spec) return "# TractionSpec\n\nNo Market Spec has been built yet.\n";
  return `# ${spec.title}\n\n## Objective\n${spec.objective}\n\n## Recommended wedge\n- **Segment:** ${spec.wedge.segment}\n- **Workflow:** ${spec.wedge.workflow}\n- **Buyer:** ${spec.wedge.buyer}\n- **Why now:** ${spec.wedge.trigger}\n\n## ICP\n${spec.icp.signals.map((item) => `- ${item}`).join("\n")}\n\n## Partner offer\n${spec.partnerOffer.scope}\n\n## Proof plan\n${spec.proofPlan.map((item) => `- **Hypothesis:** ${item.hypothesis}\n  - Evidence: ${item.evidence}\n  - Decision: ${item.decision}`).join("\n")}\n\n## 14-day sprint\n${spec.sprint.map((item) => `- **Day ${item.day}:** ${item.action} — ${item.proof}`).join("\n")}\n\n## Claim discipline\n${spec.claimRules.map((item) => `- ${item}`).join("\n")}`;
}
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams; const workspace = await getWorkspace(query.get("workspaceId") ?? undefined); const format = query.get("format") ?? "markdown"; const kind = query.get("kind") ?? "market_spec";
  const reviewedAll = query.get("reviewed") === "all";
  const approvedContacts = workspace.contactChannels.filter((channel) => reviewedAll || (channel.reviewStatus === "approved" && Boolean(channel.approvedAt) && !channel.suppressedAt));
  const targetScopeRequested = query.has("ids");
  const targetIds = new Set((query.get("ids") ?? "").split(",").filter(Boolean));
  const targetAccounts = targetScopeRequested ? workspace.accounts.filter((account) => targetIds.has(account.id)) : workspace.accounts;
  const targetPeople = targetScopeRequested ? workspace.people.filter((person) => targetIds.has(person.id)) : workspace.people;
  const targetScoreCards = targetScopeRequested ? workspace.scoreCards.filter((score) => (score.accountId && targetIds.has(score.accountId)) || (score.personId && targetIds.has(score.personId))) : workspace.scoreCards;
  if (format === "json") {
    const exportedAt = new Date().toISOString();
    const payload = kind === "evidence"
      ? { workspaceId: workspace.id, exportedAt, evidence: workspace.evidence }
      : kind === "targets"
        ? { workspaceId: workspace.id, exportedAt, accounts: targetAccounts, people: targetPeople, scoreCards: targetScoreCards }
        : kind === "contacts"
          ? { workspaceId: workspace.id, exportedAt, reviewScope: reviewedAll ? "all_reviewed_states" : "approved_only", contacts: approvedContacts }
          : kind === "outreach"
            ? { workspaceId: workspace.id, exportedAt, messages: workspace.messages, sequences: workspace.sequences, deliveryEvents: workspace.deliveryEvents }
            : { workspaceId: workspace.id, exportedAt, marketSpec: workspace.marketSpec, artifactVersions: workspace.artifactVersions.filter((item) => item.kind === "market_spec") };
    const filename = kind === "evidence" ? "evidence-notebook.json" : kind === "targets" ? "target-batch.json" : kind === "contacts" ? "approved-public-contacts.json" : kind === "outreach" ? "outreach-ledger.json" : "market-spec.json";
    return new NextResponse(JSON.stringify(payload, null, 2), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename=${filename}`, "cache-control": "no-store" } });
  }
  if (format === "csv") {
    const csv = (values: unknown[]) => values.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",");
    if (kind === "contacts") { const rows = [csv(["type", "value", "account", "person", "verification", "confidence", "source_url", "source_excerpt", "observed_at", "approved_at"]), ...approvedContacts.map((channel) => csv([channel.kind, channel.value, workspace.accounts.find((item) => item.id === channel.accountId)?.name, workspace.people.find((item) => item.id === channel.personId)?.name, channel.verification, channel.confidence, channel.sourceUrl, channel.sourceExcerpt, channel.observedAt, channel.approvedAt]))]; return new NextResponse(rows.join("\n"), { headers: { "content-type": "text/csv", "content-disposition": `attachment; filename=${reviewedAll ? "reviewed-public-contacts.csv" : "approved-public-contacts.csv"}` } }); }
    if (kind === "evidence") { const rows = [csv(["title", "url", "excerpt", "interpretation", "confidence", "retrieved_at"]), ...workspace.evidence.map((item) => csv([item.title, item.url, item.excerpt, item.interpretation, item.confidence, item.retrievedAt]))]; return new NextResponse(rows.join("\n"), { headers: { "content-type": "text/csv", "content-disposition": "attachment; filename=evidence-notebook.csv" } }); }
    if (kind === "outreach") { const rows = [csv(["account", "recipient", "subject", "status", "claim_risk", "evidence_ids"]), ...workspace.messages.map((message) => csv([workspace.accounts.find((item) => item.id === message.accountId)?.name, workspace.contactChannels.find((item) => item.id === message.channelId)?.value, message.subject, message.status, message.claimRisk, message.evidenceIds.join(" ")]))]; return new NextResponse(rows.join("\n"), { headers: { "content-type": "text/csv", "content-disposition": "attachment; filename=outreach-queue.csv" } }); }
    const rows = [
      csv(["target_type", "target", "company", "domain", "role", "score", "grade", "coverage", "stage", "why_now", "score_explanation"]),
      ...targetAccounts.map((account) => { const score = workspace.scoreCards.find((item) => item.accountId === account.id); return csv(["company", account.name, account.name, account.domain, "", score?.total ?? account.fitScore, score?.grade ?? "C", score?.evidenceCoverage ?? 0, account.stage, account.whyNow, score?.explanation]); }),
      ...targetPeople.map((person) => { const account = workspace.accounts.find((item) => item.id === person.accountId); const score = workspace.scoreCards.find((item) => item.personId === person.id); return csv(["person", person.name, account?.name, account?.domain, person.role, score?.total ?? person.priority, score?.grade ?? "C", score?.evidenceCoverage ?? 0, account?.stage, account?.whyNow, score?.explanation]); }),
    ]; return new NextResponse(rows.join("\n"), { headers: { "content-type": "text/csv", "content-disposition": "attachment; filename=target-batch.csv" } });
  }
  return new NextResponse(markdown(workspace), { headers: { "content-type": "text/markdown", "content-disposition": "attachment; filename=market-spec.md" } });
}
