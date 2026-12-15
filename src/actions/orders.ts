"use server";

import { type ActionResult, toActionError } from "@/lib/api/errors";
import { Order, TransitionInput } from "@/lib/api/schemas";
import { requireTenant } from "@/lib/tenant/server";

export async function transitionOrder(orderId: string, input: TransitionInput): Promise<ActionResult<Order>> {
  try {
    const { api } = await requireTenant();
    const body = TransitionInput.parse(input);
    const order = await api.request(`~/orders/${encodeURIComponent(orderId)}/transitions`, {
      method: "POST",
      body,
      schema: Order,
    });
    return { ok: true, data: order };
  } catch (err) {
    return toActionError(err);
  }
}
