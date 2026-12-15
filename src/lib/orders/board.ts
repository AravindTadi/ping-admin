import "server-only";
import { z } from "zod";
import type { ApiClient } from "@/lib/api/client";
import { Order, OrderSummary, type Restaurant } from "@/lib/api/schemas";
import { startOfDayInZone, todayInZone } from "@/lib/format";
import { ACTIVE_STATUSES } from "./status";

// The list endpoint returns summaries without line items, and the kitchen needs the items.
// An order's detail only changes when its version does, so details are cached by id+version.
const detailCache = new Map<string, Order>();
const CACHE_LIMIT = 1000;

export interface OrderBoard {
  orders: Order[];
  /** Orders placed on the restaurant's current business day, any status. */
  todayCount: number;
  serverTime: string;
}

export async function loadOrderBoard(api: ApiClient, restaurant: Restaurant): Promise<OrderBoard> {
  const now = new Date();
  // Reach back before midnight so an order placed late yesterday and still open stays visible.
  const since = new Date(startOfDayInZone(restaurant.timezone, now).getTime() - 6 * 3600_000);
  const summaries = await api.request("~/orders", {
    query: { since: since.toISOString(), limit: 200 },
    schema: z.array(OrderSummary),
  });

  const today = todayInZone(restaurant.timezone, now);
  const relevant = summaries.filter((o) => ACTIVE_STATUSES.includes(o.status) || o.business_date === today);

  const orders = await Promise.all(
    relevant.map(async (s) => {
      const key = `${s.id}:${s.version}`;
      const hit = detailCache.get(key);
      if (hit) return hit;
      const full = await api.request(`~/orders/${s.id}`, { schema: Order });
      if (detailCache.size >= CACHE_LIMIT) detailCache.delete(detailCache.keys().next().value as string);
      detailCache.set(`${full.id}:${full.version}`, full);
      return full;
    }),
  );

  return {
    orders,
    todayCount: relevant.filter((o) => o.business_date === today).length,
    serverTime: now.toISOString(),
  };
}
