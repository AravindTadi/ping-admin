import type { Metadata } from "next";
import { can } from "@/lib/auth/roles";
import { requirePageAccess } from "@/lib/tenant/server";
import { HoursEditor } from "./hours-editor";

export const metadata: Metadata = { title: "Hours" };

export default async function HoursPage() {
  await requirePageAccess(can.manageRestaurant);
  return <HoursEditor />;
}
