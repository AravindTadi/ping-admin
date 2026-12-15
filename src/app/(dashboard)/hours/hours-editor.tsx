"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { saveHours } from "@/actions/restaurant";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { Badge, Card, CardContent, CardHeader, ErrorNote, PageHeader, Skeleton } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import type { HoursEntry, Restaurant } from "@/lib/api/schemas";
import { keys, type RestaurantBundle, useRestaurantQuery } from "@/lib/client/queries";
import { formatClock } from "@/lib/format";
import { useTenant } from "@/lib/tenant/context";
import { cn } from "@/lib/utils";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]; // API: 0 = Monday
const WEEKDAYS = [0, 1, 2, 3, 4];
const WEEKEND = [5, 6];

interface Window {
  opens: string; // "HH:MM"
  closes: string;
}
type Week = Window[][]; // index = day_of_week

const hhmm = (t: string) => t.slice(0, 5);
const same = (a: Window[], b: Window[]) => JSON.stringify(a) === JSON.stringify(b);

function toWeek(hours: HoursEntry[]): Week {
  return DAYS.map((_, day) =>
    hours
      .filter((h) => h.day_of_week === day)
      .map((h) => ({ opens: hhmm(h.opens_at), closes: hhmm(h.closes_at) }))
      .sort((a, b) => a.opens.localeCompare(b.opens)),
  );
}

/** True when Mon–Fri share one schedule and Sat–Sun share another. */
function isGrouped(week: Week) {
  return WEEKDAYS.every((d) => same(week[d]!, week[0]!)) && WEEKEND.every((d) => same(week[d]!, week[5]!));
}

export function HoursEditor() {
  const { restaurant } = useTenant();
  const query = useRestaurantQuery(restaurant.id);
  if (query.isLoading) return <HoursSkeleton />;
  if (query.error || !query.data) {
    return <ErrorNote message={query.error?.message ?? "Couldn't load opening hours."} onRetry={() => query.refetch()} />;
  }
  return <HoursForm restaurant={query.data.restaurant} />;
}

