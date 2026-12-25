import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { test } from "node:test";

// Runs the relay (anilist-proxy/server.mjs) against made-up sites, a made-up Vercel project and a made-up paid proxy, and
// checks which way out each request takes. The paid one is billed by the megabyte: only Atsumaru may use it.
test("only Atsumaru may use the paid proxy, once per request and up to a daily limit", async (t) => {
  const vercel: string[] = [], paid: string[] = [];
  let vercelUp = true;
  let billed = 0;
  const vercelServer = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (!vercelUp) return void res.writeHead(402).end("DEPLOYMENT_DISABLED");
    vercel.push(new URL(JSON.parse(body).url).hostname);
    res.writeHead(200, { "x-relay": "1", "content-type": "application/json" }).end('{"from":"vercel"}');
  });
  // Lets the start of the connection through to a server that isn't TLS, so each request costs some bytes and then fails.
  // The site, which keeps the day's count.
  const today = new Date().toISOString().slice(0, 10);
  const site = { up: true, lists: 0, pictures: 0 };
  const siteServer = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (!site.up || req.headers["x-proxy-key"] !== "k") return void res.writeHead(500).end();
    const add = JSON.parse(body);
    assert.equal(add.day, today);
    site.lists += add.lists;
    site.pictures += add.pictures;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ day: today, lists: site.lists, pictures: site.pictures }));
  });
  const deadEnd = createServer();
  const proxyServer = createServer().on("connect", (req, socket) => {
    paid.push(req.url!);
    const on = connect((deadEnd.address() as AddressInfo).port, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 OK\r\n\r\n");
      socket.pipe(on).pipe(socket);
    });
    on.on("error", () => {});
    socket.on("error", () => {}).on("close", () => (billed += socket.bytesRead + socket.bytesWritten));
  });
  const listen = (s: ReturnType<typeof createServer>) => new Promise<number>((ok) => s.listen(0, "127.0.0.1", () => ok((s.address() as AddressInfo).port)));
  const [v, p, s] = [await listen(vercelServer), await listen(proxyServer), await listen(siteServer), await listen(deadEnd)];
  // In the relay's own process every site answers what REFUSE says; only the made-up Vercel is really asked.
  // "slow" starts at once and takes 6 seconds to finish, as a big page can.
  const fake = `const real = fetch, refuse = JSON.parse(process.env.REFUSE);
    globalThis.fetch = async (u, i) => { const { hostname: h, pathname: p } = new URL(u), what = refuse[p] ?? refuse[h] ?? 200; if (h === "127.0.0.1") return real(u, i);
      const body = what !== "slow" ? '{"from":"direct"}' : new ReadableStream({ start(c) { const t = setTimeout(() => { c.enqueue(new TextEncoder().encode("direct, slowly")); c.close(); }, 6000); i.signal.addEventListener("abort", () => { clearTimeout(t); c.error(i.signal.reason); }); } });
      return new Response(body, { status: what === "slow" ? 200 : what, headers: { "content-type": "application/json" } }); };`;
  const start = async (refuse: Record<string, number | "slow">, env: Record<string, string> = {}) => {
    const port = 20_000 + Math.floor(Math.random() * 20_000);
    const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(fake)}`, "anilist-proxy/server.mjs"], {
      env: { ...process.env, PORT: String(port), ANILIST_PROXY_KEY: "k", SITE_URL: `http://127.0.0.1:${s}`, VERCEL_RELAY_URL: `http://127.0.0.1:${v}`, UPSTREAM_PROXY: `127.0.0.1:${p}:u:p`, REFUSE: JSON.stringify(refuse), ...env },
    });
    t.after(() => child.kill());
    await new Promise<void>((ok) => child.stdout.on("data", (d) => String(d).includes("listening") && ok()));
    const headers = { "x-proxy-key": "k" };
    const get = (u: string) => fetch(`http://127.0.0.1:${port}/fetch?u=${encodeURIComponent(u)}`, { headers });
    return {
      get: (u: string) => get(u).then((r) => r.text()),
      status: (u: string) => get(u).then((r) => r.status),
      health: () => fetch(`http://127.0.0.1:${port}/`).then((r) => r.json()),
      anilist: (n: number) => fetch(`http://127.0.0.1:${port}/`, { method: "POST", headers, body: `{"query":"${n}"}` }).then((r) => r.headers.get("x-anilist-lane")),
    };
  };
  t.after(() => (vercelServer.close(), proxyServer.close(), siteServer.close(), deadEnd.close()));
  const LIST = "https://atsu.moe/api/manga/page?id=1", PAGE = "https://cdn.atsu.moe/static/pages/a/1.webp";

  // Nothing refused: everything goes straight out.
  const open = await start({});
  assert.match(await open.get(LIST), /direct/);
  assert.match(await open.get(PAGE), /direct/);
  assert.equal(await open.anilist(1), "direct");
  assert.deepEqual([vercel, paid], [[], []]);

  // Atsumaru's refusal is paid for, once; the refusal of its lists says nothing about its pages.
  const lists = await start({ "/api/manga/page": 403 });
  assert.equal(await lists.status(LIST), 502); // (the made-up proxy leads nowhere)
  assert.deepEqual(paid, ["atsu.moe:443"]);
  assert.match(await lists.get("https://atsu.moe/static/pages/a/1.webp"), /direct/);
  // What it says it used is what the proxy saw.
  await new Promise((ok) => setTimeout(ok, 100));
  const { paid: meter, refused } = await lists.health();
  assert.ok(meter.lists > 200 && Math.abs(meter.lists - billed) < 50, `${meter.lists} counted, ${billed} billed`);
  assert.deepEqual([meter.pictures, meter.requests, refused], [0, 1, ["direct atsu.moe"]]);

  // A broken, slow or too often asked picture isn't bought; a refused one is.
  paid.length = 0;
  const flaky = await start({ "/static/a/broken.webp": 500, "/static/a/busy.webp": 429, "/static/a/slow.webp": "slow", "/static/a/refused.webp": 403 });
  const page = (name: string) => PAGE.replace("pages/a/1", `a/${name}`);
  const [slow] = await Promise.all([flaky.get(page("slow")), flaky.get(page("broken")), flaky.get(page("busy"))]);
  assert.match(slow, /direct, slowly/);
  assert.match(await flaky.get(PAGE), /direct/);
  assert.deepEqual(paid, []);
  await flaky.get(page("refused"));
  assert.deepEqual(paid, ["cdn.atsu.moe:443"]);

  // The daily limit: after the first request nothing more is bought, and the site is told so at once.
  paid.length = 0;
  const poor = await start({ "atsu.moe": 403 }, { PAID_MB_PER_DAY: "0.0001" });
  await poor.get(LIST);
  assert.deepEqual([await poor.status(LIST), await poor.status(`${LIST}2`), paid.length], [403, 403, 1]);

  // The count outlives a restart: the site is told what was used, and a new server starts from there.
  paid.length = 0;
  while (!site.lists) await new Promise((ok) => setTimeout(ok, 200)); // (saved every 10 seconds)
  Object.assign(site, { lists: 5e6, pictures: 25.1e6 });
  const again = await start({ "atsu.moe": 403 });
  assert.equal((await again.health()).paidMb, 30.1);
  assert.equal(await again.status(LIST), 403);
  // Pictures stop at 25 MB, lists go on to 30.
  const at = async (mb: number) => {
    Object.assign(site, { lists: 0, pictures: mb * 1e6 });
    const r = await start({ "atsu.moe": 403, "cdn.atsu.moe": 403 });
    return [await r.status(PAGE), await r.status(LIST)];
  };
  assert.deepEqual(await at(25.1), [403, 502]);
  assert.deepEqual(paid.splice(0), ["atsu.moe:443"]);
  assert.deepEqual(await at(24.9), [502, 502]);
  assert.deepEqual(paid.splice(0), ["cdn.atsu.moe:443", "atsu.moe:443"]);
  // As long as the count isn't known, nothing is bought.
  site.up = false;
  const unsure = await start({ "atsu.moe": 403 });
  assert.equal(await unsure.status(LIST), 403);
  site.up = true;
  // No setting takes a month past 1 GB.
  assert.equal((await (await start({}, { PAID_MB_PER_DAY: "500" })).health()).paid.limitMb, 30);
  assert.deepEqual(paid, []);

  // Other sites that refuse this server never get the paid proxy, whether Vercel works, is down or isn't there.
  paid.length = 0;
  const others = { "graphql.anilist.co": 429, "mangafire.to": 403 };
  const mangafire = (r: { get: (u: string) => Promise<string> }) => r.get("https://mangafire.to/x");
  const refusedAll = await start(others);
  assert.equal(await refusedAll.anilist(1), "vercel");
  await mangafire(refusedAll);
  vercelUp = false;
  const down = await start(others);
  const off = await start(others, { VERCEL_RELAY_URL: "" });
  await Promise.all([down, off].flatMap((r) => [r.anilist(1), mangafire(r)]));
  assert.deepEqual(paid, []);
});
