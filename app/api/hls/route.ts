import { hlsLink, hlsSignature, sameSignature } from "@/lib/hls-link";
import { relayed } from "@/lib/relay";
import { BROWSER_UA } from "@/lib/sources/util";

// GET /api/hls?u=<url>&r=<referer>&s=<signature>: an HLS stream through this Worker, for hosts that
// only serve their own player's site (a Referer / Origin check, or CORS for that site only).
// Playlists are rewritten so every playlist, key and segment they list comes back through here
// too; segments stream straight through. Links are signed by the server (lib/hls-link) instead of
// needing a login, so the strm.cx player, in its own iframe, can load them; any site may read the
// answers (CORS), but only for addresses Mayoi signed.
// Faster than AniFlow's HLS proxy on Vercel when the video host is on Cloudflare's network
// (AniWaves' takes ~10ms a segment from a Worker, 2-3s through Vercel).

const PLAYLIST = "application/vnd.apple.mpegurl";
// Playlist hosts that only the relay (lib/relay) can fetch, because they turn this Worker away.
// AniPM's is there (its segments are on beamcube.top, which is fine), and so is KickAssAnime's
// krussdomi family: its manifests (bl., hls. …) answer this Worker with 429, while its segments
// (bl1.* hosts) serve it directly, so those keep streaming from here.
const RELAY_HOSTS = new Set(["beta.cno.to"]);
const KICKASS = /(^|\.)krussdomi\.com$/i;
const KICKASS_SEGMENTS = /^bl1[^.]*\./i;

/** Whether this request must travel through the relay rather than from this Worker. */
function throughRelay(u: URL) {
  if (RELAY_HOSTS.has(u.hostname)) return true;
  return KICKASS.test(u.hostname) && !KICKASS_SEGMENTS.test(u.hostname);
}
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Range",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
};

/** Only public https addresses: never this machine or a private network. */
function allowed(u: URL) {
  if (u.protocol !== "https:") return false;
  const h = u.hostname;
  // Names that mean "inside a network" and any port other than 443 are never video hosts either.
  if (u.port && u.port !== "443") return false;
  return !(h === "localhost" || /\.(localhost|local|internal|lan|home|intranet|corp)$/i.test(h) || !h.includes(".") || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":"));
}

/**
 * A master playlist cut to its highest quality: the variant with the tallest picture (then the
 * highest bitrate). Everything else (audio and subtitle groups, other tags) stays.
 */
