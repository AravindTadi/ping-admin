import { z } from "zod";
import { bffRoute } from "@/lib/api/bff";
import { ChannelAccount, Restaurant } from "@/lib/api/schemas";
import { requireTenant } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";

export const GET = bffRoute(async () => {
  const { api } = await requireTenant();
  // Fetched by id rather than taken from the tenant list: only this endpoint is
  // guaranteed to include the opening hours.
  const [restaurant, channels] = await Promise.all([
    api.request("~", { schema: Restaurant }),
    api.request("~/channels", { schema: z.array(ChannelAccount) }),
  ]);
  return { restaurant, channels };
});
