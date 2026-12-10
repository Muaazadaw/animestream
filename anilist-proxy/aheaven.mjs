// AnimeHeaven (https://animeheaven.me), resolved here instead of in the Worker.
//
// The Worker has to read AnimeHeaven over a raw TLS socket (it answers 400 to anything carrying the
// `Cf-Worker` header), and finding one episode takes a chain of requests: search the show, open its page,
// open the gate page for the episode, size-check up to six video files and read the start of each. Done
// from the Worker that was a dozen round trips. This plain Node service has no such header, so it makes the
// whole chain in one go (about 1.5 s) and hands back the one playable file. The video itself is still
// streamed by the Worker (its signed /api/tls route): the file link isn't tied to the address that resolved it.
//
//   POST /aheaven  { op: "episodes", titles: [...] }              → { numbers: [1, 2, …] }
//   POST /aheaven  { op: "resolve",  titles: [...], episode: 8 }  → { file: "https://….animeheaven.me/video.mp4?…" | null }
//
// A port of the matching in lib/sources/animeheaven.ts and lib/sources/util.ts.

const BASE = "https://animeheaven.me";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/** A placeholder / ad clip is tens of KB; a real episode is well over this. */
const REAL_FILE_BYTES = 3_000_000;

const norm = (s) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function titleScore(title, wanted) {
  const n = norm(title);
  if (!n) return 0;
  const words = new Set(n.split(" "));
  const season = (s) => s.match(/\b(?:season\s*(\d+)|(\d+)(?:st|nd|rd|th)\s+season)\b/);
  const wantedSeason = (s) => {
    const m = season(s);
    return m ? (m[1] ?? m[2]) : "";
  };
  let best = 0;
  for (const raw of wanted) {
    const m = norm(raw);
    if (!m) continue;
    if (m === n) return 1;
    if (m.startsWith(`${n} `) || n.startsWith(`${m} `)) best = Math.max(best, 0.92);
    const a = wantedSeason(n);
    const b = wantedSeason(m);
    if (a && b && a !== b) continue;
    const mw = [...new Set(m.split(" "))];
    let hit = 0;
    for (const w of mw) if (words.has(w)) hit++;
    best = Math.max(best, (hit / mw.length) * 0.8);
  }
  return best;
}

const decodeHtml = (s) =>
  s.replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

