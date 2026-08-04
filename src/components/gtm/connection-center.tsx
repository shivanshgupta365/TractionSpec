"use client";

import { useEffect, useState } from "react";
import {
  Check,
  KeyRound,
  LoaderCircle,
  Mail,
  PlugZap,
  RefreshCw,
  X,
} from "lucide-react";
import type { DataProviderName, ProviderName } from "@/lib/domain";
import { ProviderConnections } from "@/components/provider-connections";

export type DataConnection = {
  provider: DataProviderName;
  saved: boolean;
  credentialAvailable: boolean;
  testedAt?: string;
  live: boolean;
  keyHint?: string;
  capabilities: string[];
  quota?: Record<string, unknown>;
  lastError?: string;
  updatedAt?: string;
};
export type DataConnectionMap = Record<DataProviderName, DataConnection>;
type GmailConfig = {
  configured: boolean;
  clientIdHint?: string;
  clientSecretStored: boolean;
};
type ResearchPolicy = {
  workspaceId: string;
  mode: "licensed" | "model_search" | "public_crawl" | "hybrid";
  seedUrls: string[];
  maxDepth: number;
  maxPages: number;
  crawlDelayMs: number;
  updatedAt: string;
};

const providers: Array<{
  id: DataProviderName;
  label: string;
  description: string;
}> = [
  {
    id: "brave",
    label: "Brave Search",
    description: "Company discovery and public buying signals.",
  },
  {
    id: "hunter",
    label: "Hunter",
    description:
      "Company discovery, public work emails, sources, and verification.",
  },
  {
    id: "prospeo",
    label: "Prospeo",
    description:
      "Role-matched people plus optional email and mobile enrichment.",
  },
  {
    id: "apollo",
    label: "Apollo",
    description:
      "People search followed by a separate person-match enrichment.",
  },
  {
    id: "pdl",
    label: "People Data Labs",
    description: "People search and licensed contact coverage.",
  },
];

