/** A failed call to the Pingora API, normalised from FastAPI's `{detail: ...}` shapes. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function parseErrorBody(status: number, body: unknown): ApiError {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return new ApiError(status, `HTTP_${status}`, detail);
  if (Array.isArray(detail)) {
    // FastAPI validation errors: [{loc, msg, type}]
    const msg = detail
      .map((d: { loc?: unknown[]; msg?: string }) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg ?? "invalid"}`)
      .join("; ");
    return new ApiError(status, "VALIDATION_FAILED", msg || "Validation failed");
  }
  if (detail && typeof detail === "object") {
    const d = detail as { error?: string; code?: string; message?: string };
    return new ApiError(status, d.error ?? d.code ?? `HTTP_${status}`, d.message ?? "Request failed");
  }
  return new ApiError(status, `HTTP_${status}`, `The Pingora API answered ${status}`);
}

/** Serializable result for Server Actions (thrown errors are redacted in production). */
export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export function toActionError(err: unknown): ActionResult<never> {
  if (err instanceof ApiError) return { ok: false, error: { code: err.code, message: err.message } };
  if (err instanceof Error && err.name === "ZodError") {
    const issues = (err as unknown as { issues: { path: PropertyKey[]; message: string }[] }).issues;
    return { ok: false, error: { code: "VALIDATION_FAILED", message: issues.map((i) => i.message).join("; ") } };
  }
  console.error("[action] unexpected error", err);
  return { ok: false, error: { code: "INTERNAL", message: "Something went wrong. Try again." } };
}
