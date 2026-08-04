import { NextResponse } from "next/server";
import type { GtmTask } from "@/lib/domain";
import { addTask, audit } from "@/server/gtm";
import { getWorkspace, updateWorkspace } from "@/server/store";

const types: GtmTask["type"][] = ["research", "review_contact", "call", "sms", "social", "approve_outreach", "follow_up"];
export async function GET(request: Request) { return NextResponse.json({ workspace: await getWorkspace(new URL(request.url).searchParams.get("workspaceId") ?? undefined) }); }
export async function POST(request: Request) {
  try {
    const body = await request.json() as Partial<GtmTask> & { workspaceId?: string };
    if (!body.title || !body.type || !types.includes(body.type)) throw new Error("Task title and type are required.");
    const workspace = await updateWorkspace((current) => { addTask(current, { campaignId: body.campaignId, accountId: body.accountId, personId: body.personId, channelId: body.channelId, type: body.type!, title: body.title!, owner: body.owner || "Founder", dueAt: body.dueAt }); }, "Task created", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not create task." }, { status: 400 }); }
}
export async function PATCH(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; id?: string; status?: GtmTask["status"] };
    if (!body.id || !body.status) throw new Error("Task id and status are required.");
    const workspace = await updateWorkspace((current) => { const task = current.tasks.find((item) => item.id === body.id); if (!task) throw new Error("Task not found."); task.status = body.status!; audit(current, "task.updated", "task", task.id, task.status); }, "Task updated", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update task." }, { status: 400 }); }
}

export async function DELETE(request: Request) {
  try {
    const body = await request.json() as { workspaceId?: string; id?: string };
    if (!body.id) throw new Error("Task id is required.");
    const workspace = await updateWorkspace((current) => {
      const task = current.tasks.find((item) => item.id === body.id);
      if (!task) throw new Error("Task not found.");
      current.tasks = current.tasks.filter((item) => item.id !== task.id);
      audit(current, "task.deleted", "task", task.id, task.title);
    }, "Task deleted", body.workspaceId);
    return NextResponse.json({ workspace });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not delete task." }, { status: 400 });
  }
}
