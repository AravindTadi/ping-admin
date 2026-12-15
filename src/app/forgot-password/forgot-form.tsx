"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestPasswordReset } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export function ForgotForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, {});

  if (state.done) {
    return (
      <div className="grid gap-4 text-sm">
        <p role="status">
          Thanks. Self-service resets aren&apos;t switched on yet, so no email has been sent. Your restaurant owner or
          Pingora support can reset your password for you.
        </p>
        <Link href="/login" className="font-medium text-primary underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form action={action} className="grid gap-4">
      <Field label="Email" htmlFor="email" error={state.error}>
        <Input id="email" name="email" type="email" autoComplete="username" inputMode="email" required autoFocus />
      </Field>
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Sending…" : "Continue"}
      </Button>
      <Link href="/login" className="text-center text-sm font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
        Back to sign in
      </Link>
    </form>
  );
}
