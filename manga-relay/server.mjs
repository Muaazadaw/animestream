// A small relay for MangaFire's page images, made to run on a home machine.
//
// MangaFire's page CDN (mfcdn*.xyz) refuses every datacenter it knows — Cloudflare Workers and
// the Render relay both get a 403 even with the right Referer — but it serves ordinary home
// connections fine. So the site asks this service instead when it has to show a MangaFire page:
//
//   GET /fetch?u=<image url>   with header  x-manga-key: <key>
//
// Only mfcdn*, mangafire.to image URLs are accepted, so this can't be used as an open proxy.
// Run it with `node server.mjs`, then expose it with the Cloudflare tunnel in start.ps1.

import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 8787);
const KEY = (process.env.MANGA_IMAGE_KEY ?? "").trim();
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const REFERER = "https://mangafire.to/";
const ALLOWED = /(^|\.)(?:mangafire\.to|mfcdn\d*\.(?:xyz|nl|com|net))$/i;
const MAX_BYTES = 12 * 1024 * 1024;
const TYPES = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
};

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://relay");
    if (url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "GET only" });
    if (!KEY || req.headers["x-manga-key"] !== KEY) return json(res, 401, { error: "Unauthorized" });
    if (url.pathname !== "/fetch") return json(res, 404, { error: "Not found" });

    let target;
    try {
      target = new URL(url.searchParams.get("u") ?? "");
    } catch {
      return json(res, 400, { error: "Bad url" });
    }
    if (target.protocol !== "https:" || !ALLOWED.test(target.hostname))
      return json(res, 400, { error: "Host not allowed" });

    const upstream = await fetch(target, {
      headers: {
        "User-Agent": UA,
        Referer: REFERER,
        Accept: "*/*",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    if (!upstream.ok) {
      console.error(`[manga-relay] ${upstream.status} ${target.href.slice(0, 100)}`);
      return json(res, 502, { error: `Upstream ${upstream.status}` });
    }
    const bytes = Buffer.from(await upstream.arrayBuffer());
    if (bytes.length > MAX_BYTES) return json(res, 502, { error: "Response too large" });

    const ext = target.pathname.split(".").pop()?.toLowerCase() ?? "";
    res.writeHead(200, {
      "Content-Type": TYPES[ext] ?? upstream.headers.get("content-type") ?? "image/jpeg",
      "Content-Length": bytes.length,
      "Cache-Control": "private, max-age=600",
    });
    res.end(req.method === "HEAD" ? undefined : bytes);
  } catch (e) {
    console.error("[manga-relay]", String(e).slice(0, 200));
    if (!res.headersSent) json(res, 502, { error: "Fetch failed" });
    else res.end();
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`manga relay listening on http://127.0.0.1:${PORT}`);
  if (!KEY) console.warn("MANGA_IMAGE_KEY is not set: every request will be refused.");
});
