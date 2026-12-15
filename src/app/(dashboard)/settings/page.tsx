import type { Metadata } from "next";
import { can } from "@/lib/auth/roles";
import { requirePageAccess } from "@/lib/tenant/server";
import { SettingsEditor } from "./settings-editor";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requirePageAccess(can.manageRestaurant);
  return <SettingsEditor />;
}
