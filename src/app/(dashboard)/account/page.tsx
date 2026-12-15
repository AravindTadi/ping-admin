import type { Metadata } from "next";
import { userStore } from "@/lib/auth/users";
import { requirePageAccess } from "@/lib/tenant/server";
import { AccountView } from "./account-view";

export const metadata: Metadata = { title: "Your account" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ changed?: string }> }) {
  await requirePageAccess(() => true); // every signed-in role has an account page
  const { changed } = await searchParams;
  return <AccountView passwordChanged={changed === "1"} canChangePassword={userStore.writable} />;
}
