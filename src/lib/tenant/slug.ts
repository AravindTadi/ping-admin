/** "mapleStreetgrill", "maple-street-grill" and "Maple Street Grill" all compare equal. */
export function normalizeSlug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "restaurant"
  );
}

/**
 * The tenant label in a host name, if any:
 *   maplestreetgrill.pingora.app   -> "maplestreetgrill"
 *   maplestreetgrill.localhost:3100 -> "maplestreetgrill"
 *   app.pingora.app / localhost     -> null
 */
export function subdomainFromHost(host: string | null, rootDomain: string): string | null {
  if (!host) return null;
  const name = host.split(":")[0]!.toLowerCase();
  for (const root of [rootDomain.toLowerCase(), "localhost"]) {
    if (name.endsWith(`.${root}`)) {
      const label = name.slice(0, -root.length - 1);
      if (label && !label.includes(".") && !["www", "app", "admin"].includes(label)) return label;
    }
  }
  return null;
}
