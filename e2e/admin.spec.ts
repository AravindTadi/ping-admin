import { expect, test } from "@playwright/test";
import { resetBackend, signIn } from "./fixtures";

test.beforeEach(resetBackend);

test("a platform admin creates a tenant, switches to it and sets its hours", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto("/admin/tenants");

  const rows = page.getByTestId("tenant-row");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Maple Street Grill");
  await expect(rows.first()).toContainText("Meta Cloud API");

  await page.getByRole("button", { name: "New tenant" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Restaurant name").fill("Harbor Noodle Bar");
  await dialog.getByLabel("WhatsApp provider").selectOption("twilio");
  await dialog.getByLabel("Twilio sender ID").fill("200000000000002");
  await dialog.getByRole("button", { name: "Create tenant" }).click();

  const created = rows.filter({ hasText: "Harbor Noodle Bar" });
  await expect(created).toContainText("harbor-noodle-bar");
  await expect(created).toContainText("Twilio");

  // The nav selector appears once there is more than one tenant; switching isolates data.
  await page.getByLabel("Active tenant").selectOption({ label: "Harbor Noodle Bar" });
  await page.goto("/orders");
  await expect(page.getByText("No open orders right now")).toBeVisible();
  await expect(page.getByTestId("order-row")).toHaveCount(0);

  await page.goto("/hours");
  await expect(page.getByTestId("hours-row")).toHaveCount(2); // weekday / weekend
  await page.getByRole("switch", { name: "Weekdays open" }).click();
  await page.getByRole("button", { name: "Save hours" }).click();
  await expect(page.getByText("Hours saved")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Weekdays opens")).toHaveValue("11:00");
  await expect(page.getByRole("switch", { name: "Weekend open" })).not.toBeChecked();
});
