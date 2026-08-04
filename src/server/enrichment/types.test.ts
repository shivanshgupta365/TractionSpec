import { describe, expect, it } from "vitest";
import { checkedJson, companyFingerprint, contactFingerprint, normalizeDomain, normalizeProviderError, personFingerprint, ProviderRequestError } from "./types";

describe("discovery identity normalization", () => {
  it("deduplicates equivalent company domains", () => {
    expect(normalizeDomain("https://www.Example.com/path")).toBe("example.com");
    expect(companyFingerprint("www.example.com")).toBe(companyFingerprint("https://example.com/about"));
  });

  it("uses company context for people and normalized contact values", () => {
    expect(personFingerprint(" Ada   Lovelace ", "WWW.EXAMPLE.COM")).toBe("person:ada lovelace|example.com");
    expect(contactFingerprint("work_email", " Founder@Example.com ")).toBe("contact:work_email:founder@example.com");
    expect(contactFingerprint("direct_phone", "+1 (555) 010-0200")).toBe(contactFingerprint("direct_phone", "+1 555 010 0200"));
  });

  it("normalizes provider refusal, quota, retry, and timeout failures", async () => {
    await expect(checkedJson(new Response('{"error_code":"INVALID_API_KEY"}', { status: 400 }), "prospeo")).rejects.toMatchObject({ code: "auth", retryable: false });
    await expect(checkedJson(new Response('{"error_code":"INSUFFICIENT_CREDITS"}', { status: 400 }), "prospeo")).rejects.toMatchObject({ code: "quota", retryable: false });
    await expect(checkedJson(new Response("rate", { status: 429 }), "hunter")).rejects.toMatchObject({ code: "rate_limit", retryable: true });
    expect(normalizeProviderError(new DOMException("timed out", "TimeoutError"), "pdl")).toMatchObject({ code: "timeout", retryable: true });
    expect(await checkedJson(new Response("not-json", { status: 200 }), "brave")).toEqual({ raw: "not-json" });
    expect(new ProviderRequestError("blocked", "invalid").name).toBe("ProviderRequestError");
  });
});
