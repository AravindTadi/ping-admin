import { z } from "zod";
import { ROLES, roleNeedsRestaurant } from "@/lib/auth/roles";

/** A dashboard account as the Users page sees it. Never carries the password hash. */
export const ManagedUser = z.object({
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  restaurantSlug: z.string().nullable(),
  status: z.enum(["active", "disabled"]),
  createdAt: z.string().nullable(),
  /** The signed-in admin's own row: its role and status are locked. */
  isSelf: z.boolean(),
});
export type ManagedUser = z.infer<typeof ManagedUser>;

export const UsersBundle = z.object({
  users: z.array(ManagedUser),
  /** Restaurants a user can be assigned to (the dropdown). */
  restaurants: z.array(z.object({ slug: z.string(), name: z.string() })),
  /** False when users come from AUTH_USERS_JSON and the page is read-only. */
  writable: z.boolean(),
});
export type UsersBundle = z.infer<typeof UsersBundle>;

const assignment = {
  role: z.enum(ROLES),
  restaurantSlug: z.string().trim().min(1).nullable(),
};

const restaurantMatchesRole = (v: { role: (typeof ROLES)[number]; restaurantSlug: string | null }, ctx: z.RefinementCtx) => {
  if (roleNeedsRestaurant(v.role) && !v.restaurantSlug) {
    ctx.addIssue({ code: "custom", path: ["restaurantSlug"], message: "Choose the restaurant this person works at." });
  }
};

export const CreateUserInput = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address.").max(254),
    name: z.string().trim().min(1, "Enter the person's name.").max(120),
    ...assignment,
  })
  .superRefine(restaurantMatchesRole);
export type CreateUserInput = z.input<typeof CreateUserInput>;

export const UpdateUserInput = z
  .object({
    /** Identifies the account; the email itself cannot be changed. */
    email: z.string().trim().toLowerCase().email(),
    name: z.string().trim().min(1, "Enter the person's name.").max(120),
    status: z.enum(["active", "disabled"]),
    ...assignment,
  })
  .superRefine(restaurantMatchesRole);
export type UpdateUserInput = z.input<typeof UpdateUserInput>;
