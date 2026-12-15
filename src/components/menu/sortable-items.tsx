"use client";

import { useId } from "react";
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import type { MenuItem } from "@/lib/api/schemas";
import { formatMoney } from "@/lib/format";
import { useTenant } from "@/lib/tenant/context";
import { cn } from "@/lib/utils";

interface Props {
  items: MenuItem[];
  canEdit: boolean;
  onReorder(orderedIds: string[]): void;
  onToggle(item: MenuItem, available: boolean): void;
  onEdit(item: MenuItem): void;
}

export function SortableItems({ items, canEdit, onReorder, onToggle, onEdit }: Props) {
  const dndId = useId(); // stable across server and client render
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    // Press-and-hold on touch screens so a scroll on an iPad doesn't pick an item up.
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const ids = items.map((i) => i.id);
    onReorder(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
  }

  return (
    <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
      <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy} disabled={!canEdit}>
        <ul className="divide-y">
          {items.map((item) => (
            <Row key={item.id} item={item} canEdit={canEdit} onToggle={onToggle} onEdit={onEdit} />
          ))}
        </ul>
      </SortableContext>
    </DndContext>
  );
}

function Row({ item, canEdit, onToggle, onEdit }: Omit<Props, "items" | "onReorder"> & { item: MenuItem }) {
  const { locale } = useTenant();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const groups = item.option_groups.length;

  return (
    <li
      ref={setNodeRef}
      data-testid="menu-item"
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "group flex items-center gap-3 px-5 py-3 last:rounded-b-xl",
        isDragging ? "relative z-10 rounded-lg bg-popover shadow-pop ring-1 ring-border last:rounded-b-lg" : "transition-colors hover:bg-muted/40",
      )}
    >
      {canEdit ? (
        <button
          type="button"
          className={cn(
            "-ml-3 -mr-1.5 grid size-9 shrink-0 cursor-grab touch-none place-items-center rounded-md text-faint transition-[opacity,color,background-color] hover:bg-accent hover:text-foreground active:cursor-grabbing",
            // Quiet until the row is hovered or focused; always shown where there is no hover (touch).
          )}
          aria-label={`Reorder ${item.name}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-1.5 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <p className={cn("flex min-h-5.5 items-center gap-2 font-medium", !item.is_available && "text-muted-foreground")}>
            <span className="truncate">{item.name}</span>
            {!item.is_available ? (
              <Badge tone="danger" className="shrink-0">
                Sold out
              </Badge>
            ) : null}
          </p>
          {item.description ? (
            <p className={cn("mt-0.5 truncate text-[13px]", item.is_available ? "text-muted-foreground" : "text-faint")}>{item.description}</p>
          ) : !groups ? (
            <p className="mt-0.5 truncate font-mono text-xs text-faint">{item.code}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {groups ? (
            <Badge tone="neutral" className="order-last sm:order-none">
              {groups} option {groups === 1 ? "group" : "groups"}
            </Badge>
          ) : null}
          <p className={cn("tabular text-right font-medium sm:min-w-16", !item.is_available && "text-muted-foreground")}>
            {formatMoney(item.price_minor, locale)}
          </p>
        </div>
      </div>
      <Switch
        checked={item.is_available}
        onCheckedChange={(checked) => onToggle(item, checked)}
        aria-label={`${item.name} available`}
        className="shrink-0"
      />
      {canEdit ? (
        <Button variant="ghost" size="icon" className="-mr-2 shrink-0" aria-label={`Edit ${item.name}`} onClick={() => onEdit(item)}>
          <Pencil />
        </Button>
      ) : null}
    </li>
  );
}
