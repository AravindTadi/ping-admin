import "server-only";
import { NextResponse } from "next/server";
import { ApiError } from "./errors";

/** Wraps a read-only BFF route: JSON out, API errors mapped to their status, never cached. */
export function bffRoute<T, C = unknown>(handler: (request: Request, context: C) => Promise<T>) {
  return async (request: Request, context: C) => {
    try {
      return NextResponse.json(await handler(request, context), { headers: { "Cache-Control": "no-store" } });
    } catch (err) {
      if (err instanceof ApiError) {
        return NextResponse.json({ error: err.code, message: err.message }, { status: err.status });
      }
      console.error("[bff] unexpected error", err);
      return NextResponse.json({ error: "INTERNAL", message: "Something went wrong." }, { status: 500 });
    }
  };
}

export function forbid(message = "You don't have access to this."): never {
  throw new ApiError(403, "FORBIDDEN", message);
}
