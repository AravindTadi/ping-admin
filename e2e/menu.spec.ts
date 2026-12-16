import { expect, test } from "@playwright/test";
import { MOCK_API, MOCK_KEY, resetBackend, signIn } from "./fixtures";

test.beforeEach(resetBackend);

test("the owner creates a menu item with a size option", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/menu");

  const burgers = page.getByTestId("menu-category").filter({ has: page.getByRole("heading", { name: "Burgers" }) });
  await expect(burgers.getByTestId("menu-item")).toHaveCount(2);
  await burgers.getByRole("button", { name: "Add item" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Code")).toHaveValue("B03"); // next free code in this category
  await dialog.getByLabel("Name", { exact: true }).fill("Mushroom Swiss Burger");
  await dialog.getByLabel("Description").fill("Sautéed mushrooms, Swiss and garlic aioli.");

  // Prices are typed in major units and stored in minor units.
  await dialog.getByLabel(/^Price/).fill("abc");
  await dialog.getByRole("button", { name: "Add item" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Enter the price as a number");
  await dialog.getByLabel(/^Price/).fill("15.49");

  await dialog.getByRole("button", { name: "Add option group" }).click();
  const group = dialog.getByTestId("option-group");
  await group.getByLabel("Group name").fill("Size");
  await group.getByLabel("Option 1 name").fill("Single");
  await group.getByLabel("Option 2 name").fill("Double");
  await group.getByLabel("Option 2 extra charge").fill("4.50");

  await dialog.getByRole("button", { name: "Add item" }).click();
  await expect(dialog).toBeHidden();

  const item = burgers.getByTestId("menu-item").filter({ hasText: "Mushroom Swiss Burger" });
  await expect(item).toContainText("$15.49");
  await expect(item).toContainText("1 option group");
  await expect(burgers.getByTestId("menu-item")).toHaveCount(3);

  // Persisted: still there, with its option, after a reload.
  await page.reload();
  await expect(item).toContainText("$15.49");
  await item.getByRole("button", { name: "Edit Mushroom Swiss Burger" }).click();
  await expect(dialog.getByLabel("Option 2 extra charge")).toHaveValue("4.50");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // 86 it from the list.
  await item.getByRole("switch", { name: "Mushroom Swiss Burger available" }).click();
  await expect(item).toContainText("Sold out");
});

test("staff can mark items sold out but cannot edit the menu or open owner pages", async ({ page }) => {
  await signIn(page, "staff");
  await page.goto("/menu");
  await expect(page.getByTestId("menu-item").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Add item" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add category" })).toHaveCount(0);

  await page.goto("/settings");
  await expect(page).toHaveURL(/\/orders$/);
  await page.goto("/admin/tenants");
  await expect(page).toHaveURL(/\/orders$/);
});

test("a category with items cannot be deleted until they are moved or removed", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/menu");
  const card = (name: string) => page.getByTestId("menu-category").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const dialog = page.getByRole("dialog");
  await expect(card("Burgers").getByTestId("menu-item")).toHaveCount(2);

  // The confirmation no longer promises to delete the items, and the API's refusal is shown as written.
  await card("Burgers").getByRole("button", { name: "Delete Burgers" }).click();
  await expect(dialog).toContainText("It still has 2 items, and only an empty category can be deleted.");
  await dialog.getByRole("button", { name: "Delete category" }).click();
  await expect(page.getByText("This category still contains 2 items. Move them to another category first", { exact: false })).toBeVisible();
  await expect(page.getByText(/The Pingora API answered/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(card("Burgers").getByTestId("menu-item")).toHaveCount(2);

  // Move one item to Starters, remove the other from the menu.
  await card("Burgers").getByRole("button", { name: "Edit Classic Cheeseburger" }).click();
  await dialog.getByLabel("Category").selectOption({ label: "Starters" });
  await dialog.getByRole("button", { name: "Save item" }).click();
  await expect(dialog).toBeHidden();
  await expect(card("Starters").getByTestId("menu-item")).toHaveCount(4);
  await card("Burgers").getByRole("button", { name: "Edit Bacon BBQ Burger" }).click();
  await dialog.getByRole("button", { name: "Remove from menu" }).click();
  await dialog.getByRole("button", { name: "Yes, remove Bacon BBQ Burger" }).click();
  await expect(dialog).toBeHidden();
  await expect(card("Burgers")).toContainText("No items in this category.");

  // Now it goes. The removed (archived) item is kept by the API, re-homed and still hidden.
  await card("Burgers").getByRole("button", { name: "Delete Burgers" }).click();
  await expect(dialog).toContainText("This can't be undone.");
  await dialog.getByRole("button", { name: "Delete category" }).click();
  await expect(page.getByText("Category deleted")).toBeVisible();
  await expect(card("Burgers")).toHaveCount(0);
  await expect(card("Starters").getByTestId("menu-item")).toHaveCount(4);
  await expect(card("Starters")).toContainText("Classic Cheeseburger");

  const restaurants = (await (await fetch(`${MOCK_API}/v1/restaurants`, { headers: { "X-Admin-Api-Key": MOCK_KEY } })).json()) as { id: string }[];
  const menu = (await (await fetch(`${MOCK_API}/v1/restaurants/${restaurants[0]!.id}/menu`, { headers: { "X-Admin-Api-Key": MOCK_KEY } })).json()) as {
    categories: { name: string; items: { name: string; is_archived: boolean }[] }[];
  }[];
  expect(menu[0]!.categories.map((c) => c.name)).toEqual(["Starters"]);
  expect(menu[0]!.categories[0]!.items.find((i) => i.name === "Bacon BBQ Burger")).toMatchObject({ is_archived: true });
});
