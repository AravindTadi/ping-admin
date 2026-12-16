#!/usr/bin/env node
/**
 * In-memory stand-in for the Pingora API, used by the Playwright tests (and handy for UI
 * work without Docker). It implements the admin endpoints the dashboard calls, with the
 * same paths, payload shapes, order state machine and optimistic-locking rule as the
 * FastAPI backend (including print stations and print jobs), plus test-only endpoints:
 *
 *   POST /__mock/reset        restore the seeded "Maple Street Grill" tenant
 *   POST /__mock/orders       place a new order, as a WhatsApp customer would
 *                             {customer_name?, customer_phone?, notes?, lines?: [name, unit, qty, [[group, option, delta?]], special?][]}
 *   POST /__mock/expire-claims  make every claimed print job look abandoned (claim older than 120 s)
 *   POST /__mock/print-attempts {attempts} set how many times every print job has failed so far
 *   POST /__mock/fail-results   {count} answer the next `count` print results with a 503, as a dropped connection would
 *
 *   MOCK_API_PORT=8787 MOCK_ADMIN_API_KEY=mock-key node mock-api/server.mjs
 */
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_API_PORT || 8787);
const KEY = process.env.MOCK_ADMIN_API_KEY || "mock-key";

const TRANSITIONS = {
  placed: ["confirmed", "rejected", "cancelled"],
  confirmed: ["preparing", "ready", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["completed"],
};

let db;

function localDate(timeZone) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function makeItem(categoryId, code, name, price, description, groups = []) {
  return {
    id: randomUUID(),
    category_id: categoryId,
    code,
    name,
    description,
    price_minor: price,
    currency: "USD",
    tags: [],
    allergens: [],
    calories: null,
    image_url: null,
    is_available: true,
    is_archived: false,
    sort_order: 0,
    option_groups: groups.map(buildGroup),
  };
}

function buildGroup(g, index = 0) {
  return {
    id: randomUUID(),
    name: g.name,
    min_select: g.min_select ?? 0,
    max_select: g.max_select ?? 1,
    sort_order: g.sort_order ?? index,
    options: (g.options ?? []).map((o, i) => ({
      id: randomUUID(),
      name: o.name,
      price_delta_minor: o.price_delta_minor ?? 0,
      is_default: o.is_default ?? false,
      is_available: o.is_available ?? true,
      sort_order: o.sort_order ?? i,
    })),
  };
}

function placeOrder(restaurant, { customer_name, customer_phone = "+15125550199", lines, status = "placed", minutesAgo = 0, notes = null }) {
  const today = localDate(restaurant.timezone);
  const number = db.orders.filter((o) => o.restaurant_id === restaurant.id && o.business_date === today).length + 1;
  const created = new Date(Date.now() - minutesAgo * 60_000);
  const items = lines.map(([name, unit, quantity, options = [], special = null]) => ({
    id: randomUUID(),
    menu_item_id: null,
    name_snapshot: name,
    unit_price_minor: unit,
    quantity,
    options_snapshot: options.map(([group, option, delta = 0]) => ({ group, option, price_delta_minor: delta })),
    special_instructions: special,
    line_total_minor: (unit + options.reduce((sum, [, , delta = 0]) => sum + delta, 0)) * quantity,
  }));
  const subtotal = items.reduce((sum, i) => sum + i.line_total_minor, 0);
  const tax = Math.round((subtotal * restaurant.tax_rate_bps) / 10000);
  const order = {
    id: randomUUID(),
    order_number: number,
    business_date: today,
    status,
    customer_name,
    total_minor: subtotal + tax,
    currency: restaurant.currency,
    pickup_eta: status === "placed" ? null : new Date(created.getTime() + restaurant.prep_time_minutes * 60_000).toISOString(),
    created_at: created.toISOString(),
    version: 0,
    restaurant_id: restaurant.id,
    customer_id: randomUUID(),
    customer_phone,
    fulfillment_type: "pickup",
    subtotal_minor: subtotal,
    tax_minor: tax,
    fees_minor: 0,
    payment_status: "unpaid",
    payment_method: "pay_at_pickup",
    requested_pickup_at: null,
    notes,
    status_reason: null,
    items,
    history: [{ from_status: null, to_status: "placed", actor: "customer", reason: null, created_at: created.toISOString() }],
  };
  db.orders.push(order);
  // As in the backend: one automatic job per station that is on and prints new orders,
  // created together with the order.
  if (status === "placed") {
    for (const station of db.printStations) {
      if (station.restaurant_id === restaurant.id && station.enabled && station.auto_print) addPrintJob(order, station, "new_order");
    }
  }
  return order;
}

const CLAIM_TTL_MS = 120_000;
const MAX_PRINT_ATTEMPTS = 5;

function addPrintJob(order, station, reason) {
  const dedupe_key = reason === "new_order" ? `order:${order.id}:station:${station.id}` : randomUUID();
  const existing = db.printJobs.find((j) => j.dedupe_key === dedupe_key);
  if (existing) return existing;
  const job = {
    id: randomUUID(),
    restaurant_id: station.restaurant_id,
    order_id: order.id,
    station_id: station.id,
    order_number: order.order_number,
    reason,
    status: "pending",
    attempts: 0,
    last_error: null,
    created_at: new Date().toISOString(),
    printed_at: null,
    claimed_at: null,
    dedupe_key,
  };
  db.printJobs.push(job);
  return job;
}

function localStamp(iso, timeZone) {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    .format(new Date(iso))
    .replace(/\s/g, " ");
}

function receiptView(order, restaurant, isReprint) {
  const pickup = order.pickup_eta ?? order.requested_pickup_at;
  return {
    restaurant: {
      name: restaurant.name,
      address: [restaurant.address_line1, restaurant.city, restaurant.state].filter(Boolean).join(", ") || null,
      phone: restaurant.phone,
    },
    order_id: order.id,
    order_number: order.order_number,
    placed_at: order.created_at,
    placed_at_local: localStamp(order.created_at, restaurant.timezone),
    pickup_at_local: pickup ? localStamp(pickup, restaurant.timezone) : null,
    fulfillment_type: order.fulfillment_type,
    customer_name: order.customer_name,
    customer_phone: order.customer_phone,
    items: order.items.map((i) => ({
      quantity: i.quantity,
      name: i.name_snapshot,
      unit_price_minor: i.unit_price_minor,
      line_total_minor: i.line_total_minor,
      options: i.options_snapshot,
      special_instructions: i.special_instructions,
    })),
    notes: order.notes,
    currency: order.currency,
    subtotal_minor: order.subtotal_minor,
    tax_minor: order.tax_minor,
    fees_minor: order.fees_minor,
    total_minor: order.total_minor,
    payment_status: order.payment_status,
    payment_method: order.payment_method,
    is_reprint: isReprint,
  };
}

const stationView = ({ restaurant_id: _r, ...s }) => s;
function jobView(job, withReceipt) {
  const { restaurant_id, claimed_at: _c, dedupe_key: _d, ...out } = job;
  const order = withReceipt ? db.orders.find((o) => o.id === job.order_id) : null;
  const restaurant = db.restaurants.find((r) => r.id === restaurant_id);
  return { ...out, receipt: order ? receiptView(order, restaurant, job.reason === "reprint") : null };
}

function paperWidth(value, fallback) {
  if (value === undefined) return fallback;
  if (value !== 80 && value !== 58) throw new HttpError(422, [{ loc: ["body", "paper_width_mm"], msg: "Input should be 80 or 58" }]);
  return value;
}

function stationName(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 80) {
    throw new HttpError(422, [{ loc: ["body", "name"], msg: "String should have between 1 and 80 characters" }]);
  }
  return value;
}

