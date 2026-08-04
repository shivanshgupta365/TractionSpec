"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  FileText,
  LoaderCircle,
  MessageSquarePlus,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import type { WorkspaceState } from "@/lib/domain";

type ContextMode = "workspace" | "tab" | "selection";
type Thread = {
  id: string;
  title: string;
  contextMode: ContextMode;
  contextRefType?: string;
  contextRefId?: string;
  createdAt: string;
  updatedAt: string;
};
type Message = {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  createdAt: string;
  provider?: string;
  model?: string;
  status?: string;
};
type Citation = {
  id: string;
  messageId?: string;
  label?: string;
  title?: string;
  sourceType?: string;
  sourceId?: string;
  url?: string;
  excerpt?: string;
  page?: number;
};
type Proposal = {
  id: string;
  status: "pending" | "applied" | "rejected" | string;
  title?: string;
  summary?: string;
  actionType?: string;
  before?: unknown;
  after?: unknown;
  requiresConfirmation?: boolean;
  sensitive?: boolean;
};
type ThreadDetail = {
  thread: Thread;
  messages: Message[];
  citations: Citation[];
  proposals: Proposal[];
};

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(payload.error ?? "Spec AI could not complete that action.");
  return payload as T;
}

function proposedValue(value: unknown) {
  if (typeof value === "string") return value;
  return JSON.stringify(value ?? {}, null, 2);
}

