import { z } from "zod";
import { bffRoute } from "@/lib/api/bff";
import { PrintStation } from "@/lib/api/schemas";
import { requireTenant } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";

export const GET = bffRoute(async () => {
  // Any role: staff pick the station their tablet prints as. Changing stations is owner-only.
  const { api } = await requireTenant();
  return api.request("~/print-stations", { schema: z.array(PrintStation) });
});
