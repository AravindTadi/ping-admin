/**
 * Integration tests: this dashboard's UI against the REAL Pingora FastAPI code.
 *
 *   npx playwright test -c playwright.real.config.ts
 *
 * e2e-real/global-setup.ts creates the Postgres database "restaurant_integration", migrates and
 * seeds it, and starts the backend on port 8013 (WhatsApp sending off, fake LLM). The dashboard
 * dev server below runs on port 3103 against it. Nothing here touches the "restaurant" database,
 * the API on 8000 or the dashboard on 3100. See e2e-real/env.ts for the paths it expects.
 */
import { randomBytes, scryptSync } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { ADMIN_KEY, API_URL, DASHBOARD_PORT, DATA_DIR, SEED_SLUG, USERS_FILE } from "./e2e-real/env";
import { TEST_PASSWORD, USERS } from "./e2e-real/users";

const hash = (password: string) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${scryptSync(password, salt, 64).toString("base64")}`;
};
const users = [
  { email: USERS.owner, name: "Olivia Owner", role: "owner", restaurantSlug: SEED_SLUG },
  { email: USERS.staff, name: "Sam Staff", role: "staff", restaurantSlug: SEED_SLUG },
  { email: USERS.admin, name: "Pingora Admin", role: "platform_admin", restaurantSlug: null },
].map((u) => ({ ...u, passwordHash: hash(TEST_PASSWORD) }));

// The Users page writes to its store, so the run gets its own file, rewritten for each run.
// Workers re-evaluate this config; only the main process may reset the file.
if (process.env.TEST_WORKER_INDEX === undefined) {
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), { mode: 0o600 });
}

// The same Node that runs Playwright runs the dev server (Tailwind v4 needs Node 20.19+).
const node = JSON.stringify(process.execPath);
const next = `${node} node_modules/next/dist/bin/next`;
// PINGORA_REAL_MODE=build runs the suite against a production build instead of `next dev`.
const production = process.env.PINGORA_REAL_MODE === "build";

export default defineConfig({
  testDir: "./e2e-real",
  outputDir: "./test-results",
  globalSetup: "./e2e-real/global-setup.ts",
  workers: 1, // the tests share one backend and one database
  fullyParallel: false,
  retries: 0,
  reporter: process.env.CI ? "github" : "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${DASHBOARD_PORT}`, trace: "retain-on-failure" },
  webServer: [
    {
      command: production ? `${next} build && ${next} start -p ${DASHBOARD_PORT}` : `${next} dev -p ${DASHBOARD_PORT}`,
      url: `http://localhost:${DASHBOARD_PORT}/login`,
      reuseExistingServer: false,
      timeout: production ? 300_000 : 120_000,
      env: {
        NEXT_DIST_DIR: production ? ".next-real-build" : ".next-real",
        NEXT_PUBLIC_API_URL: API_URL,
        PINGORA_API_AUTH: "api-key",
        PINGORA_ADMIN_API_KEY: ADMIN_KEY,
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