const parseSearch = (html) =>
  [...html.matchAll(/<a\s+href=["'](anime\.php\?[a-z0-9]+)["'][^>]*>\s*<img[^>]*\balt=["']([^"']*)["']/gi)].map((m) => ({ path: m[1], title: decodeHtml(m[2]) }));

const EP_LINK = /<a\b([^>]*\bid\s*=\s*["'][^"']+["'][^>]*)>[\s\S]*?<div[^>]*\bwatch2\b[^>]*>\s*(\d+(?:\.\d+)?)\s*<\/div>[\s\S]*?<\/a>/gi;

function parseEpisodes(html) {
  const seen = new Set();
  for (const m of html.matchAll(EP_LINK)) {
    const n = Number(m[2]);
    if (Number.isFinite(n) && n > 0) seen.add(n);
  }
  return [...seen].sort((a, b) => a - b);
}

function episodeKey(html, episode) {
  for (const m of html.matchAll(EP_LINK)) {
    if (Number(m[2]) !== episode) continue;
    const key = m[1].match(/\bid\s*=\s*["']([^"']+)["']/i)?.[1];
    if (key) return key;
  }
  return null;
}

function videoCandidates(html, key) {
  const links = [...html.matchAll(/https:\/\/[a-z]+\.animeheaven\.me\/video\.mp4\?[a-z0-9&;]+/gi)].map((m) => m[0].replace(/&amp;/gi, "&"));
  const byUrl = new Map();
  for (const link of links) {
    const url = link.replace(/&error\d*$/i, "");
    if (!url.includes(key)) continue;
    const rank = /&error\d*$/i.test(link) ? 1 : 0;
    byUrl.set(url, Math.min(byUrl.get(url) ?? rank, rank));
  }
  return [...byUrl.entries()].sort((a, b) => a[1] - b[1]).map(([url]) => url);
}

/** `direct` and `viaProxy` are fetch functions (viaProxy may be null): the proxy is tried if this server's own address is refused. */
export function makeAnimeHeaven({ direct, viaProxy }) {
  const pages = new Map(); // path → { at, html }: show and search pages, kept 10 minutes

  async function request(url, init, timeoutMs) {
    let res = await direct(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
    if ((!res || res.status === 403 || res.status === 400) && viaProxy) {
      res = await viaProxy(url, { ...init, signal: AbortSignal.timeout(timeoutMs + 5000) }).catch(() => null);
    }
    return res;
  }

  async function page(path, { cookie, keep = 0 } = {}) {
    const hit = keep ? pages.get(path) : undefined;
    if (hit && Date.now() - hit.at < keep) return hit.html;
    const res = await request(`${BASE}/${path.replace(/^\/+/, "")}`, { headers: { "User-Agent": UA, ...(cookie ? { Cookie: cookie } : {}) } }, 15_000);
    if (!res?.ok) return null;
    const html = await res.text().catch(() => null);
    if (html && keep) {
      pages.set(path, { at: Date.now(), html });
      while (pages.size > 200) pages.delete(pages.keys().next().value);
    }
    return html;
  }

  async function findShow(titles) {
    const seen = new Set();
    let best = null;
    let bestScore = 0;
    for (const title of titles.slice(0, 3)) {
      const html = await page(`search.php?s=${encodeURIComponent(title)}`, { keep: 600_000 });
      if (!html) continue;
      for (const hit of parseSearch(html)) {
        if (seen.has(hit.path)) continue;
        seen.add(hit.path);
        const score = titleScore(hit.title, titles);
        if (score > bestScore) [best, bestScore] = [hit, score];
      }
      if (bestScore >= 0.9) break;
    }
    return bestScore >= 0.5 ? best : null;
  }

  const fileHeaders = { "User-Agent": UA, Referer: `${BASE}/` };

  /** The file's total size from a one-byte range request; 0 when it couldn't be read. */
  async function fileSize(url) {
    const res = await request(url, { headers: { ...fileHeaders, Range: "bytes=0-0" } }, 6_000);
    if (!res || !(res.status === 200 || res.status === 206)) return 0;
    await res.body?.cancel().catch(() => null);
    return Number((res.headers.get("content-range") ?? "").split("/")[1]) || Number(res.headers.get("content-length")) || 0;
  }

  /** Whether the file really starts a video (some hosts answer the size probe and then hand out an error page). */
  async function starts(url) {
    const res = await request(url, { headers: { ...fileHeaders, Range: "bytes=0-1023" } }, 6_000);
    if (!res || !(res.ok || res.status === 206)) return false;
    let first;
    try {
      first = (await res.body?.getReader().read())?.value;
    } catch {
      return false;
    }
    await res.body?.cancel().catch(() => null);
    if (!first || !first.length) return false;
    return !/^(?:<!doctype|<html|<head|error)/i.test(new TextDecoder().decode(first.subarray(0, 8)));
  }

  async function playableFile(urls) {
    const sized = await Promise.all(urls.slice(0, 6).map(async (url) => ({ url, bytes: await fileSize(url) })));
    const ordered = [
      ...sized.filter((c) => c.bytes >= REAL_FILE_BYTES),
      ...sized.filter((c) => c.bytes === 0),
      ...sized.filter((c) => c.bytes > 0 && c.bytes < REAL_FILE_BYTES),
    ].map((c) => c.url);
    const checks = await Promise.all(ordered.slice(0, 6).map(async (url) => ({ url, ok: await starts(url).catch(() => false) })));
    return checks.find((c) => c.ok)?.url ?? null;
  }

  return {
    async episodes(titles) {
      const show = await findShow(titles);
      const html = show ? await page(show.path, { keep: 600_000 }) : null;
      return { numbers: html ? parseEpisodes(html) : [] };
    },
    async resolve(titles, episode) {
      const show = await findShow(titles);
      if (!show) return { file: null };
      const html = await page(show.path, { keep: 600_000 });
      const key = html ? episodeKey(html, episode) : null;
      if (!key) return { file: null };
      const gate = await page("gate.php", { cookie: `key=${key}` });
      const urls = gate ? videoCandidates(gate, key) : [];
      return { file: urls.length ? await playableFile(urls) : null };
    },
  };
}
