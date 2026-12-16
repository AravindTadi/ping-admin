import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { ADMIN_KEY, API_URL, BACKEND_DIR, BACKEND_PYTHON, HELPERS_DIR, SEED_SLUG, backendEnv } from "./env";
import { TEST_PASSWORD, USERS } from "./users";

export { TEST_PASSWORD, USERS };

// --- The real backend, asked directly with the admin key ---------------------------------------

/** One call to the real API. `path` starts at /v1. */
export async function backend(method: string, apiPath: string, body?: unknown): Promise<Response> {
  return fetch(`${API_URL}${apiPath}`, {
    method,
    headers: { Accept: "application/json", "X-Admin-Api-Key": ADMIN_KEY, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export async function backendGet<T>(apiPath: string): Promise<T> {
  const res = await backend("GET", apiPath);
  expect(res.status, `GET ${apiPath}`).toBe(200);
  return (await res.json()) as T;
}

export interface ApiRestaurant {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  description: string | null;
  phone: string | null;
  city: string | null;
  timezone: string;
  currency: string;
  tax_rate_bps: number;
  prep_time_minutes: number;
  is_accepting_orders: boolean;
  settings: Record<string, unknown>;
  hours: { day_of_week: number; opens_at: string; closes_at: string }[];
}

export async function restaurantBySlug(slug = SEED_SLUG): Promise<ApiRestaurant> {
  const all = await backendGet<ApiRestaurant[]>("/v1/restaurants");
  const found = all.find((r) => r.slug === slug);
  expect(found, `restaurant ${slug} on the backend`).toBeTruthy();
  // The list has no guarantee about hours; the detail endpoint does.
  return backendGet<ApiRestaurant>(`/v1/restaurants/${found!.id}`);
}

/** GET under /v1/restaurants/{id} of the seeded restaurant (or another slug). */
export async function restaurantGet<T>(sub: string, slug = SEED_SLUG): Promise<T> {
  const r = await restaurantBySlug(slug);
  return backendGet<T>(`/v1/restaurants/${r.id}${sub}`);
}

export interface ApiOrder {
  id: string;
  order_number: number;
  status: string;
  version: number;
  customer_name: string | null;
  customer_phone: string | null;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  pickup_eta: string | null;
  notes: string | null;
  status_reason: string | null;
  payment_status: string;
  items: {
    name_snapshot: string;
    quantity: number;
    unit_price_minor: number;
    line_total_minor: number;
    special_instructions: string | null;
    options_snapshot: { group: string; option: string; price_delta_minor: number }[];
  }[];
  history: { from_status: string | null; to_status: string; actor: string; reason: string | null }[];
}

export const getOrder = (id: string, slug = SEED_SLUG) => restaurantGet<ApiOrder>(`/orders/${id}`, slug);

export interface ApiMenu {
  id: string;
  name: string;
  categories: {
    id: string;
    name: string;
    sort_order: number;
    items: {
      id: string;
      code: string;
      name: string;
      price_minor: number;
      is_available: boolean;
      is_archived: boolean;
      sort_order: number;
      option_groups: { name: string; min_select: number; max_select: number; options: { name: string; price_delta_minor: number }[] }[];
    }[];
  }[];
}

export const getMenu = (slug = SEED_SLUG) => restaurantGet<ApiMenu[]>("/menu", slug);

// --- Orders placed through the backend's real services -------------------------------------------

export interface OrderLine {
  item_ref: string;
  quantity?: number;
  options?: string[];
  special_instructions?: string;
}

export interface PlacedOrder {
  id: string;
  order_number: number;
  status: string;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  customer_phone: string;
}

let phoneCounter = Math.floor(Math.random() * 9000) + 1000;
/** A fictional US number (555-01xx exchange style) that is unique within the run. */
export const nextWaId = () => `1512555${String(phoneCounter++ % 10000).padStart(4, "0")}`;

export interface OrderSpec {
  customer_name: string;
  wa_id?: string;
  lines: OrderLine[];
  notes?: string;
  slug?: string;
  /** "cart" stops after filling the cart; a later call with the same wa_id and no lines places it. */
  stage?: "cart";
}

function runPlaceOrder(spec: OrderSpec): string {
  try {
    return execFileSync(BACKEND_PYTHON, [path.join(HELPERS_DIR, "place_order.py"), JSON.stringify({ wa_id: nextWaId(), ...spec })], {
      cwd: BACKEND_DIR,
      env: backendEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    const refused = e.stdout?.split("\n").find((l) => l.startsWith("ORDER_ERROR "));
    // A refusal by the ordering rules reads "ORDER_REFUSED {error, message, ...}".
    if (refused) throw new Error(`ORDER_REFUSED ${refused.slice("ORDER_ERROR ".length)}`);
    throw new Error(`place_order.py failed:\n${e.stdout ?? ""}\n${(e.stderr ?? "").slice(-3000)}`);
  }
}

/**
 * Places an order the way the WhatsApp flow does (customer, conversation, cart,
 * place_order_from_cart) by running e2e-real/helpers/place_order.py in the backend checkout.
 */
export function placeRealOrder(spec: Omit<OrderSpec, "stage">): PlacedOrder {
  const out = runPlaceOrder(spec);
  const line = out.split("\n").find((l) => l.startsWith("ORDER_JSON "));
  if (!line) throw new Error(`place_order.py printed no order:\n${out}`);
  return JSON.parse(line.slice("ORDER_JSON ".length)) as PlacedOrder;
}

/** Fills a customer's cart and stops, leaving them mid-order. Place it later with the same wa_id. */
export function fillRealCart(spec: Omit<OrderSpec, "stage"> & { wa_id: string }) {
  runPlaceOrder({ ...spec, stage: "cart" });
}

/** The burger order most tests use: two option groups picked, an item note and an order note. */
export const BURGER_ORDER: OrderLine[] = [
  { item_ref: "B02", quantity: 2, options: ["Medium Rare", "Onion Rings", "Bacon"], special_instructions: "No pickles" },
  { item_ref: "R02", options: ["Unsweet"] },
];

// --- The dashboard ---------------------------------------------------------------------------------

export async function signInWith(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export async function signIn(page: Page, who: keyof typeof USERS) {
  await signInWith(page, USERS[who], TEST_PASSWORD);
  await expect(page).toHaveURL(/\/orders$/, { timeout: 30_000 });
}

/** "$46.52" for USD minor units, as the dashboard shows money for the seeded restaurant. */
export const usd = (minor: number) => `$${(minor / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;

/**
 * Collects everything that points at a dashboard/backend mismatch while a test runs: BFF
 * responses of 400 and above, and browser console errors. Call `expectClean()` at the end.
 */
export function watchForMismatches(page: Page) {
  const problems: string[] = [];
  page.on("response", (res) => {
    const url = new URL(res.url());
    if (url.pathname.startsWith("/api/bff/") && res.status() >= 400) problems.push(`${res.request().method()} ${url.pathname} -> ${res.status()}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error" && /schema|ZodError|doesn't understand/i.test(msg.text())) problems.push(`console: ${msg.text()}`);
  });
  return { problems, expectClean: () => expect(problems, "BFF errors and schema mismatches").toEqual([]) };
}
