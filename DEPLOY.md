# Hosting AnimeStream

Three parts: **prepare your videos → upload them to storage → put the site online.**
Only host videos you have the rights to (your own work, Creative Commons, or licensed).

---

## 1. Prepare videos

Install ffmpeg once (then open a new terminal):

```bash
winget install Gyan.FFmpeg
```

Put one show's episodes in a folder, e.g. `D:\videos\my-show\Ep 01.mp4, Ep 02.mp4 …`
(subtitles next to them with the same name — `Ep 01.srt` — are picked up automatically).

Find the show's AniList id: open it on the site, the URL is `/anime/<id>`.

```bash
npm run videos -- "D:\videos\my-show" --anilist 12345 --intro 90-180
```

This writes `hosting/12345/` with:

```
episodes.json          ← the manifest the site reads
ep1/master.m3u8        ← adaptive stream (1080p / 720p / 480p)
ep1/1080p/…  ep1/720p/…  ep1/480p/…
ep1/thumb.jpg
ep1/en.vtt             ← if a subtitle was found
ep1/episode.mp4        ← the file the Download button saves (best quality, subtitles in the picture)
ep1/episode.dub.mp4    ← the same with the English dub, if the video has a sound track marked English beside the original
```

Run it again any time you add episodes; existing ones are skipped (they only get their `episode.mp4`
if they don't have one yet; `--force` makes it again). Each is another copy of the best quality, so count on
roughly half as much storage again, twice that with a dub. Without `"download"` or `"downloadDub"` in `episodes.json`
an episode has no Download button. The storage has to answer Range requests (R2 does).

You can edit
`episodes.json` by hand (titles, `"filler": true`, intro/outro per episode) — reruns keep your edits.

## 2. Upload to storage

### Option A: Cloudflare R2 (recommended: free egress, 10 GB free)

1. Cloudflare dashboard → **R2** → **Create bucket** (e.g. `anime`).
2. Bucket → **Settings → Public access** → enable the `r2.dev` URL (or connect your own domain).
3. Bucket → **Settings → CORS policy** → paste [hosting-config/r2-cors.json](hosting-config/r2-cors.json)
   with your real site URL.
4. Upload the **contents** of the `hosting` folder (so `12345/episodes.json` is at the bucket root).
   Easiest for many files is rclone:
   ```bash
   winget install Rclone.Rclone
   rclone config          # add an "s3" remote, provider Cloudflare, with an R2 API token
   rclone copy hosting r2:anime --progress
   ```
5. Your base URL is the public bucket URL, e.g. `https://pub-xxxx.r2.dev`.

### Option B: Bunny Storage + CDN

Create a Storage Zone, attach a Pull Zone, upload `hosting/` contents (FTP or their web UI),
and in the Pull Zone enable **CORS headers** for `m3u8, ts, vtt, json, jpg`. Base URL = the Pull Zone hostname.

### Option C: GitHub Pages (small tests only)

Push the `hosting` folder contents to a repo, enable Pages. Base URL = `https://<user>.github.io/<repo>`.
Limits: 100 MB per file, ~1 GB per site.

Check it works: open `<base URL>/12345/episodes.json` in a browser.

## 3. Put the site online (Cloudflare Workers)

The site runs as a Cloudflare Worker (`animestream`, see [wrangler.jsonc](wrangler.jsonc)),
built with OpenNext.

1. Sign in once: `npx wrangler login`.
2. Public settings (`ANIFLOW_BASE_URL`, `SELF_HOSTED_BASE_URL`, …) live under `vars` in
   `wrangler.jsonc`. Secrets are set once per Worker and survive deploys:
   ```bash
   npx wrangler secret put AUTH_SECRET
   npx wrangler secret put ADMIN_USER
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put UPSTASH_REDIS_REST_URL
   npx wrangler secret put UPSTASH_REDIS_REST_TOKEN
   npx wrangler secret put ANILIST_PROXY_URL
   npx wrangler secret put ANILIST_PROXY_KEY
   ```
   Redis (Upstash) is required on Workers: there's no disk for the file fallback in `lib/db.ts`.
   AniList blocks Workers' IPs, so its requests go through `anilist-proxy/` (hosted on Render).
   When AniList or AnimeHeaven is busy or refuses that server, it uses `vercel-relay/` (free). The paid proxy is only
   for Atsumaru, which refuses Render and Vercel both:
   - Vercel: `vercel deploy --prod` in `vercel-relay/`, then give the project `ANILIST_PROXY_KEY` (the same value as on Render) and deploy again.
     Its address shows whether AniList, Atsumaru and AnimeHeaven answer it (200 is good; Atsumaru answers 403).
   - `VERCEL_RELAY_URL` in `wrangler.jsonc` = that address too: the site asks it for AniList itself when Render can't be reached.
   - Render: `VERCEL_RELAY_URL` = that address. Without it Vercel is simply skipped, and AniList has one free
     address (30 requests a minute) for the whole site.
   - Render: `PAID_MB_PER_DAY` (30 when not set, and never over 30) is the most the paid proxy may use in a day, so a month
     stays under 1 GB; pages stop 5 MB earlier, at 25. `/api/health` shows today's use under `relay.paid`. The site keeps the
     count (`/api/relay-paid`, same key), so a restart doesn't start it again; without the site's answer nothing is bought.
   - Atsumaru's pages are kept in R2 so each is fetched once; this rule deletes them after a week:
     `npx wrangler r2 bucket lifecycle add mayoi-images atsumaru-pages page/ --expire-days 7`
3. Deploy: `npm run deploy`. Live logs: `npm run logs`. Check storage and AniList: `/api/health`.
4. Put the site URL into your storage CORS settings (step 2) and you're done.

Shows that have an `episodes.json` get a **Main server** button on the watch page; everything else
shows its official streaming links.

## Running on your own PC instead

```bash
npm install
npm run build
npm start          # http://localhost:3000
```

Set the variables in a `.env.local` file (copy `.env.example`).

## Before going public

- Keep proof of rights for every title (license, permission email, CC link).
- Credit creators (required by CC BY).
- Add a contact / takedown page.
