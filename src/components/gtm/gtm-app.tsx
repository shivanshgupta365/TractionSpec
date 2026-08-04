"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  BookOpen,
  Bot,
  Building2,
  Check,
  ChevronDown,
  CircleStop,
  Command,
  Database,
  FilePlus2,
  Filter,
  FlaskConical,
  Gauge,
  LoaderCircle,
  Mail,
  Menu,
  MoreHorizontal,
  Pause,
  Play,
  PlugZap,
  Radar,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Target,
  UserRoundSearch,
  Users,
  X,
} from "lucide-react";
import type {
  Account,
  ArtifactKind,
  DiscoveryJob,
  DiscoveryStage,
  ProviderName,
  ResearchPolicy,
  TargetMode,
  TruthStatus,
  WorkspaceState,
} from "@/lib/domain";
import { discoveryTerminalNotice } from "@/lib/discovery-status";
import {
  getMarketSpecDetailCounts,
  getTargetEmptyState,
  getTargetPageRange,
} from "@/lib/workspace-ux";
import { ConnectionCenter, type DataConnectionMap } from "./connection-center";
import { SourceLibrary } from "./source-library";
import { SpecAiWorkspace } from "./spec-ai-workspace";
import { WorkspaceSwitcher } from "./workspace-switcher";

type WorkspaceId =
  | "command"
  | "knowledge"
  | "discover"
  | "targets"
  | "outreach"
  | "proof"
  | "spec_ai";
type TargetRow = {
  type: "company" | "person";
  id: string;
  accountId?: string;
  personId?: string;
  name: string;
  domain?: string;
  company?: string;
  role?: string;
  stage: string;
  owner?: string;
  score: number;
  grade: "S" | "A" | "B" | "C";
  evidenceCoverage: number;
  scoreComponents?: Record<string, number>;
  scoreExplanation?: string;
  evidenceIds: string[];
  contactCount: number;
  verifiedContactCount: number;
  reviewStatus: string;
  whyNow?: string;
  profileUrl?: string;
};
type TargetResponse = {
  targets: TargetRow[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  facets: { companies: number; people: number; contacts: number };
};
type ModelConnectionState = {
  connections: Record<
    "openai" | "anthropic" | "gemini",
    { connected: boolean; keyHint?: string }
  >;
  cliConnections: Array<{
    provider: Extract<ProviderName, "codex_cli" | "claude_cli" | "gemini_cli">;
    label: string;
    authenticated: boolean;
  }>;
  customConnections: Array<{
    id: string;
    displayName: string;
    modelId: string;
    live?: boolean;
  }>;
};

const navigation: Array<{
  id: WorkspaceId;
  label: string;
  icon: typeof Command;
}> = [
  { id: "command", label: "Command", icon: Command },
  { id: "knowledge", label: "Knowledge", icon: BookOpen },
  { id: "discover", label: "Discover", icon: Radar },
  { id: "targets", label: "Targets", icon: Target },
  { id: "outreach", label: "Outreach", icon: Send },
  { id: "proof", label: "Proof", icon: FlaskConical },
  { id: "spec_ai", label: "Spec AI", icon: Bot },
];
const stageOrder: DiscoveryStage[] = [
  "plan_queries",
  "discover_companies",
  "retrieve_signals",
  "find_people",
  "enrich_contacts",
  "verify_emails",
  "calculate_scores",
  "complete",
];
const terminalStatuses = new Set([
  "complete",
  "partial",
  "failed",
  "cancelled",
  "exhausted",
  "quota_blocked",
  "rate_limited",
]);

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="eyebrow">{children}</p>;
}
function Button({
  children,
  tone = "primary",
  disabled,
  onClick,
  type = "button",
}: {
  children: React.ReactNode;
  tone?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      className={`button ${tone}`}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
function Status({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "live" | "warning" | "danger" | "neutral";
}) {
  return <span className={`status ${tone}`}>{children}</span>;
}
function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string | number;
  detail: string;
}) {
  return (
    <article className="metric">
      <Eyebrow>{label}</Eyebrow>
      <strong>{value}</strong>
      <span>{detail}</span>
    </article>
  );
}
function EmptyState({
  title,
  detail,
  action,
}: {
  title: string;
  detail: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <Database size={24} />
      <h3>{title}</h3>
      <p>{detail}</p>
      {action}
    </div>
  );
}

async function api<T = Record<string, unknown>>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData
        ? {}
        : { "content-type": "application/json" }),
      ...init?.headers,
    },
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(payload.error ?? "The operation could not be completed.");
  return payload as T;
}

