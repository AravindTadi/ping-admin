import { z } from "zod";
import { ChannelAccount } from "@/lib/api/schemas";

export const PROVIDERS = ["meta", "twilio"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_LABEL: Record<Provider, string> = { meta: "Meta Cloud API", twilio: "Twilio" };

/** The provider a restaurant is configured for (kept in restaurant.settings.whatsapp_provider). */
export function providerOf(settings: Record<string, unknown>): Provider {
  return settings.whatsapp_provider === "twilio" ? "twilio" : "meta";
}

export const TenantRow = z.object({
  restaurantId: z.string(),
  tenantId: z.string(),
  tenantName: z.string(),
  name: z.string(),
  slug: z.string(),
  status: z.string(),
  plan: z.string(),
  timezone: z.string(),
  currency: z.string(),
  country: z.string(),
  provider: z.enum(PROVIDERS),
  channels: z.array(ChannelAccount),
  isAcceptingOrders: z.boolean(),
  /** null when the count could not be loaded. */
  ordersToday: z.number().nullable(),
  ordersTodayCapped: z.boolean(),
});
export type TenantRow = z.infer<typeof TenantRow>;

export const CreateTenantInput = z.object({
  name: z.string().trim().min(2, "Name is required").max(200),
  timezone: z.string().min(1, "Pick a time zone"),
  currency: z.string().regex(/^[A-Z]{3}$/, "Pick a currency"),
  provider: z.enum(PROVIDERS),
  phoneNumberId: z.string().trim().max(64),
  displayPhone: z.string().trim().max(32),
});
export type CreateTenantInput = z.infer<typeof CreateTenantInput>;