/** Placeholder with the same outline as the loaded page: header, schedule card, timing card. */
function HoursSkeleton() {
  return (
    <div aria-hidden>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="grid gap-2">
          <Skeleton className="h-7 w-24 sm:h-8" />
          <Skeleton className="h-4 w-64 max-w-full" />
        </div>
        <Skeleton className="h-9 w-28" />
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-5 pb-4 pt-5">
            <Skeleton className="h-5 w-32" />
            <Skeleton className="h-10 w-56 rounded-lg sm:h-9" />
          </div>
          <div className="divide-y">
            {[0, 1].map((row) => (
              <div key={row} className="grid gap-x-6 gap-y-3 px-5 py-4 sm:grid-cols-[11rem_minmax(0,1fr)]">
                <div className="flex items-start gap-3">
                  <Skeleton className="h-5 w-9 rounded-full" />
                  <div className="grid gap-1.5">
                    <Skeleton className="h-4 w-20" />
                    <Skeleton className="h-3 w-28" />
                  </div>
                </div>
                <div className="grid gap-2">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-10 max-w-[7.25rem] flex-1 sm:h-9 sm:w-[7.25rem] sm:flex-none" />
                    <Skeleton className="h-3 w-4" />
                    <Skeleton className="h-10 max-w-[7.25rem] flex-1 sm:h-9 sm:w-[7.25rem] sm:flex-none" />
                  </div>
                  <Skeleton className="h-8 w-56 max-w-full" />
                </div>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          <div className="px-5 pt-5">
            <Skeleton className="h-5 w-28" />
          </div>
          <div className="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-1">
            {[0, 1].map((field) => (
              <div key={field} className="grid gap-1.5">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-10 sm:h-9" />
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function HoursForm({ restaurant }: { restaurant: Restaurant }) {
  const { locale } = useTenant();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [week, setWeek] = useState<Week>(() => toWeek(restaurant.hours));
  const [grouped, setGrouped] = useState(() => isGrouped(toWeek(restaurant.hours)));
  const [prep, setPrep] = useState(String(restaurant.prep_time_minutes));
  const [pickup, setPickup] = useState(String(Number(restaurant.settings.pickup_window_minutes) || 15));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const rows = grouped
    ? [
        { label: "Weekdays", sub: "Monday to Friday", days: WEEKDAYS },
        { label: "Weekend", sub: "Saturday and Sunday", days: WEEKEND },
      ]
    : DAYS.map((label, day) => ({ label, sub: "", days: [day] }));

  function setDays(days: number[], windows: Window[]) {
    setDirty(true);
    setWeek((w) => w.map((existing, day) => (days.includes(day) ? windows : existing)));
  }

  function switchMode(toGrouped: boolean) {
    if (toGrouped && !isGrouped(week)) {
      // Collapsing seven days into two groups: Monday and Saturday become the templates.
      setWeek((w) => w.map((_, day) => (day < 5 ? w[0]! : w[5]!)));
      setDirty(true);
    }
    setGrouped(toGrouped);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const prepMinutes = Number(prep);
    const pickupMinutes = Number(pickup);
    if (!Number.isInteger(prepMinutes) || prepMinutes < 1 || prepMinutes > 240) return setError("Prep time must be between 1 and 240 minutes.");
    if (!Number.isInteger(pickupMinutes) || pickupMinutes < 5 || pickupMinutes > 240) {
      return setError("Pickup window must be between 5 and 240 minutes.");
    }
    const hours: HoursEntry[] = [];
    for (const [day, windows] of week.entries()) {
      for (const w of windows) {
        if (!w.opens || !w.closes) return setError(`${DAYS[day]}: fill in both the opening and closing time.`);
        if (w.opens === w.closes) return setError(`${DAYS[day]}: opening and closing time can't be the same.`);
        hours.push({ day_of_week: day, opens_at: w.opens, closes_at: w.closes });
      }
    }
    setError(null);
    setSaving(true);
    const result = await saveHours({ hours, prepTimeMinutes: prepMinutes, pickupWindowMinutes: pickupMinutes });
    setSaving(false);
    if (!result.ok) return setError(result.error.message);
    queryClient.setQueryData<RestaurantBundle>(keys.restaurant(restaurant.id), (prev) =>
      prev ? { ...prev, restaurant: result.data } : prev,
    );
    setDirty(false);
    toast.success("Hours saved");
    router.refresh();
  }

  return (
    <form onSubmit={submit} noValidate>
      <PageHeader
        title="Hours"
        description={`When customers can order for pickup. All times are ${restaurant.timezone.replace(/_/g, " ")} time.`}
        actions={
          <>
            {dirty ? (
              <Badge tone="warning" dot>
                Unsaved changes
              </Badge>
            ) : null}
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save hours"}
            </Button>
          </>
        }
      />

      {error ? (
        <div className="mb-6">
          <ErrorNote message={error} />
        </div>
      ) : null}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <Card>
          <CardHeader
            title="Opening hours"
            divided
            className="items-center"
            actions={
              <div role="radiogroup" aria-label="Schedule layout" className="flex gap-0.5 rounded-lg bg-muted p-0.5">
                {[
                  { value: true, label: "Weekday / weekend" },
                  { value: false, label: "Each day" },
                ].map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    role="radio"
                    aria-checked={grouped === option.value}
                    onClick={() => switchMode(option.value)}
                    className={cn(
                      "h-9 rounded-md px-3 text-[13px] font-medium transition-colors sm:h-8",
                      grouped === option.value ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            }
          />
          <ul className="divide-y">
            {rows.map((row) => {
              const windows = week[row.days[0]!]!;
              const open = windows.length > 0;
              return (
                <li
                  key={row.label}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-3 px-5 py-4 sm:grid-cols-[11rem_minmax(0,1fr)]"
                  data-testid="hours-row"
                >
                  <div className={cn("flex items-start gap-3", row.sub ? null : "sm:pt-2")}>
                    <Switch
                      checked={open}
                      aria-label={`${row.label} open`}
                      onCheckedChange={(on) => setDays(row.days, on ? [{ opens: "11:00", closes: "21:00" }] : [])}
                    />
                    <div className="min-w-0">
                      <p className={cn("truncate font-medium leading-5", open ? null : "text-muted-foreground")}>{row.label}</p>
                      {row.sub ? <p className="truncate text-xs leading-4 text-muted-foreground">{row.sub}</p> : null}
                    </div>
                  </div>
                  {open ? (
                    <div className="col-span-2 grid gap-2 sm:col-span-1">
                      {windows.map((w, index) => {
                        const update = (patch: Partial<Window>) =>
                          setDays(row.days, windows.map((x, i) => (i === index ? { ...x, ...patch } : x)));
                        return (
                          <div key={index} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <Input
                              type="time"
                              className="tabular min-w-0 max-w-[8.5rem] flex-1 px-2.5 sm:w-[8.5rem] sm:flex-none sm:px-3"
                              aria-label={`${row.label} opens`}
                              value={w.opens}
                              onChange={(e) => update({ opens: e.target.value })}
                            />
                            <span className="text-[13px] text-faint">to</span>
                            <Input
                              type="time"
                              className="tabular min-w-0 max-w-[8.5rem] flex-1 px-2.5 sm:w-[8.5rem] sm:flex-none sm:px-3"
                              aria-label={`${row.label} closes`}
                              value={w.closes}
                              onChange={(e) => update({ closes: e.target.value })}
                            />
                            {windows.length > 1 ? (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="shrink-0 hover:bg-destructive/10 hover:text-destructive"
                                aria-label="Remove these hours"
                                onClick={() => setDays(row.days, windows.filter((_, i) => i !== index))}
                              >
                                <Trash2 />
                              </Button>
                            ) : null}
                            {w.opens && w.closes && w.closes < w.opens ? (
                              <span className="tabular w-full text-xs text-muted-foreground">
                                closes {formatClock(w.closes, locale.locale)} the next day
                              </span>
                            ) : null}
                          </div>
                        );
                      })}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="-ml-2.5 w-fit"
                        onClick={() => setDays(row.days, [...windows, { opens: "17:00", closes: "22:00" }])}
                      >
                        <Plus /> Add hours (e.g. lunch and dinner)
                      </Button>
                    </div>
                  ) : (
                    <p className="text-[13px] leading-5 text-faint sm:leading-9">Closed</p>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card>
          <CardHeader title="Pickup timing" />
          <CardContent className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
            <Field
              label="Prep time (minutes)"
              htmlFor="prep-time"
              hint="How long a typical order takes. The earliest pickup time customers are offered is now plus this."
            >
              <div className="relative">
                <Input
                  id="prep-time"
                  inputMode="numeric"
                  className="tabular pr-12"
                  value={prep}
                  onChange={(e) => {
                    setPrep(e.target.value);
                    setDirty(true);
                  }}
                />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] text-faint">
                  min
                </span>
              </div>
            </Field>
            <Field
              label="Pickup window (minutes)"
              htmlFor="pickup-window"
              hint="How long a ready order is held for collection. Saved with your settings; the ordering assistant doesn't use it yet."
            >
              <div className="relative">
                <Input
                  id="pickup-window"
                  inputMode="numeric"
                  className="tabular pr-12"
                  value={pickup}
                  onChange={(e) => {
                    setPickup(e.target.value);
                    setDirty(true);
                  }}
                />
                <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] text-faint">
                  min
                </span>
              </div>
            </Field>
          </CardContent>
        </Card>
      </div>
    </form>
  );
}
