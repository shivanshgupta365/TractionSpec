import { NextResponse } from "next/server";
import { gmailScopes } from "@/server/gmail";
import { createGmailAuthorizationState, getGmailOAuthConfig } from "@/server/gmail-oauth";

export async function GET(request: Request) {
  const { clientId } = await getGmailOAuthConfig();
  if (!clientId) return NextResponse.redirect(new URL("/?gmail=missing-config", request.url));
  const redirect = new URL("/api/gmail/callback", request.url).toString();
  const { state, challenge } = await createGmailAuthorizationState();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", access_type: "offline", prompt: "consent", scope: gmailScopes.join(" "), state, code_challenge: challenge, code_challenge_method: "S256" }).toString();
  return NextResponse.redirect(url);
}
