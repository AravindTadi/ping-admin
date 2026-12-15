import type { Metadata } from "next";
import { AuthFrame } from "@/components/shell/auth-frame";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Reset password" };

export default function ForgotPasswordPage() {
  return (
    <AuthFrame title="Reset your password" description="Enter the email you sign in with.">
      <ForgotForm />
    </AuthFrame>
  );
}
