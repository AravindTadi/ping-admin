import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { escPosToText } from "../src/lib/print/escpos";
import { MOCK_API, MOCK_KEY, mockGet, placeOrderWith, resetBackend, signIn, USERS } from "./fixtures";

test.beforeEach(resetBackend);

interface Job {
  id: string;
  order_id: string;
  reason: string;
  status: string;
  attempts: number;
  last_error: string | null;
}

declare global {
  interface Window {
    __prints: string[];
    __browserPrints: string[];
    __silent: { base64Bytes: string; requestId: string }[];
    __answerSilent(): void;
  }
}

const order = {
  customer_name: "Renée Okonkwo",
  customer_phone: "+15125550123",
  lines: [["Bacon BBQ Burger", 1599, 2, [["Add-ons", "Extra bacon", 150]], "No pickles"]],
} satisfies Parameters<typeof placeOrderWith>[0];

/**
 * Stands in for the Pingora tablet app: a `window.PingoraPrinter` that records what it is asked
 * to print and answers the way the app does. The chosen printer and the "printer is broken"
 * switch live in localStorage, so they survive a reload like the real app's settings. With
 * "fake:silent" it takes a print and says nothing until `__answerSilent()`, like an app stuck
 * on a slow Bluetooth connect.
 */
async function fakeTabletApp(page: Page) {
  await page.addInitScript(() => {
    const printer = { name: "Kitchen Printer", address: "00:11:22:33:44:55" };
    const selected = () => window.localStorage.getItem("fake:printer");
    window.__prints = [];
    window.__silent = [];
    window.__answerSilent = () => {
      for (const { base64Bytes, requestId } of window.__silent.splice(0)) {
        window.__prints.push(base64Bytes);
        window.__pingoraPrintResult?.({ requestId, ok: true });
      }
    };
    window.PingoraPrinter = {
      appVersion: () => "0.0.0-test",
      listPrinters: () => JSON.stringify([printer]),
      getStatus: () =>
        JSON.stringify({ permission: true, bluetoothOn: true, address: selected(), name: selected() ? printer.name : null, connected: Boolean(selected()) }),
      selectPrinter: (address: string) => {
        if (address !== printer.address) return JSON.stringify({ ok: false, error: "Unknown printer" });
        window.localStorage.setItem("fake:printer", address);
        return JSON.stringify({ ok: true });
      },
      requestPermissions: () => "ok",
      print: (base64Bytes: string, requestId: string) => {
        if (window.localStorage.getItem("fake:silent") === "1") return window.__silent.push({ base64Bytes, requestId }), "queued";
        const ok = window.localStorage.getItem("fake:broken") !== "1";
        if (ok) window.__prints.push(base64Bytes);
        setTimeout(() => window.__pingoraPrintResult?.({ requestId, ok, ...(ok ? {} : { error: "Printer is out of paper" }) }), 20);
        return "queued";
      },
    };
  });
}

/** Everything the fake printer has put on paper since the page loaded, one text per receipt. */
async function printed(page: Page): Promise<string[]> {
  const all = await page.evaluate(() => window.__prints);
  // A bare printer reset is the agent checking that the printer answers; it puts nothing on paper.
  return all.filter((b64) => b64 !== RESET).map((b64) => escPosToText(Uint8Array.from(Buffer.from(b64, "base64"))).join("\n"));
}

const RESET = Buffer.from([0x1b, 0x40]).toString("base64");

