import { Redis } from "@upstash/redis";
const r = new Redis({ url: process.env.CACHE_REDIS_REST_URL, token: process.env.CACHE_REDIS_REST_TOKEN });
let cursor = "0";
const keys = [];
do {
  const [next, batch] = await r.scan(cursor, { match: "*", count: 1000 });
  cursor = next;
  keys.push(...batch);
} while (cursor !== "0");
const sizes = [];
for (const k of keys) {
  try {
    sizes.push([k, await r.strlen(k), await r.ttl(k)]);
  } catch {
    sizes.push([k, -1, -1]);
  }
}
sizes.sort((a, b) => b[1] - a[1]);
for (const [k, n, ttl] of sizes.slice(0, 30)) console.log(String(n).padStart(9), "ttl=" + String(ttl).padStart(7), k);
console.log("keys:", keys.length, "bytes:", sizes.reduce((s, x) => s + Math.max(0, x[1]), 0));
