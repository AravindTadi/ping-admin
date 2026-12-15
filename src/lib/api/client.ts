import "server-only";
import type { Session } from "next-auth";
import type { z } from "zod";
import { getApiCredentialProvider } from "@/lib/auth/api-credentials";
import { ApiError, parseErrorBody } from "./errors";

type Query = Record<string, string | number | boolean | string[] | undefined>;

export interface RequestOptions<S extends z.ZodType | undefined> {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  query?: Query;
  body?: unknown;
  /** Response schema. Omit for 204 responses. */
  schema?: S;
}

export interface TenantScope {
  tenantId: string;
  restaurantId: string;
}

function baseUrl(): string {
  const url = process.env.NEXT_PUBLIC_API_URL;
  if (!url) throw new Error("NEXT_PUBLIC_API_URL is not set");
  return url.replace(/\/+$/, "");
}

/**
 * The only place the dashboard talks to the Pingora API. It runs on the server, attaches
 * the caller's API credentials, and validates every response against a Zod schema.
 *
 * `scope` puts the call in a tenant: the path is prefixed with the restaurant (which is how
 * the backend selects the RLS tenant today) and `X-Tenant-Id` is sent for the JWT era.
 */
export function createApiClient(session: Session, scope?: TenantScope) {
  async function request<S extends z.ZodType | undefined = undefined>(
    path: string,
    opts: RequestOptions<S> = {},
  ): Promise<S extends z.ZodType ? z.infer<S> : void> {
    // "~" is the active restaurant: "~/orders" -> /v1/restaurants/{id}/orders
    const scoped = path === "~" || path.startsWith("~/");
    if (scoped && !scope) fail("A tenant-scoped call was made without a tenant");
    const url = new URL(baseUrl() + (scoped ? `/v1/restaurants/${scope!.restaurantId}${path.slice(1)}` : path));
    for (const [k, v] of Object.entries(opts.query ?? {})) {
      if (v === undefined) continue;
      for (const one of Array.isArray(v) ? v : [String(v)]) url.searchParams.append(k, one);
    }

    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(await getApiCredentialProvider().headers(session)),
    };
    if (scope) headers["X-Tenant-Id"] = scope.tenantId;
    if (opts.body !== undefined) headers["Content-Type"] = "application/json";

    let res: Response;
    try {
      res = await fetch(url, {
        method: opts.method ?? "GET",
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ApiError(503, "API_UNREACHABLE", "Can't reach the Pingora API. Check that it is running.");
    }

    if (!res.ok) throw parseErrorBody(res.status, await res.json().catch(() => null));
    if (!opts.schema) return undefined as never;
    const parsed = opts.schema.safeParse(await res.json());
    if (!parsed.success) {
      console.error(`[api] ${opts.method ?? "GET"} ${url.pathname} did not match its schema`, parsed.error.issues);
      throw new ApiError(502, "BAD_RESPONSE", "The Pingora API sent a response this dashboard doesn't understand.");
    }
    return parsed.data as never;
  }
  return { request, scope };
}

function fail(message: string): never {
  throw new Error(message);
}

export type ApiClient = ReturnType<typeof createApiClient>;
