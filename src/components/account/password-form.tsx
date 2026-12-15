"use client";

import { useState } from "react";
import { changePassword } from "@/actions/account";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { ErrorNote } from "@/components/ui/misc";
import { PASSWORD_MIN_LENGTH } from "@/lib/account";
import { setReauthenticating } from "@/lib/client/fetch";

/**
 * Current password, new password, confirmation. `firstSignIn` is the screen a new user lands
 * on with the one-time password an admin gave them; afterwards it goes on to the dashboard.
 */
export function PasswordForm({ firstSignIn, submitLabel = "Change password" }: { firstSignIn?: boolean; submitLabel?: string }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const tooShort = next.length > 0 && next.length < PASSWORD_MIN_LENGTH;
  const mismatch = confirm.length > 0 && confirm !== next;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!current) return setError(firstSignIn ? "Enter the one-time password you were given." : "Enter your current password.");
    if (next.length < PASSWORD_MIN_LENGTH) return setError(`Use at least ${PASSWORD_MIN_LENGTH} characters for the new password.`);
    if (next === current) return setError("Choose a password that's different from your current one.");
    if (confirm !== next) return setError("The two new passwords don't match.");

    setSaving(true);
    setError(null);
    setReauthenticating(true);
    try {
      // Success redirects (to the dashboard, or back here with a confirmation), so a value
      // only comes back when something went wrong.
      const result = await changePassword({ currentPassword: current, newPassword: next });
      if (result && !result.ok) {
        setSaving(false);
        setError(result.error.message);
      }
    } finally {
      // Left on briefly: polls sent with the old cookie may still be answering.
      window.setTimeout(() => setReauthenticating(false), 5000);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <Field
        label={firstSignIn ? "One-time password" : "Current password"}
        htmlFor="password-current"
        hint={firstSignIn ? "The password you just signed in with." : undefined}
      >
        <Input
          id="password-current"
          type="password"
          autoComplete="current-password"
          value={current}
          maxLength={200}
          onChange={(e) => setCurrent(e.target.value)}
        />
      </Field>
      <Field
        label="New password"
        htmlFor="password-new"
        error={tooShort ? `Use at least ${PASSWORD_MIN_LENGTH} characters.` : null}
        hint={`At least ${PASSWORD_MIN_LENGTH} characters. A few unrelated words work well.`}
      >
        <Input
          id="password-new"
          type="password"
          autoComplete="new-password"
          value={next}
          maxLength={200}
          aria-invalid={tooShort || undefined}
          onChange={(e) => setNext(e.target.value)}
        />
      </Field>
      <Field label="Confirm new password" htmlFor="password-confirm" error={mismatch ? "This doesn't match the new password." : null}>
        <Input
          id="password-confirm"
          type="password"
          autoComplete="new-password"
          value={confirm}
          maxLength={200}
          aria-invalid={mismatch || undefined}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </Field>
      {error ? <ErrorNote message={error} /> : null}
      <div className={firstSignIn ? "grid" : "flex justify-end"}>
        <Button type="submit" size={firstSignIn ? "lg" : "default"} disabled={saving}>
          {saving ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
