import { id, type ContactKind, type DataProviderName, type DiscoveryJob, type DiscoveryStage, type ResearchEvidenceProviderName, type ScoreComponents, type WorkspaceState } from "@/lib/domain";
import { scoreGrade } from "@/lib/scoring";
import { listDataConnections } from "@/server/data-connections";
import { discoverPeople as discoverApolloPeople, enrichPerson as enrichApolloPerson } from "@/server/enrichment/providers/apollo";
import { discoverCompanies as discoverBraveCompanies, discoverPeople as discoverBravePeople } from "@/server/enrichment/providers/brave";
import { discoverCompanies as discoverHunterCompanies, peopleAndContactsForDomain, verifyEmail } from "@/server/enrichment/providers/hunter";
import { discoverPeople as discoverPdlPeople } from "@/server/enrichment/providers/pdl";
import { discoverPeople as discoverProspeoPeople, enrichPerson as enrichProspeoPerson } from "@/server/enrichment/providers/prospeo";
import { companyFingerprint, contactFingerprint, normalizeDomain, normalizeProviderError, personFingerprint, ProviderRequestError, type CompanyCandidate, type ContactCandidate, type PersonCandidate, type ProviderPage } from "@/server/enrichment/types";
import { addAccountWithEvidence, addContactChannel, addPublicEvidence, addPublicPerson, audit, defaultComponents, makeScore } from "@/server/gtm";
import { buildResearchQueries, retrievePublicPage } from "@/server/research";
import { discoverFromPublicResearch, PublicResearchConfigurationError } from "@/server/public-research/discovery";
import { getDatabase, getResearchPolicy, getWorkspace, updateWorkspace } from "@/server/store";
import { addDiscoveryEvent, addQueryRecord, campaignFingerprints, finishQueryRecord, getDiscoveryJob, recordCandidate, recordUsage, updateDiscoveryJob } from "./repository";

const active = new Map<string, Promise<void>>();
const terminal = new Set(["complete", "partial", "failed", "cancelled", "exhausted", "quota_blocked", "rate_limited"]);
const now = () => new Date().toISOString();
type CursorStage = "discover_companies" | "find_people";

function readCursor(cursors: DiscoveryJob["cursors"], provider: DataProviderName, stage: CursorStage) {
  const raw = cursors[provider]; if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<CursorStage, string>>;
    if (parsed && typeof parsed === "object") return parsed[stage];
  } catch {
    // Legacy jobs stored one cursor per provider. It always represented the
    // company stage, so it must never be reused as a people-search cursor.
    return stage === "discover_companies" ? raw : undefined;
  }
  return undefined;
}

function writeCursor(cursors: DiscoveryJob["cursors"], provider: DataProviderName, stage: CursorStage, value: string) {
  let providerCursors: Partial<Record<CursorStage, string>> = {};
  const raw = cursors[provider];
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      providerCursors = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Partial<Record<CursorStage, string>> : { discover_companies: raw };
    }
    catch { providerCursors.discover_companies = raw; }
  }
  return { ...cursors, [provider]: JSON.stringify({ ...providerCursors, [stage]: value }) };
}

