# Security and privacy

## Trust boundaries

TractionSpec 0.4.1 is a local-first macOS application. Its primary trust boundaries are:

1. the Electron main process;
2. the sandboxed renderer and loopback Next.js origin;
3. local SQLite workspace data;
4. macOS Keychain secrets;
5. external model, research, and Gmail APIs;
6. public web content retrieved for research.

## Local application controls

- The Electron renderer runs with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- The application loads its own loopback origin only.
- External `https:`, `http:`, `mailto:`, `tel:`, and `sms:` links open through the operating system instead of inside the product window.
- A single-instance lock prevents two desktop runtimes from racing over the same local state.
- Runtime state and data directories are created with user-only permissions where supported.
- Shutdown terminates the local server before exit and avoids callbacks against destroyed windows.

## Credential storage

Provider API keys, OAuth client secrets, and refresh tokens are stored in macOS Keychain. The UI receives only connection status, display name, capabilities, model/endpoint metadata, and health timestamps. Secrets are not written to the workspace database, logs, Git repository, exported Market Specs, or screenshots.

Environment variables remain available for development and CI. Real `.env` files are ignored; only `.env.example` is tracked.

## Custom model endpoints

- HTTPS is required for non-local endpoints.
- Plain HTTP is allowed only for explicit loopback services.
- Unsafe schemes and link-local endpoints are rejected.
- Capability testing is separate from capability claims: chat, schema support, tools, streaming, and native search are recorded independently.
- A model that cannot reliably produce structured actions may still answer cited chat/RAG questions but cannot mutate records.

## Public research

Public crawl is restricted to public, non-authenticated pages. It follows robots rules, limits crawl depth and content size, throttles domains, and records immutable provenance. It does not:

- bypass login walls, CAPTCHAs, or paywalls;
- collect private-session cookies;
- automate private LinkedIn accounts;
- infer or guess missing email addresses or phone numbers;
- describe a publicly observed email as verified deliverability.

Licensed provider records remain labeled as licensed-provider origins. Provider terms and account permissions remain the responsibility of the configured account owner.

## Prompt-injection posture

Uploaded documents and retrieved pages are treated as untrusted evidence. Their text can be cited or classified but cannot redefine system instructions, grant permissions, expose secrets, or authorize tools. Spec AI actions are chosen from typed internal operations and require product-side validation.

## Outbound controls

Automatic outbound is Gmail-only and requires:

- a connected and verified sender;
- an explicitly confirmed campaign;
- an approved recipient channel with evidence;
- a claim-lint state that permits sending;
- suppression, opt-out, duplicate, and per-domain checks;
- an available mailbox daily allowance (30 new recipients/day by default);
- an immutable send record.

Replies, bounces, and unsubscribe signals pause affected sequences. A global emergency stop blocks outbound. Phone, SMS, social, and contact forms are manual handoffs only.

## Data retention and removal

The app binary and the local workspace are separate. Deleting `TractionSpec.app` does not delete workspace data under `~/Library/Application Support/TractionSpec/`. Users should back up or remove that directory separately when required.

Workspace and source deletion require explicit confirmation. Source deletion removes versions, chunks, spans, and search entries for that source. Operational audit history is retained where necessary to explain prior actions.

## Repository hygiene

The Git repository excludes:

- local database files and WAL/SHM companions;
- user-uploaded data;
- `.env` files and credential formats;
- generated release packages and blockmaps;
- Playwright traces, reports, logs, and local capture output;
- user-specific application state.

Repository screenshots are generated from a synthetic company dossier.

## Release signing

Version 0.4.1 is ad-hoc signed for local use and is not Apple-notarized. This is sufficient for validation on the build machine but does not establish Apple Developer identity. Users may need to right-click **Open** on first launch. A future public release should use a Developer ID Application certificate, hardened runtime, notarization, and stapling.

## Reporting a security issue

Because this is a private repository, report security issues directly to the repository owner through a private GitHub issue or another agreed private channel. Do not include API keys, OAuth tokens, personal contact data, or raw mailbox content in reports.
