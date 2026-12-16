import { expect, test } from "@playwright/test";
import { placeRealOrder, restaurantBySlug, signIn, watchForMismatches } from "./fixtures";

test("the owner edits the restaurant profile, alert numbers and the ordering switch; the backend stores each", async ({ page }) => {
  const watch = watchForMismatches(page);
  const before = await restaurantBySlug();

  await signIn(page, "owner");
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();

  // The form starts from the backend's values.
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(before.name);
  await expect(page.getByLabel("City")).toHaveValue(before.city ?? "");
  await expect(page.getByLabel("Sales tax (%)")).toHaveValue(String(before.tax_rate_bps / 100));
  await expect(page.getByLabel("Time zone")).toHaveValue(before.timezone);

  // --- profile ------------------------------------------------------------------------------------
  await page.getByLabel("Description").fill("Burgers, wings and shakes. Updated by the integration test.");
  await page.getByLabel("Phone", { exact: true }).fill("+1 512 555 0188");
  await page.getByLabel("Address line 2").fill("Suite 4");
  await page.getByLabel("Sales tax (%)").fill("8.5");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved")).toBeVisible();

  let real = await restaurantBySlug();
  expect(real.description).toBe("Burgers, wings and shakes. Updated by the integration test.");
  expect(real.phone).toBe("+1 512 555 0188");
  expect((real as unknown as { address_line2: string }).address_line2).toBe("Suite 4");
  expect(real.tax_rate_bps).toBe(850);
  expect(real.name).toBe(before.name);
  expect(real.timezone).toBe(before.timezone);
  expect(real.settings).toEqual(before.settings); // a profile save leaves the settings document alone

  // The new tax rate is what the next real order is charged.
  const taxed = placeRealOrder({ customer_name: "Tax Check", lines: [{ item_ref: "A04" }] });
  expect(taxed.tax_minor).toBe(Math.floor((taxed.subtotal_minor * 850 + 5000) / 10000));

  // --- staff alert numbers ----------------------------------------------------------------------------
  await page.getByLabel("WhatsApp numbers").fill("+1 512 555 0142, (512) 555-0143");
  await page.getByRole("button", { name: "Save numbers" }).click();
  await expect(page.getByText("Alert numbers saved")).toBeVisible();
  real = await restaurantBySlug();
  expect(real.settings.staff_alert_whatsapp).toEqual(["15125550142", "15125550143"]);
  for (const [key, value] of Object.entries(before.settings)) {
    if (key !== "staff_alert_whatsapp") expect(real.settings[key]).toEqual(value);
  }
  await expect(page.getByText("Currently alerting:")).toContainText("(512) 555-0142");

  await page.getByLabel("WhatsApp numbers").fill("12345");
  await page.getByRole("button", { name: "Save numbers" }).click();
  await expect(page.getByText("isn't a valid phone number")).toBeVisible();
  expect((await restaurantBySlug()).settings.staff_alert_whatsapp).toEqual(["15125550142", "15125550143"]);

  // --- accepting orders ---------------------------------------------------------------------------------
  const accepting = page.getByRole("switch", { name: "Accepting orders" });
  await expect(accepting).toBeChecked();
  await accepting.click();
  await expect(page.getByText("Ordering is off")).toBeVisible();
  expect((await restaurantBySlug()).is_accepting_orders).toBe(false);
  // The real ordering flow now turns customers away.
  expect(() => placeRealOrder({ customer_name: "Paused Check", lines: [{ item_ref: "A04" }] })).toThrow(/not taking orders/i);

  await accepting.click();
  await expect(page.getByText("Ordering is back on")).toBeVisible();
  expect((await restaurantBySlug()).is_accepting_orders).toBe(true);

  // --- a reload shows what was saved ------------------------------------------------------------------------
  await page.reload();
  await expect(page.getByLabel("Description")).toHaveValue("Burgers, wings and shakes. Updated by the integration test.");
  await expect(page.getByLabel("Phone", { exact: true })).toHaveValue("+1 512 555 0188");
  await expect(page.getByLabel("Sales tax (%)")).toHaveValue("8.5");
  await expect(page.getByLabel("WhatsApp numbers")).toHaveValue("+15125550142, +15125550143");

  // Put tax, phone and alerts back so later tests see the seeded restaurant.
  await page.getByLabel("Sales tax (%)").fill(String(before.tax_rate_bps / 100));
  await page.getByLabel("Phone", { exact: true }).fill(before.phone ?? "");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved")).toBeVisible();
  expect((await restaurantBySlug()).tax_rate_bps).toBe(before.tax_rate_bps);
  watch.expectClean();
});

test("an email the backend would store unchecked is refused by the dashboard", async ({ page }) => {
  const before = await restaurantBySlug();
  await signIn(page, "owner");
  await page.goto("/settings");
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("That email address doesn't look right.")).toBeVisible();
  expect((await restaurantBySlug() as unknown as { email: string | null }).email).toBe((before as unknown as { email: string | null }).email);
});
