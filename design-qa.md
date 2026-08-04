# TractionSpec design QA

## Compared state

- Product captures: `docs/images/01-command-center.png` through `docs/images/05-proof-board.png`
- Sanitized workspace: Fieldline synthetic company dossier
- Captured state: current 0.4.1 product at a 1280×720 viewport

## Review

- The implemented app retains the selected graphite rail, warm-paper work surface, signal-lime active/action states, compact mono labels, thin borders, and dense operational layout.
- Navigation hierarchy matches the selected direction: Command, Knowledge, Discover, Targets, Outreach, and Proof.
- The repository captures intentionally use synthetic sources, campaign criteria, companies, people, contacts, and proof tasks. No user workspace or provider secret is present.
- The builder exposes company, people, or both mode plus geography, vertical, size, signal, seniority, desired-proof, and disqualifier controls without decorative metrics.
- The app remained readable at the captured 1280×720 viewport with no clipped primary control, horizontal overflow, or broken sidebar state.
- Motion is reserved for job progress, row insertion, drawers, and state transitions. Reduced-motion rules disable non-essential transitions.

## Interaction checks

- Generic source ingestion, campaign creation, target review, contact approval, draft approval, Gmail activation blocking, and exports are covered by the passing founder-flow test.
- The packaged-app validator covers generic PDF parsing, relaunch, one-instance behavior, shutdown, local health/doctor status, and absence of bundled user data.
