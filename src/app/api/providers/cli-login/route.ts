import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { cliProviderDetails, type CliProvider } from "@/server/cli-auth";

export const runtime = "nodejs";
const execFileAsync = promisify(execFile);
const isCliProvider = (value: unknown): value is CliProvider => typeof value === "string" && value in cliProviderDetails;

export async function POST(request: Request) {
  try {
    const body = await request.json() as { provider?: unknown };
    if (!isCliProvider(body.provider)) return NextResponse.json({ error: "Unknown local CLI provider." }, { status: 400 });
    if (process.platform !== "darwin") return NextResponse.json({ error: "CLI sign-in launch is available in the macOS desktop build only." }, { status: 400 });
    const command = cliProviderDetails[body.provider].launchCommand;
    // The command is selected from a fixed map; no user input is interpolated into AppleScript.
    const script = `tell application "Terminal"\nactivate\ndo script ${JSON.stringify(command)}\nend tell`;
    await execFileAsync("osascript", ["-e", script], { timeout: 10_000 });
    return NextResponse.json({ launched: true, message: `Opened the ${cliProviderDetails[body.provider].account} sign-in flow. Finish it in the browser, then return here and click Sync.` });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not open Terminal for CLI sign-in." }, { status: 500 });
  }
}
