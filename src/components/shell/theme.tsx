"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * One theme for the whole app — sign-in, every dashboard page, dialogs and toasts.
 *
 * The preference ("light", "dark" or "system") lives in localStorage and is applied as a `dark`
 * class on <html>. Dark is the default: the orders board runs on kitchen screens all day, and the
 * rest of the app matches it rather than switching as you move between pages.
 */
import {
  DEFAULT_PREFERENCE,
  SYSTEM_DARK,
  THEME_STORAGE_KEY,
  type ResolvedTheme,
  type ThemePreference,
} from "./theme-script";

const isPreference = (v: unknown): v is ThemePreference => v === "light" || v === "dark" || v === "system";

function resolve(preference: ThemePreference): ResolvedTheme {
  if (preference !== "system") return preference;
  return window.matchMedia(SYSTEM_DARK).matches ? "dark" : "light";
}

function apply(theme: ResolvedTheme) {
  const root = document.documentElement;
  if (root.classList.contains("dark") === (theme === "dark")) return;
  // Switch in one step instead of letting every transition-colors element fade separately.
  root.classList.add("theme-switching");
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
  window.setTimeout(() => root.classList.remove("theme-switching"), 60);
}

const ThemeContext = createContext<{
  preference: ThemePreference;
  theme: ResolvedTheme;
  setPreference(next: ThemePreference): void;
}>({ preference: DEFAULT_PREFERENCE, theme: "dark", setPreference() {} });

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(DEFAULT_PREFERENCE);
  const [theme, setTheme] = useState<ResolvedTheme>("dark");

  // Pick up what the init script already applied.
  useEffect(() => {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    const initial = isPreference(stored) ? stored : DEFAULT_PREFERENCE;
    setPreferenceState(initial);
    setTheme(resolve(initial));
  }, []);

  useEffect(() => {
    apply(theme);
  }, [theme]);

  // Follow the OS while on "system", and other tabs when the preference changes there.
  useEffect(() => {
    const media = window.matchMedia(SYSTEM_DARK);
    const onSystem = () => {
      if (preference === "system") setTheme(media.matches ? "dark" : "light");
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const next = isPreference(e.newValue) ? e.newValue : DEFAULT_PREFERENCE;
      setPreferenceState(next);
      setTheme(resolve(next));
    };
    media.addEventListener("change", onSystem);
    window.addEventListener("storage", onStorage);
    return () => {
      media.removeEventListener("change", onSystem);
      window.removeEventListener("storage", onStorage);
    };
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
    setPreferenceState(next);
    setTheme(resolve(next));
  }, []);

  return <ThemeContext.Provider value={{ preference, theme, setPreference }}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);

const OPTIONS = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "System", icon: Monitor },
] as const;

/** Three-way theme switch. `compact` is a single button that steps through the options. */
export function ThemeSwitch({ compact, className }: { compact?: boolean; className?: string }) {
  const { preference, setPreference } = useTheme();

  if (compact) {
    const index = OPTIONS.findIndex((o) => o.value === preference);
    const current = OPTIONS[index] ?? OPTIONS[1];
    const next = OPTIONS[(index + 1) % OPTIONS.length] ?? OPTIONS[0];
    const Icon = current.icon;
    return (
      <button
        type="button"
        onClick={() => setPreference(next.value)}
        aria-label={`Theme: ${current.label}. Switch to ${next.label}`}
        title={`Theme: ${current.label}`}
        className={cn(
          "grid size-9 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
          className,
        )}
      >
        <Icon className="size-4" aria-hidden />
      </button>
    );
  }

  return (
    <div role="radiogroup" aria-label="Theme" className={cn("grid grid-cols-3 gap-0.5 rounded-lg bg-muted p-0.5", className)}>
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const selected = preference === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${label} theme`}
            title={`${label} theme`}
            onClick={() => setPreference(value)}
            className={cn(
              "flex h-7 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors",
              selected ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" aria-hidden />
            <span className="hidden xl:inline">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
