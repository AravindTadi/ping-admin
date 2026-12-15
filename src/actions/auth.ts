"use server";

import { AuthError } from "next-auth";
import { z } from "zod";
import { signIn, signOut } from "@/lib/auth";

export interface FormState {
  error?: string;
  done?: boolean;
}

function safeRedirect(target: FormDataEntryValue | null): string {
  // Keep only the path of whatever was asked for, so a fresh login can never be bounced
  // to another origin (the middleware hands us an absolute callbackUrl).
  try {
    const url = new URL(typeof target === "string" ? target : "", "http://dashboard.invalid");
    const path = url.pathname + url.search;
    return path === "/" || path.startsWith("//") || path.startsWith("/login") ? "/orders" : path;
  } catch {
    return "/orders";
  }
}

export async function login(_prev: FormState, form: FormData): Promise<FormState> {
  try {
    await signIn("credentials", {
      email: form.get("email"),
      password: form.get("password"),
      redirectTo: safeRedirect(form.get("callbackUrl")),
    });
    return {};
  } catch (err) {
    if (err instanceof AuthError) return { error: "That email and password don't match an account." };
    throw err; // the redirect on success
  }
}

export async function logout() {
  await signOut({ redirectTo: "/login" });
}

/**
 * Stub. There is no mail service or user directory to reset against until Cognito
 * (Phase 2), so this validates the address, records the request and answers the same
 * way whether or not the account exists.
 */
export async function requestPasswordReset(_prev: FormState, form: FormData): Promise<FormState> {
  const email = z.string().email().safeParse(form.get("email"));
  if (!email.success) return { error: "Enter a valid email address." };
  console.info("[auth] password reset requested (stub, no email sent)");
  return { done: true };
}
