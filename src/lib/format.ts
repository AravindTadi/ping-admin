/**
 * All money, time and phone formatting goes through the restaurant's locale and time zone.
 * Nothing here reads the browser's settings, so a manager travelling abroad and the
 * kitchen iPad show the same thing.
 */
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

export interface Locale {
  locale: string; // BCP 47, e.g. "en-US"
  timeZone: string; // IANA, e.g. "America/Chicago"
  currency: string; // ISO 4217
  country: string; // ISO 3166-1 alpha-2
}

export function localeOf(r: { country: string; timezone: string; currency: string; settings?: Record<string, unknown> }): Locale {
  const override = typeof r.settings?.locale === "string" ? r.settings.locale : null;
  let locale = override ?? `en-${r.country}`;
  try {
    locale = Intl.getCanonicalLocales(locale)[0] ?? "en-US";
  } catch {
    locale = "en-US";
  }
  return { locale, timeZone: r.timezone, currency: r.currency, country: r.country };
}

export function minorUnitDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function formatMoney(minor: number, l: Pick<Locale, "locale" | "currency">): string {
  const digits = minorUnitDigits(l.currency);
  return new Intl.NumberFormat(l.locale, { style: "currency", currency: l.currency }).format(minor / 10 ** digits);
}

/** "12.5" -> 1250 (for USD). Returns null when the text is not a valid amount. */
export function parseMoney(text: string, currency: string): number | null {
  const digits = minorUnitDigits(currency);
  const cleaned = text.trim().replace(/[^\d.,-]/g, "").replace(/,/g, "");
  if (!/^-?\d*(\.\d*)?$/.test(cleaned) || !/\d/.test(cleaned)) return null;
  const [whole = "0", frac = ""] = cleaned.replace("-", "").split(".");
  if (frac.length > digits) return null;
  const minor = Number(whole || "0") * 10 ** digits + Number(frac.padEnd(digits, "0") || "0");
  return cleaned.startsWith("-") ? -minor : minor;
}

export function minorToInput(minor: number, currency: string): string {
  const digits = minorUnitDigits(currency);
  return (minor / 10 ** digits).toFixed(digits);
}

export function formatTime(iso: string | Date, l: Pick<Locale, "locale" | "timeZone">): string {
  return new Intl.DateTimeFormat(l.locale, { hour: "numeric", minute: "2-digit", timeZone: l.timeZone }).format(new Date(iso));
}

export function formatDateTime(iso: string | Date, l: Pick<Locale, "locale" | "timeZone">): string {
  return new Intl.DateTimeFormat(l.locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: l.timeZone,
    timeZoneName: "short",
  }).format(new Date(iso));
}

/** "14:30:00" (a wall-clock time in the restaurant) -> "2:30 PM" */
export function formatClock(hhmm: string, locale: string): string {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(
    new Date(Date.UTC(2000, 0, 1, h, m)),
  );
}

export function minutesBetween(fromIso: string | Date, to: Date): number {
  return Math.round((to.getTime() - new Date(fromIso).getTime()) / 60_000);
}

/** "4 min ago" / "in 12 min", independent of any locale's relative-time quirks. */
export function relativeMinutes(iso: string, now: Date): string {
  const diff = minutesBetween(iso, now);
  const abs = Math.abs(diff);
  const text = abs < 1 ? "now" : abs < 60 ? `${abs} min` : `${Math.floor(abs / 60)} h ${abs % 60} min`;
  if (abs < 1) return "just now";
  return diff >= 0 ? `${text} ago` : `in ${text}`;
}

/** The UTC instant at which "today" began in the given time zone. */
export function startOfDayInZone(timeZone: string, now = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const elapsedMs = ((get("hour") * 60 + get("minute")) * 60 + get("second")) * 1000 + now.getMilliseconds();
  return new Date(now.getTime() - elapsedMs);
}

/** Today's calendar date in the given time zone, as YYYY-MM-DD (matches `business_date`). */
export function todayInZone(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function formatPhone(raw: string | null | undefined, country: string): string {
  if (!raw) return "";
  const value = /^\d{8,15}$/.test(raw) ? `+${raw}` : raw; // WhatsApp ids are digits without "+"
  const parsed = parsePhoneNumberFromString(value, country as CountryCode);
  if (!parsed?.isValid()) return raw;
  return parsed.country === country ? parsed.formatNational() : parsed.formatInternational();
}

/** Normalises a typed phone number to WhatsApp's digits-with-country-code form, or null. */
export function toWhatsAppDigits(raw: string, country: string): string | null {
  const parsed = parsePhoneNumberFromString(raw.trim(), country as CountryCode);
  return parsed?.isValid() ? parsed.number.replace("+", "") : null;
}
