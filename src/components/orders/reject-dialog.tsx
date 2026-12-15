"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import type { Order } from "@/lib/api/schemas";
import { cn } from "@/lib/utils";

const QUICK_REASONS = ["We're too busy right now", "An item is sold out", "We're closing soon"];

export function RejectDialog({
  order,
  onClose,
  onConfirm,
}: {
  order: Order | null;
  onClose(): void;
  onConfirm(reason: string): void;
}) {
  const [reason, setReason] = useState("");
  useEffect(() => setReason(""), [order?.id]);
  const trimmed = reason.trim();

  return (
    <Dialog open={Boolean(order)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={order ? `Reject order #${order.order_number}?` : "Reject order"}
        description="The customer gets a WhatsApp message with your reason."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (trimmed) onConfirm(trimmed);
          }}
        >
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-faint">Quick reasons</p>
          <div className="mb-5 flex flex-wrap gap-2">
            {QUICK_REASONS.map((r) => (
              <Button
                key={r}
                variant="outline"
                size="sm"
                className={cn("h-9 rounded-full px-3.5 sm:h-8", reason === r && "border-primary/40 bg-primary/10 text-primary hover:bg-primary/15")}
                onClick={() => setReason(r)}
              >
                {r}
              </Button>
            ))}
          </div>
          <Field label="Reason" htmlFor="reject-reason">
            <Textarea
              id="reject-reason"
              className="min-h-24"
              value={reason}
              maxLength={500}
              autoFocus
              required
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button variant="outline" className="h-11 sm:h-9" onClick={onClose}>
              Keep order
            </Button>
            <Button type="submit" variant="destructive" className="h-11 sm:h-9" disabled={!trimmed}>
              Reject order
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
