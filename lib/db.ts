// Tiny key-value store for accounts and synced libraries. Server only.
//
// - With Upstash Redis / Vercel KV configured (UPSTASH_REDIS_REST_URL + _TOKEN,
//   or KV_REST_API_URL + _TOKEN) data lives there, which works on Vercel,
//   Cloudflare Workers and any serverless platform. See lib/redis.ts.
// - Otherwise it's a JSON file in .data/ — fine for `npm start` on your own
//   machine or a VPS, but NOT on serverless hosts, where files don't persist.

import { promises as fs } from "fs";
import path from "path";
import { hasRedis, redisClient } from "./redis";

const FILE = path.join(process.cwd(), ".data", "db.json");

let fileCache: Record<string, unknown> | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function loadFile() {
  if (!fileCache) {
    fileCache = await fs
      .readFile(FILE, "utf8")
      .then((s) => JSON.parse(s) as Record<string, unknown>)
      .catch(() => ({}));
  }
  return fileCache;
}

export async function dbGet<T>(key: string): Promise<T | null> {
  if (hasRedis()) {
    // The client parses the JSON it stored automatically.
    return (await redisClient().get<T>(key)) ?? null;
  }
  return ((await loadFile())[key] as T) ?? null;
}

export async function dbDel(key: string): Promise<void> {
  if (hasRedis()) {
    await redisClient().del(key);
    return;
  }
  const run = queue.then(async () => {
    const data = await loadFile();
    delete data[key];
    await fs.mkdir(path.dirname(FILE), { recursive: true });
    await fs.writeFile(FILE + ".tmp", JSON.stringify(data));
    await fs.rename(FILE + ".tmp", FILE);
  });
  queue = run.catch(() => {});
  await run;
}

export async function dbSet(key: string, value: unknown): Promise<void> {
  if (hasRedis()) {
    await redisClient().set(key, value);
    return;
  }
  // Serialise writes so concurrent requests don't clobber the file.
  const run = queue.then(async () => {
    const data = await loadFile();
    data[key] = value;
    await fs.mkdir(path.dirname(FILE), { recursive: true });
    await fs.writeFile(FILE + ".tmp", JSON.stringify(data));
    await fs.rename(FILE + ".tmp", FILE);
  });
  queue = run.catch(() => {});
  await run;
}
