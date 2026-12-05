// AniList GraphQL proxy for the Mayoi Worker.
//
// The site runs on Cloudflare Workers, whose shared egress IPs AniList blocks
// ("You have been manually blocked"). This tiny Node function runs on Vercel
// (AWS) instead and forwards requests to graphql.anilist.co.
//
// POST /api/anilist
//   body:    the GraphQL { query, variables } payload
//   header:  authorization: Bearer <AniList token>   (forwarded as-is)
//   header:  x-proxy-key: <ANILIST_PROXY_KEY>        (required)
//
// AniList rate-limits per IP (90 requests/minute) and answers 429 when a burst
// exceeds it. Because every Worker request shares this one Vercel IP, a short
// burst is retried here with backoff instead of being handed to the user.

const ENDPOINT = "https://graphql.anilist.co";
const MAX_ATTEMPTS = 4;
const MAX_WAIT_MS = 4000;

/** A short pause. */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How long AniList asked us to wait, in ms, or null. */
function waitHint(res, attempt) {
  const retryAfter = Number(res.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) {
    const ms = reset * 1000 - Date.now();
    if (ms > 0) return ms;
  }
  return 400 * attempt; // 400, 800, 1200 if AniList says nothing
}

module.exports = async function handler(req, res) {
  if (req.method === "GET") {
    return res.status(200).json({ ok: true, service: "anilist-proxy" });
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "POST only" });
  }

  const key = process.env.ANILIST_PROXY_KEY;
  if (!key) {
    return res.status(500).json({ error: "ANILIST_PROXY_KEY is not set" });
  }
  if (req.headers["x-proxy-key"] !== key) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const body = typeof req.body === "string" ? req.body : JSON.stringify(req.body ?? {});
  if (body.length > 200_000) {
    return res.status(413).json({ error: "Payload too large" });
  }

  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "Mayoi/1.0 (+https://mayoi.co)",
    ...(req.headers.authorization ? { Authorization: req.headers.authorization } : {}),
  };

  let last = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const upstream = await fetch(ENDPOINT, { method: "POST", headers, body });
      const text = await upstream.text();

      // 429 (rate limited) and 5xx (AniList briefly down) are worth retrying.
      const retryable = upstream.status === 429 || upstream.status >= 500;
      if (retryable && attempt < MAX_ATTEMPTS) {
        const wait = Math.min(waitHint(upstream, attempt), MAX_WAIT_MS);
        console.log(`[anilist-proxy] ${upstream.status}, retrying in ${Math.round(wait)}ms (attempt ${attempt})`);
        last = upstream;
        await sleep(wait);
        continue;
      }

      res.status(upstream.status);
      res.setHeader("Content-Type", upstream.headers.get("content-type") ?? "application/json");
      const limit = upstream.headers.get("x-ratelimit-remaining");
      if (limit) res.setHeader("x-anilist-ratelimit-remaining", limit);
      return res.send(text);
    } catch (e) {
      last = e;
      if (attempt === MAX_ATTEMPTS) break;
      await sleep(400 * attempt);
    }
  }

  if (last instanceof Error) {
    return res.status(502).json({ error: `AniList request failed: ${String(last)}` });
  }
  return res.status(503).json({
    error: "AniList is rate-limiting the proxy. Try again in a minute.",
    retryable: true,
  });
};
