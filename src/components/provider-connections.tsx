"use client";

import { useEffect, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  TerminalSquare,
  X,
} from "lucide-react";
import type { ProviderName } from "@/lib/domain";

type ApiProvider = "openai" | "anthropic" | "gemini";
type Connection = { connected: boolean; updatedAt?: string; keyHint?: string };
type Connections = Record<ApiProvider, Connection>;
type CliConnection = {
  provider: Extract<ProviderName, "codex_cli" | "claude_cli" | "gemini_cli">;
  label: string;
  authenticated: boolean;
  detail: string;
};
type CustomModelConnection = {
  id: string;
  displayName: string;
  baseUrl: string;
  compatibilityMode: "responses" | "chat_completions";
  modelId: string;
  keyHint?: string;
  live?: boolean;
  testedAt?: string;
  lastError?: string;
  capabilities?: {
    chat: boolean;
    structuredOutput: boolean;
    toolCalling: boolean;
    streaming: boolean;
    nativeWebSearch: boolean;
  };
};
type ActiveConnection = {
  provider: ProviderName;
  label: string;
  customConnectionId?: string;
  modelId?: string;
};

const apiOptions: Array<{
  id: ApiProvider;
  name: string;
  hint: string;
  label: string;
}> = [
  {
    id: "openai",
    name: "OpenAI API",
    hint: "GPT API key",
    label: "OpenAI API",
  },
  {
    id: "anthropic",
    name: "Anthropic API",
    hint: "Claude API key",
    label: "Anthropic API",
  },
  {
    id: "gemini",
    name: "Google AI API",
    hint: "Gemini API key",
    label: "Google AI API",
  },
];
const accountOptions: Array<{
  id: CliConnection["provider"];
  name: string;
  account: string;
  detail: string;
}> = [
  {
    id: "codex_cli",
    name: "ChatGPT",
    account: "ChatGPT account",
    detail:
      "Uses the official Codex browser sign-in flow—no API key required for this local account connection.",
  },
  {
    id: "claude_cli",
    name: "Claude",
    account: "Claude account",
    detail:
      "Uses Claude Code’s official browser sign-in flow, including eligible Pro and Max accounts.",
  },
  {
    id: "gemini_cli",
    name: "Gemini",
    account: "Google account",
    detail:
      "Uses Gemini CLI’s official Google sign-in flow and keeps its credential on this Mac.",
  },
];

