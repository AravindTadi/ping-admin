"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { BellOff, BellRing, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { type ProfileInput, saveProfile, saveStaffAlertNumbers, setAcceptingOrders } from "@/actions/restaurant";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Badge, Card, CardContent, CardFooter, CardHeader, EmptyState, ErrorNote, PageHeader, Skeleton } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { PROVIDER_LABEL, providerOf } from "@/lib/admin/tenants";
import type { ActionResult } from "@/lib/api/errors";
import type { ChannelAccount, Restaurant } from "@/lib/api/schemas";
import { keys, type RestaurantBundle, useRestaurantQuery } from "@/lib/client/queries";
import { formatPhone } from "@/lib/format";
import { useTenant } from "@/lib/tenant/context";

export function SettingsEditor() {
  const { restaurant } = useTenant();
  const query = useRestaurantQuery(restaurant.id);
  if (query.isLoading) return <SettingsSkeleton />;
  if (query.error || !query.data) {
    return <ErrorNote message={query.error?.message ?? "Couldn't load settings."} onRetry={() => query.refetch()} />;
  }
  return <SettingsForm restaurant={query.data.restaurant} channels={query.data.channels} />;
}

/** Placeholder with the same two-column card layout as the loaded page. */
function SettingsSkeleton() {
  const field = (
    <div className="grid gap-2">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
  return (
    <div aria-hidden>
      <div className="mb-6 grid gap-2">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Card>
          <div className="grid gap-2 px-5 pt-5">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3.5 w-64 max-w-full" />
          </div>
          <div className="grid gap-4 p-5">
            {field}
            <div className="grid gap-2">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-20 w-full" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {field}
              {field}
            </div>
            {field}
            <div className="grid gap-4 sm:grid-cols-3">
              {field}
              {field}
              {field}
            </div>
          </div>
          <div className="flex justify-end border-t px-5 py-3">
            <Skeleton className="h-9 w-28" />
          </div>
        </Card>
        <div className="grid gap-6">
          <Card className="grid gap-3 p-5">
            <div className="flex items-center justify-between gap-4">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-5 w-9 rounded-full" />
            </div>
            <Skeleton className="h-3.5 w-full" />
          </Card>
          <Card className="grid gap-3 p-5">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-3.5 w-3/4" />
          </Card>
          <Card className="grid gap-3 p-5">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-2/3" />
          </Card>
        </div>
      </div>
    </div>
  );
}

function SettingsForm({ restaurant, channels }: { restaurant: Restaurant; channels: ChannelAccount[] }) {
  const router = useRouter();
  const queryClient = useQueryClient();

  /** Applies a saved restaurant to the cache and to the server-rendered shell. */
  function done(result: ActionResult<Restaurant>, message: string): string | null {
    if (!result.ok) return result.error.message;
    queryClient.setQueryData<RestaurantBundle>(keys.restaurant(restaurant.id), (prev) =>
      prev ? { ...prev, restaurant: result.data } : prev,
    );
    toast.success(message);
    router.refresh();
    return null;
  }

  return (
    <div>
      <PageHeader title="Settings" description="Your restaurant's profile and how Pingora reaches your team." />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <ProfileCard restaurant={restaurant} done={done} />
        <div className="grid min-w-0 gap-6">
          <OrderingCard restaurant={restaurant} done={done} />
          <AlertsCard restaurant={restaurant} done={done} />
          <ProviderCard restaurant={restaurant} channels={channels} />
        </div>
      </div>
    </div>
  );
}

type Done = (result: ActionResult<Restaurant>, message: string) => string | null;

/** A titled group of fields inside the profile card. The label is decorative; fields keep their own labels. */
function FieldGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-4 px-5 py-5">
      <p aria-hidden className="text-[11px] font-medium uppercase tracking-wider text-faint">
        {label}
      </p>
      {children}
    </div>
  );
}

