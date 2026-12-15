"use server";

import { z } from "zod";
import { type ActionResult, ApiError, toActionError } from "@/lib/api/errors";
import { HoursEntry, Restaurant, RestaurantUpdateInput } from "@/lib/api/schemas";
import { can } from "@/lib/auth/roles";
import { toWhatsAppDigits } from "@/lib/format";
import { requireTenant } from "@/lib/tenant/server";

async function ownerScope() {
  const ctx = await requireTenant();
  if (!can.manageRestaurant(ctx.session.user.role)) {
    throw new ApiError(403, "FORBIDDEN", "Only the restaurant owner can change this.");
  }
  return ctx;
}

const ProfileInput = RestaurantUpdateInput.pick({
  name: true,
  description: true,
  phone: true,
  email: true,
  address_line1: true,
  address_line2: true,
  city: true,
  state: true,
  postal_code: true,
  timezone: true,
  tax_rate_bps: true,
}).required();
export type ProfileInput = z.infer<typeof ProfileInput>;

export async function saveProfile(input: ProfileInput): Promise<ActionResult<Restaurant>> {
  try {
    const { api } = await ownerScope();
    const body = ProfileInput.parse(input);
    if (body.email && !z.string().email().safeParse(body.email).success) {
      throw new ApiError(422, "VALIDATION_FAILED", "That email address doesn't look right.");
    }
    return { ok: true, data: await api.request("~", { method: "PATCH", body, schema: Restaurant }) };
  } catch (err) {
    return toActionError(err);
  }
}

/**
 * `settings` is one JSON document that the API replaces wholesale, so every write here
 * re-reads it (requireTenant fetches fresh) and changes a single key.
 */
export async function saveStaffAlertNumbers(numbers: string[]): Promise<ActionResult<Restaurant>> {
  try {
    const { api, restaurant } = await ownerScope();
    const digits: string[] = [];
    for (const raw of z.array(z.string()).max(20).parse(numbers)) {
      if (!raw.trim()) continue;
      const one = toWhatsAppDigits(raw, restaurant.country);
      if (!one) throw new ApiError(422, "VALIDATION_FAILED", `"${raw.trim()}" isn't a valid phone number.`);
      if (!digits.includes(one)) digits.push(one);
    }
    const settings = { ...restaurant.settings, staff_alert_whatsapp: digits };
    return { ok: true, data: await api.request("~", { method: "PATCH", body: { settings }, schema: Restaurant }) };
  } catch (err) {
    return toActionError(err);
  }
}

export async function setAcceptingOrders(accepting: boolean): Promise<ActionResult<Restaurant>> {
  try {
    const { api } = await ownerScope();
    const body = { is_accepting_orders: z.boolean().parse(accepting) };
    return { ok: true, data: await api.request("~", { method: "PATCH", body, schema: Restaurant }) };
  } catch (err) {
    return toActionError(err);
  }
}

const HoursInput = z.object({
  hours: z.array(HoursEntry.extend({ opens_at: z.string().regex(/^\d{2}:\d{2}/), closes_at: z.string().regex(/^\d{2}:\d{2}/) })).max(42),
  prepTimeMinutes: z.number().int().min(1, "Prep time must be at least 1 minute").max(240),
  pickupWindowMinutes: z.number().int().min(5).max(240),
});
export type HoursInput = z.infer<typeof HoursInput>;

export async function saveHours(input: HoursInput): Promise<ActionResult<Restaurant>> {
  try {
    const { api, restaurant } = await ownerScope();
    const body = HoursInput.parse(input);
    for (const h of body.hours) {
      if (h.opens_at.slice(0, 5) === h.closes_at.slice(0, 5)) {
        throw new ApiError(422, "VALIDATION_FAILED", "Opening and closing time can't be the same.");
      }
    }
    await api.request("~/hours", { method: "PUT", body: body.hours, schema: z.array(HoursEntry) });
    const data = await api.request("~", {
      method: "PATCH",
      body: {
        prep_time_minutes: body.prepTimeMinutes,
        settings: { ...restaurant.settings, pickup_window_minutes: body.pickupWindowMinutes },
      },
      schema: Restaurant,
    });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
