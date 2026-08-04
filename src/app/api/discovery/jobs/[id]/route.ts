import { NextResponse } from "next/server";
import { getDiscoveryJob, listDiscoveryEvents } from "@/server/discovery/repository";
import { isDiscoveryJobActive, resumeDiscoveryJob } from "@/server/discovery/worker";

export const runtime = "nodejs";
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const job = getDiscoveryJob(id);
  if (!job) return NextResponse.json({ error: "Discovery job not found." }, { status: 404 });
  if (["queued", "running"].includes(job.status) && !isDiscoveryJobActive(job.id)) void resumeDiscoveryJob(job.id);
  return NextResponse.json({ job, events: listDiscoveryEvents(job.id) });
}
