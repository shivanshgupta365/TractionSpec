<p align="center">
  <img src="./src/app/icon.svg" width="76" alt="TractionSpec icon" />
</p>

<h1 align="center">TractionSpec</h1>

<p align="center"><strong>From product truth to paid design partners.</strong></p>

<p align="center">
  The evidence-led AI GTM operating system for early B2B teams.<br />
  Turn company documents into a reviewable market wedge, target universe, buyer dossiers, outreach, and proof loop.
</p>

<p align="center">
  <img alt="Version 0.4.1" src="https://img.shields.io/badge/version-0.4.1-11130f?style=for-the-badge" />
  <img alt="macOS 12+" src="https://img.shields.io/badge/macOS-12%2B-11130f?style=for-the-badge&logo=apple" />
  <img alt="Apple silicon" src="https://img.shields.io/badge/Apple_silicon-arm64-b4ff26?style=for-the-badge&labelColor=11130f" />
  <img alt="Evidence mode" src="https://img.shields.io/badge/Evidence_mode-on-b4ff26?style=for-the-badge&labelColor=11130f" />
</p>

<p align="center">
  <a href="https://github.com/shivanshgupta365/tractionspec/releases/latest"><strong>Download TractionSpec for macOS</strong></a>
  &nbsp;·&nbsp;
  <a href="./docs/ARCHITECTURE.md">Architecture</a>
  &nbsp;·&nbsp;
  <a href="./docs/PRODUCT_CONTEXT.md">Product context</a>
  &nbsp;·&nbsp;
  <a href="./docs/DESIGN_RATIONALE.md">Design rationale</a>
</p>

> TractionSpec is not a bulk lead generator. It is a founder operating surface for turning product claims into sourced decisions, qualified conversations, and measurable market proof.

---

## The operating loop

```mermaid
flowchart LR
    A["Company sources"] --> B["Truth Map"]
    B --> C["Wedge + ICP"]
    C --> D["Company discovery"]
    D --> E["Buyer + contact evidence"]
    E --> F["Reviewed outreach"]
    F --> G["Replies + proof"]
    G --> B
```

TractionSpec keeps the distinction between what the company says, what the market shows, what a model inferred, and what a founder approved. Every target, contact, score, and outbound claim has an evidence path—or remains explicitly unresolved.

## Product tour

### 1. Run the company from a proof-oriented command center

Track the active objective, product truth, target coverage, outreach state, and the next decisions that move evidence forward.

![TractionSpec Command workspace](./docs/images/01-command-center.png)

### 2. Build a living Company Spec

Add PDF, Markdown, or text sources without changing the workspace identity. Review source-linked Truth Map statements and version the Wedge, ICP, Buyer Map, Partner Offer, and Market Spec.

![TractionSpec Knowledge and Truth Map workspace](./docs/images/02-knowledge-truth-map.png)

### 3. Configure a durable discovery run

Choose Companies, People, or Both; combine target criteria with licensed providers, model-native search, or robots-compliant public crawl; then continue with distinct “Find more” batches.

![TractionSpec Discover workspace](./docs/images/03-discovery-engine.png)

### 4. Inspect every score and source

Rank companies and buyers while keeping score separate from evidence coverage. Open the dossier to inspect component calculations, contact provenance, enrichment attempts, and the next allowed action.

![TractionSpec Targets evidence dossier](./docs/images/04-target-evidence-dossier.png)

### 5. Close the proof loop

Turn assumptions into owned milestones, record objections and evidence, make go/no-go decisions, and export a versioned Market Spec.

![TractionSpec Proof workspace](./docs/images/05-proof-board.png)

## What ships in 0.4.1

- **Named, isolated workspaces** with separate company identity, objective, sources, campaigns, targets, outreach, proof, and Spec AI memory.
- **Immutable source versions** with page-aware parsing, source spans, incremental Truth Map updates, staleness markers, and destructive-action confirmation.
- **Provider-neutral model access** for OpenAI, Anthropic, Gemini, authenticated local CLIs, and custom OpenAI-compatible endpoints.
- **Durable discovery jobs** with persisted stage progress, cancellation, retryable failure states, provider cursors, quota accounting, and distinct continuation batches.
- **Automatic companies, people, and contacts** through Brave, Hunter, Prospeo, Apollo, People Data Labs, model-native web search, and public crawl.
- **Field-level provenance** across public web, licensed providers, first-party evidence, and imports. Missing roles, emails, and phones remain blank.
- **Explainable target scoring** with linked evidence, component weights, coverage gates, disqualifier penalties, and S/A/B/C grades.
- **Spec AI** with workspace RAG, cited answers, current-tab or selected-record context, and preview-before-apply local actions.
- **Founder-gated Gmail sequences** with sender checks, suppression, dedupe, domain throttles, a 30-new-recipient daily default, reply/bounce pause, and an immutable send ledger.
- **macOS reliability** with one-instance locking, safe local-server ownership, update-safe data paths, hardened navigation, clean shutdown, and package validation.

## Architecture at a glance