export function ProviderConnections({
  onClose,
  onConnectionChange,
  onShowData,
}: {
  onClose: () => void;
  onConnectionChange: (connection: ActiveConnection) => void;
  onShowData?: () => void;
}) {
  const [connections, setConnections] = useState<Connections | null>(null);
  const [cliConnections, setCliConnections] = useState<CliConnection[]>([]);
  const [customConnections, setCustomConnections] = useState<
    CustomModelConnection[]
  >([]);
  const [keys, setKeys] = useState<Partial<Record<ApiProvider, string>>>({});
  const [customDraft, setCustomDraft] = useState<{
    displayName: string;
    baseUrl: string;
    compatibilityMode: "responses" | "chat_completions";
    modelId: string;
    apiKey: string;
  }>({
    displayName: "",
    baseUrl: "http://127.0.0.1:11434/v1",
    compatibilityMode: "chat_completions",
    modelId: "",
    apiKey: "",
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function load() {
    const [response, customResponse] = await Promise.all([
      fetch("/api/providers", { cache: "no-store" }),
      fetch("/api/model-connections/custom", { cache: "no-store" }),
    ]);
    const [data, customData] = await Promise.all([
      response.json() as Promise<{
        connections?: Connections;
        cliConnections?: CliConnection[];
        error?: string;
      }>,
      customResponse.json() as Promise<{
        connections?: CustomModelConnection[];
        error?: string;
      }>,
    ]);
    if (!response.ok)
      throw new Error(data.error ?? "Could not load connections.");
    if (!customResponse.ok)
      throw new Error(
        customData.error ?? "Could not load custom model connections.",
      );
    setConnections(data.connections ?? null);
    setCliConnections(data.cliConnections ?? []);
    setCustomConnections(customData.connections ?? []);
  }
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load().catch((error) => setNotice(error.message));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function save(provider: ApiProvider) {
    const apiKey = keys[provider]?.trim();
    if (!apiKey) {
      setNotice(
        `Paste a ${apiOptions.find((item) => item.id === provider)?.hint ?? "provider"} first.`,
      );
      return;
    }
    try {
      setBusy(provider);
      setNotice(null);
      const response = await fetch("/api/providers", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, apiKey }),
      });
      const data = (await response.json()) as {
        connections?: Connections;
        cliConnections?: CliConnection[];
        error?: string;
      };
      if (!response.ok)
        throw new Error(data.error ?? "Could not save this key.");
      setConnections(data.connections ?? null);
      setCliConnections(data.cliConnections ?? []);
      setKeys((current) => ({ ...current, [provider]: "" }));
      const option = apiOptions.find((item) => item.id === provider)!;
      onConnectionChange({ provider, label: option.label });
      setNotice(
        `${option.name} key saved locally and encrypted. It is now the active model connection.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Could not save this key.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(provider: ApiProvider) {
    if (!window.confirm(`Remove the ${apiOptions.find((item) => item.id === provider)?.name ?? provider} key from macOS Keychain? Workspaces selecting it will be blocked until another model is chosen.`)) return;
    try {
      setBusy(provider);
      setNotice(null);
      const response = await fetch(`/api/providers?provider=${provider}`, {
        method: "DELETE",
      });
      const data = (await response.json()) as {
        connections?: Connections;
        cliConnections?: CliConnection[];
        error?: string;
      };
      if (!response.ok)
        throw new Error(data.error ?? "Could not remove this key.");
      setConnections(data.connections ?? null);
      setCliConnections(data.cliConnections ?? []);
      setNotice("Local API key removed.");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Could not remove this key.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function startAccountSignIn(provider: (typeof accountOptions)[number]) {
    try {
      setBusy(provider.id);
      setNotice(null);
      const response = await fetch("/api/providers/cli-login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: provider.id }),
      });
      const data = (await response.json()) as {
        message?: string;
        error?: string;
      };
      if (!response.ok)
        throw new Error(data.error ?? "Could not start account sign-in.");
      setNotice(
        data.message ??
          `Finish the ${provider.account} sign-in, then click Sync.`,
      );
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not start account sign-in.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function syncAccount(provider: (typeof accountOptions)[number]) {
    try {
      setBusy(`sync-${provider.id}`);
      setNotice(null);
      const response = await fetch("/api/providers/cli-sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: provider.id }),
      });
      const data = (await response.json()) as {
        connection?: CliConnection;
        error?: string;
      };
      if (!response.ok || !data.connection)
        throw new Error(data.error ?? "Could not sync this account.");
      setCliConnections((current) =>
        current.map((item) =>
          item.provider === provider.id ? data.connection! : item,
        ),
      );
      if (data.connection.authenticated) {
        onConnectionChange({
          provider: provider.id,
          label: data.connection.label,
        });
        setNotice(
          `${data.connection.label} is live and now active for this workspace.`,
        );
      } else setNotice(data.connection.detail);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Could not sync this account.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function saveCustom() {
    if (
      !customDraft.displayName.trim() ||
      !customDraft.baseUrl.trim() ||
      !customDraft.modelId.trim()
    ) {
      setNotice("Add a connection name, base URL, and model ID.");
      return;
    }
    try {
      setBusy("custom-save");
      setNotice(null);
      const response = await fetch("/api/model-connections/custom", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(customDraft),
      });
      const data = (await response.json()) as {
        connection?: CustomModelConnection;
        error?: string;
      };
      if (!response.ok || !data.connection)
        throw new Error(data.error ?? "Could not save custom model.");
      setCustomConnections((items) => [
        data.connection!,
        ...items.filter((item) => item.id !== data.connection!.id),
      ]);
      setCustomDraft((current) => ({
        ...current,
        displayName: "",
        modelId: "",
        apiKey: "",
      }));
      setNotice(
        "Custom API metadata saved; any bearer secret is secured in macOS Keychain. Test it before use.",
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Could not save custom model.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function testCustom(connection: CustomModelConnection) {
    try {
      setBusy(`custom-test-${connection.id}`);
      setNotice(null);
      const response = await fetch(
        `/api/model-connections/custom/${connection.id}/test`,
        { method: "POST" },
      );
      const data = (await response.json()) as {
        connection?: CustomModelConnection;
        error?: string;
      };
      if (!response.ok || !data.connection)
        throw new Error(data.error ?? "Capability test failed.");
      setCustomConnections((items) =>
        items.map((item) =>
          item.id === connection.id ? data.connection! : item,
        ),
      );
      setNotice(
        data.connection.live
          ? `${data.connection.displayName} is live. Capabilities were detected from real requests.`
          : (data.connection.lastError ?? "Capability test did not pass."),
      );
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Capability test failed.",
      );
    } finally {
      setBusy(null);
    }
  }

  async function removeCustom(connection: CustomModelConnection) {
    if (
      !window.confirm(
        `Remove “${connection.displayName}”? This removes its Keychain secret and connection metadata.`,
      )
    )
      return;
    try {
      setBusy(`custom-remove-${connection.id}`);
      const response = await fetch(
        `/api/model-connections/custom?id=${encodeURIComponent(connection.id)}`,
        { method: "DELETE" },
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error ?? "Could not remove custom model.");
      setCustomConnections((items) =>
        items.filter((item) => item.id !== connection.id),
      );
      setNotice(`${connection.displayName} removed.`);
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "Could not remove custom model.",
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Provider connections"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-stone-700 bg-[var(--paper)] p-5 shadow-2xl md:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="mono text-[10px] font-bold uppercase tracking-[.15em] text-lime-800">
              Connection Centre · Model Access
            </p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight">
              Connect an account, API, or local model.
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-stone-600">
              Use official account sign-in, a direct provider key, or an
              OpenAI-compatible custom endpoint. Secrets remain in macOS
              Keychain.
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded p-2 hover:bg-stone-200"
            aria-label="Close connections"
          >
            <X size={18} />
          </button>
        </div>
        <div
          className="-mx-5 mt-5 flex border-y hairline px-5 md:-mx-6 md:px-6"
          aria-label="Connection Centre sections"
        >
          <button className="tab-button active">Model Access</button>
          <button className="tab-button" onClick={onShowData}>
            Data Access
          </button>
        </div>
        {notice && (
          <div
            className={`mt-4 flex gap-2 rounded-lg border px-3 py-2 text-sm ${notice.includes("Could not") || notice.includes("Paste") || notice.includes("not confirmed") ? "border-red-300 bg-red-50 text-red-800" : "border-lime-300 bg-lime-50 text-lime-900"}`}
          >
            <CheckCircle2 className="mt-0.5 shrink-0" size={15} />
            {notice}
          </div>
        )}
        <section className="mt-6">
          <div className="flex items-center gap-2">
            <TerminalSquare size={16} />
            <h3 className="font-bold">Account sign-in</h3>
          </div>
          <p className="mt-1 text-xs leading-5 text-stone-500">
            This opens the provider’s account sign-in in your browser. After
            approval, click Sync; only a confirmed local credential is shown as
            live.
          </p>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            {accountOptions.map((provider) => {
              const status = cliConnections.find(
                (item) => item.provider === provider.id,
              );
              const live = status?.authenticated;
              return (
                <article
                  key={provider.id}
                  className={`rounded-lg border p-3 ${live ? "border-lime-500 bg-lime-100" : "hairline bg-white/55"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold">{provider.name}</p>
                      <p className="mt-1 mono text-[10px] text-stone-500">
                        {provider.account}
                      </p>
                    </div>
                    {live && (
                      <span className="rounded bg-lime-400 px-2 py-1 mono text-[9px] font-black uppercase text-black">
                        Live
                      </span>
                    )}
                  </div>
                  <p className="mt-3 min-h-14 text-xs leading-5 text-stone-600">
                    {live ? status?.detail : provider.detail}
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      disabled={busy !== null}
                      onClick={() => startAccountSignIn(provider)}
                      className="rounded border hairline bg-white px-2 py-2 text-xs font-bold hover:bg-stone-100 disabled:opacity-50"
                    >
                      {busy === provider.id ? (
                        <LoaderCircle
                          className="mx-auto animate-spin"
                          size={14}
                        />
                      ) : live ? (
                        "Sign in again"
                      ) : (
                        "Sign in"
                      )}
                    </button>
                    <button
                      disabled={busy !== null}
                      onClick={() => syncAccount(provider)}
                      className="signal inline-flex items-center justify-center gap-1 rounded px-2 py-2 text-xs font-bold text-black disabled:opacity-50"
                    >
                      {busy === `sync-${provider.id}` ? (
                        <LoaderCircle className="animate-spin" size={14} />
                      ) : (
                        <RefreshCw size={13} />
                      )}{" "}
                      Sync
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
        <section className="mt-6 border-t hairline pt-5">
          <div className="flex items-center gap-2">
            <KeyRound size={16} />
            <h3 className="font-bold">Direct API keys</h3>
          </div>
          <p className="mt-1 text-xs leading-5 text-stone-500">
            Use this only when you want your provider API account to fund runs
            directly.
          </p>
          <div className="mt-3 space-y-3">
            {apiOptions.map((provider) => {
              const status = connections?.[provider.id];
              return (
                <article
                  key={provider.id}
                  className="rounded-lg border hairline bg-white/55 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-bold">{provider.name}</p>
                      <p className="mt-1 text-xs text-stone-500">
                        {status?.connected
                          ? `Connected ${status.keyHint ?? ""}`
                          : `Paste a ${provider.hint}`}
                      </p>
                    </div>
                    {status?.connected ? (
                      <button
                        disabled={busy === provider.id}
                        onClick={() => disconnect(provider.id)}
                        className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-800 disabled:opacity-50"
                      >
                        Remove
                      </button>
                    ) : (
                      <span className="mono text-[10px] uppercase text-stone-500">
                        Not connected
                      </span>
                    )}
                  </div>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={keys[provider.id] ?? ""}
                      onChange={(event) =>
                        setKeys((current) => ({
                          ...current,
                          [provider.id]: event.target.value,
                        }))
                      }
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      className="min-w-0 flex-1 rounded border hairline bg-white px-3 py-2 text-sm"
                      placeholder={
                        status?.connected
                          ? `Replace ${provider.hint}`
                          : provider.hint
                      }
                    />
                    <button
                      disabled={busy !== null}
                      onClick={() => save(provider.id)}
                      className="signal rounded px-3 py-2 text-sm font-bold text-black disabled:opacity-50"
                    >
                      {busy === provider.id ? (
                        <LoaderCircle className="animate-spin" size={16} />
                      ) : status?.connected ? (
                        "Replace"
                      ) : (
                        "Save key"
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
        <section className="mt-6 border-t hairline pt-5">
          <div className="flex items-center gap-2">
            <TerminalSquare size={16} />
            <h3 className="font-bold">Custom API</h3>
          </div>
          <p className="mt-1 text-xs leading-5 text-stone-500">
            Connect a free gateway or local OpenAI-compatible service. HTTPS is
            required except for explicit loopback HTTP; unsafe and link-local
            endpoints are rejected.
          </p>
          <article className="mt-3 rounded-lg border hairline bg-white/55 p-4">
            <div className="grid gap-2 md:grid-cols-2">
              <input
                value={customDraft.displayName}
                onChange={(event) =>
                  setCustomDraft((current) => ({
                    ...current,
                    displayName: event.target.value,
                  }))
                }
                className="rounded border hairline bg-white px-3 py-2 text-sm"
                placeholder="Connection display name"
              />
              <input
                value={customDraft.modelId}
                onChange={(event) =>
                  setCustomDraft((current) => ({
                    ...current,
                    modelId: event.target.value,
                  }))
                }
                className="rounded border hairline bg-white px-3 py-2 text-sm"
                placeholder="Model ID"
              />
              <input
                value={customDraft.baseUrl}
                onChange={(event) =>
                  setCustomDraft((current) => ({
                    ...current,
                    baseUrl: event.target.value,
                  }))
                }
                className="rounded border hairline bg-white px-3 py-2 text-sm md:col-span-2"
                placeholder="https://gateway.example/v1 or http://127.0.0.1:11434/v1"
              />
              <select
                value={customDraft.compatibilityMode}
                onChange={(event) =>
                  setCustomDraft((current) => ({
                    ...current,
                    compatibilityMode: event.target.value as
                      | "responses"
                      | "chat_completions",
                  }))
                }
                className="rounded border hairline bg-white px-3 py-2 text-sm"
              >
                <option value="responses">Responses API</option>
                <option value="chat_completions">Chat Completions</option>
              </select>
              <input
                value={customDraft.apiKey}
                onChange={(event) =>
                  setCustomDraft((current) => ({
                    ...current,
                    apiKey: event.target.value,
                  }))
                }
                type="password"
                className="rounded border hairline bg-white px-3 py-2 text-sm"
                placeholder="Bearer API key · optional"
              />
            </div>
            <button
              disabled={busy !== null}
              onClick={() => void saveCustom()}
              className="signal mt-3 inline-flex w-full items-center justify-center gap-2 rounded px-3 py-2 text-sm font-bold text-black disabled:opacity-50"
            >
              {busy === "custom-save" ? (
                <LoaderCircle className="animate-spin" size={15} />
              ) : (
                <KeyRound size={15} />
              )}{" "}
              Save custom connection
            </button>
          </article>
          <div className="mt-3 space-y-2">
            {customConnections.map((connection) => (
              <article
                key={connection.id}
                className="rounded-lg border hairline bg-white/55 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <strong>{connection.displayName}</strong>
                      <span
                        className={`connection-pill ${connection.live ? "live" : connection.testedAt ? "saved" : "off"}`}
                      >
                        {connection.live
                          ? "Live"
                          : connection.testedAt
                            ? "Tested"
                            : "Saved"}
                      </span>
                    </div>
                    <p className="mt-1 break-all text-xs text-stone-500">
                      {connection.compatibilityMode.replaceAll("_", " ")} ·{" "}
                      {connection.modelId} · {connection.baseUrl}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      disabled={busy !== null}
                      onClick={() => void testCustom(connection)}
                      className="rounded border hairline bg-white px-3 py-2 text-xs font-bold"
                    >
                      {busy === `custom-test-${connection.id}` ? (
                        <LoaderCircle className="animate-spin" size={13} />
                      ) : (
                        "Test"
                      )}
                    </button>
                    <button
                      disabled={!connection.live || busy !== null}
                      onClick={() =>
                        onConnectionChange({
                          provider: "openai",
                          label: connection.displayName,
                          customConnectionId: connection.id,
                          modelId: connection.modelId,
                        })
                      }
                      className="signal rounded px-3 py-2 text-xs font-bold text-black"
                    >
                      Use here
                    </button>
                    <button
                      disabled={busy !== null}
                      onClick={() => void removeCustom(connection)}
                      className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs font-bold text-red-800"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                {connection.capabilities && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {Object.entries(connection.capabilities).map(
                      ([name, available]) => (
                        <span
                          key={name}
                          className={`capability ${available ? "" : "opacity-40"}`}
                        >
                          {name.replaceAll(/([A-Z])/g, " $1")} ·{" "}
                          {available ? "yes" : "no"}
                        </span>
                      ),
                    )}
                  </div>
                )}
                {connection.lastError && (
                  <p className="mt-2 text-xs text-red-700">
                    {connection.lastError}
                  </p>
                )}
              </article>
            ))}
            {!customConnections.length && (
              <p className="rounded border border-dashed hairline p-4 text-xs text-stone-500">
                No custom endpoints yet. Keyless loopback models are supported
                when they expose an OpenAI-compatible API.
              </p>
            )}
          </div>
        </section>
        <div className="mt-6 flex justify-end">
          <button
            onClick={onClose}
            className="rounded-lg bg-black px-4 py-2 text-sm font-bold text-white"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
