import { describe, expect, it } from "vitest";
import type { DiscoveryJob } from "@/lib/domain";
import { discoveryTerminalNotice } from "./discovery-status";

const job = (status: DiscoveryJob["status"], errorMessage?: string): DiscoveryJob => ({
  id: "job_1", workspaceId: "workspace_1", campaignId: "campaign_1", targetMode: "both", status, stage: status === "complete" ? "complete" : "discover_companies", requestedCount: 25,
  queryPlan: [], cursors: {}, exclusionFingerprints: [], counts: { companies: 4, people: 3, contacts: 2, evidence: 4 }, providerUsage: {}, errorMessage, cancelRequested: false,
  createdAt: "2026-07-22T00:00:00Z", updatedAt: "2026-07-22T00:01:00Z",
});

describe("discovery terminal notices", () => {
  it("does not replace the queued banner before a terminal state", () => {
    expect(discoveryTerminalNotice(job("queued"))).toBeUndefined();
    expect(discoveryTerminalNotice(job("running"))).toBeUndefined();
  });

  it("reports materialized counts on completion", () => {
    expect(discoveryTerminalNotice(job("complete"))).toEqual({ tone: "ok", text: "Discovery complete: 4 companies, 3 people, and 2 sourced contacts were materialized." });
  });

  it.each([
    ["failed", "Discovery failed: upstream failed"],
    ["exhausted", "Discovery exhausted its current sources: upstream failed"],
    ["quota_blocked", "Discovery stopped at a provider quota: upstream failed"],
    ["rate_limited", "Discovery was rate limited: upstream failed"],
  ] as const)("replaces queued feedback for %s", (status, expected) => {
    expect(discoveryTerminalNotice(job(status, "upstream failed"))).toEqual({ tone: "error", text: expected });
  });
});
