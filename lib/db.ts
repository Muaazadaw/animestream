// Tiny key-value store for accounts and synced libraries. Server only.
//
// - With Upstash Redis / Vercel KV configured (UPSTASH_REDIS_REST_URL + _TOKEN,
//   or KV_REST_API_URL + _TOKEN) data lives there, which works on Vercel,
//   Cloudflare Workers and any serverless platform. See lib/redis.ts.
// - Otherwise it's a JSON file in .data/ — fine for `npm start` on your own
//   machine or a VPS, but NOT on serverless hosts, where files don't persist.

import { promises as fs } from "fs";
import path from "path";
import { cacheClient, hasRedis, redisClient } from "./redis";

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

const locks = new Map<string, Promise<unknown>>();

/**
 * Runs `work` with nobody else changing what `name` guards: in this process by queueing, and across Workers with a
 * short Redis lock (it frees itself after 10 s, and after ~3 s of waiting it goes ahead rather than fail).
 * For read-then-write changes, such as using up an invite or adding to an index.
 */
export async function withLock<T>(name: string, work: () => Promise<T>): Promise<T> {
  const prev = locks.get(name) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(async () => {
    const key = `lock:${name}`;
    let held = false;
    if (hasRedis()) {
      for (let i = 0; i < 30 && !held; i++) {
        held = !!(await cacheClient().set(key, "1", { nx: true, ex: 10 }).catch(() => "skip"));
        if (!held) await new Promise((r) => setTimeout(r, 100));
      }
    }
    try {
      return await work();
    } finally {
      if (held) await cacheClient().del(key).catch(() => {});
    }
  });
  locks.set(name, run);
  run.catch(() => {}).finally(() => locks.get(name) === run && locks.delete(name));
  return run;
}
