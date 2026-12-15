import { bffRoute } from "@/lib/api/bff";
import { loadOrderBoard } from "@/lib/orders/board";
import { requireTenant } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";

export const GET = bffRoute(async () => {
  const { api, restaurant } = await requireTenant();
  return loadOrderBoard(api, restaurant);
});
