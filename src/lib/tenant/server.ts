import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { Session } from "next-auth";
import { z } from "zod";
import { auth } from "@/lib/auth";
import type { Role } from "@/lib/auth/roles";
import { userStore } from "@/lib/auth/users";
import { createApiClient, type ApiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/errors";
import { Restaurant } from "@/lib/api/schemas";
import { normalizeSlug, subdomainFromHost } from "./slug";

export const TENANT_COOKIE = "pingora_tenant";

/**
 * True for the dashboard's own "not signed in" errors. A 401 passed through from the Pingora
 * API (a wrong admin key) is a configuration problem, not a reason to sign the user out.
 */
export const isSessionError = (err: unknown): err is ApiError =>
  err instanceof ApiError && (err.code === "UNAUTHENTICATED" || err.code === "SESSION_REVOKED");

export interface TenantContext {
  session: Session;
  /** The active restaurant, or null when a platform admin has no tenants yet. */
  restaurant: Restaurant | null;
  /** Restaurants the user may switch between (all of them for platform admins). */
  restaurants: Restaurant[];
  /** True when the tenant comes from the host name and cannot be switched in the nav. */
  lockedBySubdomain: boolean;
  /** API client already scoped to the active tenant. */
  api: ApiClient;
}

/** True when the account still has the one-time password an admin gave it. */
export const isPasswordChangeRequired = (err: unknown): err is ApiError =>
  err instanceof ApiError && err.code === "PASSWORD_CHANGE_REQUIRED";

/**
 * The signed-in user, checked against the account as it is right now. The cookie only proves
 * who signed in; what they may do comes from the user store on every request, so a role
 * change, a disabled or deleted account, or a password reset applies immediately.
 */
const liveAccount = cache(async (): Promise<{ session: Session; mustChangePassword: boolean }> => {
  const session = await auth();
  const email = session?.user?.email;
  if (!session || !email) throw new ApiError(401, "UNAUTHENTICATED", "Sign in again.");

  const account = await userStore.findByEmail(email);
  if (!account || account.status !== "active" || account.sessionEpoch !== (session.user.sessionEpoch ?? 0)) {
    throw new ApiError(401, "SESSION_REVOKED", "Your access has changed. Sign in again.");
  }
  return {
    session: {
      ...session,
      user: { ...session.user, name: account.name, role: account.role, restaurantSlug: account.restaurantSlug },
    },
    mustChangePassword: account.mustChangePassword,
  };
});

/**
 * A live session that may do the dashboard's work. Someone still on a one-time password is
 * stopped here, so every page, BFF route and action is closed to them until they replace it.
 */
export async function requireSession(): Promise<Session> {
  const { session, mustChangePassword } = await liveAccount();
  if (mustChangePassword) {
    throw new ApiError(403, "PASSWORD_CHANGE_REQUIRED", "Choose your own password before you continue.");
  }
  return session;
}

/** A live session, including one that still has to replace its one-time password. */
export async function requireSessionForPasswordChange(): Promise<{ session: Session; mustChangePassword: boolean }> {
  return liveAccount();
}

/**
 * Guard for a page that only some roles may open. Sends anyone else to the orders board, a
 * revoked session to the sign-out route, and a one-time password to the set-password screen.
 */
export async function requirePageAccess(allowed: (role: Role) => boolean): Promise<Session> {
  let session: Session;
  try {
    session = await requireSession();
  } catch (err) {
    if (isSessionError(err)) redirect("/session-expired");
    if (isPasswordChangeRequired(err)) redirect("/set-password");
    throw err;
  }
  if (!allowed(session.user.role)) redirect("/orders");
  return session;
}

/**
 * Resolves who is calling and which tenant they are working in. Every BFF route and
 * Server Action starts here, so no request reaches the API without a tenant decision:
 *
 *  1. restaurant staff/owners are pinned to their own restaurant;
 *  2. a tenant subdomain selects that restaurant (and must match for non-admins);
 *  3. platform admins otherwise use the restaurant picked in the top nav (cookie).
 */
export const getTenantContext = cache(async (): Promise<TenantContext> => {
  const session = await requireSession();
  const all = await createApiClient(session).request("/v1/restaurants", { schema: z.array(Restaurant) });

  const host = (await headers()).get("x-forwarded-host") ?? (await headers()).get("host");
  const label = subdomainFromHost(host, process.env.NEXT_PUBLIC_ROOT_DOMAIN || "pingora.app");
  const fromHost = label ? (all.find((r) => normalizeSlug(r.slug) === normalizeSlug(label)) ?? null) : null;
  if (label && !fromHost) throw new ApiError(404, "TENANT_NOT_FOUND", `No restaurant lives at "${label}".`);

  let restaurant: Restaurant | null;
  let restaurants: Restaurant[];

  if (session.user.role === "platform_admin") {
    restaurants = all;
    const picked = (await cookies()).get(TENANT_COOKIE)?.value;
    restaurant = fromHost ?? all.find((r) => r.id === picked) ?? all[0] ?? null;
  } else {
    const own = all.find((r) => r.slug === session.user.restaurantSlug) ?? null;
    if (!own) throw new ApiError(403, "NO_RESTAURANT", "Your account isn't linked to a restaurant.");
    if (fromHost && fromHost.id !== own.id) {
      throw new ApiError(403, "WRONG_TENANT", "Your account doesn't belong to this restaurant.");
    }
    restaurant = own;
    restaurants = [own];
  }

  const api = createApiClient(
    session,
    restaurant ? { tenantId: restaurant.tenant_id, restaurantId: restaurant.id } : undefined,
  );
  return { session, restaurant, restaurants, lockedBySubdomain: Boolean(fromHost), api };
});

/** Same as getTenantContext, for code that cannot work without an active restaurant. */
export async function requireTenant() {
  const ctx = await getTenantContext();
  if (!ctx.restaurant) throw new ApiError(409, "NO_TENANT", "Create a tenant first.");
  return { ...ctx, restaurant: ctx.restaurant };
}