async function mock(path: string, body: unknown = {}) {
  const res = await fetch(`${MOCK_API}/__mock/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect(res.ok).toBe(true);
}

/** Calls the mock API the way another device of the restaurant would. */
async function api(method: string, path: string, body?: unknown) {
  const { id } = await mockGet<{ id: string }>("");
  return fetch(`${MOCK_API}/v1/restaurants/${id}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-Admin-Api-Key": MOCK_KEY },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function registerThisTablet(page: Page) {
  await page.goto("/printing");
  await expect(page.getByRole("heading", { name: "Printing" })).toBeVisible();
  await page.getByLabel("Printer", { exact: true }).selectOption({ label: "Kitchen Printer" });
  await expect(page.getByTestId("printer-state")).toHaveText("Connected");
  await expect(page.getByLabel("Station name")).toHaveValue("Kitchen tablet");
  await expect(page.getByLabel("Paper width")).toHaveValue("80");
  await page.getByRole("button", { name: "Use this tablet to print new orders" }).click();

  const station = page.getByTestId("print-station").filter({ hasText: "Kitchen tablet" });
  await expect(station).toContainText("This tablet");
  await expect(station).toContainText("80 mm paper");
  await expect(page.getByTestId("print-agent-status")).toContainText("Waiting for orders");
}

test("a new order prints once on the kitchen tablet, and Print receipt makes a marked copy", async ({ page }) => {
  test.setTimeout(90_000);
  await fakeTabletApp(page);
  await signIn(page, "owner");
  await registerThisTablet(page);
  await expect(page.getByTestId("print-station")).toContainText("Online", { timeout: 20_000 });

  // Orders that were already waiting before the tablet was set up are not printed.
  expect(await printed(page)).toHaveLength(0);

  const placed = await placeOrderWith(order);
  await expect.poll(async () => (await printed(page)).length, { timeout: 15_000 }).toBe(1);

  const [receipt] = await printed(page);
  expect(receipt).toContain("Maple Street Grill");
  expect(receipt).toContain(`ORDER #${placed.order_number}`);
  expect(receipt).toContain("Customer: Renee Okonkwo"); // accents are made printer-safe
  expect(receipt).toContain("Phone: +15125550123");
  expect(receipt).toMatch(/2 x Bacon BBQ Burger\s+\$34\.98/);
  expect(receipt).toContain("    Add-ons: Extra bacon (+$1.50)");
  expect(receipt).toContain("Note: No pickles");
  expect(receipt).toMatch(/TOTAL\s+\$37\.87/); // 34.98 + 8.25% tax
  expect(receipt).toContain("PAY AT PICKUP");
  expect(receipt).not.toContain("REPRINT");
  await expect(page.getByTestId("print-agent-status")).toContainText(`Last printed: order #${placed.order_number}`);

  // The server was told, so the job is done and is not handed out again.
  await expect.poll(async () => (await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`)).map((j) => `${j.reason}:${j.status}`)).toEqual(["new_order:printed"]);
  await page.waitForTimeout(10_000);
  expect(await printed(page)).toHaveLength(1);

  // Staying in the same page session: the orders board shows the printer and prints a copy on demand.
  await page.getByRole("link", { name: "Orders" }).click();
  await expect(page.getByTestId("printer-status")).toHaveText("Printer ready");
  const row = page.getByTestId("order-row").filter({ hasText: "Renée Okonkwo" });
  await expect(row).toContainText("(512) 555-0123");
  await row.getByRole("button", { name: "Print receipt" }).click();
  await expect.poll(async () => (await printed(page)).length).toBe(2);
  const copy = (await printed(page))[1]!;
  expect(copy).toContain("** REPRINT **");
  expect(copy).toContain(`ORDER #${placed.order_number}`);
  expect(copy).toContain("Customer: Renee Okonkwo");
  // The copy went straight to this tablet's printer; no second job was queued.
  expect(await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`)).toHaveLength(1);
});

test("a printer that fails shows an error, costs one attempt, and the receipts print once it works again", async ({ page }) => {
  test.setTimeout(150_000);
  await fakeTabletApp(page);
  await signIn(page, "owner");
  await registerThisTablet(page);

  await page.evaluate(() => window.localStorage.setItem("fake:broken", "1"));
  const placed = await placeOrderWith(order);
  await placeOrderWith({ customer_name: "Second In Line", lines: [["Fried Pickles", 899, 1]] });

  const status = page.getByTestId("print-agent-status");
  await expect(status).toHaveAttribute("data-status", "error", { timeout: 15_000 });
  await expect(status).toContainText(`Order #${placed.order_number} didn't print: Printer is out of paper`);

  // Not lost: the server has it back in the queue with the failure recorded.
  await expect
    .poll(async () => {
      const [job] = await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`);
      return job && job.attempts >= 1 && job.status !== "printed" && job.last_error;
    })
    .toBe("Printer is out of paper");
  expect(await printed(page)).toHaveLength(0);

  // While the printer stays dead nothing more is tried: the receipt behind the failed one
  // loses no attempt, and the failed one loses no second.
  await page.waitForTimeout(20_000);
  await expect(status).toContainText("The printer isn't answering");
  const waiting = await mockGet<Job[]>("/print-jobs");
  expect(waiting.map((j) => j.attempts).sort()).toEqual([0, 1]);
  expect(waiting.every((j) => j.status !== "failed" && j.status !== "printed")).toBe(true);
  expect(await printed(page)).toHaveLength(0);

  await page.evaluate(() => window.localStorage.removeItem("fake:broken"));
  await expect.poll(async () => (await printed(page)).length, { timeout: 60_000 }).toBe(2);
  const receipts = (await printed(page)).join("\n");
  expect(receipts).toContain("Customer: Renee Okonkwo");
  expect(receipts).toContain("Customer: Second In Line");
  await expect(status).toHaveAttribute("data-status", "idle");
  await expect.poll(async () => (await mockGet<Job[]>("/print-jobs")).map((j) => j.status)).toEqual(["printed", "printed"]);
  // Each came out once, also after the server hands out anything it still thought was waiting.
  await mock("expire-claims");
  await page.waitForTimeout(6_000);
  expect(await printed(page)).toHaveLength(2);
});

test("a reload does not print a finished job again, and a removed station stops printing", async ({ page }) => {
  await fakeTabletApp(page);
  await signIn(page, "owner");
  await registerThisTablet(page);
  await placeOrderWith(order);
  await expect.poll(async () => (await printed(page)).length, { timeout: 15_000 }).toBe(1);
  await expect.poll(async () => (await mockGet<Job[]>("/print-jobs"))[0]?.status).toBe("printed");

  // The station and the chosen printer are remembered on the device.
  await page.reload();
  await expect(page.getByTestId("print-station")).toContainText("This tablet");
  await expect(page.getByTestId("printer-state")).toHaveText("Connected");
  await page.waitForTimeout(6_000);
  expect(await printed(page)).toHaveLength(0);

  // Switching the station off, renaming it and removing it.
  const station = page.getByTestId("print-station");
  await station.getByRole("button", { name: "Rename Kitchen tablet" }).click();
  await page.getByRole("dialog").getByLabel("Station name").fill("Pass window");
  await page.getByRole("dialog").getByRole("button", { name: "Save name" }).click();
  await expect(station).toContainText("Pass window");
  await station.getByRole("switch", { name: "Pass window switched on" }).click();
  await expect(page.getByTestId("print-agent-status")).toContainText("switched off");

  await station.getByRole("button", { name: "Remove Pass window" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove station" }).click();
  await expect(page.getByTestId("print-station")).toHaveCount(0);
  await expect(page.getByText("No print stations yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Use this tablet to print new orders" })).toBeVisible();
  expect(await mockGet<unknown[]>("/print-stations")).toHaveLength(0);
});

test("without the tablet app, Print receipt goes to a kitchen printer that is running, else to the browser", async ({ page }) => {
  await page.addInitScript(() => {
    window.__browserPrints = [];
    window.print = () => void window.__browserPrints.push(document.querySelector(".print-receipt")?.textContent ?? "");
  });
  await signIn(page, "staff");
  const row = page.getByTestId("order-row").filter({ hasText: "Dana Whitfield" });

  // No print station anywhere: the receipt opens in the browser's print dialog.
  await row.getByRole("button", { name: "Print receipt" }).click();
  await expect.poll(() => page.evaluate(() => window.__browserPrints.length)).toBe(1);
  const paper = await page.evaluate(() => window.__browserPrints[0]!);
  expect(paper).toContain("Customer: Dana Whitfield");
  expect(paper).toContain("PAY AT PICKUP");
  // On screen the receipt block stays hidden.
  await expect(page.getByTestId("print-receipt")).toBeHidden();

  // A station whose tablet is not running gets nothing queued: the copy would print, unasked,
  // whenever that tablet came back.
  const created = await api("POST", "/print-stations", { name: "Kitchen tablet" });
  expect(created.status).toBe(201);
  const station = (await created.json()) as { id: string };
  await row.getByRole("button", { name: "Print receipt" }).click();
  await expect(page.getByText("The kitchen printer is offline. Printing from this device instead.")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__browserPrints.length)).toBe(2);
  expect(await mockGet<Job[]>("/print-jobs")).toHaveLength(0);

  // Once that tablet is asking for receipts, the copy is queued for it instead.
  expect((await api("POST", `/print-stations/${station.id}/claim`, {})).status).toBe(200);
  await row.getByRole("button", { name: "Print receipt" }).click();
  await expect(page.getByText("Sent to the kitchen printer")).toBeVisible();
  expect((await mockGet<Job[]>("/print-jobs")).map((j) => `${j.reason}:${j.status}`)).toEqual(["reprint:pending"]);
  expect(await page.evaluate(() => window.__browserPrints.length)).toBe(2);

  // A station that is switched off counts as no station.
  expect((await api("PATCH", `/print-stations/${station.id}`, { enabled: false })).status).toBe(200);
  await row.getByRole("button", { name: "Print receipt" }).click();
  await expect.poll(() => page.evaluate(() => window.__browserPrints.length)).toBe(3);
  expect(await mockGet<Job[]>("/print-jobs")).toHaveLength(1);
});

test("staff set up the tablet's printer and join a station, and the tablet lets go of a station removed elsewhere", async ({ page }) => {
  expect((await api("POST", "/print-stations", { name: "Kitchen tablet" })).status).toBe(201);
  await fakeTabletApp(page);
  await signIn(page, "staff");

  // The device half of the Printing page is open to staff; managing stations is not shown.
  await page.getByRole("link", { name: "Printing" }).first().click();
  await expect(page.getByRole("heading", { name: "Printing" })).toBeVisible();
  await expect(page.getByText("Every tablet that prints this restaurant's orders.")).toHaveCount(0);
  await expect(page.getByTestId("print-station")).toHaveCount(0);
  await page.getByLabel("Printer", { exact: true }).selectOption({ label: "Kitchen Printer" });
  await expect(page.getByTestId("printer-state")).toHaveText("Connected");
  const pick = page.getByLabel("Print station", { exact: true });
  await expect(pick).toHaveValue(/.+/);
  await expect(pick.locator("option")).toHaveText(["Kitchen tablet"]); // no "New station" for staff
  await expect(page.getByLabel("Station name")).toHaveCount(0);
  await page.getByRole("button", { name: "Use this tablet to print new orders" }).click();
  await expect(page.getByTestId("print-agent-status")).toContainText("Waiting for orders");
  await expect(page.getByRole("switch")).toHaveCount(0);
  await page.getByRole("button", { name: "Print test receipt" }).click();
  await expect(page.getByText("Test receipt printed")).toBeVisible();

  // It prints new orders like any station.
  await placeOrderWith(order);
  await expect.poll(async () => (await printed(page)).filter((r) => r.includes("Renee Okonkwo")).length, { timeout: 15_000 }).toBe(1);

  // The owner removes the station on another device. The server answers the next claim with
  // PRINT_STATION_NOT_FOUND and the tablet stops asking, wherever it is in the dashboard.
  await page.getByRole("link", { name: "Orders" }).first().click();
  const indicator = page.getByTestId("printer-status");
  await expect(indicator).toHaveText("Printer ready");
  await expect(indicator).toHaveAttribute("href", "/printing");
  const [station] = await mockGet<{ id: string }[]>("/print-stations");
  expect((await api("DELETE", `/print-stations/${station!.id}`)).status).toBe(204);
  await expect(page.getByText("This tablet's print station was removed.")).toBeVisible({ timeout: 15_000 });
  await expect(indicator).toHaveCount(0);
  expect(await page.evaluate(() => window.localStorage.getItem("pingora:print-station"))).toBe("{}");
});

test("staff cannot create, change or remove print stations, even from a page that still shows the controls", async ({ page, browser }) => {
  // No tablet set up yet: staff are told to ask the owner, and are offered nothing to create.
  const staffContext = await browser.newContext();
  const staff = await staffContext.newPage();
  await fakeTabletApp(staff);
  await signIn(staff, "staff");
  await staff.goto("/printing");
  await expect(staff.getByText("Ask the owner to sign in on this tablet and set it up.")).toBeVisible();
  await expect(staff.getByRole("button", { name: "Use this tablet to print new orders" })).toHaveCount(0);
  await staffContext.close();

  // An owner's page keeps its controls when the account is made staff meanwhile. Each of the
  // three managing actions must then refuse on the server.
  await fakeTabletApp(page);
  await signIn(page, "owner");
  await registerThisTablet(page);
  // Everything an owner can change; when the tablet last asked for receipts is left out.
  const stations = async () => (await mockGet<{ last_seen_at: unknown }[]>("/print-stations")).map(({ last_seen_at: _seen, ...rest }) => rest);
  const before = await stations();
  expect(before).toHaveLength(1);

  const usersFile = ".data/e2e-users.json";
  const original = readFileSync(usersFile, "utf8");
  try {
    const users = JSON.parse(original) as { email: string; role: string }[];
    writeFileSync(usersFile, JSON.stringify(users.map((u) => (u.email === USERS.owner ? { ...u, role: "staff" } : u)), null, 2));
    const refused = "Only the restaurant owner can change print stations.";
    const station = page.getByTestId("print-station");
    const dialog = page.getByRole("dialog");

    // update
    await station.getByRole("button", { name: "Rename Kitchen tablet" }).click();
    await dialog.getByLabel("Station name").fill("Mine now");
    await dialog.getByRole("button", { name: "Save name" }).click();
    await expect(dialog.getByText(refused)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // delete
    await station.getByRole("button", { name: "Remove Kitchen tablet" }).click();
    await dialog.getByRole("button", { name: "Remove station" }).click();
    await expect(dialog.getByText(refused)).toBeVisible();
    await dialog.getByRole("button", { name: "Keep station" }).click();

    // create
    await page.getByRole("button", { name: "Stop printing on this tablet" }).click();
    await page.getByLabel("Station name").fill("Second station");
    await page.getByRole("button", { name: "Use this tablet to print new orders" }).click();
    await expect(page.getByText(refused)).toBeVisible();

    expect(await stations()).toEqual(before);
  } finally {
    writeFileSync(usersFile, original);
  }
});

test("a receipt that printed is not printed again when the server never heard, even after a reload", async ({ page }) => {
  test.setTimeout(90_000);
  await fakeTabletApp(page);
  await signIn(page, "owner");
  await registerThisTablet(page);

  // The connection drops right after the paper comes out: every report fails.
  await mock("fail-results", { count: 1000 });
  const placed = await placeOrderWith(order);
  await expect.poll(async () => (await printed(page)).length, { timeout: 15_000 }).toBe(1);
  const jobs = await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`);
  expect(jobs.map((j) => j.status)).toEqual(["claimed"]);
  expect(await page.evaluate(() => window.localStorage.getItem("pingora:print-unreported"))).toContain(jobs[0]!.id);

  // The server gives the job out again after its claim runs out. Same page: no second print.
  await mock("expire-claims");
  await page.waitForTimeout(9_000);
  expect(await printed(page)).toHaveLength(1);

  // The app restarts (the fake printer's paper count starts again at zero) and the job is
  // handed out once more. It is remembered on the device, so it still does not print.
  await page.reload();
  await expect(page.getByTestId("print-agent-status")).toBeVisible();
  await mock("expire-claims");
  await page.waitForTimeout(9_000);
  expect(await printed(page)).toHaveLength(0);
  expect((await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`))[0]).toMatchObject({ status: "claimed", attempts: 0 });

  // Back online: only the report is sent, and the note on the device is cleared.
  await mock("fail-results", { count: 0 });
  await expect.poll(async () => (await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`))[0]?.status, { timeout: 15_000 }).toBe("printed");
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("pingora:print-unreported"))).toBe("{}");
  expect(await printed(page)).toHaveLength(0);
});

test("a tablet app that answers late does not make the receipt print twice", async ({ page }) => {
  test.setTimeout(150_000);
  await fakeTabletApp(page);
  await signIn(page, "owner");
  await registerThisTablet(page);

  await page.evaluate(() => window.localStorage.setItem("fake:silent", "1"));
  const placed = await placeOrderWith(order);
  const status = page.getByTestId("print-agent-status");
  await expect(status).toContainText(`Order #${placed.order_number} didn't print: The printer didn't answer in time.`, { timeout: 70_000 });

  // Silence is not reported as a failure: the job stays claimed, so the server holds it back.
  expect((await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`))[0]).toMatchObject({ status: "claimed", attempts: 0 });

  // The receipt comes out after all. The late answer marks the job printed.
  await page.evaluate(() => {
    window.localStorage.removeItem("fake:silent");
    window.__answerSilent();
  });
  await expect.poll(async () => (await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`))[0]?.status).toBe("printed");
  expect(await printed(page)).toHaveLength(1);

  // The printer answers again, so the tablet goes back to work without printing it a second time.
  await expect(status).toHaveAttribute("data-status", "idle", { timeout: 30_000 });
  await mock("expire-claims");
  await page.waitForTimeout(6_000);
  expect(await printed(page)).toHaveLength(1);
});

test("when the server gives up on a receipt, a lasting notice offers to print it", async ({ page }) => {
  test.setTimeout(90_000);
  await fakeTabletApp(page);
  await signIn(page, "owner");
  await registerThisTablet(page);

  // The tablet is away while the order comes in; the job has already failed four times.
  await page.evaluate(() => window.localStorage.setItem("fake:broken", "1"));
  await page.goto("about:blank");
  const placed = await placeOrderWith(order);
  await mock("print-attempts", { attempts: 4 });

  await page.goto("/orders");
  const notice = page.getByRole("listitem").filter({ hasText: `The receipt for order #${placed.order_number} didn't print.` });
  await expect(notice).toBeVisible({ timeout: 20_000 });
  expect((await mockGet<Job[]>(`/print-jobs?order_id=${placed.id}`))[0]).toMatchObject({ status: "failed", attempts: 5 });
  // It does not go away on its own.
  await page.waitForTimeout(8_000);
  await expect(notice).toBeVisible();

  await page.evaluate(() => window.localStorage.removeItem("fake:broken"));
  await notice.getByRole("button", { name: "Print receipt" }).click();
  await expect.poll(async () => (await printed(page)).length).toBe(1);
  expect((await printed(page))[0]).toContain(`ORDER #${placed.order_number}`);
});

test("outside the tablet app the Printing page says where printing works", async ({ page }) => {
  await signIn(page, "owner");
  await page.getByRole("link", { name: "Printing" }).click();
  await expect(page.getByText("Open the dashboard in the Pingora tablet app to print over Bluetooth.")).toBeVisible();
  await expect(page.getByText("No print stations yet")).toBeVisible();
});

for (const width of [390, 820]) {
  test(`the Printing page fits a ${width} px wide screen`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await fakeTabletApp(page);
    await signIn(page, "owner");
    await registerThisTablet(page);
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);

    // The orders board, with its printer indicator.
    await page.goto("/orders");
    await expect(page.getByTestId("order-row").first()).toBeVisible();
    await expect(page.getByTestId("printer-status")).toHaveText("Printer ready");
    expect(await overflow()).toBeLessThanOrEqual(0);

    // And the Printing page before the tablet is set up, where it shows the registration form.
    await page.goto("/printing");
    await page.getByRole("button", { name: "Stop printing on this tablet" }).click();
    await expect(page.getByLabel("Print station", { exact: true })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
  });
}
