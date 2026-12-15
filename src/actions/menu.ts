"use server";

import { z } from "zod";
import { type ActionResult, ApiError, toActionError } from "@/lib/api/errors";
import { ItemInput, Menu, MenuCategory, MenuItem } from "@/lib/api/schemas";
import { can } from "@/lib/auth/roles";
import { requireTenant } from "@/lib/tenant/server";

async function ownerScope() {
  const ctx = await requireTenant();
  if (!can.manageRestaurant(ctx.session.user.role)) {
    throw new ApiError(403, "FORBIDDEN", "Only the restaurant owner can edit the menu.");
  }
  return ctx;
}

const id = (value: string) => encodeURIComponent(z.string().min(1).parse(value));
const Name = z.string().trim().min(1, "Name is required").max(200);

export async function createMenu(name: string): Promise<ActionResult<Menu>> {
  try {
    const { api } = await ownerScope();
    return { ok: true, data: await api.request("~/menus", { method: "POST", body: { name: Name.parse(name) }, schema: Menu }) };
  } catch (err) {
    return toActionError(err);
  }
}

export async function createCategory(menuId: string, name: string, sortOrder: number): Promise<ActionResult<MenuCategory>> {
  try {
    const { api } = await ownerScope();
    const data = await api.request(`~/menus/${id(menuId)}/categories`, {
      method: "POST",
      body: { name: Name.parse(name), sort_order: sortOrder },
      schema: MenuCategory,
    });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function renameCategory(categoryId: string, name: string): Promise<ActionResult<MenuCategory>> {
  try {
    const { api } = await ownerScope();
    const data = await api.request(`~/categories/${id(categoryId)}`, {
      method: "PATCH",
      body: { name: Name.parse(name) },
      schema: MenuCategory,
    });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function deleteCategory(categoryId: string): Promise<ActionResult<null>> {
  try {
    const { api } = await ownerScope();
    await api.request(`~/categories/${id(categoryId)}`, { method: "DELETE" });
    return { ok: true, data: null };
  } catch (err) {
    return toActionError(err);
  }
}

export async function createItem(input: ItemInput): Promise<ActionResult<MenuItem>> {
  try {
    const { api } = await ownerScope();
    const data = await api.request("~/items", { method: "POST", body: ItemInput.parse(input), schema: MenuItem });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function updateItem(itemId: string, input: ItemInput): Promise<ActionResult<MenuItem>> {
  try {
    const { api } = await ownerScope();
    // The item code is immutable in the API, so it is not part of an update.
    const { code: _code, ...body } = ItemInput.parse(input);
    const data = await api.request(`~/items/${id(itemId)}`, { method: "PATCH", body, schema: MenuItem });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

/** The API archives rather than deletes, so past orders keep pointing at the item. */
export async function archiveItem(itemId: string): Promise<ActionResult<null>> {
  try {
    const { api } = await ownerScope();
    await api.request(`~/items/${id(itemId)}`, { method: "DELETE" });
    return { ok: true, data: null };
  } catch (err) {
    return toActionError(err);
  }
}

/** Staff may 86 an item mid-service, so this one is not owner-only. */
export async function setItemAvailability(itemId: string, isAvailable: boolean): Promise<ActionResult<MenuItem>> {
  try {
    const { api } = await requireTenant();
    const data = await api.request(`~/items/${id(itemId)}/availability`, {
      method: "PATCH",
      body: { is_available: z.boolean().parse(isAvailable) },
      schema: MenuItem,
    });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

/** Persists a drag-to-reorder: each item's sort_order becomes its position in the list. */
export async function reorderItems(orderedItemIds: string[]): Promise<ActionResult<null>> {
  try {
    const { api } = await ownerScope();
    const ids = z.array(z.string().min(1)).max(500).parse(orderedItemIds);
    await Promise.all(
      ids.map((itemId, index) =>
        api.request(`~/items/${id(itemId)}`, { method: "PATCH", body: { sort_order: index }, schema: MenuItem }),
      ),
    );
    return { ok: true, data: null };
  } catch (err) {
    return toActionError(err);
  }
}
