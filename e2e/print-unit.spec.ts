import { expect, test } from "@playwright/test";
import type { Receipt } from "../src/lib/api/schemas";
import { EscPosBuilder, escPosToText, toPrinterText, twoColumns, wrapText } from "../src/lib/print/escpos";
import { buildReceipt, printMoney, receiptLines, receiptToText } from "../src/lib/print/receipt";

// No browser here: these run the receipt code directly.

const receipt: Receipt = {
  restaurant: { name: "Maple Street Grill & Bar of Austin", address: "2208 Maple Street, Austin, TX", phone: "+1 512-555-0142" },
  order_id: "5b0f6d3e-8f0a-4d0c-9a51-0a8d0f3c1b11",
  order_number: 42,
  placed_at: "2026-12-09T00:05:00Z",
  placed_at_local: "Dec 9, 6:05 PM",
  pickup_at_local: "Dec 9, 6:25 PM",
  fulfillment_type: "pickup",
  customer_name: "Zoë Müller-Åkesson",
  customer_phone: "+15125550123",
  items: [
    {
      quantity: 2,
      name: "Classic Cheeseburger with a very long descriptive name that cannot fit on one line",
      unit_price_minor: 1549,
      line_total_minor: 3098,
      options: [
        { group: "Doneness", option: "Medium", price_delta_minor: 0 },
        { group: "Extras", option: "Bacon", price_delta_minor: 100 },
      ],
      special_instructions: "No onions — “extra” crispy… please 🙂",
    },
    { quantity: 1, name: "Jalapeño Poppers", unit_price_minor: 899, line_total_minor: 899, options: [], special_instructions: null },
  ],
  notes: "Allergic to sesame. Supercalifragilisticexpialidocious-and-then-some-more-letters-without-a-space",
  currency: "USD",
  subtotal_minor: 3997,
  tax_minor: 330,
  fees_minor: 0,
  total_minor: 4327,
  payment_status: "unpaid",
  payment_method: "pay_at_pickup",
  is_reprint: false,
};

const startsWith = (bytes: Uint8Array, ...head: number[]) => head.every((b, i) => bytes[i] === b);
const endsWith = (bytes: Uint8Array, ...tail: number[]) => tail.every((b, i) => bytes[bytes.length - tail.length + i] === b);

for (const [paperWidthMm, width] of [
  [80, 48],
  [58, 32],
] as const) {
  test(`${paperWidthMm} mm: no line is wider than ${width} characters`, () => {
    const lines = receiptLines(receipt, { paperWidthMm });
    expect(lines.length).toBeGreaterThan(15);
    for (const line of lines) {
      // Double-width text takes two columns per character.
      expect(line.text.length, line.text).toBeLessThanOrEqual(line.size === "large" ? width / 2 : width);
    }
    // The bytes carry the same lines: nothing is added on the way to the printer.
    expect(escPosToText(buildReceipt(receipt, { paperWidthMm })).filter(Boolean)).toEqual(lines.map((l) => l.text.trimEnd()).filter(Boolean));

    // Amounts sit against the right edge.
    const total = lines.find((l) => l.text.startsWith("TOTAL"))!;
    expect(total.text).toHaveLength(width);
    expect(total.text.endsWith("$43.27")).toBe(true);
    expect(total).toMatchObject({ bold: true, size: "tall" });
  });
}

test("the receipt shows the order, the customer, every item with its options and notes, and the totals", () => {
  const text = receiptToText(receipt, { paperWidthMm: 80 }).join("\n");
  expect(text).toContain("ORDER #42");
  expect(text).toContain("Placed: Dec 9, 6:05 PM");
  expect(text).toContain("Pickup: Dec 9, 6:25 PM");
  expect(text).toContain("Customer: Zoe Muller-Akesson");
  expect(text).toContain("Phone: +15125550123");
  expect(text).toMatch(/2 x Classic Cheeseburger with a very long\s+\$30\.98/);
  expect(text).toContain("    Doneness: Medium");
  expect(text).toContain("    Extras: Bacon (+$1.00)");
  expect(text).toContain("    Note: No onions");
  expect(text).toMatch(/1 x Jalapeno Poppers\s+\$8\.99/);
  expect(text).toContain("Order note: Allergic to sesame.");
  expect(text).toMatch(/Subtotal\s+\$39\.97/);
  expect(text).toMatch(/Tax\s+\$3\.30/);
  expect(text).not.toContain("Fees");
  expect(text).not.toContain("REPRINT");

  const lines = receiptLines(receipt, { paperWidthMm: 80 });
  expect(lines[0]).toMatchObject({ text: "Maple Street Grill & Bar", align: "center", size: "large" });
  expect(lines.find((l) => l.text === "ORDER #42")).toMatchObject({ align: "center", size: "large", bold: true });
});