function keywords(values: string[]) {
  return values.flatMap((value) => value.toLowerCase().split(/[^a-z0-9]+/)).filter((value) => value.length >= 3);
}
function matchScore(text: string, terms: string[]) {
  const wanted = [...new Set(keywords(terms))]; if (!wanted.length) return 0;
  const normalized = text.toLowerCase(); const matches = wanted.filter((term) => normalized.includes(term)).length;
  return Math.round(matches / wanted.length * 100);
}
function recencyScore(text: string) {
  const recent = /\b(2026|2025|today|this week|this month|announc|launch|hiring|new |recent|expan|migration|funding)\b/i.test(text);
  return recent ? 72 : 0;
}
function authorityScore(role: string) {
  if (/\b(founder|owner|ceo|coo|cro|cmo|cto|chief)\b/i.test(role)) return 95;
  if (/\b(vp|vice president|head of)\b/i.test(role)) return 84;
  if (/\b(director|lead)\b/i.test(role)) return 68;
  if (/\b(manager)\b/i.test(role)) return 48;
  return 20;
}
function relationshipScore(workspace: WorkspaceState, accountId?: string, personId?: string) {
  const row = getDatabase().prepare("SELECT MAX(strength) AS strength FROM relationship_edges WHERE (? IS NOT NULL AND person_id=?) OR (? IS NOT NULL AND account_id=?)")
    .get(personId ?? null, personId ?? null, accountId ?? null, accountId ?? null) as { strength?: number };
  return Math.max(0, Math.min(100, row?.strength ?? 0));
}
function accountComponents(workspace: WorkspaceState, accountId: string): ScoreComponents {
  const account = workspace.accounts.find((item) => item.id === accountId); if (!account) return defaultComponents();
  const criteria = workspace.targetCriteria.find((item) => item.campaignId === account.campaignId);
  const evidence = workspace.evidence.filter((item) => account.evidenceIds.includes(item.id));
  const text = [account.name, account.industry, account.location, account.headcountBand, account.whyNow, ...evidence.map((item) => `${item.excerpt} ${item.interpretation}`)].filter(Boolean).join(" ");
  const contacts = workspace.contactChannels.filter((item) => item.accountId === accountId || workspace.people.some((person) => person.accountId === accountId && item.personId === person.id));
  const sourceQuality = evidence.length ? Math.round(evidence.reduce((sum, item) => sum + item.confidence, 0) / evidence.length * 100) : 0;
  const icpTerms = [...(criteria?.verticals ?? []), ...(criteria?.geographies ?? []), ...(criteria?.companySizes ?? [])];
  const workflowTerms = criteria?.signals ?? [];
  const proofTerms = criteria?.desiredProof ? [criteria.desiredProof] : [];
  return defaultComponents({
    icpFit: matchScore(text, icpTerms),
    workflowPain: matchScore(text, workflowTerms),
    triggerRecency: recencyScore(text),
    proofReadiness: matchScore(text, proofTerms),
    relationship: relationshipScore(workspace, accountId),
    channelReachability: Math.min(100, contacts.filter((item) => item.value).length * 35),
    sourceQuality,
    disqualifierPenalty: (criteria?.exclusions ?? []).some((term) => term && text.toLowerCase().includes(term.toLowerCase())) ? 40 : 0,
  });
}
function personComponents(workspace: WorkspaceState, personId: string): ScoreComponents {
  const person = workspace.people.find((item) => item.id === personId); if (!person) return defaultComponents();
  const account = workspace.accounts.find((item) => item.id === person.accountId);
  const criteria = workspace.targetCriteria.find((item) => item.campaignId === person.campaignId || item.campaignId === account?.campaignId);
  const contacts = workspace.contactChannels.filter((item) => item.personId === personId);
  return defaultComponents({
    icpFit: account?.fitScore ?? 0,
    workflowPain: Math.max(matchScore(person.role, criteria?.roleSeniorities ?? []), authorityScore(person.role) >= 68 ? 65 : 20),
    proofReadiness: authorityScore(person.role),
    triggerRecency: recencyScore(person.role),
    relationship: relationshipScore(workspace, person.accountId, personId),
    channelReachability: Math.min(100, contacts.length * 45),
    sourceQuality: Math.round((account?.sourceQuality ?? 0) * 100),
    disqualifierPenalty: 0,
  });
}

async function parallelMap<T, R>(values: T[], concurrency: number, mapper: (value: T, index: number) => Promise<R>) {
  const results = new Array<R>(values.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (next < values.length) { const index = next++; results[index] = await mapper(values[index], index); }
  }));
  return results;
}

async function providerCall<T>(jobId: string, provider: DataProviderName, operation: string, call: () => Promise<T>) {
  const started = Date.now(); let attempt = 0;
  while (true) {
    try {
      const result = await call();
      const resultCount = Array.isArray(result) ? result.length : Array.isArray((result as { items?: unknown[] }).items) ? (result as { items: unknown[] }).items.length : 0;
      const credits = result && typeof result === "object" && "credits" in result && typeof (result as { credits?: unknown }).credits === "number" ? (result as { credits: number }).credits : undefined;
      recordUsage({ jobId, provider, operation, resultCount, credits, latencyMs: Date.now() - started, status: "complete" });
      return result;
    } catch (error) {
      attempt += 1; const normalized = normalizeProviderError(error, provider);
      if (normalized.retryable && attempt < 3) { await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt)); continue; }
      recordUsage({ jobId, provider, operation, resultCount: 0, latencyMs: Date.now() - started, status: "failed", errorCode: normalized.code });
      throw normalized;
    }
  }
}

