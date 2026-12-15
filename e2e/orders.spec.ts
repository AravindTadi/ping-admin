import { expect, test } from "@playwright/test";
import { placeOrder, resetBackend, signIn } from "./fixtures";

test.beforeEach(resetBackend);

test("staff accept a new order and move it through the kitchen", async ({ page }) => {
  await signIn(page, "staff");

  // The board is dark by default and shows the one waiting order with a red counter.
  await expect(page.locator("html")).toHaveClass(/dark/);
  const row = page.getByTestId("order-row").filter({ hasText: "Dana Whitfield" });
  await expect(row).toHaveAttribute("data-status", "placed");
  await expect(row).toContainText("2× Classic Cheeseburger");
  await expect(row).toContainText("Extra crispy");
  await expect(row).toContainText("$46.52"); // (2 × 14.49 + 13.99) + 8.25% tax, in the restaurant's currency
  await expect(page.getByTestId("new-orders-count")).toHaveText("1 new");

  await row.getByRole("button", { name: "Accept" }).click();

  await expect(row).toHaveAttribute("data-status", "confirmed");
  await expect(row.getByRole("button", { name: "Mark ready" })).toBeVisible();
  await expect(page.getByTestId("new-orders-count")).toHaveCount(0);

  // The change is on the server, not just in the optimistic cache.
  await page.reload();
  await expect(row).toHaveAttribute("data-status", "confirmed");

  await row.getByRole("button", { name: "Mark preparing" }).click();
  await expect(row).toHaveAttribute("data-status", "preparing");
  await row.getByRole("button", { name: "Mark ready" }).click();
  await expect(row).toHaveAttribute("data-status", "ready");
});

test("a new order arrives live and can be accepted from the keyboard", async ({ page }) => {
  await signIn(page, "staff");
  await expect(page.getByTestId("order-row")).toHaveCount(3);

  await placeOrder("Keyboard Kate");

  // No reload: the live source delivers it.
  const row = page.getByTestId("order-row").filter({ hasText: "Keyboard Kate" });
  await expect(row).toHaveAttribute("data-status", "placed");
  await expect(page.getByTestId("new-orders-count")).toHaveText("2 new");

  // New orders sort oldest-first, so Dana is selected; N moves to Kate, A accepts her order.
  await expect(page.getByTestId("order-row").filter({ hasText: "Dana Whitfield" })).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("n");
  await expect(row).toHaveAttribute("data-selected", "true");
  await page.keyboard.press("a");
  await expect(row).toHaveAttribute("data-status", "confirmed");
  await page.keyboard.press("r");
  await expect(row).toHaveAttribute("data-status", "ready");
});

test("rejecting an order requires a reason", async ({ page }) => {
  await signIn(page, "staff");
  const row = page.getByTestId("order-row").filter({ hasText: "Dana Whitfield" });
  await row.getByRole("button", { name: "Reject" }).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Reject order" })).toBeDisabled();
  await dialog.getByRole("button", { name: "An item is sold out" }).click();
  await dialog.getByRole("button", { name: "Reject order" }).click();

  await expect(row).toHaveCount(0); // it leaves the active list
  await page.getByRole("tab", { name: /Done today/ }).click();
  await expect(row).toHaveAttribute("data-status", "rejected");
  await expect(row).toContainText("An item is sold out");
});
