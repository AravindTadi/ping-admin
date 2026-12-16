import { expect, test } from "@playwright/test";
import { backend, BURGER_ORDER, getOrder, placeRealOrder, restaurantBySlug, signIn, usd, watchForMismatches } from "./fixtures";

const unique = (name: string) => `${name} ${Date.now() % 100000}`;

test("the board shows a real order with its customer, items, options, notes and total", async ({ page }) => {
  const watch = watchForMismatches(page);
  const name = unique("Renée Okonkwo");
  const placed = placeRealOrder({ customer_name: name, wa_id: "15125550123", lines: BURGER_ORDER, notes: "Call on arrival" });

  // What the real backend holds for it.
  const real = await getOrder(placed.id);
  expect(real.status).toBe("placed");
  expect(real.customer_name).toBe(name);
  expect(real.customer_phone).toBe("+15125550123");
  expect(real.items.map((i) => `${i.quantity}x ${i.name_snapshot}`)).toEqual(["2x Bacon BBQ Burger", "1x Fresh Brewed Iced Tea"]);
  // 15.99 + onion rings 2.00 + bacon 2.50 = 20.49 each; tea 2.99; 8.25% tax.
  expect(real.subtotal_minor).toBe(2 * 2049 + 299);
  expect(real.total_minor).toBe(real.subtotal_minor + real.tax_minor);

  await signIn(page, "staff");
  const row = page.getByTestId("order-row").filter({ hasText: name });
  await expect(row).toHaveAttribute("data-status", "placed");
  await expect(row).toContainText(`#${real.order_number}`);
  await expect(row).toContainText("(512) 555-0123");
  await expect(row).toContainText("2× Bacon BBQ Burger");
  for (const option of ["Medium Rare", "Onion Rings", "Bacon"]) await expect(row).toContainText(option);
  await expect(row).toContainText("“No pickles”");
  await expect(row).toContainText("1× Fresh Brewed Iced Tea");
  await expect(row).toContainText("Unsweet");
  await expect(row).toContainText("Regular"); // the default drink size the backend filled in
  await expect(row).toContainText("Note: Call on arrival");
  await expect(row).toContainText(usd(real.total_minor));
  await expect(row).toContainText("Pay at pickup");

  // Every option the backend stored is on the row.
  for (const item of real.items) for (const o of item.options_snapshot) await expect(row).toContainText(o.option);
  watch.expectClean();
});

test("accept with an ETA, then preparing, ready and picked up, each stored by the backend", async ({ page }) => {
  const watch = watchForMismatches(page);
  const name = unique("Accept Path");
  const placed = placeRealOrder({ customer_name: name, lines: BURGER_ORDER });

  await signIn(page, "staff");
  const row = page.getByTestId("order-row").filter({ hasText: name });
  await expect(row).toHaveAttribute("data-status", "placed");

  await page.getByLabel("Minutes until ready when accepting").selectOption("40");
  const before = Date.now();
  await row.getByRole("button", { name: "Accept" }).click();
  await expect(row).toHaveAttribute("data-status", "confirmed");

  // The row changes optimistically; the backend follows a moment later.
  await expect.poll(async () => (await getOrder(placed.id)).status).toBe("confirmed");
  let real = await getOrder(placed.id);
  expect(real.version).toBe(2);
  const etaMinutes = (new Date(real.pickup_eta!).getTime() - before) / 60_000;
  expect(etaMinutes).toBeGreaterThan(39);
  expect(etaMinutes).toBeLessThan(41.5);

  // The row survives a reload: the state is the server's, not the optimistic cache's.
  await page.reload();
  await expect(row).toHaveAttribute("data-status", "confirmed");

  await row.getByRole("button", { name: "Mark preparing" }).click();
  await expect(row).toHaveAttribute("data-status", "preparing");
  await expect.poll(async () => (await getOrder(placed.id)).status).toBe("preparing");

  await row.getByRole("button", { name: "Mark ready" }).click();
  await expect(row).toHaveAttribute("data-status", "ready");
  await expect.poll(async () => (await getOrder(placed.id)).status).toBe("ready");

  await row.getByRole("button", { name: "Picked up" }).click();
  await expect(row).toHaveCount(0); // it leaves the active list
  await expect.poll(async () => (await getOrder(placed.id)).status).toBe("completed");

  await page.getByRole("tab", { name: /Done today/ }).click();
  await expect(row).toHaveAttribute("data-status", "completed");

  real = await getOrder(placed.id);
  expect(real.version).toBe(5);
  expect(real.history.map((h) => `${h.from_status ?? "-"}>${h.to_status}:${h.actor}`)).toEqual([
    "->placed:ai",
    "placed>confirmed:staff",
    "confirmed>preparing:staff",
    "preparing>ready:staff",
    "ready>completed:staff",
  ]);
  watch.expectClean();
});

