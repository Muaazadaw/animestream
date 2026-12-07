// Requests for hosts that refuse this Worker: they answer 403 or "rate limit exceeded" to
// Cloudflare's shared egress IPs, but serve an ordinary server fine. The small Node service in
// anilist-proxy/ (the same one that forwards AniList, on Render and kept awake by the cron)
// fetches them and hands the bytes back. Only the hosts it allows are accepted.

const BASE = (process.env.ANILIST_PROXY_URL ?? "").trim().replace(/\/$/, "");
const KEY = process.env.ANILIST_PROXY_KEY ?? "";

/** Whether the relay is configured at all (its URL and key are Worker secrets). */
export const relayConfigured = () => !!BASE;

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