function saveProvenance(input: { entityType: "company" | "person" | "contact"; entityId: string; fieldName: string; value: string; provider: ResearchEvidenceProviderName; recordId?: string; url?: string; excerpt?: string; confidence: number; verification?: string }) {
  getDatabase().prepare(`INSERT INTO field_provenance(id,entity_type,entity_id,field_name,value_text,origin_type,provider,provider_record_id,source_url,excerpt,observed_at,verification,confidence,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(id("provenance"), input.entityType, input.entityId, input.fieldName, input.value, input.provider === "brave" || input.provider === "public_crawl" || input.provider.endsWith("_search") ? "public_web" : "licensed_provider", input.provider, input.recordId ?? null, input.url ?? null, input.excerpt ?? null, now(), input.verification ?? "observed", input.confidence, now());
}

function extractPublicContacts(company: CompanyCandidate, excerpt: string): ContactCandidate[] {
  const seen = new Set<string>(); const observedAt = now(); const result: ContactCandidate[] = [];
  for (const email of excerpt.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []) {
    const normalized = email.toLowerCase(); if (seen.has(normalized) || /\.(png|jpg|jpeg|gif|svg)$/i.test(normalized)) continue; seen.add(normalized);
    result.push({ provider: "brave", companyDomain: company.domain, kind: "company_email", value: normalized, verification: "public_observed", confidence: .64, source: { url: company.source.url, excerpt: `Publicly posted email observed in the retrieved company page: ${normalized}`, observedAt, confidence: .64 } });
  }
  for (const phone of excerpt.match(/(?:\+?\d[\d\s().-]{8,}\d)/g)?.slice(0, 2) ?? []) {
    const normalized = phone.trim(); if (seen.has(normalized)) continue; seen.add(normalized);
    result.push({ provider: "brave", companyDomain: company.domain, kind: "company_phone", value: normalized, verification: "public_observed", confidence: .52, source: { url: company.source.url, excerpt: `Publicly posted phone observed in the retrieved company page: ${normalized}`, observedAt, confidence: .52 } });
  }
  return result;
}

function ensureNotCancelled(jobId: string) {
  const current = getDiscoveryJob(jobId); if (!current) throw new Error("Discovery job no longer exists.");
  if (current.cancelRequested) { updateDiscoveryJob(jobId, { status: "cancelled", completedAt: now() }); addDiscoveryEvent(jobId, current.stage, "status", "Discovery job cancelled."); throw new Error("__cancelled__"); }
  return current;
}

async function setStage(jobId: string, stage: DiscoveryStage, message: string) {
  ensureNotCancelled(jobId); updateDiscoveryJob(jobId, { status: "running", stage }); addDiscoveryEvent(jobId, stage, "status", message);
}

async function materializeCompanies(job: DiscoveryJob, candidates: CompanyCandidate[]) {
  const retrieved = await parallelMap(candidates, 4, async (candidate) => ({ candidate, page: candidate.provider === "public_crawl" || candidate.provider.endsWith("_search")
    ? { url: candidate.source.url ?? candidate.website ?? `https://${candidate.domain}`, excerpt: candidate.source.excerpt, sourceQuality: candidate.source.confidence, skipped: false }
    : candidate.source.url ? await retrievePublicPage(candidate.source.url) : undefined }));
  const publicContacts = retrieved.flatMap(({ candidate, page }) => page?.excerpt ? extractPublicContacts(candidate, page.excerpt) : []);
  const materialized: Array<{ candidate: CompanyCandidate; accountId: string }> = [];
  await updateWorkspace((workspace) => {
    for (const { candidate, page } of retrieved) {
      const domain = normalizeDomain(candidate.domain); if (!domain) continue;
      let account = workspace.accounts.find((item) => normalizeDomain(item.domain) === domain);
      const sourceUrl = candidate.source.url ?? `https://${domain}`;
      const excerpt = (page && !page.skipped ? page.excerpt : candidate.source.excerpt).slice(0, 1_800);
      const duplicateEvidence = workspace.evidence.find((item) => item.url === sourceUrl && item.excerpt.slice(0, 120) === excerpt.slice(0, 120));
      const evidence = duplicateEvidence ?? addPublicEvidence(workspace, { title: `${candidate.name} · discovery evidence`, url: sourceUrl, excerpt, interpretation: `Observed during ${candidate.provider} discovery for campaign ${job.campaignId}. Review the signal before outreach.`, confidence: page?.sourceQuality ?? candidate.source.confidence });
      if (!account) {
        account = addAccountWithEvidence(workspace, { name: candidate.name, domain, evidenceId: evidence.id, whyNow: candidate.signal ?? candidate.description ?? candidate.source.excerpt, campaignId: job.campaignId, industry: candidate.industry, location: candidate.location, headcountBand: candidate.headcountBand, components: defaultComponents({ sourceQuality: Math.round(evidence.confidence * 100) }) });
      } else if (!account.evidenceIds.includes(evidence.id)) account.evidenceIds.push(evidence.id);
      const components = accountComponents(workspace, account.id); const card = makeScore(workspace, { accountId: account.id }, account.evidenceIds, components); account.fitScore = card.total; account.sourceQuality = components.sourceQuality / 100;
      materialized.push({ candidate, accountId: account.id });
      recordCandidate({ jobId: job.id, type: "company", fingerprint: companyFingerprint(domain), accountId: account.id, provider: candidate.provider, providerRecordId: candidate.providerRecordId, payload: candidate });
      saveProvenance({ entityType: "company", entityId: account.id, fieldName: "domain", value: domain, provider: candidate.provider, recordId: candidate.providerRecordId, url: sourceUrl, excerpt: candidate.source.excerpt, confidence: candidate.source.confidence });
    }
    audit(workspace, "discovery.companies_materialized", "discovery_job", job.id, `${materialized.length} companies created or merged.`);
  }, `Discovery ${job.id} materialized companies`, job.workspaceId);
  return { materialized, publicContacts };
}

