import { airedEpisodes, getAnime, titleOf, type MediaDetail } from "../anilist";
import { background, cached } from "../cache";
import { withTimeout } from "../timeout";
import { animeHeavenProvider } from "./animeheaven";
import { animotvslashHardSubProvider, animotvslashProvider } from "./animotvslash";
import { anipmProvider } from "./anipm";
import { demoProvider } from "./demo";
import { kickassanimeProvider } from "./kickassanime";
import { previewProvider } from "./preview";
import { reanimeHardSubProvider, reanimeProvider } from "./reanime";
import { selfHostedProvider } from "./self-hosted";
import { strmcxHardSubProvider, strmcxProvider } from "./strmcx";
import type { AnimeRef, Audio, EpisodeInfo, SourceProvider } from "./types";

// Register providers here. Order = order on the server picker; the first one
// with episodes is selected by default, and when a server fails the watch page moves
// on to the next one down. Hard-sub (h-sub) providers come first, then the soft-sub
// (s-sub) ones, fastest and most reliable first, then the non-English ones (only
// reached when every English server has failed), then the rest.
// Off for now: Anivexa (lib/sources/anivexa.ts), whose API deployment was disabled (HTTP 402).
// Also off: the AniFlow server (lib/sources/aniflow.ts), which took 6 to 11 s on an episode nobody
// had asked for yet (Dec 2026). The AniFlow proxies it shared (api/proxy) went 402 as well, so
// every server now streams through this site's own /api/hls and /api/subs routes.
// AnimeHeaven is back: its pages and files go over a raw TLS socket in custom-worker.ts, which is
// the only way past the headers it blocks (see lib/sources/animeheaven.ts).
const PROVIDERS: SourceProvider[] = [
  // h-sub
  // In this order (the default server, and where the watch page moves on to when one fails): Sun H-Sub,
  // AnimoTVSlash H-Sub, Reanime H-Sub. AnimeHeaven is slow to start and seek (its MP4s go through this Worker,
  // and it also needs a few seconds to resolve), so it closes the hard-sub group.
  strmcxHardSubProvider,
  animotvslashHardSubProvider,
  reanimeHardSubProvider,
  animeHeavenProvider,
  // s-sub
  anipmProvider,
  animotvslashProvider,
  kickassanimeProvider,
  reanimeProvider,
  // s-sub in strm.cx's own embedded player (Mayoi's player features don't apply), so after the rest
  strmcxProvider,
  // other
  selfHostedProvider,
  demoProvider,
  // Last resort for a show that has only just started: its trailer stands in for the episode.
  previewProvider,
];

export function enabledProviders() {
  return PROVIDERS.filter((p) => p.isEnabled());
}

export function findProvider(id: string) {
  return enabledProviders().find((p) => p.id === id) ?? null;
}

export function toAnimeRef(m: MediaDetail): AnimeRef {
  const titles = [...new Set([titleOf(m.title), m.title.english, m.title.romaji, m.title.native, ...(m.synonyms ?? [])].filter((t): t is string => !!t))];
  return { id: m.id, title: titleOf(m.title), titles, totalEpisodes: m.episodes, airedEpisodes: airedEpisodes(m), ...(m.trailer?.site === "youtube" ? { trailer: m.trailer.id } : {}) };
}

export async function animeRef(id: number): Promise<AnimeRef | null> {
  const m = await getAnime(id);
  return m ? toAnimeRef(m) : null;
}

export type ProviderEpisodes = { id: string; name: string; audio: Audio[]; tags: string[]; episodes: EpisodeInfo[] };

/** How long the watch page waits for one provider's episode list. */
const EPISODES_TIMEOUT_MS = 6000;

export { withTimeout };

// A provider that keeps failing (site down, blocked, changed) is left out for a while
// instead of costing every page view its full timeout. Per Worker isolate.
const FAILS_BEFORE_PAUSE = 3;
const PAUSE_MS = 3 * 60 * 1000;
const health = new Map<string, { fails: number; pausedUntil: number }>();

function paused(id: string) {
  return (health.get(id)?.pausedUntil ?? 0) > Date.now();
}

function report(id: string, ok: boolean) {
  if (ok) {
    health.delete(id);
    return;
  }
  const h = health.get(id) ?? { fails: 0, pausedUntil: 0 };
  h.fails++;
  if (h.fails >= FAILS_BEFORE_PAUSE) {
    h.pausedUntil = Date.now() + PAUSE_MS;
    h.fails = 0;
    console.warn(`[sources] ${id} paused for ${PAUSE_MS / 60000} min after repeated failures`);
  }
  health.set(id, h);
}