export function GtmApp({
  initialWorkspace,
}: {
  initialWorkspace: WorkspaceState;
}) {
  const reduceMotion = useReducedMotion();
  const uploadRef = useRef<HTMLInputElement>(null);
  const pendingDiscoveryNoticeJobId = useRef<string | null>(null);
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [active, setActive] = useState<WorkspaceId>("command");
  const [lastContextTab, setLastContextTab] =
    useState<Exclude<WorkspaceId, "spec_ai">>("command");
  const [mobileNav, setMobileNav] = useState(false);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [dataConnections, setDataConnections] =
    useState<DataConnectionMap | null>(null);
  const [modelConnections, setModelConnections] =
    useState<ModelConnectionState | null>(null);
  const [researchPolicy, setResearchPolicy] = useState<ResearchPolicy | null>(null);
  const [campaignId, setCampaignId] = useState(
    initialWorkspace.campaigns[0]?.id ?? "",
  );
  const [jobs, setJobs] = useState<DiscoveryJob[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    tone: "ok" | "error";
    text: string;
  } | null>(null);
  const [targets, setTargets] = useState<TargetResponse>({
    targets: [],
    pagination: { page: 1, pageSize: 25, total: 0, totalPages: 1 },
    facets: { companies: 0, people: 0, contacts: 0 },
  });
  const [targetType, setTargetType] = useState<"companies" | "people" | "both">(
    "both",
  );
  const [targetQuery, setTargetQuery] = useState("");
  const [targetGrade, setTargetGrade] = useState("");
  const [selectedTarget, setSelectedTarget] = useState<TargetRow | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [knowledgeTab, setKnowledgeTab] = useState<
    "truth" | "wedge" | "icp" | "buyers" | "offer" | "versions"
  >("truth");
  const [editingTruth, setEditingTruth] = useState<string | null>(null);
  const [truthDraft, setTruthDraft] = useState("");
  const selectedCampaign =
    workspace.campaigns.find((item) => item.id === campaignId) ??
    workspace.campaigns[0];
  const selectedCriteria = workspace.targetCriteria.find(
    (item) => item.campaignId === selectedCampaign?.id,
  );
  const currentJob =
    jobs.find((item) => item.campaignId === selectedCampaign?.id) ?? jobs[0];
  const liveConnections = dataConnections
    ? Object.values(dataConnections).filter((item) => item.live)
    : [];
  const selectedCustomConnection = modelConnections?.customConnections.find(
    (item) => item.id === workspace.selectedModelConnectionId && item.live,
  );
  const activeModelConnection = selectedCustomConnection
    ? { label: selectedCustomConnection.displayName, authenticated: true }
    : workspace.selectedProvider.endsWith("_cli")
      ? modelConnections?.cliConnections.find(
          (item) =>
            item.provider === workspace.selectedProvider && item.authenticated,
        )
      : modelConnections?.connections[
            workspace.selectedProvider as "openai" | "anthropic" | "gemini"
          ]?.connected
        ? { label: `${workspace.selectedProvider} API`, authenticated: true }
        : undefined;
  const selectedApiCanAttemptSearch = Boolean(
    activeModelConnection &&
      !workspace.selectedModelConnectionId &&
      ["openai", "anthropic", "gemini"].includes(workspace.selectedProvider),
  );
  const researchAccessLabel = researchPolicy?.mode === "licensed"
    ? liveConnections.length ? `Data ${liveConnections.length} live` : "Data setup"
    : researchPolicy?.mode === "public_crawl"
      ? researchPolicy.seedUrls.length ? `Crawl ${researchPolicy.seedUrls.length} seeds` : "Crawl setup"
      : liveConnections.length
        ? `Data ${liveConnections.length} live`
        : researchPolicy?.seedUrls.length
          ? `Crawl ${researchPolicy.seedUrls.length} seeds`
          : selectedApiCanAttemptSearch
            ? "Search test pending"
            : "Research setup";
  const connectionAccessLive = Boolean(activeModelConnection || liveConnections.length || researchPolicy?.seedUrls.length);

  async function refreshWorkspace() {
    const result = await api<{ workspace: WorkspaceState }>(
      `/api/workspaces/${workspace.id}`,
    );
    setWorkspace(result.workspace);
    if (!campaignId && result.workspace.campaigns[0])
      setCampaignId(result.workspace.campaigns[0].id);
  }
  async function refreshJobs() {
    const params = new URLSearchParams({ workspaceId: workspace.id });
    if (selectedCampaign) params.set("campaignId", selectedCampaign.id);
    const result = await api<{ jobs: DiscoveryJob[] }>(
      `/api/discovery/jobs?${params}`,
    );
    setJobs(result.jobs);
  }
  async function refreshTargets(
    page = 1,
    filters?: {
      type: "companies" | "people" | "both";
      query: string;
      grade: string;
    },
  ) {
    const nextType = filters?.type ?? targetType;
    const nextQuery = filters?.query ?? targetQuery;
    const nextGrade = filters?.grade ?? targetGrade;
    const params = new URLSearchParams({
      page: String(page),
      pageSize: "25",
      type: nextType,
      workspaceId: workspace.id,
    });
    if (selectedCampaign) params.set("campaignId", selectedCampaign.id);
    if (nextQuery) params.set("q", nextQuery);
    if (nextGrade) params.set("grade", nextGrade);
    const result = await api<TargetResponse>(`/api/targets?${params}`);
    setTargets(result);
  }
  async function loadConnections() {
    const result = await api<{ connections: DataConnectionMap }>(
      "/api/data-connections",
    );
    setDataConnections(result.connections);
  }
  async function loadModelConnections() {
    const [builtIn, custom] = await Promise.all([
      api<Omit<ModelConnectionState, "customConnections">>("/api/providers"),
      api<{ connections: ModelConnectionState["customConnections"] }>(
        "/api/model-connections/custom",
      ),
    ]);
    setModelConnections({ ...builtIn, customConnections: custom.connections });
  }
  async function loadResearchPolicy() {
    const result = await api<{ policy: ResearchPolicy }>(`/api/workspaces/${workspace.id}/research-policy`);
    setResearchPolicy(result.policy);
  }
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void Promise.all([
        refreshJobs(),
        refreshTargets(),
        loadConnections(),
        loadModelConnections(),
        loadResearchPolicy(),
      ]).catch((error) => setNotice({ tone: "error", text: error.message }));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshJobs().catch(() => undefined);
      void refreshTargets().catch(() => undefined);
      void loadResearchPolicy().catch(() => undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [workspace.id, campaignId, targetType, targetGrade]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!currentJob || terminalStatuses.has(currentJob.status)) return;
    const timer = window.setInterval(() => {
      void api<{ job: DiscoveryJob }>(`/api/discovery/jobs/${currentJob.id}`)
        .then(async ({ job }) => {
          setJobs((items) => [
            job,
            ...items.filter((item) => item.id !== job.id),
          ]);
          if (terminalStatuses.has(job.status)) {
            if (pendingDiscoveryNoticeJobId.current === job.id) {
              const terminalNotice = discoveryTerminalNotice(job);
              if (terminalNotice) setNotice(terminalNotice);
              pendingDiscoveryNoticeJobId.current = null;
            }
            await Promise.all([refreshWorkspace(), refreshTargets()]);
          }
        })
        .catch((error) => setNotice({ tone: "error", text: error.message }));
    }, 900);
    return () => window.clearInterval(timer);
  }, [currentJob?.id, currentJob?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (active !== "spec_ai") setLastContextTab(active);
      else
        window.sessionStorage.setItem(
          "tractionspec.spec-ai-context-tab",
          lastContextTab,
        );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [active, lastContextTab]);

  async function run(
    label: string,
    task: () => Promise<void>,
    success?: string,
  ) {
    try {
      setBusy(label);
      setNotice(null);
      await task();
      if (success) setNotice({ tone: "ok", text: success });
    } catch (error) {
      setNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "Something went wrong.",
      });
    } finally {
      setBusy(null);
    }
  }
  function navigateWorkspace(id: WorkspaceId) {
    setNotice(null);
    if (id !== "discover") pendingDiscoveryNoticeJobId.current = null;
    setActive(id);
    if (id !== "spec_ai") setLastContextTab(id);
    setMobileNav(false);
  }
  async function patchWorkspace(values: Partial<WorkspaceState>) {
    const result = await api<{ workspace: WorkspaceState }>(
      `/api/workspaces/${workspace.id}`,
      { method: "PATCH", body: JSON.stringify(values) },
    );
    setWorkspace(result.workspace);
  }
  async function upload(file?: File) {
    if (!file) return;
    await run(
      "upload",
      async () => {
        const form = new FormData();
        form.append("file", file);
        const result = await api<{ workspace: WorkspaceState }>(
          `/api/workspaces/${workspace.id}/sources`,
          { method: "POST", body: form },
        );
        setWorkspace(result.workspace);
      },
      `${file.name} was appended to ${workspace.workspaceName}. Existing sources and GTM work were preserved.`,
    );
  }
  async function startDiscovery(researchInput?: { seedUrls: string[]; querySeeds: string[] }) {
    if (!selectedCampaign) {
      navigateWorkspace("discover");
      setNotice({
        tone: "error",
        text: "Create a campaign and target criteria first.",
      });
      return;
    }
    await run(
      "discover",
      async () => {
        const result = await api<{ job: DiscoveryJob }>("/api/discovery/jobs", {
          method: "POST",
          body: JSON.stringify({
            workspaceId: workspace.id,
            campaignId: selectedCampaign.id,
            targetMode: selectedCampaign.targetMode,
            limit: 25,
            seedUrls: researchInput?.seedUrls ?? [],
            querySeeds: researchInput?.querySeeds ?? [],
          }),
        });
        pendingDiscoveryNoticeJobId.current = result.job.id;
        setJobs((items) => [result.job, ...items]);
        navigateWorkspace("discover");
      },
      "Discovery queued. Results will materialize as each stage completes.",
    );
  }
  async function findMore(researchInput?: { seedUrls: string[]; querySeeds: string[] }) {
    if (!currentJob) return;
    await run(
      "more",
      async () => {
        const result = await api<{ job: DiscoveryJob }>(
          `/api/discovery/jobs/${currentJob.id}/more`,
          { method: "POST", body: JSON.stringify({ limit: 25, seedUrls: researchInput?.seedUrls ?? [], querySeeds: researchInput?.querySeeds ?? [] }) },
        );
        pendingDiscoveryNoticeJobId.current = result.job.id;
        setJobs((items) => [result.job, ...items]);
      },
      "Continuation queued with prior fingerprints excluded.",
    );
  }
  async function cancelDiscovery() {
    if (!currentJob) return;
    await run(
      "cancel",
      async () => {
        const result = await api<{ job: DiscoveryJob }>(
          `/api/discovery/jobs/${currentJob.id}/cancel`,
          { method: "POST" },
        );
        setJobs((items) => [
          result.job,
          ...items.filter((item) => item.id !== result.job.id),
        ]);
      },
      "Cancellation requested.",
    );
  }
  async function reviewTargets(
    action: "qualify" | "hold" | "reject" | "assign",
    owner?: string,
  ) {
    if (!selectedIds.size) return;
    await run(
      "review",
      async () => {
        await api("/api/targets/review", {
          method: "POST",
          body: JSON.stringify({ workspaceId: workspace.id, ids: [...selectedIds], action, owner }),
        });
        setSelectedIds(new Set());
        await Promise.all([refreshWorkspace(), refreshTargets()]);
      },
      `${selectedIds.size} targets updated.`,
    );
  }

  const transition = reduceMotion
    ? { duration: 0 }
    : {
        duration: 0.32,
        ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
      };
  return (
    <main className="gtm-shell">
      <input
        ref={uploadRef}
        type="file"
        accept=".pdf,.md,.txt,application/pdf,text/plain,text/markdown"
        className="hidden"
        onChange={(event) => {
          void upload(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }}
      />
      <aside className={`gtm-sidebar ${mobileNav ? "open" : ""}`}>
        <div className="brand-lockup">
          <div className="brand-mark">T</div>
          <div>
            <strong>TractionSpec</strong>
            <span>AI GTM ENGINE</span>
          </div>
          <button
            className="icon-button mobile-only"
            onClick={() => setMobileNav(false)}
          >
            <X size={18} />
          </button>
        </div>
        <WorkspaceSwitcher
          workspace={workspace}
          onWorkspaceChange={(next) => {
            setWorkspace(next);
            setCampaignId(next.campaigns[0]?.id ?? "");
            setJobs([]);
            setSelectedTarget(null);
            setSelectedIds(new Set());
            setNotice(null);
            pendingDiscoveryNoticeJobId.current = null;
            setActive("command");
            setLastContextTab("command");
          }}
          onNotice={setNotice}
        />
        <nav>
          {navigation.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              className={active === id ? "active" : ""}
              onClick={() => navigateWorkspace(id)}
            >
              <Icon size={17} />
              <span>{label}</span>
              {id === "discover" &&
                currentJob &&
                !terminalStatuses.has(currentJob.status) && <i />}
            </button>
          ))}
        </nav>
        <div className="sidebar-spacer" />
        <div className="sidebar-connections">
          <Eyebrow>Access</Eyebrow>
          <button
            className={`connection-centre-button ${connectionAccessLive ? "live" : ""}`}
            onClick={() => setConnectionsOpen(true)}
            title={`Model ${activeModelConnection ? "live" : "not connected"}. ${researchAccessLabel}.`}
          >
            <PlugZap size={14} />
            <span className="connection-centre-copy">
              <strong>Connection Centre</strong>
              <small>Model {activeModelConnection ? "live" : "off"} · {researchAccessLabel}</small>
            </span>
          </button>
        </div>
        <button
          className={`emergency-stop ${workspace.outboundStopped ? "stopped" : ""}`}
          onClick={() =>
            void run(
              "stop",
              async () =>
                patchWorkspace({ outboundStopped: !workspace.outboundStopped }),
              workspace.outboundStopped
                ? "Outbound controls resumed."
                : "Global outbound stop is active.",
            )
          }
        >
          <CircleStop size={16} />{" "}
          {workspace.outboundStopped ? "Outbound stopped" : "Emergency stop"}
        </button>
      </aside>
      <section className="gtm-main">
        <header className="gtm-topbar">
          <button
            className="icon-button mobile-only"
            onClick={() => setMobileNav(true)}
          >
            <Menu size={19} />
          </button>
          <div>
            <Eyebrow>{active.replace("_", " ")}</Eyebrow>
            <strong>
              {workspace.workspaceName} · {workspace.companyName}
            </strong>
          </div>
          <div className="topbar-actions">
            <button
              className={`connection-summary ${connectionAccessLive ? "live" : ""}`}
              onClick={() => setConnectionsOpen(true)}
              title={`Model ${activeModelConnection ? "live" : "not connected"}. ${researchAccessLabel}.`}
            >
              <span className="connection-dot" />
              <PlugZap size={14} />
              <span className="connection-summary-copy">
                <strong>Connection Centre</strong>
                <small>Model {activeModelConnection ? "live" : "off"} · {researchAccessLabel}</small>
              </span>
            </button>
            <Status tone={workspace.outboundStopped ? "danger" : "live"}>
              {workspace.outboundStopped ? "Outbound stopped" : "Evidence mode"}
            </Status>
          </div>
        </header>
        <div className="gtm-content">
          {notice && (
            <div className={`notice ${notice.tone}`}>
              <span>{notice.text}</span>
              <button onClick={() => setNotice(null)}>
                <X size={14} />
              </button>
            </div>
          )}
          <AnimatePresence mode="wait">
            <motion.div
              key={active}
              initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: reduceMotion ? 0 : -4 }}
              transition={transition}
            >
              {active === "command" && (
                <CommandWorkspace
                  workspace={workspace}
                  campaign={selectedCampaign}
                  job={currentJob}
                  onUpload={() => {
                    navigateWorkspace("knowledge");
                    uploadRef.current?.click();
                  }}
                  onDiscover={startDiscovery}
                  onOpen={navigateWorkspace}
                  busy={busy}
                />
              )}
              {active === "knowledge" && (
                <KnowledgeWorkspace
                  workspace={workspace}
                  setWorkspace={setWorkspace}
                  tab={knowledgeTab}
                  setTab={setKnowledgeTab}
                  editingTruth={editingTruth}
                  truthDraft={truthDraft}
                  setTruthDraft={setTruthDraft}
                  onEditTruth={setEditingTruth}
                  onUpload={() => uploadRef.current?.click()}
                  onRun={run}
                  onRefresh={refreshWorkspace}
                  onNotice={setNotice}
                  busy={busy}
                />
              )}
              {active === "discover" && (
                <DiscoverWorkspace
                  workspace={workspace}
                  setWorkspace={setWorkspace}
                  campaign={selectedCampaign}
                  criteria={selectedCriteria}
                  campaignId={campaignId}
                  setCampaignId={setCampaignId}
                  job={currentJob}
                  connections={dataConnections}
                  onOpenConnections={() => setConnectionsOpen(true)}
                  onStart={startDiscovery}
                  onMore={findMore}
                  onCancel={cancelDiscovery}
                  onRun={run}
                  onRefresh={refreshWorkspace}
                  busy={busy}
                />
              )}
              {active === "targets" && (
                <TargetsWorkspace
                  data={targets}
                  selected={selectedTarget}
                  setSelected={setSelectedTarget}
                  selectedIds={selectedIds}
                  setSelectedIds={setSelectedIds}
                  type={targetType}
                  setType={setTargetType}
                  query={targetQuery}
                  setQuery={setTargetQuery}
                  grade={targetGrade}
                  setGrade={setTargetGrade}
                  onSearch={(page, filters) => refreshTargets(page, filters)}
                  onOpenDiscover={() => setActive("discover")}
                  onReview={reviewTargets}
                  onRun={run}
                  onRefresh={async () => {
                    await Promise.all([refreshWorkspace(), refreshTargets()]);
                  }}
                  workspace={workspace}
                />
              )}
              {active === "outreach" && (
                <OutreachWorkspace
                  workspace={workspace}
                  campaign={selectedCampaign}
                  onRun={run}
                  onRefresh={refreshWorkspace}
                />
              )}
              {active === "proof" && (
                <ProofWorkspace
                  workspace={workspace}
                  campaign={selectedCampaign}
                  onRun={run}
                  onRefresh={refreshWorkspace}
                  onOpenDiscover={() => setActive("discover")}
                />
              )}
              {active === "spec_ai" && (
                <SpecAiWorkspace
                  workspace={workspace}
                  currentTab={lastContextTab}
                  selection={
                    selectedTarget
                      ? {
                          type: selectedTarget.type,
                          id: selectedTarget.id,
                          label: selectedTarget.name,
                        }
                      : undefined
                  }
                  onWorkspaceChange={setWorkspace}
                  onNotice={setNotice}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </section>
      {connectionsOpen && (
        <ConnectionCenter
          workspaceId={workspace.id}
          onClose={() => {
            setConnectionsOpen(false);
            void Promise.all([loadConnections(), loadModelConnections(), loadResearchPolicy()]).catch((error) => setNotice({ tone: "error", text: error.message }));
          }}
          onDataChange={setDataConnections}
          onModelChange={(connection) =>
            void run(
              "model",
              async () => {
                await patchWorkspace({
                  selectedProvider: connection.provider,
                  selectedModel:
                    connection.modelId ??
                    (connection.provider.endsWith("_cli")
                      ? "default"
                      : workspace.selectedModel),
                  selectedModelConnectionId: connection.customConnectionId,
                });
                await loadModelConnections();
              },
              `${connection.label} selected for ${workspace.workspaceName}.`,
            )
          }
        />
      )}
    </main>
  );
}