async function materializePeopleAndContacts(job: DiscoveryJob, peopleCandidates: PersonCandidate[], contactCandidates: ContactCandidate[]) {
  let peopleCount = 0; let contactsCount = 0;
  await updateWorkspace((workspace) => {
    for (const candidate of peopleCandidates) {
      const account = workspace.accounts.find((item) => normalizeDomain(item.domain) === normalizeDomain(candidate.companyDomain)); if (!account) continue;
      let person = workspace.people.find((item) => item.accountId === account.id && item.name.trim().toLowerCase() === candidate.name.trim().toLowerCase());
      const sourceUrl = candidate.source.url && /^https?:/i.test(candidate.source.url) ? candidate.source.url : account.evidenceIds.map((evidenceId) => workspace.evidence.find((item) => item.id === evidenceId)?.url).find(Boolean) ?? `https://${account.domain}`;
      const evidence = addPublicEvidence(workspace, { title: `${candidate.name} · buyer evidence`, url: sourceUrl, excerpt: candidate.source.excerpt, interpretation: `Role returned by ${candidate.provider}; role currency remains review-required unless the source confirms it.`, confidence: candidate.source.confidence });
      if (!person) person = addPublicPerson(workspace, { accountId: account.id, name: candidate.name, role: candidate.role, sourceId: evidence.id, profileUrl: candidate.profileUrl, seniority: candidate.seniority, campaignId: job.campaignId });
      else if (!person.sourceIds.includes(evidence.id)) person.sourceIds.push(evidence.id);
      const card = makeScore(workspace, { personId: person.id }, person.sourceIds, personComponents(workspace, person.id)); person.priority = card.total;
      peopleCount += 1;
      recordCandidate({ jobId: job.id, type: "person", fingerprint: personFingerprint(candidate.name, candidate.companyDomain), accountId: account.id, personId: person.id, provider: candidate.provider, providerRecordId: candidate.providerRecordId, payload: candidate });
      saveProvenance({ entityType: "person", entityId: person.id, fieldName: "role", value: candidate.role, provider: candidate.provider, recordId: candidate.providerRecordId, url: sourceUrl, excerpt: candidate.source.excerpt, confidence: candidate.source.confidence });
    }
    for (const candidate of contactCandidates) {
      if (!candidate.value.trim()) continue;
      const fingerprint = contactFingerprint(candidate.kind, candidate.value); if (workspace.contactChannels.some((item) => contactFingerprint(item.kind, item.value) === fingerprint)) continue;
      const account = workspace.accounts.find((item) => normalizeDomain(item.domain) === normalizeDomain(candidate.companyDomain));
      const person = candidate.personName && account ? workspace.people.find((item) => item.accountId === account.id && item.name.trim().toLowerCase() === candidate.personName!.trim().toLowerCase()) : undefined;
      if (!account && !person) continue;
      const sourceUrl = candidate.source.url && /^https?:/i.test(candidate.source.url) ? candidate.source.url : `https://${candidate.companyDomain}`;
      const publicProvider = candidate.provider === "brave" || candidate.provider === "public_crawl" || candidate.provider.endsWith("_search");
      const channel = addContactChannel(workspace, { accountId: account?.id, personId: person?.id, kind: candidate.kind, value: candidate.value, sourceUrl, sourceExcerpt: candidate.source.excerpt, confidence: candidate.confidence, verification: candidate.verification, originType: candidate.originType ?? (publicProvider ? "public_web" : "licensed_provider"), provider: candidate.provider, providerRecordId: candidate.providerRecordId, reviewStatus: "review_required" });
      contactsCount += 1;
      recordCandidate({ jobId: job.id, type: "contact", fingerprint, accountId: account?.id, personId: person?.id, provider: candidate.provider, providerRecordId: candidate.providerRecordId, payload: candidate });
      saveProvenance({ entityType: "contact", entityId: channel.id, fieldName: "value", value: channel.value, provider: candidate.provider, recordId: candidate.providerRecordId, url: sourceUrl, excerpt: candidate.source.excerpt, confidence: candidate.confidence, verification: candidate.verification });
    }
    for (const account of workspace.accounts.filter((item) => item.campaignId === job.campaignId)) { const components = accountComponents(workspace, account.id); const score = makeScore(workspace, { accountId: account.id }, account.evidenceIds, components); account.fitScore = score.total; }
    for (const person of workspace.people.filter((item) => item.campaignId === job.campaignId)) { const score = makeScore(workspace, { personId: person.id }, person.sourceIds, personComponents(workspace, person.id)); person.priority = score.total; }
    audit(workspace, "discovery.people_contacts_materialized", "discovery_job", job.id, `${peopleCount} people and ${contactsCount} contacts created or merged.`);
  }, `Discovery ${job.id} materialized people and contacts`, job.workspaceId);
  return { peopleCount, contactsCount };
}