```mermaid
flowchart TB
    subgraph Desktop["macOS application"]
      Electron["Electron shell"]
      Next["Next.js product UI + typed local APIs"]
      SQLite["SQLite + FTS5 workspace store"]
      Keychain["macOS Keychain"]
      Electron --> Next
      Next --> SQLite
      Next --> Keychain
    end

    subgraph Intelligence["Intelligence adapters"]
      Models["OpenAI · Anthropic · Gemini · Custom"]
      Research["Brave · Hunter · Prospeo · Apollo · PDL"]
      Crawl["Native search · Public crawl"]
    end

    subgraph Delivery["Approved external effects"]
      Gmail["Gmail OAuth + History sync"]
      Manual["Phone · SMS · Social handoff"]
    end

    Next --> Models
    Next --> Research
    Next --> Crawl
    Next --> Gmail
    Next --> Manual
```

The desktop shell starts a bundled loopback Next.js server on an available port. Operational data stays in local SQLite; secrets and refresh tokens stay in Keychain. Models and data providers only enter the workflow through normalized, typed adapter boundaries. See [the full system architecture](./docs/ARCHITECTURE.md).

## Install the macOS app

1. Open the [latest private GitHub Release](https://github.com/shivanshgupta365/tractionspec/releases/latest).
2. Download `TractionSpec-0.4.1-arm64.dmg`.
3. Open the DMG and drag **TractionSpec** into **Applications**.
4. Because this build is ad-hoc signed and not Apple-notarized, right-click the app and choose **Open** on first launch if Gatekeeper asks.

Requirements: Apple-silicon Mac, macOS 12 or newer. Repository and release access are private; collaborators must be granted access before they can download the artifact.

Workspace data lives under `~/Library/Application Support/TractionSpec/data/`. Removing the application does not remove that data. Credentials are stored separately in macOS Keychain.

## Run from source

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

Useful commands:

```bash
npm test
npx tsc --noEmit
npm run lint
npm run build
npm run test:e2e
npm run desktop:package
npm run desktop:validate
```

## CLI

```bash
npm run tspec -- workspace create "Acme Q3 GTM" --company "Acme"
npm run tspec -- ingest ./company-prd.pdf
npm run tspec -- build --goal "Recruit three paid design partners"
npm run tspec -- campaign create "First proof" --mode both
npm run tspec -- discover --campaign <campaign-id> --mode both --limit 25
npm run tspec -- discover more <job-id>
npm run tspec -- targets approve <target-id>
npm run tspec -- contacts verify <contact-id>
npm run tspec -- outreach approve <message-id>
npm run tspec -- sequence activate <sequence-id>
npm run tspec -- spec-ai ask "Which claims still need evidence?"
npm run tspec -- doctor
npm run tspec -- export --format markdown
```

## Provider and research policy

Model access is bring-your-own connection. TractionSpec supports built-in OpenAI, Anthropic, and Gemini adapters plus custom OpenAI-compatible Responses or Chat Completions endpoints. Custom loopback endpoints may be keyless; non-loopback connections must use HTTPS.

Research is selected per workspace:

- **Licensed/API providers** for data-provider discovery and enrichment.
- **Model-native web search** when the selected connection exposes a supported search capability.
- **Public crawl** from user-supplied domains/URLs, sitemaps, RSS, and same-domain pages, with robots checks and domain throttling.
- **Hybrid** to combine the available paths.

If no search-capable model or data key is available, TractionSpec requires seed domains/URLs. It explains the missing capability instead of producing synthetic targets or contacts.

## Safety and privacy posture

- No private-account scraping, LinkedIn session-cookie collection, guessed contacts, automatic dialing, or automatic texting.
- Discovered contacts always begin in `review_required`; discovery does not authorize sending.
- Gmail requires explicit campaign confirmation and an approved sender/recipient path.
- External links are opened outside the sandboxed product window; the product surface only navigates within its loopback origin.
- Uploaded documents, local SQLite files, OAuth tokens, API keys, release outputs, and test artifacts are excluded from Git.

Read [Security and privacy](./docs/SECURITY_AND_PRIVACY.md) before configuring real credentials or outbound.

## Documentation

- [Product context](./docs/PRODUCT_CONTEXT.md) — the problem, product promise, users, and operating principles.
- [System architecture](./docs/ARCHITECTURE.md) — components, data flows, persistence, adapters, and failure boundaries.
- [Design rationale](./docs/DESIGN_RATIONALE.md) — the product and interface decisions behind the experience.
- [Security and privacy](./docs/SECURITY_AND_PRIVACY.md) — trust boundaries, secrets, public research, and outbound controls.
- [Release 0.4.1](./docs/releases/v0.4.1.md) — installation, validation, and artifact integrity.
- [Detailed system-design document](./docs/TRACTIONSPEC_GTM_ENGINE_SYSTEM_DESIGN.docx) — retained long-form product/system specification.

## Status

TractionSpec 0.4.1 is a macOS-first local product. Hosted organizations, CRM-native sync, Outlook delivery, notarized universal binaries, and managed provider billing are intentionally outside this release.

**License:** Proprietary — all rights reserved.