function ProfileCard({ restaurant, done }: { restaurant: Restaurant; done: Done }) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const zones = useMemo(() => [...new Set([restaurant.timezone, ...Intl.supportedValuesOf("timeZone")])].sort(), [restaurant.timezone]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (key: string) => String(f.get(key) ?? "").trim() || null;
    const taxPercent = Number(String(f.get("tax") ?? "").replace(",", "."));
    if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100) return setError("Sales tax must be between 0 and 100%.");
    const name = text("name");
    if (!name) return setError("The restaurant needs a name.");

    const input: ProfileInput = {
      name,
      description: text("description"),
      phone: text("phone"),
      email: text("email"),
      address_line1: text("address_line1"),
      address_line2: text("address_line2"),
      city: text("city"),
      state: text("state"),
      postal_code: text("postal_code"),
      timezone: String(f.get("timezone")),
      tax_rate_bps: Math.round(taxPercent * 100),
    };
    setSaving(true);
    setError(done(await saveProfile(input), "Profile saved"));
    setSaving(false);
  }

  return (
    <Card className="min-w-0">
      <form onSubmit={submit} noValidate>
        <CardHeader title="Restaurant profile" divided />
        <div className="divide-y">
          <FieldGroup label="Basics">
            <Field label="Name" htmlFor="name">
              <Input id="name" name="name" defaultValue={restaurant.name} maxLength={200} />
            </Field>
            <Field label="Description" htmlFor="description" hint="A sentence or two. The ordering assistant uses this to describe you.">
              <Textarea id="description" name="description" defaultValue={restaurant.description ?? ""} />
            </Field>
          </FieldGroup>

          <FieldGroup label="Contact details">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Phone" htmlFor="phone" hint={restaurant.phone ? `Shown as ${formatPhone(restaurant.phone, restaurant.country)}` : undefined}>
                <Input id="phone" name="phone" type="tel" defaultValue={restaurant.phone ?? ""} />
              </Field>
              <Field label="Email" htmlFor="email">
                <Input id="email" name="email" type="email" defaultValue={restaurant.email ?? ""} />
              </Field>
            </div>
          </FieldGroup>

          <FieldGroup label="Location">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Address" htmlFor="address_line1">
                <Input id="address_line1" name="address_line1" defaultValue={restaurant.address_line1 ?? ""} />
              </Field>
              <Field label="Address line 2" htmlFor="address_line2">
                <Input id="address_line2" name="address_line2" defaultValue={restaurant.address_line2 ?? ""} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="City" htmlFor="city">
                <Input id="city" name="city" defaultValue={restaurant.city ?? ""} />
              </Field>
              <Field label="State / region" htmlFor="state">
                <Input id="state" name="state" defaultValue={restaurant.state ?? ""} maxLength={50} />
              </Field>
              <Field label="Postal code" htmlFor="postal_code">
                <Input id="postal_code" name="postal_code" defaultValue={restaurant.postal_code ?? ""} />
              </Field>
            </div>
          </FieldGroup>

          <FieldGroup label="Region and tax">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Time zone" htmlFor="timezone" hint="Opening hours and every time in this dashboard use it.">
                <Select id="timezone" name="timezone" defaultValue={restaurant.timezone}>
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      {z.replace(/_/g, " ")}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Sales tax (%)" htmlFor="tax" hint={`Prices are in ${restaurant.currency}.`}>
                <Input id="tax" name="tax" inputMode="decimal" className="tabular" defaultValue={(restaurant.tax_rate_bps / 100).toString()} />
              </Field>
            </div>
          </FieldGroup>
        </div>
        {error ? (
          <div className="px-5 pb-5">
            <ErrorNote message={error} />
          </div>
        ) : null}
        <CardFooter>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save profile"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function OrderingCard({ restaurant, done }: { restaurant: Restaurant; done: Done }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const accepting = restaurant.is_accepting_orders;
  return (
    <Card>
      <div className="flex items-center justify-between gap-4 px-5 pt-5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <h2 className="text-[15px] font-semibold leading-6">Accepting orders</h2>
          <Badge tone={accepting ? "success" : "warning"} dot>
            {accepting ? "Open" : "Paused"}
          </Badge>
        </div>
        <Switch
          checked={restaurant.is_accepting_orders}
          disabled={pending}
          aria-label="Accepting orders"
          className="relative after:absolute after:-inset-2"
          onCheckedChange={async (on) => {
            setPending(true);
            setError(done(await setAcceptingOrders(on), on ? "Ordering is back on" : "Ordering is off"));
            setPending(false);
          }}
        />
      </div>
      <div className="grid gap-4 px-5 pb-5 pt-2">
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          {restaurant.is_accepting_orders
            ? "Customers can order during your opening hours."
            : "Off: customers are told you aren't taking orders, even during opening hours."}
        </p>
        {error ? <ErrorNote message={error} /> : null}
      </div>
    </Card>
  );
}

