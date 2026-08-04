import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeStore, getWorkspace, resetStoreForTests, updateWorkspace } from "@/server/store";
import { GET } from "./route";

let directory = "";

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "tractionspec-export-"));
  resetStoreForTests(directory);
});

afterEach(() => {
  closeStore();
  rmSync(directory, { recursive: true, force: true });
});

describe("review-scoped exports", () => {
  it("exports only approved, unsuppressed contacts by default", async () => {
    const workspace = await getWorkspace();
    await updateWorkspace((current) => {
      current.contactChannels.push(
        { id: "approved", kind: "company_email", value: "approved@example.com", sourceUrl: "https://example.com/contact", sourceExcerpt: "approved@example.com", observedAt: current.updatedAt, confidence: .9, verification: "verified", reviewStatus: "approved", approvedAt: current.updatedAt },
        { id: "pending", kind: "company_email", value: "pending@example.com", sourceUrl: "https://example.com/contact", sourceExcerpt: "pending@example.com", observedAt: current.updatedAt, confidence: .7, verification: "public_observed", reviewStatus: "review_required" },
        { id: "suppressed", kind: "company_email", value: "suppressed@example.com", sourceUrl: "https://example.com/contact", sourceExcerpt: "suppressed@example.com", observedAt: current.updatedAt, confidence: .9, verification: "verified", reviewStatus: "approved", approvedAt: current.updatedAt, suppressedAt: current.updatedAt },
      );
    }, "Export fixtures", workspace.id);

    const response = await GET(new Request(`http://localhost/api/export?workspaceId=${workspace.id}&format=json&kind=contacts`));
    const payload = await response.json() as { reviewScope: string; contacts: Array<{ id: string }> };
    expect(payload.reviewScope).toBe("approved_only");
    expect(payload.contacts.map((item) => item.id)).toEqual(["approved"]);
  });

  it("limits a distinct target batch to the ids visible in the requested view", async () => {
    const workspace = await getWorkspace();
    await updateWorkspace((current) => {
      current.accounts.push(
        { id: "account_one", name: "One", domain: "one.example", fitScore: 80, stage: "candidate", evidenceIds: [], whyNow: "One signal" },
        { id: "account_two", name: "Two", domain: "two.example", fitScore: 60, stage: "candidate", evidenceIds: [], whyNow: "Two signal" },
      );
      current.people.push({ id: "person_one", accountId: "account_one", name: "Buyer One", role: "COO", sourceIds: [], priority: 75 });
      current.scoreCards.push(
        { id: "score_one", accountId: "account_one", total: 80, grade: "A", evidenceCoverage: 70, targetType: "account", components: { icpFit: 80, workflowPain: 80, triggerRecency: 80, proofReadiness: 80, relationship: 0, channelReachability: 0, sourceQuality: 80, disqualifierPenalty: 0 }, evidenceIds: [], explanation: "One", calculatedAt: current.updatedAt },
        { id: "score_person", personId: "person_one", total: 75, grade: "A", evidenceCoverage: 65, targetType: "person", components: { icpFit: 75, workflowPain: 75, triggerRecency: 75, proofReadiness: 75, relationship: 0, channelReachability: 0, sourceQuality: 75, disqualifierPenalty: 0 }, evidenceIds: [], explanation: "Buyer", calculatedAt: current.updatedAt },
      );
    }, "Target export fixtures", workspace.id);

    const response = await GET(new Request(`http://localhost/api/export?workspaceId=${workspace.id}&format=json&kind=targets&ids=account_one,person_one`));
    const payload = await response.json() as { accounts: Array<{ id: string }>; people: Array<{ id: string }>; scoreCards: Array<{ id: string }> };
    expect(payload.accounts.map((item) => item.id)).toEqual(["account_one"]);
    expect(payload.people.map((item) => item.id)).toEqual(["person_one"]);
    expect(payload.scoreCards.map((item) => item.id).sort()).toEqual(["score_one", "score_person"]);
  });
});
