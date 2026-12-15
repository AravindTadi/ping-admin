"use client";

import { useState } from "react";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import type { Order, OrderStatus } from "@/lib/api/schemas";
import { formatMoney, formatPhone, formatTime, minutesBetween, relativeMinutes, type Locale } from "@/lib/format";
import { STATUS_LABEL } from "@/lib/orders/status";
import { usePrintAgent } from "@/lib/print/agent";
import { cn } from "@/lib/utils";

/**
 * One grid for the row, its loading skeleton and the column header, so they always line up.
 * Below `xl` a row is a stacked card (details on the left, total on the right); from `xl` it is a table row.
 */
export const ORDER_GRID =
  "grid grid-cols-[minmax(0,1fr)_auto] gap-x-5 gap-y-3 xl:grid-cols-[5.5rem_minmax(0,1fr)_7.5rem_5.5rem_15.5rem] xl:items-start";

const STATUS_BADGE: Record<OrderStatus, string> = {
  placed: "border-transparent bg-status-new text-destructive-foreground",
  confirmed: "border-status-accepted/30 bg-status-accepted/10 text-status-accepted",
  preparing: "border-status-preparing/30 bg-status-preparing/10 text-status-preparing",
  ready: "border-status-ready/30 bg-status-ready/10 text-status-ready",
  completed: "border-status-done/25 bg-status-done/10 text-status-done",
  rejected: "border-status-done/25 bg-status-done/10 text-status-done",
  cancelled: "border-status-done/25 bg-status-done/10 text-status-done",
};

const EDGE: Record<OrderStatus, string> = {
  placed: "bg-status-new",
  confirmed: "bg-status-accepted",
  preparing: "bg-status-preparing",
  ready: "bg-status-ready",
  completed: "bg-status-done/50",
  rejected: "bg-status-done/50",
  cancelled: "bg-status-done/50",
};

const ACTION = "flex-1 md:min-w-28 xl:min-w-0 xl:px-3 xl:text-sm";

