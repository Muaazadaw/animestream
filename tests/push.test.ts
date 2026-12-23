import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { emptyState, type ListEntry } from "../lib/state.ts";

// The app's own imports have no file ending; node needs one.
registerHooks({ resolve: (name, ctx, next) => next(name.startsWith("./") && !name.endsWith(".ts") && ctx.parentURL?.includes("/lib/") ? `${name}.ts` : name, ctx) });
const { authorization, encryptFor, newSiteKeys, readSubscription } = await import("../lib/push.ts");
const { airedSince, claimNews, followsOf, helloFor, messageFor } = await import("../lib/push-rules.ts");

const raw = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const show = (id: number | string, more: Partial<ListEntry> = {}): ListEntry => ({ id, title: `Title ${id}`, cover: null, status: "CURRENT", progress: 0, score: 0, updatedAt: 1, ...more });

test("a message is encrypted exactly as in RFC 8291's example", async () => {
  const [pub, d] = ["BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8", "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"];
  const point = Buffer.from(raw(pub));
  const jwk = { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") };
  const curve = { name: "ECDH", namedCurve: "P-256" };
  const pair = {
    publicKey: await crypto.subtle.importKey("jwk", jwk, curve, true, []),
    privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d }, curve, true, ["deriveBits"]),
  };
  const device = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  const out = await encryptFor(device, "When I grow up, I want to be a watermelon", { salt: raw("DGv6ra1nlYgDCS1FRnbzlw"), pair });
  assert.equal(Buffer.from(out.subarray(0, 86)).toString("base64url"), `DGv6ra1nlYgDCS1FRnbzlwAAEABB${pub}`);
  assert.equal(Buffer.from(out.subarray(86)).toString("base64url"), "8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ");
});

test("the site signs for the push service it is talking to", async () => {
  const keys = await newSiteKeys();
  const [, jwt, k] = (await authorization("https://web.push.apple.com/abc", keys)).match(/^vapid t=(.+), k=(.+)$/)!;
  const [head, claims, signature] = jwt.split(".");
  assert.equal(k, keys.publicKey);
  const { aud, exp, sub } = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.deepEqual([aud, sub], ["https://web.push.apple.com", "https://mayoi.co"]);
  assert.ok(exp > Date.now() / 1000 && exp < Date.now() / 1000 + 86400);
  const key = await crypto.subtle.importKey("raw", raw(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw(signature), new TextEncoder().encode(`${head}.${claims}`)));
});

