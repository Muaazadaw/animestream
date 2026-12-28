// node --test tests/   (Node 22.15+)
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// The site's own files import each other without an extension; the bundler adds it, Node doesn't.
registerHooks({
  resolve: (name, context, next) => next(/^\.\.?\//.test(name) && /\/lib\/[^/]+\.ts$/.test(context.parentURL ?? "") ? `${name}.ts` : name, context),
});

const files = new Map<string, string>();
let putMs = 0;
const bucket = {
  get: async (key: string) => (files.has(key) ? { text: async () => files.get(key)! } : null),
  put: async (key: string, value: string) => {
    await new Promise((r) => setTimeout(r, putMs));
    files.set(key, value);
  },
  delete: async (key: string) => void files.delete(key),
  // Two files a page, so counting has to go past the first one.
  list: async ({ cursor }: { cursor?: string }) => {
    const all = [...files.values()], from = Number(cursor ?? 0);
    return { objects: all.slice(from, from + 2).map((v) => ({ size: v.length })), truncated: from + 2 < all.length, cursor: String(from + 2) };
  },
};
const jobs: Promise<unknown>[] = [];
(globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
  env: { IMAGES_BUCKET: bucket },
  ctx: { waitUntil: (p: Promise<unknown>) => jobs.push(p) },
};
const { bucketBytes, cached, dropCache } = await import("../lib/cache.ts");

const ago = (seconds: number, data: unknown) => JSON.stringify({ at: Date.now() - seconds * 1000, data });
const opts = { fresh: 60, keep: 600 };

test("another server's answer is used while it is young, and forgotten once its time is up", async () => {
  files.set("cache/young", ago(30, "stored"));
  files.set("cache/dead", ago(601, "stored"));
  assert.equal(await cached("young", opts, async () => "asked"), "stored");
  // The bucket never deletes by itself: without a check this link, dead for a while, would be handed out.
  assert.equal(await cached("dead", opts, async () => "asked"), "asked");
});

test("nobody waits for an answer to be stored, and it does get stored", async () => {
  putMs = 400;
  const start = Date.now();
  assert.equal(await cached("slow", opts, async () => "asked"), "asked");
  assert.ok(Date.now() - start < 200, "waited for the store");
  await Promise.all(jobs);
  assert.equal(JSON.parse(files.get("cache/slow")!).data, "asked");
  putMs = 0;
});

test("pictures keep the place they already have", async () => {
  files.set("img:v1:a", ago(30, "picture"));
  assert.equal(await cached("img:v1:a", opts, async () => "asked"), "picture");
  await dropCache("img:v1:a");
  assert.ok(!files.has("img:v1:a"));
});

test("the size counts every page of files", async () => {
  files.clear();
  for (let i = 0; i < 5; i++) files.set(`f${i}`, "x".repeat(10 + i));
  assert.equal(await bucketBytes(), 60);
});
