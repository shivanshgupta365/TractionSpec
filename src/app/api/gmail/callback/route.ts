import { NextResponse } from "next/server";
import { gmailScopes } from "@/server/gmail";
import { consumeGmailAuthorizationState, getGmailOAuthConfig } from "@/server/gmail-oauth";
import { setSecret } from "@/server/keychain";
import { updateWorkspace } from "@/server/store";

export async function GET(request: Request) {
  const url = new URL(request.url); const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const verifier = state ? await consumeGmailAuthorizationState(state) : undefined;
  const { clientId, clientSecret } = await getGmailOAuthConfig();
  if (!code || !state || !verifier || !clientId) return NextResponse.redirect(new URL("/?gmail=failed", request.url));
  const redirect = new URL("/api/gmail/callback", request.url).toString();
  const tokenBody: Record<string, string> = { code, client_id: clientId, redirect_uri: redirect, grant_type: "authorization_code", code_verifier: verifier };
  if (clientSecret) tokenBody.client_secret = clientSecret;
  const response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(tokenBody) });
  if (!response.ok) return NextResponse.redirect(new URL("/?gmail=failed", request.url));
  const tokens = await response.json() as { refresh_token?: string; access_token: string };
  if (!tokens.refresh_token) return NextResponse.redirect(new URL("/?gmail=missing-refresh-token", request.url));
  const profile: { emailAddress?: string; historyId?: string } = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers: { authorization: `Bearer ${tokens.access_token}` } }).then(async (result) => result.ok ? result.json() as Promise<{ emailAddress?: string; historyId?: string }> : ({} as { emailAddress?: string; historyId?: string }));
  await setSecret("gmail:refresh", tokens.refresh_token!);
  await updateWorkspace((workspace) => { workspace.gmail = { email: profile.emailAddress, connectedAt: new Date().toISOString() }; workspace.gtmSettings.gmailHistoryId = profile.historyId; workspace.gtmSettings.gmailLastSyncedAt = new Date().toISOString(); }, "Gmail connected");
  return NextResponse.redirect(new URL("/?gmail=connected", request.url));
}
