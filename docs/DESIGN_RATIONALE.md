# TractionSpec design rationale

This document records product decisions and tradeoffs. It is intentionally a concise design rationale—not private model reasoning or an internal chain-of-thought transcript.

## 1. A living specification, not a CRM dashboard

The interface begins with company truth and ends with proof. That ordering matters: a founder should see the claims and decisions that created a target or message, not just a pipeline stage. Warm-paper surfaces and document typography establish that the workspace is an evolving specification. Graphite structure and dense tables keep it operational.

## 2. “What are you trying to prove?” is the home screen

Most GTM tools optimize for activity: leads created, emails sent, or sequences running. TractionSpec uses the active proof objective as the organizing principle. Command metrics answer four questions:

- Is the product truth reviewed?
- Do we have evidence-backed targets and reachable channels?
- Is any outbound active?
- Are proof milestones closing?

This makes activity subordinate to the decision it is meant to inform.

## 3. Workspaces separate identity from evidence

A workspace name and company name are distinct. A team can operate “Acme Q3 Design Partners” and “Acme Enterprise Expansion” without changing the underlying company identity. Adding or replacing a source updates the knowledge graph; it never renames the company or erases downstream records.

## 4. Six operational workspaces reduce navigation weight

Early builds exposed every artifact as an equal sidebar item. That made the product feel like a document viewer with many shallow pages. The current information architecture groups related work:

- Command
- Knowledge
- Discover
- Targets
- Outreach
- Proof

Spec AI sits beside these as a workflow controller, while Connection Centre remains a global access surface. The model mirrors a founder’s progression rather than the database schema.

## 5. Tables for comparison, drawers for judgment

Targets are shown in a dense, sortable working table because founders need to compare score, coverage, reachability, and review state across many records. Selecting a row opens an evidence drawer for the slower judgment: component calculations, sources, contact provenance, and next action.

The table answers “what should I inspect?” The drawer answers “why should I believe or act on it?”

## 6. Score and coverage are deliberately separate

A high fit score built on one weak source is not the same as a similarly high score supported across fit, workflow pain, timing, and reachability. TractionSpec displays evidence coverage next to score and gates top grades by coverage. This prevents missing data from being disguised as neutral confidence.

## 7. Signal lime means action, not decoration

The signal-lime color marks the selected workspace, active navigation, primary actions, live states, and evidence progression. It is intentionally scarce. Graphite carries structure; warm paper carries content; lime indicates where the founder can advance the system.

## 8. Motion explains state changes

Motion is reserved for row insertion, evidence drawers, job progress, score explanations, and workspace transitions. It communicates where a record came from or what changed. Continuous decorative animation is avoided, and reduced-motion preferences are respected.

## 9. Connection health is global; selection is local

Credentials belong to the Mac and are stored globally in Keychain. A workspace selects which model and research policy to use. The stable Connection Centre label therefore never changes into a provider name; a small health summary communicates availability while preventing the top bar from jumping between identities.

## 10. AI proposes; the product applies

Spec AI can reason across the current workspace, tab, or selected record, but local mutations are rendered as before/after proposals. This turns model output into an inspectable product state transition. Higher-impact actions keep an additional confirmation gate.

## 11. Empty states explain missing capability

An empty target table is not populated with demo rows. A failed research job does not disappear. The interface states which stage ran, what was missing, and whether the user should add seed URLs, connect a provider, refine criteria, or continue with “Find more.” Credibility is more valuable than visual fullness.

## 12. Public research is useful only with provenance

The product may crawl public pages and extract displayed company details, names, roles, contact channels, forms, and profiles. It does not guess. Every captured value keeps its public/licensed origin and review state. This supports practical GTM research without treating the open web as permission for private scraping.

## 13. The macOS shell owns reliability

The desktop product is more than a browser wrapper. It owns the local server lifecycle, chooses a free loopback port, persists to an update-safe directory, prevents duplicate instances, separates renderer privileges, polls Gmail metadata, and shuts down the child service cleanly. A distributable product must remain stable when opened from Finder without an inherited shell environment.

## 14. What was intentionally left out

- Pixel-level cloning of another GTM product.
- Bulk-sequence growth mechanics.
- LinkedIn cookie capture or private-account automation.
- Guessed emails or phone numbers.
- Provider switching without founder selection.
- Fake “free research” when neither search capability nor seed URL exists.
- Hosted multi-tenant complexity before the local evidence loop is mature.

These exclusions preserve the product’s identity: go to market from product truth, then expand only after proof.
