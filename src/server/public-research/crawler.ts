import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { CrawledPublicPage, PublicContactObservation, PublicCrawlResult, PublicPersonObservation } from "./types";

const USER_AGENT = "TractionSpecPublicResearch/0.4 (+https://tractionspec.local)";
const BLOCKED_PATH = /(^|\/)(?:login|log-in|signin|sign-in|signup|sign-up|account|admin|dashboard|private|oauth|checkout|cart)(?:\/|$)/i;
const BLOCKED_QUERY = /(?:^|&)(?:token|session|auth|code|password|secret)=/i;
const TEXT_TYPES = /(?:text\/html|application\/xhtml\+xml|text\/plain|application\/xml|text\/xml|application\/(?:rss|atom)\+xml)/i;
const TRACKING = /^(?:utm_.+|gclid|fbclid|mc_cid|mc_eid)$/i;
const EMAIL = /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gi;
const PHONE = /(?:\+?\d[\d\s().-]{7,}\d)/g;
const PLACEHOLDER_DOMAIN = /^(?:example\.(?:com|org|net)|email\.com|domain\.com|test\.|localhost$)/i;

export type PublicCrawlerOptions = {
  maxDepth?: number;
  maxPages?: number;
  delayMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Test hook. Production always uses the DNS-aware SSRF guard below. */
  assertPublicUrl?: (url: URL) => Promise<void>;
  now?: () => Date;
};

type RobotsRule = { allow: boolean; path: string };
type RobotsPolicy = { rules: RobotsRule[]; sitemaps: string[] };
class CrawlSkipError extends Error { constructor(public readonly reason: "cross_domain_redirect" | "robots_denied") { super(reason); } }

function decodeEntities(value: string) {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (_, entity: string) => {
    if (entity[0] === "#") {
      const hex = entity[1]?.toLowerCase() === "x"; const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    }
    return named[entity.toLowerCase()] ?? " ";
  });
}

export function htmlToPublicText(html: string) {
  return decodeEntities(html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<template\b[\s\S]*?<\/template>/gi, " ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ").trim();
}

function privateIpv4(ip: string) {
  const parts = ip.split(".").map(Number); if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

function privateIpv6(ip: string) {
  const normalized = ip.toLowerCase().split("%")[0];
  if (normalized === "::" || normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd") || /^fe[89ab]/.test(normalized)) return true;
  const mapped = normalized.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  return mapped ? privateIpv4(mapped) : false;
}

export async function assertPublicNetworkUrl(url: URL) {
  if (!/^https?:$/.test(url.protocol)) throw new Error("Only public HTTP or HTTPS URLs may be crawled.");
  if (url.username || url.password) throw new Error("Credential-bearing URLs are not allowed.");
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!hostname || hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal") || hostname.endsWith(".localhost")) throw new Error("Local and private hosts are not allowed.");
  const literal = isIP(hostname);
  if ((literal === 4 && privateIpv4(hostname)) || (literal === 6 && privateIpv6(hostname))) throw new Error("Private, loopback, and link-local addresses are not allowed.");
  if (!literal) {
    const addresses = await lookup(hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address, family }) => family === 4 ? privateIpv4(address) : privateIpv6(address))) throw new Error("The host resolves to a private or unsafe address.");
  }
}

export function normalizePublicUrl(input: string, base?: string) {
  try {
    const url = new URL(input, base); if (!/^https?:$/.test(url.protocol)) return undefined;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
    if (BLOCKED_PATH.test(url.pathname) || BLOCKED_QUERY.test(url.search.slice(1))) return undefined;
    url.hostname = url.hostname.toLowerCase();
    if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) url.port = "";
    return url.toString();
  } catch { return undefined; }
}

function sameSite(left: URL, right: URL) {
  const a = left.hostname.toLowerCase().replace(/^www\./, ""); const b = right.hostname.toLowerCase().replace(/^www\./, "");
  return a === b;
}

