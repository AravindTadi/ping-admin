import { expect, type Page } from "@playwright/test";

export const MOCK_API = "http://127.0.0.1:8787";
export const MOCK_KEY = "mock-key";

/** Test-only accounts. They exist only in the AUTH_USERS_JSON the Playwright config builds. */
export const TEST_PASSWORD = "e2e-only-password";
export const USERS = {
  owner: "owner@maplestreetgrill.test",
  staff: "staff@maplestreetgrill.test",
  admin: "admin@pingora.test",
} as const;

export async function resetBackend() {
  const res = await fetch(`${MOCK_API}/__mock/reset`, { method: "POST" });
  expect(res.ok).toBe(true);
}

export async function placeOrder(customerName: string) {
  const res = await fetch(`${MOCK_API}/__mock/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customer_name: customerName, lines: [["Bacon BBQ Burger", 1599, 1]] }),
  });
  expect(res.status).toBe(201);
}

export async function signIn(page: Page, who: keyof typeof USERS) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(USERS[who]);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/orders$/);
}

/** A mock order line: [name, unit price, quantity, [[group, option, price delta?]], special instructions?]. */
export type MockLine = [string, number, number, [string, string, number?][]?, string?];

export async function placeOrderWith(order: { customer_name: string; customer_phone?: string; notes?: string; lines: MockLine[] }) {
  const res = await fetch(`${MOCK_API}/__mock/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(order),
  });
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; order_number: number };
}

/** Reads the seeded restaurant straight from the mock API, to check what the dashboard told the server. */
export async function mockGet<T>(path: string): Promise<T> {
  const headers = { "X-Admin-Api-Key": MOCK_KEY };
  const restaurants = (await (await fetch(`${MOCK_API}/v1/restaurants`, { headers })).json()) as { id: string; slug: string }[];
  const id = restaurants.find((r) => r.slug === "maple-street-grill")!.id;
  const res = await fetch(`${MOCK_API}/v1/restaurants/${id}${path}`, { headers });
  expect(res.ok).toBe(true);
  return (await res.json()) as T;
}
