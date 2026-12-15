"use client";

import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Printer, RefreshCw, TabletSmartphone, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { createPrintStation, deletePrintStation, updatePrintStation } from "@/actions/printing";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge, Card, CardContent, CardHeader, EmptyState, ErrorNote, PageHeader, Skeleton, type Tone } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { PAPER_WIDTHS, type PrintStation, type PrintStationUpdateInput } from "@/lib/api/schemas";
import { can } from "@/lib/auth/roles";
import { keys, usePrintStationsQuery } from "@/lib/client/queries";
import { formatDateTime, relativeMinutes } from "@/lib/format";
import { usePrintAgent } from "@/lib/print/agent";
import { listPrinters, type PairedPrinter, printBytes, requestPermissions, selectPrinter } from "@/lib/print/bridge";
import type { PaperWidthMm } from "@/lib/print/escpos";
import { buildReceipt, sampleReceipt } from "@/lib/print/receipt";
import { useTenant } from "@/lib/tenant/context";

const NEW_STATION = "new";
const toPaper = (mm: number): PaperWidthMm => (mm === 58 ? 58 : 80);

export function PrintingView() {
  const { restaurant, role } = useTenant();
  // Anyone may set up the tablet in front of them; the restaurant's stations are the owner's to change.
  const manages = can.managePrinting(role);
  const queryClient = useQueryClient();
  const query = usePrintStationsQuery(restaurant.id);
  const { station, setStation } = usePrintAgent();
  const stations = query.data;

  /** Puts a created or changed station into the cached list without waiting for a refetch. */
  const put = useCallback(
    (saved: PrintStation) => {
      // A list fetched before the change must not land on top of it.
      void queryClient.cancelQueries({ queryKey: keys.printStations(restaurant.id) });
      queryClient.setQueryData<PrintStation[]>(keys.printStations(restaurant.id), (prev) =>
        prev?.some((s) => s.id === saved.id) ? prev.map((s) => (s.id === saved.id ? saved : s)) : [...(prev ?? []), saved],
      );
    },
    [queryClient, restaurant.id],
  );
  const drop = useCallback(
    (id: string) => {
      void queryClient.cancelQueries({ queryKey: keys.printStations(restaurant.id) });
      queryClient.setQueryData<PrintStation[]>(keys.printStations(restaurant.id), (prev) => prev?.filter((s) => s.id !== id));
    },
    [queryClient, restaurant.id],
  );

  // A station removed on another device must not leave this tablet asking for its receipts.
  useEffect(() => {
    if (station && stations && !query.isFetching && !stations.some((s) => s.id === station.stationId)) setStation(null);
  }, [station, stations, query.isFetching, setStation]);

  return (
    <div>
      <PageHeader title="Printing" description="Print a receipt in the kitchen as soon as an order comes in." />
      <div className={manages ? "grid items-start gap-6 xl:grid-cols-2" : "grid max-w-2xl items-start gap-6"}>
        <ThisTabletCard stations={stations ?? []} put={put} manages={manages} />
        {manages ? (
          <StationsCard
            stations={stations}
            error={query.error}
            retry={() => void query.refetch()}
            now={new Date(query.dataUpdatedAt || Date.now())}
            put={put}
            drop={drop}
          />
        ) : null}
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-medium uppercase tracking-wider text-faint">{children}</p>;
}

function ThisTabletCard({ stations, put, manages }: { stations: PrintStation[]; put(saved: PrintStation): void; manages: boolean }) {
  const { restaurant, locale } = useTenant();
  const agent = usePrintAgent();
  const { station, printer } = agent;

  const [printers, setPrinters] = useState<PairedPrinter[]>([]);
  const [paper, setPaper] = useState<PaperWidthMm>(80);
  const [choice, setChoice] = useState(NEW_STATION);
  const [name, setName] = useState("Kitchen tablet");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);

  const { hasBridge, refreshPrinter } = agent;
  const reload = useCallback(() => {
    setPrinters(listPrinters());
    refreshPrinter();
  }, [refreshPrinter]);
  useEffect(() => {
    if (hasBridge) reload();
  }, [hasBridge, reload, printer?.permission, printer?.bluetoothOn]);

  if (!hasBridge) {
    return (
      <Card className="min-w-0">
        <CardHeader title="This tablet" divided />
        <EmptyState
          icon={<TabletSmartphone aria-hidden />}
          title="Printing needs the tablet app"
          description="Open the dashboard in the Pingora tablet app to print over Bluetooth."
          className="py-10"
        />
      </Card>
    );
  }

  const own = station ? (stations.find((s) => s.id === station.stationId) ?? null) : null;
  // Staff can only join a station the owner has made.
  const picked = manages || stations.some((s) => s.id === choice) ? choice : (stations[0]?.id ?? NEW_STATION);
  const activePaper = station?.paperWidthMm ?? paper;
  // The chosen printer stays in the list even if the tablet no longer reports it as paired.
  const options =
    printer?.address && !printers.some((p) => p.address === printer.address)
      ? [...printers, { name: printer.name ?? printer.address, address: printer.address }]
      : printers;

  const state: { tone: Tone; label: string } = !printer
    ? { tone: "warning", label: "Tablet app not answering" }
    : !printer.permission
      ? { tone: "warning", label: "Bluetooth not allowed" }
      : !printer.bluetoothOn
        ? { tone: "warning", label: "Bluetooth is off" }
        : !printer.address
          ? { tone: "neutral", label: "No printer chosen" }
          : printer.connected
            ? { tone: "success", label: "Connected" }
            : { tone: "neutral", label: "Not connected" };

  function choosePrinter(address: string) {
    if (!address) return;
    const result = selectPrinter(address);
    if (!result.ok) toast.error(result.error ?? "Couldn't choose that printer.");
    refreshPrinter();
  }

  async function changePaper(mm: PaperWidthMm) {
    setPaper(mm);
    if (!station) return;
    agent.setStation({ ...station, paperWidthMm: mm });
    // The width this tablet prints at is its own; the station's record is the owner's to change.
    if (!manages) return;
    const saved = await updatePrintStation(station.stationId, { paper_width_mm: mm });
    if (saved.ok) put(saved.data);
  }

  async function printTest() {
    setTesting(true);
    try {
      const receipt = sampleReceipt(restaurant.name, formatDateTime(new Date(), locale));
      await printBytes(buildReceipt(receipt, { paperWidthMm: activePaper }));
      toast.success("Test receipt printed");
    } catch (err) {
      toast.error(`The test didn't print: ${(err as Error).message}`);
    }
    refreshPrinter();
    setTesting(false);
  }

  async function register(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (picked !== NEW_STATION) {
      const existing = stations.find((s) => s.id === picked);
      if (!existing) return setError("That station no longer exists.");
      agent.setStation({ stationId: existing.id, name: existing.name, paperWidthMm: toPaper(existing.paper_width_mm) });
      return void toast.success(`This tablet now prints as ${existing.name}`);
    }
    setBusy(true);
    const created = await createPrintStation({ name, paper_width_mm: paper });
    setBusy(false);
    if (!created.ok) return setError(created.error.message);
    put(created.data);
    agent.setStation({ stationId: created.data.id, name: created.data.name, paperWidthMm: paper });
    toast.success("This tablet will print new orders");
  }

  async function setAuto(on: boolean) {
    if (!station) return;
    setBusy(true);
    const saved = await updatePrintStation(station.stationId, { auto_print: on });
    setBusy(false);
    if (!saved.ok) return void toast.error(saved.error.message);
    put(saved.data);
    toast.success(on ? "New orders will print on their own" : "Automatic printing is off");
  }

  return (
    <Card className="min-w-0">
      <CardHeader
        title="This tablet"
        description="The Bluetooth printer this tablet prints on."
        actions={
          <Badge tone={state.tone} dot data-testid="printer-state">
            {state.label}
          </Badge>
        }
        divided
      />
      <div className="divide-y">
        <div className="grid gap-4 p-5">
          <SectionLabel>Printer</SectionLabel>
          {printer && !printer.permission ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2.5">
              <p className="min-w-0 text-[13px] text-muted-foreground">The app needs permission to use Bluetooth.</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  requestPermissions();
                  // Android answers the prompt on its own time; look again shortly after.
                  setTimeout(reload, 1500);
                }}
              >
                Allow Bluetooth
              </Button>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
            <Field
              label="Printer"
              htmlFor="printer"
              hint={options.length ? undefined : "Pair the printer in the tablet's Bluetooth settings, then refresh."}
            >
              <div className="flex gap-2">
                <Select id="printer" className="min-w-0" value={printer?.address ?? ""} onChange={(e) => choosePrinter(e.target.value)}>
                  <option value="">Choose a printer</option>
                  {options.map((p) => (
                    <option key={p.address} value={p.address}>
                      {p.name || p.address}
                    </option>
                  ))}
                </Select>
                <Button variant="outline" size="icon" className="size-10 shrink-0 sm:size-9" aria-label="Refresh printer list" onClick={reload}>
                  <RefreshCw />
                </Button>
              </div>
            </Field>
            <Field label="Paper width" htmlFor="paper">
              <Select id="paper" value={activePaper} onChange={(e) => void changePaper(toPaper(Number(e.target.value)))}>
                {PAPER_WIDTHS.map((mm) => (
                  <option key={mm} value={mm}>
                    {mm} mm
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div>
            <Button variant="outline" disabled={testing || !agent.printerReady} onClick={printTest}>
              <Printer aria-hidden />
              {testing ? "Printing…" : "Print test receipt"}
            </Button>
          </div>
        </div>

        {station ? (
          <div className="grid gap-4 p-5">
            <SectionLabel>New orders</SectionLabel>
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {manages || (own?.auto_print ?? true) ? "Print new orders automatically" : "Automatic printing is off. Ask the owner to switch it on."}
                </p>
                <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
                  This tablet prints as <span className="font-medium text-foreground">{own?.name ?? station.name}</span>. Keep the app open on
                  screen.
                </p>
              </div>
              {manages ? (
                <Switch
                  checked={own?.auto_print ?? true}
                  disabled={busy || !own}
                  aria-label="Print new orders automatically"
                  onCheckedChange={(on) => void setAuto(on)}
                />
              ) : null}
            </div>
            <AgentStatus enabled={own?.enabled ?? true} />
            <div>
              <Button
                variant="outline"
                onClick={() => {
                  agent.setStation(null);
                  toast.success("This tablet no longer prints orders");
                }}
              >
                Stop printing on this tablet
              </Button>
            </div>
          </div>
        ) : !manages && !stations.length ? (
          <div className="grid gap-2 p-5">
            <SectionLabel>New orders</SectionLabel>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              Printing isn&apos;t set up for this restaurant yet. Ask the owner to sign in on this tablet and set it up.
            </p>
          </div>
        ) : (
          <form className="grid gap-4 p-5" onSubmit={register} noValidate>
            <SectionLabel>New orders</SectionLabel>
            {stations.length ? (
              <Field
                label="Print station"
                htmlFor="station"
                hint={manages ? "Pick an existing station if this tablet replaces another one." : "Pick the station this tablet prints for."}
              >
                <Select id="station" value={picked} onChange={(e) => setChoice(e.target.value)}>
                  {manages ? <option value={NEW_STATION}>New station</option> : null}
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            {picked === NEW_STATION ? (
              <Field label="Station name" htmlFor="station-name" hint="Where this tablet sits, so you can tell stations apart.">
                <Input id="station-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              </Field>
            ) : null}
            {error ? <ErrorNote message={error} /> : null}
            <div>
              <Button type="submit" disabled={busy} className="h-auto min-h-9 whitespace-normal py-2 text-left">
                {busy ? "Setting up…" : "Use this tablet to print new orders"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

function AgentStatus({ enabled }: { enabled: boolean }) {
  const { status, lastError, lastPrintedOrderNumber } = usePrintAgent();
  const last = lastPrintedOrderNumber === null ? null : `Last printed: order #${lastPrintedOrderNumber}`;
  if (status === "error") {
    return (
      <div role="status" data-testid="print-agent-status" data-status="error" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-[13px]">
        <p className="break-words font-medium">{lastError ?? "Something went wrong while printing."}</p>
        <p className="mt-0.5 text-muted-foreground">Trying again on its own. {last}</p>
      </div>
    );
  }
  return (
    <p role="status" data-testid="print-agent-status" data-status={status} className="tabular rounded-lg bg-muted px-3 py-2.5 text-[13px] text-muted-foreground">
      {!enabled ? "This station is switched off below, so nothing prints." : status === "printing" ? "Printing…" : "Waiting for orders."}
      {last ? ` ${last}` : null}
    </p>
  );
}

function lastSeen(station: PrintStation, now: Date): { label: string; online: boolean } {
  if (!station.last_seen_at) return { label: "Never", online: false };
  // A station checks in every few seconds; allow for its slower pace after an error.
  if (now.getTime() - new Date(station.last_seen_at).getTime() < 45_000) return { label: "Online", online: true };
  return { label: `Last seen ${relativeMinutes(station.last_seen_at, now)}`, online: false };
}

function StationsCard({
  stations,
  error,
  retry,
  now,
  put,
  drop,
}: {
  stations: PrintStation[] | undefined;
  error: Error | null;
  retry(): void;
  now: Date;
  put(saved: PrintStation): void;
  drop(id: string): void;
}) {
  const agent = usePrintAgent();
  const [renaming, setRenaming] = useState<PrintStation | null>(null);
  const [removing, setRemoving] = useState<PrintStation | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  async function save(station: PrintStation, patch: PrintStationUpdateInput): Promise<string | null> {
    setPending(station.id);
    const saved = await updatePrintStation(station.id, patch);
    setPending(null);
    if (!saved.ok) return saved.error.message;
    put(saved.data);
    if (agent.station?.stationId === saved.data.id) agent.setStation({ ...agent.station, name: saved.data.name });
    return null;
  }

  return (
    <Card className="min-w-0">
      <CardHeader title="Print stations" description="Every tablet that prints this restaurant's orders." divided />
      {!stations ? (
        error ? (
          <div className="p-5">
            <ErrorNote message={error.message} onRetry={retry} />
          </div>
        ) : (
          <div className="grid gap-3 p-5" aria-busy="true" aria-label="Loading print stations">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-3.5 w-56 max-w-full" />
          </div>
        )
      ) : stations.length === 0 ? (
        <EmptyState
          icon={<Printer aria-hidden />}
          title="No print stations yet"
          description="Set up a tablet under “This tablet” and it appears here."
          className="py-10"
        />
      ) : (
        <ul className="divide-y" aria-label="Print stations">
          {stations.map((s) => {
            const seen = lastSeen(s, now);
            return (
              <li key={s.id} data-testid="print-station" className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
                <div className="min-w-0 flex-1 basis-40">
                  <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                    <span className="min-w-0 break-words">{s.name}</span>
                    {agent.station?.stationId === s.id ? <Badge tone="primary">This tablet</Badge> : null}
                  </p>
                  <p className="tabular mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
                    <span className={seen.online ? "font-medium text-success" : undefined}>{seen.label}</span>
                    <span aria-hidden>·</span>
                    <span>{s.paper_width_mm} mm paper</span>
                    {s.auto_print ? null : (
                      <>
                        <span aria-hidden>·</span>
                        <span>Automatic printing off</span>
                      </>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Switch
                    checked={s.enabled}
                    disabled={pending === s.id}
                    aria-label={`${s.name} switched on`}
                    className="mr-2"
                    onCheckedChange={async (on) => {
                      const failed = await save(s, { enabled: on });
                      if (failed) toast.error(failed);
                    }}
                  />
                  <Button variant="ghost" size="icon" aria-label={`Rename ${s.name}`} title="Rename" onClick={() => setRenaming(s)}>
                    <Pencil />
                  </Button>
                  <Button variant="ghost" size="icon" aria-label={`Remove ${s.name}`} title="Remove" onClick={() => setRemoving(s)}>
                    <Trash2 />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <RenameDialog station={renaming} onClose={() => setRenaming(null)} save={save} />
      <RemoveDialog
        station={removing}
        onClose={() => setRemoving(null)}
        onRemoved={(id) => {
          drop(id);
          if (agent.station?.stationId === id) agent.setStation(null);
        }}
      />
    </Card>
  );
}

function RenameDialog({
  station,
  onClose,
  save,
}: {
  station: PrintStation | null;
  onClose(): void;
  save(station: PrintStation, patch: PrintStationUpdateInput): Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setName(station?.name ?? "");
    setError(null);
  }, [station]);

  return (
    <Dialog open={Boolean(station)} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent title="Rename print station">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!station) return;
            setBusy(true);
            const failed = await save(station, { name });
            setBusy(false);
            if (failed) return setError(failed);
            onClose();
          }}
        >
          <Field label="Station name" htmlFor="rename-station" error={error}>
            <Input id="rename-station" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" className="h-11 sm:h-9" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" className="h-11 sm:h-9" disabled={busy || !name.trim()}>
              {busy ? "Saving…" : "Save name"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveDialog({ station, onClose, onRemoved }: { station: PrintStation | null; onClose(): void; onRemoved(id: string): void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setError(null), [station]);

  return (
    <Dialog open={Boolean(station)} onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title={station ? `Remove ${station.name}?` : "Remove print station"}
        description="Orders stop printing on that tablet, and receipts still waiting for it are dropped."
      >
        {error ? <ErrorNote message={error} /> : null}
        <DialogFooter>
          <Button variant="outline" className="h-11 sm:h-9" onClick={onClose}>
            Keep station
          </Button>
          <Button
            variant="destructive"
            className="h-11 sm:h-9"
            disabled={busy}
            onClick={async () => {
              if (!station) return;
              setBusy(true);
              const removed = await deletePrintStation(station.id);
              setBusy(false);
              if (!removed.ok) return setError(removed.error.message);
              onRemoved(station.id);
              toast.success(`${station.name} removed`);
              onClose();
            }}
          >
            {busy ? "Removing…" : "Remove station"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
