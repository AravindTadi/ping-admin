"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { transitionOrder } from "@/actions/orders";
import type { Order, OrderStatus } from "@/lib/api/schemas";
import { playChime } from "./chime";
import { createOrderSource, type OrderBoard, type OrderSource } from "./source";

type Connection = "connecting" | "live" | "error";

interface LiveOrders {
  orders: Order[];
  todayCount: number;
  newCount: number;
  connection: Connection;
  transport: OrderSource["transport"];
  lastUpdated: Date | null;
  isLoading: boolean;
  error: Error | null;
  refresh(): void;
  chime: boolean;
  setChime(on: boolean): void;
}

const LiveOrdersContext = createContext<LiveOrders | null>(null);
const CHIME_KEY = "pingora:chime";

export const ordersKey = (restaurantId: string) => ["orders", restaurantId] as const;

/**
 * Keeps the React Query cache for a restaurant's order board in step with an OrderSource.
 * Mounted once in the dashboard shell so the nav badge and the orders page share one feed.
 */
export function LiveOrdersProvider({ restaurantId, children }: { restaurantId: string; children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const source = useMemo(() => createOrderSource(), []);
  const key = useMemo(() => ordersKey(restaurantId), [restaurantId]);

  const [connection, setConnection] = useState<Connection>("connecting");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [chime, setChimeState] = useState(false);
  const chimeRef = useRef(false);
  const seenNew = useRef<Set<string> | null>(null);

  useEffect(() => {
    const on = window.localStorage.getItem(CHIME_KEY) === "on";
    chimeRef.current = on;
    setChimeState(on);
  }, []);

  const setChime = useCallback((on: boolean) => {
    chimeRef.current = on;
    setChimeState(on);
    window.localStorage.setItem(CHIME_KEY, on ? "on" : "off");
    if (on) playChime(); // doubles as the user gesture browsers need before audio can play
  }, []);

  const accept = useCallback(
    (board: OrderBoard) => {
      // A snapshot that left the server before a just-finished (or still running) transition
      // must not undo it: per order, the copy with the higher version wins.
      queryClient.setQueryData<OrderBoard>(key, (prev) => {
        if (!prev) return board;
        const known = new Map(prev.orders.map((o) => [o.id, o]));
        return {
          ...board,
          orders: board.orders.map((o) => {
            const mine = known.get(o.id);
            return mine && mine.version > o.version ? mine : o;
          }),
        };
      });
      setConnection("live");
      setLastUpdated(new Date());

      const placed = board.orders.filter((o) => o.status === "placed").map((o) => o.id);
      if (seenNew.current && placed.some((id) => !seenNew.current!.has(id)) && chimeRef.current) playChime();
      seenNew.current = new Set([...(seenNew.current ?? []), ...placed]);
    },
    [queryClient, key],
  );

  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const board = await source.fetch();
      accept(board);
      return queryClient.getQueryData<OrderBoard>(key) ?? board;
    },
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  useEffect(() => {
    seenNew.current = null;
    return source.subscribe({ onBoard: accept, onError: () => setConnection("error") });
  }, [source, accept]);

  const { refetch } = query;
  const value = useMemo<LiveOrders>(() => {
    const orders = query.data?.orders ?? [];
    return {
      orders,
      todayCount: query.data?.todayCount ?? 0,
      newCount: orders.filter((o) => o.status === "placed").length,
      connection: query.isError && !query.data ? "error" : connection,
      transport: source.transport,
      lastUpdated,
      isLoading: query.isLoading,
      error: query.data ? null : (query.error as Error | null),
      refresh: () => void refetch(),
      chime,
      setChime,
    };
  }, [query.data, query.isError, query.isLoading, query.error, connection, source.transport, lastUpdated, refetch, chime, setChime]);

  return <LiveOrdersContext.Provider value={value}>{children}</LiveOrdersContext.Provider>;
}

export function useLiveOrders(): LiveOrders {
  const ctx = useContext(LiveOrdersContext);
  if (!ctx) throw new Error("useLiveOrders must be used inside LiveOrdersProvider");
  return ctx;
}

/** The nav badge renders on pages with no active tenant too, so it tolerates a missing feed. */
export function useNewOrderCount(): number {
  return useContext(LiveOrdersContext)?.newCount ?? 0;
}

export interface TransitionVars {
  order: Order;
  to: OrderStatus;
  etaMinutes?: number;
  reason?: string;
}

/** Optimistic status change with rollback. Version conflicts trigger a fresh snapshot. */
export function useOrderTransition(restaurantId: string) {
  const queryClient = useQueryClient();
  const { refresh } = useLiveOrders();
  const key = ordersKey(restaurantId);

  const put = (order: Order) =>
    queryClient.setQueryData<OrderBoard>(key, (prev) =>
      prev ? { ...prev, orders: prev.orders.map((o) => (o.id === order.id ? order : o)) } : prev,
    );

  return useMutation({
    mutationFn: async ({ order, to, etaMinutes, reason }: TransitionVars) => {
      const result = await transitionOrder(order.id, { to, version: order.version, eta_minutes: etaMinutes, reason });
      if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code });
      return result.data;
    },
    onMutate: ({ order, to }) => {
      // Bumping the version locally shields the optimistic row from in-flight snapshots.
      put({ ...order, status: to, version: order.version + 1 });
      return { previous: order };
    },
    onSuccess: (order) => put(order),
    onError: (err: Error & { code?: string }, { order }, ctx) => {
      if (ctx?.previous) put(ctx.previous);
      const stale = err.code === "VERSION_CONFLICT" || err.code === "INVALID_TRANSITION";
      toast.error(
        stale ? `Order #${order.order_number} was changed by someone else. Showing the latest.` : err.message,
      );
      refresh();
    },
  });
}
