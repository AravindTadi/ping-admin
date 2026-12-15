import type { UsersBundle } from "@/lib/admin/users";
import { bffRoute, forbid } from "@/lib/api/bff";
import { can } from "@/lib/auth/roles";
import { sameEmail, userStore } from "@/lib/auth/users";
import { getTenantContext } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";

export const GET = bffRoute(async (): Promise<UsersBundle> => {
  const { session, restaurants } = await getTenantContext();
  if (!can.manageUsers(session.user.role)) forbid("Only platform admins can manage users.");

  const self = session.user.email ?? "";
  const users = await userStore.list();
  return {
    // Mapped field by field so the password hash can never be added to the response by accident.
    users: users
      .map((u) => ({
        email: u.email,
        name: u.name,
        role: u.role,
        restaurantSlug: u.restaurantSlug,
        status: u.status,
        createdAt: u.createdAt,
        isSelf: sameEmail(u.email, self),
      }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.email.localeCompare(b.email)),
    restaurants: restaurants.map((r) => ({ slug: r.slug, name: r.name })).sort((a, b) => a.name.localeCompare(b.name)),
    writable: userStore.writable,
  };
});
