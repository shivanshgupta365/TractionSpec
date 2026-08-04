import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TargetCriteria } from "@/lib/domain";

const mocks = vi.hoisted(() => ({ getDataProviderKey: vi.fn() }));
vi.mock("@/server/data-connections", () => ({ getDataProviderKey: mocks.getDataProviderKey }));

import { discoverPeople as discoverApolloPeople } from "./apollo";
import { discoverPeople as discoverBravePeople } from "./brave";
import { discoverCompanies as discoverHunterCompanies } from "./hunter";
import { discoverPeople as discoverPdlPeople } from "./pdl";
import { discoverPeople as discoverProspeoPeople, enrichPerson as enrichProspeoPerson } from "./prospeo";

const criteria: TargetCriteria = {
  id: "criteria_1", campaignId: "campaign_1", targetMode: "both",
  geographies: ["United States"], verticals: ["B2B SaaS"], companySizes: ["50-200"],
  signals: ["hiring"], roleSeniorities: ["VP Operations", "COO"], desiredProof: "paid design partner",
  exclusions: [], createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
};

function response(payload: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" }, ...init });
}

describe("enrichment provider contracts", () => {
  beforeEach(() => { mocks.getDataProviderKey.mockResolvedValue("test-provider-key"); });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it("uses Apollo's current API-search endpoint and normalizes people", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ people: [{ id: "person_1", name: "Ada Lovelace", title: "COO", organization: { primary_domain: "example.com", name: "Example" } }], pagination: { page: 1, total_pages: 2 } }));
    vi.stubGlobal("fetch", fetchMock);
    const page = await discoverApolloPeople({ criteria, query: "operators", limit: 25, companyDomains: ["example.com"] });
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.apollo.io/api/v1/mixed_people/api_search");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ q_organization_domains_list: ["example.com"], person_titles: ["VP Operations", "COO"] });
    expect(page).toMatchObject({ cursor: "2", exhausted: false, items: [{ provider: "apollo", name: "Ada Lovelace", companyDomain: "example.com" }] });
  });

  it("sends Hunter's natural-language body and only adds an offset on continuation", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => response({ data: [{ domain: "example.com", organization: "Example" }], meta: { results: 200, limit: 100, offset: 0 } }));
    vi.stubGlobal("fetch", fetchMock);
    await discoverHunterCompanies({ criteria, query: "US SaaS companies", limit: 25 });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ query: "US SaaS companies" });
    await discoverHunterCompanies({ criteria, query: "US SaaS companies", limit: 25, cursor: "100" });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ query: "US SaaS companies", offset: 100 });
  });

  it("does not attach an unrelated Brave person result to the first company", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ web: { results: [{ title: "Grace Hopper - VP Engineering", url: "https://www.linkedin.com/in/grace", description: "VP Engineering at Unrelated Corporation" }] } })));
    const page = await discoverBravePeople({ criteria, query: "buyers", limit: 10, companyDomains: ["example.com"] });
    expect(page.items).toEqual([]);
  });

  it("uses PDL scroll tokens and materializes licensed contact fields", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ data: [{ id: "pdl_1", full_name: "Ada Lovelace", job_title: "COO", job_company_website: "example.com", work_email: "ada@example.com", phone_numbers: [{ number: "+1 555 0100" }] }], total: 50, scroll_token: "next-token" }));
    vi.stubGlobal("fetch", fetchMock);
    const page = await discoverPdlPeople({ criteria, query: "buyers", limit: 25, cursor: "prior-token", companyDomains: ["example.com"] });
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.get("scroll_token")).toBe("prior-token");
    expect(url.searchParams.get("from")).toBeNull();
    expect(page.cursor).toBe("next-token");
    expect(page.items[0].contacts).toEqual(expect.arrayContaining([expect.objectContaining({ value: "ada@example.com", originType: "licensed_provider" }), expect.objectContaining({ kind: "direct_phone", originType: "licensed_provider" })]));
  });

  it("maps Prospeo's current person schema and sends company/title filters", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ error: false, results: [{ person: { person_id: "prospeo_1", full_name: "Ada Lovelace", current_job_title: "COO", current_job_key: "job_1", job_history: [{ job_key: "job_1", current: true, seniority: "C-Suite" }] }, company: { website: "https://example.com", name: "Example" } }], pagination: { current_page: 1, total_page: 2 } }));
    vi.stubGlobal("fetch", fetchMock);
    const page = await discoverProspeoPeople({ criteria, query: "buyers", limit: 25, companyDomains: ["example.com"] });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ page: 1, filters: { company: { websites: { include: ["example.com"] } }, person_job_title: { include: ["VP Operations", "COO"] } } });
    expect(page.items[0]).toMatchObject({ providerRecordId: "prospeo_1", role: "COO", seniority: "C-Suite", companyDomain: "example.com" });
    expect(page.cursor).toBe("2");
  });

  it("uses Prospeo's nested enrichment contract and never stores a masked email", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: false, person: { email: { status: "VERIFIED", revealed: true, email: "ada@example.com" } } }))
      .mockResolvedValueOnce(response({ error: false, person: { email: { status: "VERIFIED", revealed: false, email: "a**@example.com" } } }));
    vi.stubGlobal("fetch", fetchMock);
    const person = { provider: "prospeo" as const, providerRecordId: "prospeo_1", name: "Ada Lovelace", role: "COO", companyDomain: "example.com", source: { excerpt: "Licensed result", observedAt: "2026-01-01T00:00:00Z", confidence: .7 } };
    const contacts = await enrichProspeoPerson(person);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ only_verified_email: true, data: { person_id: "prospeo_1" } });
    expect(contacts).toEqual([expect.objectContaining({ value: "ada@example.com", verification: "verified", originType: "licensed_provider" })]);
    await expect(enrichProspeoPerson(person)).resolves.toEqual([]);
  });
});
