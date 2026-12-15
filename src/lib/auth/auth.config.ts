import type { NextAuthConfig } from "next-auth";
import type { Role } from "./roles";

/**
 * Edge-safe half of the auth setup (no Node APIs), shared by the middleware and the
 * full config in ./index.ts. The session is a JWT in an HttpOnly cookie.
 *
 * src/middleware.ts only answers "is someone signed in?". Server code calls requireSession(),
 * which re-reads the account on every request, so a role change, a disabled account or a
 * password reset takes effect at once rather than when the token expires.
 */
export const authConfig = {
  pages: { signIn: "/login" },
  // Long-lived so a kitchen tablet stays signed in; access is still checked live on every request.
  session: { strategy: "jwt", maxAge: 60 * 60 * 24 * 30 },
  providers: [],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.role = user.role;
        token.restaurantSlug = user.restaurantSlug;
        token.sessionEpoch = user.sessionEpoch;
      }
      return token;
    },
    session({ session, token }) {
      session.user.role = (token.role ?? "staff") as Role;
      session.user.restaurantSlug = token.restaurantSlug ?? null;
      session.user.sessionEpoch = token.sessionEpoch ?? 0;
      return session;
    },
  },
} satisfies NextAuthConfig;