export function SpecAiWorkspace({
  workspace,
  currentTab,
  selection,
  onWorkspaceChange,
  onNotice,
}: {
  workspace: WorkspaceState;
  currentTab: string;
  selection?: { type: string; id: string; label: string };
  onWorkspaceChange: (workspace: WorkspaceState) => void;
  onNotice: (notice: { tone: "ok" | "error"; text: string }) => void;
}) {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [contextMode, setContextMode] = useState<ContextMode>("workspace");
  const [draft, setDraft] = useState("");
  const [running, setRunning] = useState<{
    id?: string;
    content: string;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const contextTab =
    currentTab === "spec_ai" && typeof window !== "undefined"
      ? (window.sessionStorage.getItem("tractionspec.spec-ai-context-tab") ??
        "command")
      : currentTab;

  async function loadThreads(selectFirst = false) {
    const result = await json<{ threads: Thread[] }>(
      `/api/spec-ai/threads?workspaceId=${encodeURIComponent(workspace.id)}`,
    );
    setThreads(result.threads);
    if (selectFirst && !threadId && result.threads[0])
      setThreadId(result.threads[0].id);
  }
  async function loadThread(id: string) {
    const result = await json<ThreadDetail>(`/api/spec-ai/threads/${id}?workspaceId=${encodeURIComponent(workspace.id)}`);
    setDetail(result);
    setContextMode(result.thread.contextMode);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setThreadId(null);
      setDetail(null);
      void loadThreads(true).catch((error) =>
        onNotice({ tone: "error", text: error.message }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [workspace.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!threadId) return;
    const timer = window.setTimeout(() => {
      void loadThread(threadId).catch((error) =>
        onNotice({ tone: "error", text: error.message }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!threadId || !detail) return;
    const nextType = detail.thread.contextMode === "tab" ? "tab" : detail.thread.contextMode === "selection" ? selection?.type : undefined;
    const nextId = detail.thread.contextMode === "tab" ? contextTab : detail.thread.contextMode === "selection" ? selection?.id : undefined;
    if (nextId && (detail.thread.contextRefId !== nextId || detail.thread.contextRefType !== nextType)) {
      void changeContext(detail.thread.contextMode);
    }
  }, [contextTab, selection?.id, selection?.type, threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    transcriptRef.current?.scrollTo({
      top: transcriptRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [detail?.messages.length, running?.content]);

  async function createThread() {
    try {
      setBusy("thread");
      const body: Record<string, unknown> = {
        workspaceId: workspace.id,
        title: "New GTM question",
        contextMode,
      };
      if (contextMode === "tab") {
        body.contextRefType = "tab";
        body.contextRefId = contextTab;
      }
      if (contextMode === "selection" && selection) {
        body.contextRefType = selection.type;
        body.contextRefId = selection.id;
      }
      const result = await json<{ thread: Thread }>("/api/spec-ai/threads", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setThreads((items) => [result.thread, ...items]);
      setThreadId(result.thread.id);
      setDetail({
        thread: result.thread,
        messages: [],
        citations: [],
        proposals: [],
      });
    } catch (error) {
      onNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "Could not create chat.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function ensureThread() {
    if (threadId) return threadId;
    const body: Record<string, unknown> = {
      workspaceId: workspace.id,
      title: draft.slice(0, 58) || "GTM question",
      contextMode,
    };
    if (contextMode === "tab") {
      body.contextRefType = "tab";
      body.contextRefId = contextTab;
    }
    if (contextMode === "selection" && selection) {
      body.contextRefType = selection.type;
      body.contextRefId = selection.id;
    }
    const result = await json<{ thread: Thread }>("/api/spec-ai/threads", {
      method: "POST",
      body: JSON.stringify(body),
    });
    setThreads((items) => [result.thread, ...items]);
    setThreadId(result.thread.id);
    setDetail({
      thread: result.thread,
      messages: [],
      citations: [],
      proposals: [],
    });
    return result.thread.id;
  }

  async function sendMessage(event?: React.FormEvent) {
    event?.preventDefault();
    const content = draft.trim();
    if (!content || running) return;
    let id: string;
    try {
      id = await ensureThread();
    } catch (error) {
      onNotice({ tone: "error", text: error instanceof Error ? error.message : "Could not create the Spec AI thread." });
      return;
    }
    const userMessage: Message = {
      id: `optimistic_${Date.now()}`,
      role: "user",
      content,
      createdAt: new Date().toISOString(),
    };
    setDetail((current) =>
      current
        ? { ...current, messages: [...current.messages, userMessage] }
        : current,
    );
    setDraft("");
    setRunning({ content: "" });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const response = await fetch(`/api/spec-ai/threads/${id}/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
        },
        body: JSON.stringify({ workspaceId: workspace.id, content }),
        signal: controller.signal,
      });
      if (!response.ok || !response.body) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error ?? "Spec AI did not start.");
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let eventName = "message";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() ?? "";
        for (const block of blocks) {
          eventName = "message";
          let raw = "";
          for (const line of block.split("\n")) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            if (line.startsWith("data:")) raw += line.slice(5).trim();
          }
          if (!raw) continue;
          const payload = JSON.parse(raw) as Record<string, unknown>;
          const kind = String(payload.type ?? eventName);
          if (kind === "run")
            setRunning((current) => ({
              id: String(payload.runId ?? payload.id ?? current?.id ?? ""),
              content: current?.content ?? "",
            }));
          if (kind === "delta")
            setRunning((current) => ({
              id: current?.id,
              content: `${current?.content ?? ""}${String(payload.delta ?? payload.text ?? "")}`,
            }));
          if (kind === "citations")
            setDetail((current) =>
              current
                ? {
                    ...current,
                    citations: [
                      ...current.citations,
                      ...((payload.citations as Citation[]) ?? []),
                    ],
                  }
                : current,
            );
          if (kind === "proposal")
            setDetail((current) =>
              current
                ? {
                    ...current,
                    proposals: [
                      ...current.proposals.filter(
                        (item) =>
                          item.id !== (payload.proposal as Proposal)?.id,
                      ),
                      payload.proposal as Proposal,
                    ],
                  }
                : current,
            );
          if (kind === "error")
            throw new Error(
              String(payload.error ?? payload.message ?? "Spec AI run failed."),
            );
        }
      }
      await Promise.all([loadThread(id), loadThreads()]);
    } catch (error) {
      if ((error as Error).name !== "AbortError")
        onNotice({
          tone: "error",
          text: error instanceof Error ? error.message : "Spec AI run failed.",
        });
    } finally {
      setRunning(null);
      abortRef.current = null;
    }
  }

  async function cancel() {
    abortRef.current?.abort();
    if (running?.id)
      await json(`/api/spec-ai/runs/${running.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ workspaceId: workspace.id }),
      }).catch(() => undefined);
    setRunning(null);
  }
  async function changeContext(mode: ContextMode) {
    setContextMode(mode);
    if (!threadId) return;
    try {
      const body: Record<string, unknown> = { workspaceId: workspace.id, contextMode: mode };
      if (mode === "tab") {
        body.contextRefType = "tab";
        body.contextRefId = contextTab;
      }
      if (mode === "selection" && selection) {
        body.contextRefType = selection.type;
        body.contextRefId = selection.id;
      }
      const result = await json<{ thread: Thread }>(
        `/api/spec-ai/threads/${threadId}`,
        { method: "PATCH", body: JSON.stringify(body) },
      );
      setDetail((current) =>
        current ? { ...current, thread: result.thread } : current,
      );
      setThreads((items) =>
        items.map((item) =>
          item.id === result.thread.id ? result.thread : item,
        ),
      );
    } catch (error) {
      onNotice({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not update chat context.",
      });
    }
  }
  async function proposalDecision(
    proposal: Proposal,
    decision: "apply" | "reject",
  ) {
    try {
      setBusy(proposal.id);
      if (decision === "reject")
        await json(`/api/spec-ai/proposals/${proposal.id}/apply`, {
          method: "PATCH",
          body: JSON.stringify({ workspaceId: workspace.id, decision: "reject" }),
        });
      else {
        const sensitive = proposal.sensitive || proposal.requiresConfirmation;
        if (
          sensitive &&
          !window.confirm(
            "This action uses credits, changes an external system, archives data, or affects outbound. Apply it now?",
          )
        )
          return;
        const result = await json<{
          proposal: Proposal;
          workspace: WorkspaceState;
        }>(`/api/spec-ai/proposals/${proposal.id}/apply`, {
          method: "POST",
          body: JSON.stringify({ workspaceId: workspace.id, confirmSensitive: Boolean(sensitive) }),
        });
        onWorkspaceChange(result.workspace);
      }
      if (threadId) await loadThread(threadId);
      onNotice({
        tone: "ok",
        text:
          decision === "apply"
            ? "Spec AI change applied and audited."
            : "Proposal rejected.",
      });
    } catch (error) {
      onNotice({
        tone: "error",
        text:
          error instanceof Error ? error.message : "Proposal action failed.",
      });
    } finally {
      setBusy(null);
    }
  }

  const messages = useMemo(
    () =>
      detail?.messages.filter(
        (item) => item.role === "user" || item.role === "assistant",
      ) ?? [],
    [detail],
  );
  return (
    <div className="spec-ai-shell">
      <aside className="spec-ai-threads">
        <header>
          <div>
            <span className="eyebrow">Workspace memory</span>
            <strong>Spec AI threads</strong>
          </div>
          <button
            onClick={() => void createThread()}
            disabled={busy !== null}
            aria-label="New Spec AI thread"
          >
            <MessageSquarePlus size={17} />
          </button>
        </header>
        <div>
          {threads.map((thread) => (
            <button
              key={thread.id}
              className={thread.id === threadId ? "active" : ""}
              onClick={() => setThreadId(thread.id)}
            >
              <strong>{thread.title}</strong>
              <span>
                {thread.contextMode} · {thread.updatedAt.slice(0, 10)}
              </span>
            </button>
          ))}
          {!threads.length && (
            <p>
              No conversations yet. Your first question creates a
              workspace-isolated thread.
            </p>
          )}
        </div>
      </aside>
      <section className="spec-ai-main">
        <header>
          <div>
            <span className="eyebrow">
              GTM intelligence · cited workspace RAG
            </span>
            <h1>Ask the spec. Control the work.</h1>
            <p>
              Spec AI answers from your sources and records, then previews
              structured changes before anything is applied.
            </p>
          </div>
          <div className="spec-ai-context">
            <label>
              Context
              <select
                value={contextMode}
                onChange={(event) =>
                  void changeContext(event.target.value as ContextMode)
                }
              >
                <option value="workspace">Entire workspace</option>
                <option value="tab">Current tab · {contextTab}</option>
                <option value="selection" disabled={!selection}>
                  Selected item{selection ? ` · ${selection.label}` : ""}
                </option>
              </select>
            </label>
          </div>
        </header>
        <div className="spec-ai-transcript" ref={transcriptRef}>
          {!messages.length && !running && (
            <div className="spec-ai-empty">
              <Bot size={34} />
              <h2>What should we prove next?</h2>
              <p>
                Ask about the source material, inspect a target, refine a wedge,
                or request a campaign change. Every factual answer must carry a
                workspace or help citation.
              </p>
              <div>
                {[
                  "What is still an unsupported market claim?",
                  "Propose a narrower paid design-partner campaign.",
                  "How do I run keyless public research safely?",
                ].map((prompt) => (
                  <button key={prompt} onClick={() => setDraft(prompt)}>
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((message) => (
            <article
              key={message.id}
              className={`spec-ai-message ${message.role}`}
            >
              <span>
                {message.role === "assistant" ? <Sparkles size={14} /> : "You"}
              </span>
              <p>{message.content}</p>
              {message.role === "assistant" && (
                <div className="spec-ai-citations">
                  {detail?.citations
                    .filter(
                      (item) =>
                        !item.messageId || item.messageId === message.id,
                    )
                    .map((citation) =>
                      citation.url ? (
                        <a
                          key={citation.id}
                          href={citation.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <FileText size={12} />
                          {citation.label ??
                            citation.title ??
                            citation.sourceId}
                          {citation.page ? ` · p.${citation.page}` : ""}
                        </a>
                      ) : (
                        <span key={citation.id}>
                          <FileText size={12} />
                          {citation.label ??
                            citation.title ??
                            citation.sourceId}
                          {citation.page ? ` · p.${citation.page}` : ""}
                        </span>
                      ),
                    )}
                </div>
              )}
            </article>
          ))}
          {running && (
            <article className="spec-ai-message assistant streaming">
              <span>
                <LoaderCircle size={14} className="animate-spin" />
              </span>
              <p>
                {running.content ||
                  "Retrieving evidence and checking available actions…"}
              </p>
            </article>
          )}
          {detail?.proposals
            .filter((item) => item.status === "pending")
            .map((proposal) => (
              <article className="spec-ai-proposal" key={proposal.id}>
                <header>
                  <span className="eyebrow">Preview before apply</span>
                  <h3>
                    {proposal.title ??
                      proposal.summary ??
                      proposal.actionType ??
                      "Workspace change"}
                  </h3>
                </header>
                <div>
                  <section>
                    <span>Before</span>
                    <pre>{proposedValue(proposal.before)}</pre>
                  </section>
                  <section>
                    <span>After</span>
                    <pre>{proposedValue(proposal.after)}</pre>
                  </section>
                </div>
                <footer>
                  <button
                    onClick={() => void proposalDecision(proposal, "reject")}
                    disabled={busy !== null}
                  >
                    <X size={14} /> Reject
                  </button>
                  <button
                    className="apply"
                    onClick={() => void proposalDecision(proposal, "apply")}
                    disabled={busy !== null}
                  >
                    {busy === proposal.id ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : (
                      <Check size={14} />
                    )}{" "}
                    Apply change
                  </button>
                </footer>
              </article>
            ))}
        </div>
        <form className="spec-ai-composer" onSubmit={sendMessage}>
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void sendMessage();
              }
            }}
            placeholder="Ask about product truth, buyers, targets, outreach, or what TractionSpec should do next…"
          />
          <div>
            <span>
              {workspace.workspaceName} ·{" "}
              {contextMode === "workspace"
                ? "all workspace evidence"
                : contextMode === "tab"
                  ? contextTab
                  : selection?.label}
            </span>
            {running ? (
              <button
                type="button"
                className="stop"
                onClick={() => void cancel()}
              >
                <Square size={14} /> Stop
              </button>
            ) : (
              <button className="send" disabled={!draft.trim()}>
                <Send size={15} /> Ask Spec AI
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
