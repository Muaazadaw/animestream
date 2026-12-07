// Streams from AnimeAV1 (https://animeav1.com), ported from the Seanime extension by
// jabifx and yerasuu. Spanish anime: "sub" is Japanese audio with Spanish subtitles burned
// in, "dub" is Latin Spanish audio. The site is SvelteKit; its pages expose a
// `__data.json` route describing the catalogue, a show's episodes, and each episode's
// embed servers. Its HLS host only answers requests that look like its own player page
// (its Referer plus same-origin Sec-Fetch headers), which a browser can't send from
// another site, so the playlist and its segments go through this site's HLS route.

import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream } from "./types";
import { getJson, proxiedHls, titleScore, titlesOf } from "./util";

const BASE = "https://animeav1.com";
const HEADERS = {
  Accept: "*/*",
  "Accept-Language": "es-ES,es;q=0.9",
  Referer: `${BASE}/`,
};

type DataNode = { data?: unknown[] };
type Page = { nodes?: DataNode[] };

type Show = { slug: string; title: string };
type Embed = { server?: string; url?: string };

/** The catalogue search results inside a SvelteKit data page. */
function searchResults(page: Page | null): Show[] {
  const out: Show[] = [];
  const seen = new Set<string>();
  for (const node of page?.nodes ?? []) {
    const data = node?.data;
    if (!Array.isArray(data)) continue;
    const root = data[0] as { results?: unknown } | undefined;
    if (!root || typeof root.results !== "number") continue;
    const pointers = data[root.results];
    if (!Array.isArray(pointers)) continue;
    for (const ptr of pointers) {
      const entry = data[ptr as number] as { title?: unknown; slug?: unknown } | undefined;
      const title = typeof entry?.title === "number" ? data[entry.title] : entry?.title;
      const slug = typeof entry?.slug === "number" ? data[entry.slug] : entry?.slug;
      if (typeof title !== "string" || typeof slug !== "string" || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ slug, title });
    }
  }
  return out;
}

/** The show best matching this AniList entry (searched by each of its titles). */
async function findShow(anime: AnimeRef): Promise<Show | null> {
  const titles = titlesOf(anime);
  let best: Show | null = null;
  let bestScore = 0;
  for (const title of titles.slice(0, 4)) {
    const page = await getJson<Page>(`${BASE}/catalogo/__data.json?page=1&search=${encodeURIComponent(title)}`, HEADERS, 3600);
    for (const show of searchResults(page)) {
      const score = titleScore(show.title, titles);
      if (score > bestScore) {
        best = show;
        bestScore = score;
      }
    }
    if (bestScore >= 0.9) break;
  }
  return bestScore >= 0.5 ? best : null;
}

/** The data array carrying the show descriptor (the one whose `slug` points at this slug). */
function showData(page: Page | null, slug: string): { data: unknown[]; episodes: number } | null {
  for (const node of page?.nodes ?? []) {
    const data = node?.data;
    if (!Array.isArray(data)) continue;
    for (const obj of data) {
      if (!obj || typeof obj !== "object" || !("slug" in obj) || !("episodes" in obj)) continue;
      const o = obj as { slug?: unknown; episodes?: unknown };
      if (typeof o.slug === "number" && data[o.slug] === slug && typeof o.episodes === "number") {
        return { data, episodes: o.episodes };
      }
    }
  }
  return null;
}

async function episodesOf(show: Show): Promise<EpisodeInfo[]> {
  const page = await getJson<Page>(`${BASE}/media/${show.slug}/__data.json`, HEADERS, 600);
  const found = showData(page, show.slug);
  if (!found) return [];
  const pointers = found.data[found.episodes];
  if (!Array.isArray(pointers)) return [];
  const out: EpisodeInfo[] = [];
  pointers.forEach((ptr, i) => {
    const ep = found.data[ptr as number] as { number?: unknown; title?: unknown } | undefined;
    let number = i + 1;
    if (typeof ep?.number === "number") {
      const resolved = found.data[ep.number];
      if (typeof resolved === "number") number = resolved;
    }
    if (!Number.isInteger(number) || number <= 0) return;
    const title = typeof ep?.title === "number" ? found.data[ep.title] : ep?.title;
    out.push({ number, ...(typeof title === "string" && title ? { title } : {}) });
  });
  return out;
}

/** The embed servers for one episode, keyed by audio track ("SUB" / "DUB"). */
async function embedsOf(slug: string, episode: number): Promise<Record<string, Embed[]>> {
  const page = await getJson<Page>(`${BASE}/media/${slug}/${episode}/__data.json`, HEADERS, 600);
  for (const node of page?.nodes ?? []) {
    const data = node?.data;
    if (!Array.isArray(data)) continue;
    const root = data.find((x) => !!x && typeof x === "object" && "embeds" in x) as { embeds?: unknown } | undefined;
    if (!root || typeof root.embeds !== "number") continue;
    const raw = data[root.embeds] as Record<string, unknown>;
    const out: Record<string, Embed[]> = {};
    for (const [audio, ptr] of Object.entries(raw ?? {})) {
      if (typeof ptr !== "number") continue;
      const list = data[ptr];
      if (!Array.isArray(list)) continue;
      const embeds: Embed[] = [];
      for (const item of list) {
        const entry = data[item as number] as { server?: unknown; url?: unknown } | undefined;
        const server = typeof entry?.server === "number" ? data[entry.server] : entry?.server;
        const url = typeof entry?.url === "number" ? data[entry.url] : entry?.url;
        if (typeof server === "string" && typeof url === "string") embeds.push({ server, url });
      }
      out[audio] = embeds;
    }
    return out;
  }
  return {};
}

export const animeAv1Provider: SourceProvider = {
  id: "animeav1",
  name: "AnimeAV1 (ESP)",
  audio: ["sub", "dub"],
  tags: ["h-sub"],

  isEnabled() {
    return true;
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const show = await findShow(anime);
    return show ? episodesOf(show) : [];
  },

  async getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    const show = await findShow(anime);
    if (!show) return null;
    const embeds = await embedsOf(show.slug, episode);
    const list = embeds[audio === "dub" ? "DUB" : "SUB"] ?? embeds.SUB ?? embeds.DUB ?? [];
    const hls = list.find((e) => (e.server ?? "").toUpperCase() === "HLS" && /\/play\//.test(e.url ?? ""));
    if (!hls?.url) return null;
    const url = hls.url.replace("/play/", "/m3u8/");
    return {
      sources: [
        { url: await proxiedHls(url, "https://player.zilla-networks.com/"), type: "hls", quality: "auto", hardSub: audio === "sub" },
      ],
      subtitles: [],
    };
  },
};
