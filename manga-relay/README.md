# MangaFire image relay (runs on your own machine)

MangaFire's page images (`mfcdn*.xyz`) answer a 403 to every datacenter address — the
Cloudflare Worker and the Render relay both get it even with the correct `Referer`. They load
fine from an ordinary home connection, so mayoi.co borrows yours through this tiny relay.

While it runs, MangaFire chapters read normally. While it doesn't, those chapters quietly open
from another source instead, so nothing else is affected.

## Start it

```powershell
powershell -ExecutionPolicy Bypass -File .\manga-relay\start.ps1
```

First run creates a key at `%USERPROFILE%\.mayoi-relay\key.txt` and needs
`cloudflared.exe` in `%USERPROFILE%\.mayoi-relay\` (download:
<https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe>).

The window prints the tunnel's public URL and the key. If the URL is new, put both into the
Worker's secrets (they change whenever the tunnel restarts, because a quick tunnel gets a fresh
address):

```powershell
npx wrangler secret put MANGA_IMAGE_RELAY   # paste the https://….trycloudflare.com URL
npx wrangler secret put MANGA_IMAGE_KEY     # paste the key
```

Leave the window open. Closing it stops MangaFire images (reopen it and update the two secrets
if the URL changed).

## What it accepts

- `GET /fetch?u=<https url>` with header `x-manga-key: <key>`
- only `mangafire.to` and `mfcdn*` `*.xyz` / `*.nl` / `*.com` / `*.net` hosts, so it can't be
  used as an open proxy
- up to 12 MB per response, 20 s timeout

It listens on `127.0.0.1:8787` only; the tunnel is the only way in.

## Make the address permanent (optional)

A quick tunnel's URL changes on every restart. To keep one address, create a named tunnel:

```powershell
cloudflared tunnel login
cloudflared tunnel create mayoi-manga
cloudflared tunnel route dns mayoi-manga manga-relay.mayoi.co
cloudflared tunnel run --url http://127.0.0.1:8787 mayoi-manga
```

Then set `MANGA_IMAGE_RELAY` to `https://manga-relay.mayoi.co` once and it survives restarts.
