import { z } from "zod";
import { Order } from "@/lib/api/schemas";
import { bffGet } from "@/lib/client/fetch";

export const OrderBoard = z.object({
  orders: z.array(Order),
  todayCount: z.number(),
  serverTime: z.string(),
});
export type OrderBoard = z.infer<typeof OrderBoard>;

export interface OrderSourceHandlers {
  onBoard(board: OrderBoard): void;
  onError(error: Error): void;
}

/**
 * Where live orders come from. The orders UI only knows this interface, so the transport
 * can move from polling to SSE (or WebSockets) without touching a component.
 */
export interface OrderSource {
  readonly transport: "polling" | "sse";
  /** One full snapshot, on demand. */
  fetch(): Promise<OrderBoard>;
  /** Start pushing snapshots. Returns an unsubscribe function. */
  subscribe(handlers: OrderSourceHandlers): () => void;
}

const BOARD_URL = "/api/bff/orders";

export class PollingOrderSource implements OrderSource {
  readonly transport = "polling";
  constructor(private readonly intervalMs: number) {}

  fetch() {
    return bffGet(BOARD_URL, OrderBoard);
  }

  subscribe({ onBoard, onError }: OrderSourceHandlers) {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      clearTimeout(timer);
      try {
        const board = await this.fetch();
        if (!stopped) onBoard(board);
      } catch (err) {
        if (!stopped) onError(err as Error);
      }
      if (!stopped) timer = setTimeout(tick, this.intervalMs);
    };
    // A kitchen tablet waking from sleep should not wait a full interval for fresh orders.
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };

    timer = setTimeout(tick, this.intervalMs);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onVisible);
    };
  }
}

/**
 * For when the backend ships GET /v1/orders/stream. Expects `board` events carrying a full
 * OrderBoard as JSON, proxied by a BFF route at /api/bff/orders/stream (not built yet).
 */
export class SseOrderSource implements OrderSource {
  readonly transport = "sse";
  constructor(private readonly url = "/api/bff/orders/stream") {}

  fetch() {
    return bffGet(BOARD_URL, OrderBoard);
  }

  subscribe({ onBoard, onError }: OrderSourceHandlers) {
    const es = new EventSource(this.url, { withCredentials: true });
    es.addEventListener("board", (event) => {
      const parsed = OrderBoard.safeParse(JSON.parse((event as MessageEvent<string>).data));
      if (parsed.success) onBoard(parsed.data);
      else onError(new Error("The order stream sent data this dashboard doesn't understand."));
    });
    es.onerror = () => onError(new Error("Lost the live connection. Reconnecting…"));
    return () => es.close();
  }
}

export function createOrderSource(): OrderSource {
  if (process.env.NEXT_PUBLIC_ORDERS_TRANSPORT === "sse") return new SseOrderSource();
  const ms = Number(process.env.NEXT_PUBLIC_ORDERS_POLL_MS);
  return new PollingOrderSource(Number.isFinite(ms) && ms >= 1000 ? ms : 5000);
}
