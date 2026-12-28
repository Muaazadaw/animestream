// node --test tests/
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { databaseSize } from "../lib/redis.ts";

test("the database's own report gives its size, and a refusal is an error", async (t) => {
  let answer: { status: number; body: object } = { status: 200, body: { result: "# Memory\r\nused_memory:0\r\nmaxmemory:67108864\r\n\r\n# Persistence\r\ntotal_data_size:252962070\r\ntotal_data_size_human:241.243MB\r\nmax_data_size:250000000\r\n" } };
  const server = createServer((_, res) => res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body)));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  process.env.UPSTASH_REDIS_REST_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.UPSTASH_REDIS_REST_TOKEN = "t";
  assert.deepEqual(await databaseSize(), { used: 252_962_070, max: 250_000_000 });
  answer = { status: 400, body: { error: "ERR This database has reached current Fixed plan limits." } };
  await assert.rejects(databaseSize(), /limits/);
});
