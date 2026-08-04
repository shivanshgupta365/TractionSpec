import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ContactChannel, MessageDraft } from "@/lib/domain";
import { sendEligibleMessages } from "@/server/gmail";
import { closeStore, getWorkspace, resetStoreForTests, updateWorkspace } from "@/server/store";
import { POST as createMessage, PATCH as updateMessage } from "./messages/route";
import { PATCH as updateSequence } from "./sequences/route";
import { PATCH as updateWorkspaceSettings } from "./workspaces/[id]/route";
import { POST as reviewTargets } from "./targets/review/route";

let directory = "";

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "tractionspec-safety-"));
  resetStoreForTests(directory);
});

afterEach(() => {
  closeStore();
  rmSync(directory, { recursive: true, force: true });
});

function jsonRequest(pathname: string, method: "POST" | "PATCH", body: Record<string, unknown>) {
  return new Request(`http://localhost${pathname}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });

describe("global outbound stop", () => {
  it("persists through workspace PATCH, pauses active sequences, and blocks reactivation", async () => {
    const initial = await getWorkspace();
    await updateWorkspace((workspace) => {
      workspace.sequences.push({
        id: "sequence_active",
        name: "Founder cadence",
        messageIds: ["message_missing"],
        status: "active",
        dailyLimit: 30,
        sentToday: 0,
        campaignConfirmedAt: new Date().toISOString(),
      });
    }, "Safety fixture", initial.id);

    const response = await updateWorkspaceSettings(
      jsonRequest(`/api/workspaces/${initial.id}`, "PATCH", { outboundStopped: true }),
      context(initial.id),
    );
    expect(response.status).toBe(200);

    const stopped = await getWorkspace(initial.id);
    expect(stopped.outboundStopped).toBe(true);
    expect(stopped.sequences[0]).toMatchObject({
      status: "paused",
      pauseReason: "Global outbound stop activated by the founder.",
    });
    expect(stopped.auditEvents[0]).toMatchObject({ action: "outbound.emergency_stop" });

    const restart = await updateSequence(
      jsonRequest("/api/sequences", "PATCH", {
        workspaceId: initial.id,
        id: "sequence_active",
        action: "start",
      }),
    );
    expect(restart.status).toBe(400);
    expect(await restart.json()).toMatchObject({ error: "The global outbound stop is active." });
  });

  it("halts dispatch before Gmail credentials are read", async () => {
    const workspace = await getWorkspace();
    workspace.outboundStopped = true;
    workspace.sequences.push({
      id: "sequence_dispatch",
      name: "Dispatch fixture",
      messageIds: ["message_dispatch"],
      status: "active",
      dailyLimit: 30,
      sentToday: 0,
      campaignConfirmedAt: new Date().toISOString(),
    });

    await expect(sendEligibleMessages(workspace)).resolves.toEqual([]);
    expect(workspace.sequences[0]).toMatchObject({
      status: "paused",
      pauseReason: "The global outbound stop is active.",
    });
  });
});

describe("person-specific contact ownership", () => {
  beforeEach(async () => {
    await getWorkspace();
    await updateWorkspace((workspace) => {
      workspace.accounts.push({
        id: "account_acme",
        name: "Acme",
        domain: "acme.example",
        fitScore: 80,
        stage: "qualified",
        evidenceIds: ["evidence_account"],
        whyNow: "Acme publicly described the relevant workflow.",
      });
      workspace.people.push(
        { id: "person_alex", accountId: "account_acme", name: "Alex", role: "VP Operations", sourceIds: ["evidence_alex"], priority: 90 },
        { id: "person_blair", accountId: "account_acme", name: "Blair", role: "COO", sourceIds: ["evidence_blair"], priority: 88 },
      );
      workspace.contactChannels.push(
        channel("channel_alex", "person_alex", "alex@acme.example"),
        channel("channel_blair", "person_blair", "blair@acme.example"),
        channel("channel_company", undefined, "hello@acme.example"),
      );
    }, "Contact ownership fixtures");
  });

  it("rejects a coworker's contact and accepts the selected person's exact channel", async () => {
    const rejected = await createMessage(jsonRequest("/api/messages", "POST", {
      accountId: "account_acme",
      personId: "person_blair",
      channelId: "channel_alex",
    }));
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ error: "The selected public channel does not belong to this person." });
    expect((await getWorkspace()).messages).toHaveLength(0);

    const accepted = await createMessage(jsonRequest("/api/messages", "POST", {
      accountId: "account_acme",
      personId: "person_blair",
      channelId: "channel_blair",
    }));
    expect(accepted.status).toBe(200);
    const created = (await accepted.json() as { workspace: { messages: MessageDraft[] } }).workspace.messages[0];
    expect(created).toMatchObject({
      accountId: "account_acme",
      personId: "person_blair",
      channelId: "channel_blair",
    });
  });

  it("rejects invalid people, person-bound channels at account level, and unsafe channel replacement", async () => {
    const invalidPerson = await createMessage(jsonRequest("/api/messages", "POST", {
      accountId: "account_acme",
      personId: "person_missing",
      channelId: "channel_company",
    }));
    expect(invalidPerson.status).toBe(400);
    expect(await invalidPerson.json()).toMatchObject({ error: "The selected person does not belong to this account." });

    const accountLevel = await createMessage(jsonRequest("/api/messages", "POST", {
      accountId: "account_acme",
      channelId: "channel_alex",
    }));
    expect(accountLevel.status).toBe(400);
    expect(await accountLevel.json()).toMatchObject({ error: "Choose the channel's person explicitly before drafting person-specific outreach." });

    await updateWorkspace((workspace) => {
      workspace.messages.push(message("message_blair", "person_blair", "channel_blair"));
    }, "Message ownership fixture");
    const replacement = await updateMessage(jsonRequest("/api/messages", "PATCH", {
      id: "message_blair",
      channelId: "channel_alex",
    }));
    expect(replacement.status).toBe(400);
    expect((await getWorkspace()).messages.find((item) => item.id === "message_blair")?.channelId).toBe("channel_blair");
  });

  it("reviews one person without disqualifying coworkers or the company", async () => {
    const response = await reviewTargets(jsonRequest("/api/targets/review", "POST", {
      ids: ["person_blair"],
      action: "reject",
    }));
    expect(response.status).toBe(200);
    const workspace = await getWorkspace();
    expect(workspace.people.find((item) => item.id === "person_blair")?.reviewStatus).toBe("rejected");
    expect(workspace.people.find((item) => item.id === "person_alex")?.reviewStatus).toBeUndefined();
    expect(workspace.accounts.find((item) => item.id === "account_acme")?.stage).toBe("qualified");
  });
});

function channel(id: string, personId: string | undefined, value: string): ContactChannel {
  return {
    id,
    accountId: "account_acme",
    personId,
    kind: personId ? "work_email" : "company_email",
    value,
    sourceUrl: `https://acme.example/${personId ?? "contact"}`,
    sourceExcerpt: value,
    observedAt: new Date().toISOString(),
    confidence: 0.9,
    verification: "verified",
    reviewStatus: "approved",
    approvedAt: new Date().toISOString(),
  };
}

function message(id: string, personId: string, channelId: string): MessageDraft {
  return {
    id,
    accountId: "account_acme",
    personId,
    channelId,
    subject: "A bounded proof plan for Acme",
    body: "Would a short working conversation be useful?",
    evidenceIds: ["evidence_account", `evidence_${personId.replace("person_", "")}`],
    claimRisk: "clear",
    status: "draft",
    createdAt: new Date().toISOString(),
  };
}
