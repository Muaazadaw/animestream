import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { overLimit, tooMany } from "@/lib/rate-limit";
import { anilistEndpoint } from "@/lib/anilist-endpoint";
import { timeLookups } from "@/lib/sources/animeheaven";
import { animeRef } from "@/lib/sources";
import { searchTitles as searchMangaFire } from "@/lib/manga/mangafire";
import { homeRelayConfigured, relayConfigured, relayed } from "@/lib/relay";
import { hasRedis, redisClient } from "@/lib/redis";

// GET /api/health → { storage, redis, anilist, relay }
// A quick, secret-free check that the Worker can reach its storage and AniList.
// Open (no session) so it also works while sign-in is broken; it never returns
// the REST URL, the token, or any stored data.

export const dynamic = "force-dynamic";

async function timed<T>(fn: () => Promise<T>): Promise<{ ms: number; value?: T; error?: string }> {
  const t0 = Date.now();
  try {
    const value = await fn();
    return { ms: Date.now() - t0, value };
  } catch (e) {
    return { ms: Date.now() - t0, error: String(e).slice(0, 300) };
  }
}

/** The owner's admin password in the x-admin-password header (the same one /api/admin takes). */
function isAdmin(req: Request): boolean {
  const expected = process.env.ADMIN_PASSWORD ?? "";
  const given = req.headers.get("x-admin-password") ?? "";
  if (expected.length < 12 || given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

// This page is open to everyone and each run makes real requests (AniList, the relay, MangaFire, Atsumaru), so a
// run is shared for 15 seconds and one address may ask 30 times a minute.
let shared: { at: number; body: unknown } | null = null;

export async function GET(req: Request) {
  const heavy = new URL(req.url).searchParams.has("aheaven") && isAdmin(req);
  if (!heavy) {
    if (await overLimit(req, "health", 30, 60)) return tooMany(60);
    if (shared && Date.now() - shared.at < 15_000) return NextResponse.json(shared.body);
  }
  const configured = hasRedis();

  let redis: Record<string, unknown> = { configured, used: false };
  if (configured) {
    const key = "health:probe";
    let reached = false;
    const set = await timed(async () => {
      reached = true;
      return redisClient().set(key, { at: Date.now() });
    });
    const get = reached ? await timed(() => redisClient().get<{ at: number }>(key)) : { ms: 0, error: "skipped" };
    await timed(() => redisClient().del(key));
    redis = {
      configured,
      used: true,
      setMs: set.ms,
      setError: set.error ?? null,
      getMs: get.ms,
      getError: get.error ?? null,
      roundTrip: get.value && typeof get.value === "object" ? "ok" : "empty",
    };
  }

  const { url, headers } = anilistEndpoint();
  const anilist = await timed(async () => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
      body: JSON.stringify({ query: "query { Media(id: 21) { id } }" }),
      cache: "no-store",
    });
    return { status: res.status, body: (await res.text()).slice(0, 120) };
  });

  // The relay's health page too: it's the same Render service, and touching it also wakes it.
  const relayBase = (process.env.ANILIST_PROXY_URL ?? "").trim().replace(/\/$/, "");
  const relay = relayBase
    ? await timed(async () => {
        const res = await fetch(relayBase, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
        return { status: res.status, body: (await res.text()).slice(0, 80) };
      })
    : null;

  // Atsumaru turns Cloudflare away, so it's reached through that relay: one small search says whether it works.
  const atsumaru = relayBase
    ? await timed(async () => {
        const res = await relayed("https://atsu.moe/collections/manga/documents/search?q=solo&query_by=title&per_page=1", "https://atsu.moe/", 30_000);
        return { status: res.status, body: (await res.text()).slice(0, 60) };
      })
    : null;

  // MangaFire's API answers neither Cloudflare nor (maybe) Render: run its real search and say how many titles came back.
  const mangafire = await timed(async () => {
    const hits = await searchMangaFire("one piece");
    return { titles: hits.length, home: homeRelayConfigured(), render: relayConfigured() };
  });

  // AnimeHeaven: how long finding one episode takes the new way (one call to Render) and the old way (step by step from the Worker).
  // (Only for the owner: it asks the Render service for real lookups.)
  const heaven = heavy
    ? await timed(async () => {
        const anime = await animeRef(125367);
        if (!anime) return null;
        // An episode that changes every minute, so the first run isn't answered from Render's saved links.
        const episode = 1 + (Math.floor(Date.now() / 60_000) % 12);
        const first = await timeLookups(anime, episode);
        const second = await timeLookups(anime, episode);
        return { first, second };
      })
    : null;

  const body = {
    ...(heaven ? { animeheaven: "value" in heaven ? heaven.value : { error: heaven.error } } : {}),
    mangafire: { ms: mangafire.ms, ...("value" in mangafire ? mangafire.value : { error: mangafire.error }) },
    storage: configured ? "redis" : "file",
    redis,
    anilist: { viaProxy: url !== "https://graphql.anilist.co", ms: anilist.ms, ...("value" in anilist ? anilist.value : { error: anilist.error }) },
    atsumaru: atsumaru ? { ms: atsumaru.ms, ...("value" in atsumaru ? atsumaru.value : { error: atsumaru.error }) } : null,
    relay: relay && relayBase
      ? { configured: true, ms: relay.ms, ...("value" in relay ? relay.value : { error: relay.error }) }
      : { configured: relayConfigured() },
  };
  if (!heavy) shared = { at: Date.now(), body };
  return NextResponse.json(body);
}
