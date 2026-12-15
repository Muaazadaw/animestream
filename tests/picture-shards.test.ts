// node --test tests/   (Node 22.6+ strips the types itself)
import assert from "node:assert/strict";
import { test } from "node:test";
import { cacheClientFor } from "../lib/redis.ts";

process.env.CACHE_REDIS_REST_URL = "https://cache.example";
process.env.CACHE_REDIS_REST_TOKEN = "t";
for (const n of [1, 2, 3]) {
  process.env[`PICTURE_REDIS_${n}_URL`] = `https://pic${n}.example`;
  process.env[`PICTURE_REDIS_${n}_TOKEN`] = "t";
}

test("pictures spread over the picture databases, the same key always to the same one", () => {
  const keys = Array.from({ length: 300 }, (_, i) => `img:v1:${(i * 7919).toString(16).padStart(8, "0")}`);
  const used = new Set(keys.map((k) => cacheClientFor(k)));
  assert.equal(used.size, 3);
  assert.equal(cacheClientFor(keys[5]), cacheClientFor(keys[5]));
  assert.equal(cacheClientFor("mimg:v1:abc"), cacheClientFor("mimg:v1:abc"));
});

test("everything that isn't a picture stays in the cache database", () => {
  const cache = cacheClientFor("home:hero:v12");
  for (const k of ["manga:home:feed:v11", "anilist:gql:abc", "showart:v10:21"]) assert.equal(cacheClientFor(k), cache);
  assert.ok(!["img:v1:a", "img:v1:b", "img:v1:c", "img:v1:d"].every((k) => cacheClientFor(k) === cache));
});
