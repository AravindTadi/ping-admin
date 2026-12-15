/**
 * Runtime (Zod) schemas for the parts of the Pingora API the dashboard uses.
 *
 * `schema.d.ts` next to this file is generated from the backend's OpenAPI document
 * (`npm run gen:api`). The `Conforms` checks at the bottom fail the type-check when a
 * schema here drifts from that generated contract.
 */
import { z } from "zod";
import type { components } from "./schema";

type Api = components["schemas"];

const json = z.record(z.string(), z.unknown());

export const ORDER_STATUSES = ["placed", "confirmed", "preparing", "ready", "completed", "rejected", "cancelled"] as const;
export const OrderStatus = z.enum(ORDER_STATUSES);
export type OrderStatus = z.infer<typeof OrderStatus>;

// --- Tenants, restaurants, channels ---------------------------------------------------------

export const Tenant = z.object({
  id: z.string(),
  name: z.string(),
  plan: z.string(),
  status: z.string(),
  created_at: z.string(),
});
export type Tenant = z.infer<typeof Tenant>;

export const HoursEntry = z.object({
  day_of_week: z.number().int().min(0).max(6), // 0 = Monday
  opens_at: z.string(),
  closes_at: z.string(),
});
export type HoursEntry = z.infer<typeof HoursEntry>;

export const Restaurant = z.object({
  id: z.string(),
  tenant_id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address_line1: z.string().nullable(),
  address_line2: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  postal_code: z.string().nullable(),
  country: z.string(),
  timezone: z.string(),
  currency: z.string(),
  tax_rate_bps: z.number().int(),
  prep_time_minutes: z.number().int(),
  is_accepting_orders: z.boolean(),
  paused_until: z.string().nullable(),
  settings: json,
  ai_persona: json,
  hours: z.array(HoursEntry),
});
export type Restaurant = z.infer<typeof Restaurant>;

export const ChannelAccount = z.object({
  id: z.string(),
  channel: z.string(),
  external_id: z.string(),
  display_phone: z.string().nullable(),
  status: z.string(),
});
export type ChannelAccount = z.infer<typeof ChannelAccount>;

// --- Menu -------------------------------------------------------------------------------------

export const MenuOption = z.object({
  id: z.string(),
  name: z.string(),
  price_delta_minor: z.number().int(),
  is_default: z.boolean(),
  is_available: z.boolean(),
  sort_order: z.number().int(),
});

export const OptionGroup = z.object({
  id: z.string(),
  name: z.string(),
  min_select: z.number().int(),
  max_select: z.number().int(),
  sort_order: z.number().int(),
  options: z.array(MenuOption),
});
export type OptionGroup = z.infer<typeof OptionGroup>;

export const MenuItem = z.object({
  id: z.string(),
  category_id: z.string(),
  code: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  price_minor: z.number().int(),
  currency: z.string(),
  tags: z.array(z.string()),
  allergens: z.array(z.string()),
  calories: z.number().int().nullable(),
  image_url: z.string().nullable(),
  is_available: z.boolean(),
  is_archived: z.boolean(),
  sort_order: z.number().int(),
  option_groups: z.array(OptionGroup),
});
export type MenuItem = z.infer<typeof MenuItem>;

export const MenuCategory = z.object({
  id: z.string(),
  menu_id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  sort_order: z.number().int(),
  items: z.array(MenuItem).default([]),
});
export type MenuCategory = z.infer<typeof MenuCategory>;

export const Menu = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  is_active: z.boolean(),
  sort_order: z.number().int(),
  categories: z.array(MenuCategory).default([]),
});
export type Menu = z.infer<typeof Menu>;

// --- Orders -----------------------------------------------------------------------------------

export const OrderSummary = z.object({
  id: z.string(),
  order_number: z.number().int(),
  business_date: z.string(),
  status: OrderStatus,
  customer_name: z.string().nullable(),
  total_minor: z.number().int(),
  currency: z.string(),
  pickup_eta: z.string().nullable(),
  created_at: z.string(),
  version: z.number().int(),
});
export type OrderSummary = z.infer<typeof OrderSummary>;

export const OrderItem = z.object({
  id: z.string(),
  menu_item_id: z.string().nullable(),
  name_snapshot: z.string(),
  unit_price_minor: z.number().int(),
  quantity: z.number().int(),
  options_snapshot: z.array(json),
  special_instructions: z.string().nullable(),
  line_total_minor: z.number().int(),
});
export type OrderItem = z.infer<typeof OrderItem>;

export const Order = OrderSummary.extend({
  restaurant_id: z.string(),
  customer_id: z.string(),
  // Added with receipt printing; older API builds leave it out.
  customer_phone: z.string().nullable().default(null),
  fulfillment_type: z.string(),
  subtotal_minor: z.number().int(),
  tax_minor: z.number().int(),
  fees_minor: z.number().int(),
  payment_status: z.string(),
  payment_method: z.string(),
  requested_pickup_at: z.string().nullable(),
  notes: z.string().nullable(),
  status_reason: z.string().nullable(),
  items: z.array(OrderItem),
  history: z.array(
    z.object({
      from_status: z.string().nullable(),
      to_status: z.string(),
      actor: z.string(),
      reason: z.string().nullable(),
      created_at: z.string(),
    }),
  ),
});
export type Order = z.infer<typeof Order>;

// --- Receipt printing ---------------------------------------------------------------------------
// Not in the generated OpenAPI types yet, so these follow the printing API contract by hand.
// Run `npm run gen:api` once the backend ships it and add them to the checks at the bottom.