export function OrderRow({
  order,
  locale,
  now,
  selected,
  busy,
  onSelect,
  onAction,
}: {
  order: Order;
  locale: Locale;
  now: Date;
  selected: boolean;
  busy: boolean;
  onSelect(): void;
  onAction(to: OrderStatus): void;
}) {
  const { printOrder } = usePrintAgent();
  const [printing, setPrinting] = useState(false);
  const late = order.pickup_eta && ["confirmed", "preparing"].includes(order.status) && minutesBetween(order.pickup_eta, now) > 0;

  return (
    <li
      id={`order-${order.id}`}
      data-testid="order-row"
      data-status={order.status}
      data-selected={selected || undefined}
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={cn(
        ORDER_GRID,
        "relative isolate scroll-mt-20 rounded-xl border bg-card p-4 pl-5 shadow-card transition-colors xl:px-5",
        // Outline, not ring: the pulse animates box-shadow and would hide a ring on new orders.
        selected ? "border-ring/60 outline-2 -outline-offset-1 outline-ring" : "hover:border-input",
        order.status === "placed" && "pulse-new",
      )}
    >
      {selected ? <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-primary/5" /> : null}
      <span aria-hidden className={cn("absolute inset-y-3 left-0 w-1 rounded-r-full", EDGE[order.status])} />

      <div className="min-w-0 xl:order-1">
        <p className="tabular text-lg font-semibold leading-6 tracking-tight xl:text-[15px]">#{order.order_number}</p>
        <p className="tabular mt-0.5 text-[13px] text-muted-foreground">
          <time dateTime={order.created_at}>{formatTime(order.created_at, locale)}</time>
          <span className="xl:hidden"> · </span>
          <span className="xl:block xl:text-xs">{relativeMinutes(order.created_at, now)}</span>
        </p>
      </div>

      <div className="justify-self-end text-right xl:order-4">
        <p className="tabular text-lg font-semibold leading-6 tracking-tight xl:text-[15px]">{formatMoney(order.total_minor, locale)}</p>
        <p className="mt-0.5 whitespace-nowrap text-xs text-muted-foreground">{order.payment_status === "paid" ? "Paid" : "Pay at pickup"}</p>
      </div>

      <div className="col-span-2 min-w-0 border-t pt-3 xl:order-2 xl:col-span-1 xl:border-t-0 xl:pt-0">
        <div className="flex min-w-0 items-center gap-2">
          <p className="truncate text-[15px] font-medium leading-6 xl:text-sm xl:leading-6">{order.customer_name || "Guest"}</p>
          <Badge dot={order.status !== "placed"} className={cn("shrink-0", STATUS_BADGE[order.status])}>
            {STATUS_LABEL[order.status]}
          </Badge>
          <Button
            variant="ghost"
            size="icon"
            className="-my-1.5 ml-auto shrink-0"
            aria-label="Print receipt"
            title="Print receipt"
            disabled={printing}
            onClick={async (e) => {
              e.stopPropagation();
              setPrinting(true);
              await printOrder(order);
              setPrinting(false);
            }}
          >
            <Printer />
          </Button>
        </div>
        {order.customer_phone ? (
          <p className="tabular text-[13px] text-muted-foreground">{formatPhone(order.customer_phone, locale.country)}</p>
        ) : null}

        <ul className="mt-2 grid gap-1.5 text-sm leading-5">
          {order.items.map((item) => {
            const options = item.options_snapshot.map((o) => String(o.option ?? "")).filter(Boolean);
            return (
              <li key={item.id} className="flex gap-2">
                <span className="tabular min-w-6 shrink-0 font-semibold">{item.quantity}×</span>{" "}
                <span className="min-w-0 break-words">
                  {item.name_snapshot}
                  {options.length ? <span className="text-muted-foreground"> · {options.join(", ")}</span> : null}
                  {item.special_instructions ? (
                    <span className="mt-0.5 block text-[13px] font-medium text-warning">“{item.special_instructions}”</span>
                  ) : null}
                </span>
              </li>
            );
          })}
          {order.notes ? (
            <li className="mt-0.5 break-words rounded-md border border-warning/25 bg-warning/10 px-2.5 py-1.5 text-[13px] font-medium text-warning">
              Note: {order.notes}
            </li>
          ) : null}
          {order.status_reason && (order.status === "rejected" || order.status === "cancelled") ? (
            <li className="break-words text-[13px] text-muted-foreground">Reason: {order.status_reason}</li>
          ) : null}
        </ul>
      </div>

      <div className="col-span-2 self-center text-[13px] md:col-span-1 xl:order-3 xl:self-start xl:text-sm xl:leading-6">
        {order.pickup_eta ? (
          <>
            <span className="text-muted-foreground xl:hidden">Pickup </span>
            <time dateTime={order.pickup_eta} className={cn("tabular font-semibold text-foreground", late && "text-destructive")}>
              {formatTime(order.pickup_eta, locale)}
            </time>
            <span className={cn("tabular text-xs text-muted-foreground xl:block xl:leading-5", late && "font-medium text-destructive")}>
              {" "}
              {late ? `${minutesBetween(order.pickup_eta, now)} min late` : relativeMinutes(order.pickup_eta, now)}
            </span>
          </>
        ) : order.requested_pickup_at ? (
          <span>
            Wants <span className="tabular font-semibold">{formatTime(order.requested_pickup_at, locale)}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">As soon as ready</span>
        )}
      </div>

      <div
        className="col-span-2 flex flex-wrap gap-2 empty:hidden md:col-span-1 md:justify-end xl:order-5"
        onClick={(e) => e.stopPropagation()}
      >
        {order.status === "placed" ? (
          <>
            <Button size="lg" className={ACTION} disabled={busy} onClick={() => onAction("confirmed")}>
              Accept
            </Button>
            <Button size="lg" variant="danger" className={ACTION} disabled={busy} onClick={() => onAction("rejected")}>
              Reject
            </Button>
          </>
        ) : order.status === "confirmed" ? (
          <>
            <Button size="lg" variant="outline" className={ACTION} disabled={busy} onClick={() => onAction("preparing")}>
              Mark preparing
            </Button>
            <Button size="lg" className={ACTION} disabled={busy} onClick={() => onAction("ready")}>
              Mark ready
            </Button>
          </>
        ) : order.status === "preparing" ? (
          <Button size="lg" className={ACTION} disabled={busy} onClick={() => onAction("ready")}>
            Mark ready
          </Button>
        ) : order.status === "ready" ? (
          <Button size="lg" variant="outline" className={ACTION} disabled={busy} onClick={() => onAction("completed")}>
            Picked up
          </Button>
        ) : null}
      </div>
    </li>
  );
}