function CommandWorkspace({
  workspace,
  campaign,
  job,
  onUpload,
  onDiscover,
  onOpen,
  busy,
}: {
  workspace: WorkspaceState;
  campaign?: WorkspaceState["campaigns"][number];
  job?: DiscoveryJob;
  onUpload: () => void;
  onDiscover: () => void;
  onOpen: (id: WorkspaceId) => void;
  busy: string | null;
}) {
  const replies = workspace.deliveryEvents.filter(
    (item) => item.type === "reply",
  ).length;
  const activeSequences = workspace.sequences.filter(
    (item) => item.status === "active",
  ).length;
  const proofDone = workspace.tasks.length
    ? Math.round(
        (workspace.tasks.filter((item) => item.status === "complete").length /
          workspace.tasks.length) *
          100,
      )
    : 0;
  return (
    <div className="workspace-stack">
      <section className="command-hero">
        <Eyebrow>Founder command surface</Eyebrow>
        <h1>What are you trying to prove?</h1>
        <p>{workspace.objective}</p>
        <div>
          <Button
            onClick={workspace.documents.length ? onDiscover : onUpload}
            disabled={busy !== null}
          >
            {busy ? (
              <LoaderCircle size={16} className="animate-spin" />
            ) : (
              <Sparkles size={16} />
            )}
            {workspace.documents.length
              ? campaign
                ? "Run target discovery"
                : "Create target campaign"
              : "Upload Company Spec"}
          </Button>
          <Button
            tone="ghost"
            onClick={() =>
              onOpen(workspace.documents.length ? "knowledge" : "command")
            }
          >
            Review product truth <ArrowRight size={15} />
          </Button>
        </div>
      </section>
      <section className="metric-grid">
        <Metric
          label="Company truth"
          value={workspace.truthItems.length}
          detail={`${workspace.truthItems.filter((item) => !item.needsReview).length} reviewed statements`}
        />
        <Metric
          label="Targets"
          value={workspace.accounts.length + workspace.people.length}
          detail={`${workspace.contactChannels.length} reachable channels`}
        />
        <Metric
          label="Active outreach"
          value={activeSequences}
          detail={`${replies} replies captured`}
        />
        <Metric
          label="Proof progress"
          value={`${proofDone}%`}
          detail="explicit milestones completed"
        />
      </section>
      <section className="command-grid">
        <article className="panel">
          <div className="panel-heading">
            <div>
              <Eyebrow>Active campaign</Eyebrow>
              <h2>{campaign?.name ?? "No campaign yet"}</h2>
            </div>
            <Button tone="secondary" onClick={() => onOpen("discover")}>
              {campaign ? "Open discover" : "Create campaign"}
            </Button>
          </div>
          {campaign ? (
            <div className="decision-list">
              <div>
                <span>Goal</span>
                <strong>{campaign.goal}</strong>
              </div>
              <div>
                <span>Target mode</span>
                <strong>{campaign.targetMode}</strong>
              </div>
              <div>
                <span>Status</span>
                <Status
                  tone={campaign.status === "active" ? "live" : "neutral"}
                >
                  {campaign.status}
                </Status>
              </div>
            </div>
          ) : (
            <p className="panel-copy">
              Turn the reviewed Company Spec into target criteria before
              spending provider credits.
            </p>
          )}
        </article>
        <article className="panel">
          <div className="panel-heading">
            <div>
              <Eyebrow>Discovery queue</Eyebrow>
              <h2>
                {job ? `${job.stage.replaceAll("_", " ")}` : "No durable job"}
              </h2>
            </div>
            {job && (
              <Status
                tone={
                  terminalStatuses.has(job.status)
                    ? job.status === "complete"
                      ? "live"
                      : "warning"
                    : "neutral"
                }
              >
                {job.status}
              </Status>
            )}
          </div>
          {job ? (
            <>
              <div className="progress-track">
                <span
                  style={{
                    width: `${Math.max(6, ((stageOrder.indexOf(job.stage) + 1) / stageOrder.length) * 100)}%`,
                  }}
                />
              </div>
              <div className="mini-stats">
                <span>{job.counts.companies} companies</span>
                <span>{job.counts.people} people</span>
                <span>{job.counts.contacts} contacts</span>
              </div>
            </>
          ) : (
            <p className="panel-copy">
              Jobs survive refresh and app relaunch. Each stage exposes its own
              progress and error state.
            </p>
          )}
        </article>
        <article className="panel wide">
          <div className="panel-heading">
            <div>
              <Eyebrow>Next actions</Eyebrow>
              <h2>Advance evidence, not activity.</h2>
            </div>
          </div>
          <div className="action-rows">
            {[
              [
                "Review product truth",
                workspace.truthItems.filter((item) => item.needsReview).length,
                "knowledge",
              ],
              [
                "Review discovered contacts",
                workspace.contactChannels.filter(
                  (item) => item.reviewStatus === "review_required",
                ).length,
                "outreach",
              ],
              [
                "Review target scores",
                workspace.accounts.filter((item) => item.stage === "candidate")
                  .length,
                "targets",
              ],
              [
                "Close proof tasks",
                workspace.tasks.filter((item) => item.status !== "complete")
                  .length,
                "proof",
              ],
            ].map(([label, count, id]) => (
              <button
                key={String(label)}
                onClick={() => onOpen(id as WorkspaceId)}
              >
                <span>{label}</span>
                <strong>{count}</strong>
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
        </article>
      </section>
    </div>
  );
}

function KnowledgeWorkspace({
  workspace,
  setWorkspace,
  tab,
  setTab,
  editingTruth,
  truthDraft,
  setTruthDraft,
  onEditTruth,
  onUpload,
  onRun,
  onRefresh,
  onNotice,
  busy,
}: {
  workspace: WorkspaceState;
  setWorkspace: (value: WorkspaceState) => void;
  tab: "truth" | "wedge" | "icp" | "buyers" | "offer" | "versions";
  setTab: (
    value: "truth" | "wedge" | "icp" | "buyers" | "offer" | "versions",
  ) => void;
  editingTruth: string | null;
  truthDraft: string;
  setTruthDraft: (value: string) => void;
  onEditTruth: (value: string | null) => void;
  onUpload: () => void;
  onRun: (
    label: string,
    task: () => Promise<void>,
    success?: string,
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
  onNotice: (notice: { tone: "ok" | "error"; text: string }) => void;
  busy: string | null;
}) {
  const spec = workspace.marketSpec;
  const tabs = [
    ["truth", "Truth Map"],
    ["wedge", "Wedge"],
    ["icp", "ICP"],
    ["buyers", "Buyer Map"],
    ["offer", "Partner Offer"],
    ["versions", "Versions"],
  ] as const;
  async function build() {
    await onRun(
      "build",
      async () => {
        const result = await api<{ workspace: WorkspaceState }>("/api/build", {
          method: "POST",
          body: JSON.stringify({
            workspaceId: workspace.id,
            provider: workspace.selectedProvider,
            model: workspace.selectedModel,
          }),
        });
        setWorkspace(result.workspace);
      },
      "Market Spec rebuilt as editable, versioned decisions.",
    );
  }
  async function saveTruth(
    id: string,
    input: {
      statement?: string;
      status?: TruthStatus;
      review?: "accept" | "reject";
    },
  ) {
    await onRun(
      "truth",
      async () => {
        await api("/api/artifacts", {
          method: "PATCH",
          body: JSON.stringify({ workspaceId: workspace.id, truthId: id, ...input }),
        });
        await onRefresh();
      },
      "Truth review persisted with a new artifact version.",
    );
    onEditTruth(null);
  }
  return (
    <div className="workspace-stack">
      <header className="workspace-header">
        <div>
          <Eyebrow>Knowledge</Eyebrow>
          <h1>Build the market motion from reviewed product truth.</h1>
          <p>
            Every decision remains editable, versioned, and linked back to
            source spans.
          </p>
        </div>
        <div>
          <Button tone="secondary" onClick={onUpload}>
            <FilePlus2 size={15} /> Add source
          </Button>
          <Button
            onClick={build}
            disabled={!workspace.documents.length || busy !== null}
          >
            {busy === "build" ? (
              <LoaderCircle className="animate-spin" size={15} />
            ) : (
              <Sparkles size={15} />
            )}{" "}
            Build Market Spec
          </Button>
        </div>
      </header>
      {!!workspace.documents.length && (
        <SourceLibrary
          workspace={workspace}
          onAdd={onUpload}
          onWorkspaceChange={setWorkspace}
          onNotice={onNotice}
        />
      )}
      <div className="subtabs">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {!workspace.documents.length ? (
        <EmptyState
          title="Upload any company document."
          detail="PDF, Markdown, and text dossiers are parsed page-by-page. Nothing is hardcoded to a company."
          action={<Button onClick={onUpload}>Upload Company Spec</Button>}
        />
      ) : tab === "truth" ? (
        <div className="truth-table">
          {workspace.truthItems.map((item) => (
            <article key={item.id}>
              <div>
                <Status
                  tone={
                    item.status === "prohibited_claim" ||
                    item.status === "current_gap"
                      ? "danger"
                      : item.needsReview
                        ? "warning"
                        : "live"
                  }
                >
                  {item.status.replaceAll("_", " ")}
                </Status>
                <span>{Math.round(item.confidence * 100)}% confidence</span>
              </div>
              {editingTruth === item.id ? (
                <textarea
                  value={truthDraft}
                  onChange={(event) => setTruthDraft(event.target.value)}
                />
              ) : (
                <p>{item.statement}</p>
              )}
              <footer>
                <button
                  onClick={() => {
                    onEditTruth(item.id);
                    setTruthDraft(item.statement);
                  }}
                >
                  Edit
                </button>
                <button
                  onClick={() => saveTruth(item.id, { review: "reject" })}
                >
                  Reject
                </button>
                <button
                  className="accept"
                  onClick={() =>
                    editingTruth === item.id
                      ? saveTruth(item.id, {
                          statement: truthDraft,
                          review: "accept",
                        })
                      : saveTruth(item.id, { review: "accept" })
                  }
                >
                  <Check size={13} />{" "}
                  {editingTruth === item.id ? "Save + accept" : "Accept"}
                </button>
                <span>Sources: {item.sourceIds.length}</span>
              </footer>
            </article>
          ))}
        </div>
      ) : !spec ? (
        <EmptyState
          title="The source is ready."
          detail="Build the Market Spec to create editable Wedge, ICP, Buyer Map, Offer, and proof decisions."
          action={<Button onClick={build}>Build from source</Button>}
        />
      ) : tab === "wedge" ? (
        <DecisionPanel
          eyebrow="Selected wedge"
          title={spec.wedge.segment}
          rows={[
            ["Workflow", spec.wedge.workflow],
            ["Buyer", spec.wedge.buyer],
            ["Trigger", spec.wedge.trigger],
            ["Rationale", spec.wedge.rationale],
            ["Score", String(spec.wedge.score)],
          ]}
        />
      ) : tab === "icp" ? (
        <div className="two-column">
          <DecisionPanel
            eyebrow="ICP"
            title={spec.icp.summary}
            rows={spec.icp.signals.map((value, index) => [
              `Signal ${index + 1}`,
              value,
            ])}
          />
          <DecisionPanel
            eyebrow="Disqualifiers"
            title="Say no early."
            rows={spec.icp.disqualifiers.map((value, index) => [
              `Rule ${index + 1}`,
              value,
            ])}
          />
        </div>
      ) : tab === "buyers" ? (
        <div className="three-column">
          {spec.buyerMap.map((buyer) => (
            <DecisionPanel
              key={buyer.role}
              eyebrow={buyer.influence}
              title={buyer.role}
              rows={[
                ["Job", buyer.job],
                ["Concern", buyer.concern],
              ]}
            />
          ))}
        </div>
      ) : tab === "offer" ? (
        <DecisionPanel
          eyebrow="Paid design-partner offer"
          title={spec.partnerOffer.name}
          rows={[
            ["Scope", spec.partnerOffer.scope],
            ["Duration", spec.partnerOffer.duration],
            ["Success", spec.partnerOffer.successMetric],
            ["Commercial", spec.partnerOffer.commercialShape],
            ["Exclusions", spec.partnerOffer.exclusions.join(" · ")],
          ]}
        />
      ) : (
        <div className="version-list">
          {workspace.artifactVersions.map((version) => (
            <article key={version.id}>
              <div>
                <Eyebrow>{version.kind.replaceAll("_", " ")}</Eyebrow>
                <h3>Version {version.version}</h3>
              </div>
              <Status tone={version.status === "accepted" ? "live" : "neutral"}>
                {version.status}
              </Status>
              <span>{version.updatedAt.slice(0, 16).replace("T", " ")}</span>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function DecisionPanel({
  eyebrow,
  title,
  rows,
}: {
  eyebrow: string;
  title: string;
  rows: string[][];
}) {
  return (
    <article className="decision-panel">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2>{title}</h2>
      <dl>
        {rows.map(([label, value]) => (
          <div key={`${label}-${value}`}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </article>
  );
}

function DiscoverWorkspace({
  workspace,
  setWorkspace,
  campaign,
  criteria,
  campaignId,
  setCampaignId,
  job,
  connections,
  onOpenConnections,
  onStart,
  onMore,
  onCancel,
  onRun,
  onRefresh,
  busy,
}: {
  workspace: WorkspaceState;
  setWorkspace: (value: WorkspaceState) => void;
  campaign?: WorkspaceState["campaigns"][number];
  criteria?: WorkspaceState["targetCriteria"][number];
  campaignId: string;
  setCampaignId: (id: string) => void;
  job?: DiscoveryJob;
  connections: DataConnectionMap | null;
  onOpenConnections: () => void;
  onStart: (input?: { seedUrls: string[]; querySeeds: string[] }) => void;
  onMore: (input?: { seedUrls: string[]; querySeeds: string[] }) => void;
  onCancel: () => void;
  onRun: (
    label: string,
    task: () => Promise<void>,
    success?: string,
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
  busy: string | null;
}) {
  const [showBuilder, setShowBuilder] = useState(!campaign);
  const [researchPolicy, setResearchPolicy] = useState<ResearchPolicy | null>(null);
  const [seedText, setSeedText] = useState("");
  const [queryText, setQueryText] = useState("");
  const stageIndex = job ? stageOrder.indexOf(job.stage) : -1;
  useEffect(() => {
    let active = true;
    void api<{ policy: ResearchPolicy }>(`/api/workspaces/${workspace.id}/research-policy`)
      .then(({ policy }) => {
        if (!active) return;
        setResearchPolicy(policy);
        setSeedText(policy.seedUrls.join("\n"));
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [workspace.id]);
  const splitLines = (value: string) => value.split(/\n|,/).map((item) => item.trim()).filter(Boolean);
  const researchInput = () => ({ seedUrls: splitLines(seedText), querySeeds: splitLines(queryText).slice(0, 6) });
  const licensedReady = Boolean(connections?.brave.credentialAvailable || connections?.hunter.credentialAvailable);
  const crawlReady = splitLines(seedText).length > 0;
  const mode = researchPolicy?.mode ?? "hybrid";
  const selectedModelCanAttemptSearch = !workspace.selectedModelConnectionId && ["openai", "anthropic", "gemini"].includes(workspace.selectedProvider);
  const seedRequired = !crawlReady && (mode === "public_crawl" || ((mode === "model_search" || mode === "hybrid") && !licensedReady && !selectedModelCanAttemptSearch));
  const actionMessage = job?.errorCode === "seed_urls_required" || job?.errorCode === "no_research_sources" || job?.errorCode === "model_search_unavailable"
    ? "Add a public company domain below, then run discovery again. A model connection alone does not guarantee web search."
    : job?.status === "exhausted"
      ? "This source set returned no new distinct companies. Add another domain, refine the research prompts, then Find 25 more."
      : undefined;
  async function createCampaign(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const split = (name: string) =>
      String(form.get(name) ?? "")
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    await onRun(
      "campaign",
      async () => {
        const result = await api<{ workspace: WorkspaceState }>(
          "/api/campaigns",
          {
            method: "POST",
            body: JSON.stringify({
              workspaceId: workspace.id,
              name: form.get("name"),
              goal: form.get("goal"),
              targetMode: form.get("targetMode"),
              geographies: split("geographies"),
              verticals: split("verticals"),
              companySizes: split("sizes"),
              signals: split("signals"),
              roleSeniorities: split("roles"),
              desiredProof: form.get("proof"),
              exclusions: split("exclusions"),
            }),
          },
        );
        setWorkspace(result.workspace);
        setCampaignId(result.workspace.campaigns[0].id);
        setShowBuilder(false);
        await onRefresh();
      },
      "Campaign criteria saved. Discovery is ready.",
    );
  }
  return (
    <div className="workspace-stack">
      <header className="workspace-header">
        <div>
          <Eyebrow>Discover</Eyebrow>
          <h1>Build the next evidence-backed target batch.</h1>
          <p>
            Configured providers run through a durable waterfall. Every result
            becomes a reviewable record with provenance.
          </p>
        </div>
        <div>
          <Button tone="secondary" onClick={() => setShowBuilder(!showBuilder)}>
            {showBuilder ? "Close builder" : "New campaign"}
          </Button>
          <Button tone="secondary" onClick={onOpenConnections}>
            <PlugZap size={15} /> Providers
          </Button>
        </div>
      </header>
      {showBuilder && (
        <form className="target-builder" onSubmit={createCampaign}>
          <div className="builder-title">
            <div>
              <Eyebrow>Target builder</Eyebrow>
              <h2>Who should TractionSpec find?</h2>
            </div>
            <Status tone="warning">Review required</Status>
          </div>
          <label>
            Campaign name
            <input name="name" required placeholder="Q3 design partners" />
          </label>
          <label>
            Proof goal
            <input name="goal" required defaultValue={workspace.objective} />
          </label>
          <label>
            Target mode
            <select name="targetMode" defaultValue="both">
              <option value="companies">Companies</option>
              <option value="people">People</option>
              <option value="both">Both</option>
            </select>
          </label>
          <label>
            Geographies
            <input name="geographies" placeholder="United States, Canada" />
          </label>
          <label>
            Verticals
            <input
              name="verticals"
              placeholder="B2B SaaS, workflow automation"
            />
          </label>
          <label>
            Company sizes
            <input name="sizes" placeholder="50-200, 201-500" />
          </label>
          <label>
            Signals
            <input
              name="signals"
              placeholder="Hiring RevOps, migration, new operations leader"
            />
          </label>
          <label>
            Role seniority
            <input
              name="roles"
              placeholder="VP Operations, Head of RevOps, COO"
            />
          </label>
          <label className="wide">
            Desired proof
            <input
              name="proof"
              placeholder="Pays for a 30-day design partnership"
            />
          </label>
          <label className="wide">
            Disqualifiers
            <input
              name="exclusions"
              placeholder="Consumer only, no operating team, outside geography"
            />
          </label>
          <div className="wide">
            <Button type="submit" disabled={busy !== null}>
              {busy === "campaign" ? (
                <LoaderCircle className="animate-spin" size={15} />
              ) : (
                <Check size={15} />
              )}{" "}
              Save target criteria
            </Button>
          </div>
        </form>
      )}
      {campaign && (
        <>
          <section className="discover-command">
            <div>
              <Eyebrow>{campaign.targetMode} · 25 targets</Eyebrow>
              <h2>{criteria?.desiredProof ?? campaign.goal}</h2>
              <div className="criteria-chips">
                {[
                  ...(criteria?.verticals ?? []),
                  ...(criteria?.geographies ?? []),
                  ...(criteria?.signals ?? []),
                  ...(criteria?.roleSeniorities ?? []),
                ].map((value) => (
                  <span key={value}>{value}</span>
                ))}
              </div>
            </div>
            <div>
              {job && !terminalStatuses.has(job.status) ? (
                <Button tone="danger" onClick={onCancel}>
                  <Pause size={15} /> Cancel
                </Button>
              ) : job && terminalStatuses.has(job.status) ? (
                <Button onClick={() => onMore(researchInput())} disabled={busy !== null || seedRequired}>
                  <RefreshCw size={15} /> Find 25 more
                </Button>
              ) : (
                <Button onClick={() => onStart(researchInput())} disabled={busy !== null || seedRequired}>
                  <Play size={15} /> Run discovery
                </Button>
              )}
            </div>
          </section>
          <section className="grid gap-4 border border-[var(--line)] bg-[var(--surface)] p-5 lg:grid-cols-[1.25fr_1fr]">
            <label className="grid gap-2 text-xs font-semibold uppercase tracking-[.08em] text-[var(--muted)]">
              Free public company domains or URLs
              <textarea
                value={seedText}
                onChange={(event) => setSeedText(event.target.value)}
                className="min-h-24 resize-y border border-[var(--line)] bg-white p-3 font-mono text-xs font-normal normal-case tracking-normal text-[var(--ink)] outline-none focus:border-[var(--signal)]"
                placeholder={"acme.com\nhttps://example.org/partners"}
              />
              <span className="font-normal normal-case tracking-normal">
                Saved to this workspace when a run starts. TractionSpec follows robots rules, crawls public pages, and leaves unresolved contacts blank.
              </span>
            </label>
            <label className="grid gap-2 text-xs font-semibold uppercase tracking-[.08em] text-[var(--muted)]">
              Optional research prompts
              <textarea
                value={queryText}
                onChange={(event) => setQueryText(event.target.value)}
                className="min-h-24 resize-y border border-[var(--line)] bg-white p-3 text-xs font-normal normal-case tracking-normal text-[var(--ink)] outline-none focus:border-[var(--signal)]"
                placeholder={"Find B2B operations teams hiring RevOps leaders\nPrioritize firms showing migration activity"}
              />
              <span className="font-normal normal-case tracking-normal">
                Up to six prompts are merged with campaign criteria and reused by Find more.
              </span>
            </label>
            <div className="lg:col-span-2 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-4 text-xs">
              <Status tone={crawlReady ? "live" : "warning"}>{crawlReady ? `${splitLines(seedText).length} crawl seed${splitLines(seedText).length === 1 ? "" : "s"}` : "No crawl seed"}</Status>
              <Status tone={licensedReady ? "live" : "neutral"}>{licensedReady ? "Licensed discovery available" : "No data key required for seeded crawl"}</Status>
              <span className="text-[var(--muted)]">Mode: {mode.replaceAll("_", " ")}. Native model search is tested during the run; connection status alone is not treated as web-search capability.</span>
            </div>
            {(seedRequired || actionMessage) && (
              <div className="lg:col-span-2 border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                <strong>Action required.</strong> {actionMessage ?? (mode === "public_crawl" ? "Public crawl mode needs at least one public company domain or URL." : "The selected CLI or custom model is not a verified native-search source. Add a public company domain for keyless crawl fallback.")}
              </div>
            )}
          </section>
          <section className="provider-strip">
            {connections &&
              Object.values(connections).map((connection) => (
                <button
                  key={connection.provider}
                  onClick={onOpenConnections}
                  className={
                    connection.live
                      ? "live"
                      : connection.credentialAvailable
                        ? "saved"
                        : "off"
                  }
                >
                  <strong>{connection.provider}</strong>
                  <span>
                    {connection.live
                      ? "live"
                      : connection.credentialAvailable
                        ? "test needed"
                        : "optional"}
                  </span>
                </button>
              ))}
          </section>
          <section className="pipeline-panel">
            <div className="panel-heading">
              <div>
                <Eyebrow>Durable pipeline</Eyebrow>
                <h2>
                  {job
                    ? job.status === "running"
                      ? "Results are materializing now."
                      : (job.errorMessage ?? `Batch ${job.status}.`)
                    : "Ready to discover."}
                </h2>
              </div>
              {job && (
                <Status
                  tone={
                    job.status === "complete"
                      ? "live"
                      : ["failed", "quota_blocked"].includes(job.status)
                        ? "danger"
                        : "warning"
                  }
                >
                  {job.status}
                </Status>
              )}
            </div>
            <div className="stage-grid">
              {stageOrder.map((stage, index) => {
                const state = !job
                  ? "queued"
                  : index < stageIndex || job.status === "complete"
                    ? "complete"
                    : index === stageIndex
                      ? terminalStatuses.has(job.status)
                        ? "blocked"
                        : "active"
                      : "queued";
                const count =
                  stage === "discover_companies"
                    ? job?.counts.companies
                    : stage === "find_people"
                      ? job?.counts.people
                      : stage === "enrich_contacts"
                        ? job?.counts.contacts
                        : undefined;
                return (
                  <article key={stage} className={state}>
                    <span>{count ?? String(index + 1).padStart(2, "0")}</span>
                    <strong>{stage.replaceAll("_", " ")}</strong>
                    <i />
                  </article>
                );
              })}
            </div>
            {job && (
              <div className="pipeline-footer">
                <span>Job {job.id.slice(-8)}</span>
                <span>
                  {job.counts.companies} companies · {job.counts.people} people
                  · {job.counts.contacts} contacts
                </span>
                <span>
                  {job.providerUsage
                    ? Object.values(job.providerUsage).reduce(
                        (sum, item) => sum + item.requests,
                        0,
                      )
                    : 0}{" "}
                  provider calls
                </span>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function TargetsWorkspace({
  data,
  selected,
  setSelected,
  selectedIds,
  setSelectedIds,
  type,
  setType,
  query,
  setQuery,
  grade,
  setGrade,
  onSearch,
  onOpenDiscover,
  onReview,
  onRun,
  onRefresh,
  workspace,
}: {
  data: TargetResponse;
  selected: TargetRow | null;
  setSelected: (target: TargetRow | null) => void;
  selectedIds: Set<string>;
  setSelectedIds: (value: Set<string>) => void;
  type: "companies" | "people" | "both";
  setType: (value: "companies" | "people" | "both") => void;
  query: string;
  setQuery: (value: string) => void;
  grade: string;
  setGrade: (value: string) => void;
  onSearch: (
    page?: number,
    filters?: {
      type: "companies" | "people" | "both";
      query: string;
      grade: string;
    },
  ) => void;
  onOpenDiscover: () => void;
  onReview: (
    action: "qualify" | "hold" | "reject" | "assign",
    owner?: string,
  ) => void;
  onRun: (
    label: string,
    task: () => Promise<void>,
    success?: string,
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
  workspace: WorkspaceState;
}) {
  function toggle(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  }
  const evidence = selected
    ? workspace.evidence.filter((item) =>
        selected.evidenceIds.includes(item.id),
      )
    : [];
  const contacts = selected
    ? workspace.contactChannels.filter(
        (item) => selected.personId
          ? item.personId === selected.personId
          : !item.personId && item.accountId === selected.accountId,
      )
    : [];
  const emptyState = getTargetEmptyState({
    visibleTargets: data.targets.length,
    companyCount: data.facets.companies,
    peopleCount: data.facets.people,
    hasFilters: type !== "both" || Boolean(query.trim()) || Boolean(grade),
  });
  const pageRange = getTargetPageRange(data.pagination);

  function clearFilters() {
    setType("both");
    setQuery("");
    setGrade("");
    setSelected(null);
    setSelectedIds(new Set());
    onSearch(1, { type: "both", query: "", grade: "" });
  }
  function goToPage(page: number) {
    setSelected(null);
    setSelectedIds(new Set());
    onSearch(page);
  }
  async function contactAction(
    id: string,
    action: "approve" | "reject" | "suppress",
  ) {
    await onRun(
      "contact",
      async () => {
        await api("/api/contacts", {
          method: "PATCH",
          body: JSON.stringify({ workspaceId: workspace.id, id, action }),
        });
        await onRefresh();
      },
      `Contact ${action} persisted.`,
    );
  }
  async function verify(id: string) {
    await onRun(
      "verify",
      async () => {
        await api(`/api/contact-points/${id}/verify`, { method: "POST", body: JSON.stringify({ workspaceId: workspace.id }) });
        await onRefresh();
      },
      "Email verification state refreshed.",
    );
  }
  async function enrich(personId: string) {
    await onRun(
      "enrich",
      async () => {
        await api(`/api/people/${personId}/enrich`, {
          method: "POST",
          body: JSON.stringify({ workspaceId: workspace.id }),
        });
        await onRefresh();
      },
      "Person enrichment completed; new channels remain review-required.",
    );
  }
  async function draft() {
    if (!selected?.accountId) return;
    await onRun(
      "draft",
      async () => {
        await api("/api/messages", {
          method: "POST",
          body: JSON.stringify({
            workspaceId: workspace.id,
            accountId: selected.accountId,
            personId: selected.personId,
            channelId: contacts.find(
              (item) => item.approvedAt && /email/.test(item.kind),
            )?.id,
          }),
        });
        await onRefresh();
      },
      "Evidence-linked draft created.",
    );
  }
  return (
    <div className="workspace-stack">
      <header className="workspace-header">
        <div>
          <Eyebrow>Targets</Eyebrow>
          <h1>Rank companies and buyers by proof, not vibes.</h1>
          <p>
            Score and evidence coverage are separate. Missing evidence lowers
            confidence; it never receives a fake neutral score.
          </p>
        </div>
        <a
          className="button secondary"
          href={`/api/export?format=csv&kind=targets&workspaceId=${encodeURIComponent(workspace.id)}&ids=${encodeURIComponent(data.targets.map((item) => item.id).join(","))}`}
        >
          <ArrowDownToLine size={15} /> Export visible batch
        </a>
      </header>
      <section className="target-toolbar">
        <div className="mode-switch">
          {(["companies", "people", "both"] as const).map((value) => (
            <button
              key={value}
              className={type === value ? "active" : ""}
              onClick={() => setType(value)}
            >
              {value}
            </button>
          ))}
        </div>
        <label className="search-input">
          <Search size={15} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onSearch();
            }}
            placeholder="Search target, domain, role, signal"
          />
        </label>
        <select
          value={grade}
          onChange={(event) => setGrade(event.target.value)}
        >
          <option value="">All grades</option>
          <option value="S">S</option>
          <option value="A">A</option>
          <option value="B">B</option>
          <option value="C">C</option>
        </select>
        <Button tone="secondary" onClick={onSearch}>
          <Filter size={14} /> Apply
        </Button>
      </section>
      {selectedIds.size > 0 && (
        <section className="bulk-bar">
          <strong>{selectedIds.size} selected</strong>
          <button onClick={() => onReview("qualify")}>Qualify</button>
          <button onClick={() => onReview("hold")}>Hold</button>
          <button onClick={() => onReview("reject")}>Reject</button>
          <button onClick={() => onReview("assign", "Founder")}>
            Assign founder
          </button>
          <button onClick={() => setSelectedIds(new Set())}>Clear</button>
        </section>
      )}
      <div className={`targets-layout ${selected ? "drawer-open" : ""}`}>
        <section className="target-table-wrap">
          <table className="target-table">
            <thead>
              <tr>
                <th />
                <th>Target</th>
                <th>Buyer / signal</th>
                <th>Score</th>
                <th>Coverage</th>
                <th>Contacts</th>
                <th>Review</th>
              </tr>
            </thead>
            <tbody>
              {data.targets.map((target) => (
                <tr
                  key={`${target.type}-${target.id}`}
                  className={selected?.id === target.id ? "selected" : ""}
                  onClick={() => setSelected(target)}
                >
                  <td onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(target.id)}
                      onChange={() => toggle(target.id)}
                    />
                  </td>
                  <td>
                    <strong>{target.name}</strong>
                    <span>
                      {target.type === "company"
                        ? target.domain
                        : target.company}
                    </span>
                  </td>
                  <td>
                    <strong>
                      {target.type === "person"
                        ? target.role
                        : target.whyNow || "Evidence-backed candidate"}
                    </strong>
                    <span>{target.type}</span>
                  </td>
                  <td>
                    <span
                      className={`grade grade-${target.grade.toLowerCase()}`}
                    >
                      {target.grade}
                    </span>
                    <strong>{target.score}</strong>
                  </td>
                  <td>
                    <strong>{target.evidenceCoverage}%</strong>
                    <span className="coverage-bar">
                      <i style={{ width: `${target.evidenceCoverage}%` }} />
                    </span>
                  </td>
                  <td>
                    <strong>
                      {target.verifiedContactCount}/{target.contactCount}
                    </strong>
                    <span>verified / found</span>
                  </td>
                  <td>
                    <Status
                      tone={
                        target.reviewStatus.includes("approved")
                          ? "live"
                          : "warning"
                      }
                    >
                      {target.reviewStatus.replaceAll("_", " ")}
                    </Status>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {emptyState && (
            <EmptyState
              title={emptyState.title}
              detail={emptyState.detail}
              action={
                emptyState.kind === "true_zero" ? (
                  <Button onClick={onOpenDiscover}>
                    <Radar size={15} /> Open Discover
                  </Button>
                ) : (
                  <Button tone="secondary" onClick={clearFilters}>
                    <X size={15} /> Clear filters
                  </Button>
                )
              }
            />
          )}
          {data.pagination.totalPages > 1 && (
            <nav className="target-pagination" aria-label="Target results pages">
              <span>
                Showing {pageRange.start}–{pageRange.end} of {data.pagination.total}
              </span>
              <div>
                <button
                  type="button"
                  onClick={() => goToPage(data.pagination.page - 1)}
                  disabled={data.pagination.page <= 1}
                >
                  Previous
                </button>
                <strong>
                  Page {data.pagination.page} of {data.pagination.totalPages}
                </strong>
                <button
                  type="button"
                  onClick={() => goToPage(data.pagination.page + 1)}
                  disabled={data.pagination.page >= data.pagination.totalPages}
                >
                  Next
                </button>
              </div>
            </nav>
          )}
        </section>
        <AnimatePresence>
          {selected && (
            <motion.aside
              className="evidence-drawer"
              initial={{ x: 40, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 40, opacity: 0 }}
              transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
            >
              <header>
                <div>
                  <Eyebrow>{selected.type} dossier</Eyebrow>
                  <h2>{selected.name}</h2>
                  <p>{selected.role ?? selected.domain}</p>
                </div>
                <button
                  className="icon-button"
                  onClick={() => setSelected(null)}
                >
                  <X size={17} />
                </button>
              </header>
              <section className="drawer-score">
                <div>
                  <span
                    className={`grade grade-${selected.grade.toLowerCase()}`}
                  >
                    {selected.grade}
                  </span>
                  <strong>{selected.score}</strong>
                  <small>target score</small>
                </div>
                <div>
                  <strong>{selected.evidenceCoverage}%</strong>
                  <small>evidence coverage</small>
                </div>
              </section>
              <section>
                <Eyebrow>Score calculation</Eyebrow>
                <div className="score-breakdown">
                  {Object.entries(selected.scoreComponents ?? {}).map(
                    ([name, value]) => (
                      <div key={name}>
                        <span>{name.replaceAll(/([A-Z])/g, " $1")}</span>
                        <b>{value}</b>
                        <i>
                          <em
                            style={{
                              width: `${Math.max(0, Math.min(100, value))}%`,
                            }}
                          />
                        </i>
                      </div>
                    ),
                  )}
                </div>
                <p className="drawer-note">{selected.scoreExplanation}</p>
              </section>
              <section>
                <div className="drawer-section-title">
                  <Eyebrow>Reachable channels</Eyebrow>
                  {selected.personId && (
                    <button onClick={() => enrich(selected.personId!)}>
                      Find more
                    </button>
                  )}
                </div>
                {contacts.length ? (
                  contacts.map((contact) => (
                    <article className="contact-row" key={contact.id}>
                      <div>
                        <strong>{contact.value}</strong>
                        <span>
                          {contact.kind.replaceAll("_", " ")} ·{" "}
                          {contact.provider ?? "public web"} ·{" "}
                          {Math.round(contact.confidence * 100)}%
                        </span>
                      </div>
                      <Status
                        tone={
                          contact.verification === "verified"
                            ? "live"
                            : "warning"
                        }
                      >
                        {contact.verification.replaceAll("_", " ")}
                      </Status>
                      <p>{contact.sourceExcerpt}</p>
                      <footer>
                        {contact.reviewStatus !== "approved" && (
                          <>
                            <button
                              onClick={() =>
                                contactAction(contact.id, "approve")
                              }
                            >
                              Approve
                            </button>
                            <button
                              onClick={() =>
                                contactAction(contact.id, "reject")
                              }
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {/email/.test(contact.kind) &&
                          contact.verification !== "verified" && (
                            <button onClick={() => verify(contact.id)}>
                              Verify
                            </button>
                          )}
                      </footer>
                    </article>
                  ))
                ) : (
                  <p className="drawer-note">
                    No contact was returned. Use Find more or connect another
                    enrichment provider; TractionSpec will not guess one.
                  </p>
                )}
              </section>
              <section>
                <Eyebrow>Evidence</Eyebrow>
                {evidence.map((item) => (
                  <a
                    className="evidence-link"
                    key={item.id}
                    href={item.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <strong>{item.title}</strong>
                    <span>{item.excerpt}</span>
                    <small>
                      {Math.round(item.confidence * 100)}% ·{" "}
                      {item.retrievedAt.slice(0, 10)}
                    </small>
                  </a>
                ))}
              </section>
              <footer className="drawer-actions">
                <Button
                  onClick={draft}
                  disabled={!selected.accountId || !evidence.length}
                >
                  <Mail size={14} /> Draft from evidence
                </Button>
              </footer>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

function OutreachWorkspace({
  workspace,
  campaign,
  onRun,
  onRefresh,
}: {
  workspace: WorkspaceState;
  campaign?: WorkspaceState["campaigns"][number];
  onRun: (
    label: string,
    task: () => Promise<void>,
    success?: string,
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const reviewContacts = workspace.contactChannels.filter(
    (item) => item.reviewStatus === "review_required" && !item.suppressedAt,
  );
  const campaignMessages = workspace.messages.filter(
    (item) => !campaign || item.campaignId === campaign.id,
  );
  const approved = campaignMessages.filter(
    (item) => item.status === "approved" && item.claimRisk === "clear",
  );
  async function approveContact(id: string) {
    await onRun(
      "contact",
      async () => {
        await api("/api/contacts", {
          method: "PATCH",
          body: JSON.stringify({ workspaceId: workspace.id, id, action: "approve" }),
        });
        await onRefresh();
      },
      "Contact approved for an eligible channel; sending still requires campaign confirmation.",
    );
  }
  async function messageAction(
    id: string,
    action: "approve" | "pause",
  ) {
    await onRun(
      "message",
      async () => {
        await api("/api/messages", {
          method: "PATCH",
          body: JSON.stringify({ workspaceId: workspace.id, id, action }),
        });
        await onRefresh();
      },
      `Message ${action} persisted.`,
    );
  }
  async function createSequence() {
    await onRun(
      "sequence",
      async () => {
        await api("/api/sequences", {
          method: "POST",
          body: JSON.stringify({
            workspaceId: workspace.id,
            campaignId: campaign?.id,
            messageIds: approved.map((item) => item.id),
            dailyLimit: 30,
            perDomainLimit: 3,
          }),
        });
        await onRefresh();
      },
      "Founder-controlled sequence created.",
    );
  }
  async function sequenceAction(
    id: string,
    action: "confirm" | "start" | "pause" | "stop",
  ) {
    await onRun(
      "sequence",
      async () => {
        await api("/api/sequences", {
          method: "PATCH",
          body: JSON.stringify({ workspaceId: workspace.id, id, action }),
        });
        await onRefresh();
      },
      `Sequence ${action} persisted.`,
    );
  }
  return (
    <div className="workspace-stack">
      <header className="workspace-header">
        <div>
          <Eyebrow>Outreach</Eyebrow>
          <h1>Move from source-backed buyers to restrained Gmail cadences.</h1>
          <p>
            Discovered channels begin in review-required. Nothing sends until
            contacts, claims, sender, and campaign gates all pass.
          </p>
        </div>
        <div>
          <a className="button secondary" href="/api/gmail/connect">
            <Mail size={15} />{" "}
            {workspace.gmail?.email
              ? `Gmail · ${workspace.gmail.email}`
              : "Connect Gmail"}
          </a>
          <Button onClick={createSequence} disabled={!approved.length}>
            <Sparkles size={15} /> Create sequence ({approved.length})
          </Button>
        </div>
      </header>
      <section className="outreach-grid">
        <article className="panel">
          <div className="panel-heading">
            <div>
              <Eyebrow>Contact review</Eyebrow>
              <h2>{reviewContacts.length} channels waiting</h2>
            </div>
          </div>
          <div className="contact-queue">
            {reviewContacts.slice(0, 8).map((contact) => (
              <div key={contact.id}>
                <div>
                  <strong>{contact.value}</strong>
                  <span>
                    {contact.kind.replaceAll("_", " ")} ·{" "}
                    {contact.provider ?? "public web"}
                  </span>
                </div>
                <button onClick={() => approveContact(contact.id)}>
                  Approve
                </button>
              </div>
            ))}
            {!reviewContacts.length && (
              <p className="panel-copy">No pending contact reviews.</p>
            )}
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading">
            <div>
              <Eyebrow>Campaign safety</Eyebrow>
              <h2>
                {workspace.outboundStopped
                  ? "Global stop active"
                  : "Ready for approval gates"}
              </h2>
            </div>
            <ShieldCheck size={22} />
          </div>
          <div className="decision-list">
            <div>
              <span>Daily new recipients</span>
              <strong>30 max</strong>
            </div>
            <div>
              <span>Per-domain throttle</span>
              <strong>3 default</strong>
            </div>
            <div>
              <span>Reply / bounce</span>
              <strong>Auto-pause</strong>
            </div>
            <div>
              <span>Inbox content retained</span>
              <strong>No</strong>
            </div>
          </div>
        </article>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <Eyebrow>Message Studio</Eyebrow>
            <h2>Evidence-backed drafts</h2>
          </div>
          <Status tone="neutral">{campaignMessages.length} drafts</Status>
        </div>
        <div className="message-list">
          {campaignMessages.map((message) => (
            <article key={message.id}>
              <header>
                <div>
                  <span>
                    {
                      workspace.accounts.find(
                        (item) => item.id === message.accountId,
                      )?.name
                    }
                  </span>
                  <h3>{message.subject}</h3>
                </div>
                <div>
                  <Status
                    tone={
                      message.claimRisk === "clear"
                        ? "live"
                        : message.claimRisk === "blocked"
                          ? "danger"
                          : "warning"
                    }
                  >
                    {message.claimRisk}
                  </Status>
                  <Status>{message.status}</Status>
                </div>
              </header>
              <p>{message.body}</p>
              <footer>
                <span>{message.evidenceIds.length} evidence links</span>
                {message.status === "draft" && (
                  <button onClick={() => messageAction(message.id, "approve")}>
                    Approve
                  </button>
                )}
                {["draft", "approved", "scheduled"].includes(
                  message.status,
                ) && (
                  <button onClick={() => messageAction(message.id, "pause")}>
                    Pause
                  </button>
                )}
              </footer>
            </article>
          ))}
          {!campaignMessages.length && (
            <p className="panel-copy">
              Open a target dossier and draft from its evidence.
            </p>
          )}
        </div>
      </section>
      {workspace.sequences.map((sequence) => (
        <section className="sequence-panel" key={sequence.id}>
          <div>
            <Eyebrow>Gmail cadence</Eyebrow>
            <h2>{sequence.name}</h2>
            <p>
              {sequence.messageIds.length} recipients · {sequence.sentToday}/
              {sequence.dailyLimit} today · {sequence.perDomainLimit ?? 3}
              /domain
            </p>
          </div>
          <Status tone={sequence.status === "active" ? "live" : "warning"}>
            {sequence.status}
          </Status>
          <div>
            {!sequence.campaignConfirmedAt && (
              <Button
                tone="secondary"
                onClick={() => sequenceAction(sequence.id, "confirm")}
              >
                Confirm campaign
              </Button>
            )}
            {sequence.status !== "active" && (
              <Button onClick={() => sequenceAction(sequence.id, "start")}>
                <Play size={14} /> Activate
              </Button>
            )}
            {sequence.status === "active" && (
              <Button
                tone="danger"
                onClick={() => sequenceAction(sequence.id, "pause")}
              >
                <Pause size={14} /> Pause
              </Button>
            )}
          </div>
        </section>
      ))}
      <section className="panel">
        <div className="panel-heading">
          <div>
            <Eyebrow>Immutable ledger</Eyebrow>
            <h2>Delivery and reply history</h2>
          </div>
        </div>
        <div className="ledger">
          {workspace.deliveryEvents.slice(0, 20).map((event) => (
            <div key={event.id}>
              <span>{event.recipient}</span>
              <strong>{event.type}</strong>
              <time>{event.occurredAt.slice(0, 16).replace("T", " ")}</time>
            </div>
          ))}
          {!workspace.deliveryEvents.length && (
            <p className="panel-copy">No delivery events yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}

function ProofWorkspace({
  workspace,
  campaign,
  onRun,
  onRefresh,
  onOpenDiscover,
}: {
  workspace: WorkspaceState;
  campaign?: WorkspaceState["campaigns"][number];
  onRun: (
    label: string,
    task: () => Promise<void>,
    success?: string,
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenDiscover: () => void;
}) {
  const [marketSpecDetail, setMarketSpecDetail] = useState<
    "proof" | "sprint" | "versions" | null
  >(null);
  const marketSpecVersions = workspace.artifactVersions.filter(
    (item) => item.kind === "market_spec",
  );
  const detailCounts = workspace.marketSpec
    ? getMarketSpecDetailCounts({
        proofPlan: workspace.marketSpec.proofPlan,
        sprint: workspace.marketSpec.sprint,
        versions: marketSpecVersions,
      })
    : { proof: 0, sprint: 0, versions: marketSpecVersions.length };

  async function addTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    await onRun(
      "task",
      async () => {
        await api("/api/tasks", {
          method: "POST",
          body: JSON.stringify({
            workspaceId: workspace.id,
            campaignId: campaign?.id,
            type: form.get("type"),
            title: form.get("title"),
            owner: "Founder",
          }),
        });
        await onRefresh();
      },
      "Proof task created.",
    );
    // React releases the synthetic event while the request is pending; retain
    // the actual form node before awaiting so the successful reset is safe.
    formElement.reset();
  }
  async function updateTask(id: string, status: "open" | "complete") {
    await onRun(
      "task",
      async () => {
        await api("/api/tasks", {
          method: "PATCH",
          body: JSON.stringify({ workspaceId: workspace.id, id, status }),
        });
        await onRefresh();
      },
      status === "complete"
        ? "Proof milestone completed."
        : "Proof milestone reopened.",
    );
  }
  async function deleteTask(id: string, title: string) {
    if (!window.confirm(`Delete the proof milestone “${title}”?`)) return;
    await onRun(
      "task",
      async () => {
        await api("/api/tasks", {
          method: "DELETE",
          body: JSON.stringify({ workspaceId: workspace.id, id }),
        });
        await onRefresh();
      },
      "Proof milestone deleted.",
    );
  }
  return (
    <div className="workspace-stack">
      <header className="workspace-header">
        <div>
          <Eyebrow>Proof</Eyebrow>
          <h1>Turn market assumptions into explicit decisions.</h1>
          <p>
            Discoveries, objections, experiments, and conversion evidence stay
            distinct from generated claims.
          </p>
        </div>
        <div>
          <a className="button secondary" href={`/api/export?format=markdown&workspaceId=${encodeURIComponent(workspace.id)}`}>
            <ArrowDownToLine size={15} /> Market Spec
          </a>
          <a
            className="button secondary"
            href={`/api/export?format=json&kind=evidence&workspaceId=${encodeURIComponent(workspace.id)}`}
          >
            <ArrowDownToLine size={15} /> Evidence JSON
          </a>
        </div>
      </header>
      <section className="proof-workflow" aria-label="Proof milestone workflow">
        <article>
          <span>01</span>
          <div>
            <strong>Define the proof</strong>
            <p>Turn one market assumption into a milestone with a clear owner.</p>
          </div>
        </article>
        <article>
          <span>02</span>
          <div>
            <strong>Collect evidence</strong>
            <p>Use sourced research, buyer feedback, and outreach outcomes.</p>
          </div>
        </article>
        <article>
          <span>03</span>
          <div>
            <strong>Close or reopen</strong>
            <p>Complete a proven decision, or reopen it when the evidence changes.</p>
          </div>
        </article>
      </section>
      <form className="proof-form" onSubmit={addTask}>
        <select name="type">
          <option value="research">Research</option>
          <option value="call">Call</option>
          <option value="social">Social</option>
          <option value="follow_up">Follow-up</option>
        </select>
        <input
          name="title"
          required
          placeholder="Proof milestone or go / no-go decision"
        />
        <Button type="submit">
          <FilePlus2 size={14} /> Add milestone
        </Button>
      </form>
      <section className="proof-grid">
        <article className="panel">
          <div className="panel-heading">
            <div>
              <Eyebrow>Execution queue</Eyebrow>
              <h2>Proof milestones</h2>
            </div>
          </div>
          <div className="task-list">
            {workspace.tasks.map((task) => (
              <div
                key={task.id}
                className={task.status === "complete" ? "complete" : ""}
              >
                <span>{task.type.replaceAll("_", " ")}</span>
                <strong>{task.title}</strong>
                <Status tone={task.status === "complete" ? "live" : "warning"}>
                  {task.status}
                </Status>
                <div className="task-actions">
                  {task.status === "complete" ? (
                    <button
                      type="button"
                      onClick={() => updateTask(task.id, "open")}
                    >
                      Reopen
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => updateTask(task.id, "complete")}
                    >
                      Complete
                    </button>
                  )}
                  <button
                    type="button"
                    className="danger"
                    onClick={() => deleteTask(task.id, task.title)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
            {!workspace.tasks.length && (
              <p className="panel-copy">No milestones yet.</p>
            )}
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading">
            <div>
              <Eyebrow>Market Spec</Eyebrow>
              <h2>{workspace.marketSpec?.title ?? "Not generated"}</h2>
            </div>
            <Status tone={workspace.marketSpec ? "live" : "warning"}>
              {workspace.marketSpec ? "versioned" : "blocked"}
            </Status>
          </div>
          {workspace.marketSpec ? (
            <div className="decision-list market-spec-summary">
              <div>
                <span>Wedge</span>
                <strong>{workspace.marketSpec.wedge.segment}</strong>
              </div>
              <button
                type="button"
                aria-expanded={marketSpecDetail === "proof"}
                onClick={() =>
                  setMarketSpecDetail((current) =>
                    current === "proof" ? null : "proof",
                  )
                }
              >
                <span>Proof gates</span>
                <strong>{detailCounts.proof}</strong>
                <ChevronDown size={14} />
              </button>
              <button
                type="button"
                aria-expanded={marketSpecDetail === "sprint"}
                onClick={() =>
                  setMarketSpecDetail((current) =>
                    current === "sprint" ? null : "sprint",
                  )
                }
              >
                <span>Sprint actions</span>
                <strong>{detailCounts.sprint}</strong>
                <ChevronDown size={14} />
              </button>
              <button
                type="button"
                aria-expanded={marketSpecDetail === "versions"}
                onClick={() =>
                  setMarketSpecDetail((current) =>
                    current === "versions" ? null : "versions",
                  )
                }
              >
                <span>Versions</span>
                <strong>{detailCounts.versions}</strong>
                <ChevronDown size={14} />
              </button>
            </div>
          ) : (
            <p className="panel-copy">
              Review product truth, then build the Market Spec.
            </p>
          )}
          {workspace.marketSpec && marketSpecDetail && (
            <section className="market-spec-detail" aria-live="polite">
              <header>
                <Eyebrow>
                  {marketSpecDetail === "proof"
                    ? "Proof gates"
                    : marketSpecDetail === "sprint"
                      ? "14-day sprint"
                      : "Version history"}
                </Eyebrow>
                <button
                  type="button"
                  aria-label="Close Market Spec details"
                  onClick={() => setMarketSpecDetail(null)}
                >
                  <X size={14} />
                </button>
              </header>
              {marketSpecDetail === "proof" && (
                <div className="market-spec-detail-list">
                  {workspace.marketSpec.proofPlan.map((gate, index) => (
                    <article key={`${gate.hypothesis}-${index}`}>
                      <span>Gate {String(index + 1).padStart(2, "0")}</span>
                      <strong>{gate.hypothesis}</strong>
                      <p><b>Evidence:</b> {gate.evidence}</p>
                      <p><b>Decision:</b> {gate.decision}</p>
                    </article>
                  ))}
                </div>
              )}
              {marketSpecDetail === "sprint" && (
                <div className="market-spec-detail-list">
                  {workspace.marketSpec.sprint.map((item, index) => (
                    <article key={`${item.day}-${item.action}-${index}`}>
                      <span>{item.day}</span>
                      <strong>{item.action}</strong>
                      <p><b>Proof:</b> {item.proof}</p>
                    </article>
                  ))}
                </div>
              )}
              {marketSpecDetail === "versions" && (
                <div className="market-spec-detail-list">
                  {marketSpecVersions.map((version) => (
                    <article key={version.id}>
                      <span>Version {version.version}</span>
                      <strong>{version.status.replaceAll("_", " ")}</strong>
                      <p>
                        {version.sourceIds.length} source reference
                        {version.sourceIds.length === 1 ? "" : "s"} · Updated {" "}
                        {version.updatedAt.slice(0, 10)}
                      </p>
                    </article>
                  ))}
                  {!marketSpecVersions.length && (
                    <p className="panel-copy">No saved Market Spec versions yet.</p>
                  )}
                </div>
              )}
            </section>
          )}
        </article>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <Eyebrow>Evidence notebook</Eyebrow>
            <h2>Observed sources and interpretations</h2>
          </div>
          <Status tone="neutral">{workspace.evidence.length}</Status>
        </div>
        {workspace.evidence.length ? (
          <div className="evidence-grid">
            {workspace.evidence.slice(0, 12).map((item) => (
              <a key={item.id} href={item.url} target="_blank" rel="noreferrer">
                <strong>{item.title}</strong>
                <p>{item.excerpt}</p>
                <span>
                  {Math.round(item.confidence * 100)}% confidence ·{" "}
                  {item.retrievedAt.slice(0, 10)}
                </span>
              </a>
            ))}
          </div>
        ) : (
          <EmptyState
            title="No research evidence yet."
            detail="Run Discover to collect source-linked company signals, people, and public contact provenance."
            action={
              <Button onClick={onOpenDiscover}>
                <Radar size={15} /> Open Discover
              </Button>
            }
          />
        )}
      </section>
    </div>
  );
}
