"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, KeyRound, Lock, Pencil, Plus, Search, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { createUser, deleteUser, resetUserPassword, updateUser } from "@/actions/users";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge, Card, EmptyState, ErrorNote, PageHeader, Skeleton, type Tone } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import type { ManagedUser, UsersBundle } from "@/lib/admin/users";
import { ROLE_DESCRIPTION, ROLE_LABEL, ROLES, roleNeedsRestaurant, type Role } from "@/lib/auth/roles";
import { keys, useUsersQuery } from "@/lib/client/queries";
import { cn } from "@/lib/utils";

const TH = "h-10 whitespace-nowrap px-5 text-[11px] font-medium uppercase tracking-wider text-faint";

const ROLE_TONE: Record<Role, Tone> = { platform_admin: "primary", owner: "info", staff: "neutral" };

type Restaurants = UsersBundle["restaurants"];
type Secret = { email: string; name: string; password: string; reason: "created" | "reset" };

function initials(name: string) {
  return (
    name
      .split(/[\s@.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "?"
  );
}

export function UsersAdmin() {
  const queryClient = useQueryClient();
  const query = useUsersQuery();
  const [search, setSearch] = useState("");
  const [restaurantFilter, setRestaurantFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<ManagedUser | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);

  const users = query.data?.users ?? [];
  const restaurants = query.data?.restaurants ?? [];
  const writable = query.data?.writable ?? true;
  const restaurantName = useMemo(() => new Map(restaurants.map((r) => [r.slug, r.name])), [restaurants]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter(
      (u) =>
        (!restaurantFilter || (restaurantFilter === "__platform" ? u.restaurantSlug === null : u.restaurantSlug === restaurantFilter)) &&
        (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)),
    );
  }, [users, search, restaurantFilter]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.users });
  const activeCount = users.filter((u) => u.status === "active").length;

  return (
    <div>
      <PageHeader
        title="Users"
        description={
          query.data
            ? `${users.length} ${users.length === 1 ? "account" : "accounts"} · ${activeCount} active`
            : "Who can sign in, and what they can do."
        }
        actions={
          <Button onClick={() => setCreating(true)} disabled={!writable || !query.data}>
            <Plus /> New user
          </Button>
        }
      />

      {query.data && !writable ? (
        <div role="note" className="mb-6 flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-4 text-sm">
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          <p>
            Users are read-only here. This deployment takes its accounts from the <code className="font-mono text-[13px]">AUTH_USERS_JSON</code>{" "}
            setting, which the dashboard can&apos;t rewrite.
          </p>
        </div>
      ) : null}

      {query.isLoading ? (
        <Card className="overflow-hidden">
          <div aria-hidden className="h-[3.75rem] border-b" />
          <div className="divide-y">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-3 px-4 py-4 md:px-5">
                <Skeleton className="size-9 rounded-full" />
                <div className="grid min-w-0 flex-1 gap-2">
                  <Skeleton className="h-4 w-36 max-w-full" />
                  <Skeleton className="h-3 w-52 max-w-full" />
                </div>
                <Skeleton className="hidden h-5 w-20 rounded-full md:block" />
                <Skeleton className="hidden h-4 w-32 md:block" />
                <Skeleton className="h-8 w-16" />
              </div>
            ))}
          </div>
        </Card>
      ) : query.error ? (
        <ErrorNote message={query.error.message} onRetry={() => query.refetch()} />
      ) : (
        <Card className="overflow-hidden">
          <div className="flex flex-col gap-2 border-b p-3 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input
                type="search"
                aria-label="Search users"
                placeholder="Search by name or email"
                className="pl-9"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Select
              aria-label="Filter by restaurant"
              className="sm:w-56"
              value={restaurantFilter}
              onChange={(e) => setRestaurantFilter(e.target.value)}
            >
              <option value="">All restaurants</option>
              {restaurants.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name}
                </option>
              ))}
              <option value="__platform">Platform (no restaurant)</option>
            </Select>
          </div>

          {visible.length === 0 ? (
            <EmptyState
              icon={<Users />}
              title={users.length === 0 ? "No users yet" : "No users match"}
              description={users.length === 0 ? "Add the first account to let someone sign in." : "Try a different search or restaurant."}
            />
          ) : (
            <div className="overflow-x-auto">
              {/* One set of markup: a real table from md up, stacked rows below it. */}
              <table className="block w-full text-sm md:table">
                <thead className="hidden md:table-header-group">
                  <tr className="border-b bg-muted/40 text-left">
                    <th className={TH}>User</th>
                    <th className={TH}>Role</th>
                    <th className={TH}>Restaurant</th>
                    <th className={TH}>Status</th>
                    <th className={TH} />
                  </tr>
                </thead>
                <tbody className="block divide-y md:table-row-group">
                  {visible.map((user) => (
                    <tr
                      key={user.email}
                      data-testid="user-row"
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 px-4 py-4 transition-colors hover:bg-muted/40 md:table-row md:p-0"
                    >
                      <td className="block min-w-0 md:table-cell md:max-w-80 md:px-5 md:py-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            aria-hidden
                            className={cn(
                              "grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold",
                              user.status === "active" ? "bg-primary/15 text-primary" : "bg-muted text-faint",
                            )}
                          >
                            {initials(user.name || user.email)}
                          </span>
                          <div className="min-w-0">
                            <p className={cn("flex items-center gap-2 font-medium", user.status !== "active" && "text-muted-foreground")}>
                              <span className="truncate">{user.name}</span>
                              {user.isSelf ? (
                                <Badge tone="neutral" className="shrink-0">
                                  You
                                </Badge>
                              ) : null}
                            </p>
                            <p className="mt-0.5 truncate text-xs text-muted-foreground">{user.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="block justify-self-end md:table-cell md:px-5 md:py-3">
                        <Badge tone={ROLE_TONE[user.role]}>{ROLE_LABEL[user.role]}</Badge>
                      </td>
                      <td className="block min-w-0 text-muted-foreground md:table-cell md:max-w-56 md:px-5 md:py-3 md:text-foreground">
                        <p className="truncate">
                          {user.restaurantSlug === null ? (
                            <span className="text-muted-foreground">All restaurants</span>
                          ) : (
                            (restaurantName.get(user.restaurantSlug) ?? (
                              <span className="text-destructive" title="This restaurant no longer exists">
                                {user.restaurantSlug} (missing)
                              </span>
                            ))
                          )}
                        </p>
                      </td>
                      <td className="block justify-self-end md:table-cell md:px-5 md:py-3">
                        <Badge tone={user.status === "active" ? "success" : "neutral"} dot>
                          {user.status === "active" ? "Active" : "Disabled"}
                        </Badge>
                      </td>
                      <td className="col-span-2 block md:table-cell md:px-5 md:py-3 md:text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 w-full md:w-auto"
                          disabled={!writable}
                          aria-label={`Edit ${user.name}`}
                          onClick={() => setEditing(user)}
                        >
                          <Pencil aria-hidden className="text-muted-foreground" /> Edit
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <CreateUserDialog
        open={creating}
        restaurants={restaurants}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          void refresh();
          setSecret(created);
        }}
      />
      <EditUserDialog
        key={editing?.email ?? "none"}
        user={editing}
        restaurants={restaurants}
        onClose={() => setEditing(null)}
        onChanged={() => void refresh()}
        onPasswordReset={setSecret}
      />
      <TemporaryPasswordDialog secret={secret} onClose={() => setSecret(null)} />
    </div>
  );
}

/** Role and restaurant, shared by the create and edit forms. */
function AssignmentFields({
  idPrefix,
  role,
  restaurantSlug,
  restaurants,
  locked,
  onRole,
  onRestaurant,
}: {
  idPrefix: string;
  role: Role;
  restaurantSlug: string;
  restaurants: Restaurants;
  locked?: boolean;
  onRole(role: Role): void;
  onRestaurant(slug: string): void;
}) {
  const needsRestaurant = roleNeedsRestaurant(role);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Role" htmlFor={`${idPrefix}-role`} hint={locked ? "You can't change your own role." : ROLE_DESCRIPTION[role]}>
        <Select id={`${idPrefix}-role`} value={role} disabled={locked} onChange={(e) => onRole(e.target.value as Role)}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label="Restaurant"
        htmlFor={`${idPrefix}-restaurant`}
        hint={needsRestaurant ? "They only ever see this restaurant." : "Platform admins work across every restaurant."}
      >
        <Select
          id={`${idPrefix}-restaurant`}
          value={needsRestaurant ? restaurantSlug : ""}
          disabled={!needsRestaurant}
          onChange={(e) => onRestaurant(e.target.value)}
        >
          <option value="">{needsRestaurant ? "Choose a restaurant…" : "All restaurants"}</option>
          {needsRestaurant
            ? restaurants.map((r) => (
                <option key={r.slug} value={r.slug}>
                  {r.name}
                </option>
              ))
            : null}
        </Select>
      </Field>
    </div>
  );
}

function CreateUserDialog({
  open,
  restaurants,
  onClose,
  onCreated,
}: {
  open: boolean;
  restaurants: Restaurants;
  onClose(): void;
  onCreated(secret: Secret): void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("owner");
  const [restaurantSlug, setRestaurantSlug] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function close() {
    onClose();
    setName("");
    setEmail("");
    setRole("owner");
    setRestaurantSlug("");
    setError(null);
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter the person's name.");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email address.");
    if (roleNeedsRestaurant(role) && !restaurantSlug) return setError("Choose the restaurant this person works at.");
    setSaving(true);
    setError(null);
    const result = await createUser({ name, email, role, restaurantSlug: roleNeedsRestaurant(role) ? restaurantSlug : null });
    setSaving(false);
    if (!result.ok) return setError(result.error.message);
    onCreated({ email: result.data.user.email, name: result.data.user.name, password: result.data.temporaryPassword, reason: "created" });
    close();
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()}>
      <DialogContent title="New user" description="They sign in with their email and a one-time password you pass on to them.">
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" htmlFor="new-user-name">
              <Input id="new-user-name" value={name} maxLength={120} autoFocus autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Email address" htmlFor="new-user-email">
              <Input
                id="new-user-email"
                type="email"
                inputMode="email"
                value={email}
                maxLength={254}
                autoComplete="off"
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
          </div>
          <AssignmentFields
            idPrefix="new-user"
            role={role}
            restaurantSlug={restaurantSlug}
            restaurants={restaurants}
            onRole={setRole}
            onRestaurant={setRestaurantSlug}
          />
          {error ? <ErrorNote message={error} /> : null}
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Creating…" : "Create user"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EditUserDialog({
  user,
  restaurants,
  onClose,
  onChanged,
  onPasswordReset,
}: {
  user: ManagedUser | null;
  restaurants: Restaurants;
  onClose(): void;
  onChanged(): void;
  onPasswordReset(secret: Secret): void;
}) {
  const [name, setName] = useState(user?.name ?? "");
  const [role, setRole] = useState<Role>(user?.role ?? "staff");
  // A restaurant that no longer exists starts unselected, so the form asks for a new one.
  const [restaurantSlug, setRestaurantSlug] = useState(
    user?.restaurantSlug && restaurants.some((r) => r.slug === user.restaurantSlug) ? user.restaurantSlug : "",
  );
  const [active, setActive] = useState(user ? user.status === "active" : true);
  const [confirm, setConfirm] = useState<"delete" | "reset" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!user) return null;
  const target = user;

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!name.trim()) return setError("Enter the person's name.");
    if (roleNeedsRestaurant(role) && !restaurantSlug) return setError("Choose the restaurant this person works at.");
    setBusy(true);
    setError(null);
    const result = await updateUser({
      email: target.email,
      name,
      role,
      restaurantSlug: roleNeedsRestaurant(role) ? restaurantSlug : null,
      status: active ? "active" : "disabled",
    });
    setBusy(false);
    if (!result.ok) return setError(result.error.message);
    toast.success(`${result.data.name} updated`);
    onChanged();
    onClose();
  }

  async function reset() {
    setBusy(true);
    setError(null);
    const result = await resetUserPassword(target.email);
    setBusy(false);
    if (!result.ok) return setError(result.error.message);
    onChanged();
    onClose();
    onPasswordReset({ email: target.email, name: target.name, password: result.data.temporaryPassword, reason: "reset" });
  }

  async function remove() {
    setBusy(true);
    setError(null);
    const result = await deleteUser(target.email);
    setBusy(false);
    if (!result.ok) return setError(result.error.message);
    toast.success(`${target.name} deleted`);
    onChanged();
    onClose();
  }

  return (
    // Closing is blocked while a change is in flight, so its result can't land on another dialog.
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent title="Edit user" description={target.email}>
        <form onSubmit={save} className="grid gap-4" noValidate>
          <Field label="Full name" htmlFor="edit-user-name">
            <Input id="edit-user-name" value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} />
          </Field>
          <AssignmentFields
            idPrefix="edit-user"
            role={role}
            restaurantSlug={restaurantSlug}
            restaurants={restaurants}
            locked={target.isSelf}
            onRole={setRole}
            onRestaurant={setRestaurantSlug}
          />
          <div className="flex items-center justify-between gap-4 rounded-lg border bg-muted/40 px-4 py-3">
            <div className="min-w-0">
              <p className="font-medium">Account active</p>
              <p className="text-[13px] text-muted-foreground">
                {target.isSelf ? "You can't disable your own account." : "Switch off to block sign-in and end their sessions now."}
              </p>
            </div>
            <Switch checked={active} disabled={target.isSelf} aria-label="Account active" onCheckedChange={setActive} />
          </div>

          <div className="grid gap-3 border-t pt-4">
            <p className="text-[11px] font-medium uppercase tracking-wider text-faint">Security</p>
            {confirm === "reset" ? (
              <ConfirmRow
                message={`Set a new one-time password for ${target.name}? They are signed out everywhere.`}
                action="Reset password"
                busy={busy}
                onCancel={() => setConfirm(null)}
                onConfirm={reset}
              />
            ) : confirm === "delete" ? (
              <ConfirmRow
                destructive
                message={`Delete ${target.name}'s account? This can't be undone.`}
                action="Delete user"
                busy={busy}
                onCancel={() => setConfirm(null)}
                onConfirm={remove}
              />
            ) : target.isSelf ? (
              <p className="text-[13px] text-muted-foreground">
                Another platform admin has to reset your password or remove your account. You can&apos;t do either to yourself.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => setConfirm("reset")}>
                  <KeyRound aria-hidden className="text-muted-foreground" /> Reset password…
                </Button>
                <Button variant="danger" disabled={busy} onClick={() => setConfirm("delete")}>
                  <Trash2 aria-hidden /> Delete user…
                </Button>
              </div>
            )}
          </div>

          {error ? <ErrorNote message={error} /> : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConfirmRow({
  message,
  action,
  destructive,
  busy,
  onCancel,
  onConfirm,
}: {
  message: string;
  action: string;
  destructive?: boolean;
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}) {
  return (
    <div
      className={cn(
        "grid gap-3 rounded-lg border p-3 sm:flex sm:items-center sm:justify-between",
        destructive ? "border-destructive/30 bg-destructive/10" : "bg-muted/40",
      )}
    >
      <p className="text-[13px]">{message}</p>
      <div className="flex shrink-0 gap-2">
        <Button variant="outline" size="sm" className="h-9" disabled={busy} onClick={onCancel}>
          Keep
        </Button>
        <Button variant={destructive ? "destructive" : "default"} size="sm" className="h-9" disabled={busy} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </div>
  );
}

/** Shows a one-time password exactly once. Closing the dialog drops it from memory. */
function TemporaryPasswordDialog({ secret, onClose }: { secret: Secret | null; onClose(): void }) {
  const [copied, setCopied] = useState(false);
  if (!secret) return null;
  const value = secret.password;

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the password and copy it yourself.");
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent
        title={secret.reason === "created" ? `${secret.name} can now sign in` : `New password for ${secret.name}`}
        description={`Pass this one-time password to ${secret.email}. It is shown only now and can't be looked up later.`}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2 pl-4">
          <code data-testid="temporary-password" className="min-w-0 flex-1 select-all break-all font-mono text-[15px] font-medium tracking-wide">
            {value}
          </code>
          <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={copy}>
            {copied ? <Check aria-hidden className="text-success" /> : <Copy aria-hidden className="text-muted-foreground" />}
            {copied ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className="mt-3 text-[13px] text-muted-foreground">
          If it gets lost, open the user and choose Reset password to issue a new one.
        </p>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