function reset() {
  const tenant = { id: randomUUID(), name: "Maple Street Hospitality", plan: "mvp", status: "active", created_at: new Date().toISOString() };
  const restaurant = {
    id: randomUUID(),
    tenant_id: tenant.id,
    slug: "maple-street-grill",
    name: "Maple Street Grill",
    description: "An American grill and bar serving burgers, wings, steaks and comfort food",
    phone: "+1 512-555-0142",
    email: "hello@maplestreetgrill.example",
    address_line1: "2208 Maple Street",
    address_line2: null,
    city: "Austin",
    state: "TX",
    postal_code: "78704",
    country: "US",
    timezone: "America/Chicago",
    currency: "USD",
    tax_rate_bps: 825,
    prep_time_minutes: 20,
    is_accepting_orders: true,
    paused_until: null,
    settings: { staff_alert_whatsapp: ["15125550100"] },
    ai_persona: { name: "Maple" },
    hours: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ day_of_week: d, opens_at: "11:00:00", closes_at: d >= 4 && d <= 5 ? "23:00:00" : "22:00:00" })),
  };
  const menu = { id: randomUUID(), restaurant_id: restaurant.id, name: "All Day Menu", description: null, is_active: true, sort_order: 0 };
  const starters = { id: randomUUID(), menu_id: menu.id, name: "Starters", description: null, sort_order: 0 };
  const burgers = { id: randomUUID(), menu_id: menu.id, name: "Burgers", description: null, sort_order: 1 };
  const size = { name: "Size", min_select: 1, max_select: 1, options: [{ name: "8 wings", is_default: true }, { name: "12 wings", price_delta_minor: 600 }] };
  const items = [
    makeItem(starters.id, "A01", "Classic Wings", 1399, "Crispy bone-in wings tossed in your choice of sauce.", [size]),
    makeItem(starters.id, "A02", "Loaded Potato Skins", 1099, "Six skins with cheddar, bacon and sour cream."),
    makeItem(starters.id, "A03", "Fried Pickles", 899, "Crispy dill pickle chips with chipotle ranch."),
    makeItem(burgers.id, "B01", "Classic Cheeseburger", 1449, "Half-pound Angus patty with American cheese."),
    makeItem(burgers.id, "B02", "Bacon BBQ Burger", 1599, "Cheddar, thick-cut bacon and smoky BBQ sauce."),
  ];
  items.forEach((item, i) => (item.sort_order = i));

  db = {
    tenants: [tenant],
    restaurants: [restaurant],
    channels: [
      { id: randomUUID(), restaurant_id: restaurant.id, channel: "whatsapp", external_id: "100000000000001", display_phone: "+1 512-555-0100", status: "active" },
    ],
    menus: [menu],
    categories: [starters, burgers],
    items,
    orders: [],
    printStations: [],
    printJobs: [],
  };

  placeOrder(restaurant, {
    customer_name: "Dana Whitfield",
    minutesAgo: 2,
    lines: [
      ["Classic Cheeseburger", 1449, 2, [["Doneness", "Medium"], ["Side", "Fries"]]],
      ["Classic Wings", 1399, 1, [["Size", "8 wings"], ["Sauce", "Buffalo"]], "Extra crispy"],
    ],
  });
  placeOrder(restaurant, { customer_name: "Marcus Lee", minutesAgo: 9, status: "confirmed", lines: [["Bacon BBQ Burger", 1599, 1]] });
  placeOrder(restaurant, { customer_name: "Priya Nair", minutesAgo: 15, status: "preparing", lines: [["Fried Pickles", 899, 2]], notes: "Allergic to sesame" });
}
reset();

