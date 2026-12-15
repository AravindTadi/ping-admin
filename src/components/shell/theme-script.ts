/**
 * Theme constants shared by the server-rendered <head> script and the client ThemeProvider.
 * Not a client module: the root layout needs the script as a plain string.
 */
export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "pingora:theme";
export const DEFAULT_PREFERENCE: ThemePreference = "dark";
export const SYSTEM_DARK = "(prefers-color-scheme: dark)";

/** Runs before first paint so the page never flashes the wrong theme. Mirrors ThemeProvider. */
export const themeInitScript = `(function(){var d=document.documentElement;try{var p=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});if(p!=="light"&&p!=="dark"&&p!=="system")p=${JSON.stringify(
  DEFAULT_PREFERENCE,
)};var k=p==="dark"||(p==="system"&&matchMedia(${JSON.stringify(SYSTEM_DARK)}).matches);d.classList.toggle("dark",k);d.style.colorScheme=k?"dark":"light"}catch(e){d.classList.add("dark")}})()`;
