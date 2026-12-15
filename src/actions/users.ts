"use server";

import { z } from "zod";
import { CreateUserInput, type ManagedUser, UpdateUserInput } from "@/lib/admin/users";
import { createApiClient } from "@/lib/api/client";
import { type ActionResult, ApiError, toActionError } from "@/lib/api/errors";
import { Restaurant } from "@/lib/api/schemas";
import { can, roleNeedsRestaurant, type Role } from "@/lib/auth/roles";
import {
  generateTemporaryPassword,
  hashPassword,
  nextSessionEpoch,
  sameEmail,
  type UserRecord,
  userStore,
} from "@/lib/auth/users";
import { requireSession } from "@/lib/tenant/server";
import type { Session } from "next-auth";

/** Every action here starts with this: a live session whose current role may manage users. */
async function adminSession(): Promise<Session> {
  const session = await requireSession();
  if (!can.manageUsers(session.user.role)) throw new ApiError(403, "FORBIDDEN", "Only platform admins can manage users.");
  return session;
}

/** Owners and staff must point at a restaurant that exists; platform admins at none. */
async function resolveRestaurantSlug(session: Session, role: Role, slug: string | null): Promise<string | null> {
  if (!roleNeedsRestaurant(role)) return null;
  const restaurants = await createApiClient(session).request("/v1/restaurants", { schema: z.array(Restaurant) });
  const match = restaurants.find((r) => r.slug === slug);
  if (!match) throw new ApiError(422, "UNKNOWN_RESTAURANT", "Choose a restaurant from the list.");
  return match.slug;
}

/**
 * Re-checks the caller against the list a change is about to be applied to. adminSession()
 * ran before the slow steps (backend call, password hash); an admin who was disabled, demoted
 * or signed out in between must not have a change that was already in flight go through.
 */
function assertStillAdmin(users: UserRecord[], session: Session) {
  const actor = users.find((u) => sameEmail(u.email, session.user.email ?? ""));
  if (!actor || actor.status !== "active" || actor.sessionEpoch !== session.user.sessionEpoch || !can.manageUsers(actor.role)) {
    throw new ApiError(403, "FORBIDDEN", "Only platform admins can manage users.");
  }
}

const isActiveAdmin = (u: UserRecord) => u.role === "platform_admin" && u.status === "active";

/** Refuses a change that would leave nobody able to manage the platform. */
function keepOneAdmin(before: UserRecord[], after: UserRecord[]) {
  if (before.some(isActiveAdmin) && !after.some(isActiveAdmin)) {
    throw new ApiError(409, "LAST_ADMIN", "This is the only active platform admin. Add another one first.");
  }
}

const toManaged = (u: UserRecord, self: string): ManagedUser => ({
  email: u.email,
  name: u.name,
  role: u.role,
  restaurantSlug: u.restaurantSlug,
  status: u.status,
  createdAt: u.createdAt,
  isSelf: sameEmail(u.email, self),
});

export interface UserWithPassword {
  user: ManagedUser;
  /** Shown to the admin once, to pass on. Only its hash is stored. */
  temporaryPassword: string;
}

export async function createUser(input: CreateUserInput): Promise<ActionResult<UserWithPassword>> {
  try {
    const session = await adminSession();
    const body = CreateUserInput.parse(input);
    const restaurantSlug = await resolveRestaurantSlug(session, body.role, body.restaurantSlug);
    const temporaryPassword = generateTemporaryPassword();
    const record: UserRecord = {
      email: body.email,
      name: body.name,
      role: body.role,
      restaurantSlug,
      passwordHash: await hashPassword(temporaryPassword),
      status: "active",
      sessionEpoch: nextSessionEpoch(),
      createdAt: new Date().toISOString(),
      mustChangePassword: true,
    };
    const user = await userStore.mutate((users) => {
      assertStillAdmin(users, session);
      if (users.some((u) => sameEmail(u.email, record.email))) {
        throw new ApiError(409, "EMAIL_TAKEN", "Someone already has an account with this email.");
      }
      return { users: [...users, record], result: record };
    });
    return { ok: true, data: { user: toManaged(user, session.user.email ?? ""), temporaryPassword } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function updateUser(input: UpdateUserInput): Promise<ActionResult<ManagedUser>> {
  try {
    const session = await adminSession();
    const self = session.user.email ?? "";
    const body = UpdateUserInput.parse(input);
    const restaurantSlug = await resolveRestaurantSlug(session, body.role, body.restaurantSlug);
    const user = await userStore.mutate((users) => {
      assertStillAdmin(users, session);
      const current = users.find((u) => sameEmail(u.email, body.email));
      if (!current) throw new ApiError(404, "USER_NOT_FOUND", "That account no longer exists.");
      if (sameEmail(current.email, self) && (body.role !== current.role || body.status !== current.status)) {
        throw new ApiError(403, "SELF_CHANGE", "You can't change your own role or disable your own account.");
      }
      const next: UserRecord = {
        ...current,
        name: body.name,
        role: body.role,
        restaurantSlug,
        status: body.status,
        // Disabling ends open sessions for good: re-enabling later must not bring them back.
        sessionEpoch: body.status === current.status ? current.sessionEpoch : nextSessionEpoch(current.sessionEpoch),
      };
      const after = users.map((u) => (u === current ? next : u));
      keepOneAdmin(users, after);
      return { users: after, result: next };
    });
    return { ok: true, data: toManaged(user, self) };
  } catch (err) {
    return toActionError(err);
  }
}

/**
 * Sets a new one-time password and signs the user out everywhere. Not for your own account:
 * it would end the session showing you the new password before you could read it.
 */
export async function resetUserPassword(email: string): Promise<ActionResult<UserWithPassword>> {
  try {
    const session = await adminSession();
    const target = z.string().email().parse(email);
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const user = await userStore.mutate((users) => {
      assertStillAdmin(users, session);
      const current = users.find((u) => sameEmail(u.email, target));
      if (!current) throw new ApiError(404, "USER_NOT_FOUND", "That account no longer exists.");
      if (sameEmail(current.email, session.user.email ?? "")) {
        throw new ApiError(403, "SELF_CHANGE", "Ask another platform admin to reset your password.");
      }
      const next: UserRecord = {
        ...current,
        passwordHash,
        mustChangePassword: true,
        sessionEpoch: nextSessionEpoch(current.sessionEpoch),
      };
      return { users: users.map((u) => (u === current ? next : u)), result: next };
    });
    return { ok: true, data: { user: toManaged(user, session.user.email ?? ""), temporaryPassword } };
  } catch (err) {
    return toActionError(err);
  }
}

export async function deleteUser(email: string): Promise<ActionResult<null>> {
  try {
    const session = await adminSession();
    const self = session.user.email ?? "";
    const target = z.string().email().parse(email);
    await userStore.mutate((users) => {
      assertStillAdmin(users, session);
      const current = users.find((u) => sameEmail(u.email, target));
      if (!current) throw new ApiError(404, "USER_NOT_FOUND", "That account no longer exists.");
      if (sameEmail(current.email, self)) throw new ApiError(403, "SELF_CHANGE", "You can't delete your own account.");
      const after = users.filter((u) => u !== current);
      keepOneAdmin(users, after);
      return { users: after, result: null };
    });
    return { ok: true, data: null };
  } catch (err) {
    return toActionError(err);
  }
}
