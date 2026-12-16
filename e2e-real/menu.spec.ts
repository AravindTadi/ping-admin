import { expect, test, type Page } from "@playwright/test";
import { backend, fillRealCart, getMenu, getOrder, nextWaId, placeRealOrder, restaurantBySlug, signIn, watchForMismatches } from "./fixtures";

const stamp = Date.now() % 100000;

async function realCategory(name: string) {
  return (await getMenu()).flatMap((m) => m.categories).find((c) => c.name === name);
}
async function realItem(category: string, name: string) {
  return (await realCategory(category))?.items.find((i) => i.name === name);
}
const categoryCard = (page: Page, name: string) =>
  page.getByTestId("menu-category").filter({ has: page.getByRole("heading", { name, exact: true }) });

test("the menu page shows the backend's seeded menu", async ({ page }) => {
  const watch = watchForMismatches(page);
  const [menu] = await getMenu();
  await signIn(page, "owner");
  await page.goto("/menu");

  const cards = page.getByTestId("menu-category");
  await expect(cards).toHaveCount(menu!.categories.length);
  for (const category of menu!.categories) {
    const live = category.items.filter((i) => !i.is_archived);
    await expect(categoryCard(page, category.name).getByTestId("menu-item")).toHaveCount(live.length);
  }
  const burger = menu!.categories.flatMap((c) => c.items).find((i) => i.code === "B02")!;
  const row = page.getByTestId("menu-item").filter({ hasText: burger.name });
  await expect(row).toContainText(`$${(burger.price_minor / 100).toFixed(2)}`);
  await expect(row).toContainText(`${burger.option_groups.length} option groups`);
  watch.expectClean();
});

