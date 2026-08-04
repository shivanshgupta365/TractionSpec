"""Refresh the retained TractionSpec system-design document for release 0.4."""

from pathlib import Path
from io import BytesIO

from docx import Document
from PIL import Image, ImageDraw, ImageFont


DOCUMENT_PATH = Path(__file__).with_name("TRACTIONSPEC_GTM_ENGINE_SYSTEM_DESIGN.docx")


def replace_paragraph(paragraph, text: str) -> None:
    if not paragraph.runs:
        paragraph.add_run(text)
        return
    paragraph.runs[0].text = text
    for run in paragraph.runs[1:]:
        run.text = ""


def replace_cell(cell, text: str) -> None:
    paragraph = cell.paragraphs[0]
    replace_paragraph(paragraph, text)
    for extra in cell.paragraphs[1:]:
        replace_paragraph(extra, "")


def write_row(table, row_index: int, values: list[str]) -> None:
    for cell, value in zip(table.rows[row_index].cells, values, strict=True):
        replace_cell(cell, value)


def diagram_blob() -> bytes:
    canvas = Image.new("RGB", (1568, 800), "#F4F8FB")
    draw = ImageDraw.Draw(canvas)
    font_path = "/System/Library/Fonts/Supplemental/Arial.ttf"
    bold_path = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
    title_font = ImageFont.truetype(bold_path, 30)
    subtitle_font = ImageFont.truetype(font_path, 16)
    box_title = ImageFont.truetype(bold_path, 25)
    box_body = ImageFont.truetype(font_path, 15)
    footer_font = ImageFont.truetype(font_path, 14)

    navy = "#0B3558"
    blue = "#287EB0"
    pale = "#DCECF6"
    ink = "#163A5A"
    draw.rectangle((0, 0, 1568, 120), fill=navy)
    draw.text((55, 28), "TractionSpec 0.4 — workspace GTM intelligence", font=title_font, fill="white")
    draw.text((55, 76), "Named knowledge · cited agents · public provenance · founder-gated action", font=subtitle_font, fill="#D8E9F5")

    def box(x: int, y: int, w: int, h: int, title: str, body: str, fill: str = "white") -> None:
        draw.rounded_rectangle((x, y, x + w, y + h), radius=8, fill=fill, outline=navy, width=3)
        draw.text((x + 18, y + 20), title, font=box_title, fill=ink)
        draw.multiline_text((x + 18, y + 69), body, font=box_body, fill="#5D7488", spacing=5)

    def arrow(x1: int, y1: int, x2: int, y2: int) -> None:
        draw.line((x1, y1, x2, y2), fill=blue, width=5)
        if abs(x2 - x1) >= abs(y2 - y1):
            draw.polygon([(x2, y2), (x2 - 14, y2 - 9), (x2 - 14, y2 + 9)], fill=blue)
        else:
            draw.polygon([(x2, y2), (x2 - 9, y2 - 14), (x2 + 9, y2 - 14)], fill=blue)

    top = [
        (45, "Electron host", "One instance\nsafe lifecycle"),
        (350, "Workspace APIs", "Identity · sources\nversions · isolation"),
        (655, "Connection Centre", "Models · data\ncapability tests"),
        (960, "Spec AI + Research", "FTS5 RAG · crawl\nsearch · proposals"),
        (1265, "Targets + Outreach", "Evidence · review\nGmail · proof"),
    ]
    for x, title, body in top:
        box(x, 205, 255, 145, title, body)
    for x in (300, 605, 910, 1215):
        arrow(x, 277, x + 42, 277)

    lower = [
        (85, "macOS Keychain", "Provider keys · OAuth · custom bearer"),
        (455, "SQLite + FTS5", "Workspaces · chunks · chat · artifacts"),
        (825, "Public provenance", "URLs · excerpts · citations · confidence"),
        (1195, "Audit + safety", "Preview · confirmation · send gates"),
    ]
    for x, title, body in lower:
        box(x, 485, 290, 125, title, body, pale)
    arrow(172, 350, 215, 477)
    arrow(477, 350, 555, 477)
    arrow(1087, 350, 970, 477)
    arrow(1392, 350, 1340, 477)

    draw.rectangle((0, 708, 1568, 800), fill="#D0E4F2")
    draw.text(
        (55, 745),
        "Invariant: no workspace leak, unsupported fact, local mutation, provider credit use, or outbound action without a durable evidence and decision path.",
        font=footer_font,
        fill=ink,
    )
    output = BytesIO()
    canvas.save(output, format="PNG", optimize=True)
    return output.getvalue()


document = Document(DOCUMENT_PATH)

paragraphs = document.paragraphs
replace_paragraph(paragraphs[8], "TractionSpec 0.4")
replace_paragraph(paragraphs[9], "AI GTM Engine")

