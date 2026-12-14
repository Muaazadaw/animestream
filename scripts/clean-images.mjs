// Drop image-cache entries written by the encoder that padded each 24 KiB piece with `=`, so
// `atob` (and every browser) refused them. Such a copy can't be repaired in place: removing the
// padding shifts the character groups that follow. Deleting it makes /api/cover fetch the picture
// again, and scripts/warm-images.mjs can refill it correctly. It cleans the CACHE_REDIS_* database
// in the env file; /api/cover also drops and refetches a bad entry by itself, so this is a tidy-up
// rather than a required step.
//
//   node --env-file=.env.local scripts/clean-images.mjs [--dry-run]

import { Redis } from "@upstash/redis";

const redis = new Redis({ url: process.env.CACHE_REDIS_REST_URL, token: process.env.CACHE_REDIS_REST_TOKEN });
const dry = process.argv.includes("--dry-run");

/** Same rule as lib/base64.ts: `=` only at the very end. */
const valid = (b64) => typeof b64 === "string" && b64.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(b64);

let cursor = "0";
let checked = 0;
let dropped = 0;
do {
  const [next, keys] = await redis.scan(cursor, { match: "img:v1:*", count: 200 });
  cursor = next;
  for (const key of keys) {
    checked++;
    const stored = await redis.get(key);
    const b64 = stored?.data?.b64;
    if (valid(b64)) continue;
    dropped++;
    if (!dry) await redis.del(key);
    if (dropped <= 5) console.log(`${dry ? "would drop" : "dropped"} ${key} (${String(b64).length} chars)`);
  }
} while (cursor !== "0");

console.log(`${checked} entries, ${dropped} unusable${dry ? " (dry run)" : ""}`);
