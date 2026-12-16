"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BookOpen, LayoutList, Pencil, Plus, Trash2, UtensilsCrossed } from "lucide-react";
import { toast } from "sonner";
import { createCategory, createMenu, deleteCategory, renameCategory, reorderItems, setItemAvailability } from "@/actions/menu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge, Card, CardHeader, EmptyState, ErrorNote, PageHeader, Skeleton } from "@/components/ui/misc";
import type { Menu, MenuCategory, MenuItem } from "@/lib/api/schemas";
import type { ActionResult } from "@/lib/api/errors";
import { can } from "@/lib/auth/roles";
import { keys, useMenuQuery } from "@/lib/client/queries";
import { useTenant } from "@/lib/tenant/context";
import { ItemDialog, type ItemDialogState } from "./item-dialog";
import { SortableItems } from "./sortable-items";

export function MenuEditor() {
  const { restaurant, role } = useTenant();
  const canEdit = can.manageRestaurant(role);
  const queryClient = useQueryClient();
  const menuKey = keys.menu(restaurant.id);
  const query = useMenuQuery(restaurant.id);

  const [menuId, setMenuId] = useState<string | null>(null);
  const [itemDialog, setItemDialog] = useState<ItemDialogState | null>(null);
  const [nameDialog, setNameDialog] = useState<{ category: MenuCategory | null } | null>(null);
  const [deleting, setDeleting] = useState<MenuCategory | null>(null);
  const [busy, setBusy] = useState(false);

  const menus = query.data ?? [];
  const menu = menus.find((m) => m.id === menuId) ?? menus[0] ?? null;
  const reload = () => queryClient.invalidateQueries({ queryKey: menuKey });

  /** Runs a Server Action, reports failure, and refreshes the menu either way. */
  async function run<T>(action: Promise<ActionResult<T>>, success?: string): Promise<boolean> {
    setBusy(true);
    try {
      const result = await action;
      if (!result.ok) toast.error(result.error.message);
      else if (success) toast.success(success);
      await reload();
      return result.ok;
    } finally {
      setBusy(false);
    }
  }

  const patchItems = (categoryId: string, update: (items: MenuItem[]) => MenuItem[]) =>
    queryClient.setQueryData<Menu[]>(menuKey, (prev) =>
      prev?.map((m) => ({
        ...m,
        categories: m.categories.map((c) => (c.id === categoryId ? { ...c, items: update(c.items) } : c)),
      })),
    );

  async function toggleAvailability(item: MenuItem, available: boolean) {
    patchItems(item.category_id, (items) => items.map((i) => (i.id === item.id ? { ...i, is_available: available } : i)));
    const result = await setItemAvailability(item.id, available);
    if (!result.ok) {
      toast.error(result.error.message);
      await reload();
    }
  }

  async function reorder(category: MenuCategory, orderedIds: string[]) {
    const byId = new Map(category.items.map((i) => [i.id, i]));
    patchItems(category.id, (items) => [
      ...orderedIds.map((id, index) => ({ ...byId.get(id)!, sort_order: index })),
      ...items.filter((i) => !orderedIds.includes(i.id)), // archived items keep their place
    ]);
    const result = await reorderItems(orderedIds);
    if (!result.ok) {
      toast.error(`Couldn't save the new order: ${result.error.message}`);
      await reload();
    }
  }

  if (query.isLoading) {
    return (
      <div aria-busy="true">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="grid gap-2.5">
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-4 w-72 max-w-full" />
          </div>
          <Skeleton className="h-9 w-32" />
        </div>
        <div className="grid gap-6">
          {[4, 3].map((rows, card) => (
            <Card key={card}>
              <div className="flex items-center justify-between gap-4 border-b px-5 pb-4 pt-5">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-5 w-16 rounded-full" />
              </div>
              <ul className="divide-y">
                {Array.from({ length: rows }, (_, row) => (
                  <li key={row} className="flex items-center gap-4 px-5 py-3.5">
                    <div className="grid min-w-0 flex-1 gap-2">
                      <Skeleton className="h-4 w-40 max-w-full" />
                      <Skeleton className="h-3.5 w-64 max-w-full" />
                    </div>
                    <Skeleton className="h-4 w-14" />
                    <Skeleton className="h-5 w-9 rounded-full" />
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      </div>
    );
  }
  if (query.error) return <ErrorNote message={query.error.message} onRetry={() => query.refetch()} />;

  const deletingLive = deleting?.items.filter((i) => !i.is_archived).length ?? 0;
  const allCodes = menus.flatMap((m) => m.categories.flatMap((c) => c.items.map((i) => i.code)));

  return (
    <div>
      <PageHeader
        title="Menu"
        description={
          canEdit
            ? "Changes go live for WhatsApp customers as soon as you save."
            : "Switch an item off when it sells out. Ask the owner to change anything else."
        }
        actions={
          <>
            {menus.length > 1 ? (
              <Select aria-label="Menu" className="w-auto" value={menu?.id ?? ""} onChange={(e) => setMenuId(e.target.value)}>
                {menus.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.is_active ? "" : " (inactive)"}
                  </option>
                ))}
              </Select>
            ) : null}
            {canEdit && menu ? (
              <Button onClick={() => setNameDialog({ category: null })}>
                <Plus /> Add category
              </Button>
            ) : null}
          </>
        }
      />

      {!menu ? (
        <Card>
          <EmptyState
            icon={<BookOpen />}
            title="No menu yet"
            description="Create one, then add categories and items to it."
            action={
              canEdit ? (
                <Button disabled={busy} onClick={() => run(createMenu("Main Menu"), "Menu created")}>
                  Create menu
                </Button>
              ) : null
            }
          />
        </Card>
      ) : menu.categories.length === 0 ? (
        <Card>
          <EmptyState
            icon={<LayoutList />}
            title="This menu has no categories yet."
            description="Add one such as “Starters” or “Drinks”."
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6">
          {menu.categories.map((category) => {
            const items = category.items.filter((i) => !i.is_archived).sort((a, b) => a.sort_order - b.sort_order);
            return (
              <Card key={category.id} data-testid="menu-category" data-category={category.name}>
                <CardHeader
                  divided
                  className="items-center"
                  title={category.name}
                  actions={
                    <>
                      <Badge tone="neutral" className="tabular">
                        {items.length} {items.length === 1 ? "item" : "items"}
                      </Badge>
                      {canEdit ? (
                        <>
                          <div className="flex items-center">
                            <Button variant="ghost" size="icon" aria-label={`Rename ${category.name}`} onClick={() => setNameDialog({ category })}>
                              <Pencil />
                            </Button>
                            <Button variant="ghost" size="icon" aria-label={`Delete ${category.name}`} onClick={() => setDeleting(category)}>
                              <Trash2 />
                            </Button>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-9"
                            onClick={() => setItemDialog({ mode: "create", category, sortOrder: items.length, takenCodes: allCodes })}
                          >
                            <Plus /> Add item
                          </Button>
                        </>
                      ) : null}
                    </>
                  }
                />
                {items.length === 0 ? (
                  <EmptyState icon={<UtensilsCrossed />} title="No items in this category." className="py-10" />
                ) : (
                  <SortableItems
                    items={items}
                    canEdit={canEdit}
                    onReorder={(ids) => reorder(category, ids)}
                    onToggle={toggleAvailability}
                    onEdit={(item) => setItemDialog({ mode: "edit", category, item })}
                  />
                )}
              </Card>
            );
          })}
        </div>
      )}

      <ItemDialog state={itemDialog} categories={menu?.categories ?? []} onClose={() => setItemDialog(null)} onSaved={reload} />

      <CategoryNameDialog
        state={nameDialog}
        busy={busy}
        onClose={() => setNameDialog(null)}
        onSubmit={async (name) => {
          if (!menu || !nameDialog) return;
          const ok = nameDialog.category
            ? await run(renameCategory(nameDialog.category.id, name))
            : await run(createCategory(menu.id, name, menu.categories.length), "Category added");
          if (ok) setNameDialog(null);
        }}
      />

      <Dialog open={Boolean(deleting)} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent
          title={`Delete “${deleting?.name}”?`}
          description={
            deletingLive
              ? `It still has ${deletingLive} ${deletingLive === 1 ? "item" : "items"}, and only an empty category can be deleted. Move ${deletingLive === 1 ? "it" : "them"} to another category (Edit item, then Category) or remove ${deletingLive === 1 ? "it" : "them"} from the menu first.`
              : "This can't be undone. Past orders are not affected."
          }
        >
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (deleting && (await run(deleteCategory(deleting.id), "Category deleted"))) setDeleting(null);
              }}
            >
              Delete category
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CategoryNameDialog({
  state,
  busy,
  onClose,
  onSubmit,
}: {
  state: { category: MenuCategory | null } | null;
  busy: boolean;
  onClose(): void;
  onSubmit(name: string): void;
}) {
  return (
    <Dialog open={Boolean(state)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={state?.category ? "Rename category" : "Add category"}>
        <form
          key={state?.category?.id ?? "new"}
          onSubmit={(e) => {
            e.preventDefault();
            const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
            if (name) onSubmit(name);
          }}
        >
          <Field label="Category name" htmlFor="category-name">
            <Input id="category-name" name="name" defaultValue={state?.category?.name ?? ""} maxLength={200} required autoFocus />
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {state?.category ? "Save" : "Add category"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
