import { expect, test } from "@playwright/test";

const markdown = (name: string, body: string) => ({
  name,
  mimeType: "text/markdown",
  buffer: Buffer.from(`# ${name}\n\n${body}\n`),
});

test("source deletion, proof lifecycle, and empty Targets recovery stay operational", async ({ page }) => {
  const suffix = Date.now().toString(36);
  const created = await page.request.post("/api/workspaces", {
    data: { workspaceName: `QA workspace ${suffix}`, companyName: "QA Systems", objective: "Prove a bounded workflow" },
  });
  const workspaceId = ((await created.json()) as { workspace: { id: string } }).workspace.id;
  for (const file of [
    markdown("Primary source.md", "QA Systems documents a recurring workflow."),
    markdown("Secondary source.md", "The outcome remains a hypothesis until buyer evidence exists."),
  ]) {
    expect((await page.request.post(`/api/workspaces/${workspaceId}/sources`, { multipart: { file } })).ok()).toBeTruthy();
  }

  await page.goto("/");
  await page.getByRole("button", { name: "Knowledge" }).click();
  await page.getByRole("button", { name: /2 indexed sources/ }).click();
  const sourceRow = page.locator(".source-list article").filter({ hasText: "Primary source.md" });
  await sourceRow.getByRole("button", { name: "Delete" }).click();
  await page.locator(".source-delete-confirmation input").fill("Primary source.md");
  await page.getByRole("button", { name: "Delete permanently" }).click();
  await expect(page.getByText(/Primary source\.md and 1 immutable version/)).toBeVisible();
  const afterDelete = (await (await page.request.get(`/api/workspaces/${workspaceId}`)).json()) as { workspace: { companyName: string; documents: unknown[] } };
  expect(afterDelete.workspace.companyName).toBe("QA Systems");
  expect(afterDelete.workspace.documents).toHaveLength(1);

  await page.getByRole("button", { name: "Proof" }).click();
  await page.getByPlaceholder("Proof milestone or go / no-go decision").fill("Confirm buyer owns the baseline");
  await page.getByRole("button", { name: "Add milestone" }).click();
  const milestone = page.locator(".task-list > div").filter({ hasText: "Confirm buyer owns the baseline" });
  await expect(milestone).toBeVisible();
  await milestone.getByRole("button", { name: "Complete" }).click();
  await expect(milestone.getByText("complete", { exact: true })).toBeVisible();
  await milestone.getByRole("button", { name: "Reopen" }).click();
  await expect(milestone.getByText("open", { exact: true })).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await milestone.getByRole("button", { name: "Delete" }).click();
  await expect(milestone).toHaveCount(0);

  await page.getByRole("button", { name: "Targets" }).click();
  await expect(page.getByRole("heading", { name: "No targets discovered yet." })).toBeVisible();
  await page.getByRole("button", { name: "Open Discover" }).click();
  await expect(page.getByRole("heading", { name: "Build the next evidence-backed target batch." })).toBeVisible();
});