export const PAPER_WIDTHS = [80, 58] as const;

export const PrintStation = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  auto_print: z.boolean(),
  paper_width_mm: z.number().int(),
  last_seen_at: z.string().nullable(),
  created_at: z.string(),
});
export type PrintStation = z.infer<typeof PrintStation>;

export const Receipt = z.object({
  restaurant: z.object({ name: z.string(), address: z.string().nullable(), phone: z.string().nullable() }),
  order_id: z.string(),
  order_number: z.number().int(),
  placed_at: z.string(),
  placed_at_local: z.string(),
  pickup_at_local: z.string().nullable(),
  fulfillment_type: z.string(),
  customer_name: z.string().nullable(),
  customer_phone: z.string().nullable(),
  items: z.array(
    z.object({
      quantity: z.number().int(),
      name: z.string(),
      unit_price_minor: z.number().int(),
      line_total_minor: z.number().int(),
      options: z.array(z.object({ group: z.string(), option: z.string(), price_delta_minor: z.number().int() })),
      special_instructions: z.string().nullable(),
    }),
  ),
  notes: z.string().nullable(),
  currency: z.string(),
  subtotal_minor: z.number().int(),
  tax_minor: z.number().int(),
  fees_minor: z.number().int(),
  total_minor: z.number().int(),
  payment_status: z.enum(["unpaid", "paid"]),
  payment_method: z.string(),
  is_reprint: z.boolean(),
});
export type Receipt = z.infer<typeof Receipt>;

export const PrintJob = z.object({
  id: z.string(),
  order_id: z.string(),
  station_id: z.string(),
  order_number: z.number().int(),
  reason: z.enum(["new_order", "reprint"]),
  status: z.enum(["pending", "claimed", "printed", "failed"]),
  attempts: z.number().int(),
  last_error: z.string().nullable(),
  created_at: z.string(),
  printed_at: z.string().nullable(),
  receipt: Receipt.nullable(),
});
export type PrintJob = z.infer<typeof PrintJob>;

export const PrintStationCreateInput = z.object({
  name: z.string().trim().min(1, "Give the station a name").max(80, "Keep the name under 80 characters"),
  paper_width_mm: z.union([z.literal(80), z.literal(58)]).default(80),
});
export type PrintStationCreateInput = z.input<typeof PrintStationCreateInput>;

export const PrintStationUpdateInput = z
  .object({
    name: z.string().trim().min(1, "Give the station a name").max(80, "Keep the name under 80 characters"),
    enabled: z.boolean(),
    auto_print: z.boolean(),
    paper_width_mm: z.union([z.literal(80), z.literal(58)]),
  })
  .partial();
export type PrintStationUpdateInput = z.infer<typeof PrintStationUpdateInput>;

// --- Request bodies (inputs are validated before they leave the dashboard) ---------------------

export const TransitionInput = z.object({
  to: OrderStatus,
  version: z.number().int(),
  eta_minutes: z.number().int().min(1).max(240).nullish(),
  reason: z.string().max(500).nullish(),
});
export type TransitionInput = z.infer<typeof TransitionInput>;

export const OptionGroupInput = z.object({
  name: z.string().trim().min(1, "Group name is required").max(100),
  min_select: z.number().int().min(0),
  max_select: z.number().int().min(1),
  sort_order: z.number().int().default(0),
  options: z.array(
    z.object({
      name: z.string().trim().min(1, "Option name is required").max(100),
      price_delta_minor: z.number().int(),
      is_default: z.boolean().default(false),
      is_available: z.boolean().default(true),
      sort_order: z.number().int().default(0),
    }),
  ),
});
export type OptionGroupInput = z.infer<typeof OptionGroupInput>;

export const ItemInput = z.object({
  category_id: z.string(),
  code: z.string().regex(/^[A-Za-z0-9-]{1,16}$/, "Code: 1–16 letters, digits or dashes"),
  name: z.string().trim().min(1, "Name is required").max(200),
  description: z.string().trim().nullable(),
  price_minor: z.number().int().min(0, "Price cannot be negative"),
  is_available: z.boolean(),
  sort_order: z.number().int(),
  option_groups: z.array(OptionGroupInput),
});
export type ItemInput = z.infer<typeof ItemInput>;

export const RestaurantUpdateInput = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    address_line1: z.string().nullable(),
    address_line2: z.string().nullable(),
    city: z.string().nullable(),
    state: z.string().max(50).nullable(),
    postal_code: z.string().nullable(),
    timezone: z.string(),
    tax_rate_bps: z.number().int().min(0).max(10000),
    prep_time_minutes: z.number().int().min(1).max(240),
    is_accepting_orders: z.boolean(),
    settings: json,
  })
  .partial();
export type RestaurantUpdateInput = z.infer<typeof RestaurantUpdateInput>;

// --- Contract checks against the generated OpenAPI types --------------------------------------

type Conforms<T extends U, U> = T;
export type _Checks = [
  Conforms<Tenant, Api["TenantOut"]>,
  Conforms<Restaurant, Api["RestaurantOut"]>,
  Conforms<ChannelAccount, Api["ChannelAccountOut"]>,
  Conforms<Menu, Api["MenuOut"]>,
  Conforms<Order, Api["OrderOut"]>,
  Conforms<HoursEntry, Api["HoursEntry"]>,
  Conforms<TransitionInput, Api["TransitionRequest"]>,
  Conforms<ItemInput, Api["ItemCreate"]>,
  Conforms<RestaurantUpdateInput, Api["RestaurantUpdate"]>,
];
