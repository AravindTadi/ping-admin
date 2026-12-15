/**
 * A small ESC/POS builder for Bluetooth thermal receipt printers. No dependencies, and
 * nothing here touches the DOM, so it runs in the browser, on the server and in tests.
 *
 * Only commands every ESC/POS printer understands are used: no images, no code-page
 * switching. Text is reduced to printable ASCII instead (see `toPrinterText`).
 */

export type PaperWidthMm = 58 | 80;
export type Align = "left" | "center" | "right";

/** Characters per line in font A. */
export function lineWidth(paperWidthMm: PaperWidthMm): number {
  return paperWidthMm === 58 ? 32 : 48;
}

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const REPLACEMENTS: Record<string, string> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "′": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "″": '"',
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "–": "-",
  "—": "-",
  "―": "-",
  "−": "-",
  "…": "...",
  "•": "*",
  "·": "*",
  "×": "x",
  "ß": "ss",
  "æ": "ae",
  "Æ": "AE",
  "ø": "o",
  "Ø": "O",
  "œ": "oe",
  "Œ": "OE",
  "ł": "l",
  "Ł": "L",
  " ": " ",
  " ": " ",
  " ": " ",
};

/**
 * Makes text safe for a printer that is still on its default code page (437): accents are
 * stripped, typographic quotes and dashes become their ASCII look-alikes, and anything else
 * outside printable ASCII becomes "?" rather than a random glyph.
 */
export function toPrinterText(text: string): string {
  let out = "";
  // Single spaces are kept as they are: padded columns rely on them.
  for (const char of text.replace(/[\t\r\n\f\v]+/g, " ")) {
    const mapped = REPLACEMENTS[char] ?? char.normalize("NFKD").replace(/[̀-ͯ]/g, "");
    for (const c of mapped) {
      const code = c.charCodeAt(0);
      out += code >= 0x20 && code <= 0x7e ? c : REPLACEMENTS[c] ?? "?";
    }
  }
  return out;
}

/** Breaks text into lines of at most `width` characters, at spaces where it can. */
export function wrapText(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (let word of toPrinterText(text).trim().split(" ")) {
    if (!word) continue;
    // A single word longer than the line is cut rather than allowed to overflow.
    while (word.length > width) {
      if (line) {
        lines.push(line);
        line = "";
      }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!word) continue;
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/**
 * "left ......... right" on one line of exactly `width` characters. A left side that does not
 * fit is wrapped; the right side stays on the first line, so prices line up down the receipt.
 */
export function twoColumns(left: string, right: string, width: number): string[] {
  const r = toPrinterText(right).trim().slice(0, width);
  if (!r) return wrapText(left, width);
  const room = Math.max(1, width - r.length - 1);
  const [first = "", ...rest] = wrapText(left, room);
  return [first.padEnd(width - r.length) + r, ...rest];
}

export class EscPosBuilder {
  private readonly out: number[] = [];
  readonly width: number;

  constructor(paperWidthMm: PaperWidthMm = 80) {
    this.width = lineWidth(paperWidthMm);
  }

  /** ESC @: back to the printer's defaults, whatever the previous job left behind. */
  init(): this {
    this.out.push(ESC, 0x40);
    return this;
  }

  /** ESC a n */
  align(to: Align): this {
    this.out.push(ESC, 0x61, to === "center" ? 1 : to === "right" ? 2 : 0);
    return this;
  }

  /** ESC E n */
  bold(on: boolean): this {
    this.out.push(ESC, 0x45, on ? 1 : 0);
    return this;
  }

  /** GS ! n: double width and/or double height. Double width halves the characters per line. */
  size(doubleWidth: boolean, doubleHeight: boolean): this {
    this.out.push(GS, 0x21, (doubleWidth ? 0x10 : 0) | (doubleHeight ? 0x01 : 0));
    return this;
  }

  /** Text without a line break. */
  text(text: string): this {
    for (const c of toPrinterText(text)) this.out.push(c.charCodeAt(0));
    return this;
  }

  /** One line of text followed by a line feed. */
  line(text = ""): this {
    this.text(text);
    this.out.push(LF);
    return this;
  }

  feed(lines = 1): this {
    for (let i = 0; i < lines; i++) this.out.push(LF);
    return this;
  }

  rule(char = "-"): this {
    return this.line(char.repeat(this.width));
  }

  /** A two-column row padded to the line width. */
  row(left: string, right: string): this {
    for (const l of twoColumns(left, right, this.width)) this.line(l);
    return this;
  }

  /** Word-wrapped text; continuation lines get the same indent. */
  wrapped(text: string, indent = 0): this {
    const pad = " ".repeat(indent);
    for (const l of wrapText(text, this.width - indent)) this.line(pad + l);
    return this;
  }

  /** Feeds the paper past the cutter, then GS V 66 3 (partial cut). */
  cut(): this {
    this.out.push(GS, 0x56, 66, 3);
    return this;
  }

  bytes(): Uint8Array {
    return Uint8Array.from(this.out);
  }
}

/**
 * The printable text inside ESC/POS bytes produced by this builder, one string per line.
 * For tests and debugging; it only knows the commands the builder emits.
 */
export function escPosToText(bytes: Uint8Array): string[] {
  const lines: string[] = [];
  let line = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b === ESC) i += bytes[i + 1] === 0x40 ? 1 : 2;
    else if (b === GS) i += bytes[i + 1] === 0x56 ? 3 : 2;
    else if (b === LF) {
      lines.push(line);
      line = "";
    } else line += String.fromCharCode(b);
  }
  if (line) lines.push(line);
  return lines;
}
