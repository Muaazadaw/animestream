// Requests for hosts that refuse this Worker: they answer 403 or "rate limit exceeded" to
// Cloudflare's shared egress IPs, but serve an ordinary server fine. The small Node service in
// anilist-proxy/ (the same one that forwards AniList, on Render and kept awake by the cron)
// fetches them and hands the bytes back. Only the hosts it allows are accepted.

const BASE = (process.env.ANILIST_PROXY_URL ?? "").trim().replace(/\/$/, "");
const KEY = process.env.ANILIST_PROXY_KEY ?? "";

/** Whether the relay is configured at all (its URL and key are Worker secrets). */
export const relayConfigured = () => !!BASE;

/** A JSON request to one of the relay's own jobs (e.g. "/aheaven"), or null when it's unavailable or errors. */
export async function relayJson<T>(path: string, body: unknown, timeoutMs = 20_000): Promise<T | null> {
  if (!BASE) return null;
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(KEY ? { "x-proxy-key": KEY } : {}) },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null);
  return res?.ok ? ((await res.json().catch(() => null)) as T | null) : null;
}

/** GET through the relay. `referer` is what the host's own player would send. */
export function relayed(url: string, referer = "", timeoutMs = 25_000): Promise<Response> {
  if (!BASE) return Promise.resolve(new Response("Relay not configured", { status: 502 }));
  const link = `${BASE}/fetch?u=${encodeURIComponent(url)}${referer ? `&r=${encodeURIComponent(referer)}` : ""}`;
  const headers: Record<string, string> = { Accept: "*/*" };
  if (KEY) headers["x-proxy-key"] = KEY;
  return fetch(link, { headers, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) }).catch(
    (e) => new Response(`Relay unreachable (${String(e).slice(0, 60)})`, { status: 502 }),
  );
}

/** The relay's answer as text, or null when it failed. */
export async function relayedText(url: string, referer = "", timeoutMs = 25_000): Promise<string | null> {
  const res = await relayed(url, referer, timeoutMs);
  return res.ok ? res.text().catch(() => null) : null;
}

// A second relay, run on the owner's own machine (manga-relay/ in this repo, behind a Cloudflare
// tunnel). Its home connection is what MangaFire's page CDN answers: the Worker's and Render's
// addresses get a 403 there no matter what we send.
const HOME = (process.env.MANGA_IMAGE_RELAY ?? "").trim().replace(/\/$/, "");
const HOME_KEY = process.env.MANGA_IMAGE_KEY ?? "";

/** Whether the home relay's address and key are configured. */
export const homeRelayConfigured = () => !!HOME;

/** GET through the home relay. `referer` is what the host's own player would send. */
export function homeRelayed(url: string, timeoutMs = 20_000): Promise<Response> {
  if (!HOME) return Promise.resolve(new Response("Home relay not configured", { status: 502 }));
  const link = `${HOME}/fetch?u=${encodeURIComponent(url)}`;
  return fetch(link, {
    headers: { Accept: "*/*", "x-manga-key": HOME_KEY },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  }).catch((e) => new Response(`Home relay unreachable (${String(e).slice(0, 60)})`, { status: 502 }));
}

/**
 * A JSON answer from one of the home relay's own jobs (its /pahe/* routes), or null when the relay
 * is not configured, unreachable, slow, or answered with an error. Those jobs drive a real browser
 * there, so the first one after the relay starts can take ~20 s (the challenge).
 */
export async function homeRelayJson<T>(
  path: string,
  params: Record<string, string | number> = {},
  timeoutMs = 25_000,
): Promise<T | null> {
  if (!HOME) return null;
  const q = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  const res = await fetch(`${HOME}${path}${q ? `?${q}` : ""}`, {
    headers: { Accept: "application/json", "x-manga-key": HOME_KEY },
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null);
  if (!res?.ok) return null;
  return ((await res.json().catch(() => null)) as T | null) ?? null;
}
