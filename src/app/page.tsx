import { GtmApp } from "@/components/gtm/gtm-app";
import { ensureDiscoveryWorkerStarted } from "@/server/discovery/bootstrap";
import { getWorkspace } from "@/server/store";

export const dynamic = "force-dynamic";
export default async function Home() {
  void ensureDiscoveryWorkerStarted();
  return <GtmApp initialWorkspace={await getWorkspace()} />;
}
