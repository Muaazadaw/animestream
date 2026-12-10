import { hlsSignature, sameSignature } from "@/lib/hls-link";
import { BROWSER_UA } from "@/lib/sources/util";

// GET /api/subs?u=<url>&s=<signature>: a WebVTT subtitle file with leftovers of its conversion from
// ASS removed. Fansub ASS files draw signs and shapes with vector commands ("m 0 0 l 460 0 …");
// converted to WebVTT those become cues full of numbers that every player prints as text (one
// Kaguya-sama OVA track had 9,000 of them), and signs and effects become stacks of identical or
// letter-sized cues. See clean() for what's removed.
// Links are signed by the server (lib/hls-link) instead of needing a login, so the strm.cx player
// can load them too.

const CORS = { "Access-Control-Allow-Origin": "*" };

/** Only public https addresses: never this machine or a private network. */
function allowed(u: URL) {
  if (u.protocol !== "https:") return false;
  const h = u.hostname;
  return !(h === "localhost" || h.endsWith(".localhost") || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(":"));
}

/** One line of ASS drawing commands: m/n/l/b/s/p/c and numbers, starting with a move. */
const DRAWING = /^m\s+-?\d+(?:\.\d+)?(?:\s+(?:[mnlbspc]|-?\d+(?:\.\d+)?))+$/i;

type Cue = { head: string; key: string; start: number; end: number; lines: string[] };

const seconds = (t: string) => {
  const m = t.match(/(?:(\d+):)?(\d+):(\d+)[.,](\d+)/);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(`0.${m[4]}`) : 0;
};
const plain = (c: Cue) => c.lines.join(" ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

/**
 * Removes what ASS typesetting leaves behind once it's converted to WebVTT, keeping the dialogue:
 *  - lines that are only drawing commands ("m 0 0 l 460 0 …");
 *  - sign and effect layers: four or more cues sharing one timing are stacked copies of a single
 *    effect, never dialogue (a sign "WEEKLY" came as dozens of identical cues);
 *  - fragments of one letter or less (a word spelled out letter by letter);
 *  - repeated copies of one cue, and short cues whose text only repeats a nearby cue's text
 *    (a word flashing in pieces).
 */
function clean(vtt: string) {
  const header: string[] = [];
  const cues: Cue[] = [];
  for (const block of vtt.replace(/\r/g, "").split(/\n{2,}/)) {
    const lines = block.split("\n");
    const timing = lines.findIndex((l) => l.includes("-->"));
    if (timing < 0) {
      if (block.trim()) header.push(block);
      continue;
    }
    const text = lines.slice(timing + 1).filter((l) => !DRAWING.test(l.trim()));
    if (!text.some((l) => l.trim())) continue;
    const [a, z] = lines[timing].split("-->");
    cues.push({
      head: lines.slice(0, timing + 1).join("\n"),
      key: lines[timing].trim().split(/\s+/).slice(0, 3).join(" "),
      start: seconds(a),
      end: seconds(z),
      lines: text,
    });
  }

  const stacked = new Map<string, number>();
  for (const c of cues) stacked.set(c.key, (stacked.get(c.key) ?? 0) + 1);
  const seen = new Set<string>();
  const kept = cues.filter((c) => {
    if ((stacked.get(c.key) ?? 0) >= 4) return false;
    const t = plain(c);
    if (t.replace(/[^\p{L}\p{N}]/gu, "").length <= 1) return false;
    const id = `${c.key}|${t}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });

  // Short cues that only repeat the text of another cue within three seconds.
  const byStart = [...kept].sort((x, y) => x.start - y.start);
  const drop = new Set<Cue>();
  for (let i = 0; i < byStart.length; i++) {
    const c = byStart[i];
    if (c.end - c.start >= 0.8) continue;
    const t = plain(c).toLowerCase();
    for (let j = i - 1; j >= 0 && byStart[j].start > c.start - 3; j--) {
      if (plain(byStart[j]).toLowerCase().includes(t)) drop.add(c);
    }
    for (let j = i + 1; j < byStart.length && byStart[j].start < c.start + 3; j++) {
      if (plain(byStart[j]).toLowerCase().includes(t)) drop.add(c);
    }
  }
  const body = kept.filter((c) => !drop.has(c)).map((c) => `${c.head}\n${c.lines.join("\n")}`);
  return [...header, ...body].join("\n\n") + "\n";
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const raw = sp.get("u") ?? "";
  const referer = sp.get("r") ?? "";
  if (!raw || !sameSignature(sp.get("s"), await hlsSignature(raw, referer || "subs")))
    return new Response("Bad signature", { status: 403, headers: CORS });
  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return new Response("Bad url", { status: 400, headers: CORS });
  }
  if (!allowed(target)) return new Response("Not allowed", { status: 400, headers: CORS });
  const headers: Record<string, string> = { "User-Agent": BROWSER_UA };
  if (/^https:\/\//.test(referer)) {
    headers.Referer = referer;
    headers.Origin = new URL(referer).origin;
  }
  const res = await fetch(target.href, { headers, signal: AbortSignal.timeout(20_000) }).catch(() => null);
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
