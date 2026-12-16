"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { archiveItem, createItem, updateItem } from "@/actions/menu";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Label, Select, Textarea } from "@/components/ui/input";
import { ErrorNote } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import type { ItemInput, MenuCategory, MenuItem } from "@/lib/api/schemas";
import { minorToInput, minorUnitDigits, parseMoney } from "@/lib/format";
import { useTenant } from "@/lib/tenant/context";

export type ItemDialogState =
  | { mode: "create"; category: MenuCategory; sortOrder: number; takenCodes: string[] }
  | { mode: "edit"; category: MenuCategory; item: MenuItem };

interface OptionDraft {
  key: number;
  name: string;
  delta: string;
  // Not editable here, but carried through so saving doesn't reset them.
  isDefault: boolean;
  isAvailable: boolean;
}
interface GroupDraft {
  key: number;
  name: string;
  required: boolean;
  max: string;
  options: OptionDraft[];
}

const overline = "text-[11px] font-medium uppercase tracking-wider text-faint";

let nextKey = 1;
const newOption = (name = "", delta = "", isDefault = false, isAvailable = true): OptionDraft => ({
  key: nextKey++,
  name,
  delta,
  isDefault,
  isAvailable,
});

/** "Burgers" with B01 and B02 taken -> "B03". The API needs a short unique code per item. */
function suggestCode(categoryName: string, taken: string[]): string {
  const letter = (categoryName.match(/[A-Za-z]/)?.[0] ?? "X").toUpperCase();
  const used = new Set(taken.map((c) => c.toUpperCase()));
  for (let n = 1; n < 1000; n++) {
    const code = `${letter}${String(n).padStart(2, "0")}`;
    if (!used.has(code)) return code;
  }
  return `${letter}${Date.now() % 100000}`;
}

