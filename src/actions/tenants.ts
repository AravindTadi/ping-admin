"use server";

import { cookies } from "next/headers";
import { z } from "zod";
import { CreateTenantInput } from "@/lib/admin/tenants";
import { createApiClient } from "@/lib/api/client";
import { type ActionResult, ApiError, toActionError } from "@/lib/api/errors";
import { ChannelAccount, Restaurant, Tenant } from "@/lib/api/schemas";
import { can } from "@/lib/auth/roles";
import { getTenantContext, requireSession, TENANT_COOKIE } from "@/lib/tenant/server";
import { slugify } from "@/lib/tenant/slug";

async function adminSession() {
  const session = await requireSession();
  if (!can.managePlatform(session.user.role)) throw new ApiError(403, "FORBIDDEN", "Platform admins only.");
  return session;
}

/** Switches the tenant a platform admin is working in (the selector in the top nav). */
export async function selectTenant(restaurantId: string): Promise<ActionResult<null>> {
  try {
    await adminSession();
    const { restaurants } = await getTenantContext();
    if (!restaurants.some((r) => r.id === restaurantId)) throw new ApiError(404, "TENANT_NOT_FOUND", "Unknown tenant.");
    (await cookies()).set(TENANT_COOKIE, restaurantId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return { ok: true, data: null };
  } catch (err) {
    return toActionError(err);
  }
}

export interface CreatedTenant {
  restaurant: Restaurant;
  /** Set when the tenant exists but its WhatsApp number could not be connected. */
  channelWarning: string | null;
}

/**
 * Creating a tenant is three API calls (tenant, restaurant, channel) with no transaction
 * across them, so each failure says exactly how far it got.
 */
export async function createTenant(input: CreateTenantInput): Promise<ActionResult<CreatedTenant>> {
  try {
    const session = await adminSession();
    const body = CreateTenantInput.parse(input);
    const api = createApiClient(session);

    const tenant = await api.request("/v1/admin/tenants", { method: "POST", body: { name: body.name }, schema: Tenant });

    const base = slugify(body.name);
    let restaurant: Restaurant | null = null;
    for (const slug of [base, `${base}-${tenant.id.slice(0, 4)}`]) {
      try {
        restaurant = await api.request("/v1/restaurants", {
          method: "POST",
          body: {
            tenant_id: tenant.id,
            slug,
            name: body.name,
            timezone: body.timezone,
            currency: body.currency,
            settings: { whatsapp_provider: body.provider, staff_alert_whatsapp: [] },
          },
          schema: Restaurant,
        });
        break;
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 409)) {
          const why = err instanceof ApiError ? err.message : "unexpected error";
          throw new ApiError(502, "PARTIAL_CREATE", `Tenant "${tenant.name}" was created, but its restaurant was not: ${why}`);
        }
      }
    }
    if (!restaurant) {
      throw new ApiError(409, "PARTIAL_CREATE", `Tenant "${tenant.name}" was created, but the slug "${base}" is taken.`);
    }

    let channelWarning: string | null = null;
    if (body.phoneNumberId) {
      try {
        await createApiClient(session, { tenantId: tenant.id, restaurantId: restaurant.id }).request("~/channels", {
          method: "POST",
          body: { external_id: body.phoneNumberId, display_phone: body.displayPhone || null, channel: "whatsapp" },
          schema: ChannelAccount,
        });
      } catch (err) {
        channelWarning = err instanceof ApiError ? err.message : "The number could not be connected.";
      }
    }
    return { ok: true, data: { restaurant, channelWarning } };
  } catch (err) {
    return toActionError(err);
  }
}

/** Per-tenant kill switch: stops (or resumes) new WhatsApp orders for one restaurant. */
export async function setTenantAccepting(restaurantId: string, accepting: boolean): Promise<ActionResult<Restaurant>> {
  try {
    await adminSession();
    const { session, restaurants } = await getTenantContext();
    const target = restaurants.find((r) => r.id === restaurantId);
    if (!target) throw new ApiError(404, "TENANT_NOT_FOUND", "Unknown tenant.");
    const data = await createApiClient(session, { tenantId: target.tenant_id, restaurantId: target.id }).request("~", {
      method: "PATCH",
      body: { is_accepting_orders: z.boolean().parse(accepting) },
      schema: Restaurant,
    });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}
