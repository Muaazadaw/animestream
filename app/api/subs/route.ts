import { hlsSignature } from "@/lib/hls-link";
import { BROWSER_UA } from "@/lib/sources/util";

// GET /api/subs?u=<url>&s=<signature>: a WebVTT subtitle file with leftovers of its conversion from
// ASS removed. Fansub ASS files draw signs and shapes with vector commands ("m 0 0 l 460 0 …");
// converted to WebVTT those become cues full of numbers that every player prints as text (one
// Kaguya-sama OVA track had 9,000 of them). Cues that are only drawing commands are dropped.
// Links are signed by the server (lib/hls-link) instead of needing a login, so the strm.cx player
// can load them too.

const CORS = { "Access-Control-Allow-Origin": "*" };

/** One line of ASS drawing commands: m/n/l/b/s/p/c and numbers, starting with a move. */
const DRAWING = /^m\s+-?\d+(?:\.\d+)?(?:\s+(?:[mnlbspc]|-?\d+(?:\.\d+)?))+$/i;

function clean(vtt: string) {
  const out: string[] = [];
  for (const block of vtt.replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const timing = lines.findIndex((l) => l.includes("-->"));
    if (timing < 0) {
      out.push(block);
      continue;
    }
    const text = lines.slice(timing + 1).filter((l) => !DRAWING.test(l.trim()));
    if (text.some((l) => l.trim())) out.push([...lines.slice(0, timing + 1), ...text].join("\n"));
  }
  return out.join("\n\n");
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const raw = sp.get("u") ?? "";
  if (!raw || sp.get("s") !== (await hlsSignature(raw, "subs"))) return new Response("Bad signature", { status: 403, headers: CORS });
  if (!/^https:\/\//.test(raw)) return new Response("Bad url", { status: 400, headers: CORS });
  const res = await fetch(raw, { headers: { "User-Agent": BROWSER_UA }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res?.ok) return new Response(null, { status: res?.status === 404 ? 404 : 502, headers: CORS });
  const text = await res.text();
  // Only WebVTT is cleaned; anything else (SRT, ASS) goes through as it came.
  const body = text.trimStart().startsWith("WEBVTT") ? clean(text) : text;
  return new Response(body, {
    headers: {
      ...CORS,
      "Content-Type": res.headers.get("content-type") ?? "text/vtt; charset=utf-8",
      "Cache-Control": "public, max-age=86400",
    },
  });
}