// --- views ---------------------------------------------------------------------------------

const publicChannel = ({ restaurant_id: _r, ...c }) => c;
const summary = ({ id, order_number, business_date, status, customer_name, total_minor, currency, pickup_eta, created_at, version }) => ({
  id, order_number, business_date, status, customer_name, total_minor, currency, pickup_eta, created_at, version,
});
const categoryView = (c) => ({
  ...c,
  items: db.items.filter((i) => i.category_id === c.id).sort((a, b) => a.sort_order - b.sort_order),
});
const menuView = ({ restaurant_id: _r, ...m }) => ({
  ...m,
  categories: db.categories.filter((c) => c.menu_id === m.id).sort((a, b) => a.sort_order - b.sort_order).map(categoryView),
});

class HttpError extends Error {
  constructor(status, detail) {
    super(typeof detail === "string" ? detail : (detail.message ?? "Request failed"));
    this.status = status;
    this.detail = detail;
  }
}
const notFound = (what) => new HttpError(404, `${what} not found`);
// The backend's domain errors carry a code; the dashboard tells a removed station or job by it.
const notFoundCode = (code, message) => new HttpError(404, { error: code, code, message });
let failResults = 0;

function assign(target, body, allowed) {
  for (const key of allowed) if (body[key] !== undefined) target[key] = body[key];
}

