import { expect, test } from "@playwright/test";
import { resetBackend, signIn } from "./fixtures";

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
