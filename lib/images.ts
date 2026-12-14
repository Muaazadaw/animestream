// Artwork URLs in the app's own hands: AniList's and TMDB's image servers are slow from here
// (an AniList cover often takes a second) and sometimes unreachable from a visitor's network, and
// TheTVDB's banners (the hero's backdrop and title logo when TMDB has neither) can take a second
// too, so every one of them is asked for through /api/cover instead. That route keeps a copy
// (Cloudflare's edge cache, then Redis) and tells the browser it never needs asking again, so
// rows stop showing flat colour blocks while their pictures trickle in.

const PREFIXES = ["https://s4.anilist.co/", "https://image.tmdb.org/", "https://artworks.thetvdb.com/"];

/** The paths /api/cover accepts (lib/pictures.ts). Anything else is left alone, so a rewrite is never a 400. */
function servable(parsed: URL): boolean {
  if (parsed.protocol !== "https:") return false;
  if (parsed.hostname === "s4.anilist.co") return parsed.pathname.startsWith("/file/anilistcdn/");
  // TMDB's full-size backdrops (the hero's, at 2–4 MB) stay direct: they are the one picture a
  // cache copy would make slower and heavier, and the browser's own srcset picks their size.
  if (parsed.hostname === "image.tmdb.org") return parsed.pathname.startsWith("/t/p/") && !parsed.pathname.startsWith("/t/p/original/");
  if (parsed.hostname === "artworks.thetvdb.com") return parsed.pathname.startsWith("/banners/");
  return false;
}

/** The same picture through this site's cached image route, or the URL unchanged. */
export function imageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  // Checked before URL parsing: most strings in a query answer are titles and descriptions.
  if (!PREFIXES.some((prefix) => url.startsWith(prefix))) return url;
  try {
    return servable(new URL(url)) ? `/api/cover?u=${encodeURIComponent(url)}` : url;
  } catch {
    return url;
  }
}

/**
 * Rewrite every artwork URL in an AniList answer, wherever it sits (covers, banners, character
 * pictures, studio logos, episode stills), and TheTVDB's banners and title logos. The answer is
 * freshly parsed JSON, so it is changed in place rather than copied.
 */
export function proxiedImages<T>(value: T): T {
  if (typeof value === "string") return (PREFIXES.some((prefix) => value.startsWith(prefix)) ? imageUrl(value) : value) as T;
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
