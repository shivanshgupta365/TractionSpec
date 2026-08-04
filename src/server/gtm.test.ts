import { describe, expect, it } from "vitest";
import { newWorkspace } from "@/server/store";
import { addContactChannel } from "./gtm";

describe("contact provenance and deduplication", () => {
  it("keeps licensed-source provenance and requires review", () => {
    const workspace = newWorkspace();
    workspace.accounts.push({ id: "account_1", name: "Example", domain: "example.com", fitScore: 0, stage: "candidate", evidenceIds: [], whyNow: "" });
    const channel = addContactChannel(workspace, {
      accountId: "account_1", kind: "work_email", value: "buyer@example.com",
      sourceUrl: "https://provider.example/record/123", sourceExcerpt: "Public or licensed record for buyer@example.com",
      confidence: .81, originType: "licensed_provider", provider: "hunter", providerRecordId: "123",
    });
    expect(channel).toMatchObject({ originType: "licensed_provider", provider: "hunter", providerRecordId: "123", reviewStatus: "review_required" });
    expect(channel.approvedAt).toBeUndefined();
  });

  it("rejects a duplicate normalized channel instead of silently cloning it", () => {
    const workspace = newWorkspace();
    workspace.accounts.push({ id: "account_1", name: "Example", domain: "example.com", fitScore: 0, stage: "candidate", evidenceIds: [], whyNow: "" });
    const input = { accountId: "account_1", kind: "public_email" as const, value: "buyer@example.com", sourceUrl: "https://example.com/contact", sourceExcerpt: "buyer@example.com", confidence: .7 };
    addContactChannel(workspace, input);
    expect(() => addContactChannel(workspace, { ...input, value: " BUYER@EXAMPLE.COM " })).toThrow(/already recorded/i);
  });
});