/** Run a provider call, recording whether it worked for the pause above. */
export async function tracked<T>(id: string, work: Promise<T>): Promise<T> {
  try {
    const value = await work;
    report(id, true);
    return value;
  } catch (e) {
    report(id, false);
    throw e;
  }
}

/** One provider's episodes for one show: fresh for 10 minutes. An empty answer (often a passing
 * block or timeout) is only kept in this Worker's memory for 2 minutes, never shared through Redis. */
function providerEpisodes(p: SourceProvider, anime: AnimeRef): Promise<EpisodeInfo[]> {
  return cached(
    `episodes:${p.id}:${anime.id}`,
    {
      fresh: 600,
      keep: 3 * 86400,
      freshFor: (eps) => (eps.length ? 600 : 120),
      persist: (eps) => eps.length > 0,
      // A list missing an episode that has aired since is worth a short wait for the new one.
      mustRefresh: (eps) => eps.length > 0 && Math.max(...eps.map((e) => e.number)) < anime.airedEpisodes,
      // Short: a long-running show is always "missing" its newest episode, and every page view
      // must not wait 4 s for it. The refresh carries on in the background either way.
      waitMs: 1200,
    },
    () => tracked(p.id, p.getEpisodes(anime)),
  );
}

/**
 * Episode lists from every enabled provider. Each list is cached on its own, so a slow
 * provider (an API waking from a cold start) never holds up the page: it's skipped after
 * a few seconds, keeps loading in the background, and shows up on the next visit.
 */
export async function episodesFor(anime: AnimeRef): Promise<ProviderEpisodes[]> {
  return (await episodesWithin(anime)).providers;
}

export type EpisodesBatch = { providers: ProviderEpisodes[]; complete: boolean };

/**
 * The same lists, but allowed to answer before every provider has: after `budgetMs` it returns
 * the ones that did (in provider order) and `complete: false`, while the rest keep loading in the
 * background. The watch page uses this so a fast server starts the player without waiting for
 * the slowest one; a later request picks up the rest from cache.
 */
export async function episodesWithin(anime: AnimeRef, budgetMs = 0): Promise<EpisodesBatch> {
  const all = enabledProviders();
  const order = new Map(all.map((p, i) => [p.id, i]));
  const done = new Map<string, ProviderEpisodes>();
  let settled = 0;

  const jobs = all.map(async (p) => {
    const base = { id: p.id, name: p.name, audio: p.audio ?? (["sub"] as Audio[]), tags: p.tags ?? [] };
    if (paused(p.id)) {
      settled++;
      return;
    }
    const job = providerEpisodes(p, anime);
    background(job);
    try {
      const episodes = await withTimeout(job, EPISODES_TIMEOUT_MS, p.id);
      // A provider that can dub but marks every episode of this show undubbed has no dub for it.
      const noDub = base.audio.includes("dub") && episodes.length > 0 && episodes.every((e) => e.dub === false);
      if (episodes.length > 0) {
        done.set(p.id, { ...base, audio: noDub ? base.audio.filter((a) => a !== "dub") : base.audio, episodes });
      }
    } catch (e) {
      console.error(`[sources] ${p.id} getEpisodes failed`, String(e).slice(0, 200));
    } finally {
      settled++;
    }
  });

  const listed = () => [...done.values()].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  if (budgetMs <= 0) {
    await Promise.all(jobs);
    return { providers: listed(), complete: true };
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(jobs),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, budgetMs);
    }),
  ]);
  if (timer) clearTimeout(timer);
  const complete = settled === all.length;
  return { providers: listed(), complete };
}

/** Servers whose episode list is what they really have. AnimoTVSlash (and the demo) list every aired episode, have it or not. */
const HONEST_LISTS = [animeHeavenProvider, anipmProvider, kickassanimeProvider, reanimeProvider, selfHostedProvider];

/** Whether an episode can be watched yet: some server says it has it (phone notifications wait for this). */
export async function episodeIsUp(id: number, episode: number): Promise<boolean> {
  const found = await animeRef(id);
  if (!found) return false;
  // The title's own data can be cached from before the episode aired.
  const anime = { ...found, airedEpisodes: Math.max(found.airedEpisodes, episode) };
  const checks = [
    // Sun is asked about the one episode: for a long show its list is a guess too.
    ...[strmcxHardSubProvider, strmcxProvider].map((p) => p.getStream(anime, episode).then((s) => !!s)),
    ...HONEST_LISTS.filter((p) => p.isEnabled()).map((p) => providerEpisodes(p, anime).then((list) => list.some((e) => e.number === episode))),
  ];
  return (await Promise.all(checks.map((c) => withTimeout(c, 15_000, "episode check").catch(() => false)))).some(Boolean);
}

export type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream } from "./types";