import type { Receipt } from "@/lib/api/schemas";
import { minorUnitDigits } from "@/lib/format";
import { type Align, EscPosBuilder, lineWidth, type PaperWidthMm, toPrinterText, twoColumns, wrapText } from "./escpos";

export interface ReceiptOptions {
  paperWidthMm: PaperWidthMm;
}

/**
 * One printed line. `large` is double width and height, so it holds half as many characters;
 * `tall` is double height only and keeps the full line width.
 */
export interface ReceiptLine {
  text: string;
  align: Align;
  bold: boolean;
  size: "normal" | "tall" | "large";
}

/**
 * Money for the printer: ASCII only, so "$" for dollars and the ISO code for everything else
 * ("EUR 12.00"). Intl's symbols (€, £, narrow spaces) are not in the printer's default code page.
 */
export function printMoney(minor: number, currency: string): string {
  const digits = minorUnitDigits(currency);
  const amount = (Math.abs(minor) / 10 ** digits).toFixed(digits);
  const sign = minor < 0 ? "-" : "";
  return currency.toUpperCase() === "USD" ? `${sign}$${amount}` : `${sign}${toPrinterText(currency.toUpperCase())} ${amount}`;
}

/** The receipt as a list of lines, shared by the printer bytes, the text view and the browser print-out. */
export function receiptLines(receipt: Receipt, opts: ReceiptOptions): ReceiptLine[] {
  const width = lineWidth(opts.paperWidthMm);
  const half = Math.floor(width / 2);
  const money = (minor: number) => printMoney(minor, receipt.currency);
  const lines: ReceiptLine[] = [];

  const add = (text: string, style: Partial<Omit<ReceiptLine, "text">> = {}) =>
    lines.push({ text, align: "left", bold: false, size: "normal", ...style });
  const centered = (text: string, style: Partial<Omit<ReceiptLine, "text" | "align">> = {}) => {
    for (const l of wrapText(text, style.size === "large" ? half : width)) add(l, { ...style, align: "center" });
  };
  const wrapped = (text: string, indent = 0, style: Partial<Omit<ReceiptLine, "text">> = {}) => {
    for (const l of wrapText(text, width - indent)) add(" ".repeat(indent) + l, style);
  };
  const row = (left: string, right: string, style: Partial<Omit<ReceiptLine, "text">> = {}) => {
    for (const l of twoColumns(left, right, width)) add(l, style);
  };
  const rule = (char = "-") => add(char.repeat(width));

  centered(receipt.restaurant.name, { bold: true, size: "large" });
  if (receipt.restaurant.address) centered(receipt.restaurant.address);
  if (receipt.restaurant.phone) centered(receipt.restaurant.phone);
  rule();

  centered(`ORDER #${receipt.order_number}`, { bold: true, size: "large" });
  if (receipt.is_reprint) centered("** REPRINT **", { bold: true, size: "tall" });
  add("");
  wrapped(`Placed: ${receipt.placed_at_local}`);
  wrapped(`Pickup: ${receipt.pickup_at_local ?? "As soon as ready"}`, 0, { bold: true });
  wrapped(`Customer: ${receipt.customer_name?.trim() || "Guest"}`, 0, { bold: true });
  if (receipt.customer_phone) wrapped(`Phone: ${receipt.customer_phone}`);
  rule();

  for (const item of receipt.items) {
    row(`${item.quantity} x ${item.name}`, money(item.line_total_minor), { bold: true });
    for (const o of item.options) {
      const extra = o.price_delta_minor ? ` (${o.price_delta_minor > 0 ? "+" : ""}${money(o.price_delta_minor)})` : "";
      // The group is part of the meaning: "Spice level: Medium", "Remove: Onions".
      wrapped(`${o.group.trim() ? `${o.group.trim()}: ` : ""}${o.option}${extra}`, 4);
    }
    if (item.special_instructions?.trim()) wrapped(`Note: ${item.special_instructions}`, 4, { bold: true });
  }
  rule();

  if (receipt.notes?.trim()) {
    wrapped(`Order note: ${receipt.notes}`, 0, { bold: true });
    rule();
  }

  row("Subtotal", money(receipt.subtotal_minor));
  row("Tax", money(receipt.tax_minor));
  if (receipt.fees_minor > 0) row("Fees", money(receipt.fees_minor));
  row("TOTAL", money(receipt.total_minor), { bold: true, size: "tall" });
  rule("=");

  centered(receipt.payment_status === "paid" ? "PAID" : "PAY AT PICKUP - NOT PAID", { bold: true, size: "large" });
  rule("=");
  return lines;
}

/** The plain lines of the receipt, for tests and an on-screen preview. */
export function receiptToText(receipt: Receipt, opts: ReceiptOptions): string[] {
  return receiptLines(receipt, opts).map((l) => l.text);
}

/** ESC/POS bytes for one receipt: reset, the lines, a feed past the cutter and a partial cut. */
export function buildReceipt(receipt: Receipt, opts: ReceiptOptions): Uint8Array {
  const p = new EscPosBuilder(opts.paperWidthMm).init();
  let style: Omit<ReceiptLine, "text"> = { align: "left", bold: false, size: "normal" };
  for (const line of receiptLines(receipt, opts)) {
    if (line.align !== style.align) p.align(line.align);
    if (line.bold !== style.bold) p.bold(line.bold);
    if (line.size !== style.size) p.size(line.size === "large", line.size !== "normal");
    style = line;
    // Padding matters only inside a row; trailing spaces would just slow the print head.
    p.line(line.align === "left" ? line.text.trimEnd() : line.text);
  }
  return p.align("left").bold(false).size(false, false).feed(4).cut().bytes();
}

/** A made-up order for the "Print test receipt" button. */
export function sampleReceipt(restaurantName: string, placedAtLocal: string): Receipt {
  return {
    restaurant: { name: restaurantName, address: null, phone: null },
    order_id: "test",
    order_number: 0,
    placed_at: new Date().toISOString(),
    placed_at_local: placedAtLocal,
    pickup_at_local: null,
    fulfillment_type: "pickup",
    customer_name: "Test receipt",
    customer_phone: "+15125550100",
    items: [
      {
        quantity: 2,
        name: "Classic Cheeseburger",
        unit_price_minor: 1449,
        line_total_minor: 3098,
        options: [
          { group: "Doneness", option: "Medium", price_delta_minor: 0 },
          { group: "Extras", option: "Bacon", price_delta_minor: 100 },
        ],
        special_instructions: "No onions",
      },
      { quantity: 1, name: "Fried Pickles", unit_price_minor: 899, line_total_minor: 899, options: [], special_instructions: null },
    ],
    notes: "This is a test. If you can read it, the printer works.",
    currency: "USD",
    subtotal_minor: 3997,
    tax_minor: 330,
    fees_minor: 0,
    total_minor: 4327,
    payment_status: "unpaid",
    payment_method: "pay_at_pickup",
    is_reprint: false,
  };
}
