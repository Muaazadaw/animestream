// Where server-side AniList GraphQL requests go.
//
// AniList blocks Cloudflare Workers' shared egress IPs ("You have been
// manually blocked"), so the Worker can send its AniList requests through the
// small proxy in anilist-proxy/ (hosted on Vercel) by setting ANILIST_PROXY_URL.
// Without it, requests go straight to AniList, as before.

const DIRECT = "https://graphql.anilist.co";

/** The URL and extra headers for a server-side AniList GraphQL request. */
export function anilistEndpoint(): { url: string; headers: Record<string, string> } {
  const proxy = (process.env.ANILIST_PROXY_URL ?? "").trim().replace(/\/$/, "");
  if (!proxy) return { url: DIRECT, headers: {} };
  const key = process.env.ANILIST_PROXY_KEY ?? "";
  return { url: proxy, headers: key ? { "x-proxy-key": key } : {} };
}
