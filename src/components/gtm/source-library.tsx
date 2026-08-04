"use client";

import { useEffect, useRef, useState } from "react";
import {
  FilePlus2,
  FileText,
  History,
  LoaderCircle,
  Trash2,
  Upload,
} from "lucide-react";
import type { SourceRecord, SourceVersion, WorkspaceState } from "@/lib/domain";

type SourceWithVersions = SourceRecord & { versions: SourceVersion[] };

export function SourceLibrary({
  workspace,
  onAdd,
  onWorkspaceChange,
  onNotice,
}: {
  workspace: WorkspaceState;
  onAdd: () => void;
  onWorkspaceChange: (workspace: WorkspaceState) => void;
  onNotice: (notice: { tone: "ok" | "error"; text: string }) => void;
}) {
  const [sources, setSources] = useState<SourceWithVersions[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const [replaceSourceId, setReplaceSourceId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SourceWithVersions | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");

  async function load() {
    const response = await fetch(`/api/workspaces/${workspace.id}/sources`, {
      cache: "no-store",
    });
    const data = (await response.json()) as {
      sources?: SourceWithVersions[];
      error?: string;
    };
    if (!response.ok)
      throw new Error(data.error ?? "Could not load source versions.");
    setSources(data.sources ?? []);
  }
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load().catch((error) =>
        onNotice({ tone: "error", text: error.message }),
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [workspace.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function replace(file?: File) {
    if (!file || !replaceSourceId) return;
    try {
      setBusy(replaceSourceId);
      const form = new FormData();
      form.append("file", file);
      const response = await fetch(
        `/api/workspaces/${workspace.id}/sources/${replaceSourceId}/version`,
        { method: "POST", body: form },
      );
      const data = (await response.json()) as {
        workspace?: WorkspaceState;
        error?: string;
      };
      if (!response.ok || !data.workspace)
        throw new Error(data.error ?? "Could not add source version.");
      onWorkspaceChange(data.workspace);
      await load();
      onNotice({
        tone: "ok",
        text: `${file.name} is now the current immutable source version. Earlier versions were retained.`,
      });
    } catch (error) {
      onNotice({
        tone: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not add source version.",
      });
    } finally {
      setBusy(null);
      setReplaceSourceId(null);
    }
  }

  async function deleteSource() {
    if (!deleteTarget) return;
    try {
      setBusy(`delete:${deleteTarget.id}`);
      const response = await fetch(`/api/workspaces/${workspace.id}/sources/${deleteTarget.id}`, {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ confirmName: deleteConfirmation }),
      });
      const data = (await response.json()) as { workspace?: WorkspaceState; deletedVersionCount?: number; error?: string };
      if (!response.ok || !data.workspace) throw new Error(data.error ?? "Could not delete source.");
      onWorkspaceChange(data.workspace);
      await load();
      onNotice({ tone: "ok", text: `${deleteTarget.name} and ${data.deletedVersionCount ?? deleteTarget.versionCount} immutable version${(data.deletedVersionCount ?? deleteTarget.versionCount) === 1 ? "" : "s"} were permanently deleted.` });
      setDeleteTarget(null);
      setDeleteConfirmation("");
    } catch (error) {
      onNotice({ tone: "error", text: error instanceof Error ? error.message : "Could not delete source." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="source-library">
      <input
        ref={replaceRef}
        className="hidden"
        type="file"
        accept=".pdf,.md,.txt,application/pdf,text/plain,text/markdown"
        onChange={(event) => {
          void replace(event.currentTarget.files?.[0]);
          event.currentTarget.value = "";
        }}
      />
      <header>
        <button
          className="source-library-toggle"
          onClick={() => setOpen((value) => !value)}
        >
          <span>
            <FileText size={15} />
            <strong>
              {sources.length} indexed source{sources.length === 1 ? "" : "s"}
            </strong>
          </span>
          <small>
            {sources.reduce((sum, source) => sum + source.versionCount, 0)}{" "}
            immutable versions · click to {open ? "collapse" : "inspect"}
          </small>
        </button>
        <button className="button secondary" onClick={onAdd}>
          <FilePlus2 size={14} /> Add source
        </button>
      </header>
      {open && (
        <div className="source-list">
          {sources.map((source) => (
            <article key={source.id}>
              <span className="source-icon">
                <FileText size={16} />
              </span>
              <div>
                <strong>{source.name}</strong>
                <span>
                  {source.mimeType} · v{source.versionCount} · updated{" "}
                  {source.updatedAt.slice(0, 10)}
                </span>
              </div>
              <div className="source-history">
                <History size={13} />
                <span>
                  {source.versions
                    .map((version) => `v${version.version}`)
                    .join(" · ")}
                </span>
              </div>
              <div className="source-actions">
                <button
                  disabled={busy !== null}
                  onClick={() => {
                    setReplaceSourceId(source.id);
                    window.setTimeout(() => replaceRef.current?.click(), 0);
                  }}
                >
                  {busy === source.id ? <LoaderCircle className="animate-spin" size={13} /> : <Upload size={13} />} New version
                </button>
                <button
                  className="danger"
                  disabled={busy !== null}
                  onClick={() => { setDeleteTarget(source); setDeleteConfirmation(""); }}
                >
                  <Trash2 size={13} /> Delete
                </button>
              </div>
            </article>
          ))}
          {deleteTarget && (
            <form className="source-delete-confirmation" onSubmit={(event) => { event.preventDefault(); void deleteSource(); }}>
              <div>
                <strong>Delete source permanently?</strong>
                <p>All {deleteTarget.versionCount} versions, indexed chunks, source spans, and their search index entries will be removed. The workspace and company identity stay unchanged.</p>
              </div>
              <label>
                Type <strong>{deleteTarget.name}</strong> to confirm
                <input value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.target.value)} autoComplete="off" autoFocus />
              </label>
              <div>
                <button type="button" onClick={() => { setDeleteTarget(null); setDeleteConfirmation(""); }}>Cancel</button>
                <button className="danger" disabled={busy !== null || deleteConfirmation !== deleteTarget.name}>
                  {busy === `delete:${deleteTarget.id}` ? <LoaderCircle className="animate-spin" size={13} /> : <Trash2 size={13} />} Delete permanently
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
