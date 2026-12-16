# Pingora Dashboard

The web dashboard for Pingora, the multi-tenant WhatsApp ordering platform for restaurants.
Restaurant staff work the live order queue, owners manage the menu, hours and settings, and
the Pingora team manages tenants. It is a standalone Next.js project that talks to the
existing Pingora FastAPI backend over its `/v1` admin API; it does not contain or modify
any backend code.

## Requirements

- Node.js **20.19+** or **22.12+** (Tailwind CSS v4 needs it; `.nvmrc` pins 20.19.6, so `nvm use`)
- The Pingora API running and seeded (`docker compose up --build` in the API repo, port 8000)

## Setup

```bash
nvm use
npm install
cp .env.example .env.local     # then set PINGORA_ADMIN_API_KEY and AUTH_SECRET (see below)
npm run seed                   # checks the API and creates the demo users
npm run dev                    # http://localhost:3100
```

Sign in with one of the demo accounts. All three use the password in `SEED_DEMO_PASSWORD`:

| Email | Role | Sees |
| --- | --- | --- |
| `staff@maplestreetgrill.test` | Staff | Orders, menu availability |
| `owner@maplestreetgrill.test` | Owner | Orders, menu, hours, settings |
| `admin@pingora.test` | Platform admin | Everything, plus Tenants, Users and the tenant switcher |

### Demo orders

Orders normally arrive through WhatsApp and the admin API has no create-order endpoint, so a
freshly seeded backend has an empty queue. To put four demo orders on the board, run this
from the API repo:

```bash
docker compose exec -T db psql -U restaurant_owner -d restaurant -v ON_ERROR_STOP=1 < /path/to/pingora-dashboard/scripts/demo-orders.sql
```