function bestOnly(text: string) {
  const lines = text.split("\n");
  const variants: { at: number; height: number; bw: number }[] = [];
  lines.forEach((l, i) => {
    if (!/^#EXT-X-STREAM-INF:/i.test(l.trim())) return;
    const height = Number(l.match(/RESOLUTION=\d+x(\d+)/i)?.[1] ?? 0);
    const bw = Number(l.match(/[:,]BANDWIDTH=(\d+)/i)?.[1] ?? 0);
    variants.push({ at: i, height, bw });
  });
  if (variants.length < 2) return text;
  const keep = [...variants].sort((a, b) => b.height - a.height || b.bw - a.bw)[0].at;
  const drop = new Set<number>();
  for (const v of variants) {
    if (v.at === keep) continue;
    drop.add(v.at);
    // The variant's address is the next line that isn't a tag.
    for (let j = v.at + 1; j < lines.length; j++) {
      if (lines[j].trim() && !lines[j].trim().startsWith("#")) {
        drop.add(j);
        break;
      }
    }
  }
  return lines.filter((_, i) => !drop.has(i)).join("\n");
}

async function rewrite(text: string, base: string, referer: string, direct: boolean) {
  const abs = (x: string) => new URL(x.trim(), base).href;
  // A playlist only gets signed links to addresses this proxy would fetch anyway; anything else is left unlisted.
  const link = (x: string) => {
    const u = abs(x);
    if (!allowed(new URL(u))) return Promise.resolve("about:blank");
    return direct ? Promise.resolve(u) : hlsLink(u, referer);
  };
  const lines = text.split("\n");
  return (
    await Promise.all(
      lines.map(async (line) => {
        const l = line.trim();
        if (!l) return line;
        if (!l.startsWith("#")) return link(l);
        const uri = l.match(/URI="([^"]+)"/)?.[1];
        return uri ? line.replace(`URI="${uri}"`, `URI="${await link(uri)}"`) : line;
      }),
    )
  ).join("\n");
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const raw = sp.get("u") ?? "";
  const referer = sp.get("r") ?? "";
  if (!raw || !sameSignature(sp.get("s"), await hlsSignature(raw, referer))) return new Response("Bad signature", { status: 403, headers: CORS });
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return new Response("Bad url", { status: 400, headers: CORS });
  }
  if (!allowed(target)) return new Response("Not allowed", { status: 400, headers: CORS });
  const headers: Record<string, string> = { "User-Agent": BROWSER_UA, Accept: "*/*" };
  if (/^https:\/\//.test(referer)) {
    headers.Referer = referer;
    headers.Origin = new URL(referer).origin;
    // Requests its own player page makes are same-origin (zilla-networks' segment host checks this).
    headers["Sec-Fetch-Site"] = "same-origin";
  }
  const range = req.headers.get("range");
  if (range) headers.Range = range;

  // Playlists on hosts that refuse this Worker go through the relay; everything else is fetched
  // directly. AniPM's host also refuses any request carrying a Referer, so its asks travel bare
  // while KickAssAnime's get the referer its own player would send.
  const relayIt = throughRelay(target);
  const relayReferer = KICKASS.test(target.hostname) ? referer : "";

  // The time limit covers waiting for the first bytes only: a whole episode streams for far longer,
  // and a limit on the transfer itself would cut it off mid-playback.
  let res: Response | null;
  if (relayIt) {
    res = await relayed(target.href, relayReferer, 25_000);
  } else {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 20_000);
    res = await fetch(target.href, { headers, cache: "no-store", signal: abort.signal }).catch(() => null);
    clearTimeout(timer);
  }
  if (!res || (!res.ok && res.status !== 206))
    return new Response(`Upstream ${res?.status ?? "unreachable"}`, {
      status: res?.status === 404 ? 404 : 502,
      headers: CORS,
    });

  const type = res.headers.get("content-type") ?? "";
  // Some hosts label playlists and segments as images and give playlists addresses without
  // ".m3u8", so a playlist is known by its first bytes. Anything else streams on unread.
  const reader = res.body?.getReader();
  const first = reader ? await reader.read() : { done: true, value: undefined };
  const head = first.value ? new TextDecoder().decode(first.value.subarray(0, 16)) : "";
  if (head.replace(/^﻿/, "").trimStart().startsWith("#EXTM3U")) {
    const parts = [first.value!];
    for (let r = await reader!.read(); !r.done; r = await reader!.read()) parts.push(r.value);
    const text = new TextDecoder().decode(await new Blob(parts).arrayBuffer());
    const playlist = sp.get("best") ? bestOnly(text) : text;
    return new Response(await rewrite(playlist, relayIt ? target.href : res.url || target.href, referer, !!sp.get("direct")), {
      headers: { ...CORS, "Content-Type": PLAYLIST, "Cache-Control": "no-store" },
    });
  }
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      if (first.value) c.enqueue(first.value);
      if (first.done) c.close();
    },
    async pull(c) {
      const r = await reader!.read();
      if (r.done) c.close();
      else c.enqueue(r.value);
    },
    cancel(reason) {
      return reader?.cancel(reason);
    },
  });

  const out = new Headers({
    ...CORS,
    // Segments are often labelled as images; real image files (posters) keep their own type.
    "Content-Type": !type
      ? "video/mp2t"
      : /^image\//.test(type) && !/\.(?:jpe?g|png|webp|gif|avif)$/i.test(target.pathname)
        ? "video/mp2t"
        : type,
    "Cache-Control": "private, max-age=3600",
  });
  for (const h of ["content-length", "content-range", "accept-ranges"]) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(body, { status: res.status, headers: out });
}
