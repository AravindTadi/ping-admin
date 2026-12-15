import type { Metadata } from "next";
import { can } from "@/lib/auth/roles";
import { requirePageAccess } from "@/lib/tenant/server";
import { TenantsAdmin } from "./tenants-admin";

export const metadata: Metadata = { title: "Tenants" };

export default async function TenantsPage() {
  await requirePageAccess(can.managePlatform);
  return <TenantsAdmin />;
}
