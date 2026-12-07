import { expect, test } from "@playwright/test";

// Proves the whole chain works: browser, web app, server and database.
test("a seeded user can sign in with the dev login", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Marketing Platform" })).toBeVisible();

  await page.getByLabel("Dev user").selectOption({ label: "Asha Admin" });
  await expect(page.getByText("Signed in as Asha Admin", { exact: true })).toBeVisible();
});
