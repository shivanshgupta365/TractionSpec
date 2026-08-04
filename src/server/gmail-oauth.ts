import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { deleteSecret, getSecret, setSecret } from "@/server/keychain";

const accounts = {
  clientId: "gmail:oauth-client-id",
  clientSecret: "gmail:oauth-client-secret",
  state: "gmail:oauth-state",
  verifier: "gmail:oauth-code-verifier",
};

export async function getGmailOAuthConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID ?? await getSecret(accounts.clientId) ?? undefined;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET ?? await getSecret(accounts.clientSecret) ?? undefined;
  return { clientId, clientSecret };
}

export async function getPublicGmailOAuthConfig() {
  const { clientId, clientSecret } = await getGmailOAuthConfig();
  return {
    configured: Boolean(clientId),
    clientIdHint: clientId ? `${clientId.slice(0, 7)}…${clientId.slice(-8)}` : undefined,
    clientSecretStored: Boolean(clientSecret),
  };
}

export async function saveGmailOAuthConfig(clientId: string, clientSecret?: string) {
  const normalizedId = clientId.trim();
  if (normalizedId.length < 12) throw new Error("Enter a valid Google OAuth client ID.");
  await setSecret(accounts.clientId, normalizedId);
  if (clientSecret?.trim()) await setSecret(accounts.clientSecret, clientSecret.trim());
  return getPublicGmailOAuthConfig();
}

export async function removeGmailOAuthConfig() {
  await Promise.all([deleteSecret(accounts.clientId), deleteSecret(accounts.clientSecret)]);
}

const base64url = (value: Buffer) => value.toString("base64url");

export async function createGmailAuthorizationState() {
  const state = base64url(randomBytes(32));
  const verifier = base64url(randomBytes(64));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  await Promise.all([setSecret(accounts.state, state), setSecret(accounts.verifier, verifier)]);
  return { state, verifier, challenge };
}

export async function consumeGmailAuthorizationState(candidate: string) {
  const [expected, verifier] = await Promise.all([getSecret(accounts.state), getSecret(accounts.verifier)]);
  await Promise.all([deleteSecret(accounts.state), deleteSecret(accounts.verifier)]);
  if (!expected || !verifier) return undefined;
  const left = Buffer.from(expected); const right = Buffer.from(candidate);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return undefined;
  return verifier;
}
