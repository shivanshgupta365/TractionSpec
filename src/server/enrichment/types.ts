import type { ContactKind, DataProviderName, OriginType, ResearchEvidenceProviderName, TargetCriteria } from "@/lib/domain";

export type SourceObservation = {
  url?: string;
  excerpt: string;
  observedAt: string;
  confidence: number;
};

export type CompanyCandidate = {
  provider: ResearchEvidenceProviderName;
  providerRecordId?: string;
  name: string;
  domain: string;
  website?: string;
  description?: string;
  industry?: string;
  location?: string;
  headcountBand?: string;
  signal?: string;
  source: SourceObservation;
};

export type PersonCandidate = {
  provider: ResearchEvidenceProviderName;
  providerRecordId?: string;
  name: string;
  firstName?: string;
  lastName?: string;
  role: string;
  seniority?: string;
  companyDomain: string;
  profileUrl?: string;
  source: SourceObservation;
};

export type ContactCandidate = {
  provider: ResearchEvidenceProviderName;
  originType?: OriginType;
  providerRecordId?: string;
  personRecordId?: string;
  companyDomain: string;
  personName?: string;
  kind: ContactKind;
  value: string;
  verification: "public_observed" | "verified" | "unverified";
  confidence: number;
  source: SourceObservation;
};

export type ProviderPage<T> = {
  items: T[];
  cursor?: string;
  exhausted: boolean;
  credits?: number;
};

export type DiscoveryContext = {
  criteria: TargetCriteria;
  query: string;
  limit: number;
  cursor?: string;
  companyDomains?: string[];
};

export class ProviderRequestError extends Error {
  constructor(message: string, public readonly code: "auth" | "quota" | "rate_limit" | "timeout" | "invalid" | "unavailable", public readonly retryable = false) {
    super(message);
    this.name = "ProviderRequestError";
  }
}

export function normalizeDomain(value: string) {
  const input = value.trim().toLowerCase();
  if (!input) return "";
  try {
    const hostname = new URL(input.includes("://") ? input : `https://${input}`).hostname.replace(/^www\./, "").replace(/\.$/, "");
    return hostname.includes(".") && !/\s/.test(hostname) ? hostname : "";
  } catch {
    return "";
  }
}

export function companyFingerprint(domain: string) { return `company:${normalizeDomain(domain)}`; }
export function personFingerprint(name: string, domain: string) { return `person:${name.trim().toLowerCase().replace(/\s+/g, " ")}|${normalizeDomain(domain)}`; }
export function normalizeContactValue(kind: ContactKind, value: string) {
  const trimmed = value.trim();
  if (kind === "company_email" || kind === "work_email" || kind === "public_email") return trimmed.toLowerCase();
  if (kind === "company_phone" || kind === "direct_phone" || kind === "switchboard") {
    const leadingPlus = trimmed.startsWith("+") ? "+" : "";
    return `${leadingPlus}${trimmed.replace(/\D/g, "")}`;
  }
  return trimmed.toLowerCase().replace(/\/$/, "");
}
export function contactFingerprint(kind: ContactKind, value: string) { return `contact:${kind}:${normalizeContactValue(kind, value)}`; }

export function normalizeProviderError(error: unknown, provider: DataProviderName) {
  if (error instanceof ProviderRequestError) return error;
  if (error instanceof DOMException && error.name === "TimeoutError") return new ProviderRequestError(`${provider} request timed out.`, "timeout", true);
  if (error instanceof Error && /abort|timeout/i.test(`${error.name} ${error.message}`)) return new ProviderRequestError(`${provider} request timed out.`, "timeout", true);
  return new ProviderRequestError(error instanceof Error ? error.message : `${provider} request failed.`, "unavailable", true);
}

export async function checkedJson(response: Response, provider: DataProviderName) {
  const text = await response.text();
  let payload: unknown = {};
  try { payload = JSON.parse(text); } catch { payload = { raw: text.slice(0, 1_000) }; }
  if (response.ok) return payload as Record<string, unknown>;
  const lower = text.toLowerCase();
  if (response.status === 401 || lower.includes("invalid_api_key") || lower.includes("invalid api key") || lower.includes("unauthorized")) throw new ProviderRequestError(`${provider} rejected its API key.`, "auth");
  if (response.status === 429) throw new ProviderRequestError(`${provider} rate limit reached.`, "rate_limit", true);
  if (response.status === 402 || lower.includes("insufficient_credits") || lower.includes("insufficient credits") || lower.includes("quota exceeded")) throw new ProviderRequestError(`${provider} has insufficient credits.`, "quota");
  if (response.status >= 500 || lower.includes("service_temporarily_unavailable") || lower.includes("internal_error")) throw new ProviderRequestError(`${provider} is temporarily unavailable.`, "unavailable", true);
  if (response.status === 403) throw new ProviderRequestError(`${provider} does not allow this operation for the connected plan.`, "invalid");
  throw new ProviderRequestError(`${provider} request failed (${response.status}).`, "invalid");
}
