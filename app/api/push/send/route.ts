import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { sendNews } from "@/lib/push-news";

// POST /api/push/send — tell people's phones about new episodes and chapters. The Worker's own 15-minute scheduled
// task calls this, a few minutes after the manga feed is rebuilt. Not for browsers: it needs the site secret in `x-cron-key`.

export const dynamic = "force-dynamic";

function allowed(given: string | null) {
  const secret = process.env.AUTH_SECRET;
  if (!secret || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!allowed(req.headers.get("x-cron-key"))) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const started = Date.now();
  try {
    return NextResponse.json({ ok: true, ...(await sendNews()), ms: Date.now() - started });
  } catch (e) {
    return NextResponse.json({ error: String(e).slice(0, 200), ms: Date.now() - started }, { status: 502 });
  }
}
