import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { dbGet, dbSet, withLock } from "@/lib/db";
import { emptyState, mergeState, type LibraryState } from "@/lib/state";

// GET /api/sync → the signed-in user's library.
// PUT /api/sync <LibraryState> → merged with what's stored (newest entry wins), returns the result.
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json((await dbGet<LibraryState>(`library:${user}`)) ?? emptyState());
}

export async function PUT(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  // A library is a few hundred KB at most; a huge body is a mistake or abuse, and would fill the shared storage.
  // The body is measured as read, not by its header, which a chunked request leaves out.
  const text = await req.text();
  if (text.length > 2_000_000) return NextResponse.json({ error: "That library is too large." }, { status: 413 });
  let incoming: Partial<LibraryState> | null = null;
  try {
    incoming = JSON.parse(text);
  } catch {}
  if (!incoming || typeof incoming !== "object") return NextResponse.json({ error: "Bad body" }, { status: 400 });
  const max = Date.now() + 10 * 60_000;
  clampTimes(incoming, max);
  // These maps hold one time per id, so every value in them is a time.
  for (const m of [incoming.seen, incoming.removed?.history, incoming.removed?.watchlist, incoming.removed?.lists]) {
    if (m && typeof m === "object") for (const k of Object.keys(m)) if (Math.abs(Number((m as Record<string, number>)[k])) > max) (m as Record<string, number>)[k] = Math.sign((m as Record<string, number>)[k]) * max;
  }

  const key = `library:${user}`;
  // One sync at a time per account, so two devices syncing together don't overwrite each other's changes.
  const merged = await withLock(key, async () => {
    const out = mergeState((await dbGet<LibraryState>(key)) ?? emptyState(), incoming!);
    await dbSet(key, out);
    return out;
  });
  return NextResponse.json(merged);
}

/** "Newest wins" trusts the times a device sends, so none may be far in the future (it could never be beaten again). */
function clampTimes(v: unknown, max: number): void {
  if (!v || typeof v !== "object") return;
  for (const [k, x] of Object.entries(v)) {
    if (typeof x === "number" && /^(updatedAt|addedAt|clearedAt|u|at)$/.test(k) && x > max) (v as Record<string, number>)[k] = max;
    else if (x && typeof x === "object") clampTimes(x, max);
  }
}
