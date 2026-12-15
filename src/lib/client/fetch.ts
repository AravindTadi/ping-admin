import type { z } from "zod";

export class ClientApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let reauthenticating = false;

/**
 * Set while this browser is changing its own password. The old cookie stops working a moment
 * before the new one arrives, and a background poll in that gap must not be read as "signed
 * out" and throw the user at the login page.
 */
export function setReauthenticating(value: boolean) {
  reauthenticating = value;
}

export const isReauthenticating = () => reauthenticating;

/** Reads from the dashboard's own BFF routes (same origin, session cookie). */
export async function bffGet<S extends z.ZodType>(path: string, schema: S, signal?: AbortSignal): Promise<z.infer<S>> {
  let res: Response;
  try {
    res = await fetch(path, { headers: { Accept: "application/json" }, cache: "no-store", signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ClientApiError(0, "OFFLINE", "You're offline, or the dashboard can't be reached.");
  }
  if (res.status === 401) {
    if (reauthenticating) throw new ClientApiError(401, "REAUTHENTICATING", "Signing you back in…");
    window.location.assign(`/login?callbackUrl=${encodeURIComponent(window.location.pathname)}`);
    throw new ClientApiError(401, "UNAUTHENTICATED", "Your session ended. Sign in again.");
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const b = body as { error?: string; message?: string } | null;
    throw new ClientApiError(res.status, b?.error ?? `HTTP_${res.status}`, b?.message ?? "Something went wrong.");
  }
  return schema.parse(body);
}
