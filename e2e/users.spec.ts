import { expect, test, type Page } from "@playwright/test";
import { resetBackend, signIn, USERS } from "./fixtures";

test.beforeEach(resetBackend);

async function signInWith(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("a platform admin adds an owner for a restaurant, who then signs in with only that access", async ({ page, browser }) => {
  const email = `hana.${Date.now()}@harbor.test`;

  await signIn(page, "admin");
  await page.goto("/admin/users");
  const rows = page.getByTestId("user-row");
  await expect(rows.filter({ hasText: USERS.owner })).toContainText("Owner");

  // An owner must be tied to a restaurant, picked from the dropdown.
  await page.getByRole("button", { name: "New user" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Hana Okafor");
  await dialog.getByLabel("Email address").fill(email);
  await dialog.getByLabel("Role").selectOption({ label: "Owner" });
  await dialog.getByRole("button", { name: "Create user" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Choose the restaurant");
  await dialog.getByLabel("Restaurant").selectOption({ label: "Maple Street Grill" });
  await dialog.getByRole("button", { name: "Create user" }).click();

  // The one-time password is shown once.
  const oneTimePassword = await page.getByTestId("temporary-password").innerText();
  expect(oneTimePassword).toMatch(/^[A-Za-z2-9]{4}(-[A-Za-z2-9]{4}){3}$/);
  await page.getByRole("button", { name: "Done" }).click();

  const created = rows.filter({ hasText: email });
  await expect(created).toContainText("Hana Okafor");
  await expect(created).toContainText("Owner");
  await expect(created).toContainText("Maple Street Grill");
  await expect(created).toContainText("Active");

  // The same email can't be used twice.
  await page.getByRole("button", { name: "New user" }).click();
  await dialog.getByLabel("Full name").fill("Someone Else");
  await dialog.getByLabel("Email address").fill(email.toUpperCase());
  await dialog.getByLabel("Restaurant").selectOption({ label: "Maple Street Grill" });
  await dialog.getByRole("button", { name: "Create user" }).click();
  await expect(dialog.getByRole("alert")).toContainText("already has an account");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // The new owner signs in elsewhere. Nothing opens until the one-time password is replaced.
  const ownerContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  await signInWith(owner, email, oneTimePassword);
  await expect(owner).toHaveURL(/\/set-password$/, { timeout: 30_000 });
  await owner.goto("/menu");
  await expect(owner).toHaveURL(/\/set-password$/);
  expect((await owner.request.get("/api/bff/menu")).status()).toBe(403);

  const password = "four unrelated words here";
  await owner.getByLabel("One-time password").fill(oneTimePassword);
  await owner.getByLabel("New password", { exact: true }).fill("short");
  await owner.getByLabel("Confirm new password").fill("short");
  await owner.getByRole("button", { name: "Save and continue" }).click();
  await expect(owner.getByRole("alert").filter({ hasText: "at least 10 characters for the new password" })).toBeVisible();
  await owner.getByLabel("New password", { exact: true }).fill(password);
  await owner.getByLabel("Confirm new password").fill(password);
  await owner.getByRole("button", { name: "Save and continue" }).click();

  // Their restaurant, and no platform pages.
  await expect(owner).toHaveURL(/\/orders$/);
  await expect(owner.getByRole("link", { name: "Settings" }).first()).toBeVisible();
  await expect(owner.getByRole("link", { name: "Users" })).toHaveCount(0);
  await owner.goto("/admin/users");
  await expect(owner).toHaveURL(/\/orders$/);
  const denied = await owner.request.get("/api/bff/admin/users");
  expect(denied.status()).toBe(403);

  // Demoting them to staff applies on their very next request, without signing in again.
  await created.getByRole("button", { name: "Edit Hana Okafor" }).click();
  await dialog.getByLabel("Role").selectOption({ label: "Staff" });
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(created).toContainText("Staff");
  await owner.goto("/settings");
  await expect(owner).toHaveURL(/\/orders$/);

  // Disabling the account ends the open session: their orders board signs itself out.
  await created.getByRole("button", { name: "Edit Hana Okafor" }).click();
  await dialog.getByRole("switch", { name: "Account active" }).click();
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(created).toContainText("Disabled");
  await expect(owner).toHaveURL(/\/login\?expired=1/, { timeout: 20_000 });
  await expect(owner.getByRole("status")).toContainText("Your access changed");
  await signInWith(owner, email, password);
  await expect(owner.getByText("don't match an account")).toBeVisible(); // a disabled account can't sign back in
  await ownerContext.close();
});

test("admins can't lock themselves out, and only admins reach user management", async ({ page }) => {
  await signIn(page, "admin");
  await page.goto("/admin/users");
  const self = page.getByTestId("user-row").filter({ hasText: USERS.admin });
  await expect(self).toContainText("You");
  await self.getByRole("button", { name: /^Edit / }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Role")).toBeDisabled();
  await expect(dialog.getByRole("switch", { name: "Account active" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /Delete user/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await signIn(page, "owner");
  await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);
  await page.goto("/admin/users");
  await expect(page).toHaveURL(/\/orders$/);
  expect((await page.request.get("/api/bff/admin/users")).status()).toBe(403);
});

test("a user changes their own password and stays signed in", async ({ page, browser }) => {
  // A throwaway account, so the shared test accounts keep their password.
  const email = `pat.${Date.now()}@maple.test`;
  await signIn(page, "admin");
  await page.goto("/admin/users");
  await page.getByRole("button", { name: "New user" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Full name").fill("Pat Lindqvist");
  await dialog.getByLabel("Email address").fill(email);
  await dialog.getByLabel("Role").selectOption({ label: "Staff" });
  await dialog.getByLabel("Restaurant").selectOption({ label: "Maple Street Grill" });
  await dialog.getByRole("button", { name: "Create user" }).click();
  const oneTimePassword = await page.getByTestId("temporary-password").innerText();

  const context = await browser.newContext();
  const pat = await context.newPage();
  await signInWith(pat, email, oneTimePassword);
  const first = "first password of mine";
  await pat.getByLabel("One-time password").fill(oneTimePassword);
  await pat.getByLabel("New password", { exact: true }).fill(first);
  await pat.getByLabel("Confirm new password").fill(first);
  await pat.getByRole("button", { name: "Save and continue" }).click();
  await expect(pat).toHaveURL(/\/orders$/);

  // A second device signed in with the same password...
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  await signInWith(other, email, first);
  await expect(other).toHaveURL(/\/orders$/);

  // ...is signed out when the password is changed from the account page.
  await pat.getByRole("link", { name: "Your account" }).click();
  await expect(pat.getByRole("heading", { name: "Your account" })).toBeVisible();
  const second = "second password of mine";
  await pat.getByLabel("Current password").fill("not the password");
  await pat.getByLabel("New password", { exact: true }).fill(second);
  await pat.getByLabel("Confirm new password").fill(second);
  await pat.getByRole("button", { name: "Change password" }).click();
  await expect(pat.getByText("Your current password isn't right.")).toBeVisible();
  await pat.getByLabel("Current password").fill(first);
  await pat.getByRole("button", { name: "Change password" }).click();
  await expect(pat.getByText("Password changed. Your other devices were signed out.")).toBeVisible();
  await expect(pat).toHaveURL(/\/account\?changed=1$/);
  await pat.waitForTimeout(3000); // several order polls: none may sign this browser out
  await expect(pat).toHaveURL(/\/account\?changed=1$/);

  await pat.reload(); // this browser keeps working
  await expect(pat.getByRole("heading", { name: "Your account" })).toBeVisible();
  await expect(other).toHaveURL(/\/login\?expired=1/, { timeout: 20_000 });

  // The old password is gone; the new one works.
  await signInWith(other, email, first);
  await expect(other.getByText("don't match an account")).toBeVisible();
  await signInWith(other, email, second);
  await expect(other).toHaveURL(/\/orders$/);
  await context.close();
  await otherContext.close();
});
