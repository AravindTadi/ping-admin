import { z } from "zod";
import { bffRoute } from "@/lib/api/bff";
import { ApiError } from "@/lib/api/errors";
import { PrintJob, Receipt } from "@/lib/api/schemas";
import { requireTenant } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";

export const GET = bffRoute(async (_request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { api } = await requireTenant();
  const id = z.guid().safeParse((await params).id);
  if (!id.success) throw new ApiError(404, "NOT_FOUND", "Order not found");

  const [receipt, jobs] = await Promise.all([
    api.request(`~/orders/${id.data}/receipt`, { schema: Receipt }),
    api.request("~/print-jobs", { query: { order_id: id.data, limit: 50 }, schema: z.array(PrintJob) }),
  ]);
  // A receipt asked for by hand is a copy once any station has already printed this order.
  return { ...receipt, is_reprint: receipt.is_reprint || jobs.some((j) => j.status === "printed") };
});