test("an option is printed with its group, which is what tells two options apart", () => {
  const item = {
    ...receipt.items[0]!,
    options: [
      { group: "Size", option: "Medium", price_delta_minor: 0 },
      { group: "Spice level", option: "Medium", price_delta_minor: 0 },
      { group: "Remove", option: "Onions", price_delta_minor: 0 },
      { group: " ", option: "Gift wrap", price_delta_minor: -50 },
    ],
  };
  for (const paperWidthMm of [80, 58] as const) {
    const lines = receiptToText({ ...receipt, items: [item] }, { paperWidthMm });
    expect(lines).toEqual(expect.arrayContaining(["    Size: Medium", "    Spice level: Medium", "    Remove: Onions", "    Gift wrap (-$0.50)"]));
    expect(lines.some((l) => l.startsWith("    + "))).toBe(false);
  }
});

test("fees appear only when there are any, and an order without a pickup time says so", () => {
  const withFees = receiptToText({ ...receipt, fees_minor: 150, pickup_at_local: null, customer_name: null, customer_phone: null }, { paperWidthMm: 80 }).join("\n");
  expect(withFees).toMatch(/Fees\s+\$1\.50/);
  expect(withFees).toContain("Pickup: As soon as ready");
  expect(withFees).toContain("Customer: Guest");
  expect(withFees).not.toContain("Phone:");
});

test("PAID and PAY AT PICKUP are told apart, and a copy is marked REPRINT", () => {
  const unpaid = receiptLines(receipt, { paperWidthMm: 80 });
  expect(unpaid.find((l) => l.text.includes("PAY AT PICKUP"))).toMatchObject({ text: "PAY AT PICKUP - NOT PAID", bold: true, size: "large", align: "center" });

  const paid = receiptLines({ ...receipt, payment_status: "paid" }, { paperWidthMm: 80 });
  expect(paid.some((l) => l.text.includes("PAY AT PICKUP"))).toBe(false);
  expect(paid.find((l) => l.text === "PAID")).toMatchObject({ bold: true, size: "large", align: "center" });

  // On narrow paper the long notice wraps instead of running off the edge.
  expect(receiptToText(receipt, { paperWidthMm: 58 })).toEqual(expect.arrayContaining(["PAY AT PICKUP -", "NOT PAID"]));

  const copy = receiptLines({ ...receipt, is_reprint: true }, { paperWidthMm: 80 });
  expect(copy.find((l) => l.text === "** REPRINT **")).toMatchObject({ bold: true, align: "center" });
});

test("text is made safe for the printer's default code page", () => {
  expect(toPrinterText("Crème brûlée — “très” bon… 5×")).toBe('Creme brulee - "tres" bon... 5x');
  expect(toPrinterText("Ærø Straße Łódź")).toBe("AEro Strasse Lodz");
  expect(toPrinterText("寿司 🙂")).toBe("?? ?");
  expect(toPrinterText("a\tb\nc")).toBe("a b c");

  for (const paperWidthMm of [80, 58] as const) {
    const bytes = buildReceipt(receipt, { paperWidthMm });
    const text = escPosToText(bytes).join("\n");
    expect(text).toMatch(/^[\x20-\x7e\n]*$/);
    expect(text).toContain('No onions - "extra"');
    // Outside the commands, every byte is printable ASCII or a line feed.
    expect([...bytes].every((b) => b <= 0x7e)).toBe(true);
  }
});

test("money is printed in ASCII", () => {
  expect(printMoney(1200, "USD")).toBe("$12.00");
  expect(printMoney(-150, "USD")).toBe("-$1.50");
  expect(printMoney(1250, "EUR")).toBe("EUR 12.50");
  expect(printMoney(500, "JPY")).toBe("JPY 500");
});

test("the bytes start with a printer reset and end with a feed and a partial cut", () => {
  for (const paperWidthMm of [80, 58] as const) {
    const bytes = buildReceipt(receipt, { paperWidthMm });
    expect(startsWith(bytes, 0x1b, 0x40)).toBe(true); // ESC @
    expect(endsWith(bytes, 0x0a, 0x0a, 0x0a, 0x0a, 0x1d, 0x56, 66, 3)).toBe(true); // feed, GS V 66 3
  }
});

test("the builder emits the standard commands", () => {
  const bytes = new EscPosBuilder(58).init().align("center").bold(true).size(true, true).line("Hi").size(false, true).align("left").bold(false).row("Tea", "$2.00").rule().feed(2).cut().bytes();
  expect([...bytes.slice(0, 14)]).toEqual([0x1b, 0x40, 0x1b, 0x61, 1, 0x1b, 0x45, 1, 0x1d, 0x21, 0x11, 0x48, 0x69, 0x0a]);
  expect([...bytes.slice(14, 17)]).toEqual([0x1d, 0x21, 0x01]);
  expect(escPosToText(bytes)).toEqual(["Hi", "Tea" + " ".repeat(24) + "$2.00", "-".repeat(32), "", ""]);
});

test("wrapping and columns keep to the width", () => {
  expect(wrapText("one two three four", 9)).toEqual(["one two", "three", "four"]);
  expect(wrapText("abcdefghijkl mn", 5)).toEqual(["abcde", "fghij", "kl mn"]);
  expect(wrapText("", 10)).toEqual([""]);
  expect(twoColumns("2 x Fries", "$4.00", 20)).toEqual(["2 x Fries      $4.00"]);
  expect(twoColumns("2 x A very long item name", "$4.00", 20)).toEqual(["2 x A very     $4.00", "long item name"]);
});
