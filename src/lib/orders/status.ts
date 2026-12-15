import type { Order, OrderStatus } from "@/lib/api/schemas";

export const ACTIVE_STATUSES: readonly OrderStatus[] = ["placed", "confirmed", "preparing", "ready"];

export const STATUS_LABEL: Record<OrderStatus, string> = {
  placed: "New",
  confirmed: "Accepted",
  preparing: "Preparing",
  ready: "Ready",
  completed: "Picked up",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

/** Staff transitions, mirroring app/services/order_state.py in the backend. */
const STAFF_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  placed: ["confirmed", "rejected", "cancelled"],
  confirmed: ["preparing", "ready", "cancelled"],
  preparing: ["ready", "cancelled"],
  ready: ["completed"],
  completed: [],
  rejected: [],
  cancelled: [],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return STAFF_TRANSITIONS[from].includes(to);
}

const RANK: Record<OrderStatus, number> = {
  placed: 0,
  confirmed: 1,
  preparing: 2,
  ready: 3,
  completed: 4,
  rejected: 5,
  cancelled: 6,
};

/** Kitchen order: what needs a decision first, and within a status the longest-waiting first. */
export function sortForKitchen(orders: Order[]): Order[] {
  return [...orders].sort((a, b) => {
    const byStatus = RANK[a.status] - RANK[b.status];
    if (byStatus !== 0) return byStatus;
    const byTime = a.created_at.localeCompare(b.created_at);
    return ACTIVE_STATUSES.includes(a.status) ? byTime : -byTime;
  });
}
