import { expect, test } from "@playwright/test";
import { backend, getMenu, restaurantBySlug } from "./fixtures";

/**
 * Calls the dashboard makes, sent straight to the real backend. When a UI test fails because the
 * backend answers something the dashboard cannot use, the request and the answer are pinned here.
 */

// Regression: this once answered 500 and nothing was saved.
test("PATCH /categories/{id} answers 200 for a category that has items (the dashboard's rename)", async () => {
  const restaurant = await restaurantBySlug();
  const category = (await getMenu()).flatMap((m) => m.categories).find((c) => c.name === "Salads")!;
  expect(category.items.length).toBeGreaterThan(0);

  const res = await backend("PATCH", `/v1/restaurants/${restaurant.id}/categories/${category.id}`, { name: "Salads & Bowls" });
  const body = await res.text();
  const stored = (await getMenu()).flatMap((m) => m.categories).find((c) => c.id === category.id)!.name;
  // Put the seeded name back whatever happened.
  if (stored !== "Salads") {
    const menuId = (await getMenu())[0]!.id;
    expect(menuId).toBeTruthy();
    await backend("PATCH", `/v1/restaurants/${restaurant.id}/categories/${category.id}`, { name: "Salads" });
  }
  expect({ status: res.status, body: body.slice(0, 200), stored }).toEqual({ status: 200, body: expect.stringContaining("Salads & Bowls"), stored: "Salads & Bowls" });
});

test("PATCH /categories/{id} answers 200 for an empty category", async () => {
  const restaurant = await restaurantBySlug();
  const [menu] = await getMenu();
  const created = await backend("POST", `/v1/restaurants/${restaurant.id}/menus/${menu!.id}/categories`, { name: "Contract Empty", sort_order: 99 });
  expect(created.status).toBe(201);
  const { id } = (await created.json()) as { id: string };
  const res = await backend("PATCH", `/v1/restaurants/${restaurant.id}/categories/${id}`, { name: "Contract Empty B" });
  expect(res.status).toBe(200);
  expect(((await res.json()) as { name: string; items: unknown[] })).toMatchObject({ name: "Contract Empty B", items: [] });
  expect((await backend("DELETE", `/v1/restaurants/${restaurant.id}/categories/${id}`)).status).toBe(204);
});

test("DELETE /categories/{id} answers 409 CATEGORY_NOT_EMPTY while the category holds an item, archived or not", async () => {
  const restaurant = await restaurantBySlug();
  const base = `/v1/restaurants/${restaurant.id}`;
  const [menu] = await getMenu();
  const make = async (name: string) => {
    const res = await backend("POST", `${base}/menus/${menu!.id}/categories`, { name, sort_order: 98 });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  const doomed = await make("Contract Doomed");
  const spare = await make("Contract Spare");
  const created = await backend("POST", `${base}/items`, { category_id: doomed, code: `CD${Date.now() % 100000}`, name: "Contract Item", price_minor: 100 });
  expect(created.status).toBe(201);
  const item = (await created.json()) as { id: string };

  const refused = await backend("DELETE", `${base}/categories/${doomed}`);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({
    detail: { error: "CATEGORY_NOT_EMPTY", message: expect.stringContaining("still contains 1 item. Move them to another category first"), items: 1, archived_items: 0 },
  });

  // Archiving is not enough: the row must outlive the category.
  expect((await backend("DELETE", `${base}/items/${item.id}`)).status).toBe(204);
  const again = await backend("DELETE", `${base}/categories/${doomed}`);
  expect(again.status).toBe(409);
  expect(((await again.json()) as { detail: object }).detail).toMatchObject({ error: "CATEGORY_NOT_EMPTY", items: 0, archived_items: 1 });

  // Moved out, the category can go and the item is still there.
  expect((await backend("PATCH", `${base}/items/${item.id}`, { category_id: spare })).status).toBe(200);
  expect((await backend("DELETE", `${base}/categories/${doomed}`)).status).toBe(204);
  const categories = (await getMenu()).flatMap((m) => m.categories);
  expect(categories.find((c) => c.id === doomed)).toBeUndefined();
  expect(categories.find((c) => c.id === spare)!.items.map((i) => i.id)).toEqual([item.id]);
});
