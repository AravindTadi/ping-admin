"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, ClipboardList, Clock, LogOut, Printer, Settings, Users, UtensilsCrossed, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { logout } from "@/actions/auth";
import { selectTenant } from "@/actions/tenants";
import { Select } from "@/components/ui/input";
import { can, ROLE_LABEL } from "@/lib/auth/roles";
import { useNewOrderCount } from "@/lib/orders/live";
import { useSessionTenant } from "@/lib/tenant/context";
import { cn } from "@/lib/utils";
import { Logo } from "./logo";
import { ThemeSwitch } from "./theme";

type NavLink = { href: string; label: string; icon: LucideIcon; badge?: number };

/**
 * App frame. One <header> element is the top bar below `lg` and the left sidebar from `lg` up,
 * so controls such as the tenant switcher exist once in the DOM. Phones and tablets also get a
 * bottom tab bar, which keeps the full width free for the orders board.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { restaurant, restaurants, lockedBySubdomain, user } = useSessionTenant();
  const pathname = usePathname();
  const newCount = useNewOrderCount();

  const hasRestaurant = Boolean(restaurant);
  const manages = hasRestaurant && can.manageRestaurant(user.role);
  const restaurantLinks: NavLink[] = [
    ...(hasRestaurant ? [{ href: "/orders", label: "Orders", icon: ClipboardList, badge: newCount }] : []),
    ...(hasRestaurant ? [{ href: "/menu", label: "Menu", icon: UtensilsCrossed }] : []),
    ...(manages ? [{ href: "/hours", label: "Hours", icon: Clock }] : []),
    ...(manages ? [{ href: "/settings", label: "Settings", icon: Settings }] : []),
    ...(hasRestaurant && can.setUpPrinter(user.role) ? [{ href: "/printing", label: "Printing", icon: Printer }] : []),
  ];
  const platformLinks: NavLink[] = [
    ...(can.managePlatform(user.role) ? [{ href: "/admin/tenants", label: "Tenants", icon: Building2 }] : []),
    ...(can.manageUsers(user.role) ? [{ href: "/admin/users", label: "Users", icon: Users }] : []),
  ];
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  const sideLink = ({ href, label, icon: Icon, badge }: NavLink) => {
    const active = isActive(href);
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors",
          active ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
      >
        <Icon className={cn("size-4 shrink-0", active ? "text-primary" : "text-faint group-hover:text-muted-foreground")} aria-hidden />
        <span className="flex-1 truncate">{label}</span>
        {badge ? <NewBadge count={badge} testId="new-orders-badge" /> : null}
      </Link>
    );
  };

  const tabLink = ({ href, label, icon: Icon, badge }: NavLink) => {
    const active = isActive(href);
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors",
          active ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {active ? <span aria-hidden className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-primary" /> : null}
        <span className="relative">
          <Icon className={cn("size-5", active && "text-primary")} aria-hidden />
          {badge ? <NewBadge count={badge} className="absolute -right-3 -top-1.5 ring-2 ring-background" /> : null}
        </span>
        {label}
      </Link>
    );
  };

  return (
    <div className="lg:pl-60">
      <header
        className={cn(
          "sticky top-0 z-40 flex h-14 items-center gap-3 border-b bg-background/85 px-4 backdrop-blur-md sm:px-6",
          "lg:fixed lg:inset-y-0 lg:left-0 lg:h-auto lg:w-60 lg:flex-col lg:items-stretch lg:gap-0 lg:border-b-0 lg:border-r lg:bg-sidebar lg:p-3 lg:backdrop-blur-none",
        )}
      >
        <Logo className="shrink-0 lg:h-10 lg:px-2" hideWordmark="max-sm:hidden" />

        <div className="min-w-0 lg:mt-3">
          <TenantSwitcher
            restaurants={restaurants}
            activeId={restaurant?.id ?? null}
            canSwitch={can.managePlatform(user.role) && !lockedBySubdomain}
            name={restaurant?.name ?? "No tenant selected"}
          />
        </div>

        <nav aria-label="Main" className="hidden lg:mt-5 lg:grid lg:gap-5">
          {restaurantLinks.length ? (
            <div className="grid gap-0.5">
              <NavHeading>Restaurant</NavHeading>
              {restaurantLinks.map(sideLink)}
            </div>
          ) : null}
          {platformLinks.length ? (
            <div className="grid gap-0.5">
              <NavHeading>Platform</NavHeading>
              {platformLinks.map(sideLink)}
            </div>
          ) : null}
        </nav>

        <div className="ml-auto flex items-center gap-1 lg:ml-0 lg:mt-auto lg:grid lg:gap-3">
          <ThemeSwitch compact className="lg:hidden" />
          <ThemeSwitch className="hidden lg:grid" />
          <div className="flex items-center gap-2.5 lg:rounded-lg lg:border lg:bg-card lg:p-2 lg:shadow-xs">
            <Link
              href="/account"
              aria-label="Your account"
              title="Your account"
              aria-current={isActive("/account") ? "page" : undefined}
              className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-md"
            >
              <Avatar name={user.name || user.email} className="grid transition-shadow group-hover:ring-2 group-hover:ring-primary/30" />
              <span className="hidden min-w-0 flex-1 leading-tight lg:block">
                <span className="block truncate text-[13px] font-medium group-hover:underline">{user.name || user.email}</span>
                <span className="block truncate text-xs text-muted-foreground">{ROLE_LABEL[user.role]}</span>
              </span>
            </Link>
            <form action={logout}>
              <button
                type="submit"
                aria-label="Sign out"
                title="Sign out"
                className="grid size-9 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground lg:size-8"
              >
                <LogOut className="size-4" aria-hidden />
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 pb-28 pt-5 sm:px-6 lg:px-10 lg:pb-12 lg:pt-8">{children}</main>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-background/90 px-2 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
      >
        {[...restaurantLinks, ...platformLinks].map(tabLink)}
      </nav>
    </div>
  );
}

function NavHeading({ children }: { children: React.ReactNode }) {
  return <p className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-faint">{children}</p>;
}

function Avatar({ name, className }: { name: string; className?: string }) {
  const initials = name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span
      aria-hidden
      className={cn("size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-semibold text-primary", className)}
    >
      {initials || "?"}
    </span>
  );
}

function NewBadge({ count, className, testId }: { count: number; className?: string; testId?: string }) {
  return (
    <span
      data-testid={testId}
      aria-label={`${count} new ${count === 1 ? "order" : "orders"}`}
      className={cn(
        "tabular grid h-4.5 min-w-4.5 place-items-center rounded-full bg-status-new px-1 text-[10px] font-bold leading-none text-destructive-foreground",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

function TenantSwitcher({
  restaurants,
  activeId,
  canSwitch,
  name,
}: {
  restaurants: { id: string; name: string }[];
  activeId: string | null;
  canSwitch: boolean;
  name: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [pending, start] = useTransition();

  if (!canSwitch || restaurants.length < 2) {
    return (
      <p className="truncate border-l pl-3 text-sm font-medium text-muted-foreground lg:rounded-lg lg:border lg:bg-card lg:px-3 lg:py-2 lg:text-foreground lg:shadow-xs">
        <span className="hidden text-[11px] font-normal text-muted-foreground lg:block">Restaurant</span>
        {name}
      </p>
    );
  }
  return (
    <Select
      aria-label="Active tenant"
      className="h-9 w-auto max-w-44 font-medium sm:h-9 sm:max-w-60 lg:w-full lg:max-w-none"
      value={activeId ?? ""}
      disabled={pending}
      onChange={(e) =>
        start(async () => {
          const result = await selectTenant(e.target.value);
          if (!result.ok) return void toast.error(result.error.message);
          queryClient.clear(); // nothing cached for the previous tenant may leak into this one
          router.refresh();
        })
      }
    >
      {restaurants.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </Select>
  );
}