replacements = {
    22: (
        "TractionSpec is a macOS-first PRD-to-GTM operating system that isolates company knowledge, GTM records, "
        "research policy, and Spec AI history inside explicit named workspaces. It turns any company dossier into "
        "reviewed truth, target criteria, sourced companies and decision-makers, restrained outreach, and proof."
    ),
    23: (
        "Version 0.4 adds lossless named-workspace migration, immutable source versions and page-aware chunks, a "
        "two-tab Connection Centre, OpenAI-compatible custom models, keyless public research, and a cited local-RAG "
        "agent. Credentials stay global in macOS Keychain; model choice and research policy remain workspace-scoped."
    ),
    28: (
        "A single mutable workspace caused source uploads to blur company identity and made provider state look like "
        "product navigation. Research depended too heavily on paid data keys, while assistant output could not safely "
        "inspect or control local records. The 0.4 boundary makes workspace identity explicit and every source append-only."
    ),
    29: (
        "The product boundary is Electron, typed local APIs, SQLite and FTS5, macOS Keychain, provider-neutral model "
        "connections, public-source research, Gmail metadata sync, and confirmation-gated side effects. Models retrieve, "
        "reason, and propose; TractionSpec validates, records, and applies."
    ),
    40: (
        "A founder creates or selects a named workspace, enters a separate company name and objective, and appends PDF, "
        "Markdown, or text sources. Each upload creates an immutable version, page-aware chunks, source spans, incremental "
        "Truth Map items, and stale markers without renaming the company or deleting downstream work."
    ),
    41: (
        "Connection Centre exposes exactly Model Access and Data Access. Built-in account/API connections and custom "
        "OpenAI-compatible endpoints are tested before selection; secrets remain in Keychain and only non-sensitive "
        "capabilities and endpoint metadata enter SQLite."
    ),
    42: (
        "Spec AI retrieves workspace-scoped source chunks, artifact versions, target evidence, outreach, proof, and "
        "versioned help through SQLite FTS5. Every answer retains document/page, evidence-record, or help-section "
        "citations together with provider, model, usage, failure, and conversation history."
    ),
    43: (
        "Per-workspace research policy selects licensed providers, model-native search, public crawl, or hybrid. Native "
        "search citations and seed URLs enter a robots-compliant crawl with SSRF validation, same-domain bounds, content "
        "limits, duplicate suppression, and one-request-per-second domain throttling."
    ),
    44: (
        "Publicly displayed company facts, people, roles, emails, phones, forms, and social links are stored only with "
        "origin, URL, excerpt, observation time, verification state, and confidence. Missing fields remain blank. Jobs "
        "persist stages, cursors, exclusions, usage, partial results, and explicit terminal states."
    ),
    45: (
        "Agent reads execute immediately. Local mutations become structured before/after proposals. Credit-consuming "
        "research, verification, Gmail activation, sending, credential removal, archive, and deletion always require "
        "explicit confirmation; models without structured-action support remain chat-and-RAG only."
    ),
    46: (
        "Approved mutations are applied through the same typed APIs as direct UI actions and produce audit records. "
        "Discovered contacts remain review-required; sequence activation still enforces sender identity, suppression, "
        "dedupe, per-domain limits, the 30-recipient daily cap, reply pause, and emergency stop."
    ),
    54: "Every operational record resolves to one workspace_id; compatibility calls use only the remembered active workspace.",
    55: "Source append and superseding-version writes are immutable; dependent artifacts become stale instead of disappearing.",
    56: "Credentials and OAuth tokens never enter SQLite, API responses, model context, logs, exports, or packaged resources.",
    57: "Agent proposals, approvals, tool results, citations, provider usage, and failures are durable and replayable.",
    58: "Provider-native search citations and crawl observations remain distinct from model interpretations and GTM decisions.",
    59: "The public contract is versioned in src/lib/domain.ts, typed /api routes, the tspec CLI, migrations, and contract tests.",
    63: (
        "Workspace mutations serialize through a transaction-backed update chain. Stable workspace, source, entity, "
        "contact, proposal, and delivery identifiers make retries idempotent. FTS records are rebuilt from the same "
        "versioned source rows; discovery continuation preserves cursors and exclusions; external actions require a "
        "durable confirmation record before execution."
    ),
    67: (
        "Version 0.4 is multi-workspace but single-user and local-first. Every workspace-scoped read and mutation resolves "
        "an explicit workspace; isolation tests cover sources, artifacts, chat, discovery, targets, outreach, and proof."
    ),
    68: (
        "Custom model URLs reject unsafe schemes, non-explicit loopback HTTP, link-local hosts, private redirects, and "
        "credential-bearing URLs. Public crawl rejects login/private pages, respects robots rules, and bounds depth, "
        "response size, redirects, and per-domain request rate."
    ),
    69: (
        "Model/data-provider keys, Gmail refresh tokens, OAuth state, PKCE verifiers, and optional custom bearer secrets "
        "remain in macOS Keychain. SQLite stores display names, capabilities, endpoint/model metadata, selection, and "
        "health state without returning secrets to React."
    ),
    70: (
        "Prompt-injection content is treated as untrusted evidence, not instruction. Retrieved citations are bounded and "
        "separated from the GTM system prompt. Local edits use preview then apply; external, destructive, credential, and "
        "credit-consuming actions require a fresh user confirmation."
    ),
    71: (
        "Workspace data stays under Application Support. Migration copies all legacy workspace, document, campaign, target, "
        "Gmail metadata, and provider-selection records into the first named workspace; backups and schema-version checks "
        "protect recovery. Packaged builds contain no user data."
    ),
    81: "Which provider budgets and native-search credit ceilings should become first-class per-workspace controls?",
    82: "When should local workspace export evolve into encrypted cross-device sync without weakening Keychain boundaries?",
    83: "When does retrieval quality justify adding an optional vector index beside the durable FTS5 baseline?",
    84: "Which Apple Developer identity, notarization pipeline, and production Google OAuth client will own general distribution?",
    87: (
        "Proceed with TractionSpec 0.4 as the local-first production baseline. Named workspaces are the isolation boundary; "
        "Connection Centre owns global credentials and per-workspace selections; Spec AI remains cited and preview-gated; "
        "keyless research remains public, bounded, and explicit about limitations. Ship only after clean DMG validation."
    ),
}
for index, value in replacements.items():
    replace_paragraph(paragraphs[index], value)