// --- routing -------------------------------------------------------------------------------

function route(method, path, query, body) {
  const seg = path.split("/").filter(Boolean);

  if (method === "GET" && path === "/healthz") return [200, { status: "ok" }];

  if (seg[0] === "__mock") {
    if (method === "POST" && seg[1] === "reset") return reset(), (failResults = 0), [200, { ok: true }];
    if (method === "POST" && seg[1] === "print-attempts") {
      for (const job of db.printJobs) job.attempts = Number(body.attempts ?? 0);
      return [200, { ok: true }];
    }
    if (method === "POST" && seg[1] === "fail-results") return (failResults = Number(body.count ?? 1)), [200, { ok: true }];
    if (method === "POST" && seg[1] === "orders") {
      const restaurant = db.restaurants.find((r) => r.slug === (body.slug ?? "maple-street-grill"));
      if (!restaurant) throw notFound("Restaurant");
      const order = placeOrder(restaurant, {
        customer_name: body.customer_name ?? "Walk-in Tester",
        customer_phone: body.customer_phone,
        notes: body.notes ?? null,
        lines: body.lines ?? [["Fried Pickles", 899, 1]],
      });
      return [201, order];
    }
    if (method === "POST" && seg[1] === "expire-claims") {
      for (const job of db.printJobs) if (job.status === "claimed") job.claimed_at = Date.now() - CLAIM_TTL_MS - 1000;
      return [200, { ok: true }];
    }
    throw notFound("Mock endpoint");
  }

  if (seg[0] !== "v1") throw notFound("Route");

  if (seg[1] === "admin" && seg[2] === "tenants" && seg.length === 3) {
    if (method === "GET") return [200, db.tenants];
    if (method === "POST") {
      const tenant = { id: randomUUID(), name: body.name, plan: body.plan ?? "mvp", status: "active", created_at: new Date().toISOString() };
      db.tenants.push(tenant);
      return [201, tenant];
    }
  }

  if (seg[1] !== "restaurants") throw notFound("Route");

  if (seg.length === 2) {
    // Like the real list endpoint, opening hours are not included here.
    if (method === "GET") return [200, [...db.restaurants].sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ ...r, hours: [] }))];
    if (method === "POST") {
      if (!db.tenants.some((t) => t.id === body.tenant_id)) throw notFound("Tenant");
      if (db.restaurants.some((r) => r.slug === body.slug)) throw new HttpError(409, "Slug already in use");
      const restaurant = {
        id: randomUUID(), tenant_id: body.tenant_id, slug: body.slug, name: body.name, description: null, phone: null, email: null,
        address_line1: null, address_line2: null, city: null, state: null, postal_code: null, country: "US",
        timezone: body.timezone ?? "America/Chicago", currency: body.currency ?? "USD", tax_rate_bps: 0, prep_time_minutes: 20,
        is_accepting_orders: true, paused_until: null, settings: body.settings ?? {}, ai_persona: {}, hours: [],
      };
      db.restaurants.push(restaurant);
      return [201, restaurant];
    }
  }

  const restaurant = db.restaurants.find((r) => r.id === seg[2]);
  if (!restaurant) throw notFound("Restaurant");
  const [res, id, sub] = seg.slice(3);
  const ownCategory = (categoryId) => {
    const c = db.categories.find((x) => x.id === categoryId && db.menus.some((m) => m.id === x.menu_id && m.restaurant_id === restaurant.id));
    if (!c) throw notFound("Category");
    return c;
  };
  const ownItem = (itemId) => {
    const item = db.items.find((x) => x.id === itemId);
    if (!item) throw notFound("Item");
    ownCategory(item.category_id);
    return item;
  };

  if (!res) {
    if (method === "GET") return [200, restaurant];
    if (method === "PATCH") {
      assign(restaurant, body, ["name", "description", "phone", "email", "address_line1", "address_line2", "city", "state", "postal_code", "timezone", "tax_rate_bps", "prep_time_minutes", "is_accepting_orders", "settings", "ai_persona"]);
      return [200, restaurant];
    }
  }

  if (res === "hours" && method === "PUT") {
    restaurant.hours = body.map((h) => ({ day_of_week: h.day_of_week, opens_at: h.opens_at.padEnd(8, ":00"), closes_at: h.closes_at.padEnd(8, ":00") }));
    return [200, restaurant.hours];
  }

  if (res === "channels") {
    if (method === "GET") return [200, db.channels.filter((c) => c.restaurant_id === restaurant.id).map(publicChannel)];
    if (method === "POST") {
      if (db.channels.some((c) => c.external_id === body.external_id)) throw new HttpError(409, "This number is already connected");
      const channel = { id: randomUUID(), restaurant_id: restaurant.id, channel: body.channel ?? "whatsapp", external_id: body.external_id, display_phone: body.display_phone ?? null, status: "active" };
      db.channels.push(channel);
      return [201, publicChannel(channel)];
    }
  }

  if (res === "menu" && method === "GET") {
    return [200, db.menus.filter((m) => m.restaurant_id === restaurant.id).map(menuView)];
  }

  if (res === "menus") {
    if (method === "POST" && !id) {
      const menu = { id: randomUUID(), restaurant_id: restaurant.id, name: body.name, description: body.description ?? null, is_active: body.is_active ?? true, sort_order: body.sort_order ?? 0 };
      db.menus.push(menu);
      return [201, menuView(menu)];
    }
    if (method === "POST" && sub === "categories") {
      if (!db.menus.some((m) => m.id === id && m.restaurant_id === restaurant.id)) throw notFound("Menu");
      const category = { id: randomUUID(), menu_id: id, name: body.name, description: body.description ?? null, sort_order: body.sort_order ?? 0 };
      db.categories.push(category);
      return [201, categoryView(category)];
    }
  }

  if (res === "categories" && id) {
    const category = ownCategory(id);
    if (method === "PATCH") {
      assign(category, body, ["name", "description", "sort_order"]);
      return [200, categoryView(category)];
    }
    if (method === "DELETE") {
      // Like the real API: never delete a category that still holds item rows, archived or not.
      const held = db.items.filter((i) => i.category_id === category.id);
      if (held.length) {
        const archived = held.filter((i) => i.is_archived).length;
        const active = held.length - archived;
        const count = `${held.length} ${held.length === 1 ? "item" : "items"}` + (!archived ? "" : active ? ` (${archived} archived)` : held.length > 1 ? ", all archived" : ", which is archived");
        throw new HttpError(409, {
          error: "CATEGORY_NOT_EMPTY",
          message: `This category still contains ${count}. Move them to another category first; archived items count too, because past orders refer to them.`,
          items: active,
          archived_items: archived,
        });
      }
      db.categories = db.categories.filter((c) => c.id !== category.id);
      return [204, null];
    }
  }

  if (res === "items") {
    if (method === "POST" && !id) {
      ownCategory(body.category_id);
      const taken = db.items.some((i) => i.code === body.code && db.categories.some((c) => c.id === i.category_id && db.menus.some((m) => m.id === c.menu_id && m.restaurant_id === restaurant.id)));
      if (taken) throw new HttpError(409, `Item code '${body.code}' already exists`);
      const item = makeItem(body.category_id, body.code, body.name, body.price_minor, body.description ?? null, body.option_groups ?? []);
      item.currency = restaurant.currency;
      item.is_available = body.is_available ?? true;
      item.sort_order = body.sort_order ?? 0;
      db.items.push(item);
      return [201, item];
    }
    const item = ownItem(id);
    if (method === "GET" && !sub) return [200, item];
    if (method === "PATCH" && sub === "availability") {
      item.is_available = Boolean(body.is_available);
      return [200, item];
    }
    if (method === "PATCH" && !sub) {
      if (body.category_id) ownCategory(body.category_id);
      assign(item, body, ["category_id", "name", "description", "price_minor", "is_available", "sort_order"]);
      if (body.option_groups) item.option_groups = body.option_groups.map(buildGroup);
      return [200, item];
    }
    if (method === "DELETE" && !sub) {
      item.is_archived = true;
      item.is_available = false;
      return [204, null];
    }
  }

  if (res === "print-stations") {
    const own = db.printStations.filter((s) => s.restaurant_id === restaurant.id);
    if (method === "GET" && !id) return [200, own.map(stationView)];
    if (method === "POST" && !id) {
      const station = {
        id: randomUUID(),
        restaurant_id: restaurant.id,
        name: stationName(body.name),
        enabled: true,
        auto_print: true,
        paper_width_mm: paperWidth(body.paper_width_mm, 80),
        last_seen_at: null,
        created_at: new Date().toISOString(),
      };
      db.printStations.push(station);
      return [201, stationView(station)];
    }
    const station = own.find((s) => s.id === id);
    if (!station) throw notFoundCode("PRINT_STATION_NOT_FOUND", "Print station not found");
    if (method === "PATCH" && !sub) {
      if (body.name !== undefined) station.name = stationName(body.name);
      station.paper_width_mm = paperWidth(body.paper_width_mm, station.paper_width_mm);
      assign(station, body, ["enabled", "auto_print"]);
      return [200, stationView(station)];
    }
    if (method === "DELETE" && !sub) {
      db.printStations = db.printStations.filter((s) => s.id !== station.id);
      db.printJobs = db.printJobs.filter((j) => j.station_id !== station.id);
      return [204, null];
    }
    if (method === "POST" && sub === "claim") {
      const limit = body.limit ?? 5;
      if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new HttpError(422, [{ loc: ["body", "limit"], msg: "Input should be between 1 and 10" }]);
      station.last_seen_at = new Date().toISOString();
      if (!station.enabled) return [200, []];
      const now = Date.now();
      const claimed = db.printJobs
        .filter((j) => j.station_id === station.id && (j.status === "pending" || (j.status === "claimed" && now - j.claimed_at > CLAIM_TTL_MS)))
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .slice(0, limit);
      for (const job of claimed) {
        job.status = "claimed";
        job.claimed_at = now;
      }
      return [200, claimed.map((j) => jobView(j, true))];
    }
  }

  if (res === "print-jobs") {
    const own = db.printJobs.filter((j) => j.restaurant_id === restaurant.id);
    if (method === "GET" && !id) {
      const orderId = query.get("order_id");
      const limit = Number(query.get("limit") ?? 50);
      const list = own.filter((j) => !orderId || j.order_id === orderId).reverse().slice(0, limit);
      return [200, list.map((j) => jobView(j, false))];
    }
    if (method === "POST" && sub === "result") {
      if (failResults > 0) {
        failResults -= 1;
        throw new HttpError(503, "Service unavailable");
      }
      const job = own.find((j) => j.id === id && j.station_id === body.station_id);
      if (!job) throw notFoundCode("PRINT_JOB_NOT_FOUND", "Print job not found");
      if (typeof body.ok !== "boolean") throw new HttpError(422, [{ loc: ["body", "ok"], msg: "Field required" }]);
      if (job.status === "printed") return [200, jobView(job, false)];
      if (body.ok) {
        job.status = "printed";
        job.printed_at = new Date().toISOString();
      } else if (job.status !== "claimed") {
        // As in the backend: a repeated or late failure report is not another attempt.
        return [200, jobView(job, false)];
      } else {
        job.attempts += 1;
        job.last_error = body.error ? String(body.error).slice(0, 500) : null;
        job.status = job.attempts >= MAX_PRINT_ATTEMPTS ? "failed" : "pending";
      }
      job.claimed_at = null;
      return [200, jobView(job, false)];
    }
  }

  if (res === "orders") {
    const own = db.orders.filter((o) => o.restaurant_id === restaurant.id);
    if (method === "GET" && !id) {
      const statuses = query.getAll("status");
      const since = query.get("since");
      const limit = Number(query.get("limit") ?? 50);
      const list = own
        .filter((o) => (!statuses.length || statuses.includes(o.status)) && (!since || new Date(o.created_at) >= new Date(since)))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, limit);
      return [200, list.map(summary)];
    }
    const order = own.find((o) => o.id === id);
    if (!order) throw new HttpError(404, { error: "NOT_FOUND", message: "Order not found" });
    if (method === "GET" && !sub) return [200, order];
    if (method === "GET" && sub === "receipt") return [200, receiptView(order, restaurant, false)];
    if (method === "POST" && sub === "print") {
      const named = db.printStations.filter((s) => s.restaurant_id === restaurant.id && (!body.station_id || s.id === body.station_id));
      if (body.station_id && !named.length) throw notFoundCode("PRINT_STATION_NOT_FOUND", "Print station not found");
      const stations = named.filter((s) => s.enabled);
      if (!stations.length) {
        throw new HttpError(409, { error: "NO_PRINT_STATION", message: "No print station is switched on for this restaurant." });
      }
      return [201, stations.map((s) => jobView(addPrintJob(order, s, "reprint"), false))];
    }
    if (method === "POST" && sub === "transitions") {
      if (body.version !== order.version) {
        throw new HttpError(409, { error: "VERSION_CONFLICT", message: "This order was changed by someone else. Refresh and try again." });
      }
      if (!(TRANSITIONS[order.status] ?? []).includes(body.to)) {
        throw new HttpError(409, { error: "INVALID_TRANSITION", message: `Cannot move an order from ${order.status} to ${body.to}.` });
      }
      order.history.push({ from_status: order.status, to_status: body.to, actor: "staff", reason: body.reason ?? null, created_at: new Date().toISOString() });
      order.status = body.to;
      order.version += 1;
      if (body.to === "confirmed") order.pickup_eta = new Date(Date.now() + (body.eta_minutes ?? restaurant.prep_time_minutes) * 60_000).toISOString();
      if (body.reason) order.status_reason = body.reason;
      return [200, order];
    }
  }

  throw notFound("Route");
}

createServer((req, res) => {
  const url = new URL(req.url, "http://mock");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const send = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(payload === null ? "" : JSON.stringify(payload));
    };
    try {
      const open = url.pathname === "/healthz" || url.pathname.startsWith("/__mock/");
      if (!open && req.headers["x-admin-api-key"] !== KEY) throw new HttpError(401, "Invalid or missing X-Admin-Api-Key");
      const text = Buffer.concat(chunks).toString("utf8");
      const [status, payload] = route(req.method, url.pathname.replace(/\/+$/, "") || "/", url.searchParams, text ? JSON.parse(text) : {});
      send(status, payload);
    } catch (err) {
      if (err instanceof HttpError) send(err.status, { detail: err.detail });
      else {
        console.error(err);
        send(500, { detail: "Mock API error" });
      }
    }
  });
}).listen(PORT, "127.0.0.1", () => console.log(`Mock Pingora API on http://127.0.0.1:${PORT}`));