function AlertsCard({ restaurant, done }: { restaurant: Restaurant; done: Done }) {
  const current = Array.isArray(restaurant.settings.staff_alert_whatsapp)
    ? (restaurant.settings.staff_alert_whatsapp as unknown[]).map(String)
    : [];
  const [value, setValue] = useState(current.map((n) => `+${n.replace(/^\+/, "")}`).join(", "));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  return (
    <Card>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setSaving(true);
          setError(done(await saveStaffAlertNumbers(value.split(/[,\n;]/)), "Alert numbers saved"));
          setSaving(false);
        }}
      >
        <CardHeader title="Staff alerts" />
        <CardContent className="grid gap-4">
          <Field
            label="WhatsApp numbers"
            htmlFor="alerts"
            error={error}
            hint="Separate numbers with commas. Include the country code, like +1 512 555 0142. Each gets a WhatsApp message for every new order."
          >
            <Textarea id="alerts" className="tabular" value={value} inputMode="tel" onChange={(e) => setValue(e.target.value)} />
          </Field>
          <div className="flex items-start gap-2.5 rounded-lg bg-muted px-3 py-2.5 text-muted-foreground">
            {current.length ? (
              <>
                <BellRing aria-hidden className="mt-px size-4 shrink-0 text-success" />
                <p className="tabular min-w-0 text-xs leading-relaxed">
                  Currently alerting: {current.map((n) => formatPhone(n, restaurant.country)).join(", ")}
                </p>
              </>
            ) : (
              <>
                <BellOff aria-hidden className="mt-px size-4 shrink-0 text-faint" />
                <p className="min-w-0 text-xs leading-relaxed">Nobody is alerted about new orders yet.</p>
              </>
            )}
          </div>
        </CardContent>
        <CardFooter>
          <Button type="submit" variant="outline" disabled={saving}>
            {saving ? "Saving…" : "Save numbers"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}

function ProviderCard({ restaurant, channels }: { restaurant: Restaurant; channels: ChannelAccount[] }) {
  const provider = providerOf(restaurant.settings);
  return (
    <Card>
      <CardHeader title="WhatsApp connection" actions={<Badge tone="neutral">{PROVIDER_LABEL[provider]}</Badge>} divided />
      {channels.length === 0 ? (
        <EmptyState
          icon={<MessageCircle aria-hidden />}
          title="No WhatsApp number is connected to this restaurant yet."
          className="py-8 [&>p]:text-sm [&>p]:font-medium"
        />
      ) : (
        <ul className="divide-y">
          {channels.map((c) => (
            <li key={c.id} className="px-5 py-4">
              <p className="tabular text-[15px] font-semibold leading-6">
                {c.display_phone ? formatPhone(c.display_phone, restaurant.country) : "Number not set"}
              </p>
              <dl className="mt-2 grid gap-1.5 text-[13px]">
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="shrink-0 text-muted-foreground">{provider === "twilio" ? "Sender ID" : "Phone number ID"}</dt>
                  <dd className="min-w-0 break-all text-right font-mono text-xs">{c.external_id}</dd>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <dt className="shrink-0 text-muted-foreground">Status</dt>
                  <dd className="min-w-0">
                    <Badge tone="neutral" dot>
                      {c.status}
                    </Badge>
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
      <div className="rounded-b-xl border-t bg-muted/40 px-5 py-3">
        <p className="text-xs leading-relaxed text-muted-foreground">Managed by Pingora. Contact support to change your number or provider.</p>
      </div>
    </Card>
  );
}
