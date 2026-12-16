import { expect, test, type Page } from "@playwright/test";
import { escPosToText } from "../src/lib/print/escpos";
import { backend, restaurantBySlug, BURGER_ORDER, getOrder, placeRealOrder, restaurantGet, signIn, watchForMismatches } from "./fixtures";

interface Job {
  id: string;
  order_id: string;
  station_id: string;
  reason: string;
  status: string;
  attempts: number;
  last_error: string | null;
}
interface Station {
  id: string;
  name: string;
  enabled: boolean;
  auto_print: boolean;
  paper_width_mm: number;
  last_seen_at: string | null;
}

declare global {
  interface Window {
    __prints: string[];
  }
}

/**
 * Stands in for the Pingora tablet app: a `window.PingoraPrinter` that records what it is asked
 * to print and answers the way the app does (the same fake e2e/printing.spec.ts uses).
 */
async function fakeTabletApp(page: Page) {
  await page.addInitScript(() => {
    const printer = { name: "Kitchen Printer", address: "00:11:22:33:44:55" };
    const selected = () => window.localStorage.getItem("fake:printer");
    window.__prints = [];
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
        const ok = window.localStorage.getItem("fake:broken") !== "1";
        if (ok) window.__prints.push(base64Bytes);
        setTimeout(() => window.__pingoraPrintResult?.({ requestId, ok, ...(ok ? {} : { error: "Printer is out of paper" }) }), 20);
        return "queued";
      },
    };
  });
}

const RESET = Buffer.from([0x1b, 0x40]).toString("base64");

/** Everything the fake printer has put on paper since the page loaded, one text per receipt. */
async function printed(page: Page): Promise<string[]> {
  const all = await page.evaluate(() => window.__prints);
  return all.filter((b64) => b64 !== RESET).map((b64) => escPosToText(Uint8Array.from(Buffer.from(b64, "base64"))).join("\n"));
}

const money = (minor: number) => `\\$${(minor / 100).toFixed(2).replace(".", "\\.")}`;
const jobsFor = (orderId: string) => restaurantGet<Job[]>(`/print-jobs?order_id=${orderId}`);

