import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WorkspaceState } from "@/lib/domain";
import {
  closeStore,
  getWorkspace,
  resetStoreForTests,
} from "@/server/store";
import { DELETE, PATCH, POST } from "./route";

let directory = "";

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "tractionspec-proof-tasks-"));
  resetStoreForTests(directory);
});

afterEach(() => {
  closeStore();
  rmSync(directory, { recursive: true, force: true });
});

function request(
  method: "POST" | "PATCH" | "DELETE",
  body: Record<string, unknown>,
) {
  return new Request("http://localhost/api/tasks", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("proof milestone persistence", () => {
  it("creates, completes, reopens, and deletes a milestone with audit history", async () => {
    const initial = await getWorkspace();
    const createdResponse = await POST(
      request("POST", {
        workspaceId: initial.id,
        type: "research",
        title: "Confirm the buyer owns the workflow",
        owner: "Founder",
      }),
    );
    expect(createdResponse.status).toBe(200);
    const created = (await createdResponse.json()) as {
      workspace: WorkspaceState;
    };
    const task = created.workspace.tasks[0]!;
    expect(task).toMatchObject({ status: "open", owner: "Founder" });

    await PATCH(
      request("PATCH", {
        workspaceId: initial.id,
        id: task.id,
        status: "complete",
      }),
    );
    expect((await getWorkspace(initial.id)).tasks[0]?.status).toBe("complete");

    await PATCH(
      request("PATCH", {
        workspaceId: initial.id,
        id: task.id,
        status: "open",
      }),
    );
    expect((await getWorkspace(initial.id)).tasks[0]?.status).toBe("open");

    const deletedResponse = await DELETE(
      request("DELETE", { workspaceId: initial.id, id: task.id }),
    );
    expect(deletedResponse.status).toBe(200);
    const persisted = await getWorkspace(initial.id);
    expect(persisted.tasks).toHaveLength(0);
    expect(persisted.auditEvents[0]).toMatchObject({
      action: "task.deleted",
      entityId: task.id,
    });
  });
});
