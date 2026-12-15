"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { claimPrintJobs, reportPrintResult, reprintOrder } from "@/actions/printing";
import { type PrintJob, Receipt } from "@/lib/api/schemas";
import { bffGet } from "@/lib/client/fetch";
import { getStatus, hasPrinterBridge, printBytes, type PrinterStatus, PrintTimeoutError } from "./bridge";
import { EscPosBuilder, type PaperWidthMm } from "./escpos";
import { buildReceipt, receiptLines } from "./receipt";

/** What this device remembers about being a print station. Kept per restaurant. */
export interface LocalStation {
  stationId: string;
  name: string;
  paperWidthMm: PaperWidthMm;
}

export type PrintAgentStatus = "idle" | "printing" | "error";

interface PrintAgent {
  /** True inside the Pingora tablet app. Always false on the server and before hydration. */
  hasBridge: boolean;
  station: LocalStation | null;
  setStation(station: LocalStation | null): void;
  /** What the tablet app says about Bluetooth and the selected printer. */
  printer: PrinterStatus | null;
  refreshPrinter(): PrinterStatus | null;
  /** A printer is chosen and Bluetooth can be used, so a print can be attempted. */
  printerReady: boolean;
  printerConnected: boolean;
  status: PrintAgentStatus;
  lastError: string | null;
  lastPrintedOrderNumber: number | null;
  /** The "Print receipt" action: this tablet's printer, else the kitchen's, else the browser. */
  printOrder(order: { id: string; order_number: number }): Promise<void>;
}

const PrintAgentContext = createContext<PrintAgent | null>(null);

const STORAGE_KEY = "pingora:print-station";
const POLL_MS = 4_000;
const BACKOFF_MS = 15_000;
// A receipt that keeps failing on a printer that does answer is tried less and less often,
// so its 5 attempts span minutes, not seconds.
const MAX_BACKOFF_MS = 120_000;
const STATUS_MS = 5_000;

function readStations(): Record<string, LocalStation> {
  try {
    const all: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}");
    return all && typeof all === "object" ? (all as Record<string, LocalStation>) : {};
  } catch {
    return {};
  }
}

function readStation(restaurantId: string): LocalStation | null {
  const s = readStations()[restaurantId];
  if (!s || typeof s.stationId !== "string") return null;
  return { stationId: s.stationId, name: String(s.name ?? ""), paperWidthMm: s.paperWidthMm === 58 ? 58 : 80 };
}

function writeStation(restaurantId: string, station: LocalStation | null) {
  const all = readStations();
  if (station) all[restaurantId] = station;
  else delete all[restaurantId];
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: the station works until the page is closed.
  }
}

const UNREPORTED_KEY = "pingora:print-unreported";

interface Owner {
  restaurantId: string;
  stationId: string;
}

// Module-level on purpose: they must outlive the provider (which remounts when the tenant
// changes) for as long as the page is open, so a job is never put on paper twice here.
const printedJobs = new Set<string>();
/**
 * Printed, but the server has not heard yet: job id -> who printed it. Only the report is
 * retried. Also kept in localStorage, so a reload or an app restart in that gap does not
 * print the receipt again when the server hands the job out once more.
 */
const unreported = new Map<string, Owner>();
/** Orders that already came out of this tablet's printer, so a later copy says REPRINT. */
const printedOrders = new Set<string>();
/** Jobs the tablet app never answered for. The first time may still print; the second counts as failed. */
const silentJobs = new Set<string>();
/** Claimed but not tried because the printer stopped answering. Printed first once it is back. */
let held: { owner: Owner; job: PrintJob }[] = [];
/** Set by a failed print. Nothing is claimed until a probe shows the printer takes data again. */
let printerDown = false;
let printFailures = 0;
let busy = false;

// A printer reset: it reaches the printer like any print but puts nothing on paper.
const PROBE = new EscPosBuilder(80).init().bytes();

function readUnreported(): Record<string, Record<string, string>> {
  try {
    const all: unknown = JSON.parse(window.localStorage.getItem(UNREPORTED_KEY) ?? "{}");
    return all && typeof all === "object" ? (all as Record<string, Record<string, string>>) : {};
  } catch {
    return {};
  }
}

function loadUnreported(restaurantId: string) {
  const saved = readUnreported()[restaurantId];
  if (!saved || typeof saved !== "object") return;
  for (const [jobId, stationId] of Object.entries(saved)) {
    if (typeof stationId !== "string") continue;
    printedJobs.add(jobId);
    if (!unreported.has(jobId)) unreported.set(jobId, { restaurantId, stationId });
  }
}