function persistScoreRows(workspace: WorkspaceState, campaignId: string) {
  const accountIds = new Set(workspace.accounts.filter((item) => item.campaignId === campaignId).map((item) => item.id));
  const personIds = new Set(workspace.people.filter((item) => item.campaignId === campaignId).map((item) => item.id));
  const insert = getDatabase().prepare("INSERT INTO target_scores(id,target_type,target_id,total,grade,evidence_coverage,components_json,evidence_ids_json,calculated_at) VALUES(?,?,?,?,?,?,?,?,?)");
  const transaction = getDatabase().transaction(() => {
    for (const card of workspace.scoreCards.filter((item) => item.accountId ? accountIds.has(item.accountId) : item.personId ? personIds.has(item.personId) : false)) {
      insert.run(card.id, card.targetType, card.accountId ?? card.personId, card.total, card.grade, card.evidenceCoverage, JSON.stringify(card.components), JSON.stringify(card.evidenceIds), card.calculatedAt);
    }
  }); transaction();
}

async function execute(jobId: string) {
  let job = getDiscoveryJob(jobId); if (!job || terminal.has(job.status)) return;
  try {
    const workspace = await getWorkspace(job.workspaceId); job = job.workspaceId ? job : { ...job, workspaceId: workspace.id };
    const criteria = workspace.targetCriteria.find((item) => item.campaignId === job!.campaignId); const campaign = workspace.campaigns.find((item) => item.id === job!.campaignId);
    if (!criteria || !campaign) throw new Error("Campaign target criteria are missing.");
    const policy = await getResearchPolicy(workspace.id); const connections = await listDataConnections();
    const queryPlan = [...new Set([...job.queryPlan, ...buildResearchQueries({ ...criteria, targetMode: job.targetMode })])].slice(0, 12);
    job = updateDiscoveryJob(job.id, { status: "running", stage: "plan_queries", queryPlan });
    addDiscoveryEvent(job.id, "plan_queries", "progress", `${queryPlan.length} evidence-led queries planned with ${policy.mode} research.`, { queries: queryPlan, researchMode: policy.mode, seedCount: policy.seedUrls.length });
    ensureNotCancelled(job.id);

    await setStage(job.id, "discover_companies", "Discovering distinct companies from configured sources.");
    const companyCalls: Array<{ provider: DataProviderName; run: () => Promise<ProviderPage<CompanyCandidate>> }> = [];
    const query = queryPlan[0] ?? criteria.desiredProof;
    const licensedEnabled = policy.mode === "licensed" || policy.mode === "hybrid";
    if (licensedEnabled && (connections.brave.credentialAvailable || process.env.BRAVE_SEARCH_API_KEY)) companyCalls.push({ provider: "brave", run: () => discoverBraveCompanies({ criteria, query, limit: job!.requestedCount, cursor: readCursor(job!.cursors, "brave", "discover_companies") }) });
    if (licensedEnabled && connections.hunter.credentialAvailable) companyCalls.push({ provider: "hunter", run: () => discoverHunterCompanies({ criteria, query, limit: job!.requestedCount, cursor: readCursor(job!.cursors, "hunter", "discover_companies") }) });
    const configurationErrors: unknown[] = policy.mode === "licensed" && !companyCalls.length
      ? [new PublicResearchConfigurationError("Licensed research mode requires a live Brave or Hunter connection. Connect a provider or select Model search, Public crawl, or Hybrid.", "no_research_sources")]
      : [];
    const companyResults = await Promise.allSettled(companyCalls.map(async ({ provider, run }) => {
      const queryId = addQueryRecord({ jobId: job!.id, provider, stage: "discover_companies", query, cursorBefore: readCursor(job!.cursors, provider, "discover_companies") });
      try { const page = await providerCall(job!.id, provider, "discover_companies", run); finishQueryRecord(queryId, { status: "complete", resultCount: page.items.length, cursorAfter: page.cursor }); return { provider, page }; }
      catch (error) { finishQueryRecord(queryId, { status: "failed", resultCount: 0, error: error instanceof Error ? error.message : "Provider failed." }); throw error; }
    }));
    const errors: unknown[] = [...configurationErrors, ...companyResults.flatMap((result) => result.status === "rejected" ? [result.reason] : [])];
    const pages = companyResults.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    let cursors = { ...job.cursors }; for (const result of pages) if (result.page.cursor) cursors = writeCursor(cursors, result.provider, "discover_companies", result.page.cursor);
    const exclusions = new Set([...campaignFingerprints(job.campaignId), ...job.exclusionFingerprints]); const companies: CompanyCandidate[] = [];
    let publicPeople: PersonCandidate[] = []; let publicContacts: ContactCandidate[] = [];
    companyPages: for (const { page } of pages) {
      for (const candidate of page.items) {
        const domain = normalizeDomain(candidate.domain); if (!domain) continue;
        const fingerprint = companyFingerprint(domain);
        if (!exclusions.has(fingerprint)) { exclusions.add(fingerprint); companies.push({ ...candidate, domain }); }
        if (companies.length >= job.requestedCount) break companyPages;
      }
    }
    if (policy.mode !== "licensed" && companies.length < job.requestedCount) {
      try {
        const publicStartedAt = Date.now();
        const publicResult = await discoverFromPublicResearch({ policy, selectedProvider: workspace.selectedModelConnectionId ? "custom" : workspace.selectedProvider, selectedModel: workspace.selectedModel, targetMode: job.targetMode, criteria, queries: queryPlan, limit: job.requestedCount - companies.length, excludeFingerprints: [...exclusions] });
        for (const candidate of publicResult.companies) {
          const domain = normalizeDomain(candidate.domain); const fingerprint = companyFingerprint(domain);
          if (domain && !exclusions.has(fingerprint)) { exclusions.add(fingerprint); companies.push({ ...candidate, domain }); }
        }
        publicPeople = publicResult.people; publicContacts = publicResult.contacts;
        for (const usage of publicResult.usage) recordUsage({ jobId: job.id, provider: usage.provider, operation: usage.provider === "public_crawl" ? "crawl_public_sources" : "model_native_search", resultCount: usage.resultCount, credits: usage.provider === "public_crawl" ? undefined : usage.searchRequests, latencyMs: Date.now() - publicStartedAt, status: "complete" });
        addDiscoveryEvent(job.id, "discover_companies", "progress", `${publicResult.pages.length} robots-compliant public pages retrieved; ${publicResult.citations.length} model-search citations retained.`, { pages: publicResult.pages.length, citations: publicResult.citations.length, diagnostics: publicResult.diagnostics.slice(0, 20) });
      } catch (error) {
        errors.push(error);
        addDiscoveryEvent(job.id, "discover_companies", "warning", error instanceof Error ? error.message : "Public research did not return targets.", { code: error instanceof PublicResearchConfigurationError ? error.code : "public_research_failed" });
      }
    }
    job = updateDiscoveryJob(job.id, { cursors, exclusionFingerprints: [...exclusions] });
    if (!companies.length) {
      const quota = errors.some((error) => error instanceof ProviderRequestError && error.code === "quota"); const rate = errors.some((error) => error instanceof ProviderRequestError && error.code === "rate_limit");
      const configuration = errors.find((error) => error instanceof PublicResearchConfigurationError) as PublicResearchConfigurationError | undefined;
      const status = quota ? "quota_blocked" : rate ? "rate_limited" : configuration ? "failed" : "exhausted";
      updateDiscoveryJob(job.id, { status, completedAt: now(), errorCode: configuration?.code ?? status, errorMessage: errors.map((error) => error instanceof Error ? error.message : String(error)).join(" · ") || "Configured sources returned no distinct companies." });
      addDiscoveryEvent(job.id, "discover_companies", "warning", configuration?.message ?? (status === "exhausted" ? "No distinct companies were returned. Refine criteria or continue another provider." : "Discovery stopped at the provider limit.")); return;
    }
    addDiscoveryEvent(job.id, "discover_companies", "result", `${companies.length} distinct company candidates found.`, { count: companies.length });
    await setStage(job.id, "retrieve_signals", "Retrieving public evidence and contact channels for company candidates.");
    const { materialized, publicContacts: extractedPublicContacts } = await materializeCompanies(job, companies);
    job = updateDiscoveryJob(job.id, { counts: { ...job.counts, companies: materialized.length, evidence: materialized.length } });
    ensureNotCancelled(job.id);

    const domains = materialized.map((item) => item.candidate.domain);
    const peopleCandidates: PersonCandidate[] = [...publicPeople]; const contactCandidates: ContactCandidate[] = [...publicContacts, ...extractedPublicContacts];
    if (job.targetMode !== "companies") {
      await setStage(job.id, "find_people", "Finding role-matched buyers at discovered companies.");
      const peopleTasks: Array<{ provider: DataProviderName; run: () => Promise<ProviderPage<PersonCandidate> | { people: PersonCandidate[]; contacts: ContactCandidate[]; exhausted: boolean }> }> = [];
      if (licensedEnabled && connections.hunter.credentialAvailable) for (const domain of domains.slice(0, job.requestedCount)) peopleTasks.push({ provider: "hunter", run: () => peopleAndContactsForDomain(domain, 10) });
      if (licensedEnabled && connections.prospeo.credentialAvailable) peopleTasks.push({ provider: "prospeo", run: () => discoverProspeoPeople({ criteria, query: queryPlan[1] ?? query, limit: job!.requestedCount, cursor: readCursor(job!.cursors, "prospeo", "find_people"), companyDomains: domains }) });
      if (licensedEnabled && connections.apollo.credentialAvailable) peopleTasks.push({ provider: "apollo", run: () => discoverApolloPeople({ criteria, query: queryPlan[1] ?? query, limit: job!.requestedCount, cursor: readCursor(job!.cursors, "apollo", "find_people"), companyDomains: domains }) });
      if (licensedEnabled && connections.pdl.credentialAvailable) peopleTasks.push({ provider: "pdl", run: () => discoverPdlPeople({ criteria, query: queryPlan[1] ?? query, limit: job!.requestedCount, cursor: readCursor(job!.cursors, "pdl", "find_people"), companyDomains: domains }) });
      if (licensedEnabled && !peopleTasks.length && (connections.brave.credentialAvailable || process.env.BRAVE_SEARCH_API_KEY)) peopleTasks.push({ provider: "brave", run: () => discoverBravePeople({ criteria, query: queryPlan[1] ?? query, limit: job!.requestedCount, cursor: readCursor(job!.cursors, "brave", "find_people"), companyDomains: domains }) });
      const peopleResults = await parallelMap(peopleTasks, 4, async ({ provider, run }) => {
        try { const result = await providerCall(job!.id, provider, "find_people", run); return { provider, result }; }
        catch (error) { addDiscoveryEvent(job!.id, "find_people", "warning", error instanceof Error ? error.message : `${provider} people discovery failed.`, { provider }); return undefined; }
      });
      const seenPeople = new Set([...campaignFingerprints(job.campaignId), ...job.exclusionFingerprints]);
      for (const person of peopleCandidates) seenPeople.add(personFingerprint(person.name, person.companyDomain));
      for (const entry of peopleResults.filter(Boolean)) {
        const result = entry!.result;
        if ("people" in result) { for (const person of result.people) { const fp = personFingerprint(person.name, person.companyDomain); if (!seenPeople.has(fp)) { seenPeople.add(fp); peopleCandidates.push(person); } } contactCandidates.push(...result.contacts); }
        else { for (const person of result.items) { const fp = personFingerprint(person.name, person.companyDomain); if (!seenPeople.has(fp)) { seenPeople.add(fp); peopleCandidates.push(person); } const embedded = (person as PersonCandidate & { contacts?: ContactCandidate[] }).contacts; if (embedded) contactCandidates.push(...embedded); } if (result.cursor) cursors = writeCursor(cursors, entry!.provider, "find_people", result.cursor); }
      }
      job = updateDiscoveryJob(job.id, { cursors, exclusionFingerprints: [...seenPeople] });
      addDiscoveryEvent(job.id, "find_people", "result", `${peopleCandidates.length} distinct role-matched people found.`, { count: peopleCandidates.length });

      await setStage(job.id, "enrich_contacts", "Enriching unresolved work emails and public phone channels.");
      const enrichable = peopleCandidates.filter((person) => person.provider === "prospeo" || person.provider === "apollo").slice(0, job.requestedCount);
      const enriched = await parallelMap(enrichable, 4, async (person) => {
        try { return person.provider === "prospeo" ? await providerCall(job!.id, "prospeo", "enrich_person", () => enrichProspeoPerson(person)) : await providerCall(job!.id, "apollo", "enrich_person", () => enrichApolloPerson(person)); }
        catch (error) { addDiscoveryEvent(job!.id, "enrich_contacts", "warning", error instanceof Error ? error.message : "Contact enrichment failed.", { provider: person.provider, person: person.name }); return []; }
      });
      contactCandidates.push(...enriched.flat());
    }

    const materializedPeople = await materializePeopleAndContacts(job, peopleCandidates, contactCandidates);
    job = updateDiscoveryJob(job.id, { counts: { ...job.counts, companies: materialized.length, people: materializedPeople.peopleCount, contacts: materializedPeople.contactsCount, evidence: materialized.length + materializedPeople.peopleCount } });
    ensureNotCancelled(job.id);

    await setStage(job.id, "verify_emails", "Checking email verification state without guessing missing addresses.");
    if (licensedEnabled && connections.hunter.credentialAvailable) {
      const workspaceAfterContacts = await getWorkspace(job.workspaceId); const unverified = workspaceAfterContacts.contactChannels.filter((item) => item.verification === "unverified" && /email/.test(item.kind) && (item.accountId ? workspaceAfterContacts.accounts.find((account) => account.id === item.accountId)?.campaignId === job!.campaignId : item.personId ? workspaceAfterContacts.people.find((person) => person.id === item.personId)?.campaignId === job!.campaignId : false)).slice(0, 10);
      const verified = await parallelMap(unverified, 3, async (channel) => { try { return { id: channel.id, result: await providerCall(job!.id, "hunter", "verify_email", () => verifyEmail(channel.value)) }; } catch { return undefined; } });
      await updateWorkspace((state) => { for (const item of verified.filter(Boolean)) { const channel = state.contactChannels.find((value) => value.id === item!.id); if (channel) { channel.verification = item!.result.verification; channel.confidence = Math.max(channel.confidence, item!.result.confidence); } } }, `Discovery ${job.id} verified email state`, job.workspaceId);
    }

    await setStage(job.id, "calculate_scores", "Calculating account and person scores with separate evidence coverage.");
    const finalWorkspace = await getWorkspace(job.workspaceId); persistScoreRows(finalWorkspace, job.campaignId);
    const campaignAccounts = finalWorkspace.accounts.filter((item) => item.campaignId === job!.campaignId);
    const campaignPeople = finalWorkspace.people.filter((item) => item.campaignId === job!.campaignId);
    const accountIds = new Set(campaignAccounts.map((item) => item.id)); const personIds = new Set(campaignPeople.map((item) => item.id));
    const evidenceIds = new Set([...campaignAccounts.flatMap((item) => item.evidenceIds), ...campaignPeople.flatMap((item) => item.sourceIds)]);
    const finalCounts = { companies: campaignAccounts.length, people: campaignPeople.length, contacts: finalWorkspace.contactChannels.filter((item) => item.accountId && accountIds.has(item.accountId) || item.personId && personIds.has(item.personId)).length, evidence: evidenceIds.size };
    const partial = job.targetMode !== "companies" && (finalCounts.people === 0 || finalCounts.contacts === 0);
    updateDiscoveryJob(job.id, { status: partial ? "partial" : "complete", stage: "complete", counts: finalCounts, completedAt: now() });
    addDiscoveryEvent(job.id, "complete", partial ? "warning" : "status", partial ? "Company discovery completed, but some people or contact stages need another provider or refined criteria." : "Discovery batch completed and is ready for review.", finalCounts);
  } catch (error) {
    if (error instanceof Error && error.message === "__cancelled__") return;
    const current = getDiscoveryJob(jobId); const message = error instanceof Error ? error.message : "Discovery failed.";
    if (current && !terminal.has(current.status)) { updateDiscoveryJob(jobId, { status: "failed", errorCode: error instanceof ProviderRequestError ? error.code : "internal", errorMessage: message, completedAt: now() }); addDiscoveryEvent(jobId, current.stage, "error", message); }
  }
}

export function processDiscoveryJob(jobId: string) {
  const existing = active.get(jobId); if (existing) return existing;
  const promise = execute(jobId).finally(() => active.delete(jobId)); active.set(jobId, promise); return promise;
}

export function isDiscoveryJobActive(jobId: string) { return active.has(jobId); }

export function resumeDiscoveryJob(jobId: string) {
  const job = getDiscoveryJob(jobId); if (!job || terminal.has(job.status)) return;
  return processDiscoveryJob(jobId);
}

export function scoreSummary(workspace: WorkspaceState, accountId?: string, personId?: string) {
  const card = workspace.scoreCards.find((item) => accountId ? item.accountId === accountId : item.personId === personId);
  if (!card) return undefined;
  return { total: card.total, grade: scoreGrade(card.total, card.evidenceCoverage), coverage: card.evidenceCoverage, components: card.components, explanation: card.explanation };
}
