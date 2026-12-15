export const ROLES = ["staff", "owner", "platform_admin"] as const;
export type Role = (typeof ROLES)[number];

/**
 * What each role may do. Checked in Server Actions and BFF routes, never only in the UI.
 *
 *   staff           works the orders board and marks items sold out, in their own restaurant
 *   owner           also edits the menu, hours and settings of their own restaurant
 *   platform_admin  everything, in every restaurant, plus tenants and user accounts
 */
export const can = {
  workOrders: (_role: Role) => true,
  toggleAvailability: (_role: Role) => true,
  manageRestaurant: (role: Role) => role === "owner" || role === "platform_admin",
  /** Choose this tablet's printer and which existing station it prints as. */
  setUpPrinter: (_role: Role) => true,
  /** Add, rename, switch off and remove the restaurant's print stations. */
  managePrinting: (role: Role) => role === "owner" || role === "platform_admin",
  managePlatform: (role: Role) => role === "platform_admin",
  /** Create, change, disable and delete dashboard accounts, for any restaurant. */
  manageUsers: (role: Role) => role === "platform_admin",
};

export const ROLE_LABEL: Record<Role, string> = {
  staff: "Staff",
  owner: "Owner",
  platform_admin: "Platform admin",
};

export const ROLE_DESCRIPTION: Record<Role, string> = {
  staff: "Works the orders board and marks items sold out.",
  owner: "Also edits the menu, hours and settings of their restaurant.",
  platform_admin: "Full access to every restaurant, tenants and users.",
};

/** Owners and staff belong to exactly one restaurant; platform admins belong to none. */
export const roleNeedsRestaurant = (role: Role) => role !== "platform_admin";