export function ConnectionCenter({
  workspaceId,
  onClose,
  onModelChange,
  onDataChange,
}: {
  workspaceId: string;
  onClose: () => void;
  onModelChange: (connection: {
    provider: ProviderName;
    label: string;
    customConnectionId?: string;
    modelId?: string;
  }) => void;
  onDataChange: (connections: DataConnectionMap) => void;
}) {
  const [tab, setTab] = useState<"data" | "models">("models");
  const [connections, setConnections] = useState<DataConnectionMap | null>(
    null,
  );
  const [gmailConfig, setGmailConfig] = useState<GmailConfig | null>(null);
  const [policy, setPolicy] = useState<ResearchPolicy | null>(null);
  const [seedUrls, setSeedUrls] = useState("");
  const [keys, setKeys] = useState<Partial<Record<DataProviderName, string>>>(
    {},
  );
  const [gmailClientId, setGmailClientId] = useState("");
  const [gmailClientSecret, setGmailClientSecret] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    const [connectionsResponse, gmailResponse, policyResponse] =
      await Promise.all([
        fetch("/api/data-connections", { cache: "no-store" }),
        fetch("/api/gmail/config", { cache: "no-store" }),
        fetch(`/api/workspaces/${workspaceId}/research-policy`, {
          cache: "no-store",
        }),
      ]);
    const [connectionsData, gmailData, policyData] = await Promise.all([
      connectionsResponse.json(),
      gmailResponse.json(),
      policyResponse.json(),
    ]);
    if (!connectionsResponse.ok)
      throw new Error(
        connectionsData.error ?? "Could not load data connections.",
      );
    if (!gmailResponse.ok)
      throw new Error(gmailData.error ?? "Could not load Gmail configuration.");
    if (!policyResponse.ok)
      throw new Error(
        policyData.error ?? "Could not load workspace research policy.",
      );
    setConnections(connectionsData.connections);
    setGmailConfig(gmailData.config);
    setPolicy(policyData.policy);
    setSeedUrls((policyData.policy?.seedUrls ?? []).join("\n"));
    onDataChange(connectionsData.connections);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load().catch((error) => setNotice(error.message));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function mutate(provider: DataProviderName, input: RequestInit) {
    if (input.method === "DELETE" && !window.confirm(`Remove the ${provider} credential from macOS Keychain? Workspaces using it will fall back to other configured research sources.`)) return;
    try {
      setBusy(provider);
      setNotice(null);
      const response = await fetch(
        input.method === "DELETE"
          ? `/api/data-connections?provider=${provider}`
          : "/api/data-connections",
        {
          ...input,
          headers: { "content-type": "application/json" },
        },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error ?? "Connection update failed.");
      setConnections(data.connections);
      onDataChange(data.connections);
      setKeys((current) => ({ ...current, [provider]: "" }));
      setNotice(
        input.method === "DELETE"
          ? `${provider} disconnected.`
          : input.body && String(input.body).includes('"action":"test"')
            ? `${provider} is live.`
            : `${provider} saved in macOS Keychain. Test it before discovery.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Connection update failed.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function saveGmailConfig() {
    try {
      setBusy("gmail");
      setNotice(null);
      const response = await fetch("/api/gmail/config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientId: gmailClientId,
          clientSecret: gmailClientSecret,
        }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error ?? "Could not save Gmail OAuth settings.");
      setGmailConfig(data.config);
      setGmailClientId("");
      setGmailClientSecret("");
      setNotice(
        "Gmail OAuth configuration is secured in macOS Keychain. Continue with Google sign-in.",
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not save Gmail OAuth settings.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function removeGmailConfig() {
    if (!window.confirm("Remove the Google OAuth client configuration from macOS Keychain? Existing Gmail sending and sync will stop until it is reconnected.")) return;
    try {
      setBusy("gmail");
      const response = await fetch("/api/gmail/config", { method: "DELETE" });
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error ?? "Could not remove Gmail OAuth settings.");
      setGmailConfig(data.config);
      setNotice("Gmail OAuth application settings removed from Keychain.");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not remove Gmail OAuth settings.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function updatePolicy(patch: Partial<ResearchPolicy>) {
    try {
      setBusy("policy");
      setNotice(null);
      const response = await fetch(
        `/api/workspaces/${workspaceId}/research-policy`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        },
      );
      const data = (await response.json()) as {
        policy?: ResearchPolicy;
        error?: string;
      };
      if (!response.ok || !data.policy)
        throw new Error(data.error ?? "Could not update research policy.");
      setPolicy(data.policy);
      setSeedUrls(data.policy.seedUrls.join("\n"));
      setNotice("Research policy saved for this workspace.");
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not update research policy.",
      );
    } finally {
      setBusy(null);
    }
  }

  if (tab === "models")
    return (
      <ProviderConnections
        onClose={onClose}
        onConnectionChange={onModelChange}
        onShowData={() => setTab("data")}
      />
    );

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/55 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Connection Centre"
    >
      <section className="max-h-[92vh] w-full max-w-4xl overflow-y-auto border border-stone-700 bg-[var(--paper)] shadow-2xl">
        <header className="sticky top-0 z-10 flex items-start justify-between border-b hairline bg-[var(--paper)] p-6">
          <div>
            <p className="eyebrow">Connection Centre</p>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight">
              Control how TractionSpec reaches the market.
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-stone-600">
              Credentials stay in macOS Keychain. Research policy is selected
              per workspace; green means a live capability test succeeded.
            </p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </header>
        <div
          className="flex border-b hairline px-6"
          aria-label="Connection Centre sections"
        >
          <button className="tab-button" onClick={() => setTab("models")}>
            Model Access
          </button>
          <button className="tab-button active" onClick={() => setTab("data")}>
            Data Access
          </button>
        </div>
        {notice && (
          <p
            className={`mx-6 mt-5 border px-3 py-2 text-sm ${/failed|reject|invalid|missing|could not/i.test(notice) ? "border-red-300 bg-red-50 text-red-800" : "border-lime-400 bg-lime-100 text-lime-950"}`}
          >
            {notice}
          </p>
        )}
        <section className="border-b hairline bg-[var(--surface)] p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="eyebrow">Workspace research policy</p>
              <h3 className="mt-2 text-lg font-semibold">
                Choose the evidence waterfall.
              </h3>
              <p className="mt-1 max-w-2xl text-sm leading-5 text-stone-600">
                Hybrid uses licensed providers first, then model-native search
                citations, then a robots-compliant public crawl. If search is
                unavailable, add public seed domains instead of receiving
                fabricated targets.
              </p>
            </div>
            <span className="connection-pill live">
              {policy?.mode ?? "hybrid"}
            </span>
          </div>
          <div className="mt-4 grid gap-2 md:grid-cols-4">
            {(
              [
                [
                  "hybrid",
                  "Hybrid",
                  "Best available sources, with explicit fallbacks.",
                ],
                [
                  "licensed",
                  "Licensed/API",
                  "Only connected discovery and enrichment APIs.",
                ],
                [
                  "model_search",
                  "Model search",
                  "Connected model-native search with citations.",
                ],
                [
                  "public_crawl",
                  "Public crawl",
                  "Seed URLs, sitemaps, RSS, and public pages.",
                ],
              ] as const
            ).map(([mode, label, detail]) => (
              <button
                key={mode}
                className={`research-mode ${policy?.mode === mode ? "active" : ""}`}
                disabled={busy !== null}
                onClick={() => void updatePolicy({ mode })}
              >
                <strong>{label}</strong>
                <span>{detail}</span>
              </button>
            ))}
          </div>
          <div className="mt-3 grid gap-2 md:grid-cols-[1fr_auto]">
            <label className="grid gap-1 text-xs font-semibold text-stone-600">
              Public seed domains or URLs
              <textarea
                value={seedUrls}
                onChange={(event) => setSeedUrls(event.target.value)}
                className="min-h-20 resize-y border hairline bg-white p-3 font-mono text-xs font-normal text-stone-900 outline-none"
                placeholder={
                  "https://acme.com\nhttps://example.org/sitemap.xml"
                }
              />
            </label>
            <button
              className="button secondary self-end"
              disabled={busy !== null}
              onClick={() =>
                void updatePolicy({
                  seedUrls: seedUrls
                    .split(/\n|,/)
                    .map((item) => item.trim())
                    .filter(Boolean),
                })
              }
            >
              {busy === "policy" ? (
                <LoaderCircle size={14} className="animate-spin" />
              ) : (
                <Check size={14} />
              )}{" "}
              Save policy
            </button>
          </div>
        </section>
        <div className="grid gap-px bg-[var(--line)] md:grid-cols-2">
          {providers.map((provider) => {
            const state = connections?.[provider.id];
            return (
              <article key={provider.id} className="bg-[var(--surface)] p-6">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <PlugZap size={16} />
                      <h3 className="font-semibold">{provider.label}</h3>
                    </div>
                    <p className="mt-2 text-sm leading-5 text-stone-600">
                      {provider.description}
                    </p>
                  </div>
                  <span
                    className={`connection-pill ${state?.live ? "live" : state?.credentialAvailable ? "saved" : "off"}`}
                  >
                    {state?.live
                      ? "Live"
                      : state?.credentialAvailable
                        ? "Saved"
                        : "Off"}
                  </span>
                </div>
                <div className="mt-4 flex flex-wrap gap-1.5">
                  {(state?.capabilities ?? []).map((capability) => (
                    <span key={capability} className="capability">
                      {capability.replaceAll("_", " ")}
                    </span>
                  ))}
                </div>
                {state?.lastError && (
                  <p className="mt-3 text-xs text-red-700">{state.lastError}</p>
                )}
                <div className="mt-5 flex gap-2">
                  <label className="flex min-w-0 flex-1 items-center gap-2 border hairline bg-white px-3">
                    <KeyRound size={14} className="shrink-0 text-stone-400" />
                    <input
                      type="password"
                      value={keys[provider.id] ?? ""}
                      onChange={(event) =>
                        setKeys((current) => ({
                          ...current,
                          [provider.id]: event.target.value,
                        }))
                      }
                      className="min-w-0 flex-1 bg-transparent py-2.5 text-sm outline-none"
                      placeholder={
                        state?.keyHint
                          ? `Replace ${state.keyHint}`
                          : `${provider.label} API key`
                      }
                    />
                  </label>
                  <button
                    className="button primary"
                    disabled={busy !== null || !keys[provider.id]?.trim()}
                    onClick={() =>
                      mutate(provider.id, {
                        method: "POST",
                        body: JSON.stringify({
                          provider: provider.id,
                          apiKey: keys[provider.id],
                        }),
                      })
                    }
                  >
                    {busy === provider.id ? (
                      <LoaderCircle className="animate-spin" size={15} />
                    ) : (
                      <Check size={15} />
                    )}{" "}
                    Save
                  </button>
                </div>
                {state?.credentialAvailable && (
                  <div className="mt-2 flex gap-2">
                    <button
                      className="button secondary flex-1"
                      disabled={busy !== null}
                      onClick={() =>
                        mutate(provider.id, {
                          method: "POST",
                          body: JSON.stringify({
                            provider: provider.id,
                            action: "test",
                          }),
                        })
                      }
                    >
                      <RefreshCw size={14} /> Test connection
                    </button>
                    <button
                      className="button danger"
                      disabled={busy !== null}
                      onClick={() => mutate(provider.id, { method: "DELETE" })}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </article>
            );
          })}
          <article className="bg-[var(--surface)] p-6 md:col-span-2">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Mail size={16} />
                  <h3 className="font-semibold">Gmail sender</h3>
                </div>
                <p className="mt-2 text-sm leading-5 text-stone-600">
                  Add a Google OAuth desktop/web client once, then use official
                  Google sign-in. Refresh tokens stay in Keychain; TractionSpec
                  retains mailbox metadata, not message bodies.
                </p>
              </div>
              <span
                className={`connection-pill ${gmailConfig?.configured ? "saved" : "off"}`}
              >
                {gmailConfig?.configured ? "Configured" : "Off"}
              </span>
            </div>
            {gmailConfig?.configured && (
              <p className="mt-3 text-xs text-stone-500">
                OAuth client {gmailConfig.clientIdHint}
                {gmailConfig.clientSecretStored
                  ? " · client secret stored"
                  : " · PKCE public client"}
              </p>
            )}
            <div className="mt-5 grid gap-2 md:grid-cols-[1fr_1fr_auto]">
              <label className="flex items-center gap-2 border hairline bg-white px-3">
                <KeyRound size={14} className="text-stone-400" />
                <input
                  value={gmailClientId}
                  onChange={(event) => setGmailClientId(event.target.value)}
                  className="min-w-0 flex-1 bg-transparent py-2.5 text-sm outline-none"
                  placeholder={
                    gmailConfig?.clientIdHint
                      ? `Replace ${gmailConfig.clientIdHint}`
                      : "Google OAuth client ID"
                  }
                />
              </label>
              <label className="flex items-center gap-2 border hairline bg-white px-3">
                <KeyRound size={14} className="text-stone-400" />
                <input
                  type="password"
                  value={gmailClientSecret}
                  onChange={(event) => setGmailClientSecret(event.target.value)}
                  className="min-w-0 flex-1 bg-transparent py-2.5 text-sm outline-none"
                  placeholder="Client secret (optional for PKCE desktop client)"
                />
              </label>
              <button
                className="button primary"
                disabled={busy !== null || !gmailClientId.trim()}
                onClick={saveGmailConfig}
              >
                {busy === "gmail" ? (
                  <LoaderCircle className="animate-spin" size={15} />
                ) : (
                  <Check size={15} />
                )}{" "}
                Save
              </button>
            </div>
            {gmailConfig?.configured && (
              <div className="mt-2 flex gap-2">
                <a className="button primary flex-1" href="/api/gmail/connect">
                  <Mail size={14} /> Continue with Google
                </a>
                <button
                  className="button danger"
                  disabled={busy !== null}
                  onClick={removeGmailConfig}
                >
                  Remove OAuth config
                </button>
              </div>
            )}
          </article>
        </div>
      </section>
    </div>
  );
}
