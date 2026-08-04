import { recoverInterruptedJobs } from "@/server/discovery/repository";
import { processDiscoveryJob } from "@/server/discovery/worker";

type DiscoveryRuntime = typeof globalThis & {
  __tractionspecDiscoveryRecovery?: Promise<void>;
};

/**
 * Resume durable jobs once per Next.js server process. Jobs are persisted in
 * SQLite; this supervisor only supplies execution after an app/server restart.
 */
export function ensureDiscoveryWorkerStarted() {
  const runtime = globalThis as DiscoveryRuntime;
  if (!runtime.__tractionspecDiscoveryRecovery) {
    runtime.__tractionspecDiscoveryRecovery = Promise.resolve().then(async () => {
      const interrupted = recoverInterruptedJobs();
      await Promise.allSettled(interrupted.map((job) => processDiscoveryJob(job.id)));
    });
  }
  return runtime.__tractionspecDiscoveryRecovery;
}
