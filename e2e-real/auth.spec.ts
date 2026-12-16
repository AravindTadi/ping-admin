import { expect, test, type Page } from "@playwright/test";
import { restaurantBySlug, signIn, signInWith, USERS, watchForMismatches } from "./fixtures";

const nav = (page: Page) => page.getByRole("navigation", { name: "Main" }).first();
const links = async (page: Page) => (await nav(page).getByRole("link").allInnerTexts()).map((t) => t.split("\n")[0]!.trim());

/** What the dashboard's own BFF says the session works in, to compare with the backend. */
async function bffRestaurant(page: Page) {
  const res = await page.request.get("/api/bff/restaurant");
  expect(res.status()).toBe(200);
  return ((await res.json()) as { restaurant: { id: string; slug: string; name: string }; channels: { external_id: string }[] });
}

test("the owner signs in and gets the restaurant pages, not the platform pages", async ({ page }) => {
  const watch = watchForMismatches(page);
  const real = await restaurantBySlug();
  await signIn(page, "owner");

  expect(await links(page)).toEqual(["Orders", "Menu", "Hours", "Settings", "Printing"]);
  await expect(page.getByLabel("Active tenant")).toHaveCount(0);
  await expect(page.getByText(real.name).first()).toBeVisible();

  // The session works in the restaurant the real backend seeded, with its real channel.
  const bff = await bffRestaurant(page);
  expect(bff.restaurant.id).toBe(real.id);
  expect(bff.channels.map((c) => c.external_id)).toEqual(["111222333444555"]);

  for (const path of ["/admin/tenants", "/admin/users"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/orders$/);
  }
  expect((await page.request.get("/api/bff/admin/tenants")).status()).toBe(403);
  expect((await page.request.get("/api/bff/admin/users")).status()).toBe(403);
  expect(watch.problems.filter((p) => !p.includes("/admin/"))).toEqual([]);
});

test("staff sign in and see only orders, menu and printing", async ({ page }) => {
  const real = await restaurantBySlug();
  await signIn(page, "staff");

  expect(await links(page)).toEqual(["Orders", "Menu", "Printing"]);
  expect((await bffRestaurant(page)).restaurant.id).toBe(real.id);

  for (const path of ["/hours", "/settings", "/admin/tenants", "/admin/users"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/orders$/);
  }
  // The menu opens, read from the real backend, without the owner's controls.
  await page.goto("/menu");
  await expect(page.getByTestId("menu-item").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Add category" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add item" })).toHaveCount(0);
});

test("the platform admin signs in and sees every page", async ({ page }) => {
  const watch = watchForMismatches(page);
  await signIn(page, "admin");
  expect(await links(page)).toEqual(["Orders", "Menu", "Hours", "Settings", "Printing", "Tenants", "Users"]);

  await page.goto("/admin/tenants");
  await expect(page.getByTestId("tenant-row").filter({ hasText: "Maple Street Grill" })).toBeVisible();
  await page.goto("/admin/users");
  await expect(page.getByTestId("user-row").filter({ hasText: USERS.owner })).toContainText("Owner");
  watch.expectClean();
});

test("a wrong password does not sign in", async ({ page }) => {
  await signInWith(page, USERS.owner, "not-the-password");
  await expect(page.getByText("don't match an account")).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});
