#!/usr/bin/env node
/**
 * Sets the dashboard up for the demo tenant, "Maple Street Grill".
 *
 *   npm run seed
 *
 * The restaurant itself (menu, hours, WhatsApp channel) is created by the backend's own
 * seed (`make seed` / `docker compose up` in the Pingora API repo). This script:
 *   1. checks the API is reachable with the configured admin key,
 *   2. checks the demo restaurant exists,
 *   3. writes the dashboard's demo users (owner, staff, platform admin) to AUTH_USERS_FILE
 *      with scrypt-hashed passwords, keeping any accounts added later on the Users page.
 *
 * It reads .env.local and never prints secrets.
 */
import { randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv(".env.local");
loadEnv(".env");

const fail = (message) => {
  console.error(`\n✗ ${message}\n`);
  process.exit(1);
};

const api = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");
const key = process.env.PINGORA_ADMIN_API_KEY;
const slug = process.env.SEED_RESTAURANT_SLUG || "maple-street-grill";
const password = process.env.SEED_DEMO_PASSWORD;
if (!key) fail("PINGORA_ADMIN_API_KEY is not set. Copy .env.example to .env.local and fill it in.");
if (!password || password.length < 8) fail("SEED_DEMO_PASSWORD must be set (8+ characters) in .env.local.");

let restaurants;
try {
  const res = await fetch(`${api}/v1/restaurants`, { headers: { "X-Admin-Api-Key": key } });
  if (res.status === 401) fail(`The API at ${api} rejected PINGORA_ADMIN_API_KEY. It must match ADMIN_API_KEY in the backend's .env.`);
  if (!res.ok) fail(`The API at ${api} answered ${res.status} for GET /v1/restaurants.`);
  restaurants = await res.json();
} catch {
  fail(`Can't reach the Pingora API at ${api}. Start it first (docker compose up in the API repo).`);
}

const restaurant = restaurants.find((r) => r.slug === slug);
if (!restaurant) {
  fail(`No restaurant with slug "${slug}". Run the backend seed first: \`make seed\` in the API repo.`);
}
console.log(`✓ API reachable, found ${restaurant.name} (${restaurant.timezone}, ${restaurant.currency})`);

const hash = (pw) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${scryptSync(pw, salt, 64).toString("base64")}`;
};
const domain = `${slug.replace(/[^a-z0-9]/g, "")}.test`;
const users = [
  { email: `owner@${domain}`, name: "Olivia Owner", role: "owner", restaurantSlug: slug },
  { email: `staff@${domain}`, name: "Sam Staff", role: "staff", restaurantSlug: slug },
  { email: "admin@pingora.test", name: "Pingora Admin", role: "platform_admin", restaurantSlug: null },
].map((u) => ({ ...u, passwordHash: hash(password) }));

const file = path.resolve(process.env.AUTH_USERS_FILE || ".data/users.json");
mkdirSync(path.dirname(file), { recursive: true });

// Accounts added on the Users page live in the same file: keep them, refresh only the demo ones.
let kept = [];
if (existsSync(file)) {
  try {
    const demo = new Set(users.map((u) => u.email.toLowerCase()));
    kept = JSON.parse(readFileSync(file, "utf8")).filter((u) => !demo.has(String(u.email).toLowerCase()));
  } catch {
    fail(`${path.relative(process.cwd(), file)} exists but isn't valid JSON. Fix or remove it, then run the seed again.`);
  }
}
const now = new Date();
// A fresh epoch from the clock: sessions signed in before this seed stop working with the old password.
const all = [...users.map((u) => ({ ...u, status: "active", sessionEpoch: now.getTime(), createdAt: now.toISOString() })), ...kept];
writeFileSync(file, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
if (kept.length) console.log(`✓ Kept ${kept.length} existing ${kept.length === 1 ? "account" : "accounts"} added on the Users page`);

console.log(`✓ Wrote ${users.length} demo users to ${path.relative(process.cwd(), file)}:`);
for (const u of users) console.log(`    ${u.email.padEnd(34)} ${u.role}`);
console.log("  Password: the value of SEED_DEMO_PASSWORD in .env.local\n");
console.log("Next: npm run dev, then open http://localhost:3100");
console.log("Optional demo orders (the API has no create-order endpoint): see scripts/demo-orders.sql");
