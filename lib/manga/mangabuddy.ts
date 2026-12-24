// MangaBuddy (https://mangak.io): search, the details of its titles and the Trending shelves, from its JSON API.
// It isn't a chapter source any more (see sources.ts). Covers refuse requests without a mangak.io Referer, so they go
// through /api/manga/image. Server only.

const BASE = "https://mangak.io";
const API = "https://api.mangak.io";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const HEADERS = { "User-Agent": UA, Accept: "application/json", "X-Requested-With": "XMLHttpRequest", Referer: `${BASE}/` };
export const REFERER = `${BASE}/`;

/** Chapter ids from when it was a source ("bd-solo-leveling.chapter-12-5"), still in people's history: the reader opens that number elsewhere. */
export const CHAPTER_ID = /^bd-([a-z0-9-]{1,160})\.([a-z0-9-]{1,60})$/i;

async function api<T>(url: string, revalidate: number): Promise<T | null> {
  const res = await fetch(url, { headers: HEADERS, next: { revalidate }, signal: AbortSignal.timeout(12_000) }).catch(() => null);
  const body = res?.ok ? ((await res.json().catch(() => null)) as { success?: boolean; data?: T } | null) : null;
  return body?.success ? (body.data ?? null) : null;
}

type BdChapter = { url?: string; name?: string | null };

/** "Chapter 118.5" / "Vol.1 Chapter 5" → "118.5" / "5"; else the URL's "chapter-118-5" → "118.5". */
function chapterNumber(c: BdChapter): string | null {
  const m = (c.name ?? "").match(/chapter[-\s]*(\d+(?:[-.]\d+)?)/i) ?? (c.url ?? "").match(/chapter-(\d+(?:-\d+)?)(?:$|\/)/i);
  return m ? m[1].replace("-", ".") : null;
}

/** A title as MangaBuddy describes it, for titles that aren't on AniList (see lib/manga/external). */
export type BdTitle = {
  id: string;
  cv?: number | string | null;
  name: string;
  alt_names?: { name?: string }[] | null;
  cover?: string | null;
  summary?: string | null;
  status?: string | null;
  genres?: { name?: string }[] | null;
  release_date?: string | null;
  is_adult?: boolean;
  /** Links to AniList, MangaDex…: "https://anilist.co/manga/100826". */
  trackers?: { slug?: string; url?: string }[] | null;
};

/** Search results (without trackers; see getTitle). */
export async function searchTitles(q: string): Promise<BdTitle[]> {
  const res = await api<{ items?: BdTitle[] }>(`${API}/titles/search?page=1&limit=12&q=${encodeURIComponent(q)}`, 3600);
  return (res?.items ?? []).filter((t) => /^\w{1,24}$/.test(t.id));
}

/** One title's details, with its links to AniList and other trackers. */
export async function getTitle(id: string): Promise<BdTitle | null> {
  if (!/^\w{1,24}$/.test(id)) return null;
  const res = await api<{ title?: BdTitle }>(`${API}/titles/${id}`, 86400);
  return res?.title ?? null;
}

/** The AniList id a MangaBuddy title links to, if any. */
export function anilistIdOf(t: BdTitle): number | null {
  const url = t.trackers?.find((x) => x.slug === "anilist")?.url ?? "";
  return Number(url.match(/anilist\.co\/manga\/(\d+)/)?.[1]) || null;
}

/** True for a cover image on MangaBuddy's image servers ("rx.resmk.org/covers/…"); they want its Referer. */
export function isCoverUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /^rx\.[a-z0-9-]+\.[a-z]{2,6}$/.test(u.hostname) && /^\/covers\/[0-9a-f]+\.(?:webp|jpe?g|png)$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** A card for the manga home's shelves (MangaBuddy titles link to /manga/bd-<id>, which goes to AniList when it can). */
export type FeedCard = {
  key: string;
  href: string;
  title: string;
  cover: string | null;
  /** "Manga", "Manhwa" or "Manhua". */
  type: string;
  /** Bottom-left badge ("Ch. 41"), bottom-right ("4.7k reads"). */
  left: string | null;
  right: string | null;
  /** ISO time of the chapter, when it's an update. */
  at: string | null;
};

// Adult titles stay off the home page, as AniList's are.
const ADULT = /\b(adult|smut|mature|hentai|yaoi|yuri|ecchi-hard|sexual-violence)\b/;
const typeOf = (genres: string) => (/manhua/.test(genres) ? "Manhua" : /manhwa|webtoon/.test(genres) ? "Manhwa" : "Manga");
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const proxied = (u?: string | null) => (u && isCoverUrl(u) ? `/api/manga/image?u=${encodeURIComponent(u)}` : null);

type FeedTitle = { id: string; name: string; cover?: string; is_adult?: boolean; genre_slugs?: string | string[]; views_24h?: number; views_7d?: number };

/** Trending titles for "today" or "week", most viewed first, adult ones left out. */
export async function trendingTitles(window: "today" | "week"): Promise<FeedCard[]> {
  const res = await api<{ items?: FeedTitle[] }>(`${API}/trending/titles?limit=50${window === "week" ? "&window=week" : ""}`, 900);
  return (res?.items ?? [])
    .filter((t) => /^\w{1,24}$/.test(t.id) && !t.is_adult && !ADULT.test(String(t.genre_slugs ?? "")))
    .map((t) => {
      const views = window === "week" ? t.views_7d : t.views_24h;
      return {
        key: `bd-${t.id}`,
        href: `/manga/bd-${t.id}`,
        title: t.name,
        cover: proxied(t.cover),
        type: typeOf(String(t.genre_slugs ?? "")),
        left: null,
        right: views ? `${compact(views)} views` : null,
        at: null,
      };
    });
}

type HotChapter = { chapter?: { name?: string; url?: string }; reads_24h?: number; title?: FeedTitle & { genre_slugs?: string[] } };

/** The chapters read most in the last 24 hours, one per title, adult ones left out. */
export async function hotChapters(): Promise<FeedCard[]> {
  const res = await api<{ items?: HotChapter[] }>(`${API}/trending/chapters?limit=60`, 900);
  const seen = new Set<string>();
  const out: FeedCard[] = [];
  for (const h of res?.items ?? []) {
    const t = h.title;
    const genres = (t?.genre_slugs ?? []).join(",");
    if (!t || !/^\w{1,24}$/.test(t.id) || seen.has(t.id) || ADULT.test(genres)) continue;
    seen.add(t.id);
    const number = h.chapter && chapterNumber({ name: h.chapter.name, url: h.chapter.url });
    out.push({
      key: `bd-${t.id}`,
      href: `/manga/bd-${t.id}`,
      title: t.name,
      cover: proxied(t.cover),
      type: typeOf(genres),
      left: number ? `Ch. ${number}` : null,
      right: h.reads_24h ? `${compact(h.reads_24h)} reads` : null,
      at: null,
    });
  }
  return out;
}
