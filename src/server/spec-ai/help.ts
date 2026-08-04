import { getDatabase } from "@/server/store";

export const helpVersion = "0.4.1";

const helpSections = [
  {
    id: "help_workspaces",
    section: "workspaces",
    title: "Create and switch company workspaces",
    body: "A workspace has an explicit workspace name, company identity, GTM objective, sources, artifacts, campaigns, targets, outreach, proof records, and Spec AI threads. Use the workspace switcher to create or switch. Adding a source appends it to the active workspace and never renames the company. Archive is recoverable and requires confirmation.",
  },
  {
    id: "help_sources",
    section: "knowledge",
    title: "Index company sources",
    body: "Open Knowledge and add PDF, Markdown, or text sources. TractionSpec creates immutable source versions, page-aware chunks, source spans, and incremental Truth Map items. Replacing a source creates a superseding version. Dependent artifacts become stale but are not deleted.",
  },
  {
    id: "help_truth",
    section: "knowledge",
    title: "Review product truth",
    body: "Truth Map separates verified document claims, customer reports, targets, hypotheses, vision, gaps, prohibited claims, and unknowns. Inspect source spans, edit inaccurate statements, and accept or reject them before using claims in outbound messages.",
  },
  {
    id: "help_connections",
    section: "connections",
    title: "Connect models and data providers",
    body: "Connection Centre has Model Access and Data Access. Model Access supports signed-in local runners, OpenAI, Anthropic, Gemini, and custom OpenAI-compatible endpoints. Data Access supports licensed providers, model-native search, public crawl, or hybrid research. Credentials stay in macOS Keychain.",
  },
  {
    id: "help_discover",
    section: "discover",
    title: "Discover companies and people",
    body: "Create a campaign with target mode Companies, People, or Both and define geography, vertical, company size, buying signals, roles, desired proof, and exclusions. Run discovery to materialize source-backed targets. Find more continues provider cursors and excludes prior fingerprints.",
  },
  {
    id: "help_scoring",
    section: "targets",
    title: "Interpret scores and evidence coverage",
    body: "Target score and evidence coverage are separate. Scores combine ICP fit, workflow or pain evidence, timing, proof readiness, relationships, reachability, source quality, and disqualifier penalties. Missing evidence lowers coverage and never receives a neutral placeholder score.",
  },
  {
    id: "help_outreach",
    section: "outreach",
    title: "Approve evidence-backed outreach",
    body: "Discovered contacts always begin in review required. Review source provenance, generate a draft, inspect claim risk, approve the contact and message, confirm the campaign, and activate the Gmail sequence. Suppression, deduplication, domain throttles, daily limits, reply and bounce pause, and emergency stop remain enforced.",
  },
  {
    id: "help_spec_ai",
    section: "spec_ai",
    title: "Use Spec AI safely",
    body: "Spec AI answers from the active workspace, current tab, or selected record and cites source pages, evidence, or help sections. Read operations run immediately. Record changes are shown as before and after proposals. Apply is always explicit; external sending, provider credit use, contact verification, credential removal, archive, and deletion receive an additional safety gate.",
  },
];

export function ensureSpecAiHelp() {
  const insert = getDatabase().prepare("INSERT INTO spec_ai_help(id,section,title,body,version) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET section=excluded.section,title=excluded.title,body=excluded.body,version=excluded.version");
  getDatabase().transaction(() => { for (const item of helpSections) insert.run(item.id, item.section, item.title, item.body, helpVersion); })();
}

export function searchSpecAiHelp(query: string, limit = 8) {
  ensureSpecAiHelp();
  const terms = query.toLowerCase().match(/[a-z0-9]{2,}/g)?.slice(0, 12) ?? [];
  const rows = getDatabase().prepare("SELECT id,section,title,body,version FROM spec_ai_help").all() as Array<{ id: string; section: string; title: string; body: string; version: string }>;
  return rows.map((row) => {
    const haystack = `${row.section} ${row.title} ${row.body}`.toLowerCase();
    return { ...row, score: terms.reduce((score, term) => score + (haystack.includes(term) ? 1 : 0), 0) };
  }).filter((row) => !terms.length || row.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.max(1, Math.min(20, limit)));
}
