import { NextResponse } from "next/server";
import type { DataProviderName } from "@/lib/domain";
import { enrichPerson as enrichApollo } from "@/server/enrichment/providers/apollo";
import { enrichPerson as enrichProspeo } from "@/server/enrichment/providers/prospeo";
import type { PersonCandidate } from "@/server/enrichment/types";
import { addContactChannel, audit } from "@/server/gtm";
import { getDatabase, getWorkspace, updateWorkspace } from "@/server/store";

export const runtime = "nodejs";
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params; const body = await request.json().catch(() => ({})) as { workspaceId?: string; provider?: DataProviderName };
    const workspace = await getWorkspace(body.workspaceId); const person = workspace.people.find((item) => item.id === id); if (!person) throw new Error("Person not found.");
    const account = workspace.accounts.find((item) => item.id === person.accountId); if (!account) throw new Error("Person account not found.");
    const provenance = getDatabase().prepare("SELECT provider,provider_record_id,source_url,excerpt,confidence FROM field_provenance WHERE entity_type='person' AND entity_id=? AND provider IN ('prospeo','apollo') ORDER BY observed_at DESC").all(id) as Array<{ provider: "prospeo" | "apollo"; provider_record_id?: string; source_url?: string; excerpt?: string; confidence: number }>;
    const selected = body.provider ? provenance.find((item) => item.provider === body.provider) : provenance[0]; if (!selected) throw new Error("No Prospeo or Apollo provider record is available for this person.");
    const candidate: PersonCandidate = { provider: selected.provider, providerRecordId: selected.provider_record_id, name: person.name, role: person.role, seniority: person.seniority, companyDomain: account.domain, profileUrl: person.profileUrl, source: { url: selected.source_url, excerpt: selected.excerpt ?? person.role, observedAt: new Date().toISOString(), confidence: selected.confidence } };
    const contacts = selected.provider === "prospeo" ? await enrichProspeo(candidate) : await enrichApollo(candidate);
    const next = await updateWorkspace((current) => {
      for (const contact of contacts) {
        if (current.contactChannels.some((item) => item.value.trim().toLowerCase() === contact.value.trim().toLowerCase())) continue;
        addContactChannel(current, { accountId: account.id, personId: person.id, kind: contact.kind, value: contact.value, sourceUrl: contact.source.url ?? person.profileUrl ?? `https://${account.domain}`, sourceExcerpt: contact.source.excerpt, confidence: contact.confidence, verification: contact.verification, originType: "licensed_provider", provider: selected.provider, providerRecordId: contact.providerRecordId, reviewStatus: "review_required" });
      }
      audit(current, "person.enriched", "person", person.id, `${contacts.length} contact channels from ${selected.provider}`);
    }, `Person ${person.id} enriched`, body.workspaceId);
    return NextResponse.json({ workspace: next, contactsFound: contacts.length });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not enrich person." }, { status: 400 }); }
}
