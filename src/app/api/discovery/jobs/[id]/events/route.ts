import { NextResponse } from "next/server";
import { getDiscoveryJob, listDiscoveryEvents } from "@/server/discovery/repository";

export const runtime = "nodejs";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const job = getDiscoveryJob(id);
  if (!job) return NextResponse.json({ error: "Discovery job not found." }, { status: 404 });
  const after = Number.parseInt(new URL(request.url).searchParams.get("after") ?? "0", 10) || 0;
  if (!request.headers.get("accept")?.includes("text/event-stream")) return NextResponse.json({ events: listDiscoveryEvents(id, after), job });
  const encoder = new TextEncoder(); const terminal = new Set(["complete", "partial", "failed", "cancelled", "exhausted", "quota_blocked", "rate_limited"]);
  let cursor = after; let stopped = false;
  const stream = new ReadableStream({
    async start(controller) {
      request.signal.addEventListener("abort", () => { stopped = true; try { controller.close(); } catch { /* already closed */ } });
      while (!stopped) {
        const events = listDiscoveryEvents(id, cursor);
        for (const event of events) { cursor = event.id; controller.enqueue(encoder.encode(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)); }
        const current = getDiscoveryJob(id); if (!current || terminal.has(current.status)) { controller.enqueue(encoder.encode(`event: done\ndata: ${JSON.stringify({ job: current })}\n\n`)); controller.close(); break; }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    },
    cancel() { stopped = true; },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
}