test("the owner adds a category and an item with options, edits, 86es, reorders and deletes, all stored by the backend", async ({ page }) => {
  test.setTimeout(120_000);
  const watch = watchForMismatches(page);
  const category = `Integration Specials ${stamp}`;
  await signIn(page, "owner");
  await page.goto("/menu");
  await expect(page.getByTestId("menu-category").first()).toBeVisible();
  const dialog = page.getByRole("dialog");

  // --- category -------------------------------------------------------------------------------
  await page.getByRole("button", { name: "Add category" }).click();
  await dialog.getByLabel("Category name").fill(category);
  await dialog.getByRole("button", { name: "Add category" }).click();
  await expect(page.getByText("Category added")).toBeVisible();
  const card = categoryCard(page, category);
  await expect(card).toContainText("No items in this category.");
  expect(await realCategory(category), "category on the backend").toBeTruthy();

  // --- item with an option group ----------------------------------------------------------------
  await card.getByRole("button", { name: "Add item" }).click();
  const code = await dialog.getByLabel("Code").inputValue();
  expect(code).toMatch(/^I\d\d$/);
  await dialog.getByLabel("Name", { exact: true }).fill("Mushroom Swiss Burger");
  await dialog.getByLabel("Description").fill("Sautéed mushrooms, Swiss and garlic aioli.");
  await dialog.getByLabel(/^Price/).fill("15.49");
  await dialog.getByRole("button", { name: "Add option group" }).click();
  const group = dialog.getByTestId("option-group");
  await group.getByLabel("Group name").fill("Size");
  await group.getByLabel("Option 1 name").fill("Single");
  await group.getByLabel("Option 2 name").fill("Double");
  await group.getByLabel("Option 2 extra charge").fill("4.50");
  await dialog.getByRole("button", { name: "Add item" }).click();
  await expect(dialog).toBeHidden();

  const item = card.getByTestId("menu-item").filter({ hasText: "Mushroom Swiss Burger" });
  await expect(item).toContainText("$15.49");
  await expect(item).toContainText("1 option group");

  let real = await realItem(category, "Mushroom Swiss Burger");
  expect(real).toMatchObject({ code, price_minor: 1549, is_available: true, is_archived: false });
  expect(real!.option_groups).toHaveLength(1);
  expect(real!.option_groups[0]).toMatchObject({ name: "Size", min_select: 1, max_select: 1 });
  expect(real!.option_groups[0]!.options.map((o) => [o.name, o.price_delta_minor])).toEqual([
    ["Single", 0],
    ["Double", 450],
  ]);

  // --- edit the price ----------------------------------------------------------------------------
  await item.getByRole("button", { name: "Edit Mushroom Swiss Burger" }).click();
  await expect(dialog.getByLabel("Option 2 extra charge")).toHaveValue("4.50");
  await dialog.getByLabel(/^Price/).fill("16.25");
  await dialog.getByRole("button", { name: "Save item" }).click();
  await expect(dialog).toBeHidden();
  await expect(item).toContainText("$16.25");
  real = await realItem(category, "Mushroom Swiss Burger");
  expect(real!.price_minor).toBe(1625);
  expect(real!.option_groups[0]!.options.map((o) => o.name)).toEqual(["Single", "Double"]); // options survived the edit

  // --- a real customer can order it, with the option, at the new price -----------------------------
  const placed = placeRealOrder({ customer_name: `Menu Check ${stamp}`, lines: [{ item_ref: code, options: ["Double"] }] });
  const order = await getOrder(placed.id);
  expect(order.items[0]).toMatchObject({ name_snapshot: "Mushroom Swiss Burger", unit_price_minor: 1625 + 450 });

  // --- sold out ------------------------------------------------------------------------------------
  await item.getByRole("switch", { name: "Mushroom Swiss Burger available" }).click();
  await expect(item).toContainText("Sold out");
  await expect.poll(async () => (await realItem(category, "Mushroom Swiss Burger"))?.is_available).toBe(false);
  await item.getByRole("switch", { name: "Mushroom Swiss Burger available" }).click();
  await expect(item).not.toContainText("Sold out");
  await expect.poll(async () => (await realItem(category, "Mushroom Swiss Burger"))?.is_available).toBe(true);

  // --- a second item, then reorder from the keyboard ------------------------------------------------
  await card.getByRole("button", { name: "Add item" }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Truffle Fries");
  await dialog.getByLabel(/^Price/).fill("7");
  await dialog.getByRole("button", { name: "Add item" }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByTestId("menu-item")).toHaveText([/Mushroom Swiss Burger/, /Truffle Fries/]);
  expect((await realItem(category, "Truffle Fries"))?.price_minor).toBe(700);

  // Keyboard drag: Space picks the row up, ArrowUp moves it, Space drops it. dnd-kit needs a
  // moment after each key, so follow its screen-reader announcements instead of racing it.
  const announcement = card.getByRole("status");
  await card.getByRole("button", { name: "Reorder Truffle Fries" }).focus();
  await page.keyboard.press("Space");
  await expect(announcement).toContainText(/Picked up draggable item|was moved over droppable area/);
  await expect(async () => {
    await page.keyboard.press("ArrowUp");
    await page.waitForTimeout(300);
    const moved = /Draggable item (\S+) was moved over droppable area (\S+?)\.?$/.exec((await announcement.innerText()).trim());
    expect(moved && moved[1] !== moved[2], "the row is over the other row").toBe(true);
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press("Space");
  await expect(card.getByTestId("menu-item")).toHaveText([/Truffle Fries/, /Mushroom Swiss Burger/]);
  await expect
    .poll(async () => {
      const c = await realCategory(category);
      return [...c!.items].sort((a, b) => a.sort_order - b.sort_order).map((i) => `${i.sort_order}:${i.name}`);
    })
    .toEqual(["0:Truffle Fries", "1:Mushroom Swiss Burger"]);
  await page.reload();
  await expect(card.getByTestId("menu-item")).toHaveText([/Truffle Fries/, /Mushroom Swiss Burger/]);

  const renamed = category;
  const renamedCard = card;

  // --- remove an item (the backend archives it) --------------------------------------------------------
  await renamedCard.getByRole("button", { name: "Edit Truffle Fries" }).click();
  await dialog.getByRole("button", { name: "Remove from menu" }).click();
  await dialog.getByRole("button", { name: "Yes, remove Truffle Fries" }).click();
  await expect(dialog).toBeHidden();
  await expect(renamedCard.getByTestId("menu-item")).toHaveText([/Mushroom Swiss Burger/]);
  expect(await realItem(renamed, "Truffle Fries")).toMatchObject({ is_archived: true, is_available: false });

  // --- the category cannot be deleted while it holds an item ------------------------------------------
  // It holds Mushroom Swiss Burger, which a customer has ordered, and the archived Truffle Fries.
  await renamedCard.getByRole("button", { name: `Delete ${renamed}` }).click();
  await expect(dialog).toContainText("It still has 1 item, and only an empty category can be deleted.");
  await dialog.getByRole("button", { name: "Delete category" }).click();
  // The backend's own words, not "The Pingora API answered 409".
  await expect(page.getByText("This category still contains 2 items (1 archived). Move them to another category first", { exact: false })).toBeVisible();
  await expect(page.getByText(/The Pingora API answered/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(renamedCard.getByTestId("menu-item")).toHaveText([/Mushroom Swiss Burger/]);
  expect((await realCategory(renamed))!.items.map((i) => i.name).sort()).toEqual(["Mushroom Swiss Burger", "Truffle Fries"]);

  // --- move the item to another category, then the delete goes through ---------------------------------
  const keep = `Integration Keep ${stamp}`;
  await page.getByRole("button", { name: "Add category" }).click();
  await dialog.getByLabel("Category name").fill(keep);
  await dialog.getByRole("button", { name: "Add category" }).click();
  await expect(dialog).toBeHidden();
  await renamedCard.getByRole("button", { name: "Edit Mushroom Swiss Burger" }).click();
  await dialog.getByLabel("Category").selectOption({ label: keep });
  await dialog.getByRole("button", { name: "Save item" }).click();
  await expect(dialog).toBeHidden();
  await expect(categoryCard(page, keep).getByTestId("menu-item")).toHaveText([/Mushroom Swiss Burger/]);
  await expect(renamedCard).toContainText("No items in this category.");
  // The move kept the item and its options as they were.
  expect(await realItem(keep, "Mushroom Swiss Burger")).toMatchObject({ id: real!.id, code, price_minor: 1625, option_groups: real!.option_groups });

  await renamedCard.getByRole("button", { name: `Delete ${renamed}` }).click();
  await expect(dialog).toContainText("This can't be undone.");
  await dialog.getByRole("button", { name: "Delete category" }).click();
  await expect(page.getByText("Category deleted")).toBeVisible();
  await expect(renamedCard).toHaveCount(0);
  expect(await realCategory(renamed)).toBeUndefined();
  // Nothing was destroyed: the archived item lives on in the neighbouring category, hidden from the menu page.
  const everything = (await getMenu()).flatMap((m) => m.categories).flatMap((c) => c.items);
  expect(everything.find((i) => i.name === "Truffle Fries")).toMatchObject({ is_archived: true, category_id: (await realCategory(keep))!.id });
  await expect(categoryCard(page, keep).getByTestId("menu-item")).toHaveText([/Mushroom Swiss Burger/]);
  // The order keeps its line and still points at the item.
  const after = await getOrder(placed.id);
  expect(after.items[0]).toMatchObject({ name_snapshot: "Mushroom Swiss Burger", unit_price_minor: 2075 });
  expect(after.total_minor).toBe(order.total_minor);
  watch.expectClean();
});

test("staff mark a seeded item sold out and the backend then refuses to sell it", async ({ page }) => {
  const watch = watchForMismatches(page);
  await signIn(page, "staff");
  await page.goto("/menu");
  const item = page.getByTestId("menu-item").filter({ hasText: "Mozzarella Sticks" });
  const toggle = item.getByRole("switch", { name: "Mozzarella Sticks available" });
  await toggle.click();
  await expect(item).toContainText("Sold out");
  await expect.poll(async () => (await realItem("Starters", "Mozzarella Sticks"))?.is_available).toBe(false);

  // The ordering flow now refuses it.
  expect(() => placeRealOrder({ customer_name: "Sold Out Check", lines: [{ item_ref: "A05" }] })).toThrow(/sold out/i);

  await toggle.click();
  await expect(item).not.toContainText("Sold out");
  await expect.poll(async () => (await realItem("Starters", "Mozzarella Sticks"))?.is_available).toBe(true);
  watch.expectClean();
});

// Regression: PATCH /categories/{id} once answered 500 whenever the category had items, so this
// rename never saved. See backend-contract.spec.ts.
test("renaming a category that has items is stored by the backend", async ({ page }) => {
  const watch = watchForMismatches(page);
  const renamed = `Appetizers ${stamp}`;
  const before = await realCategory("Starters");
  expect(before!.items.length).toBeGreaterThan(0);

  await signIn(page, "owner");
  await page.goto("/menu");
  const dialog = page.getByRole("dialog");
  try {
    await categoryCard(page, "Starters").getByRole("button", { name: "Rename Starters" }).click();
    await dialog.getByLabel("Category name").fill(renamed);
    await dialog.getByRole("button", { name: "Save" }).click();
    const refusal = page.getByText(/The Pingora API answered \d+/);
    const outcome = await Promise.race([
      dialog.waitFor({ state: "hidden" }).then(() => "saved"),
      refusal.first().waitFor().then(() => refusal.first().innerText()),
    ]);
    expect(outcome, "what the dashboard said after Save").toBe("saved");
    await expect(categoryCard(page, renamed).getByTestId("menu-item")).toHaveCount(before!.items.filter((i) => !i.is_archived).length);
    expect(await realCategory(renamed), "renamed category on the backend").toBeTruthy();
    watch.expectClean();
  } finally {
    // Other tests look the category up by its seeded name.
    const now = await realCategory(renamed);
    if (now) {
      const r = await restaurantBySlug();
      await backend("PATCH", `/v1/restaurants/${r.id}/categories/${now.id}`, { name: "Starters" });
    }
  }
});

test("renaming an empty category works, and a duplicate item code is refused with the backend's message", async ({ page }) => {
  const watch = watchForMismatches(page);
  const category = `Empty ${stamp}`;
  await signIn(page, "owner");
  await page.goto("/menu");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Add category" }).click();
  await dialog.getByLabel("Category name").fill(category);
  await dialog.getByRole("button", { name: "Add category" }).click();
  await expect(dialog).toBeHidden();

  await categoryCard(page, category).getByRole("button", { name: `Rename ${category}` }).click();
  await dialog.getByLabel("Category name").fill(`${category} B`);
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(categoryCard(page, `${category} B`)).toBeVisible();
  expect(await realCategory(`${category} B`)).toBeTruthy();

  // B02 is the seeded Bacon BBQ Burger.
  await categoryCard(page, `${category} B`).getByRole("button", { name: "Add item" }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Impostor Burger");
  await dialog.getByLabel(/^Price/).fill("1");
  await dialog.getByLabel("Code").fill("B02");
  await dialog.getByRole("button", { name: "Add item" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Item code 'B02' already exists");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect((await realCategory(`${category} B`))!.items).toEqual([]);

  await categoryCard(page, `${category} B`).getByRole("button", { name: `Delete ${category} B` }).click();
  await dialog.getByRole("button", { name: "Delete category" }).click();
  await expect(page.getByText("Category deleted")).toBeVisible();
  expect(await realCategory(`${category} B`)).toBeUndefined();
  watch.expectClean();
});

// Regression: every item save from the dashboard re-sends option_groups (src/actions/menu.ts
// updateItem). The backend once re-created every option with a new id on each save, and carts
// hold option ids, so a customer mid-order got CART_INVALID "An option on ... is no longer offered".
test("a price edit does not break the order of a customer who already has that item in their cart", async ({ page }) => {
  const watch = watchForMismatches(page);
  const restaurant = await restaurantBySlug();
  const wings = (await realItem("Starters", "Classic Wings"))!;
  expect(wings.price_minor).toBe(1399);
  const wa_id = nextWaId();
  const customer_name = `Mid Order ${stamp}`;

  // A customer has wings with two chosen options in their cart and has not confirmed yet.
  fillRealCart({ customer_name, wa_id, lines: [{ item_ref: "A01", options: ["12 wings", "Honey BBQ"] }] });

  try {
    // The owner changes only the price.
    await signIn(page, "owner");
    await page.goto("/menu");
    const dialog = page.getByRole("dialog");
    await page.getByTestId("menu-item").filter({ hasText: "Classic Wings" }).getByRole("button", { name: "Edit Classic Wings" }).click();
    await dialog.getByLabel(/^Price/).fill("14.49");
    await dialog.getByRole("button", { name: "Save item" }).click();
    await expect(dialog).toBeHidden();
    const edited = (await realItem("Starters", "Classic Wings"))!;
    expect(edited.price_minor).toBe(1449);
    // The option groups are the same as before, by name and price.
    const shape = (i: typeof wings) => i.option_groups.map((g) => [g.name, g.min_select, g.max_select, g.options.map((o) => [o.name, o.price_delta_minor])]);
    expect(shape(edited)).toEqual(shape(wings));

    // The customer confirms. Their choices still exist on the menu, so the order goes through at the new price.
    const placed = placeRealOrder({ customer_name, wa_id, lines: [] });
    const order = await getOrder(placed.id);
    expect(order.items[0]).toMatchObject({ name_snapshot: "Classic Wings", unit_price_minor: 1449 + 600 });
    expect(order.items[0]!.options_snapshot.map((o) => o.option).sort()).toEqual(["12 wings", "Honey BBQ", "Ranch"]);
    watch.expectClean();
  } finally {
    await backend("PATCH", `/v1/restaurants/${restaurant.id}/items/${wings.id}`, { price_minor: 1399 });
  }
});