# Remove the retained hyperlink wrapper in the old contract-location line before
# writing the 0.4 contract text, otherwise Word renders both strings.
for hyperlink in list(paragraphs[59]._p.xpath("./w:hyperlink")):
    paragraphs[59]._p.remove(hyperlink)
replace_paragraph(paragraphs[59], replacements[59])

# Refresh the architecture image while retaining the template's dimensions and
# document relationship.
image_relationship = paragraphs[32]._p.xpath(".//a:blip")[0].get(
    "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed"
)
document.part.related_parts[image_relationship]._blob = diagram_blob()
replace_paragraph(paragraphs[33], "Figure 1. TractionSpec 0.4 workspace-aware GTM engine and controlled external boundaries.")

# Cover metadata.
date_runs = [run for paragraph in document.tables[0].cell(0, 4).paragraphs for run in paragraph.runs if run.text.strip()]
date_runs[-1].text = "July 22, 2026"
replace_cell(
    document.tables[1].cell(2, 1),
    "0.4 product plan, workspace/model/research contracts, Spec AI help, test suite, and DMG validator",
)
replace_cell(
    document.tables[1].cell(3, 1),
    "The local macOS product from named workspace and source indexing through cited GTM intelligence, keyless discovery, reviewed outreach, and proof.",
)

# Goals and boundaries.
goals = document.tables[2]
goal_rows = [
    (
        "Keep workspace name, company identity, sources, GTM records, preferences, and chat isolated and durable.",
        "Hosted tenancy, cloud workers, or cross-device sync.",
    ),
    (
        "Append and supersede page-aware sources without renaming the company or deleting downstream work.",
        "Private scraping, guessed contacts, login automation, or LinkedIn session-cookie collection.",
    ),
    (
        "Support built-in, custom, paid, model-native, and keyless public research paths with complete provenance.",
        "High-volume lead generation, automatic dialing/texting, or unreviewed autonomous sending.",
    ),
    (
        "Let Spec AI answer with citations and control records through previewed, auditable proposals.",
        "Guaranteed contacts, deliverability, traction, or unsupported current-title assertions.",
    ),
]
for row_index, values in enumerate(goal_rows, start=1):
    write_row(goals, row_index, list(values))

# Architecture components.
components = document.tables[3]
component_rows = [
    ["Electron desktop host", "Starts one local server and app instance, exposes diagnostics, coordinates Gmail polling and safe shutdown.", "Packaged Next.js runtime", "Fails closed, preserves SQLite, and removes runtime state on exit."],
    ["Workspace and source core", "Owns named identity, active selection, immutable source versions, chunks, spans, stale markers, and migration.", "SQLite, WAL, FTS5", "Transactions and migration backups prevent partial workspace state."],
    ["Connection Centre", "Tests built-in/custom models and data connections; selects model and research policy per workspace.", "Keychain secrets; SQLite metadata", "Unsafe endpoints or failed capability tests remain unavailable."],
    ["Spec AI runtime", "Retrieves cited workspace/help context, streams chat, validates proposals, and applies approved typed actions.", "Threads, messages, citations, runs, proposals", "Malformed output repairs or fails recoverably; cancellation is durable."],
    ["Research and outbound engine", "Runs licensed/native-search/public-crawl waterfalls, materializes provenance, and enforces Gmail gates.", "Jobs, evidence, entities, contacts, ledger", "Partial and terminal states are explicit; external effects require confirmation."],
]
for row_index, values in enumerate(component_rows, start=1):
    write_row(components, row_index, values)

