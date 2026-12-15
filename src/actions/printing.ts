"use server";

import { z } from "zod";
import { type ActionResult, ApiError, toActionError } from "@/lib/api/errors";
import { PrintJob, PrintStation, PrintStationCreateInput, PrintStationUpdateInput } from "@/lib/api/schemas";
import { can } from "@/lib/auth/roles";
import { requireTenant } from "@/lib/tenant/server";

// Ids end up in the request path, so they are checked before they are used.
const Id = z.guid("That id doesn't look right.");

async function managerScope() {
  const ctx = await requireTenant();
  if (!can.managePrinting(ctx.session.user.role)) {
    throw new ApiError(403, "FORBIDDEN", "Only the restaurant owner can change print stations.");
  }
  return ctx;
}

export async function createPrintStation(input: PrintStationCreateInput): Promise<ActionResult<PrintStation>> {
  try {
    const { api } = await managerScope();
    const body = PrintStationCreateInput.parse(input);
    return { ok: true, data: await api.request("~/print-stations", { method: "POST", body, schema: PrintStation }) };
  } catch (err) {
    return toActionError(err);
  }
}

export async function updatePrintStation(stationId: string, input: PrintStationUpdateInput): Promise<ActionResult<PrintStation>> {
  try {
    const { api } = await managerScope();
    const body = PrintStationUpdateInput.parse(input);
    const data = await api.request(`~/print-stations/${Id.parse(stationId)}`, { method: "PATCH", body, schema: PrintStation });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

/** Removes the station and, with it, its print jobs. */
export async function deletePrintStation(stationId: string): Promise<ActionResult<null>> {
  try {
    const { api } = await managerScope();
    await api.request(`~/print-stations/${Id.parse(stationId)}`, { method: "DELETE" });
    return { ok: true, data: null };
  } catch (err) {
    return toActionError(err);
  }
}

// The three actions below are what a kitchen tablet does while staff are signed in, so any
// role of the restaurant may call them. The tenant scope still pins them to that restaurant.

/**
 * The tablet says which restaurant its station belongs to. If the session now works in another
 * one (a platform admin switched in a second tab), the call stops here: asking that restaurant
 * for this station would answer "not found" and make the tablet forget its station.
 */
async function tabletScope(restaurantId: string) {
  const ctx = await requireTenant();
  if (ctx.restaurant.id !== restaurantId) {
    throw new ApiError(409, "TENANT_CHANGED", "This page is showing another restaurant. Reload it.");
  }
  return ctx;
}

/** Takes the receipts waiting for this station. The server hands each job to one caller at a time. */
export async function claimPrintJobs(restaurantId: string, stationId: string): Promise<ActionResult<PrintJob[]>> {
  try {
    const { api } = await tabletScope(restaurantId);
    const data = await api.request(`~/print-stations/${Id.parse(stationId)}/claim`, {
      method: "POST",
      body: { limit: 5 },
      schema: z.array(PrintJob),
    });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

export async function reportPrintResult(
  restaurantId: string,
  jobId: string,
  stationId: string,
  ok: boolean,
  error?: string,
): Promise<ActionResult<PrintJob>> {
  try {
    const { api } = await tabletScope(restaurantId);
    const body = {
      station_id: Id.parse(stationId),
      ok: z.boolean().parse(ok),
      ...(ok || !error ? {} : { error: z.string().parse(error).slice(0, 500) }),
    };
    const data = await api.request(`~/print-jobs/${Id.parse(jobId)}/result`, { method: "POST", body, schema: PrintJob });
    return { ok: true, data };
  } catch (err) {
    return toActionError(err);
  }
}

// A station checks in every few seconds while its tablet is printing; allow for the slower
// pace after an error. The Printing page uses the same limit for "Online".
const ONLINE_MS = 45_000;

/**
 * Queues another copy of an order's receipt on the print stations whose tablet is running
 * right now. A copy queued for a tablet that is off would print, unasked, whenever it comes
 * back, so those are left out; with none running the caller gets PRINT_STATION_OFFLINE.
 */
export async function reprintOrder(orderId: string): Promise<ActionResult<PrintJob[]>> {
  try {
    const { api } = await requireTenant();
    const order = Id.parse(orderId);
    const stations = (await api.request("~/print-stations", { schema: z.array(PrintStation) })).filter((s) => s.enabled);
    if (!stations.length) throw new ApiError(409, "NO_PRINT_STATION", "No print station is switched on for this restaurant.");
    const now = Date.now();
    const online = stations.filter((s) => s.last_seen_at && now - new Date(s.last_seen_at).getTime() < ONLINE_MS);
    if (!online.length) throw new ApiError(409, "PRINT_STATION_OFFLINE", "The kitchen printer is offline.");

    const jobs: PrintJob[] = [];
    let failure: unknown = null;
    for (const station of online) {
      try {
        const queued = await api.request(`~/orders/${order}/print`, { method: "POST", body: { station_id: station.id }, schema: z.array(PrintJob) });
        jobs.push(...queued);
      } catch (err) {
        // One station removed or switched off a moment ago must not hide that another got the copy.
        failure = err;
      }
    }
    if (!jobs.length) throw failure;
    return { ok: true, data: jobs };
  } catch (err) {
    return toActionError(err);
  }
}