test("only a browser's own push service can be signed up", async () => {
  const keys = { p256dh: (await newSiteKeys()).publicKey, auth: "BTBZMqHH6r4Tts7J_aSIgg" };
  const ok = (endpoint: string, k: object = keys) => !!readSubscription({ endpoint, keys: k });
  for (const e of ["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-by3p.notify.windows.com/w/?token=x"]) assert.ok(ok(e), e);
  for (const e of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://evil.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x", "https://xpush.apple.com/x", "https://fcm.googleapis.com:8443/x", "https://a@web.push.apple.com/x", "nope"]) assert.ok(!ok(e), e);
  assert.ok(!ok("https://web.push.apple.com/x", { ...keys, auth: "short" }) && !ok("https://web.push.apple.com/x", { ...keys, p256dh: "AAAA" }) && !readSubscription(null));
});

test("an account follows what it is watching and reading, not what it dropped or finished", () => {
  const s = emptyState();
  s.lists = { 1: show(1), 2: show(2, { status: "PAUSED" }), 3: show(3, { type: "MANGA" }), 4: show(4, { type: "MANGA", status: "PLANNING" }), "bd-x": show("bd-x", { type: "MANGA" }), 7: show(7, { status: "PLANNING" }), 8: show(8, { status: "PLANNING" }) };
  const played = (id: number) => ({ id, title: `Title ${id}`, cover: null, episode: 3, time: 1, duration: 9, updatedAt: 1 });
  s.history = [played(2), played(5), played(7)];
  assert.deepEqual(followsOf(s), { anime: ["1", "5", "7"], manga: ["3", "bd-x"] });
});

test("each episode is news once, and never what was out before the title was followed", () => {
  const known: Record<string, number> = {};
  const ep = (id: string, n: number) => ({ kind: "episode" as const, id, n });
  assert.deepEqual(claimNews(known, new Set(), [ep("1", 5)]), []); // first check: noted only
  assert.deepEqual(claimNews(known, new Set(["1"]), [ep("1", 5)]), []);
  assert.deepEqual(claimNews(known, new Set(["1"]), [ep("1", 6), ep("1", 7), ep("2", 3)]), [ep("1", 7)]); // 2 was only just added
  assert.deepEqual(claimNews(known, new Set(["1", "2"]), [ep("1", 7), ep("1", 6), ep("2", 4)]), [ep("2", 4)]);
});

test("an episode from before the show was followed is never picked, however late it turns up", () => {
  const now = 1_800_000_000_000;
  const row = (mediaId: number, episode: number, hoursAgo: number) => ({ mediaId, episode, airingAt: (now - hoursAgo * 3600_000) / 1000 });
  const since = { 1: now - 30 * 60_000, 2: now - 5 * 3600_000 };
  assert.deepEqual(airedSince([row(1, 7, 24)], since, {}, now), []); // followed half an hour ago, only now in the answer
  assert.deepEqual(airedSince([row(1, 8, 0.2), row(1, 7, 24), row(2, 3, 1), row(2, 4, -1), row(3, 1, 2)], since, {}, now), [["1", 8], ["2", 3]]);
  assert.deepEqual(airedSince([row(2, 3, 1)], since, { 2: 3 }, now), []);
  const old = Array.from({ length: 20 }, (_, i) => row(100 + i, 5, 1));
  const followedNow = Object.fromEntries(old.map((r) => [r.mediaId, now]));
  assert.deepEqual(airedSince([...old, row(2, 3, 2)], { ...since, ...followedNow }, {}, now), [["2", 3]]); // the old ones take no room
});

test("nobody is told about what they have watched, read, or seen on the site", () => {
  const s = emptyState();
  s.lists = { 1: show(1, { progress: 4, cover: "/api/cover?u=x" }), 3: show(3, { type: "MANGA", progress: 22, lastChapter: 22.5 }) };
  const ep = { kind: "episode" as const, id: "1", n: 5 };
  assert.deepEqual(messageFor(s, ep), {
    title: "Title 1",
    body: "Episode 5 is out.\nIt's the next one for you.",
    url: "/watch/1?ep=5",
    tag: "ep:1:5",
    icon: "/api/cover?u=x",
    buttons: [{ title: "Watch now", url: "/watch/1?ep=5" }, { title: "Details", url: "/anime/1" }],
  });
  assert.equal(messageFor(s, { ...ep, n: 4 }), null);
  assert.equal(messageFor(s, { ...ep, id: "9" }), null);
  assert.equal(messageFor(s, { kind: "chapter", id: "3", n: 23 })?.url, "/manga/3");
  assert.equal(messageFor(s, { kind: "chapter", id: "3", n: 22 }), null);
  assert.equal(messageFor({ ...s, seen: { "ep:1:5": Date.now() } }, ep), null);
  s.history = [{ id: 1, title: "Title 1", cover: null, episode: 5, time: 60, duration: 1440, updatedAt: 1 }];
  assert.equal(messageFor(s, ep), null); // already opened
});

test("a notification says where you left off and when it's the last episode", () => {
  const s = emptyState();
  s.lists = { 1: show(1, { progress: 10, episodes: 12 }), 2: show(2), 3: show(3, { type: "MANGA", progress: 22, lastChapter: 22.5 }) };
  const body = (kind: "episode" | "chapter", id: string, n: number) => messageFor(s, { kind, id, n })?.body;
  assert.equal(body("episode", "1", 12), "Episode 12 is out, and it's the last one.\nYou left off at episode 10.");
  assert.equal(body("episode", "2", 1), "Episode 1 is out"); // nothing watched yet, nothing to add
  assert.equal(body("chapter", "3", 25), "Chapter 25 is out.\nYou left off at chapter 22.5.");
});

test("the first notification names what this account will hear about", () => {
  const s = emptyState();
  assert.deepEqual([helloFor(s).message.body, helloFor(s).about], ["New episodes and chapters will show up here.", null]);
  s.lists = { 1: show(1, { updatedAt: 5 }), 3: show(3, { type: "MANGA", updatedAt: 9 }), 4: show(4, { status: "DROPPED", updatedAt: 99 }) };
  assert.equal(helloFor(s).message.body, "You'll hear about Title 3 and 1 more.");
  assert.deepEqual(helloFor(s).about, { kind: "chapter", id: "3", n: 0 });
  s.lists = {};
  s.history = [{ id: 8, title: "Title 8", cover: null, episode: 2, time: 60, duration: 1440, updatedAt: 1 }];
  assert.equal(helloFor(s).message.body, "You'll hear about Title 8.");
});

test("the longest message still fits in one push", async () => {
  const s = emptyState();
  const long = "/api/cover?u=" + "x".repeat(580);
  s.lists = { 123456: show(123456, { title: "進撃".repeat(200), cover: long, progress: 1000, episodes: 1100 }) };
  const m = { ...messageFor(s, { kind: "episode", id: "123456", n: 1100 })!, image: long, logo: long };
  const keys = await newSiteKeys();
  assert.ok((await encryptFor({ p256dh: keys.publicKey, auth: "BTBZMqHH6r4Tts7J_aSIgg" }, JSON.stringify(m))).length <= 4096);
});
