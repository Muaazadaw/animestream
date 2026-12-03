import { NextResponse } from "next/server";
import { anilistEndpoint } from "@/lib/anilist-endpoint";
import { hasRedis, redisClient } from "@/lib/redis";

// GET /api/health → { storage, redis, anilist }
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

export async function GET() {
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

  return NextResponse.json({
    storage: configured ? "redis" : "file",
    redis,
    anilist: { viaProxy: url !== "https://graphql.anilist.co", ms: anilist.ms, ...("value" in anilist ? anilist.value : { error: anilist.error }) },
  });
}
