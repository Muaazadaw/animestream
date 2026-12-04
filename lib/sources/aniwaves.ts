// Streams from AniWaves (https://aniwaves.tv), an Aniwave-style site. Its search page lists
// shows (no AniList id, so they're matched by title), `ajax/episode/list/<id>` the episodes,
// `ajax/server/list` an episode's servers and `ajax/sources` a server's player page. Only the
// Vidplay server is used: its player (play.vhscdn.to) has a `getSources` call that answers with
// a plain HLS link. Sub is hard-subbed (signs and songs included); dub is English audio.
//
// AniWaves and its player refuse Cloudflare's servers (403), so on the live site the requests go
// through the AniFlow proxy. The video host only allows its own player's origin but is quick from
// Cloudflare (~10ms a segment, against 2-3s through AniFlow's proxy on Vercel), so the video goes
// through this Worker's own HLS route (app/api/hls).

import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream } from "./types";
import { cached } from "../cache";
import { hlsLink } from "../hls-link";
import { BROWSER_UA, proxied, titleScore, titlesOf } from "./util";

const BASE = "https://aniwaves.tv";
const PLAYER_REFERER = "https://play.vhscdn.to/";

// Direct is tried first (it works from home connections); after one refusal this isolate uses
// the AniFlow proxy from then on.
let directBlocked = false;

