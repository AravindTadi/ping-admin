/**
 * Typed access to `window.PingoraPrinter`, the object the Pingora tablet app (an Android
 * WebView) injects so the dashboard can reach a Bluetooth receipt printer.
 *
 * Every bridge method is synchronous and returns a string. Printing itself is asynchronous:
 * `print()` answers "queued" and the app later calls `window.__pingoraPrintResult(...)`.
 * Everything here is safe to import on the server, where there is simply no bridge.
 */
import { z } from "zod";

interface NativeBridge {
  appVersion(): string;
  listPrinters(): string;
  getStatus(): string;
  selectPrinter(address: string): string;
  requestPermissions(): string;
  print(base64Bytes: string, requestId: string): string;
}

interface NativePrintResult {
  requestId: string;
  ok: boolean;
  error?: string;
}

declare global {
  interface Window {
    PingoraPrinter?: NativeBridge;
    __pingoraPrintResult?: (result: NativePrintResult) => void;
  }
}

const PairedPrinter = z.object({ name: z.string(), address: z.string() });
export type PairedPrinter = z.infer<typeof PairedPrinter>;

const PrinterStatus = z.object({
  permission: z.boolean(),
  bluetoothOn: z.boolean(),
  address: z.string().nullable(),
  name: z.string().nullable(),
  connected: z.boolean(),
});
export type PrinterStatus = z.infer<typeof PrinterStatus>;

const SelectResult = z.object({ ok: z.boolean(), error: z.string().optional() });

// Long enough for a sleeping printer: a failed write on the old connection, then a fresh
// Bluetooth connect (about 10 seconds), then the receipt itself.
const PRINT_TIMEOUT_MS = 45_000;

/**
 * The tablet app stayed silent, which does not mean nothing printed. `late` settles if the
 * app answers after all: true when the bytes did reach the printer.
 */
export class PrintTimeoutError extends Error {
  constructor(readonly late: Promise<boolean>) {
    super("The printer didn't answer in time.");
    this.name = "PrintTimeoutError";
  }
}

function bridge(): NativeBridge | null {
  return typeof window === "undefined" ? null : (window.PingoraPrinter ?? null);
}

/** A bridge that throws or answers nonsense must not take the page down with it. */
function parse<S extends z.ZodType>(read: () => string, schema: S): z.infer<S> | null {
  try {
    const parsed = schema.safeParse(JSON.parse(read()));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function hasPrinterBridge(): boolean {
  return bridge() !== null;
}

/** Bluetooth devices paired with the tablet. Empty without the bridge or the permission. */
export function listPrinters(): PairedPrinter[] {
  const b = bridge();
  return b ? (parse(() => b.listPrinters(), z.array(PairedPrinter)) ?? []) : [];
}

export function getStatus(): PrinterStatus | null {
  const b = bridge();
  return b ? parse(() => b.getStatus(), PrinterStatus) : null;
}

/** Remembers the printer in the tablet app; it survives restarts. */
export function selectPrinter(address: string): { ok: boolean; error?: string } {
  const b = bridge();
  if (!b) return { ok: false, error: "Printing only works in the Pingora tablet app." };
  return parse(() => b.selectPrinter(address), SelectResult) ?? { ok: false, error: "The tablet app didn't answer." };
}

/** Shows Android's Bluetooth permission prompt if it is still needed. */
export function requestPermissions(): void {
  try {
    bridge()?.requestPermissions();
  } catch {
    // Nothing to do: the status check that follows shows the permission is still missing.
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

const waiting = new Map<string, { resolve(): void; reject(err: Error): void; timer: ReturnType<typeof setTimeout> }>();
/** Requests that timed out, kept so a late answer still reaches whoever asked. */
const timedOut = new Map<string, (ok: boolean) => void>();
const MAX_TIMED_OUT = 50;
let counter = 0;
let queue: Promise<unknown> = Promise.resolve();

function settle(result: NativePrintResult) {
  const late = timedOut.get(result?.requestId);
  if (late) {
    timedOut.delete(result.requestId);
    return late(Boolean(result.ok));
  }
  const entry = waiting.get(result?.requestId);
  if (!entry) return;
  waiting.delete(result.requestId);
  clearTimeout(entry.timer);
  if (result.ok) entry.resolve();
  else entry.reject(new Error(result.error || "The printer didn't print."));
}

function send(b: NativeBridge, bytes: Uint8Array): Promise<void> {
  window.__pingoraPrintResult = settle;
  const requestId = `${Date.now().toString(36)}-${(counter++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(requestId);
      const late = new Promise<boolean>((answer) => timedOut.set(requestId, answer));
      // An app that never answers must not make this list grow for ever.
      if (timedOut.size > MAX_TIMED_OUT) timedOut.delete(timedOut.keys().next().value as string);
      reject(new PrintTimeoutError(late));
    }, PRINT_TIMEOUT_MS);
    waiting.set(requestId, { resolve, reject, timer });
    try {
      b.print(toBase64(bytes), requestId);
    } catch {
      waiting.delete(requestId);
      clearTimeout(timer);
      reject(new Error("The tablet app couldn't start printing."));
    }
  });
}

/**
 * Sends raw bytes to the selected printer. Resolves once the tablet app says they were
 * written, rejects with its error, and rejects with a PrintTimeoutError after 45 seconds of
 * silence. The app prints one request at a time, so requests are handed over one by one:
 * the clock of each starts when it is sent, not while it waits behind another.
 */
export function printBytes(bytes: Uint8Array): Promise<void> {
  const b = bridge();
  if (!b) return Promise.reject(new Error("Printing only works in the Pingora tablet app."));
  const run = queue.then(() => send(b, bytes));
  queue = run.catch(() => undefined);
  return run;
}
