import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { dbGet, dbSet, withLock } from "@/lib/db";
import { countProxy } from "@/lib/status";

// POST /api/relay-paid {day, lists, pictures} — the relay on Render adds the bytes it just sent through the paid proxy
// to the day's count, and gets the whole count back. Kept here because a restart of that server forgets everything.
// Not for browsers: it needs the relay's key in `x-proxy-key`.

export const dynamic = "force-dynamic";

type Paid = { day: string; lists: number; pictures: number };
const bytes = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

function allowed(given: string | null) {
  const key = process.env.ANILIST_PROXY_KEY;
  if (!key || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!allowed(req.headers.get("x-proxy-key"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { day, lists, pictures } = ((await req.json().catch(() => null)) ?? {}) as Partial<Paid>;
  if (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day) || !bytes(lists) || !bytes(pictures)) return NextResponse.json({ error: "Invalid count" }, { status: 400 });
  const all = await withLock("relay-paid", async () => {
    const old = await dbGet<Paid>("relay:paid");
    const now = { day, lists: lists + (old?.day === day ? old.lists : 0), pictures: pictures + (old?.day === day ? old.pictures : 0) };
    if (lists || pictures) {
      await dbSet("relay:paid", now);
      // Not worth a retry: the relay would send the whole count again and the day's would be doubled.
      await countProxy(lists + pictures).catch(() => {});
    }
    return now;
  });
  return NextResponse.json(all, { headers: { "Cache-Control": "no-store" } });
}
