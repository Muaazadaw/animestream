import { hlsLink, hlsSignature } from "@/lib/hls-link";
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
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Range",
  "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
};

/** Only public https addresses: never this machine or a private network. */
function allowed(u: URL) {
  if (u.protocol !== "https:") return false;
  const h = u.hostname;
  return !(h === "localhost" || h.endsWith(".localhost") || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":"));
}

async function rewrite(text: string, base: string, referer: string) {
  const abs = (x: string) => new URL(x.trim(), base).href;
  const lines = text.split("\n");
  return (
    await Promise.all(
      lines.map(async (line) => {
        const l = line.trim();
        if (!l) return line;
        if (!l.startsWith("#")) return hlsLink(abs(l), referer);
        const uri = l.match(/URI="([^"]+)"/)?.[1];
        return uri ? line.replace(`URI="${uri}"`, `URI="${await hlsLink(abs(uri), referer)}"`) : line;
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
  if (!raw || sp.get("s") !== (await hlsSignature(raw, referer))) return new Response("Bad signature", { status: 403, headers: CORS });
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
  }
  const range = req.headers.get("range");
  if (range) headers.Range = range;

  const res = await fetch(target.href, { headers, cache: "no-store", signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res || (!res.ok && res.status !== 206)) return new Response(null, { status: res?.status === 404 ? 404 : 502, headers: CORS });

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
    return new Response(await rewrite(text, res.url || target.href, referer), {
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
    "Content-Type": /^image\//.test(type) || !type ? "video/mp2t" : type,
    "Cache-Control": "private, max-age=3600",
  });
  for (const h of ["content-length", "content-range", "accept-ranges"]) {
    const v = res.headers.get(h);
    if (v) out.set(h, v);
  }
  return new Response(body, { status: res.status, headers: out });
}
