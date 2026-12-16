import { expect, test } from "@playwright/test";
import { restaurantBySlug, signIn, watchForMismatches } from "./fixtures";

const hhmm = (t: string) => t.slice(0, 5);

test("the owner changes one day's hours and the prep time; the backend stores them and a reload shows them", async ({ page }) => {
  const watch = watchForMismatches(page);
  const before = await restaurantBySlug();
  expect(before.hours.length).toBeGreaterThan(0);

  await signIn(page, "owner");
  await page.goto("/hours");
  await expect(page.getByRole("heading", { name: "Hours", exact: true })).toBeVisible();

  // The page starts from what the backend holds.
  await page.getByRole("radio", { name: "Each day" }).click();
  await expect(page.getByTestId("hours-row")).toHaveCount(7);
  const tuesday = before.hours.filter((h) => h.day_of_week === 1);
  expect(tuesday).toHaveLength(1);
  await expect(page.getByLabel("Tuesday opens")).toHaveValue(hhmm(tuesday[0]!.opens_at));
  await expect(page.getByLabel("Tuesday closes")).toHaveValue(hhmm(tuesday[0]!.closes_at));
  await expect(page.getByLabel("Prep time (minutes)")).toHaveValue(String(before.prep_time_minutes));

  // Tuesday gets a later opening and an earlier close; Wednesday gets a lunch and a dinner window.
  await page.getByLabel("Tuesday opens").fill("11:30");
  await page.getByLabel("Tuesday closes").fill("21:15");
  await page.getByTestId("hours-row").filter({ hasText: "Wednesday" }).getByRole("button", { name: /Add hours/ }).click();
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await page.getByLabel("Prep time (minutes)").fill("25");
  await page.getByLabel("Pickup window (minutes)").fill("30");
  await page.getByRole("button", { name: "Save hours" }).click();
  await expect(page.getByText("Hours saved")).toBeVisible();

  const after = await restaurantBySlug();
  const day = (d: number) =>
    after.hours
      .filter((h) => h.day_of_week === d)
      .map((h) => `${hhmm(h.opens_at)}-${hhmm(h.closes_at)}`)
      .sort();
  expect(day(1)).toEqual(["11:30-21:15"]);
  const wednesdayBefore = before.hours.filter((h) => h.day_of_week === 2).map((h) => `${hhmm(h.opens_at)}-${hhmm(h.closes_at)}`);
  expect(day(2)).toEqual([...wednesdayBefore, "17:00-22:00"].sort());
  // Every other day is exactly as it was.
  for (const d of [0, 3, 4, 5, 6]) {
    expect(day(d)).toEqual(before.hours.filter((h) => h.day_of_week === d).map((h) => `${hhmm(h.opens_at)}-${hhmm(h.closes_at)}`).sort());
  }
  expect(after.prep_time_minutes).toBe(25);
  expect(after.settings.pickup_window_minutes).toBe(30);
  // The rest of the settings document was not dropped by the save.
  for (const [key, value] of Object.entries(before.settings)) {
    if (key !== "pickup_window_minutes") expect(after.settings[key]).toEqual(value);
  }

  await page.reload();
  await expect(page.getByRole("radio", { name: "Each day" })).toBeChecked();
  await expect(page.getByLabel("Tuesday opens")).toHaveValue("11:30");
  await expect(page.getByLabel("Tuesday closes")).toHaveValue("21:15");
  await expect(page.getByLabel("Wednesday opens")).toHaveCount(2);
  await expect(page.getByLabel("Prep time (minutes)")).toHaveValue("25");
  await expect(page.getByLabel("Pickup window (minutes)")).toHaveValue("30");

  // Closing a day removes its rows on the backend.
  await page.getByRole("switch", { name: "Sunday open" }).click();
  await page.getByRole("button", { name: "Save hours" }).click();
  await expect(page.getByText("Hours saved")).toBeVisible();
  expect((await restaurantBySlug()).hours.filter((h) => h.day_of_week === 6)).toEqual([]);

  // Put the week back the way the seed had it, through the same form.
  await page.getByRole("switch", { name: "Sunday open" }).click();
  const sunday = before.hours.find((h) => h.day_of_week === 6)!;
  await page.getByLabel("Sunday opens").fill(hhmm(sunday.opens_at));
  await page.getByLabel("Sunday closes").fill(hhmm(sunday.closes_at));
  await page.getByLabel("Tuesday opens").fill(hhmm(tuesday[0]!.opens_at));
  await page.getByLabel("Tuesday closes").fill(hhmm(tuesday[0]!.closes_at));
  await page.getByTestId("hours-row").filter({ hasText: "Wednesday" }).getByRole("button", { name: "Remove these hours" }).last().click();
  await page.getByLabel("Prep time (minutes)").fill(String(before.prep_time_minutes));
  await page.getByRole("button", { name: "Save hours" }).click();
  await expect(page.getByText("Hours saved").last()).toBeVisible();
  await expect
    .poll(async () => {
      const r = await restaurantBySlug();
      return r.hours.map((h) => `${h.day_of_week} ${hhmm(h.opens_at)}-${hhmm(h.closes_at)}`).sort();
    })
    .toEqual(before.hours.map((h) => `${h.day_of_week} ${hhmm(h.opens_at)}-${hhmm(h.closes_at)}`).sort());
  watch.expectClean();
});
