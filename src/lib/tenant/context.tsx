"use client";

import { createContext, useContext, useMemo } from "react";
import type { Restaurant } from "@/lib/api/schemas";
import type { Role } from "@/lib/auth/roles";
import { localeOf, type Locale } from "@/lib/format";

export interface TenantValue {
  /** null only for a platform admin on a platform with no tenants yet. */
  restaurant: Restaurant | null;
  restaurants: { id: string; name: string; slug: string }[];
  lockedBySubdomain: boolean;
  user: { name: string; email: string; role: Role };
}

const TenantContext = createContext<TenantValue | null>(null);

export function TenantProvider({ value, children }: { value: TenantValue; children: React.ReactNode }) {
  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

export function useSessionTenant(): TenantValue {
  const ctx = useContext(TenantContext);
  if (!ctx) throw new Error("useSessionTenant must be used inside the dashboard layout");
  return ctx;
}

/** The active restaurant plus the locale every formatter must use. Throws if there is none. */
export function useTenant(): { restaurant: Restaurant; locale: Locale; role: Role } {
  const ctx = useSessionTenant();
  if (!ctx.restaurant) throw new Error("No active tenant");
  const restaurant = ctx.restaurant;
  const locale = useMemo(() => localeOf(restaurant), [restaurant]);
  return { restaurant, locale, role: ctx.user.role };
}
