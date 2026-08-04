"use client";

import { useEffect, useState } from "react";
import {
  Archive,
  Building2,
  Check,
  ChevronDown,
  LoaderCircle,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import type { WorkspaceState } from "@/lib/domain";

type WorkspaceSummary = Pick<
  WorkspaceState,
  "id" | "companyName" | "objective" | "updatedAt"
> & {
  workspaceName: string;
  archivedAt?: string;
  sourceCount?: number;
};

type WorkspaceResponse = {
  workspaces: WorkspaceSummary[];
  activeWorkspaceId: string;
  workspace?: WorkspaceState;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    cache: "no-store",
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? "Workspace action failed.");
  return data as T;
}

export function WorkspaceSwitcher({
  workspace,
  onWorkspaceChange,
  onNotice,
}: {
  workspace: WorkspaceState;
  onWorkspaceChange: (workspace: WorkspaceState) => void;
  onNotice: (notice: { tone: "ok" | "error"; text: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"list" | "create" | "settings" | "delete">("list");
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");

  async function load() {
    const result = await request<WorkspaceResponse>("/api/workspaces");
    setWorkspaces(result.workspaces.filter((item) => !item.archivedAt));
  }

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void load().catch((error) =>
        onNotice({ tone: "error", text: error.message }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function switchWorkspace(id: string) {
    try {
      setBusy(id);
      const result = await request<{ workspace: WorkspaceState }>(
        `/api/workspaces/${id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ active: true }),
        },
      );
      onWorkspaceChange(result.workspace);
      setOpen(false);
      onNotice({
        tone: "ok",
        text: `Switched to ${result.workspace.workspaceName}.`,
      });
    } catch (error) {
      onNotice({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not switch workspace.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function submitCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      setBusy("create");
      const result = await request<
        WorkspaceResponse & { workspace: WorkspaceState }
      >("/api/workspaces", {
        method: "POST",
        body: JSON.stringify({
          workspaceName: String(form.get("workspaceName") ?? "").trim(),
          companyName: String(form.get("companyName") ?? "").trim(),
          objective: String(form.get("objective") ?? "").trim(),
        }),
      });
      onWorkspaceChange(result.workspace);
      setWorkspaces(result.workspaces);
      setOpen(false);
      onNotice({
        tone: "ok",
        text: `${result.workspace.workspaceName} created. Add sources from Knowledge.`,
      });
    } catch (error) {
      onNotice({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not create workspace.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function submitSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      setBusy("settings");
      const result = await request<{ workspace: WorkspaceState }>(
        `/api/workspaces/${workspace.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            workspaceName: String(form.get("workspaceName") ?? "").trim(),
            companyName: String(form.get("companyName") ?? "").trim(),
            objective: String(form.get("objective") ?? "").trim(),
          }),
        },
      );
      onWorkspaceChange(result.workspace);
      await load();
      setMode("list");
      onNotice({
        tone: "ok",
        text: "Workspace settings updated without changing its sources.",
      });
    } catch (error) {
      onNotice({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not update workspace.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function archiveWorkspace() {
    if (
      !window.confirm(
        `Archive “${workspace.workspaceName}”? Its sources and GTM records remain stored and are not deleted.`,
      )
    )
      return;
    try {
      setBusy("archive");
      const result = await request<
        WorkspaceResponse & { workspace: WorkspaceState }
      >(`/api/workspaces/${workspace.id}/archive`, { method: "POST" });
      onWorkspaceChange(result.workspace);
      setWorkspaces(result.workspaces.filter((item) => !item.archivedAt));
      setOpen(false);
      onNotice({
        tone: "ok",
        text: "Workspace archived. No records were deleted.",
      });
    } catch (error) {
      onNotice({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not archive workspace.",
      });
    } finally {
      setBusy(null);
    }
  }

  async function deleteWorkspace() {
    try {
      setBusy("delete");
      const result = await request<WorkspaceResponse & { workspace: WorkspaceState; deletedWorkspaceId: string }>(
        `/api/workspaces/${workspace.id}`,
        { method: "DELETE", body: JSON.stringify({ confirmName: deleteConfirmation }) },
      );
      onWorkspaceChange(result.workspace);
      setWorkspaces(result.workspaces.filter((item) => !item.archivedAt));
      setDeleteConfirmation("");
      setOpen(false);
      onNotice({ tone: "ok", text: `Workspace “${workspace.workspaceName}” and its local records were permanently deleted.` });
    } catch (error) {
      onNotice({ tone: "error", text: error instanceof Error ? error.message : "Could not delete workspace." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="workspace-switcher">
      <button
        className="company-spec"
        onClick={() => {
          setOpen((value) => !value);
          setMode("list");
        }}
        aria-expanded={open}
      >
        <span className="eyebrow">Workspace</span>
        <strong>{workspace.workspaceName}</strong>
        <span>
          {workspace.companyName} · {workspace.documents.length} source
          {workspace.documents.length === 1 ? "" : "s"}
        </span>
        <ChevronDown size={15} />
      </button>
      {open && (
        <div
          className="workspace-popover"
          role="dialog"
          aria-label="Workspace switcher"
        >
          <header>
            <div>
              <span className="eyebrow">Workspace control</span>
              <strong>
                {mode === "create"
                  ? "New workspace"
                  : mode === "delete"
                    ? "Delete workspace"
                  : mode === "settings"
                    ? "Workspace settings"
                    : "Switch workspace"}
              </strong>
            </div>
            <button onClick={() => setOpen(false)} aria-label="Close">
              <X size={15} />
            </button>
          </header>
          {mode === "list" && (
            <>
              <div className="workspace-list">
                {workspaces.map((item) => (
                  <button
                    key={item.id}
                    className={item.id === workspace.id ? "active" : ""}
                    disabled={busy !== null}
                    onClick={() => void switchWorkspace(item.id)}
                  >
                    <span className="workspace-list-icon">
                      <Building2 size={15} />
                    </span>
                    <span>
                      <strong>{item.workspaceName}</strong>
                      <small>{item.companyName}</small>
                    </span>
                    {item.id === workspace.id ? (
                      <Check size={14} />
                    ) : busy === item.id ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : null}
                  </button>
                ))}
              </div>
              <footer>
                <button onClick={() => setMode("create")}>
                  <Plus size={14} /> New workspace
                </button>
                <button onClick={() => setMode("settings")}>
                  <Settings2 size={14} /> Settings
                </button>
              </footer>
            </>
          )}
          {mode === "create" && (
            <form className="workspace-form" onSubmit={submitCreate}>
              <label>
                Workspace name
                <input
                  name="workspaceName"
                  required
                  placeholder="Acme Q3 GTM"
                />
              </label>
              <label>
                Company name
                <input name="companyName" required placeholder="Acme" />
              </label>
              <label>
                GTM objective
                <textarea
                  name="objective"
                  required
                  defaultValue="Recruit three paid design partners"
                />
              </label>
              <div>
                <button type="button" onClick={() => setMode("list")}>
                  Back
                </button>
                <button className="primary" disabled={busy !== null}>
                  {busy === "create" ? (
                    <LoaderCircle size={14} className="animate-spin" />
                  ) : (
                    <Plus size={14} />
                  )}{" "}
                  Create
                </button>
              </div>
            </form>
          )}
          {mode === "settings" && (
            <form className="workspace-form" onSubmit={submitSettings}>
              <label>
                Workspace name
                <input
                  name="workspaceName"
                  required
                  defaultValue={workspace.workspaceName}
                />
              </label>
              <label>
                Company name
                <input
                  name="companyName"
                  required
                  defaultValue={workspace.companyName}
                />
              </label>
              <label>
                GTM objective
                <textarea
                  name="objective"
                  required
                  defaultValue={workspace.objective}
                />
              </label>
              <div className="workspace-settings-actions">
                <button
                  type="button"
                  className="archive"
                  onClick={() => void archiveWorkspace()}
                  disabled={busy !== null}
                >
                  <Archive size={14} /> Archive
                </button>
                <button
                  type="button"
                  className="delete"
                  onClick={() => { setDeleteConfirmation(""); setMode("delete"); }}
                  disabled={busy !== null}
                >
                  <Trash2 size={14} /> Delete
                </button>
                <span />
                <button type="button" onClick={() => setMode("list")}>
                  Back
                </button>
                <button className="primary" disabled={busy !== null}>
                  {busy === "settings" ? (
                    <LoaderCircle size={14} className="animate-spin" />
                  ) : (
                    <Pencil size={14} />
                  )}{" "}
                  Save
                </button>
              </div>
            </form>
          )}
          {mode === "delete" && (
            <form className="workspace-form destructive-confirmation" onSubmit={(event) => { event.preventDefault(); void deleteWorkspace(); }}>
              <div className="destructive-copy">
                <Trash2 size={18} />
                <div>
                  <strong>Permanent local deletion</strong>
                  <p>This removes this workspace’s sources, targets, conversations, campaigns, and proof history. Global model and data connections are retained.</p>
                </div>
              </div>
              <label>
                Type <strong>{workspace.workspaceName}</strong> to confirm
                <input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoComplete="off" autoFocus />
              </label>
              <div>
                <button type="button" onClick={() => { setDeleteConfirmation(""); setMode("settings"); }}>Cancel</button>
                <button className="danger" disabled={busy !== null || deleteConfirmation !== workspace.workspaceName}>
                  {busy === "delete" ? <LoaderCircle size={14} className="animate-spin" /> : <Trash2 size={14} />} Delete permanently
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
