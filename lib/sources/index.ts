import { airedEpisodes, getAnime, titleOf, type MediaDetail } from "../anilist";
import { hasRedis, redisClient } from "../redis";
import { aniflowProvider } from "./aniflow";
import { animeAv1Provider } from "./animeav1";
import { animeHeavenProvider } from "./animeheaven";
import { animeSaturnProvider } from "./animesaturn";
import { animotvslashHardSubProvider, animotvslashProvider } from "./animotvslash";
import { anipmProvider } from "./anipm";
import { anivexaHardSubProvider, anivexaProvider } from "./anivexa";
import { demoProvider } from "./demo";
import { kickassanimeProvider } from "./kickassanime";
import { reanimeHardSubProvider, reanimeProvider } from "./reanime";
import { selfHostedProvider } from "./self-hosted";
import type { AnimeRef, Audio, EpisodeInfo, SourceProvider } from "./types";

// Register providers here. Order = order on the server picker; the first one
// with episodes is selected by default. Hard-sub (h-sub) providers come first, then the
// soft-sub (s-sub) ones, then the rest.
const PROVIDERS: SourceProvider[] = [
  // h-sub
  anivexaHardSubProvider,
  animotvslashHardSubProvider,
  reanimeHardSubProvider,
  animeAv1Provider,
  animeSaturnProvider,
  // s-sub
  aniflowProvider,
  anivexaProvider,
  kickassanimeProvider,
  animotvslashProvider,
  reanimeProvider,
  anipmProvider,
  animeHeavenProvider,
  // other
  selfHostedProvider,
  demoProvider,
];

export function enabledProviders() {
  return PROVIDERS.filter((p) => p.isEnabled());
}

export function findProvider(id: string) {
  return enabledProviders().find((p) => p.id === id) ?? null;
}

export function toAnimeRef(m: MediaDetail): AnimeRef {
  const titles = [...new Set([titleOf(m.title), m.title.english, m.title.romaji, m.title.native, ...(m.synonyms ?? [])].filter((t): t is string => !!t))];
  return { id: m.id, title: titleOf(m.title), titles, totalEpisodes: m.episodes, airedEpisodes: airedEpisodes(m) };
}

export async function animeRef(id: number): Promise<AnimeRef | null> {
  const m = await getAnime(id);
  return m ? toAnimeRef(m) : null;
}

export type ProviderEpisodes = { id: string; name: string; audio: Audio[]; tags: string[]; episodes: EpisodeInfo[] };

/** How long the watch page waits for one provider's episode list. */
const EPISODES_TIMEOUT_MS = 6000;

/** Episode lists change at most a few times an hour; keep them for 10 minutes. */
const EPISODES_CACHE_SECONDS = 600;

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

/**
 * Episode lists from every enabled provider. A failing or slow provider (e.g.
 * an API waking from a cold start) is skipped rather than holding up the page.
 */
export async function episodesFor(anime: AnimeRef): Promise<ProviderEpisodes[]> {
  // Episode lists are the slowest part of a watch page: cache the merged result
  // so a second visit (or a shared link) renders immediately.
  const key = `episodes:${anime.id}:${anime.airedEpisodes ?? 0}`;
  if (hasRedis()) {
    const hit = await redisClient()
      .get<ProviderEpisodes[]>(key)
      .catch(() => null);
    if (hit && hit.length > 0) return hit;
  }

  const results = await Promise.all(
    enabledProviders().map(async (p) => {
      const base = { id: p.id, name: p.name, audio: p.audio ?? (["sub"] as Audio[]), tags: p.tags ?? [] };
      try {
        const episodes = await withTimeout(p.getEpisodes(anime), EPISODES_TIMEOUT_MS, p.id);
        // A provider that can dub but marks every episode of this show undubbed has no dub for it.
        const noDub = base.audio.includes("dub") && episodes.length > 0 && episodes.every((e) => e.dub === false);
        return { ...base, audio: noDub ? base.audio.filter((a) => a !== "dub") : base.audio, episodes };
      } catch (e) {
        console.error(`[sources] ${p.id} getEpisodes failed`, e);
        return { ...base, episodes: [] };
      }
    }),
  );
  const found = results.filter((r) => r.episodes.length > 0);
  if (hasRedis() && found.length > 0) {
    await redisClient()
      .set(key, found, { ex: EPISODES_CACHE_SECONDS })
      .catch(() => {});
  }
  return found;
}

export type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream } from "./types";