import { describe, expect, it, vi } from "vitest";
import { assertPublicNetworkUrl, crawlPublicSources, extractPublicObservations, normalizePublicUrl, parseRobots, robotsAllows } from "./crawler";

describe("public research crawler", () => {
  it("honors robots rules, follows same-domain pages/sitemaps/feeds, and keeps contact provenance", async () => {
    const pages: Record<string, { body: string; type?: string; status?: number }> = {
      "https://acme.test/robots.txt": { body: "User-agent: *\nDisallow: /blocked\nAllow: /blocked/public\nSitemap: https://acme.test/sitemap.xml", type: "text/plain" },
      "https://acme.test/": { body: `<html><head><title>Acme</title></head><body>Call +1 (415) 555-1212 or email sales@acme.test.<a href="/team">Team</a><a href="/blocked">Blocked</a><a href="https://other.test/lead">Other</a></body></html>` },
      "https://acme.test/team": { body: `<script type="application/ld+json">{"@type":"Person","name":"Ada Buyer","jobTitle":"VP Operations","url":"/team/ada","email":"ada@acme.test","telephone":"+1 415 555 0100"}</script><a href="mailto:ada@acme.test">Ada</a>` },
      "https://acme.test/team/ada": { body: "Ada Buyer leads operations." },
      "https://acme.test/sitemap.xml": { body: "<urlset><url><loc>https://acme.test/about</loc></url></urlset>", type: "application/xml" },
      "https://acme.test/about": { body: "About Acme." },
      "https://acme.test/feed": { body: "<rss><channel><item><link>https://acme.test/news</link></item></channel></rss>", type: "application/rss+xml" },
      "https://acme.test/rss.xml": { body: "", type: "application/rss+xml" },
      "https://acme.test/news": { body: "Acme launched a new operations platform." },
    };
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof URL ? input.toString() : typeof input === "string" ? input : input.url; const page = pages[url];
      return page ? new Response(page.body, { status: page.status ?? 200, headers: { "content-type": page.type ?? "text/html" } }) : new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
    }) as unknown as typeof fetch;
    const result = await crawlPublicSources(["https://acme.test/"], { fetchImpl, assertPublicUrl: async () => undefined, delayMs: 0, maxPages: 20, maxDepth: 2, now: () => new Date("2026-07-22T00:00:00Z") });
    expect(result.pages.map((page) => page.url)).toEqual(expect.arrayContaining(["https://acme.test/", "https://acme.test/team", "https://acme.test/about", "https://acme.test/news"]));
    expect(result.pages.some((page) => page.url.includes("other.test"))).toBe(false);
    expect(result.skipped).toContainEqual({ url: "https://acme.test/blocked", reason: "robots_denied" });
    expect(result.contacts).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "company_email", value: "sales@acme.test", sourceUrl: "https://acme.test/" }),
      expect.objectContaining({ kind: "company_phone", value: "+14155551212", sourceUrl: "https://acme.test/" }),
      expect.objectContaining({ kind: "public_email", value: "ada@acme.test", personName: "Ada Buyer", sourceUrl: "https://acme.test/team" }),
      expect.objectContaining({ kind: "direct_phone", value: "+14155550100", personName: "Ada Buyer", sourceUrl: "https://acme.test/team" }),
    ]));
    expect(result.people).toContainEqual(expect.objectContaining({ name: "Ada Buyer", role: "VP Operations", profileUrl: "https://acme.test/team/ada" }));
  });

  it("uses the longest robots match and rejects private or credential-bearing destinations", async () => {
    const policy = parseRobots("User-agent: *\nDisallow: /private\nAllow: /private/public\n");
    expect(robotsAllows(policy, new URL("https://example.com/private/report"))).toBe(false);
    expect(robotsAllows(policy, new URL("https://example.com/private/public/report"))).toBe(true);
    await expect(assertPublicNetworkUrl(new URL("http://127.0.0.1/admin"))).rejects.toThrow(/Private|Local|public/i);
    await expect(assertPublicNetworkUrl(new URL("https://user:password@example.com/"))).rejects.toThrow(/Credential/i);
    expect(normalizePublicUrl("https://example.com/login")).toBeUndefined();
    expect(normalizePublicUrl("javascript:alert(1)")).toBeUndefined();
  });

  it("does not follow a same-site seed through a cross-domain redirect", async () => {
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof URL ? input.toString() : typeof input === "string" ? input : input.url;
      if (url === "https://acme.test/robots.txt") return new Response("User-agent: *\nAllow: /", { status: 200, headers: { "content-type": "text/plain" } });
      if (url === "https://acme.test/") return new Response(null, { status: 302, headers: { location: "https://private-vendor.test/profile" } });
      throw new Error("The cross-domain destination must not be fetched.");
    }) as unknown as typeof fetch;
    const result = await crawlPublicSources(["https://acme.test/"], { fetchImpl, assertPublicUrl: async () => undefined, delayMs: 0 });
    expect(result.pages).toEqual([]);
    expect(result.skipped).toContainEqual({ url: "https://acme.test/", reason: "cross_domain_redirect" });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("extracts only observed contacts and filters placeholders and no-reply addresses", () => {
    const result = extractPublicObservations(`<p>hello@example.com noreply@real.test founders@real.test +44 20 7946 0958</p><a href="tel:+1-212-555-0100">Call US</a><form action="/contact-us"></form>`, "https://real.test/about", "2026-07-22T00:00:00Z");
    expect(result.contacts.map((contact) => contact.value)).toEqual(expect.arrayContaining(["founders@real.test", "+442079460958", "+12125550100", "https://real.test/contact-us"]));
    expect(result.contacts.map((contact) => contact.value)).not.toEqual(expect.arrayContaining(["hello@example.com", "noreply@real.test"]));
  });
});
