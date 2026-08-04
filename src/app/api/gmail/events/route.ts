import { NextResponse } from "next/server";
import { id } from "@/lib/domain";
import { updateWorkspace } from "@/server/store";

/** Test and provider-event handler. The desktop product normally derives reply
 * state from Gmail History polling; this endpoint gives the same idempotent
 * pause behavior to a future verified webhook transport. */
export async function POST(request: Request) {
  try {
    const body = await request.json() as { messageId?: string; event?: "reply" | "bounce" | "unsubscribe" };
    if (!body.messageId || !body.event) throw new Error("messageId and event are required.");
    const event = body.event;
    const workspace = await updateWorkspace((current) => {
      const message = current.messages.find((candidate) => candidate.id === body.messageId); if (!message) throw new Error("Message not found.");
      if (current.deliveryEvents.some((item) => item.messageId === message.id && item.type === event)) return;
      message.status = "paused";
      const ledger = current.deliveryEvents.find((event) => event.messageId === message.id && event.type === "sent");
      for (const sequence of current.sequences.filter((candidate) => candidate.messageIds.includes(message.id))) { sequence.status = "paused"; sequence.pauseReason = `${event} event detected; automatic follow-up paused.`; }
      if (ledger) current.deliveryEvents.unshift({ id: id("delivery"), messageId: message.id, sequenceId: ledger.sequenceId, recipient: ledger.recipient, domain: ledger.domain, type: event, occurredAt: new Date().toISOString(), detail: "Mailbox or test event." });
      if ((event === "bounce" || event === "unsubscribe") && ledger && !current.suppressions.some((item) => item.value.toLowerCase() === ledger.recipient.toLowerCase())) current.suppressions.unshift({ id: id("suppression"), value: ledger.recipient, scope: "global", reason: event === "bounce" ? "bounce" : "opt_out", createdAt: new Date().toISOString() });
    }, `Gmail ${event} event`);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not process Gmail event" }, { status: 400 }); }
}
