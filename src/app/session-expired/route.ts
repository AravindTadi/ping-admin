import { redirect } from "next/navigation";
import { signOut } from "@/lib/auth";
import { isSessionError, requireSessionForPasswordChange } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";

/**
 * Where the dashboard sends a browser whose cookie is still valid but whose account is not
 * (disabled, deleted, or its password was reset). Clearing the cookie here stops the
 * middleware bouncing it straight back in. A session that is still good is left alone, so
 * linking someone to this URL cannot sign them out.
 */
export async function GET() {
  try {
    await requireSessionForPasswordChange();
  } catch (err) {
    if (!isSessionError(err)) throw err;
    await signOut({ redirectTo: "/login?expired=1" });
  }
  redirect("/orders");
}
