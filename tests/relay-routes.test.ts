import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

// Runs the relay (anilist-proxy/server.mjs) against made-up sites, a made-up Vercel project and a made-up paid proxy, and
// checks which way out each request takes: this server, then Vercel, then the paid one.
test("the relay uses the free ways out first, and Vercel keeps room for AniList", async (t) => {
  const vercel: string[] = [], paid: string[] = [];
  let mode: "up" | "down" | "atsu slow" | "anilist refused" = "up";
  const vercelServer = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (mode === "down") return void res.writeHead(402).end("DEPLOYMENT_DISABLED");
    const host = new URL(JSON.parse(body).url).hostname;
    vercel.push(host);
    if (mode === "atsu slow" && host === "atsu.moe") return; // never answers
    res.writeHead(mode === "anilist refused" && host === "graphql.anilist.co" ? 403 : 200, { "x-relay": "1", "content-type": "application/json" }).end('{"from":"vercel"}');
  });
  const proxyServer = createServer().on("connect", (req, socket) => (paid.push(req.url!), socket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n")));
  const listen = (s: ReturnType<typeof createServer>) => new Promise<number>((ok) => s.listen(0, "127.0.0.1", () => ok((s.address() as AddressInfo).port)));
  const [v, p] = [await listen(vercelServer), await listen(proxyServer)];
  // In the relay's own process every site answers what REFUSE says; only the made-up Vercel is really asked.
  // "slow" starts at once and takes 6 seconds to finish, as a big page can.
  const fake = `const real = fetch, refuse = JSON.parse(process.env.REFUSE);
    globalThis.fetch = async (u, i) => { const { hostname: h, pathname: p } = new URL(u), what = refuse[p] ?? refuse[h] ?? 200; if (h === "127.0.0.1") return real(u, i);
      const body = what !== "slow" ? '{"from":"direct"}' : new ReadableStream({ start(c) { const t = setTimeout(() => { c.enqueue(new TextEncoder().encode("direct, slowly")); c.close(); }, 6000); i.signal.addEventListener("abort", () => { clearTimeout(t); c.error(i.signal.reason); }); } });
      return new Response(body, { status: what === "slow" ? 200 : what, headers: { "content-type": "application/json" } }); };`;
  const start = async (refuse: Record<string, number | "slow">) => {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(fake)}`, "anilist-proxy/server.mjs"], {
      env: { ...process.env, PORT: String(port), ANILIST_PROXY_KEY: "k", VERCEL_RELAY_URL: `http://127.0.0.1:${v}`, UPSTREAM_PROXY: `127.0.0.1:${p}:u:p`, REFUSE: JSON.stringify(refuse) },
    });
    t.after(() => child.kill());
    await new Promise<void>((ok) => child.stdout.on("data", (d) => String(d).includes("listening") && ok()));
    const headers = { "x-proxy-key": "k" };
    return {
      get: (u: string) => fetch(`http://127.0.0.1:${port}/fetch?u=${encodeURIComponent(u)}`, { headers }).then((r) => r.text()),
      health: () => fetch(`http://127.0.0.1:${port}/`).then((r) => r.json()),
      anilist: (n: number) => fetch(`http://127.0.0.1:${port}/`, { method: "POST", headers, body: `{"query":"${n}"}` }).then((r) => r.headers.get("x-anilist-lane")),
    };
  };
  t.after(() => (vercelServer.close(), proxyServer.close()));
  const LIST = "https://atsu.moe/api/manga/page?id=1", PAGE = "https://cdn.atsu.moe/static/pages/a/1.webp";

  const open = await start({});
  assert.match(await open.get(LIST), /direct/);
  assert.match(await open.get(PAGE), /direct/);
  assert.equal(await open.anilist(1), "direct");
  assert.deepEqual([vercel, paid], [[], []]);

  const refused = await start({ "atsu.moe": 403, "cdn.atsu.moe": 403, "graphql.anilist.co": 429 });
  assert.match(await refused.get(LIST), /vercel/);
  assert.deepEqual([vercel, paid], [["atsu.moe"], []]);
  await refused.get(PAGE); // a picture skips Vercel
  assert.deepEqual(vercel, ["atsu.moe"]);
  assert.ok(paid.length > 0 && paid.every((h) => h.startsWith("cdn.atsu.moe")));
  assert.equal(await refused.anilist(1), "vercel");

  // Atsumaru's lists stop at 60 Vercel requests a minute; AniList goes on.
  await Promise.all(Array.from({ length: 70 }, () => refused.get(LIST)));
  assert.equal(vercel.filter((h) => h === "atsu.moe").length + 1, 60);
  assert.equal(await refused.anilist(2), "vercel");

  // Vercel disabled: the paid proxy is asked.
  mode = "down";
  const down = await start({ "atsu.moe": 403 });
  paid.length = 0;
  await down.get(LIST);
  assert.ok(paid.length > 0 && paid.every((h) => h.startsWith("atsu.moe")));
  assert.deepEqual((await down.health()).refused, ["direct atsu.moe"]);

  // Atsumaru refusing its lists says nothing about its pages, which come from the same address.
  mode = "up";
  const lists = await start({ "/api/manga/page": 403 });
  paid.length = 0;
  await lists.get(LIST);
  assert.match(await lists.get("https://atsu.moe/static/pages/a/1.webp"), /direct/);
  assert.deepEqual([paid, (await lists.health()).refused], [[], ["direct atsu.moe"]]);

  // AniList refusing Vercel's addresses never reaches the site as an error: another lane is asked.
  mode = "anilist refused";
  const picky = await start({ "graphql.anilist.co": 429 });
  assert.notEqual(await picky.anilist(1), "vercel");

  // A broken picture may be bought, but the next one is free again; a slow one is waited for.
  const flaky = await start({ "/static/pages/a/broken.webp": 500, "/static/pages/a/slow.webp": "slow" });
  paid.length = 0;
  await flaky.get(PAGE.replace("1.webp", "broken.webp"));
  const bought = paid.length;
  assert.match(await flaky.get(PAGE), /direct/);
  // Atsumaru being slow over Vercel doesn't take Vercel away from AniList.
  mode = "atsu slow";
  const slow = await start({ "atsu.moe": 403, "graphql.anilist.co": 429 });
  const [picture] = await Promise.all([flaky.get(PAGE.replace("1.webp", "slow.webp")), slow.get(LIST)]);
  assert.match(picture, /direct, slowly/);
  assert.equal(paid.filter((h) => h.startsWith("cdn.")).length, bought);
  assert.equal(await slow.anilist(1), "vercel");
});
