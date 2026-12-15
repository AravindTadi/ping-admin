import { type NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";

const PUBLIC_PATHS = ["/login", "/forgot-password"];

/**
 * Answers only "is someone signed in?" (what they may do is checked against the live account
 * by requireSession()). It reads the session cookie and never writes it.
 *
 * Auth.js's own middleware re-issues the cookie on every request. After a password change
 * that let a background request still carrying the old cookie overwrite the new one and sign
 * the user out. The cookie is now only written at sign-in and by the keep-alive call to
 * /api/auth/session (see SessionKeepAlive).
 */
export default async function middleware(request: NextRequest) {
  const secret = process.env.AUTH_SECRET;
  // The cookie's name (and so its encryption salt) depends on whether the site is on https.
  const token =
    (await getToken({ req: request, secret, secureCookie: true }).catch(() => null)) ??
    (await getToken({ req: request, secret, secureCookie: false }).catch(() => null));
  const signedIn = Boolean(token?.email);
  const { pathname } = request.nextUrl;

  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return signedIn ? NextResponse.redirect(new URL("/orders", request.nextUrl)) : NextResponse.next();
  }
  if (signedIn) return NextResponse.next();
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "UNAUTHENTICATED", message: "Sign in again." }, { status: 401 });
  }
  const login = new URL("/login", request.nextUrl);
  login.searchParams.set("callbackUrl", request.nextUrl.href);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!api/auth|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|ico|mp3)$).*)"],
};
