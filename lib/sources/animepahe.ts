// Episodes and streams from AnimePahe (https://animepahe.pw).
//
// Every request goes through the home relay (manga-relay/, on the owner's machine), because the
// site sits behind an interactive Cloudflare challenge: only a real Chrome clears it, and only the
// residential proxy the relay sends it through is trusted. The relay keeps one cleared tab and
// asks the site's own /api from inside it (see manga-relay/pahe.mjs), so this file just speaks to
// the relay's /pahe/* routes.
//
// A show is matched to AniList by title and year. Episodes come from the site's release list, and
// each episode's play page lists every resolution of both audio languages; the best one is turned
// into an HLS manifest by kwik, which only plays with kwik's own Referer, hence the /api/hls route.

import { getAnime } from "../anilist";
import { homeRelayConfigured, homeRelayJson } from "../relay";
import type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream } from "./types";
import { pickBest, proxiedHls, titlesOf } from "./util";

const REFERER = "https://kwik.cx/";
const PER_PAGE = 30;
const MAX_PAGES = 12;

type Relayed<T> = { status: number; data: T | null };
type Hit = { id: number; title: string; episodes?: number; year?: number; session: string };
type Release = { episode: number; session: string; title?: string; snapshot?: string; filler?: number; created_at?: string };
type ReleasePage = { last_page?: number; data?: Release[] };
type Button = { kwik: string; quality: string; audio: string; fansub?: string; av1?: boolean };
type PlayPage = { status: number; buttons: Button[]; poster?: string | null };
type StreamAnswer = { status: number; m3u8: string | null };
type Entry = { session: string; title?: string; snapshot?: string; filler: boolean; at: string };

type Found = { session: string; title: string; dub: boolean; episodes: Map<number, Entry> };

/** A relay job's answer, or null when the relay is off, unreachable, or the job errored. */
function ask<T>(path: string, params: Record<string, string | number>, timeoutMs = 25_000): Promise<T | null> {
  return homeRelayJson<T>(path, params, timeoutMs);
}

/** The site's own JSON out of a relay answer that wraps it ({ status, data }). */
const unwrap = <T>(answer: Relayed<T> | null): T | null => (answer?.status === 200 && answer.data ? answer.data : null);

async function search(query: string): Promise<Hit[]> {
  const body = unwrap(await ask<Relayed<{ data?: Hit[] }>>("/pahe/search", { q: query }, 20_000));
  return (body?.data ?? []).filter((h) => typeof h?.session === "string" && !!h.title);
}

/** AniList id → the AnimePahe show, kept for this server instance's life. */
const shows = new Map<number, Promise<Found | null>>();

function findShow(anime: AnimeRef): Promise<Found | null> {
  let job = shows.get(anime.id);
  if (!job) {
    job = (async () => {
      const meta = await getAnime(anime.id).catch(() => null);
      const wanted = titlesOf(anime);
      const wantedYear = meta?.seasonYear ?? meta?.startDate?.year ?? null;
      // The site's titles are short ("Frieren: Beyond Journey's End"), so the display title is
      // tried first; a title with too many words can score below the 0.5 cut.
      for (const query of [...new Set([anime.title, ...wanted])].slice(0, 3)) {
        const hits = await search(query);
        if (!hits.length) continue;
        const sameYear = wantedYear ? hits.filter((h) => !h.year || Math.abs(h.year - wantedYear) <= 1) : hits;
        const pick = pickBest(sameYear.length ? sameYear : hits, (h) => h.title, wanted);
        if (!pick) continue;
        const built = await build(pick);
        if (built) return built;
      }
      return null;
    })();
    job.catch(() => shows.delete(anime.id));
    shows.set(anime.id, job);
  }
  return job;
}

