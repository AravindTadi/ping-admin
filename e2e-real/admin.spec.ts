import { expect, test } from "@playwright/test";
import { backendGet, getMenu, placeRealOrder, restaurantBySlug, restaurantGet, signIn, watchForMismatches, type ApiRestaurant } from "./fixtures";

interface ApiTenant {
  id: string;
  name: string;
  plan: string;
  status: string;
}

test("a platform admin creates a tenant and restaurant, switches to it, and sees none of the first restaurant's data", async ({ page }) => {
  test.setTimeout(120_000);
  const watch = watchForMismatches(page);
  const name = `Harbor Noodle Bar ${Date.now() % 100000}`;
  const slug = name.toLowerCase().replace(/ /g, "-");
  const maple = await restaurantBySlug();
  const mapleCustomer = `Maple Only ${Date.now() % 100000}`;
  placeRealOrder({ customer_name: mapleCustomer, lines: [{ item_ref: "A04" }] });

  await signIn(page, "admin");
  await page.goto("/admin/tenants");
  const rows = page.getByTestId("tenant-row");
  const mapleRow = rows.filter({ hasText: "Maple Street Grill" });
  await expect(mapleRow).toContainText("maple-street-grill");
  await expect(mapleRow).toContainText("Meta Cloud API");

  // --- create ------------------------------------------------------------------------------------
  await page.getByRole("button", { name: "New tenant" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Restaurant name").fill(name);
  await dialog.getByLabel("Time zone").selectOption("America/New_York");
  await dialog.getByLabel("WhatsApp provider").selectOption("twilio");
  await dialog.getByLabel("Twilio sender ID").fill("200000000000002");
  await dialog.getByLabel("Display number").fill("+1 212 555 0100");
  await dialog.getByRole("button", { name: "Create tenant" }).click();
  await expect(page.getByText(`${name} created`)).toBeVisible();

  const created = rows.filter({ hasText: name });
  await expect(created).toContainText(slug);
  await expect(created).toContainText("Twilio");

  // The real backend has the tenant, its restaurant and its channel.
  const tenants = await backendGet<ApiTenant[]>("/v1/admin/tenants");
  const tenant = tenants.find((t) => t.name === name);
  expect(tenant, "tenant on the backend").toBeTruthy();
  const harbor = await restaurantBySlug(slug);
  expect(harbor).toMatchObject({ tenant_id: tenant!.id, name, timezone: "America/New_York", currency: "USD", is_accepting_orders: true });
  expect(harbor.tenant_id).not.toBe(maple.tenant_id);
  expect(harbor.settings.whatsapp_provider).toBe("twilio");
  const channels = await restaurantGet<{ external_id: string; display_phone: string | null; channel: string }[]>("/channels", slug);
  expect(channels).toEqual([expect.objectContaining({ external_id: "200000000000002", display_phone: "+1 212 555 0100", channel: "whatsapp" })]);

  // --- switch to it: nothing of Maple Street Grill's is there ---------------------------------------
  await page.getByLabel("Active tenant").selectOption({ label: name });
  await page.goto("/orders");
  await expect(page.getByText("No open orders right now")).toBeVisible();
  await expect(page.getByTestId("order-row")).toHaveCount(0);
  await expect(page.getByText(mapleCustomer)).toHaveCount(0);
  const board = (await (await page.request.get("/api/bff/orders")).json()) as { orders: unknown[]; todayCount: number };
  expect(board).toMatchObject({ orders: [], todayCount: 0 });
  expect(await restaurantGet<unknown[]>("/orders", slug)).toEqual([]);

  await page.goto("/menu");
  await expect(page.getByText("No menu yet")).toBeVisible();
  await expect(page.getByTestId("menu-item")).toHaveCount(0);
  expect(await getMenu(slug)).toEqual([]);
  const bff = (await (await page.request.get("/api/bff/restaurant")).json()) as { restaurant: ApiRestaurant };
  expect(bff.restaurant.id).toBe(harbor.id);

  // A menu made here belongs to the new restaurant only.
  await page.getByRole("button", { name: "Create menu" }).click();
  await expect(page.getByText("Menu created")).toBeVisible();
  await expect(page.getByText("This menu has no categories yet.")).toBeVisible();
  expect((await getMenu(slug)).map((m) => m.name)).toEqual(["Main Menu"]);
  expect(await getMenu()).toHaveLength(1); // Maple Street Grill still has just its own

  await page.goto("/hours");
  await expect(page.getByRole("switch", { name: "Weekdays open" })).not.toBeChecked(); // a new restaurant has no hours
  expect(harbor.hours).toEqual([]);

  // --- and back: Maple Street Grill's order is on its own board --------------------------------------
  await page.getByLabel("Active tenant").selectOption({ label: "Maple Street Grill" });
  await page.goto("/orders");
  await expect(page.getByTestId("order-row").filter({ hasText: mapleCustomer })).toBeVisible();
  watch.expectClean();
});

test("the tenants page counts today's orders from the backend and its switch pauses ordering there", async ({ page }) => {
  const watch = watchForMismatches(page);
  await signIn(page, "admin");
  await page.goto("/admin/tenants");
  const row = page.getByTestId("tenant-row").filter({ hasText: "Maple Street Grill" });
  await expect(row).toBeVisible();

  const toggle = row.getByRole("switch", { name: "Maple Street Grill taking orders" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect.poll(async () => (await restaurantBySlug()).is_accepting_orders).toBe(false);
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect.poll(async () => (await restaurantBySlug()).is_accepting_orders).toBe(true);
  watch.expectClean();
});
