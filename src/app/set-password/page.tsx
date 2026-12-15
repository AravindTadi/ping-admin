import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { logout } from "@/actions/auth";
import { PasswordForm } from "@/components/account/password-form";
import { AuthFrame } from "@/components/shell/auth-frame";
import { isSessionError, requireSessionForPasswordChange } from "@/lib/tenant/server";

export const metadata: Metadata = { title: "Choose your password" };
export const dynamic = "force-dynamic";

/**
 * First stop after signing in with a one-time password from an admin. Nothing else in the
 * dashboard opens until it has been replaced.
 */
export default async function SetPasswordPage() {
  let account: Awaited<ReturnType<typeof requireSessionForPasswordChange>>;
  try {
    account = await requireSessionForPasswordChange();
  } catch (err) {
    if (isSessionError(err)) redirect("/session-expired");
    throw err;
  }
  if (!account.mustChangePassword) redirect("/account");

  return (
    <AuthFrame
      title="Choose your password"
      description={`Welcome, ${account.session.user.name || account.session.user.email}. Replace the one-time password you were given with one only you know.`}
    >
      <PasswordForm firstSignIn submitLabel="Save and continue" />
      <form action={logout} className="mt-4 text-center">
        <button type="submit" className="text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          Sign out
        </button>
      </form>
    </AuthFrame>
  );
}