export function ItemDialog({
  state,
  categories,
  onClose,
  onSaved,
}: {
  state: ItemDialogState | null;
  /** The categories an existing item can be moved to (its own menu's). */
  categories: MenuCategory[];
  onClose(): void;
  onSaved(): void;
}) {
  const { restaurant } = useTenant();
  const currency = restaurant.currency;
  const item = state?.mode === "edit" ? state.item : null;

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [code, setCode] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [available, setAvailable] = useState(true);
  const [groups, setGroups] = useState<GroupDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // Reset the form each time the dialog opens for a different item.
  useEffect(() => {
    if (!state) return;
    setError(null);
    setConfirmRemove(false);
    setName(item?.name ?? "");
    setDescription(item?.description ?? "");
    setPrice(item ? minorToInput(item.price_minor, currency) : "");
    setCode(item?.code ?? (state.mode === "create" ? suggestCode(state.category.name, state.takenCodes) : ""));
    setCategoryId(state.category.id);
    setAvailable(item?.is_available ?? true);
    setGroups(
      (item?.option_groups ?? []).map((g) => ({
        key: nextKey++,
        name: g.name,
        required: g.min_select > 0,
        max: String(g.max_select),
        options: g.options.map((o) =>
          newOption(o.name, o.price_delta_minor ? minorToInput(o.price_delta_minor, currency) : "", o.is_default, o.is_available),
        ),
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const patchGroup = (key: number, patch: Partial<GroupDraft>) =>
    setGroups((gs) => gs.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  const patchOption = (groupKey: number, key: number, patch: Partial<OptionDraft>) =>
    setGroups((gs) =>
      gs.map((g) => (g.key === groupKey ? { ...g, options: g.options.map((o) => (o.key === key ? { ...o, ...patch } : o)) } : g)),
    );

  function build(): ItemInput | string {
    if (!state) return "Nothing to save.";
    if (!name.trim()) return "Give the item a name.";
    const priceMinor = parseMoney(price, currency);
    if (priceMinor === null || priceMinor < 0) return `Enter the price as a number, like ${minorToInput(1250, currency)}.`;

    const option_groups: ItemInput["option_groups"] = [];
    for (const [gi, g] of groups.entries()) {
      if (!g.name.trim()) return "Every option group needs a name (for example “Size”).";
      const options = g.options.filter((o) => o.name.trim());
      if (options.length === 0) return `Add at least one option to “${g.name.trim()}”.`;
      const max = Number(g.max);
      if (!Number.isInteger(max) || max < 1) return `“${g.name.trim()}”: the most a customer can pick must be 1 or more.`;
      if (max > options.length) return `“${g.name.trim()}” lets customers pick ${max}, but only has ${options.length} option(s).`;
      const built = [];
      for (const [oi, o] of options.entries()) {
        const delta = o.delta.trim() ? parseMoney(o.delta, currency) : 0;
        if (delta === null) return `“${o.name.trim()}”: enter the extra charge as a number, or leave it empty.`;
        built.push({ name: o.name.trim(), price_delta_minor: delta, is_default: o.isDefault, is_available: o.isAvailable, sort_order: oi });
      }
      option_groups.push({ name: g.name.trim(), min_select: g.required ? 1 : 0, max_select: max, sort_order: gi, options: built });
    }

    return {
      category_id: categoryId || state.category.id,
      code: code.trim(),
      name: name.trim(),
      description: description.trim() || null,
      price_minor: priceMinor,
      is_available: available,
      sort_order: state.mode === "edit" ? state.item.sort_order : state.sortOrder,
      option_groups,
    };
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = build();
    if (typeof input === "string") return setError(input);
    setSaving(true);
    setError(null);
    const result = item ? await updateItem(item.id, input) : await createItem(input);
    setSaving(false);
    if (!result.ok) return setError(result.error.message);
    toast.success(item ? "Item saved" : `${result.data.name} added`);
    onSaved();
    onClose();
  }

  async function remove() {
    if (!item) return;
    setSaving(true);
    const result = await archiveItem(item.id);
    setSaving(false);
    if (!result.ok) return setError(result.error.message);
    toast.success(`${item.name} removed from the menu`);
    onSaved();
    onClose();
  }

  const example = minorToInput(1250, currency);

  return (
    <Dialog open={Boolean(state)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent title={item ? "Edit item" : `Add item to ${state?.category.name ?? ""}`} className="sm:max-w-xl">
        <form onSubmit={submit} className="grid gap-6" noValidate>
          <section className="grid gap-4">
            <p className={overline}>Details</p>
            <Field label="Name" htmlFor="item-name">
              <Input id="item-name" value={name} maxLength={200} autoFocus onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Description" htmlFor="item-description" hint="Shown to customers and used by the ordering assistant.">
              <Textarea id="item-description" value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            {item && categories.length > 1 ? (
              <Field label="Category" htmlFor="item-category">
                <Select id="item-category" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
          </section>

          <section className="grid gap-4 border-t pt-5">
            <p className={overline}>Pricing and availability</p>
            <div className="grid grid-cols-2 gap-4">
              <Field label={`Price (${currency})`} htmlFor="item-price">
                <Input
                  id="item-price"
                  className="tabular"
                  value={price}
                  inputMode={minorUnitDigits(currency) ? "decimal" : "numeric"}
                  placeholder={example}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </Field>
              {state?.mode === "create" ? (
                <Field label="Code" htmlFor="item-code" hint="Short reference. Can't be changed later.">
                  <Input id="item-code" className="font-mono" value={code} maxLength={16} onChange={(e) => setCode(e.target.value)} />
                </Field>
              ) : (
                <Field label="Code" htmlFor="item-code">
                  <Input id="item-code" className="font-mono" value={code} disabled readOnly />
                </Field>
              )}
            </div>
            <div className="flex items-center justify-between gap-4 rounded-lg border bg-muted/40 px-3.5 py-3">
              <div className="grid min-w-0 gap-1.5">
                <Label htmlFor="item-available">Available</Label>
                <p className="text-xs text-muted-foreground">Switch off when it&apos;s sold out.</p>
              </div>
              <Switch id="item-available" checked={available} onCheckedChange={setAvailable} />
            </div>
          </section>

          <fieldset className="min-w-0 border-t pt-5">
            <legend className={`${overline} float-left mb-1 w-full p-0`}>Options</legend>
            <p className="clear-both text-[13px] leading-relaxed text-muted-foreground">
              Choices a customer makes when ordering this item, such as a size or extras.
            </p>
            <div className="mt-4 grid gap-3">
              {groups.map((g) => (
                <div key={g.key} className="rounded-lg border bg-muted/40" data-testid="option-group">
                  <div className="grid gap-3 p-3.5">
                    <div className="flex items-end gap-2">
                      <Field label="Group name" htmlFor={`g-${g.key}`} className="min-w-0 flex-1">
                        <Input id={`g-${g.key}`} value={g.name} placeholder="Size" onChange={(e) => patchGroup(g.key, { name: e.target.value })} />
                      </Field>
                      <Field label="Pick up to" htmlFor={`gmax-${g.key}`} className="w-20 shrink-0 sm:w-24">
                        <Input
                          id={`gmax-${g.key}`}
                          className="tabular"
                          value={g.max}
                          inputMode="numeric"
                          onChange={(e) => patchGroup(g.key, { max: e.target.value })}
                        />
                      </Field>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-10 shrink-0 hover:bg-destructive/10 hover:text-destructive sm:size-9"
                        aria-label={`Remove option group ${g.name || ""}`}
                        onClick={() => setGroups((gs) => gs.filter((x) => x.key !== g.key))}
                      >
                        <Trash2 />
                      </Button>
                    </div>
                    <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2.5 text-[13px] font-medium">
                      <Switch checked={g.required} onCheckedChange={(required) => patchGroup(g.key, { required })} />
                      Customer must choose
                    </label>
                  </div>
                  <div className="grid gap-2 border-t p-3.5">
                    {g.options.length ? (
                      <div aria-hidden className={`${overline} flex items-center gap-2`}>
                        <span className="min-w-0 flex-1">Option</span>
                        <span className="w-24 shrink-0 sm:w-28">Extra charge</span>
                        <span className="w-10 shrink-0 sm:w-9" />
                      </div>
                    ) : null}
                    {g.options.map((o, index) => (
                      <div key={o.key} className="flex items-center gap-2">
                        <Input
                          aria-label={`Option ${index + 1} name`}
                          className="min-w-0 flex-1"
                          value={o.name}
                          placeholder={index === 0 ? "Regular" : "Large"}
                          onChange={(e) => patchOption(g.key, o.key, { name: e.target.value })}
                        />
                        <Input
                          aria-label={`Option ${index + 1} extra charge`}
                          className="tabular w-24 shrink-0 sm:w-28"
                          value={o.delta}
                          inputMode="decimal"
                          placeholder="+0.00"
                          onChange={(e) => patchOption(g.key, o.key, { delta: e.target.value })}
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-10 shrink-0 hover:bg-destructive/10 hover:text-destructive sm:size-9"
                          aria-label={`Remove option ${o.name || index + 1}`}
                          onClick={() => patchGroup(g.key, { options: g.options.filter((x) => x.key !== o.key) })}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    ))}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-ml-2.5 h-9 w-fit"
                      onClick={() => patchGroup(g.key, { options: [...g.options, newOption()] })}
                    >
                      <Plus /> Add option
                    </Button>
                  </div>
                </div>
              ))}
              <Button
                variant="outline"
                className="w-fit"
                onClick={() =>
                  setGroups((gs) => [...gs, { key: nextKey++, name: "", required: true, max: "1", options: [newOption(), newOption()] }])
                }
              >
                <Plus /> Add option group
              </Button>
            </div>
          </fieldset>

          {/* From sm up the actions stay pinned to the bottom of the dialog while the form scrolls.
              The error lives in the same bar so it is always in view next to the button that raised it. */}
          <div className="z-10 -mx-5 -mb-5 border-t bg-popover px-5 pb-5 sm:sticky sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-6 [&>div]:mt-4">
            {error ? <ErrorNote message={error} /> : null}
            <DialogFooter>
              {item ? (
                confirmRemove ? (
                  <Button variant="destructive" className="min-w-0 sm:mr-auto" disabled={saving} onClick={remove}>
                    <span className="truncate">Yes, remove {item.name}</span>
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive sm:mr-auto"
                    onClick={() => setConfirmRemove(true)}
                  >
                    Remove from menu
                  </Button>
                )
              ) : null}
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : item ? "Save item" : "Add item"}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
