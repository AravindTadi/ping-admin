import { expect, test } from "@playwright/test";
import { backend, placeRealOrder, restaurantBySlug, signIn, signInWith, USERS, watchForMismatches, type ApiRestaurant } from "./fixtures";

/** A second tenant with its own restaurant, made straight on the real backend. */
async function secondRestaurant(name: string, slug: string): Promise<ApiRestaurant> {
  const tenant = await backend("POST", "/v1/admin/tenants", { name });
  expect(tenant.status).toBe(201);
  const { id } = (await tenant.json()) as { id: string };
  const restaurant = await backend("POST", "/v1/restaurants", { tenant_id: id, slug, name, timezone: "America/Chicago", currency: "USD" });
  expect(restaurant.status).toBe(201);
  return (await restaurant.json()) as ApiRestaurant;
}

test("an admin creates an owner for a restaurant; the owner must set a password and then sees only that restaurant", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const watch = watchForMismatches(page);
  const stamp = Date.now() % 100000;
  const name = `Cedar Lane Deli ${stamp}`;
  const cedar = await secondRestaurant(name, `cedar-lane-deli-${stamp}`);
  const maple = await restaurantBySlug();
  const mapleCustomer = `Maple Guest ${stamp}`;
  placeRealOrder({ customer_name: mapleCustomer, lines: [{ item_ref: "A04" }] });
  const email = `hana.${stamp}@cedarlane.test`;

  // --- the admin creates the account; the restaurant list comes from the real backend ---------------
  await signIn(page, "admin");
  await page.goto("/admin/users");
  const rows = page.getByTestId("user-row");
  await expect(rows.filter({ hasText: USERS.owner })).toContainText("Maple Street Grill");

  await page.getByRole("button", { name: "New user" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Hana Okafor");
  await dialog.getByLabel("Email address").fill(email);
  await dialog.getByLabel("Role").selectOption({ label: "Owner" });
  await dialog.getByRole("button", { name: "Create user" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Choose the restaurant");
  const options = await dialog.getByLabel("Restaurant").locator("option").allInnerTexts();
  expect(options).toEqual(expect.arrayContaining(["Maple Street Grill", name]));
  await dialog.getByLabel("Restaurant").selectOption({ label: name });
  await dialog.getByRole("button", { name: "Create user" }).click();

  const oneTimePassword = await page.getByTestId("temporary-password").innerText();
  expect(oneTimePassword).toMatch(/^[A-Za-z2-9]{4}(-[A-Za-z2-9]{4}){3}$/);
  await page.getByRole("button", { name: "Done" }).click();
  const created = rows.filter({ hasText: email });
  await expect(created).toContainText("Owner");
  await expect(created).toContainText(name);
  await expect(created).toContainText("Active");

  // --- the owner signs in: nothing opens until the one-time password is replaced ------------------------
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  // `next dev` compiles a route the first time it is asked for. When that first time is the
  // redirect that follows a sign-in, the dev client is left on a blank /orders until a reload
  // (a production build goes straight to /set-password). So have the route compiled first.
  expect((await page.request.get("/set-password")).ok()).toBe(true);
  await signInWith(owner, email, oneTimePassword);
  await expect(owner).toHaveURL(/\/set-password$/, { timeout: 30_000 });
  await owner.goto("/orders");
  await expect(owner).toHaveURL(/\/set-password$/);
  for (const path of ["/api/bff/orders", "/api/bff/menu", "/api/bff/restaurant"]) {
    expect((await owner.request.get(path)).status(), path).toBe(403);
  }

  const password = "four unrelated words here";
  await owner.getByLabel("One-time password").fill(oneTimePassword);
  await owner.getByLabel("New password", { exact: true }).fill(password);
  await owner.getByLabel("Confirm new password").fill(password);
  await owner.getByRole("button", { name: "Save and continue" }).click();
  await expect(owner).toHaveURL(/\/orders$/, { timeout: 30_000 });

  // --- only their restaurant ---------------------------------------------------------------------------
  const ownerWatch = watchForMismatches(owner);
  await expect(owner.getByText(name).first()).toBeVisible();
  await expect(owner.getByLabel("Active tenant")).toHaveCount(0);
  await expect(owner.getByText("No open orders right now")).toBeVisible();
  await expect(owner.getByText(mapleCustomer)).toHaveCount(0);

  const bff = (await (await owner.request.get("/api/bff/restaurant")).json()) as { restaurant: ApiRestaurant };
  expect(bff.restaurant.id).toBe(cedar.id);
  expect(bff.restaurant.id).not.toBe(maple.id);
  const board = (await (await owner.request.get("/api/bff/orders")).json()) as { orders: unknown[] };
  expect(board.orders).toEqual([]);
  expect(await (await owner.request.get("/api/bff/menu")).json()).toEqual([]);

  // The tenant cookie a platform admin uses to switch does nothing for an owner.
  await ownerContext.addCookies([{ name: "pingora_tenant", value: maple.id, url: "http://localhost:3103" }]);
  const stillOwn = (await (await owner.request.get("/api/bff/restaurant")).json()) as { restaurant: ApiRestaurant };
  expect(stillOwn.restaurant.id).toBe(cedar.id);
  await owner.goto("/menu");
  await expect(owner.getByText("No menu yet")).toBeVisible();
  await expect(owner.getByText("Bacon BBQ Burger")).toHaveCount(0);

  // Owner pages open, platform pages do not.
  await expect(owner.getByRole("link", { name: "Settings" }).first()).toBeVisible();
  await expect(owner.getByRole("link", { name: "Users" })).toHaveCount(0);
  await expect(owner.getByRole("link", { name: "Tenants" })).toHaveCount(0);
  await owner.goto("/admin/users");
  await expect(owner).toHaveURL(/\/orders$/);
  expect((await owner.request.get("/api/bff/admin/users")).status()).toBe(403);
  expect((await owner.request.get("/api/bff/admin/tenants")).status()).toBe(403);

  // What the owner changes lands on their restaurant on the real backend, and only there.
  await owner.goto("/settings");
  await owner.getByLabel("City").fill("Austin");
  await owner.getByRole("button", { name: "Save profile" }).click();
  await expect(owner.getByText("Profile saved")).toBeVisible();
  const cedarNow = await restaurantBySlug(cedar.slug);
  expect(cedarNow.city).toBe("Austin");
  expect((await restaurantBySlug()).city).toBe(maple.city);

  expect(ownerWatch.problems.filter((p) => !p.includes("/admin/"))).toEqual([]);
  await ownerContext.close();
  watch.expectClean();
});
