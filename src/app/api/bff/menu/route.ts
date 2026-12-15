import { z } from "zod";
import { bffRoute } from "@/lib/api/bff";
import { Menu } from "@/lib/api/schemas";
import { requireTenant } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";

export const GET = bffRoute(async () => {
  const { api } = await requireTenant();
  return api.request("~/menu", { schema: z.array(Menu) });
});
