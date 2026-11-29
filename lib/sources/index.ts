import { airedEpisodes, getAnime, titleOf, type MediaDetail } from "../anilist";
import { aniflowProvider } from "./aniflow";
import { animotvslashHardSubProvider, animotvslashProvider } from "./animotvslash";
import { anipmProvider } from "./anipm";
import { anivexaHardSubProvider, anivexaProvider } from "./anivexa";
import { demoProvider } from "./demo";
import { kickassanimeProvider } from "./kickassanime";
import { reanimeProvider } from "./reanime";
import { selfHostedProvider } from "./self-hosted";
import type { AnimeRef, Audio, EpisodeInfo, SourceProvider } from "./types";

// Register providers here. Order = order on the server picker; the first one
// with episodes is selected by default. Hard-sub (h-sub) providers come first, then the
// soft-sub (s-sub) ones, then the rest.
const PROVIDERS: SourceProvider[] = [
  // h-sub
  anivexaHardSubProvider,
  animotvslashHardSubProvider,
  // s-sub
  aniflowProvider,
  anivexaProvider,
  kickassanimeProvider,
  animotvslashProvider,
  reanimeProvider,
  anipmProvider,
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
  return { id: m.id, title: titleOf(m.title), totalEpisodes: m.episodes, airedEpisodes: airedEpisodes(m) };
}

export async function animeRef(id: number): Promise<AnimeRef | null> {
  const m = await getAnime(id);
  return m ? toAnimeRef(m) : null;
}

export type ProviderEpisodes = { id: string; name: string; audio: Audio[]; tags: string[]; episodes: EpisodeInfo[] };

/** How long the watch page waits for one provider's episode list. */
const EPISODES_TIMEOUT_MS = 6000;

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
  return results.filter((r) => r.episodes.length > 0);
}

export type { AnimeRef, Audio, EpisodeInfo, SourceProvider, Stream } from "./types";