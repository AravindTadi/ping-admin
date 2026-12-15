import { z } from "zod";
import { providerOf, type TenantRow } from "@/lib/admin/tenants";
import { bffRoute, forbid } from "@/lib/api/bff";
import { createApiClient } from "@/lib/api/client";
import { ChannelAccount, OrderSummary, Tenant } from "@/lib/api/schemas";
import { can } from "@/lib/auth/roles";
import { startOfDayInZone, todayInZone } from "@/lib/format";
import { getTenantContext } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";
const LIMIT = 200; // the list endpoint's maximum page size

export const GET = bffRoute(async (): Promise<TenantRow[]> => {
  const { session, restaurants } = await getTenantContext();
  if (!can.managePlatform(session.user.role)) forbid();

  const tenants = await createApiClient(session).request("/v1/admin/tenants", { schema: z.array(Tenant) });
  const byId = new Map(tenants.map((t) => [t.id, t]));

  return Promise.all(
    restaurants.map(async (r) => {
      // Each restaurant is read inside its own tenant scope, exactly as its staff would.
      const api = createApiClient(session, { tenantId: r.tenant_id, restaurantId: r.id });
      const since = new Date(startOfDayInZone(r.timezone).getTime() - 6 * 3600_000).toISOString();
      const [channels, orders] = await Promise.all([
        api.request("~/channels", { schema: z.array(ChannelAccount) }).catch(() => []),
        api.request("~/orders", { query: { since, limit: LIMIT }, schema: z.array(OrderSummary) }).catch(() => null),
      ]);
      const today = todayInZone(r.timezone);
      const tenant = byId.get(r.tenant_id);
      return {
        restaurantId: r.id,
        tenantId: r.tenant_id,
        tenantName: tenant?.name ?? "—",
        name: r.name,
        slug: r.slug,
        status: tenant?.status ?? "unknown",
        plan: tenant?.plan ?? "—",
        timezone: r.timezone,
        currency: r.currency,
        country: r.country,
        provider: providerOf(r.settings),
        channels,
        isAcceptingOrders: r.is_accepting_orders,
        ordersToday: orders ? orders.filter((o) => o.business_date === today).length : null,
        ordersTodayCapped: orders?.length === LIMIT,
      };
    }),
  );
});
