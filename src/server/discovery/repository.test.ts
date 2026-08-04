import { describe, expect, it } from "vitest";
import type { DiscoveryJob } from "@/lib/domain";
import { discoveryContinuationInput } from "./repository";

describe("discovery continuation", () => {
  it("retains cursors and excludes every prior fingerprint", () => {
    const parent: DiscoveryJob = {
      id: "job_1", workspaceId: "workspace_1", campaignId: "campaign_1", targetMode: "both", status: "complete", stage: "complete", requestedCount: 25,
      queryPlan: ["query"], cursors: { brave: "offset:25", apollo: "page:2" }, exclusionFingerprints: ["company:a.com", "person:ada|a.com"],
      counts: { companies: 25, people: 12, contacts: 8, evidence: 30 }, providerUsage: {}, cancelRequested: false,
      createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:01:00Z", completedAt: "2026-01-01T00:01:00Z",
    };
    expect(discoveryContinuationInput(parent, ["company:a.com", "company:b.com"], 200)).toEqual({
      workspaceId: "workspace_1", campaignId: "campaign_1", parentJobId: "job_1", targetMode: "both", requestedCount: 100,
      cursors: { brave: "offset:25", apollo: "page:2" }, exclusions: ["company:a.com", "person:ada|a.com", "company:b.com"], querySeeds: ["query"],
    });
  });
});
