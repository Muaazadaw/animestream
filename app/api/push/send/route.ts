import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { sendNews } from "@/lib/push-news";
import { watchStatus } from "@/lib/status";

// POST /api/push/send — tell people's phones about new episodes and chapters, and the owner's what stopped working. The
// Worker's own 15-minute scheduled task calls this, a few minutes after the manga feed is rebuilt. Not for browsers: it needs the site secret in `x-cron-key`.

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
  // People's news first, then the checks: they would compete for the same few connections. One failing doesn't stop the other.
  const [news] = await Promise.allSettled([sendNews()]);
  const [status] = await Promise.allSettled([watchStatus()]);
  const said = { status: status.status === "fulfilled" ? status.value : String(status.reason).slice(0, 200), ms: Date.now() - started };
  if (news.status === "rejected") return NextResponse.json({ error: String(news.reason).slice(0, 200), ...said }, { status: 502 });
  return NextResponse.json({ ok: true, ...news.value, ...said });
}
