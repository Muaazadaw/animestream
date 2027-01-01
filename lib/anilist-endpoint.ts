// Where server-side AniList GraphQL requests go.
//
// AniList blocks Cloudflare Workers' shared egress IPs ("You have been manually blocked"), so the
// Worker sends its AniList requests through the small server in anilist-proxy/ (ANILIST_PROXY_URL,
// on Render). When that one is down or can't be reached, vercel-relay/ (VERCEL_RELAY_URL) asks
// instead. Without either, requests go straight to AniList.

const DIRECT = "https://graphql.anilist.co";
/** After Render fails it is left alone this long, so a page doesn't wait for it on every request. */
const PAUSE_MS = 60_000;
let pausedUntil = 0;

const env = (name: string) => (process.env[name] ?? "").trim().replace(/\/$/, "");
const isJson = (res: Response) => !!res.headers.get("content-type")?.includes("json");

/** One server-side AniList GraphQL request. `timeoutMs` counts for each try. `via` says who answered. */
export async function askAniList(
  body: string,
  { token, timeoutMs, ...init }: { token?: string; timeoutMs: number; cache?: RequestCache; next?: { revalidate: number } },
): Promise<{ res: Response; via: "direct" | "render" | "vercel" }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": "Mayoi/1.0 (+https://mayoi.co)",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  const post = (url: string, headers: Record<string, string>, body: string) =>
    fetch(url, { ...init, method: "POST", headers, body, signal: AbortSignal.timeout(timeoutMs) });

  const render = env("ANILIST_PROXY_URL");
  const vercel = env("VERCEL_RELAY_URL");
  if (!render) return { res: await post(DIRECT, headers, body), via: "direct" };
  const key = { "x-proxy-key": process.env.ANILIST_PROXY_KEY ?? "" };

  if (!vercel || Date.now() >= pausedUntil) {
    const res = await post(render, { ...headers, ...key }, body).catch((e) => {
      if (!vercel) throw e;
      return null;
    });
    // Our server always answers in JSON, also when AniList is busy (it has asked Vercel itself by then).
    // A web page comes from Render, or from the check in front of it: the request never got there.
    if (res && (!vercel || isJson(res))) return { res, via: "render" };
    res?.body?.cancel().catch(() => {});
    pausedUntil = Date.now() + PAUSE_MS;
  }

  const res = await post(vercel, { "Content-Type": "application/json", ...key }, JSON.stringify({ url: DIRECT, method: "POST", headers, body }));
  // Only an answer of AniList's own counts: a refusal by Vercel must not read as "this AniList login is wrong".
  if (res.headers.get("x-relay") && isJson(res)) return { res, via: "vercel" };
  res.body?.cancel().catch(() => {});
  return { res: Response.json({ errors: [{ message: `AniList couldn't be reached (${res.status}).` }] }, { status: 503 }), via: "vercel" };
}
