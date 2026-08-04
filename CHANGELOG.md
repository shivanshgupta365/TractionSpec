# Changelog

All notable product changes are recorded here.

## 0.4.1 — 2026-08-05

### Added

- Named, isolated workspaces with separate workspace and company identity.
- Immutable source versions, indexed chunks, source spans, FTS5 retrieval, and source deletion confirmation.
- Connection Centre with built-in model access, custom OpenAI-compatible endpoints, data-provider access, and per-workspace research policy.
- Durable Companies, People, or Both discovery with persisted progress, provider cursors, provenance, scoring, and distinct “Find more” batches.
- Public-crawl fallback from seed domains/URLs when no licensed research key is configured.
- Spec AI workspace RAG, persistent threads, citations, and preview-before-apply actions.
- Evidence-backed target dossiers, contact review, proof milestones, Market Spec export, and guarded Gmail sequences.
- Five sanitized product captures and repository architecture/product documentation.

### Fixed

- PDF worker and parser packaging across development and macOS standalone builds.
- Workspace identity changes caused by source upload.
- Missing workspace/source deletion controls and empty Targets recovery.
- Electron duplicate-instance shutdown so a second launch yields immediately to the primary app.
- Signal-driven desktop shutdown so the child server and runtime-state file are removed before exit.

### Release

- Apple-silicon macOS DMG, ad-hoc signed and validated through clean launch, duplicate-instance handling, shutdown, and relaunch.
