import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import { SessionKeepAlive } from "@/components/shell/session-keep-alive";
import { ErrorNote } from "@/components/ui/misc";
import { ApiError } from "@/lib/api/errors";
import { LiveOrdersProvider } from "@/lib/orders/live";
import { PrintAgentProvider } from "@/lib/print/agent";
import { TenantProvider, type TenantValue } from "@/lib/tenant/context";
import { getTenantContext, isPasswordChangeRequired, isSessionError } from "@/lib/tenant/server";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  let value: TenantValue;
  try {
    const ctx = await getTenantContext();
    value = {
      restaurant: ctx.restaurant,
      restaurants: ctx.restaurants.map(({ id, name, slug }) => ({ id, name, slug })),
      lockedBySubdomain: ctx.lockedBySubdomain,
      user: { name: ctx.session.user.name ?? "", email: ctx.session.user.email ?? "", role: ctx.session.user.role },
    };
  } catch (err) {
    // Not /login: the cookie may still look valid to the middleware, which would bounce it back here.
    if (isSessionError(err)) redirect("/session-expired");
    if (isPasswordChangeRequired(err)) redirect("/set-password");
    const message = err instanceof ApiError ? err.message : "The dashboard couldn't load.";
    return (
      <main className="mx-auto grid min-h-dvh max-w-md place-content-center gap-4 p-6">
        <ErrorNote message={message} />
        <a href="/orders" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
          Reload
        </a>
      </main>
    );
  }

  const shell = (
    <>
      <SessionKeepAlive />
      <AppShell>{children}</AppShell>
    </>
  );
  return (
    <TenantProvider value={value}>
      {value.restaurant ? (
        // Keyed by tenant so switching restaurants tears the previous feed down completely.
        <LiveOrdersProvider key={value.restaurant.id} restaurantId={value.restaurant.id}>
          <PrintAgentProvider restaurantId={value.restaurant.id}>{shell}</PrintAgentProvider>
        </LiveOrdersProvider>
      ) : (
        shell
      )}
    </TenantProvider>
  );
}