/** Every episode of one show (a page or two of releases), and whether it has an English dub. */
async function build(hit: Hit): Promise<Found | null> {
  const first = unwrap(await ask<Relayed<ReleasePage>>("/pahe/releases", { id: hit.session, sort: "episode_asc", page: 1 }));
  if (!first) return null;

  // Long shows page by 30 releases: cover the start of the show, and when the list runs past the
  // cap also take the newest pages (a 1000-episode show's last episode is on the last page).
  const total = Math.min(Math.max(Number(first.last_page ?? 1), 1), 60);
  const ascending = Math.min(total, MAX_PAGES, Math.max(1, Math.ceil((hit.episodes || 1) / PER_PAGE)));
  const wanted: { sort: string; page: number }[] = [];
  for (let p = 2; p <= ascending; p++) wanted.push({ sort: "episode_asc", page: p });
  if (total > MAX_PAGES) for (let p = 1; p <= 4; p++) wanted.push({ sort: "episode_desc", page: p });

  const rest = await Promise.all(
    wanted.map((w) => ask<Relayed<ReleasePage>>("/pahe/releases", { id: hit.session, ...w }, 25_000).then(unwrap)),
  );
  const episodes = new Map<number, Entry>();
  for (const page of [first, ...rest]) {
    for (const r of page?.data ?? []) {
      const number = Number(r.episode);
      if (!Number.isInteger(number) || number <= 0 || !r.session) continue;
      const at = String(r.created_at ?? "");
      const prev = episodes.get(number);
      // Two releases of the same episode (another fansub, another disc) exist: the newest is the
      // one the play page's default buttons point at.
      if (prev && prev.at >= at) continue;
      episodes.set(number, {
        session: r.session,
        title: r.title?.trim() || undefined,
        snapshot: r.snapshot || undefined,
        filler: r.filler === 1,
        at,
      });
    }
  }
  if (!episodes.size) return null;

  const firstEp = episodes.get(Math.min(...episodes.keys()))!;
  const play = await ask<PlayPage>("/pahe/play", { anime: hit.session, ep: firstEp.session }, 25_000);
  const dub = (play?.buttons ?? []).some((b) => b.audio === "eng");

  return { session: hit.session, title: hit.title, dub, episodes };
}

const qualityOf = (b: Button) => {
  const n = Number(b.quality);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export const animePaheProvider: SourceProvider = {
  id: "animepahe",
  name: "AnimePahe",
  audio: ["sub", "dub"],
  tags: ["s-sub"],

  isEnabled() {
    return homeRelayConfigured();
  },

  async getEpisodes(anime: AnimeRef): Promise<EpisodeInfo[]> {
    const show = await findShow(anime);
    if (!show) return [];
    return [...show.episodes.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([number, ep]) => ({
        number,
        title: ep.title,
        filler: ep.filler,
        // false on every episode makes the server picker drop its dub option for this show.
        dub: show.dub,
      }));
  },

  async getStream(anime: AnimeRef, episode: number, audio: Audio = "sub"): Promise<Stream | null> {
    const show = await findShow(anime);
    if (!show) return null;
    if (audio === "dub" && !show.dub) return null;
    const entry = show.episodes.get(episode);
    if (!entry) return null;

    const play = await ask<PlayPage>("/pahe/play", { anime: show.session, ep: entry.session }, 25_000);
    const buttons = (play?.buttons ?? []).filter((b) => b.kwik);
    if (!buttons.length) return null;

    const want = audio === "dub" ? "eng" : "jpn";
    const mine = buttons.filter((b) => b.audio === want);
    // A dub ask with no dubbed variant after all: the original audio beats no stream at all.
    const pool = mine.length ? mine : buttons;
    const best = pool.sort((a, b) => qualityOf(b) - qualityOf(a))[0];

    const stream = await ask<StreamAnswer>("/pahe/stream", { u: best.kwik }, 35_000);
    if (!stream?.m3u8) return null;
    return {
      sources: [
        { url: await proxiedHls(stream.m3u8, REFERER), type: "hls", quality: qualityOf(best) ? `${qualityOf(best)}p` : "auto" },
      ],
      audioLang: best.audio === "eng" ? "en" : "ja",
    };
  },
};
