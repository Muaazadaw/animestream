// Artwork URLs in the app's own hands: AniList's and TMDB's image servers are slow from here
// (an AniList cover often takes a second) and sometimes unreachable from a visitor's network, so
// every cover, banner and logo is asked for through /api/cover instead. That route keeps a copy
// (Cloudflare's edge cache, then Redis) and tells the browser it never needs asking again, so
// rows stop showing flat colour blocks while their pictures trickle in.

const HOSTS = new Set(["s4.anilist.co", "image.tmdb.org"]);

/** The same picture through this site's cached image route, or the URL unchanged. */
export function imageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  // Checked before URL parsing: most strings in a query answer are titles and descriptions.
  if (!url.startsWith("https://s4.anilist.co/") && !url.startsWith("https://image.tmdb.org/")) return url;
  try {
    return HOSTS.has(new URL(url).hostname) ? `/api/cover?u=${encodeURIComponent(url)}` : url;
  } catch {
    return url;
  }
}

/**
 * Rewrite every artwork URL in an AniList answer, wherever it sits (covers, banners, character
 * pictures, studio logos, episode stills). The answer is freshly parsed JSON, so it is changed
 * in place rather than copied.
 */
export function proxiedImages<T>(value: T): T {
  if (typeof value === "string") return (value.startsWith("https://s4.anilist.co/") ? imageUrl(value) : value) as T;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = proxiedImages(value[i]);
    return value;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const next = proxiedImages(obj[key]);
      if (next !== obj[key]) obj[key] = next;
    }
  }
  return value;
}
