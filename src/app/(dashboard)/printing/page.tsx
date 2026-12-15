import type { Metadata } from "next";
import { can } from "@/lib/auth/roles";
import { requirePageAccess } from "@/lib/tenant/server";
import { PrintingView } from "./printing-view";

export const metadata: Metadata = { title: "Printing" };

export default async function PrintingPage() {
  await requirePageAccess(can.setUpPrinter);
  return <PrintingView />;
}
