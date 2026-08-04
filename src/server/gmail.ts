import { id, type MessageDraft, type WorkspaceState } from "@/lib/domain";
import { allowedForDomain, canStartSequence, channelEligibility, hasDelivery, isSuppressed } from "@/lib/scoring";
import { getSecret, setSecret } from "@/server/keychain";
import { unseal } from "./crypto";
import { getGmailOAuthConfig } from "./gmail-oauth";

const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
const GMAIL_READ_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const gmailScopes = [GMAIL_SEND_SCOPE, GMAIL_READ_SCOPE];

async function refreshToken(workspace: WorkspaceState) {
  const stored = await getSecret("gmail:refresh"); if (stored) return stored;
  if (!workspace.gmail?.encryptedRefreshToken) return undefined;
  const legacy = unseal(workspace.gmail.encryptedRefreshToken); await setSecret("gmail:refresh", legacy); delete workspace.gmail.encryptedRefreshToken; return legacy;
}
async function accessToken(refresh: string) {
  const { clientId, clientSecret } = await getGmailOAuthConfig();
  if (!clientId) throw new Error("Gmail OAuth is not configured. Open Connection Centre and add the Google OAuth client ID.");
  const response = await fetch(GOOGLE_TOKEN_ENDPOINT, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret ?? "", refresh_token: refresh, grant_type: "refresh_token" }) });
  if (!response.ok) throw new Error(`Gmail token refresh failed: ${await response.text()}`);
  return (await response.json() as { access_token: string }).access_token;
}
function encodedMessage(to: string, message: MessageDraft) {
  const raw = [`To: ${to}`, `Subject: ${message.subject}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "", message.body].join("\r\n");
  return Buffer.from(raw).toString("base64url");
}
function today() { return new Date().toISOString().slice(0, 10); }

export async function sendEligibleMessages(workspace: WorkspaceState) {
  if (workspace.outboundStopped) {
    for (const sequence of workspace.sequences.filter((candidate) => candidate.status === "active")) {
      sequence.status = "paused";
      sequence.pauseReason = "The global outbound stop is active.";
    }
    return [];
  }
  if (!workspace.gmail) throw new Error("Connect a verified Gmail sender before sending.");
  const refresh = await refreshToken(workspace); if (!refresh) throw new Error("Reconnect Gmail. Its refresh token is not available in macOS Keychain.");
  const token = process.env.GMAIL_TRANSPORT === "mock" ? "mock" : await accessToken(refresh);
  const sent: string[] = [];
  for (const sequence of workspace.sequences.filter((candidate) => candidate.status === "active")) {
    if ((sequence as { sentDate?: string }).sentDate !== today()) { sequence.sentToday = 0; (sequence as { sentDate?: string }).sentDate = today(); }
    const gate = canStartSequence(sequence, workspace.messages, workspace.accounts, workspace.outboundStopped);
    if (!gate.ok) { sequence.status = "paused"; sequence.pauseReason = gate.reason; continue; }
    const remaining = Math.max(0, Math.min(30, sequence.dailyLimit) - sequence.sentToday);
    for (const message of workspace.messages.filter((candidate) => sequence.messageIds.includes(candidate.id) && candidate.status === "scheduled").slice(0, remaining)) {
      const channel = workspace.contactChannels.find((candidate) => candidate.id === message.channelId);
      if (!channel) { message.status = "paused"; continue; }
      const eligible = channelEligibility(channel);
      if (!eligible.ok || eligible.delivery !== "email") { message.status = "paused"; continue; }
      const recipient = channel.value.toLowerCase(); const domain = recipient.split("@")[1] ?? "unknown";
      if (isSuppressed(recipient, workspace.suppressions, sequence.campaignId) || hasDelivery(recipient, workspace.deliveryEvents) || !allowedForDomain(domain, workspace.deliveryEvents, sequence.perDomainLimit ?? 3)) { message.status = "paused"; sequence.pauseReason = `Safety gate paused ${recipient}.`; workspace.deliveryEvents.unshift({ id: id("delivery"), messageId: message.id, sequenceId: sequence.id, recipient, domain, type: "paused", occurredAt: new Date().toISOString(), detail: sequence.pauseReason }); continue; }
      let providerMessageId = `mock_${message.id}`; let gmailThreadId: string | undefined;
      if (process.env.GMAIL_TRANSPORT !== "mock") {
        const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ raw: encodedMessage(recipient, message) }) });
        if (!response.ok) { message.status = "paused"; sequence.pauseReason = `Gmail send failed: ${response.status}`; workspace.deliveryEvents.unshift({ id: id("delivery"), messageId: message.id, sequenceId: sequence.id, recipient, domain, type: "failed", occurredAt: new Date().toISOString(), detail: sequence.pauseReason }); continue; }
        const delivered = await response.json() as { id?: string; threadId?: string }; providerMessageId = delivered.id ?? providerMessageId; gmailThreadId = delivered.threadId;
      }
      message.status = "sent"; sequence.sentToday += 1; sent.push(message.id);
      // Replace scheduled record with immutable send ledger record.
      workspace.deliveryEvents = workspace.deliveryEvents.filter((event) => !(event.messageId === message.id && event.type === "scheduled"));
      workspace.deliveryEvents.unshift({ id: id("delivery"), messageId: message.id, sequenceId: sequence.id, recipient, domain, providerMessageId, gmailThreadId, type: "sent", occurredAt: new Date().toISOString(), detail: "Gmail delivery accepted." });
    }
  }
  return sent;
}

export async function syncGmailHistory(workspace: WorkspaceState) {
  if (!workspace.gmail) return { connected: false, replies: 0, checked: 0 };
  const refresh = await refreshToken(workspace); if (!refresh) return { connected: true, replies: 0, checked: 0, error: "Refresh token unavailable" };
  const token = await accessToken(refresh); const headers = { authorization: `Bearer ${token}` };
  const profileResponse = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", { headers });
  const profile: { historyId?: string } = profileResponse.ok ? await profileResponse.json() as { historyId?: string } : {};
  const start = workspace.gtmSettings.gmailHistoryId;
  if (!start) { workspace.gtmSettings.gmailHistoryId = profile.historyId; workspace.gtmSettings.gmailLastSyncedAt = new Date().toISOString(); return { connected: true, replies: 0, checked: 0, initialized: true }; }
  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/history?${new URLSearchParams({ startHistoryId: start, historyTypes: "messageAdded" })}`, { headers });
  if (response.status === 404) { workspace.gtmSettings.gmailHistoryId = profile.historyId; workspace.gtmSettings.gmailLastSyncedAt = new Date().toISOString(); return { connected: true, replies: 0, checked: 0, reset: true }; }
  if (!response.ok) throw new Error(`Gmail history sync failed (${response.status}).`);
  const payload = await response.json() as { historyId?: string; history?: Array<{ messagesAdded?: Array<{ message?: { id?: string; threadId?: string } }> }> };
  let replies = 0; let checked = 0;
  for (const added of payload.history?.flatMap((item) => item.messagesAdded ?? []) ?? []) {
    const remote = added.message; if (!remote?.id) continue; checked += 1;
    const metadata = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${remote.id}?format=metadata&metadataHeaders=In-Reply-To&metadataHeaders=From`, { headers }).then(async (item) => item.ok ? item.json() as Promise<{ threadId?: string; payload?: { headers?: Array<{ name?: string; value?: string }> } }> : undefined);
    if (!metadata) continue;
    const inReplyTo = metadata.payload?.headers?.find((header) => header.name?.toLowerCase() === "in-reply-to")?.value?.replace(/[<>]/g, "");
    const sent = workspace.deliveryEvents.find((event) => (inReplyTo && event.providerMessageId === inReplyTo) || (metadata.threadId && event.gmailThreadId === metadata.threadId));
    if (!sent) continue;
    const message = workspace.messages.find((item) => item.id === sent.messageId); if (!message || message.status === "paused") continue;
    message.status = "paused"; const sequence = workspace.sequences.find((item) => item.id === sent.sequenceId); if (sequence) { sequence.status = "paused"; sequence.pauseReason = "Reply detected by Gmail history sync; automatic follow-up paused."; }
    workspace.deliveryEvents.unshift({ id: id("delivery"), messageId: message.id, sequenceId: sent.sequenceId, recipient: sent.recipient, domain: sent.domain, type: "reply", occurredAt: new Date().toISOString(), detail: "Reply metadata detected; no inbox body retained." }); replies += 1;
  }
  workspace.gtmSettings.gmailHistoryId = payload.historyId ?? profile.historyId; workspace.gtmSettings.gmailLastSyncedAt = new Date().toISOString(); return { connected: true, replies, checked };
}
