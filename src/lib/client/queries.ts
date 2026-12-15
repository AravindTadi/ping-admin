"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { TenantRow } from "@/lib/admin/tenants";
import { UsersBundle } from "@/lib/admin/users";
import { ChannelAccount, Menu, PrintStation, Restaurant } from "@/lib/api/schemas";
import { bffGet } from "./fetch";

// Every key carries the restaurant id, so one tenant's cache can never render for another.
export const keys = {
  restaurant: (id: string) => ["restaurant", id] as const,
  menu: (id: string) => ["menu", id] as const,
  printStations: (id: string) => ["print-stations", id] as const,
  tenants: ["admin", "tenants"] as const,
  users: ["admin", "users"] as const,
};

const RestaurantBundle = z.object({ restaurant: Restaurant, channels: z.array(ChannelAccount) });
export type RestaurantBundle = z.infer<typeof RestaurantBundle>;

export function useRestaurantQuery(restaurantId: string) {
  return useQuery({
    queryKey: keys.restaurant(restaurantId),
    queryFn: ({ signal }) => bffGet("/api/bff/restaurant", RestaurantBundle, signal),
  });
}

export function useMenuQuery(restaurantId: string) {
  return useQuery({
    queryKey: keys.menu(restaurantId),
    queryFn: ({ signal }) => bffGet("/api/bff/menu", z.array(Menu), signal),
  });
}

export function useTenantsQuery() {
  return useQuery({
    queryKey: keys.tenants,
    queryFn: ({ signal }) => bffGet("/api/bff/admin/tenants", z.array(TenantRow), signal),
    refetchInterval: 30_000,
  });
}

export function useUsersQuery() {
  return useQuery({
    queryKey: keys.users,
    queryFn: ({ signal }) => bffGet("/api/bff/admin/users", UsersBundle, signal),
  });
}

export function usePrintStationsQuery(restaurantId: string) {
  return useQuery({
    queryKey: keys.printStations(restaurantId),
    queryFn: ({ signal }) => bffGet("/api/bff/print-stations", z.array(PrintStation), signal),
    // "Online" / "Last seen" would go stale without it.
    refetchInterval: 5_000,
  });
}
