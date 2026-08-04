import type { DiscoveryJob } from "@/lib/domain";

export type DiscoveryNotice = { tone: "ok" | "error"; text: string };

export function discoveryTerminalNotice(job: DiscoveryJob): DiscoveryNotice | undefined {
  const detail = job.errorMessage?.trim();
  if (job.status === "complete") {
    return {
      tone: "ok",
      text: `Discovery complete: ${job.counts.companies} companies, ${job.counts.people} people, and ${job.counts.contacts} sourced contacts were materialized.`,
    };
  }
  if (job.status === "partial") {
    return { tone: "error", text: detail ? `Discovery completed partially: ${detail}` : "Discovery completed partially. Review the job stages before continuing." };
  }
  if (job.status === "failed") {
    return { tone: "error", text: detail ? `Discovery failed: ${detail}` : "Discovery failed. Review the job diagnostics and research inputs." };
  }
  if (job.status === "exhausted") {
    return { tone: "error", text: detail ? `Discovery exhausted its current sources: ${detail}` : "Discovery found no new distinct targets. Add sources or refine the criteria before continuing." };
  }
  if (job.status === "quota_blocked") {
    return { tone: "error", text: detail ? `Discovery stopped at a provider quota: ${detail}` : "Discovery stopped at a provider quota. Change providers, add public seeds, or retry after the quota resets." };
  }
  if (job.status === "rate_limited") {
    return { tone: "error", text: detail ? `Discovery was rate limited: ${detail}` : "Discovery was rate limited. Retry later or use another configured source." };
  }
  if (job.status === "cancelled") {
    return { tone: "error", text: "Discovery was cancelled. Persisted results from completed stages remain available." };
  }
  return undefined;
}
