import type { Metadata } from "next";
import { AuthFrame } from "@/components/shell/auth-frame";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; expired?: string }> }) {
  const { callbackUrl, expired } = await searchParams;
  return (
    <AuthFrame title="Sign in" description="Manage orders, your menu and opening hours.">
      {expired ? (
        <p role="status" className="mb-4 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
          Your access changed, so you were signed out. Sign in again to continue.
        </p>
      ) : null}
      <LoginForm callbackUrl={callbackUrl ?? "/orders"} />
    </AuthFrame>
  );
}
