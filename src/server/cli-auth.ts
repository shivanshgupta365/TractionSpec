import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ProviderName } from "@/lib/domain";

export type CliProvider = Extract<ProviderName, "codex_cli" | "claude_cli" | "gemini_cli">;
export type CliConnection = { provider: CliProvider; label: string; authenticated: boolean; detail: string };

export const cliProviderDetails: Record<CliProvider, { label: string; account: string; launchCommand: string; packageName: string }> = {
  codex_cli: { label: "ChatGPT account", account: "ChatGPT", launchCommand: "if [ -x '/Applications/Codex.app/Contents/Resources/codex' ]; then '/Applications/Codex.app/Contents/Resources/codex' login; else npx --yes @openai/codex@latest login; fi", packageName: "@openai/codex@latest" },
  claude_cli: { label: "Claude account", account: "Claude", launchCommand: "if command -v claude >/dev/null 2>&1; then claude; else npx --yes --cache \"$HOME/Library/Caches/TractionSpec/npm-claude\" @anthropic-ai/claude-code@latest; fi", packageName: "@anthropic-ai/claude-code@latest" },
  gemini_cli: { label: "Google account", account: "Google", launchCommand: "if command -v gemini >/dev/null 2>&1; then gemini; else npx --yes --cache \"$HOME/Library/Caches/TractionSpec/npm-gemini\" @google/gemini-cli@latest; fi", packageName: "@google/gemini-cli@latest" },
};

const exists = async (file: string) => access(file).then(() => true).catch(() => false);
const home = () => os.homedir();

export async function readCliConnection(provider: CliProvider): Promise<CliConnection> {
  const detail = cliProviderDetails[provider];
  const credentialFile = provider === "claude_cli"
    ? path.join(home(), ".claude", ".credentials.json")
    : provider === "gemini_cli"
      ? path.join(home(), ".gemini", "oauth_creds.json")
      : path.join(home(), ".codex", "auth.json");
  const authenticated = await exists(credentialFile);
  return {
    provider,
    label: detail.label,
    authenticated,
    detail: authenticated ? `${detail.account} credentials are synced on this Mac.` : `Not signed in to ${detail.account} yet.`,
  };
}

export async function readCliConnections() {
  return Promise.all((Object.keys(cliProviderDetails) as CliProvider[]).map(readCliConnection));
}

/** Runs only after the person explicitly clicks Sync. We check the official local credential stores, avoiding a network package fetch or model call just to paint a status badge. */
export async function syncCliConnection(provider: CliProvider): Promise<CliConnection> {
  return readCliConnection(provider);
}
