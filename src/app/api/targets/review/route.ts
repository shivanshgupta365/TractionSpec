import { NextResponse } from "next/server";
import { audit } from "@/server/gtm";
import { updateWorkspace } from "@/server/store";

type Action = "qualify" | "hold" | "reject" | "assign";
export async function POST(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; ids?: string[]; action?: Action; owner?: string };
    if (!body.ids?.length || !body.action) throw new Error("Select one or more targets and a review action.");
    const ids = new Set(body.ids); const workspace = await updateWorkspace((current) => {
      for (const account of current.accounts.filter((item) => ids.has(item.id))) {
        if (body.action === "qualify") account.stage = "qualified";
        if (body.action === "hold") account.stage = "candidate";
        if (body.action === "reject") account.stage = "disqualified";
        if (body.action === "assign") account.owner = body.owner?.trim().slice(0, 100) || "Founder";
        audit(current, `target.${body.action}`, "account", account.id, body.owner ?? account.stage);
      }
      for (const person of current.people.filter((item) => ids.has(item.id))) {
        if (body.action === "qualify") person.reviewStatus = "qualified";
        if (body.action === "hold") person.reviewStatus = "hold";
        if (body.action === "reject") person.reviewStatus = "rejected";
        if (body.action === "assign") person.owner = body.owner?.trim().slice(0, 100) || "Founder";
        audit(current, `target.${body.action}`, "person", person.id, body.owner ?? person.reviewStatus ?? "review_required");
      }
    }, `Bulk target review: ${body.action}`, body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not review targets." }, { status: 400 }); }
}