test("rejecting needs a reason, and the backend stores it", async ({ page }) => {
  const watch = watchForMismatches(page);
  const name = unique("Reject Path");
  const placed = placeRealOrder({ customer_name: name, lines: [{ item_ref: "A04" }] });

  await signIn(page, "staff");
  const row = page.getByTestId("order-row").filter({ hasText: name });
  await row.getByRole("button", { name: "Reject" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`Reject order #${placed.order_number}?`);
  await expect(dialog.getByRole("button", { name: "Reject order" })).toBeDisabled();
  await dialog.getByRole("button", { name: "An item is sold out" }).click();
  await dialog.getByRole("button", { name: "Reject order" }).click();

  await expect(row).toHaveCount(0);
  await expect.poll(async () => (await getOrder(placed.id)).status).toBe("rejected");
  const real = await getOrder(placed.id);
  expect(real.status_reason).toBe("An item is sold out");
  expect(real.history.at(-1)).toMatchObject({ from_status: "placed", to_status: "rejected", actor: "staff", reason: "An item is sold out" });

  await page.getByRole("tab", { name: /Done today/ }).click();
  await expect(row).toHaveAttribute("data-status", "rejected");
  await expect(row).toContainText("Reason: An item is sold out");
  watch.expectClean();
});

test("an order changed elsewhere is not overwritten: the board says so and shows the latest", async ({ page }) => {
  const name = unique("Conflict Path");
  const placed = placeRealOrder({ customer_name: name, lines: [{ item_ref: "A04" }] });
  const restaurant = await restaurantBySlug();

  await signIn(page, "staff");
  const row = page.getByTestId("order-row").filter({ hasText: name });
  await expect(row).toHaveAttribute("data-status", "placed");

  // This tab stops hearing from the server, as a tablet on a bad connection would.
  await page.route("**/api/bff/orders", (route) => route.abort());

  // Meanwhile another device rejects the order on the real backend.
  const elsewhere = await backend("POST", `/v1/restaurants/${restaurant.id}/orders/${placed.id}/transitions`, {
    to: "rejected",
    version: 1,
    reason: "Rejected on another device",
  });
  expect(elsewhere.status).toBe(200);

  // This tab still shows it as new and tries to accept it with the version it last saw.
  await expect(row).toHaveAttribute("data-status", "placed");
  await row.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText(`Order #${placed.order_number} was changed by someone else. Showing the latest.`)).toBeVisible();

  // The backend kept the other device's decision.
  const real = await getOrder(placed.id);
  expect(real.status).toBe("rejected");
  expect(real.version).toBe(2);
  expect(real.history.map((h) => h.to_status)).toEqual(["placed", "rejected"]);

  // What the backend answers a stale version with, which is what the dashboard keys on.
  const stale = await backend("POST", `/v1/restaurants/${restaurant.id}/orders/${placed.id}/transitions`, { to: "confirmed", version: 1 });
  expect(stale.status).toBe(409);
  expect(((await stale.json()) as { detail: { error: string } }).detail.error).toBe("VERSION_CONFLICT");

  // Back online, the board catches up.
  await page.unroute("**/api/bff/orders");
  await expect(row).toHaveCount(0);
  await page.getByRole("tab", { name: /Done today/ }).click();
  await expect(row).toHaveAttribute("data-status", "rejected");
});

test("a new order arrives on the board without a reload", async ({ page }) => {
  const watch = watchForMismatches(page);
  await signIn(page, "staff");
  await expect(page.getByRole("status").filter({ hasText: "Live" })).toBeVisible();
  const rows = page.getByTestId("order-row");
  const before = await rows.count();
  const newBefore = (await page.getByTestId("new-orders-count").count()) ? Number.parseInt(await page.getByTestId("new-orders-count").innerText(), 10) : 0;

  let navigations = 0;
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations++;
  });

  const name = unique("Live Arrival");
  const placed = placeRealOrder({ customer_name: name, lines: [{ item_ref: "A01", options: ["12 wings", "Honey BBQ"] }] });

  const row = rows.filter({ hasText: name });
  await expect(row).toHaveAttribute("data-status", "placed", { timeout: 15_000 });
  await expect(row).toContainText("1× Classic Wings");
  await expect(row).toContainText("12 wings");
  await expect(row).toContainText("Honey BBQ");
  await expect(row).toContainText(usd(placed.total_minor));
  await expect(rows).toHaveCount(before + 1);
  await expect(page.getByTestId("new-orders-count")).toHaveText(`${newBefore + 1} new`);
  expect(navigations).toBe(0);

  // And it is the backend's order: 13.99 + 6.00 for 12 wings, plus tax.
  const real = await getOrder(placed.id);
  expect(real.subtotal_minor).toBe(1999);
  expect(real.total_minor).toBe(placed.total_minor);
  watch.expectClean();
});
