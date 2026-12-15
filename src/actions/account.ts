"use server";

import { redirect } from "next/navigation";
import { ChangePasswordInput } from "@/lib/account";
import { type ActionResult, ApiError, toActionError } from "@/lib/api/errors";
import { AuthError } from "next-auth";
import { signIn } from "@/lib/auth";
import { hashPassword, nextSessionEpoch, sameEmail, userStore, verifyPassword } from "@/lib/auth/users";
import { requireSessionForPasswordChange } from "@/lib/tenant/server";

/**
 * Changes the signed-in user's own password. Works for a normal session and for one that is
 * still on a one-time password (which is the only thing such a session may do).
 *
 * Every other session of the account ends. This browser is signed in again with the new
 * password and redirected, so the next page is a fresh request that carries the new cookie.
 * (Rendering inside this same request would still see the old, now revoked, cookie.)
 * On success this never returns: it redirects. It only returns to report a failure.
 */
export async function changePassword(input: ChangePasswordInput): Promise<ActionResult<never>> {
  let email: string;
  let newPassword: string;
  let redirectTo: string;
  try {
    if (!userStore.writable) {
      throw new ApiError(409, "USERS_READ_ONLY", "Passwords are managed by your administrator in this deployment.");
    }
    const { session, mustChangePassword } = await requireSessionForPasswordChange();
    email = session.user.email ?? "";
    redirectTo = mustChangePassword ? "/orders" : "/account?changed=1";
    const body = ChangePasswordInput.parse(input);

    const account = await userStore.findByEmail(email);
    if (!account || !(await verifyPassword(body.currentPassword, account.passwordHash))) {
      throw new ApiError(403, "WRONG_PASSWORD", "Your current password isn't right.");
    }
    const passwordHash = await hashPassword(body.newPassword);

    await userStore.mutate((users) => {
      const current = users.find((u) => sameEmail(u.email, email));
      // Compared again inside the change: the account may have been disabled, or its password
      // reset by an admin, while the hash above was being computed.
      if (
        !current ||
        current.status !== "active" ||
        current.sessionEpoch !== session.user.sessionEpoch ||
        current.passwordHash !== account.passwordHash
      ) {
        throw new ApiError(401, "SESSION_REVOKED", "Your access has changed. Sign in again.");
      }
      const next = {
        ...current,
        passwordHash,
        mustChangePassword: false,
        sessionEpoch: nextSessionEpoch(current.sessionEpoch),
      };
      return { users: users.map((u) => (u === current ? next : u)), result: null };
    });

    newPassword = body.newPassword;
  } catch (err) {
    return toActionError(err);
  }

  // The change above ended this session too. Start a new one for this browser.
  try {
    await signIn("credentials", { email, password: newPassword, redirectTo });
  } catch (err) {
    if (!(err instanceof AuthError)) throw err; // the redirect on success
    console.error("[account] password changed, but signing back in failed:", err.type);
  }
  redirect("/login"); // only reached if signing back in failed; the new password works there
}
