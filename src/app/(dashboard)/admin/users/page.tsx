import type { Metadata } from "next";
import { can } from "@/lib/auth/roles";
import { requirePageAccess } from "@/lib/tenant/server";
import { UsersAdmin } from "./users-admin";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  await requirePageAccess(can.manageUsers);
  return <UsersAdmin />;
}