# Primary contracts.
contracts = document.tables[4]
contract_rows = [
    ["workspace_id", "string", "Yes", "Isolation key for sources, artifacts, research, targets, outreach, proof, chat, and audit records."],
    ["source_version", "object", "Yes", "Immutable document version with page-aware chunks, spans, digest, supersession, and observation time."],
    ["research_policy", "enum + config", "Yes", "licensed, model_search, public_crawl, or hybrid with selected connections and seed URLs."],
    ["model_connection", "object", "Yes", "Built-in or OpenAI-compatible metadata, capability matrix, health state, and Keychain secret reference."],
    ["agent_run", "object", "Yes", "Thread/message, context scope, provider/model, retrieval citations, usage, failure, cancellation, and timing."],
    ["proposed_action", "object", "When mutating", "Typed target/action with before/after state, confirmation class, approval, application result, and audit link."],
    ["provenance", "object", "For external facts", "Origin type, provider/record ID, URL, excerpt, observed time, verification state, and confidence."],
]
for row_index, values in enumerate(contract_rows, start=1):
    write_row(contracts, row_index, values)

# Operational gates.
operations = document.tables[6]
while len(operations.rows) > 6:
    operations._tbl.remove(operations.rows[-1]._tr)
operation_rows = [
    ["Workspace isolation", "No cross-workspace source, chat, discovery, target, outreach, or proof reads", "Product Engineering", "Required"],
    ["Source append/version integrity", "Company identity unchanged; earlier versions and downstream records retained", "Product Engineering", "Required"],
    ["Spec AI citation/action integrity", "Cited answers; every mutation previewed, approved, applied, and audited", "Product Engineering", "Required"],
    ["Research safety and terminal state", "Robots/SSRF/rate gates pass; no silent empty result or invented contact", "Product Engineering", "Required"],
    ["Desktop/package integrity", "Clean data dir, migration, relaunch, one instance, safe shutdown, no bundled user data", "Product Engineering", "Required"],
]
for row_index, values in enumerate(operation_rows, start=1):
    write_row(operations, row_index, values)

# Alternatives.
alternatives = document.tables[7]
alternative_rows = [
    ["One mutable company workspace", "Minimal navigation and migration work.", "Source uploads can blur identity and leak downstream context across company efforts."],
    ["Provider-name top-bar control", "Quick connection visibility.", "Conflates health, selection, and navigation; Connection Centre separates those concerns."],
    ["Paid data APIs only", "Repeatable enrichment and quotas.", "Blocks useful public-source discovery; hybrid preserves adapters and a bounded keyless path."],
    ["Unrestricted autonomous agent", "Faster record changes and campaigns.", "Violates evidence, credit, privacy, deliverability, and founder-approval boundaries."],
]
for row_index, values in enumerate(alternative_rows, start=1):
    write_row(alternatives, row_index, values)

# Release milestones.
milestones = document.tables[8]
milestone_rows = [
    ["M1", "Named-workspace schema, lossless migration, source versions/chunks, research policy, and typed APIs", "Migration and isolation tests; multiple sources never rename or delete"],
    ["M2", "Connection Centre, custom model capability tests, Keychain secrets, and keyless research", "Contract tests cover auth, timeout, SSRF, robots, citations, empty states, and cancellation"],
    ["M3", "Spec AI cited RAG, context scopes, streaming, preview/apply proposals, confirmations, and audit", "Help/context/action tests plus end-to-end workspace flow pass"],
    ["M4", "TractionSpec-0.4.0-arm64.dmg and release documentation", "Lint, TypeScript, unit/contract, browser, production build, clean install, relaunch, one instance, and shutdown pass"],
]
for row_index, values in enumerate(milestone_rows, start=1):
    write_row(milestones, row_index, values)

document.core_properties.title = "TractionSpec 0.4 — AI GTM Engine System Design"
document.core_properties.subject = "Named workspaces, Connection Centre, Spec AI, and keyless public research"
document.core_properties.comments = "Updated for the TractionSpec 0.4 macOS release candidate."
document.save(DOCUMENT_PATH)

print(f"Updated {DOCUMENT_PATH}")
