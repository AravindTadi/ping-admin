import type { DefaultSession } from "next-auth";
import type { Role } from "@/lib/auth/roles";

declare module "next-auth" {
  interface User {
    role: Role;
    restaurantSlug: string | null;
    sessionEpoch: number;
  }
  interface Session {
    user: { role: Role; restaurantSlug: string | null; sessionEpoch: number } & DefaultSession["user"];
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    role?: Role;
    restaurantSlug?: string | null;
    sessionEpoch?: number;
  }
}