function saveUnreported(restaurantId: string) {
  const all = readUnreported();
  const own: Record<string, string> = {};
  for (const [jobId, owner] of unreported) if (owner.restaurantId === restaurantId) own[jobId] = owner.stationId;
  if (Object.keys(own).length) all[restaurantId] = own;
  else delete all[restaurantId];
  try {
    window.localStorage.setItem(UNREPORTED_KEY, JSON.stringify(all));
  } catch {
    // Storage full or blocked: the job is still remembered until the page is closed.
  }
}

const isReady = (p: PrinterStatus | null) => Boolean(p && p.permission && p.bluetoothOn && p.address);

function notReadyMessage(p: PrinterStatus | null): string {
  if (!p) return "The tablet app isn't answering.";
  if (!p.permission) return "Allow Bluetooth on the Printing page.";
  if (!p.bluetoothOn) return "Bluetooth is off on this tablet.";
  return "Choose a printer on the Printing page.";
}

const CALL_TIMEOUT_MS = 30_000;

/** A request stuck on a dead connection must not stop the loop for good. */
function withTimeout<T>(call: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out")), CALL_TIMEOUT_MS);
    call.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

interface Reported {
  ok: boolean;
  /** The job or its station no longer exists, so there is nobody left to tell. */
  gone: boolean;
  job: PrintJob | null;
}

/** Server Actions reject when the network is down; the agent treats that like any failed call. */
async function report(owner: Owner, jobId: string, ok: boolean, error?: string): Promise<Reported> {
  try {
    const res = await withTimeout(reportPrintResult(owner.restaurantId, jobId, owner.stationId, ok, error));
    if (res.ok) return { ok: true, gone: false, job: res.data };
    return { ok: false, gone: res.error.code === "PRINT_JOB_NOT_FOUND" || res.error.code === "PRINT_STATION_NOT_FOUND", job: null };
  } catch {
    return { ok: false, gone: false, job: null };
  }
}

/** The receipt is on paper. Written down before the server is told, in case that never gets through. */
function markPrinted(owner: Owner, job: PrintJob) {
  printedJobs.add(job.id);
  printedOrders.add(job.order_id);
  unreported.set(job.id, owner);
  saveUnreported(owner.restaurantId);
}

async function reportPrinted(owner: Owner, jobId: string) {
  const sent = await report(owner, jobId, true);
  if (!sent.ok && !sent.gone) return;
  unreported.delete(jobId);
  saveUnreported(owner.restaurantId);
}

/**
 * Turns this device into a print station: claims the restaurant's waiting receipts, prints
 * them through the tablet app and tells the server how it went. Mounted once in the dashboard
 * layout, so printing carries on whichever page is open.
 */
export function PrintAgentProvider({ restaurantId, children }: { restaurantId: string; children: React.ReactNode }) {
  const [hasBridge, setHasBridge] = useState(false);
  const [station, setStationState] = useState<LocalStation | null>(null);
  const [printer, setPrinter] = useState<PrinterStatus | null>(null);
  const [status, setStatus] = useState<PrintAgentStatus>("idle");
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastPrintedOrderNumber, setLastPrinted] = useState<number | null>(null);
  const [browserReceipt, setBrowserReceipt] = useState<Receipt | null>(null);

  // Read after mount: neither the bridge nor localStorage exists while rendering on the server.
  useEffect(() => {
    setHasBridge(hasPrinterBridge());
    loadUnreported(restaurantId);
    setStationState(readStation(restaurantId));
  }, [restaurantId]);

  const setStation = useCallback(
    (next: LocalStation | null) => {
      writeStation(restaurantId, next);
      setStationState(next);
      if (!next) {
        setStatus("idle");
        setLastError(null);
      }
    },
    [restaurantId],
  );

  const refreshPrinter = useCallback(() => {
    const next = getStatus();
    setPrinter((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    return next;
  }, []);

  useEffect(() => {
    if (!hasBridge) return;
    refreshPrinter();
    const t = setInterval(refreshPrinter, STATUS_MS);
    return () => clearInterval(t);
  }, [hasBridge, refreshPrinter]);

  const stationId = station?.stationId ?? null;
  const paperWidthMm = station?.paperWidthMm ?? 80;
  const paper = useRef(paperWidthMm);
  paper.current = paperWidthMm;

  // The loop below starts before printOrder exists; the "Print receipt" action of a notice reads it from here.
  const printOrderRef = useRef<PrintAgent["printOrder"] | null>(null);

  useEffect(() => {
    if (!hasBridge || !stationId) return;
    const owner: Owner = { restaurantId, stationId };
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const fail = (message: string) => {
      if (stopped) return;
      setStatus("error");
      setLastError(message);
    };

    /** The server gave up on the job: say so until someone has dealt with it. */
    const gaveUp = (job: PrintJob) => {
      toast.error(`The receipt for order #${job.order_number} didn't print.`, {
        id: `print-failed-${job.id}`,
        description: "It won't be tried again on its own.",
        duration: Infinity,
        closeButton: true,
        action: { label: "Print receipt", onClick: () => void printOrderRef.current?.({ id: job.order_id, order_number: job.order_number }) },
      });
    };

    const reportFailed = async (job: PrintJob, message: string) => {
      const sent = await report(owner, job.id, false, message);
      if (sent.job?.status === "failed") gaveUp(job);
    };

    /** One round. Returns how long to wait before the next one. */
    const round = async (): Promise<number> => {
      // Telling the server about receipts already on paper needs no printer.
      for (const [jobId, printedBy] of unreported) {
        if (printedBy.restaurantId === restaurantId) await reportPrinted(printedBy, jobId);
      }

      // Without a usable printer nothing is claimed, so the receipts wait on the server
      // instead of using up their attempts.
      const current = refreshPrinter();
      if (!isReady(current)) return fail(notReadyMessage(current)), BACKOFF_MS;

      // The status cannot tell a printer that is switched off or out of range from one that is
      // merely idle. After a failed print, find out with a write that prints nothing.
      if (printerDown) {
        try {
          await printBytes(PROBE);
        } catch {
          return fail("The printer isn't answering. Check that it is switched on and close by."), BACKOFF_MS;
        }
        printerDown = false;
      }

      let claim: Awaited<ReturnType<typeof claimPrintJobs>>;
      try {
        claim = await withTimeout(claimPrintJobs(restaurantId, stationId));
      } catch {
        return fail("Can't reach Pingora. Receipts will print when the connection is back."), BACKOFF_MS;
      }
      if (!claim.ok) {
        if (claim.error.code === "PRINT_STATION_NOT_FOUND" && !stopped) {
          // The station was removed on another device; stop asking for its jobs.
          held = held.filter((h) => h.owner.stationId !== stationId);
          setStation(null);
          toast.error("This tablet's print station was removed. Set it up again on the Printing page.", { duration: Infinity, closeButton: true });
          return BACKOFF_MS;
        }
        return fail(claim.error.message), BACKOFF_MS;
      }

      // Jobs left over from a round the printer cut short go first; the server may hand them
      // out again in the meantime, so each job is taken once.
      const waiting = held.filter((h) => h.owner.stationId === stationId).map((h) => h.job);
      held = held.filter((h) => h.owner.stationId !== stationId);
      const jobs = [...waiting, ...claim.data.filter((j) => !waiting.some((w) => w.id === j.id))];

      for (const [index, job] of jobs.entries()) {
        if (printedJobs.has(job.id)) {
          // Already on paper; the server just hasn't heard. Never print it again.
          unreported.set(job.id, owner);
          await reportPrinted(owner, job.id);
          continue;
        }
        if (!job.receipt) {
          await reportFailed(job, "The job came without a receipt.");
          continue;
        }
        if (!stopped) setStatus("printing");
        try {
          await printBytes(buildReceipt(job.receipt, { paperWidthMm: paper.current }));
        } catch (err) {
          const message = (err as Error).message || "The printer didn't print.";
          fail(`Order #${job.order_number} didn't print: ${message}`);
          printerDown = true;
          printFailures += 1;
          // The jobs behind it are not tried on a printer that just failed, so they lose no attempt.
          held = [...held, ...jobs.slice(index + 1).map((j) => ({ owner, job: j }))];

          if (err instanceof PrintTimeoutError && !silentJobs.has(job.id)) {
            // Silence is not a failure: the receipt may still come out. The job stays claimed,
            // so the server holds it back for two minutes, and a late answer settles it.
            silentJobs.add(job.id);
            void err.late.then((printed) => {
              if (!printed) return reportFailed(job, "The printer didn't print.");
              markPrinted(owner, job);
              return reportPrinted(owner, job.id);
            });
          } else {
            // Back to the queue on the server, which hands it out again on a later round.
            await reportFailed(job, message);
          }
          return Math.min(BACKOFF_MS * 2 ** (printFailures - 1), MAX_BACKOFF_MS);
        }
        printFailures = 0;
        markPrinted(owner, job);
        if (!stopped) setLastPrinted(job.order_number);
        await reportPrinted(owner, job.id);
      }
      if (!stopped) {
        setStatus("idle");
        setLastError(null);
      }
      return POLL_MS;
    };

    const tick = async () => {
      let wait = POLL_MS;
      // One round at a time, even if this effect restarted while the last one was still running.
      if (!busy) {
        busy = true;
        try {
          wait = await round();
        } catch {
          wait = BACKOFF_MS;
          fail("Something went wrong while printing. Trying again.");
        } finally {
          busy = false;
        }
      }
      // No pause while the page is hidden: a kitchen tablet has to keep printing.
      if (!stopped) timer = setTimeout(tick, wait);
    };
    timer = setTimeout(tick, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [hasBridge, restaurantId, stationId, refreshPrinter, setStation]);

  // The browser fallback: the receipt is rendered into a print-only block, then the print dialog opens.
  useEffect(() => {
    if (!browserReceipt) return;
    const done = () => setBrowserReceipt(null);
    window.addEventListener("afterprint", done);
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [browserReceipt]);

  const printOrder = useCallback(
    async (order: { id: string; order_number: number }) => {
      const receiptUrl = `/api/bff/orders/${encodeURIComponent(order.id)}/receipt`;
      try {
        if (hasBridge && isReady(refreshPrinter())) {
          const receipt = await bffGet(receiptUrl, Receipt);
          const copy = receipt.is_reprint || printedOrders.has(order.id);
          await printBytes(buildReceipt({ ...receipt, is_reprint: copy }, { paperWidthMm: paper.current }));
          printedOrders.add(order.id);
          toast.success(`Printed order #${order.order_number}`);
          return;
        }
        const sent = await reprintOrder(order.id);
        if (sent.ok) return void toast.success("Sent to the kitchen printer");
        const offline = sent.error.code === "PRINT_STATION_OFFLINE";
        if (!offline && sent.error.code !== "NO_PRINT_STATION") return void toast.error(sent.error.message);
        // No kitchen printer is set up, or its tablet is off: fall back to whatever printer this browser has.
        const receipt = await bffGet(receiptUrl, Receipt);
        if (offline) toast.warning("The kitchen printer is offline. Printing from this device instead.");
        setBrowserReceipt(receipt);
      } catch (err) {
        toast.error(`Order #${order.order_number} didn't print: ${(err as Error).message || "try again."}`);
      }
    },
    [hasBridge, refreshPrinter],
  );
  printOrderRef.current = printOrder;

  const value = useMemo<PrintAgent>(
    () => ({
      hasBridge,
      station,
      setStation,
      printer,
      refreshPrinter,
      printerReady: isReady(printer),
      printerConnected: Boolean(printer?.connected),
      status,
      lastError,
      lastPrintedOrderNumber,
      printOrder,
    }),
    [hasBridge, station, setStation, printer, refreshPrinter, status, lastError, lastPrintedOrderNumber, printOrder],
  );

  return (
    <PrintAgentContext.Provider value={value}>
      {children}
      {browserReceipt ? createPortal(<BrowserReceipt receipt={browserReceipt} />, document.body) : null}
    </PrintAgentContext.Provider>
  );
}

export function usePrintAgent(): PrintAgent {
  const ctx = useContext(PrintAgentContext);
  if (!ctx) throw new Error("usePrintAgent must be used inside PrintAgentProvider");
  return ctx;
}

/**
 * Hidden on screen, the only thing on the page when printing (see `.print-receipt` in
 * globals.css). It uses the 32-character layout so the text is a readable size on 80 mm paper.
 */
function BrowserReceipt({ receipt }: { receipt: Receipt }) {
  return (
    <div className="print-receipt" data-testid="print-receipt" aria-hidden>
      {receiptLines(receipt, { paperWidthMm: 58 }).map((line, i) => (
        <div key={i} data-size={line.size} data-align={line.align} data-bold={line.bold || undefined}>
          {line.text || " "}
        </div>
      ))}
    </div>
  );
}