async function get(url: string, headers: Record<string, string> = {}, revalidate = 0): Promise<string | null> {
  const init = (u: string, h: Record<string, string>) =>
    fetch(u, {
      headers: h,
      ...(revalidate ? { next: { revalidate } } : { cache: "no-store" as const }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
  if (!directBlocked) {
    const res = await init(url, { "User-Agent": BROWSER_UA, ...headers });
    if (res?.status !== 403) return res?.ok ? res.text().catch(() => null) : null;
    directBlocked = true;
  }
  const res = await init(proxied(url, headers), {});
  return res?.ok ? res.text().catch(() => null) : null;
}

const ajax = (path: string, referer: string, revalidate = 0) =>
  get(`${BASE}/${path}`, { "X-Requested-With": "XMLHttpRequest", Referer: referer }, revalidate).then((text) => {
    try {
      const data = JSON.parse(text ?? "") as { status?: number; result?: unknown };
      return data.status === 200 ? data.result : null;
    } catch {
      return null;
    }
  });

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

type Show = { id: string; name: string; jp: string; eps: number };

/** Shows on a search results page. */
function parseSearch(html: string): Show[] {
  const out: Show[] = [];
  for (const item of html.split('<div class="item').slice(1)) {
    const id = item.match(/data-tip="(\d+)"/)?.[1];
    const name = item.match(/class="name d-title"[^>]*>([^<]+)</)?.[1];
    if (!id || !name) continue;
    const jp = item.match(/data-jp="([^"]*)"/)?.[1] ?? "";
    const eps = Number(item.match(/ep-status total"><span>(\d+)/)?.[1] ?? item.match(/ep-status sub"><span>\s*(\d+)/)?.[1] ?? 0);
    out.push({ id, name: decode(name).trim(), jp: decode(jp).trim(), eps });
  }
  return out;
}

/**
 * The AniWaves show for this AniList entry. Seasons can share a title but for punctuation
 * ("Kaguya-sama: Love is War" and "…Love is War?"), so ties go to an exact match of the raw
 * title, then to the episode count closest to AniList's.
 */
async function findShow(anime: AnimeRef): Promise<Show | null> {
  const titles = titlesOf(anime);
  const raw = new Set(titles.map((t) => t.trim().toLowerCase()));
  const rank = (s: Show) => ({
    s,
    score: Math.max(titleScore(s.name, titles), titleScore(s.jp, titles)),
    exact: raw.has(s.name.toLowerCase()) || raw.has(s.jp.toLowerCase()),
    off: anime.totalEpisodes && s.eps ? Math.abs(anime.totalEpisodes - s.eps) : 99,
  });
  const seen = new Map<string, Show>();
  let best: ReturnType<typeof rank> | undefined;
  for (const title of titles.slice(0, 3)) {
    const html = await get(`${BASE}/filter?keyword=${encodeURIComponent(title)}`, {}, 3600);
    for (const show of parseSearch(html ?? "")) seen.set(show.id, show);
    best = [...seen.values()]
      .map(rank)
      .sort((a, b) => b.score - a.score || Number(b.exact) - Number(a.exact) || a.off - b.off)[0];
    if (best && best.score === 1 && best.exact) break;
  }
  return best && best.score >= 0.75 ? best.s : null;
}

type Episode = EpisodeInfo & { ids: string };

type Found = { show: Show; episodes: Episode[] } | null;

/**
 * The show and its episodes, kept for a while: the watch page asks for the list when it opens and
 * again for each stream, and searching costs a second or two each time.
 */
const episodeList = (anime: AnimeRef) =>
  cached<Found>(
    `aniwaves:eps:${anime.id}`,
    { fresh: 900, keep: 86_400, freshFor: (d) => (d?.episodes.length ? 900 : 60), persist: (d) => !!d?.episodes.length },
    () => loadEpisodeList(anime),
  );

async function loadEpisodeList(anime: AnimeRef): Promise<Found> {
  const show = await findShow(anime);
  if (!show) return null;
  const html = await ajax(`ajax/episode/list/${show.id}`, `${BASE}/watch/${show.id}`, 600);
  if (typeof html !== "string") return null;
  const episodes: Episode[] = [];
  for (const [tag] of html.matchAll(/<a[^>]*data-num="[^"]*"[^>]*>/g)) {
    const number = Number(tag.match(/data-num="(\d+)"/)?.[1]);
    const ids = tag.match(/data-ids="([^"]+)"/)?.[1];
    if (!Number.isInteger(number) || number < 1 || !ids) continue;
    episodes.push({ number, ids: decode(ids), dub: tag.includes('data-dub="1"') });
  }
  return { show, episodes };
}

/** The Vidplay player's HLS link for an episode, with intro / outro times. */
async function vidplay(show: Show, ep: Episode, audio: Audio) {
  const referer = `${BASE}/watch/${show.id}/ep-${ep.number}`;
  const servers = await ajax(`ajax/server/list?servers=${ep.ids}`, referer);
  if (typeof servers !== "string") return null;
  const section = servers.split('data-type="').find((s) => s.startsWith(`${audio}"`)) ?? "";
  const link = section.match(/data-link-id="([^"]+)"[^>]*>\s*Vidplay\s*</i)?.[1];
  if (!link) return null;
  const source = (await ajax(`ajax/sources?id=${link}&asi=0&autoPlay=0`, referer)) as {
    url?: string;
    skip_data?: { intro?: number[]; outro?: number[] };
  } | null;
  const embed = source?.url;
  if (!embed || !/^https:\/\/play\.vhscdn\.to\//.test(embed)) return null;
  // The player page's data-id is the last part of its address, so the page itself isn't needed.
  const id = new URL(embed).pathname.split("/").pop();
  if (!id) return null;
  const json = await get(new URL(`getSources?id=${encodeURIComponent(id)}`, embed).href, { Referer: embed, Accept: "application/json" });
  let hls = "";
  let thumbnails: string | undefined;
  try {
    const data = JSON.parse(json ?? "") as { sources?: unknown; tracks?: { file?: string; kind?: string }[] };
    const s = data.sources;
    hls = typeof s === "string" ? s : Array.isArray(s) ? String((s[0] as { file?: string })?.file ?? s[0] ?? "") : "";
    // Its timeline preview pictures (a sprite sheet, open to any site).
    thumbnails = data.tracks?.find((t) => t.kind === "thumbnails" && /^https:\/\//.test(t.file ?? ""))?.file;
  } catch {
    return null;
  }
  if (!/^https:\/\//.test(hls)) return null;
  const range = (r?: number[]) => (r && r[1] > r[0] ? { start: r[0], end: r[1] } : undefined);
  return { hls, thumbnails, intro: range(source?.skip_data?.intro), outro: range(source?.skip_data?.outro) };
}

export const aniwavesProvider: SourceProvider = {
  id: "aniwaves",
  name: "AniWaves",
  audio: ["sub", "dub"],
  tags: ["h-sub"],

  isEnabled() {
    return true;
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const found = await episodeList(anime);
    return (found?.episodes ?? []).map(({ number, dub }) => ({ number, dub }));
  },

  async getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    const found = await episodeList(anime);
    const ep = found?.episodes.find((e) => e.number === episode);
    if (!found || !ep || (audio === "dub" && !ep.dub)) return null;
    const v = await vidplay(found.show, ep, audio);
    if (!v) return null;
    return {
      sources: [{ url: await hlsLink(v.hls, PLAYER_REFERER), type: "hls", quality: "auto", hardSub: audio === "sub" }],
      subtitles: [],
      ...(v.thumbnails ? { thumbnails: v.thumbnails } : {}),
      ...(v.intro ? { intro: v.intro } : {}),
      ...(v.outro ? { outro: v.outro } : {}),
    };
  },
};