function robotsPattern(path: string) {
  const anchored = path.endsWith("$"); const source = anchored ? path.slice(0, -1) : path;
  const escaped = source.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}${anchored ? "$" : ".*"}`);
}

export function parseRobots(body: string, crawlerName = "tractionspecpublicresearch") {
  const groups: Array<{ agents: string[]; rules: RobotsRule[] }> = []; let group: { agents: string[]; rules: RobotsRule[] } | undefined; const sitemaps: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trim(); if (!line) { group = undefined; continue; }
    const index = line.indexOf(":"); if (index < 0) continue;
    const key = line.slice(0, index).trim().toLowerCase(); const value = line.slice(index + 1).trim();
    if (key === "sitemap" && /^https?:\/\//i.test(value)) { sitemaps.push(value); continue; }
    if (key === "user-agent") {
      if (!group || group.rules.length) { group = { agents: [], rules: [] }; groups.push(group); }
      group.agents.push(value.toLowerCase()); continue;
    }
    if (group && (key === "allow" || key === "disallow") && value) group.rules.push({ allow: key === "allow", path: value });
  }
  const exact = groups.filter((candidate) => candidate.agents.some((agent) => crawlerName.includes(agent) || agent.includes("tractionspec")));
  const wildcard = groups.filter((candidate) => candidate.agents.includes("*"));
  return { rules: (exact.length ? exact : wildcard).flatMap((candidate) => candidate.rules), sitemaps: [...new Set(sitemaps)] } satisfies RobotsPolicy;
}

export function robotsAllows(policy: RobotsPolicy, url: URL) {
  const path = `${url.pathname}${url.search}`; const matches = policy.rules.filter((rule) => robotsPattern(rule.path).test(path));
  if (!matches.length) return true;
  matches.sort((a, b) => b.path.replace(/\*/g, "").length - a.path.replace(/\*/g, "").length || Number(b.allow) - Number(a.allow));
  return matches[0].allow;
}

function linkUrls(body: string, base: string) {
  const urls = new Set<string>();
  for (const match of body.matchAll(/<(?:a|link)\b[^>]*(?:href)\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const normalized = normalizePublicUrl(match[1], base); if (normalized) urls.add(normalized);
  }
  for (const match of body.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)) {
    const normalized = normalizePublicUrl(decodeEntities(match[1]), base); if (normalized) urls.add(normalized);
  }
  for (const match of body.matchAll(/<link(?:\s[^>]*)?>\s*(https?:\/\/[^<\s]+)\s*<\/link>/gi)) {
    const normalized = normalizePublicUrl(decodeEntities(match[1]), base); if (normalized) urls.add(normalized);
  }
  return [...urls];
}

function pageTitle(body: string, url: string) {
  const raw = body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? body.match(/<meta\b[^>]*(?:property|name)=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1];
  return raw ? htmlToPublicText(raw).slice(0, 240) : new URL(url).hostname;
}

function excerptAround(text: string, value: string) {
  const index = text.toLowerCase().indexOf(value.toLowerCase()); if (index < 0) return `Publicly observed on ${new URL(value.startsWith("http") ? value : "https://invalid.local").hostname || "the source page"}.`;
  return text.slice(Math.max(0, index - 90), Math.min(text.length, index + value.length + 110)).trim().slice(0, 300);
}

function validPublicEmail(value: string) {
  const email = value.toLowerCase().replace(/^mailto:/, "").split("?")[0]; const domain = email.split("@")[1] ?? "";
  return email.length <= 254 && !PLACEHOLDER_DOMAIN.test(domain) && !/\.(?:png|jpe?g|gif|svg|webp)$/i.test(email) && !/^(?:no-?reply|do-?not-?reply)@/i.test(email) ? email : undefined;
}

function normalizePhone(value: string) {
  const trimmed = value.trim();
  if (/^(?:19|20)\d{2}[-/. ](?:0?[1-9]|1[0-2])[-/. ](?:0?[1-9]|[12]\d|3[01])$/.test(trimmed)) return undefined;
  const digits = trimmed.replace(/\D/g, ""); if (digits.length < 8 || digits.length > 15 || /^(\d)\1+$/.test(digits)) return undefined;
  return `${value.trim().startsWith("+") ? "+" : ""}${digits}`;
}

function parseJsonLd(body: string, sourceUrl: string, observedAt: string) {
  const people: PublicPersonObservation[] = []; const contacts: PublicContactObservation[] = [];
  for (const match of body.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(match[1]); const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length) {
        const item = queue.shift(); if (!item || typeof item !== "object") continue;
        if (Array.isArray(item["@graph"])) queue.push(...item["@graph"]);
        const types = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
        if (!types.some((type) => String(type).toLowerCase() === "person")) continue;
        const name = typeof item.name === "string" ? htmlToPublicText(item.name).slice(0, 160) : ""; if (!name) continue;
        const role = typeof item.jobTitle === "string" ? htmlToPublicText(item.jobTitle).slice(0, 160) : undefined;
        const profileUrl = typeof item.url === "string" ? normalizePublicUrl(item.url, sourceUrl) : undefined;
        people.push({ name, role, profileUrl, sourceUrl, sourceExcerpt: `Structured public profile identifies ${name}${role ? ` as ${role}` : ""}.`, observedAt, confidence: .78 });
        const emailValue = typeof item.email === "string" ? validPublicEmail(item.email) : undefined;
        if (emailValue) contacts.push({ kind: "public_email", value: emailValue, personName: name, sourceUrl, sourceExcerpt: `Structured public profile publishes an email for ${name}.`, observedAt, confidence: .84 });
        const phoneValue = typeof item.telephone === "string" ? normalizePhone(item.telephone) : undefined;
        if (phoneValue) contacts.push({ kind: "direct_phone", value: phoneValue, personName: name, sourceUrl, sourceExcerpt: `Structured public profile publishes a phone number for ${name}.`, observedAt, confidence: .8 });
      }
    } catch { /* A malformed JSON-LD block is ignored, never repaired by guessing. */ }
  }
  return { people, contacts };
}

export function extractPublicObservations(body: string, sourceUrl: string, observedAt = new Date().toISOString()) {
  const text = htmlToPublicText(body); const contacts: PublicContactObservation[] = []; const seen = new Set<string>();
  const mailValues = [...body.matchAll(/href\s*=\s*["']mailto:([^"'?\s]+)[^"']*["']/gi)].map((match) => match[1]);
  for (const raw of [...mailValues, ...(text.match(EMAIL) ?? [])]) {
    const email = validPublicEmail(raw); if (!email || seen.has(`email:${email}`)) continue; seen.add(`email:${email}`);
    contacts.push({ kind: "company_email", value: email, sourceUrl, sourceExcerpt: excerptAround(text, email), observedAt, confidence: mailValues.includes(raw) ? .82 : .7 });
  }
  for (const raw of text.match(PHONE) ?? []) {
    const phone = normalizePhone(raw); if (!phone || seen.has(`phone:${phone}`)) continue; seen.add(`phone:${phone}`);
    contacts.push({ kind: "company_phone", value: phone, sourceUrl, sourceExcerpt: excerptAround(text, raw.trim()), observedAt, confidence: .62 });
  }
  for (const match of body.matchAll(/href\s*=\s*["']tel:([^"'?]+)[^"']*["']/gi)) {
    let raw = match[1]; try { raw = decodeURIComponent(raw); } catch { /* Preserve the observed literal when URL encoding is malformed. */ }
    const phone = normalizePhone(raw); if (!phone || seen.has(`phone:${phone}`)) continue; seen.add(`phone:${phone}`);
    contacts.push({ kind: "company_phone", value: phone, sourceUrl, sourceExcerpt: "Public telephone link observed on the source page.", observedAt, confidence: .78 });
  }
  for (const match of body.matchAll(/<form\b[^>]*action\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const action = normalizePublicUrl(match[1], sourceUrl); if (!action || !/contact|support|inquir|demo/i.test(`${action} ${match[0]}`) || seen.has(`form:${action}`)) continue; seen.add(`form:${action}`);
    contacts.push({ kind: "contact_form", value: action, sourceUrl, sourceExcerpt: "Public contact form observed on the source page.", observedAt, confidence: .75 });
  }
  for (const url of linkUrls(body, sourceUrl).filter((url) => /(?:linkedin\.com|x\.com|twitter\.com|github\.com)\//i.test(url))) {
    if (seen.has(`social:${url}`)) continue; seen.add(`social:${url}`);
    contacts.push({ kind: "social", value: url, sourceUrl, sourceExcerpt: "Public social or professional profile linked by the source page.", observedAt, confidence: .7 });
  }
  const structured = parseJsonLd(body, sourceUrl, observedAt);
  for (const contact of structured.contacts) {
    const existing = contacts.findIndex((item) => item.value.toLowerCase() === contact.value.toLowerCase());
    if (existing >= 0) contacts[existing] = contact; else contacts.push(contact);
  }
  return { text, contacts, people: structured.people };
}

function readLimited(response: Response, maxBytes: number) {
  const length = Number(response.headers.get("content-length")); if (Number.isFinite(length) && length > maxBytes) throw new Error(`Response exceeds the ${maxBytes}-byte public crawl limit.`);
  return response.arrayBuffer().then((buffer) => {
    if (buffer.byteLength > maxBytes) throw new Error(`Response exceeds the ${maxBytes}-byte public crawl limit.`);
    return new TextDecoder().decode(buffer);
  });
}

export async function crawlPublicSources(seedInputs: string[], options: PublicCrawlerOptions = {}): Promise<PublicCrawlResult> {
  const fetchImpl = options.fetchImpl ?? fetch; const assertPublic = options.assertPublicUrl ?? assertPublicNetworkUrl; const now = options.now ?? (() => new Date());
  const maxDepth = Math.max(0, Math.min(3, options.maxDepth ?? 2)); const maxPages = Math.max(1, Math.min(100, options.maxPages ?? 50));
  const delayMs = Math.max(0, options.delayMs ?? 1_000); const maxBytes = Math.max(64_000, Math.min(5_000_000, options.maxResponseBytes ?? 1_500_000));
  const seeds = [...new Set(seedInputs.map((value) => normalizePublicUrl(value)).filter((value): value is string => Boolean(value)))];
  if (!seeds.length) throw new Error("At least one public seed URL is required for public-crawl research.");
  const roots = seeds.map((seed) => new URL(seed)); const queue = seeds.map((url) => ({ url, depth: 0, kind: "page" as const })); const queued = new Set(seeds); const visited = new Set<string>();
  const pages: CrawledPublicPage[] = []; const skipped: PublicCrawlResult["skipped"] = []; const errors: PublicCrawlResult["errors"] = []; const policies = new Map<string, RobotsPolicy>(); const lastRequest = new Map<string, number>();

  const waitForHost = async (host: string) => {
    const remaining = (lastRequest.get(host) ?? 0) + delayMs - Date.now(); if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
    lastRequest.set(host, Date.now());
  };
  const guardedFetch = async (input: string, accept: string, beforeRequest?: (url: URL) => Promise<void>) => {
    let current = new URL(input);
    for (let redirect = 0; redirect <= 5; redirect += 1) {
      options.signal?.throwIfAborted(); await assertPublic(current); await beforeRequest?.(current); await waitForHost(current.host);
      const timeout = AbortSignal.timeout(20_000); const requestSignal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      const response = await fetchImpl(current, { headers: { "user-agent": USER_AGENT, accept }, redirect: "manual", signal: requestSignal });
      if (response.status >= 300 && response.status < 400 && response.headers.get("location")) { current = new URL(response.headers.get("location")!, current); continue; }
      return { response, finalUrl: current };
    }
    throw new Error("Too many redirects.");
  };
  const policyFor = async (url: URL) => {
    const origin = url.origin; const cached = policies.get(origin); if (cached) return cached;
    try {
      const { response } = await guardedFetch(`${origin}/robots.txt`, "text/plain");
      const policy = response.ok ? parseRobots(await readLimited(response, 512_000)) : { rules: [], sitemaps: [] };
      policies.set(origin, policy); return policy;
    } catch { const policy = { rules: [], sitemaps: [] }; policies.set(origin, policy); return policy; }
  };

  while (queue.length && pages.length < maxPages) {
    options.signal?.throwIfAborted(); const entry = queue.shift()!; queued.delete(entry.url); if (visited.has(entry.url)) continue; visited.add(entry.url);
    const url = new URL(entry.url); if (!roots.some((root) => sameSite(root, url))) { skipped.push({ url: entry.url, reason: "cross_domain" }); continue; }
    if (BLOCKED_PATH.test(url.pathname) || BLOCKED_QUERY.test(url.search.slice(1))) { skipped.push({ url: entry.url, reason: "private_or_login_path" }); continue; }
    try {
      const policy = await policyFor(url); if (!robotsAllows(policy, url)) { skipped.push({ url: entry.url, reason: "robots_denied" }); continue; }
      const { response, finalUrl } = await guardedFetch(entry.url, "text/html,application/xhtml+xml,text/plain,application/xml,text/xml,application/rss+xml,application/atom+xml;q=0.9", async (requestedUrl) => {
        if (!roots.some((root) => sameSite(root, requestedUrl))) throw new CrawlSkipError("cross_domain_redirect");
        if (!robotsAllows(await policyFor(requestedUrl), requestedUrl)) throw new CrawlSkipError("robots_denied");
      });
      const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
      if (!response.ok) { errors.push({ url: entry.url, message: `HTTP ${response.status}` }); continue; }
      if (!TEXT_TYPES.test(contentType)) { skipped.push({ url: entry.url, reason: "unsupported_content_type" }); continue; }
      const body = await readLimited(response, maxBytes); const observedAt = now().toISOString(); const extracted = extractPublicObservations(body, finalUrl.toString(), observedAt);
      const links = linkUrls(body, finalUrl.toString()).filter((link) => roots.some((root) => sameSite(root, new URL(link))));
      pages.push({ url: finalUrl.toString(), title: pageTitle(body, finalUrl.toString()), excerpt: extracted.text.slice(0, 4_000), contentType, depth: entry.depth, fetchedAt: observedAt, links, contacts: extracted.contacts, people: extracted.people });
      const discoveryLinks = entry.depth === 0 ? [...policy.sitemaps, `${finalUrl.origin}/sitemap.xml`, `${finalUrl.origin}/feed`, `${finalUrl.origin}/rss.xml`] : [];
      if (entry.depth < maxDepth) for (const candidate of [...discoveryLinks, ...links]) {
        const normalized = normalizePublicUrl(candidate, finalUrl.toString()); if (!normalized || visited.has(normalized) || queued.has(normalized)) continue;
        if (!roots.some((root) => sameSite(root, new URL(normalized)))) continue;
        queued.add(normalized); queue.push({ url: normalized, depth: entry.depth + 1, kind: "page" });
      }
    } catch (error) {
      if (error instanceof CrawlSkipError) skipped.push({ url: entry.url, reason: error.reason });
      else errors.push({ url: entry.url, message: error instanceof Error ? error.message : "Public page retrieval failed." });
    }
  }
  const uniqueContacts = new Map<string, PublicContactObservation>(); for (const contact of pages.flatMap((page) => page.contacts)) uniqueContacts.set(`${contact.kind}:${contact.value.toLowerCase()}`, contact);
  const uniquePeople = new Map<string, PublicPersonObservation>(); for (const person of pages.flatMap((page) => page.people)) uniquePeople.set(`${person.name.toLowerCase()}|${person.role?.toLowerCase() ?? ""}`, person);
  return { seeds, pages, contacts: [...uniqueContacts.values()], people: [...uniquePeople.values()], skipped, errors, exhausted: queue.length === 0 };
}
