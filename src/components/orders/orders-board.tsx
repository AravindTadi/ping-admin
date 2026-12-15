"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bell, BellOff, Inbox, ListFilter, Printer, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Card, EmptyState, ErrorNote, Kbd, Skeleton } from "@/components/ui/misc";
import type { Order, OrderStatus } from "@/lib/api/schemas";
import { formatTime } from "@/lib/format";
import { useLiveOrders, useOrderTransition } from "@/lib/orders/live";
import { ACTIVE_STATUSES, canTransition, sortForKitchen } from "@/lib/orders/status";
import { usePrintAgent } from "@/lib/print/agent";
import { useTenant } from "@/lib/tenant/context";
import { cn } from "@/lib/utils";
import { ORDER_GRID, OrderRow } from "./order-row";
import { RejectDialog } from "./reject-dialog";

const FILTERS = [
  { id: "active", label: "Active", match: (s: OrderStatus) => ACTIVE_STATUSES.includes(s) },
  { id: "new", label: "New", match: (s: OrderStatus) => s === "placed" },
  { id: "kitchen", label: "In kitchen", match: (s: OrderStatus) => s === "confirmed" || s === "preparing" },
  { id: "ready", label: "Ready", match: (s: OrderStatus) => s === "ready" },
  { id: "done", label: "Done today", match: (s: OrderStatus) => !ACTIVE_STATUSES.includes(s) },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

const ETA_CHOICES = [5, 10, 15, 20, 25, 30, 40, 50, 60, 90];

export function OrdersBoard() {
  const { restaurant, locale } = useTenant();
  const live = useLiveOrders();
  const transition = useOrderTransition(restaurant.id);

  const [filter, setFilter] = useState<FilterId>("active");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Order | null>(null);
  const [eta, setEta] = useState(restaurant.prep_time_minutes);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const sorted = useMemo(() => sortForKitchen(live.orders), [live.orders]);
  const visible = useMemo(() => {
    const match = FILTERS.find((f) => f.id === filter)!.match;
    return sorted.filter((o) => match(o.status));
  }, [sorted, filter]);
  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.id, sorted.filter((o) => f.match(o.status)).length])) as Record<FilterId, number>,
    [sorted],
  );

  // Keep a selection whenever there is something to select, so the keyboard always has a target.
  const selected = visible.find((o) => o.id === selectedId) ?? visible[0] ?? null;

  // Tab title carries the count for kitchen screens showing several tabs.
  useEffect(() => {
    document.title = `${live.newCount ? `(${live.newCount}) ` : ""}Orders · ${restaurant.name}`;
  }, [live.newCount, restaurant.name]);

  const act = useCallback(
    (order: Order, to: OrderStatus) => {
      if (!canTransition(order.status, to)) return;
      if (to === "rejected") return setRejecting(order);
      transition.mutate({ order, to, etaMinutes: to === "confirmed" ? eta : undefined });
    },
    [transition, eta],
  );

  const move = useCallback(
    (step: 1 | -1) => {
      if (!visible.length) return;
      const at = selected ? visible.findIndex((o) => o.id === selected.id) : -1;
      const next = visible[(at + step + visible.length) % visible.length]!;
      setSelectedId(next.id);
      document.getElementById(`order-${next.id}`)?.scrollIntoView({ block: "nearest" });
    },
    [visible, selected],
  );

  // Latest handlers in a ref so the key listener is attached once.
  const keys = useRef({ act, move, selected });
  keys.current = { act, move, selected };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      const { act, move, selected } = keys.current;
      const key = e.key.toLowerCase();
      if (key === "n" || key === "arrowdown" || key === "j") move(1);
      else if (key === "arrowup" || key === "k") move(-1);
      else if (!selected) return;
      else if (key === "a") act(selected, "confirmed");
      else if (key === "p") act(selected, "preparing");
      else if (key === "r") act(selected, "ready");
      else if (key === "d") act(selected, "completed");
      else if (key === "x") act(selected, "rejected");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-xl font-semibold tracking-tight sm:text-2xl">
            Orders
            {live.newCount > 0 ? (
              <span
                data-testid="new-orders-count"
                className="tabular inline-flex h-6 items-center rounded-full bg-status-new px-2.5 text-xs font-semibold tracking-normal text-destructive-foreground"
                aria-label={`${live.newCount} new`}
              >
                {live.newCount} new
              </span>
            ) : null}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
            <ConnectionStatus />
            <PrinterStatus />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <span className="hidden sm:inline">Accept with</span>
            <Select
              aria-label="Minutes until ready when accepting"
              className="tabular h-9 w-auto"
              value={eta}
              onChange={(e) => setEta(Number(e.target.value))}
            >
              {[...new Set([...ETA_CHOICES, restaurant.prep_time_minutes])]
                .sort((a, b) => a - b)
                .map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
            </Select>
          </label>
          <Button
            variant="outline"
            size="icon"
            className={cn(live.chime && "text-primary")}
            aria-pressed={live.chime}
            aria-label={live.chime ? "Turn new-order chime off" : "Turn new-order chime on"}
            title={live.chime ? "Chime on" : "Chime off"}
            onClick={() => live.setChime(!live.chime)}
          >
            {live.chime ? <Bell /> : <BellOff />}
          </Button>
          <Button variant="outline" size="icon" aria-label="Refresh now" onClick={live.refresh}>
            <RefreshCw />
          </Button>
        </div>
      </div>

      <div className="mb-4 flex">
        <div
          role="tablist"
          aria-label="Filter orders"
          className="flex max-w-full gap-1 overflow-x-auto rounded-lg border bg-card p-1 shadow-xs"
        >
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setFilter(f.id)}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors",
                  active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {f.label}
                <span
                  className={cn(
                    "tabular grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-semibold",
                    f.id === "new" && counts[f.id] > 0
                      ? "bg-status-new/15 text-status-new"
                      : active
                        ? "bg-card text-foreground"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  {counts[f.id]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {live.isLoading ? (
        <div className="grid gap-2.5" aria-busy="true" aria-label="Loading orders">
          {[0, 1, 2].map((i) => (
            <div key={i} className={cn(ORDER_GRID, "rounded-xl border bg-card p-4 pl-5 shadow-card xl:px-5")}>
              <div className="grid gap-2 xl:order-1">
                <Skeleton className="h-5 w-14" />
                <Skeleton className="h-3.5 w-24 xl:w-16" />
              </div>
              <div className="grid justify-items-end gap-2 xl:order-4">
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-3.5 w-12" />
              </div>
              <div className="col-span-2 grid gap-2 xl:order-2 xl:col-span-1">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3.5 w-full max-w-64" />
                <Skeleton className="h-3.5 w-full max-w-48" />
              </div>
              <div className="col-span-2 md:col-span-1 xl:order-3">
                <Skeleton className="h-4 w-20" />
              </div>
              <div className="col-span-2 flex gap-2 md:col-span-1 xl:order-5">
                <Skeleton className="h-11 flex-1 md:w-28 md:flex-none" />
                <Skeleton className="h-11 flex-1 md:w-28 md:flex-none" />
              </div>
            </div>
          ))}
        </div>
      ) : live.error ? (
        <ErrorNote message={live.error.message} onRetry={live.refresh} />
      ) : visible.length === 0 ? (
        <Card className="border-dashed shadow-none">
          <EmptyState
            icon={filter === "active" ? <Inbox aria-hidden /> : <ListFilter aria-hidden />}
            title={filter === "active" ? "No open orders right now" : "Nothing here"}
            description={
              filter === "active"
                ? `New WhatsApp orders appear here on their own. ${live.todayCount} so far today.`
                : "Try another filter."
            }
          />
        </Card>
      ) : (
        <div>
          <div
            aria-hidden
            className={cn(
              ORDER_GRID,
              "hidden border-x border-transparent px-5 pb-2 text-[11px] font-medium uppercase tracking-wider text-faint xl:grid",
            )}
          >
            <span>Order</span>
            <span>Customer and items</span>
            <span>Pickup</span>
            <span className="text-right">Total</span>
            <span>Actions</span>
          </div>
          <ul className="grid gap-2.5" aria-label="Orders">
            {visible.map((order) => (
              <OrderRow
                key={order.id}
                order={order}
                locale={locale}
                now={now}
                selected={selected?.id === order.id}
                busy={transition.isPending && transition.variables?.order.id === order.id}
                onSelect={() => setSelectedId(order.id)}
                onAction={(to) => act(order, to)}
              />
            ))}
          </ul>
        </div>
      )}

      <p
        className="mt-6 hidden flex-wrap items-center gap-x-5 gap-y-2 border-t pt-4 text-xs text-muted-foreground lg:flex"
        aria-label="Keyboard shortcuts"
      >
        {[
          ["N", "next order"],
          ["A", "accept"],
          ["P", "preparing"],
          ["R", "ready"],
          ["D", "picked up"],
          ["X", "reject"],
        ].map(([k, what]) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <Kbd>{k}</Kbd> {what}
          </span>
        ))}
        <span className="tabular ml-auto text-faint">
          Times shown in {restaurant.timezone.replace(/_/g, " ")} · now {formatTime(now, locale)}
        </span>
      </p>

      <RejectDialog
        order={rejecting}
        onClose={() => setRejecting(null)}
        onConfirm={(reason) => {
          if (rejecting) transition.mutate({ order: rejecting, to: "rejected", reason });
          setRejecting(null);
        }}
      />
    </div>
  );
}

