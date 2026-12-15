"use client";

import { CircleCheck } from "lucide-react";
import { PasswordForm } from "@/components/account/password-form";
import { Badge, Card, CardContent, CardHeader, PageHeader } from "@/components/ui/misc";
import { ROLE_DESCRIPTION, ROLE_LABEL } from "@/lib/auth/roles";
import { useSessionTenant } from "@/lib/tenant/context";

export function AccountView({ passwordChanged, canChangePassword }: { passwordChanged: boolean; canChangePassword: boolean }) {
  const { user, restaurant } = useSessionTenant();
  const isAdmin = user.role === "platform_admin";

  const rows: { label: string; value: React.ReactNode }[] = [
    { label: "Name", value: user.name || "—" },
    { label: "Email", value: user.email },
    {
      label: "Role",
      value: (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={isAdmin ? "primary" : user.role === "owner" ? "info" : "neutral"}>{ROLE_LABEL[user.role]}</Badge>
          <span className="text-[13px] text-muted-foreground">{ROLE_DESCRIPTION[user.role]}</span>
        </span>
      ),
    },
    { label: "Restaurant", value: isAdmin ? "All restaurants" : (restaurant?.name ?? "—") },
  ];

  return (
    <div>
      <PageHeader title="Your account" description="Your sign-in details and password." />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader divided title="Profile" description="A platform admin can change your name, role or restaurant." />
          <dl className="divide-y">
            {rows.map((row) => (
              <div key={row.label} className="grid gap-1 px-5 py-3.5 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4">
                <dt className="text-[13px] text-muted-foreground">{row.label}</dt>
                <dd className="min-w-0 break-words font-medium">{row.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card>
          <CardHeader title="Password" description="Changing it signs you out on your other devices." />
          <CardContent className="grid gap-4">
            {passwordChanged ? (
              <p role="status" className="flex items-start gap-2 rounded-md border border-success/30 bg-success/10 px-3 py-2.5 text-[13px] text-foreground">
                <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                Password changed. Your other devices were signed out.
              </p>
            ) : null}
            {canChangePassword ? (
              <PasswordForm />
            ) : (
              <p className="text-[13px] text-muted-foreground">Passwords are managed by your administrator in this deployment.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
