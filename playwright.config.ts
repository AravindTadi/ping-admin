import { randomBytes, scryptSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { MOCK_KEY, TEST_PASSWORD, USERS } from "./e2e/fixtures";

const PORT = 3101;

const hash = (password: string) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${scryptSync(password, salt, 64).toString("base64")}`;
};
const slug = "maple-street-grill";
const users = [
  { email: USERS.owner, name: "Olivia Owner", role: "owner", restaurantSlug: slug },
  { email: USERS.staff, name: "Sam Staff", role: "staff", restaurantSlug: slug },
  { email: USERS.admin, name: "Pingora Admin", role: "platform_admin", restaurantSlug: null },
].map((u) => ({ ...u, passwordHash: hash(TEST_PASSWORD) }));

// The Users page writes to its store, so the run gets its own file, rewritten for each run.
// Workers re-evaluate this config; only the main process may reset the file.
const USERS_FILE = ".data/e2e-users.json";
if (process.env.TEST_WORKER_INDEX === undefined) {
  mkdirSync(".data", { recursive: true });
  writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), { mode: 0o600 });
}

// The same Node that runs Playwright runs the servers (Tailwind v4 needs Node 20.19+).
const node = JSON.stringify(process.execPath);

export default defineConfig({
  testDir: "./e2e",
  workers: 1, // the tests share one in-memory backend
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: { baseURL: `http://localhost:${PORT}`, trace: "on-first-retry" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "tablet", use: { ...devices["Desktop Chrome"], viewport: { width: 820, height: 1180 }, hasTouch: true }, testMatch: /orders\.spec/ },
  ],
  webServer: [
    {
      command: `${node} mock-api/server.mjs`,
      url: "http://127.0.0.1:8787/healthz",
      reuseExistingServer: !process.env.CI,
      env: { MOCK_API_PORT: "8787", MOCK_ADMIN_API_KEY: MOCK_KEY },
    },
    {
      command: `${node} node_modules/next/dist/bin/next dev -p ${PORT}`,
      url: `http://localhost:${PORT}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NEXT_DIST_DIR: ".next-e2e",
        NEXT_PUBLIC_API_URL: "http://127.0.0.1:8787",
        PINGORA_API_AUTH: "api-key",
        PINGORA_ADMIN_API_KEY: MOCK_KEY,
        AUTH_SECRET: randomBytes(32).toString("base64"),
        AUTH_TRUST_HOST: "true",
        AUTH_USERS_FILE: USERS_FILE,
        AUTH_USERS_JSON: "",
        NEXT_PUBLIC_ORDERS_TRANSPORT: "polling",
        NEXT_PUBLIC_ORDERS_POLL_MS: "1000",
        NEXT_TELEMETRY_DISABLED: "1",
      },
    },
  ],
});
