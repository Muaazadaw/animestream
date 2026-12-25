import { NextResponse, type NextRequest } from "next/server";
import {
  readValue,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  SESSION_RENEW_AFTER,
  sessionCookieOptions,
  signValue,
} from "@/lib/signed";

// The whole site is private: every page and API needs a signed-in account.
// Without one, pages go to /gate (invite + sign-in) and APIs get 401.
// A login renews itself on use, so people stay signed in until they log out.

/** The site's own address. www, *.workers.dev and old *.vercel.app addresses forward here, so there's one login. */
const CANONICAL_HOST = process.env.CANONICAL_HOST ?? "mayoi.co";

/**
 * Browser protections added to every page and API answer: no guessing of file types, no framing of the site by
 * other sites, a modest referrer, no camera / microphone / location, and HTTPS only. (No Content-Security-Policy:
 * the players, the comment widget and the many image hosts would need a long, fragile list.)
 */
function secured(res: NextResponse, pathname: string, https: boolean): NextResponse {
  // The signed video / subtitle links are loaded by other sites' players: leave their answers as they are.
  const media = pathname === "/api/hls" || pathname === "/api/subs";
  if (!media) {
    res.headers.set("X-Content-Type-Options", "nosniff");
    res.headers.set("X-Frame-Options", "SAMEORIGIN");
  }
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  if (https) res.headers.set("Strict-Transport-Security", "max-age=31536000");
  return res;
}

/** Reachable without an account: the sign-in screen and what it needs, and the owner's invite page. */
const OPEN = [
  /^\/gate(\/|$)/,
  /^\/admin(\/|$)/,
  /^\/settings\/anilist$/, // AniList sends people back here to finish signing in
  /^\/api\/(auth|gate|admin)$/,
  /^\/api\/health$/, // secret-free uptime/storage check
  /^\/api\/cover$/, // cached AniList / TMDB artwork, linked by every <img>; not private
  /^\/api\/hls$/, // signed video links (see lib/hls-link), loaded by the strm.cx player's iframe without the login
  /^\/api\/subs$/, // signed subtitle links, also loaded by the strm.cx player
  /^\/api\/manga\/refresh$/, // the Worker's own scheduled task; the route checks its x-cron-key
  /^\/api\/home\/warm$/, // the Worker's own scheduled task (hero slides and their TMDB artwork); checks its x-cron-key
  /^\/api\/cover\/warm$/, // the Worker's own scheduled task (artwork prewarm); checks its x-cron-key
  /^\/api\/push\/send$/, // the Worker's own scheduled task (phone notifications); checks its x-cron-key
  /^\/api\/relay-paid$/, // the relay on Render saving what it used of the paid proxy; checks its x-proxy-key
];

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const host = (req.headers.get("host") ?? "").toLowerCase();
  const bareHost = host.replace(/:\d+$/, "");
  const proto = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "");

  // One address per site: a login cookie belongs to the exact hostname, so
  // anyone arriving on www, the *.workers.dev address or an old Vercel preview
  // is moved to the canonical domain (the hash used by AniList sign-in is
  // preserved across this redirect by browsers).
  // Local development (next dev, wrangler preview) stays where it is.
  const local = bareHost === "localhost" || bareHost === "127.0.0.1" || bareHost === "[::1]" || bareHost.endsWith(".localhost");
  const alias = bareHost === `www.${CANONICAL_HOST}` || bareHost.endsWith(".workers.dev") || bareHost.endsWith(".vercel.app");
  if (!local && (proto === "http" || alias)) {
    const url = req.nextUrl.clone();
    url.protocol = "https:";
    url.host = CANONICAL_HOST;
    url.port = "";
    return NextResponse.redirect(url, 308);
  }

  const https = !local && proto === "https";
  if (OPEN.some((re) => re.test(pathname))) return secured(NextResponse.next(), pathname, https);

  const secret = process.env.AUTH_SECRET;
  const session = secret ? await readValue(secret, req.cookies.get(SESSION_COOKIE)?.value) : null;
  if (session) {
    const res = NextResponse.next();
    // Push the expiry forward again (at most once a day), so a login only ends with "Log out".
    const age = SESSION_MAX_AGE - (session.exp - Math.floor(Date.now() / 1000));
    if (age > SESSION_RENEW_AFTER) {
      res.cookies.set(
        SESSION_COOKIE,
        await signValue(secret!, session.payload, SESSION_MAX_AGE),
        sessionCookieOptions(req.nextUrl.protocol === "https:"),
      );
    }
    return secured(res, pathname, https);
  }

  if (pathname.startsWith("/api/")) {
    return secured(NextResponse.json({ error: "Sign in to use Mayoi." }, { status: 401 }), pathname, https);
  }
  const url = req.nextUrl.clone();
  url.pathname = "/gate";
  url.search = pathname === "/" ? "" : `?next=${encodeURIComponent(pathname + search)}`;
  return secured(NextResponse.redirect(url), pathname, https);
}

export const config = {
  // Everything except Next's own files and what a phone needs to install the app
  // (icons, manifest, service worker, offline screen, Android app verification),
  // which browsers fetch without a login.
  matcher: [
    "/((?!_next/static|_next/image|icon.svg|favicon.ico|robots.txt|apple-icon.png|icons/|manifest.webmanifest|sw.js|offline.html|\\.well-known/).*)",
  ],
};
