import { expect, test } from "@playwright/test";

const markdown = (name: string, statement: string) => ({
  name,
  mimeType: "text/markdown",
  buffer: Buffer.from(`# ${name}\n\n${statement}\n`),
});

test("named workspaces isolate sources and expose Connection Centre plus Spec AI", async ({
  page,
}) => {
  const unique = Date.now().toString(36);
  const created = await page.request.post("/api/workspaces", {
    data: {
      workspaceName: `Acme proof ${unique}`,
      companyName: "Acme Systems",
      objective: "Prove a paid operations workflow",
    },
  });
  expect(created.ok()).toBeTruthy();
  const workspace = (
    (await created.json()) as {
      workspace: { id: string; workspaceName: string; companyName: string };
    }
  ).workspace;

  for (const file of [
    markdown("Product brief", "Acme coordinates recurring operations reviews."),
    markdown(
      "Market note",
      "Do not claim that Acme reduces costs without customer evidence.",
    ),
  ]) {
    const upload = await page.request.post(
      `/api/workspaces/${workspace.id}/sources`,
      { multipart: { file } },
    );
    expect(upload.ok()).toBeTruthy();
  }
  const afterUpload = await page.request.get(`/api/workspaces/${workspace.id}`);
  const uploadedWorkspace = (
    (await afterUpload.json()) as {
      workspace: {
        companyName: string;
        documents: unknown[];
        truthItems: Array<{ status: string }>;
      };
    }
  ).workspace;
  expect(uploadedWorkspace.companyName).toBe("Acme Systems");
  expect(uploadedWorkspace.documents).toHaveLength(2);
  expect(
    uploadedWorkspace.truthItems.some(
      (item) => item.status === "prohibited_claim",
    ),
  ).toBeTruthy();

  const sourcesResponse = await page.request.get(
    `/api/workspaces/${workspace.id}/sources`,
  );
  const sources = (
    (await sourcesResponse.json()) as {
      sources: Array<{ id: string; versionCount: number }>;
    }
  ).sources;
  const version = await page.request.post(
    `/api/workspaces/${workspace.id}/sources/${sources[0]!.id}/version`,
    {
      multipart: {
        file: markdown(
          "Product brief v2",
          "Acme now supports source-linked review notes.",
        ),
      },
    },
  );
  expect(version.ok()).toBeTruthy();
  const versioned = (
    (await (
      await page.request.get(`/api/workspaces/${workspace.id}/sources`)
    ).json()) as { sources: Array<{ id: string; versionCount: number }> }
  ).sources;
  expect(
    versioned.find((item) => item.id === sources[0]!.id)?.versionCount,
  ).toBe(2);

  const isolated = await page.request.post("/api/workspaces", {
    data: {
      workspaceName: `Beta launch ${unique}`,
      companyName: "Beta Works",
      objective: "Validate a new buying committee",
    },
  });
  const isolatedWorkspace = (
    (await isolated.json()) as {
      workspace: { id: string; documents: unknown[] };
    }
  ).workspace;
  expect(isolatedWorkspace.documents).toHaveLength(0);
  expect(
    (
      await page.request.patch(`/api/workspaces/${workspace.id}`, {
        data: { active: true },
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (
      await page.request.patch(
        `/api/workspaces/${workspace.id}/research-policy`,
        { data: { mode: "public_crawl", seedUrls: ["https://example.com"] } },
      )
    ).ok(),
  ).toBeTruthy();

  await page.goto("/");
  await expect(
    page.getByText(`Acme proof ${unique}`, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Acme Systems", { exact: false }).first(),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Connection Centre/ })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "Model Access" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Data Access" })).toBeVisible();
  await page.getByRole("button", { name: "Data Access" }).click();
  await expect(page.getByText("Choose the evidence waterfall.")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Spec AI" }).click();
  await expect(
    page.getByRole("heading", { name: "Ask the spec. Control the work." }),
  ).toBeVisible();

  const help = await page.request.get(
    `/api/spec-ai/help/search?workspaceId=${workspace.id}&q=add%20source`,
  );
  expect(help.ok()).toBeTruthy();
  expect(
    ((await help.json()) as { results: unknown[] }).results.length,
  ).toBeGreaterThan(0);
});
