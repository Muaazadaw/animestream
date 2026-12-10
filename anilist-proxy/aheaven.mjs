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
  const files = new Map(); // "<show>#<episode>" → { at, file }: resolved files, kept 3 minutes
  const inflight = new Map(); // lookups running right now, so identical overlapping requests share one

  let proxied = 0; // how many requests had to go through the proxy (shown in the timings, for tuning)

  async function request(url, init, timeoutMs) {
    let res = await direct(url, { ...init, signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
    if ((!res || res.status === 403 || res.status === 400) && viaProxy) {
      proxied++;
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

  /**
   * One request tells both things: the first kilobyte (a real MP4 starts with its container, an error page with
   * markup) and, from Content-Range, the file's total size. { ok, bytes } — ok false when it isn't a video.
   */
  async function probe(url) {
    const res = await request(url, { headers: { ...fileHeaders, Range: "bytes=0-1023" } }, 6_000);
    if (!res || !(res.ok || res.status === 206)) return { ok: false, bytes: 0 };
    const bytes = Number((res.headers.get("content-range") ?? "").split("/")[1]) || Number(res.headers.get("content-length")) || 0;
    let first;
    try {
      first = (await res.body?.getReader().read())?.value;
    } catch {
      return { ok: false, bytes };
    }
    await res.body?.cancel().catch(() => null);
    if (!first || !first.length) return { ok: false, bytes };
    return { ok: !/^(?:<!doctype|<html|<head|error)/i.test(new TextDecoder().decode(first.subarray(0, 8))), bytes };
  }

  /** The first candidate that proves to be a full episode (the others keep going but nobody waits for them);
   * if none is full size, the first one that is at least a video; else null. */
  function playableFile(urls) {
    const cands = urls.slice(0, 6);
    if (!cands.length) return Promise.resolve(null);
    return new Promise((resolve) => {
      let pending = cands.length;
      const small = [];
      for (const url of cands) {
        probe(url)
          .catch(() => ({ ok: false, bytes: 0 }))
          .then((r) => {
            if (r.ok && (r.bytes >= REAL_FILE_BYTES || r.bytes === 0)) resolve(url);
            else if (r.ok) small.push(url);
            if (--pending === 0) resolve(small[0] ?? null);
          });
      }
    });
  }

  return {
    async episodes(titles) {
      const show = await findShow(titles);
      const html = show ? await page(show.path, { keep: 600_000 }) : null;
      return { numbers: html ? parseEpisodes(html) : [] };
    },
    /** `hint`: the show's path from an earlier answer, which skips the search. Identical requests that overlap share one lookup. */
    resolve(titles, episode, hint) {
      const flight = `${hint ?? titles[0]}#${episode}`;
      const running = inflight.get(flight);
      if (running) return running;
      const job = resolveOnce(titles, episode, hint).finally(() => inflight.delete(flight));
      inflight.set(flight, job);
      return job;
    },
  };

  async function resolveOnce(titles, episode, hint) {
    {
      const t0 = Date.now();
      const ms = {};
      const proxiedBefore = proxied;
      const path = /^anime\.php\?[a-z0-9]+$/i.test(hint ?? "") ? hint : (await findShow(titles))?.path;
      ms.find = Date.now() - t0;
      if (!path) return { file: null, show: null, ms };
      const cacheKey = `${path}#${episode}`;
      const hit = files.get(cacheKey);
      if (hit && Date.now() - hit.at < 180_000) return { file: hit.file, show: path, ms: { ...ms, cached: true } };
      const t1 = Date.now();
      const html = await page(path, { keep: 600_000 });
      ms.show = Date.now() - t1;
      const key = html ? episodeKey(html, episode) : null;
      if (!key) return { file: null, show: path, ms };
      const t2 = Date.now();
      const gate = await page("gate.php", { cookie: `key=${key}` });
      ms.gate = Date.now() - t2;
      const urls = gate ? videoCandidates(gate, key) : [];
      const t3 = Date.now();
      const file = urls.length ? await playableFile(urls) : null;
      ms.probe = Date.now() - t3;
      ms.viaProxy = proxied - proxiedBefore;
      if (file) {
        files.set(cacheKey, { at: Date.now(), file });
        while (files.size > 300) files.delete(files.keys().next().value);
      }
      return { file, show: path, ms };
    }
  }
}