Accepting or readying an order makes the API message the customer on WhatsApp. The demo
customers use fictional 555-01xx numbers; set `WHATSAPP_SEND_ENABLED=false` in the API's
`.env` if you would rather it only log.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_API_URL` | Base URL of the Pingora API. Read only on the server. |
| `PINGORA_API_AUTH` | `api-key` (MVP) or `cognito` (Phase 2, not implemented yet). |
| `PINGORA_ADMIN_API_KEY` | Must equal `ADMIN_API_KEY` in the API's `.env`. Never sent to the browser. |
| `AUTH_SECRET` | Signs and encrypts the session cookie. `openssl rand -base64 32`. |
| `AUTH_TRUST_HOST` | `true` when running behind a proxy or on localhost. |
| `NEXT_PUBLIC_ROOT_DOMAIN` | Tenants resolve from `<slug>.<root domain>` (default `pingora.app`). |
| `NEXT_PUBLIC_ORDERS_TRANSPORT` | `polling` (default) or `sse`. |
| `NEXT_PUBLIC_ORDERS_POLL_MS` | Polling interval, default `5000`. |
| `AUTH_USERS_FILE` / `AUTH_USERS_JSON` | Dashboard users: a JSON file (written by `npm run seed` and edited by the Users page) or the same JSON inline. Inline users are read-only: the Users page can list them but not change them. |
| `SEED_DEMO_PASSWORD`, `SEED_RESTAURANT_SLUG` | Used only by `npm run seed`. |

## Architecture

The browser never calls the Pingora API. Pages are client components that read through
same-origin BFF route handlers (`src/app/api/bff/*`, cached with TanStack Query) and write
through Server Actions (`src/actions/*`); both run on the Next.js server, where
`src/lib/tenant/server.ts` first decides who is calling and which tenant they are in (staff
and owners are pinned to their restaurant; a tenant subdomain such as
`maplestreetgrill.pingora.app` selects one; platform admins otherwise use the selector in
the top nav) and hands back an API client (`src/lib/api/client.ts`) already scoped to that
tenant, so no request can be made without a tenant decision. That client attaches
credentials through a small provider interface (`src/lib/auth/api-credentials.ts`: the
shared `X-Admin-Api-Key` today, a Cognito bearer token in Phase 2) and validates every
response with Zod schemas (`src/lib/api/schemas.ts`) that are type-checked against
`schema.d.ts`, generated from the backend's OpenAPI document with `openapi-typescript`.
Sign-in is Auth.js (NextAuth v5) with a Credentials provider and a JWT session in an
HttpOnly cookie; users come from a `UserStore` interface so Cognito can replace the JSON
store. Live orders come from an `OrderSource` (`src/lib/orders/source.ts`) with a polling
implementation and an SSE one behind the same interface, feeding one provider
(`src/lib/orders/live.tsx`) that owns the cache, optimistic transitions, and the new-order
badge and chime. All money, times and phone numbers are formatted in the restaurant's
locale, currency and time zone (`src/lib/format.ts`), never the browser's.

```
src/
  app/(dashboard)/   orders, menu, hours, settings, admin/tenants
  app/api/bff/       read-only JSON routes for the client
  actions/           Server Actions (every mutation)
  lib/api/           generated OpenAPI types, Zod schemas, server-side API client
  lib/auth/          Auth.js config, user store, roles, API credential providers
  lib/tenant/        tenant resolution (server) and context (client)
  lib/orders/        order source abstraction, live provider, status rules
  lib/print/         ESC/POS builder, receipt layout, tablet-app bridge, print agent
mock-api/            in-memory stand-in for the API, used by the tests
e2e/                 Playwright tests
scripts/             seed + demo orders
```

Regenerate the API types after the backend changes (API running on port 8000):

```bash
npm run gen:api
```

## Roles and users

Access is role-based, and the role is enforced on the server in every Server Action and BFF
route (`can.*` in `src/lib/auth/roles.ts`), never only in the UI.

| Role | Restaurant | Can do |
| --- | --- | --- |
| Staff | exactly one | Work the orders board, mark items sold out, print receipts |
| Owner | exactly one | Staff permissions, plus menu, hours, settings and print stations of that restaurant |
| Platform admin | all | Everything, plus Tenants and Users |

**Users page (`/admin/users`, platform admins only).** Create an account by name, email, role
and, for owners and staff, a restaurant picked from a dropdown. The dashboard generates a
one-time password and shows it once for the admin to pass on; only its hash is stored. The
user must replace it the first time they sign in: until they do, every page, route and action
sends them to the "Choose your password" screen. An
admin can also rename a user, change their role or restaurant, disable or delete the account,
and reset the password. Guard rails: admins can't change their own role, reset their own
password, or disable or delete themselves, and the last active platform admin can't be removed.

**Changes apply immediately.** The session cookie only proves who signed in. `requireSession()`
re-reads the account on every request, so a new role or restaurant applies on the next click,
and a disabled or deleted account, or a password reset, ends open sessions at once.

**Your account (`/account`, every role).** Reached from the name and avatar in the sidebar or
top bar. Shows the profile and lets the user change their own password (current password, then
a new one of at least 10 characters). Changing it signs the account out everywhere else and
keeps the current browser signed in. An admin whose password is lost needs another admin to
reset it.

**Limits of the MVP store.** Accounts live in one JSON file (`AUTH_USERS_FILE`), which suits a
single server with a writable disk. On Vercel the filesystem is read-only, so user management
there needs the Phase 2 identity provider (Cognito) behind the same `UserStore` interface.
There is no email sending, so "Forgot your password?" still ends with asking an admin for a reset.

## Orders page

One theme for the whole app, dark by default; the Light / Dark / System switch (sidebar on desktop, top bar on phones and tablets) is remembered per device. Colours come only from the tokens in `src/app/globals.css`, so components never use raw palette classes or `dark:` overrides. Keyboard:
`N` next order, `A` accept, `P` preparing, `R` ready, `D` picked up, `X` reject. Accepting
sends the ETA chosen in "Accept with"; rejecting requires a reason, which the customer
receives. The bell turns the new-order chime on.

## Receipt printing

A kitchen tablet prints a receipt on an 80 mm Bluetooth thermal printer (ESC/POS) the moment an
order is placed. 58 mm paper works too.

**How it works.** The server owns the print jobs. When an order is placed it creates one job for
every print station of the restaurant that is switched on and prints new orders. A print station
is a tablet running the Pingora tablet app, which is a thin Android shell around this dashboard.
While the dashboard is open there, the print agent (`src/lib/print/agent.tsx`, mounted in the
dashboard layout) asks the server every 4 seconds for that station's waiting jobs, builds the
receipt bytes in the browser (`escpos.ts`, `receipt.ts`), hands them to the app, and reports back
whether each one printed. A failed print goes back to the queue and is tried again, up to 5 times.
After a failed print the tablet claims nothing more until the printer answers a reset command
(which prints nothing), so a printer that is off or out of range costs one receipt one attempt and
the rest none. When the server does give up on a receipt, the tablet shows a notice that stays,
with a "Print receipt" button.

**Setting up a tablet (`/printing`).** Pair the printer in Android's
Bluetooth settings, open the dashboard in the tablet app, choose the printer under "This tablet",
print a test receipt, then press "Use this tablet to print new orders". Which station a device
is, and its paper width, are remembered on the device (`localStorage`, per restaurant), so staff
who sign in on that tablet later print without any setup. Staff can open the page too, to choose
or replace the printer, allow Bluetooth, print a test and join a station that already exists.
Creating a station, and the list that switches one off, renames it or removes it, are for owners
and platform admins.

**Print receipt.** Every order on the board has a printer button. On a tablet with a printer it
prints straight away; anywhere else it queues a copy for the kitchen's stations whose tablet is
running (seen in the last 45 seconds); and when there is none, or the restaurant has no station
at all, it opens the receipt in the browser's print dialog. A copy of an
order that already printed is marked `** REPRINT **`.

**The receipt.** Restaurant name, order number, time placed, pickup time, customer name and
phone, each item with its quantity, options and special instructions, the order note, subtotal,
tax, fees and total, and a large `PAID` or `PAY AT PICKUP - NOT PAID`. Printers start on code
page 437, so text is reduced to plain ASCII: accents are dropped (`é` prints as `e`), curly quotes
and dashes become straight ones, and anything else prints as `?`. Amounts use `$` or the ISO code.

**The bridge.** The tablet app injects `window.PingoraPrinter`. Every method is synchronous and
returns a string; `src/lib/print/bridge.ts` is the only code that touches it.

| Method | Returns |
| --- | --- |
| `appVersion()` | the app version |
| `listPrinters()` | JSON `[{ "name", "address" }]`: paired Bluetooth devices, `[]` without permission |
| `getStatus()` | JSON `{ "permission", "bluetoothOn", "address", "name", "connected" }` |
| `selectPrinter(address)` | JSON `{ "ok", "error"? }`; the choice survives restarts |
| `requestPermissions()` | `"ok"`; shows Android's Bluetooth prompt if needed |
| `print(base64Bytes, requestId)` | `"queued"`; when done the app calls `window.__pingoraPrintResult({ requestId, ok, error? })` |

**Limits.**

- The tablet app has to stay open and on screen. Nothing prints while it is closed or Android has
  put it to sleep; the jobs wait on the server and print when it is back.
- Delivery is at-least-once, so a receipt can very rarely print twice. A job that printed but
  could not be reported is remembered on the device (`localStorage`) and never printed again
  there. If the tablet app stays silent for 45 seconds the job is left claimed, and a late
  "printed" answer settles it; a second print happens only if the app says nothing for two more
  minutes although the paper came out, or the device's storage is cleared in that gap.
- A receipt that keeps failing on a printer that does answer is retried after 15, 30, 60 and
  120 seconds, then marked failed; the order then needs "Print receipt". With no printer chosen
  or Bluetooth off, the tablet claims nothing, so nothing is used up.
- "Running" for a station is judged by this server's clock against the API's `last_seen_at`.
- Only classic Bluetooth (SPP) ESC/POS printers. BLE-only and network (Wi-Fi, Ethernet) printers
  are not supported yet. No logos or QR codes, and no non-Latin scripts.
- The server API for print stations and jobs is not in the generated OpenAPI types yet; its Zod
  schemas in `src/lib/api/schemas.ts` are written by hand from the contract.

## Tests

```bash
npx playwright install chromium   # once
npm run test:e2e
```

The tests start the mock API and a separate dev server on port 3101, so they need neither
Docker nor the real backend and never touch real data. They cover the order accept flow
(mouse and keyboard, live arrival, reject), creating a menu item with options, role
restrictions, the admin create-tenant flow, and receipt printing: the receipt layout and bytes
(no browser), and the whole loop against a fake tablet app injected into the page, including a
dead printer, a lost report, a late answer from the app and a station removed elsewhere.

## Deploying

Deploy to Vercel as a normal Next.js project. Set the variables above (use
`AUTH_USERS_JSON` instead of a file), point `NEXT_PUBLIC_API_URL` at the API on AWS, add
the wildcard domain `*.pingora.app`, and make sure the API accepts traffic from Vercel.
No CORS configuration is needed on the API because only the Next.js server calls it.

## Where the backend differs from the original brief

These were found by reading the API and are worth knowing before building on this:

- **Routes are nested per restaurant** (`/v1/restaurants/{id}/orders`, `/menu`, ...), and
  the backend picks the RLS tenant from that restaurant id. The dashboard scopes every
  call that way and also sends `X-Tenant-Id` for when JWTs carry the tenant.
- **The WhatsApp provider is one global backend setting** (`WHATSAPP_PROVIDER`), not per
  tenant. The dashboard records the choice in `restaurant.settings.whatsapp_provider` and
  displays it, but choosing Twilio for a tenant does not reroute its traffic yet.
- **"Pickup window" has no backend field.** It is saved to
  `restaurant.settings.pickup_window_minutes` and nothing reads it yet.
- **The order list has no line items**, so the board fetches each order's detail
  (cached by id and version). An SSE endpoint that pushes full orders would remove this.
- **The admin key is all-powerful.** Tenant isolation between dashboard users is enforced
  by this app's server until the API verifies per-user JWTs.
- **Creating a tenant is three API calls** (tenant, restaurant, channel) with no
  transaction; the form reports exactly which step failed.

## Not built yet

- Forgot-password is a stub: it validates the email and sends nothing (needs Cognito).
- The SSE transport's BFF proxy route (`/api/bff/orders/stream`) waits on the backend's
  `/v1/orders/stream`; switch `NEXT_PUBLIC_ORDERS_TRANSPORT` to `sse` once both exist.
- Printing on BLE-only or network printers, and a list of failed print jobs in the dashboard.
- Email invites and emailed password resets, login rate limiting, analytics, billing, Embedded Signup.

## Integration tests

`e2e-real/` runs this dashboard's UI against the real Pingora FastAPI code instead of the mock
API. It needs the backend checkout, a Python with the backend's requirements, and the Postgres
from the backend's `docker compose up -d db`:

```bash
PINGORA_BACKEND_DIR=/path/to/pingora \
PINGORA_BACKEND_PYTHON=/path/to/venv/bin/python \
npx playwright test -c playwright.real.config.ts
```

The run creates its own database `restaurant_integration` (migrated, seeded, dropped at the end),
starts the API on port 8013 with `WHATSAPP_SEND_ENABLED=false` and `LLM_PROVIDER=fake`, and a
dashboard dev server on port 3103 (`.next-real`), so it never touches the `restaurant` database
or ports 8000 and 3100. Orders are placed through the backend's own services by
`e2e-real/helpers/place_order.py`, and every test checks what the backend then holds by asking
its API with the admin key. The API's output, tracebacks included, is in `.data/real-backend.log`.
Add `PINGORA_REAL_MODE=build` to test a production build (`.next-real-build`) instead of
`next dev`; it is faster and has no first-compile pauses. Next.js adds the dist directory to
`tsconfig.json`'s `include` on first run; that edit can be dropped.