test("a tablet registers as a print station, a real order prints once with the real details, and copies are marked", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const watch = watchForMismatches(page);
  const stamp = Date.now() % 100000;
  const name = `Renée Okonkwo ${stamp}`;

  await fakeTabletApp(page);
  await signIn(page, "owner");

  // --- this tablet becomes a print station on the real backend ---------------------------------
  expect(await restaurantGet<Station[]>("/print-stations")).toEqual([]);
  await page.goto("/printing");
  await expect(page.getByRole("heading", { name: "Printing" })).toBeVisible();
  await page.getByLabel("Printer", { exact: true }).selectOption({ label: "Kitchen Printer" });
  await expect(page.getByTestId("printer-state")).toHaveText("Connected");
  await expect(page.getByLabel("Station name")).toHaveValue("Kitchen tablet");
  await page.getByRole("button", { name: "Use this tablet to print new orders" }).click();

  const stationRow = page.getByTestId("print-station").filter({ hasText: "Kitchen tablet" });
  await expect(stationRow).toContainText("This tablet");
  await expect(stationRow).toContainText("80 mm paper");
  await expect(page.getByTestId("print-agent-status")).toContainText("Waiting for orders");
  await expect(stationRow).toContainText("Online", { timeout: 20_000 });

  const stations = await restaurantGet<Station[]>("/print-stations");
  expect(stations).toHaveLength(1);
  expect(stations[0]).toMatchObject({ name: "Kitchen tablet", enabled: true, auto_print: true, paper_width_mm: 80 });
  expect(stations[0]!.last_seen_at, "the tablet has claimed at least once").toBeTruthy();
  const station = stations[0]!;
  expect(await printed(page)).toHaveLength(0);

  // --- a real order prints exactly once -----------------------------------------------------------
  const placed = placeRealOrder({ customer_name: name, wa_id: "15125550123", lines: BURGER_ORDER, notes: "Call on arrival" });
  const order = await getOrder(placed.id);
  await expect.poll(async () => (await printed(page)).length, { timeout: 20_000 }).toBe(1);

  const [receipt] = await printed(page);
  expect(receipt).toContain("Maple Street Grill");
  expect(receipt).toContain(`ORDER #${order.order_number}`);
  expect(receipt).toContain(`Customer: Renee Okonkwo ${stamp}`); // accents are made printer-safe
  expect(receipt).toContain("Phone: +15125550123");
  expect(receipt).toMatch(new RegExp(`2 x Bacon BBQ Burger\\s+${money(4098)}`));
  expect(receipt).toContain("    Doneness: Medium Rare");
  expect(receipt).toContain("    Side: Onion Rings (+$2.00)");
  expect(receipt).toContain("    Add-ons: Bacon (+$2.50)");
  expect(receipt).toContain("    Note: No pickles");
  expect(receipt).toMatch(new RegExp(`1 x Fresh Brewed Iced Tea\\s+${money(299)}`));
  expect(receipt).toContain("    Sweetened?: Unsweet");
  expect(receipt).toContain("Order note: Call on arrival");
  expect(receipt).toMatch(new RegExp(`Subtotal\\s+${money(order.subtotal_minor)}`, "i"));
  expect(receipt).toMatch(new RegExp(`TOTAL\\s+${money(order.total_minor)}`));
  expect(receipt).toContain("PAY AT PICKUP");
  expect(receipt).not.toContain("REPRINT");
  // Every line and option the backend stored is on the paper.
  for (const item of order.items) for (const o of item.options_snapshot) expect(receipt).toContain(`${o.group}: ${o.option}`);
  await expect(page.getByTestId("print-agent-status")).toContainText(`Last printed: order #${order.order_number}`);

  // The real backend heard that it printed, and does not hand it out again.
  await expect.poll(async () => (await jobsFor(placed.id)).map((j) => `${j.reason}:${j.status}:${j.attempts}`)).toEqual(["new_order:printed:0"]);
  expect((await jobsFor(placed.id))[0]!.station_id).toBe(station.id);
  await page.waitForTimeout(9_000); // two more claims
  expect(await printed(page)).toHaveLength(1);

  // --- Print receipt on the order row, on this tablet: a marked copy, no new job ------------------------
  await page.getByRole("link", { name: "Orders" }).first().click();
  await expect(page.getByTestId("printer-status")).toHaveText("Printer ready");
  const row = page.getByTestId("order-row").filter({ hasText: name });
  await row.getByRole("button", { name: "Print receipt" }).click();
  await expect.poll(async () => (await printed(page)).length).toBe(2);
  const copy = (await printed(page))[1]!;
  expect(copy).toContain("** REPRINT **");
  expect(copy).toContain(`ORDER #${order.order_number}`);
  expect(copy).toContain(`Customer: Renee Okonkwo ${stamp}`);
  expect(copy).toMatch(new RegExp(`TOTAL\\s+${money(order.total_minor)}`));
  expect(await jobsFor(placed.id)).toHaveLength(1);

  // --- Print receipt from a device without a printer: queued on the backend for the tablet ---------------
  const otherContext = await browser.newContext();
  const other = await otherContext.newPage();
  const otherWatch = watchForMismatches(other);
  await signIn(other, "staff");
  await other.getByTestId("order-row").filter({ hasText: name }).getByRole("button", { name: "Print receipt" }).click();
  await expect(other.getByText("Sent to the kitchen printer")).toBeVisible();
  await expect.poll(async () => (await printed(page)).length, { timeout: 20_000 }).toBe(3);
  expect((await printed(page))[2]).toContain("** REPRINT **");
  await expect
    .poll(async () => (await jobsFor(placed.id)).map((j) => `${j.reason}:${j.status}`).sort())
    .toEqual(["new_order:printed", "reprint:printed"]);
  otherWatch.expectClean();
  await otherContext.close();

  // --- switching the station off and removing it reaches the backend -----------------------------------
  await page.getByRole("link", { name: "Printing" }).first().click();
  await stationRow.getByRole("button", { name: "Rename Kitchen tablet" }).click();
  await page.getByRole("dialog").getByLabel("Station name").fill("Pass window");
  await page.getByRole("dialog").getByRole("button", { name: "Save name" }).click();
  await expect(page.getByTestId("print-station")).toContainText("Pass window");
  expect((await restaurantGet<Station[]>("/print-stations"))[0]!.name).toBe("Pass window");
  await page.getByTestId("print-station").getByRole("button", { name: "Rename Pass window" }).click();
  await page.getByRole("dialog").getByLabel("Station name").fill("Kitchen tablet");
  await page.getByRole("dialog").getByRole("button", { name: "Save name" }).click();
  await expect(stationRow).toBeVisible();

  await stationRow.getByRole("switch", { name: "Kitchen tablet switched on" }).click();
  await expect(page.getByTestId("print-agent-status")).toContainText("switched off");
  await expect.poll(async () => (await restaurantGet<Station[]>("/print-stations"))[0]?.enabled).toBe(false);

  // An order placed while it is off gets no job.
  const quiet = placeRealOrder({ customer_name: `No Print ${stamp}`, lines: [{ item_ref: "A04" }] });
  expect(await jobsFor(quiet.id)).toEqual([]);

  await stationRow.getByRole("button", { name: "Remove Kitchen tablet" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove station" }).click();
  await expect(page.getByTestId("print-station")).toHaveCount(0);
  await expect(page.getByText("No print stations yet")).toBeVisible();
  expect(await restaurantGet<Station[]>("/print-stations")).toEqual([]);
  expect(await printed(page)).toHaveLength(3);
  watch.expectClean();
});

test("with no print station, Print receipt opens the real order's receipt in the browser's print dialog", async ({ page }) => {
  const watch = watchForMismatches(page);
  const name = `Browser Print ${Date.now() % 100000}`;
  const placed = placeRealOrder({ customer_name: name, wa_id: "15125550177", lines: BURGER_ORDER });
  const order = await getOrder(placed.id);

  await page.addInitScript(() => {
    (window as unknown as { __browserPrints: string[] }).__browserPrints = [];
    window.print = () => void (window as unknown as { __browserPrints: string[] }).__browserPrints.push(document.querySelector(".print-receipt")?.textContent ?? "");
  });
  await signIn(page, "staff");
  await page.getByTestId("order-row").filter({ hasText: name }).getByRole("button", { name: "Print receipt" }).click();
  const prints = () => page.evaluate(() => (window as unknown as { __browserPrints: string[] }).__browserPrints);
  await expect.poll(async () => (await prints()).length).toBe(1);
  const paper = (await prints())[0]!;
  expect(paper).toContain(`ORDER #${order.order_number}`);
  expect(paper).toContain(`Customer: ${name}`);
  expect(paper).toContain("Phone: +15125550177");
  expect(paper).toContain("2 x Bacon BBQ Burger");
  expect(paper).toContain("Add-ons: Bacon (+$2.50)");
  expect(paper).toContain(`$${(order.total_minor / 100).toFixed(2)}`);
  expect(paper).toContain("PAY AT PICKUP");
  expect(paper).not.toContain("REPRINT");
  expect(await jobsFor(placed.id)).toEqual([]);
  watch.expectClean();
});

test("a failed print is recorded by the backend and retried, and a station removed elsewhere makes the tablet let go", async ({ page }) => {
  test.setTimeout(180_000);
  const watch = watchForMismatches(page);
  const stamp = Date.now() % 100000;
  await fakeTabletApp(page);
  await signIn(page, "owner");
  await page.goto("/printing");
  await page.getByLabel("Printer", { exact: true }).selectOption({ label: "Kitchen Printer" });
  await page.getByRole("button", { name: "Use this tablet to print new orders" }).click();
  await expect(page.getByTestId("print-agent-status")).toContainText("Waiting for orders");
  const [station] = await restaurantGet<Station[]>("/print-stations");
  expect(station).toBeTruthy();

  // --- the printer is out of paper ---------------------------------------------------------------
  await page.evaluate(() => window.localStorage.setItem("fake:broken", "1"));
  const placed = placeRealOrder({ customer_name: `Paper Jam ${stamp}`, lines: [{ item_ref: "A04" }] });
  const status = page.getByTestId("print-agent-status");
  await expect(status).toHaveAttribute("data-status", "error", { timeout: 20_000 });
  await expect(status).toContainText(`Order #${placed.order_number} didn't print: Printer is out of paper`);
  await expect
    .poll(async () => {
      const [job] = await jobsFor(placed.id);
      return job && `${job.status}:${job.attempts}:${job.last_error}`;
    })
    .toBe("pending:1:Printer is out of paper");
  expect(await printed(page)).toHaveLength(0);

  // --- paper is back: it prints, once, and the backend marks it printed -------------------------------
  await page.evaluate(() => window.localStorage.removeItem("fake:broken"));
  await expect.poll(async () => (await printed(page)).length, { timeout: 60_000 }).toBe(1);
  expect((await printed(page))[0]).toContain(`Customer: Paper Jam ${stamp}`);
  await expect.poll(async () => (await jobsFor(placed.id)).map((j) => `${j.status}:${j.attempts}`)).toEqual(["printed:1"]);
  await expect(status).toHaveAttribute("data-status", "idle", { timeout: 30_000 });

  // --- the owner removes the station on another device ---------------------------------------------------
  await page.getByRole("link", { name: "Orders" }).first().click();
  await expect(page.getByTestId("printer-status")).toHaveText("Printer ready");
  const restaurant = await restaurantBySlug();
  expect((await backend("DELETE", `/v1/restaurants/${restaurant.id}/print-stations/${station!.id}`)).status).toBe(204);
  await expect(page.getByText("This tablet's print station was removed.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("printer-status")).toHaveCount(0);
  expect(await restaurantGet<Station[]>("/print-stations")).toEqual([]);
  // Removing a station takes its jobs with it.
  expect(await jobsFor(placed.id)).toEqual([]);
  // The removed-station answers are expected 404s inside server actions, not BFF errors.
  watch.expectClean();
});
