"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Plus, Store } from "lucide-react";
import { toast } from "sonner";
import { createTenant, selectTenant, setTenantAccepting } from "@/actions/tenants";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge, Card, EmptyState, ErrorNote, PageHeader, Skeleton, type Tone } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { type CreateTenantInput, PROVIDER_LABEL, PROVIDERS, type Provider, type TenantRow } from "@/lib/admin/tenants";
import { keys, useTenantsQuery } from "@/lib/client/queries";
import { formatPhone } from "@/lib/format";
import { useSessionTenant } from "@/lib/tenant/context";

/** Badge colour for a tenant's lifecycle status. Unknown values stay neutral. */
function statusTone(status: string): Tone {
  const s = status.toLowerCase();
  if (s === "active" || s === "accepting") return "success";
  if (s === "paused" || s === "suspended") return "warning";
  return "neutral";
}

const TH = "h-10 whitespace-nowrap px-5 text-[11px] font-medium uppercase tracking-wider text-faint";

const CURRENCIES = ["USD", "CAD", "MXN", "GBP", "EUR", "AUD", "NZD", "INR", "AED", "SGD", "BRL", "ZAR", "JPY"];

export function TenantsAdmin() {
  const { lockedBySubdomain } = useSessionTenant();
  const router = useRouter();
  const queryClient = useQueryClient();
  const query = useTenantsQuery();
  const [creating, setCreating] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const rows = query.data ?? [];
  const totalToday = rows.reduce((sum, r) => sum + (r.ordersToday ?? 0), 0);

  async function toggle(row: TenantRow, accepting: boolean) {
    setPendingId(row.restaurantId);
    const result = await setTenantAccepting(row.restaurantId, accepting);
    setPendingId(null);
    if (!result.ok) return void toast.error(result.error.message);
    queryClient.setQueryData<TenantRow[]>(keys.tenants, (prev) =>
      prev?.map((r) => (r.restaurantId === row.restaurantId ? { ...r, isAcceptingOrders: accepting } : r)),
    );
    toast.success(accepting ? `${row.name} is taking orders again` : `Ordering stopped for ${row.name}`);
    router.refresh();
  }

  async function open(row: TenantRow) {
    setPendingId(row.restaurantId);
    const result = await selectTenant(row.restaurantId);
    setPendingId(null);
    if (!result.ok) return void toast.error(result.error.message);
    queryClient.clear();
    router.push("/orders");
    router.refresh();
  }

  return (
    <div>
      <PageHeader
        title="Tenants"
        description={
          query.data
            ? `${rows.length} ${rows.length === 1 ? "restaurant" : "restaurants"} · ${totalToday} ${totalToday === 1 ? "order" : "orders"} today`
            : "Every restaurant on Pingora."
        }
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus /> New tenant
          </Button>
        }
      />

      {query.isLoading ? (
        <Card className="overflow-hidden">
          <div aria-hidden className="hidden h-10 border-b bg-muted/40 md:block" />
          <div className="divide-y">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-4 md:px-5">
                <div className="grid min-w-0 flex-1 gap-2">
                  <Skeleton className="h-4 w-40 max-w-full" />
                  <Skeleton className="h-3 w-56 max-w-full" />
                </div>
                <Skeleton className="hidden h-5 w-16 rounded-full md:block" />
                <Skeleton className="hidden h-5 w-28 rounded-full md:block" />
                <Skeleton className="h-4 w-8" />
                <Skeleton className="h-5 w-9 rounded-full" />
                <Skeleton className="h-8 w-16" />
              </div>
            ))}
          </div>
        </Card>
      ) : query.error ? (
        <ErrorNote message={query.error.message} onRetry={() => query.refetch()} />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState icon={<Store />} title="No tenants yet" description="Create the first one to get a restaurant ordering." />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            {/* One set of markup: a real table from md up, stacked rows (a small grid per tenant) below it. */}
            <table className="block w-full text-sm md:table">
              <thead className="hidden md:table-header-group">
                <tr className="border-b bg-muted/40 text-left">
                  <th className={TH}>Restaurant</th>
                  <th className={TH}>Status</th>
                  <th className={TH}>Provider</th>
                  <th className={`${TH} text-right`}>Orders today</th>
                  <th className={TH}>Taking orders</th>
                  <th className={TH} />
                </tr>
              </thead>
              <tbody className="block divide-y md:table-row-group">
                {rows.map((row) => {
                  const channel = row.channels[0];
                  return (
                    <tr
                      key={row.restaurantId}
                      data-testid="tenant-row"
                      className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-3 px-4 py-4 transition-colors hover:bg-muted/40 md:table-row md:p-0"
                    >
                      <td className="col-span-2 block min-w-0 md:table-cell md:max-w-72 md:px-5 md:py-3.5">
                        <p className="truncate font-medium">{row.name}</p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {row.slug} · {row.timezone.replace(/_/g, " ")} · {row.currency}
                        </p>
                      </td>
                      <td className="block justify-self-end md:table-cell md:px-5 md:py-3.5">
                        <Badge tone={statusTone(row.status)} dot className="capitalize">
                          {row.status}
                        </Badge>
                      </td>
                      <td className="col-span-3 block min-w-0 md:table-cell md:px-5 md:py-3.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 md:flex-col md:flex-nowrap md:items-start">
                          <Badge tone="neutral">{PROVIDER_LABEL[row.provider]}</Badge>
                          <p className="tabular whitespace-nowrap text-xs text-muted-foreground">
                            {channel
                              ? channel.display_phone
                                ? formatPhone(channel.display_phone, row.country)
                                : `ID ${channel.external_id}`
                              : "No number connected"}
                          </p>
                        </div>
                      </td>
                      <td className="tabular flex min-w-0 items-baseline gap-1.5 font-medium md:table-cell md:px-5 md:py-3.5 md:text-right">
                        {row.ordersToday === null ? (
                          <span className="truncate text-[13px] font-normal text-muted-foreground" title="Couldn't load this count">
                            unavailable
                          </span>
                        ) : (
                          `${row.ordersToday}${row.ordersTodayCapped ? "+" : ""}`
                        )}
                        <span aria-hidden className="truncate text-xs font-normal text-muted-foreground md:hidden">
                          today
                        </span>
                      </td>
                      <td className="block md:table-cell md:px-5 md:py-3.5">
                        <div className="flex items-center gap-2">
                          <span aria-hidden className="text-xs text-muted-foreground md:hidden">
                            Taking orders
                          </span>
                          <Switch
                            className="relative after:absolute after:-inset-x-1 after:-inset-y-2.5"
                            checked={row.isAcceptingOrders}
                            disabled={pendingId === row.restaurantId}
                            aria-label={`${row.name} taking orders`}
                            onCheckedChange={(on) => toggle(row, on)}
                          />
                        </div>
                      </td>
                      <td className="block md:table-cell md:px-5 md:py-3.5 md:text-right">
                        {lockedBySubdomain ? null : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-9"
                            disabled={pendingId === row.restaurantId}
                            onClick={() => open(row)}
                          >
                            Open
                            <ArrowUpRight aria-hidden className="text-muted-foreground" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <CreateTenantDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={() => {
          void queryClient.invalidateQueries({ queryKey: keys.tenants });
          router.refresh();
        }}
      />
    </div>
  );
}

function CreateTenantDialog({ open, onClose, onCreated }: { open: boolean; onClose(): void; onCreated(): void }) {
  const [provider, setProvider] = useState<Provider>("meta");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const zones = useMemo(() => Intl.supportedValuesOf("timeZone"), []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const input: CreateTenantInput = {
      name: String(f.get("name") ?? ""),
      timezone: String(f.get("timezone") ?? ""),
      currency: String(f.get("currency") ?? ""),
      provider,
      phoneNumberId: String(f.get("phoneNumberId") ?? ""),
      displayPhone: String(f.get("displayPhone") ?? ""),
    };
    if (input.name.trim().length < 2) return setError("Give the restaurant a name.");
    setSaving(true);
    setError(null);
    const result = await createTenant(input);
    setSaving(false);
    if (!result.ok) {
      onCreated(); // a partial create may still have added rows
      return setError(result.error.message);
    }
    if (result.data.channelWarning) {
      toast.warning(`${result.data.restaurant.name} was created, but its number wasn't connected: ${result.data.channelWarning}`);
    } else {
      toast.success(`${result.data.restaurant.name} created`);
    }
    onCreated();
    onClose();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="New tenant" description="Creates the tenant, its restaurant and, if you give a number, its WhatsApp channel.">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <Field label="Restaurant name" htmlFor="tenant-name">
            <Input id="tenant-name" name="name" maxLength={200} autoFocus />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Time zone" htmlFor="tenant-timezone">
              <Select id="tenant-timezone" name="timezone" defaultValue="America/Chicago">
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Currency" htmlFor="tenant-currency" hint="Can't be changed after creation.">
              <Select id="tenant-currency" name="currency" defaultValue="USD">
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-4 rounded-lg border bg-muted/40 p-4">
            <p className="text-[11px] font-medium uppercase tracking-wider text-faint">WhatsApp channel</p>
            <Field
              label="WhatsApp provider"
              htmlFor="tenant-provider"
              hint="Recorded on the tenant. The backend still picks its provider with one global setting, so this doesn't switch traffic yet."
            >
              <Select id="tenant-provider" value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
                {PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_LABEL[p]}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label={provider === "twilio" ? "Twilio sender ID" : "Phone number ID"}
                htmlFor="tenant-phone-id"
                hint="Optional. Inbound messages are routed to the tenant by this ID."
              >
                <Input id="tenant-phone-id" name="phoneNumberId" maxLength={64} inputMode="numeric" className="tabular" />
              </Field>
              <Field label="Display number" htmlFor="tenant-display-phone" hint="Optional, e.g. +1 512 555 0100">
                <Input id="tenant-display-phone" name="displayPhone" type="tel" maxLength={32} className="tabular" />
              </Field>
            </div>
          </div>
          {error ? <ErrorNote message={error} /> : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Creating…" : "Create tenant"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
