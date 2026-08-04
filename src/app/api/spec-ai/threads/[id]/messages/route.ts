import { NextResponse } from "next/server";
import { getSpecAiThread, listSpecAiMessages } from "@/server/spec-ai/repository";
import { runSpecAiMessage } from "@/server/spec-ai/runtime";
import type { SpecAiModelSelection } from "@/server/spec-ai/types";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const workspaceId = new URL(request.url).searchParams.get("workspaceId");
  if (!workspaceId) return NextResponse.json({ error: "workspaceId is required." }, { status: 400 });
  const thread = getSpecAiThread(id);
  if (!thread || thread.workspaceId !== workspaceId) return NextResponse.json({ error: "Spec AI thread not found." }, { status: 404 });
  return NextResponse.json({ messages: listSpecAiMessages(id) });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let body: { workspaceId?: string; content?: string; modelSelection?: SpecAiModelSelection };
  try { body = await request.json() as typeof body; }
  catch { return NextResponse.json({ error: "A JSON message body is required." }, { status: 400 }); }
  if (!body.workspaceId) return NextResponse.json({ error: "workspaceId is required." }, { status: 400 });
  const thread = getSpecAiThread(id);
  if (!thread || thread.workspaceId !== body.workspaceId) return NextResponse.json({ error: "Spec AI thread not found." }, { status: 404 });
  if (typeof body.content !== "string" || !body.content.trim()) return NextResponse.json({ error: "Enter a question or instruction for Spec AI." }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, payload: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
      void runSpecAiMessage({ threadId: id, content: body.content!, modelSelection: body.modelSelection, onRun: (value) => send("run", value) })
        .then((result) => {
          for (let index = 0; index < result.answer.length; index += 180) send("delta", { text: result.answer.slice(index, index + 180) });
          send("citations", { citations: result.citations });
          if (result.proposal) send("proposal", { proposal: result.proposal });
          send("complete", { runId: result.runId, messageId: result.messageId });
          controller.close();
        })
        .catch((error) => {
          send("error", { error: error instanceof Error ? error.message : "Spec AI failed." });
          controller.close();
        });
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" } });
}
