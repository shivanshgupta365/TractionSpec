export const specAiContextModes = ["workspace", "tab", "selection"] as const;
export type SpecAiContextMode = (typeof specAiContextModes)[number];

export type SpecAiThread = {
  id: string;
  workspaceId: string;
  title: string;
  contextMode: SpecAiContextMode;
  contextRefType?: string;
  contextRefId?: string;
  createdAt: string;
  updatedAt: string;
};

export type SpecAiMessage = {
  id: string;
  threadId: string;
  role: "user" | "assistant";
  content: string;
  provider?: string;
  model?: string;
  usage?: { inputTokens?: number; outputTokens?: number };
  status: "running" | "completed" | "failed" | "cancelled";
  error?: string;
  createdAt: string;
};

export type SpecAiCitation = {
  id: string;
  messageId: string;
  workspaceId: string;
  sourceType: "document" | "evidence" | "artifact" | "help" | "target" | "campaign" | "proof";
  sourceId: string;
  label: string;
  excerpt: string;
  locator?: Record<string, unknown>;
  url?: string;
  page?: number;
  createdAt: string;
};

export const safeSpecAiActionTypes = [
  "workspace.update",
  "campaign.create",
  "campaign.update",
  "truth.update",
  "artifact.create",
  "target.review",
  "outreach.draft.create",
  "outreach.draft.update",
  "proof.task.create",
  "proof.task.update",
] as const;

export const sensitiveSpecAiActionTypes = [
  "research.start",
  "contact.verify",
  "gmail.activate",
  "external.send",
  "connection.remove",
  "workspace.archive",
  "entity.delete",
] as const;

export type SpecAiActionType = (typeof safeSpecAiActionTypes)[number] | (typeof sensitiveSpecAiActionTypes)[number];

export type SpecAiProposal = {
  id: string;
  threadId: string;
  workspaceId: string;
  actionType: SpecAiActionType;
  targetType: string;
  targetId?: string;
  before?: unknown;
  after: Record<string, unknown>;
  status: "pending" | "approved" | "applied" | "rejected";
  requiresConfirmation: boolean;
  createdAt: string;
  decidedAt?: string;
  appliedAt?: string;
};

export type RetrievedContext = Omit<SpecAiCitation, "id" | "messageId" | "createdAt"> & { score?: number };

export type SpecAiModelSelection =
  | { kind: "builtin"; provider: "openai" | "anthropic" | "gemini" | "codex_cli" | "claude_cli" | "gemini_cli"; model: string }
  | { kind: "custom"; connectionId: string };