function ConnectionStatus() {
  const { connection, transport, lastUpdated } = useLiveOrders();
  const { locale } = useTenant();
  const label =
    connection === "live"
      ? transport === "sse"
        ? "Live"
        : "Live · checking every few seconds"
      : connection === "error"
        ? "Connection lost · retrying"
        : "Connecting…";
  const dot = connection === "live" ? "bg-success" : connection === "error" ? "bg-destructive" : "bg-warning";
  return (
    <span
      role="status"
      className={cn("tabular flex items-center gap-2 text-[13px]", connection === "error" ? "text-destructive" : "text-muted-foreground")}
    >
      <span className="relative flex size-2 shrink-0">
        {connection === "live" ? (
          <span aria-hidden className={cn("absolute inline-flex size-full rounded-full opacity-60 motion-safe:animate-ping", dot)} />
        ) : null}
        <span className={cn("relative inline-flex size-2 rounded-full", dot)} />
      </span>
      {label}
      {connection === "error" && lastUpdated ? ` · last update ${formatTime(lastUpdated, locale)}` : null}
    </span>
  );
}

/** Shown only on a tablet that prints this restaurant's orders. */
function PrinterStatus() {
  const { hasBridge, station, printerReady, status, lastError } = usePrintAgent();
  if (!hasBridge || !station) return null;

  const problem = !printerReady || status === "error";
  const label = !printerReady ? "Printer not connected" : status === "error" ? "Printer problem" : status === "printing" ? "Printing…" : "Printer ready";
  const className = cn("flex items-center gap-1.5 text-[13px]", problem ? "font-medium text-destructive" : "text-muted-foreground");
  const content = (
    <>
      <Printer aria-hidden className="size-3.5 shrink-0" />
      {label}
    </>
  );
  // Everyone can open the Printing page: it is where a tablet's printer is chosen and fixed.
  return (
    <Link href="/printing" data-testid="printer-status" title={lastError ?? undefined} className={cn(className, "underline-offset-4 hover:underline")}>
      {content}
    </Link>
  );
}
