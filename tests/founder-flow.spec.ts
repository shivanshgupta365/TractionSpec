import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
  "synthetic-company-spec.md",
);

test("generic Company Spec → reviewed truth → public targets → safe outbound gate → distinct exports", async ({
  page,
}) => {
  const workspaceResponse = await page.request.post("/api/workspaces", {
    data: {
      workspaceName: `Founder flow ${Date.now().toString(36)}`,
      companyName: "Neutral Systems",
      objective: "Recruit three paid design partners",
    },
  });
  expect(workspaceResponse.ok()).toBeTruthy();
  const workspaceId = (
    (await workspaceResponse.json()) as { workspace: { id: string } }
  ).workspace.id;
  const source = await readFile(fixture);
  const upload = await page.request.post(
    `/api/workspaces/${workspaceId}/sources`,
    {
      multipart: {
        file: {
          name: "generic-company-spec.md",
          mimeType: "text/markdown",
          buffer: source,
        },
      },
    },
  );
  expect(upload.ok()).toBeTruthy();
  const build = await page.request.post("/api/build", {
    data: { workspaceId, provider: "openai", model: "gpt-5.6" },
  });
  expect(build.ok()).toBeTruthy();
  const campaign = await page.request.post("/api/campaigns", {
    data: {
      workspaceId,
      name: "Workflow proof",
      goal: "Three paid discovery conversations",
      targetMode: "both",
      verticals: ["Operations software"],
      signals: ["Hiring"],
      desiredProof: "A paid design-partner proposal",
    },
  });
  expect(campaign.ok()).toBeTruthy();
  const campaignState = (await campaign.json()) as {
    workspace: { campaigns: Array<{ id: string }> };
  };
  const campaignId = campaignState.workspace.campaigns[0]!.id;
  const account = await page.request.post("/api/accounts", {
    data: {
      workspaceId,
      name: "Northstar Operations",
      domain: "northstar.example",
      sourceUrl: "https://example.com/public-proof",
      sourceExcerpt:
        "Northstar is hiring an operations systems lead to standardize recurring workflows.",
      campaignId,
    },
  });
  expect(account.ok()).toBeTruthy();
  const accountState = (await account.json()) as {
    workspace: { accounts: Array<{ id: string }> };
  };
  const accountId = accountState.workspace.accounts[0]!.id;
  const person = await page.request.post("/api/people", {
    data: {
      workspaceId,
      accountId,
      name: "Riley Chen",
      role: "VP Operations",
      sourceUrl: "https://example.com/team",
      sourceExcerpt: "Riley Chen leads operations systems at Northstar.",
      campaignId,
    },
  });
  expect(person.ok()).toBeTruthy();
  const personState = (await person.json()) as {
    workspace: { people: Array<{ id: string }> };
  };
  const personId = personState.workspace.people[0]!.id;
  const contact = await page.request.post("/api/contacts", {
    data: {
      workspaceId,
      accountId,
      personId,
      kind: "public_email",
      value: "riley@northstar.example",
      sourceUrl: "https://example.com/team",
      sourceExcerpt: "For operations questions email riley@northstar.example.",
      confidence: 0.7,
    },
  });
  expect(contact.ok()).toBeTruthy();
  const contactState = (await contact.json()) as {
    workspace: {
      contactChannels: Array<{
        id: string;
        sourceUrl: string;
        confidence: number;
      }>;
    };
  };
  expect(contactState.workspace.contactChannels[0]).toMatchObject({
    sourceUrl: "https://example.com/team",
    confidence: 0.7,
  });
  const channelId = contactState.workspace.contactChannels[0]!.id;
  expect(
    (
      await page.request.patch("/api/contacts", {
        data: { workspaceId, id: channelId, action: "approve" },
      })
    ).ok(),
  ).toBeTruthy();
  const message = await page.request.post("/api/messages", {
    data: { workspaceId, accountId, personId, channelId, campaignId },
  });
  expect(message.ok()).toBeTruthy();
  const messageState = (await message.json()) as {
    workspace: {
      messages: Array<{ id: string; claimRisk: string; evidenceIds: string[] }>;
    };
  };
  expect(messageState.workspace.messages[0]).toMatchObject({
    claimRisk: "clear",
  });
  expect(
    messageState.workspace.messages[0]!.evidenceIds.length,
  ).toBeGreaterThan(0);
  const messageId = messageState.workspace.messages[0]!.id;
  expect(
    (
      await page.request.patch("/api/messages", {
        data: { workspaceId, id: messageId, action: "approve" },
      })
    ).ok(),
  ).toBeTruthy();
  const sequence = await page.request.post("/api/sequences", {
    data: { workspaceId, messageIds: [messageId], campaignId },
  });
  expect(sequence.ok()).toBeTruthy();
  const sequenceId = (
    (await sequence.json()) as {
      workspace: { sequences: Array<{ id: string }> };
    }
  ).workspace.sequences[0]!.id;
  expect(
    (
      await page.request.patch("/api/sequences", {
        data: { workspaceId, id: sequenceId, action: "confirm" },
      })
    ).ok(),
  ).toBeTruthy();
  const blockedStart = await page.request.patch("/api/sequences", {
    data: { workspaceId, id: sequenceId, action: "start" },
  });
  expect(blockedStart.status()).toBe(400);
  expect(((await blockedStart.json()) as { error: string }).error).toContain(
    "Gmail sender",
  );
  const csv = await page.request.get(
    `/api/export?format=csv&kind=contacts&workspaceId=${workspaceId}`,
  );
  expect(csv.ok()).toBeTruthy();
  expect(await csv.text()).toContain("riley@northstar.example");
  expect(
    (
      await page.request.patch(`/api/workspaces/${workspaceId}`, {
        data: { active: true },
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto("/");
  await expect(page.getByText("What are you trying to prove?")).toBeVisible();
  await page.getByRole("button", { name: "Knowledge" }).click();
  await expect(
    page.getByText("Build the market motion from reviewed product truth."),
  ).toBeVisible();
  await expect(page.getByText("prohibited claim")).toBeVisible();
  await page.getByRole("button", { name: "Targets" }).click();
  await expect(
    page.getByText("Rank companies and buyers by proof, not vibes."),
  ).toBeVisible();
});
