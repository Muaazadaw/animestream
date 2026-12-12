import { NextResponse } from "next/server";
import { anilistQuery } from "@/lib/anilist-cache";
import { currentUser } from "@/lib/auth";
import { dbGet } from "@/lib/db";

// GET /api/anilist-user → { avatar, banner } of the signed-in user's AniList account (by the id saved at sign-in),
// so a picture or banner changed on AniList since then shows up here. Public data, kept 30 minutes.
export async function GET() {
  const account = await currentUser();
  if (!account) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const rec = await dbGet<{ anilistId?: number }>(`user:${account}`).catch(() => null);
  if (!rec?.anilistId) return NextResponse.json({ avatar: null, banner: null });
  const data = await anilistQuery<{ User: { avatar: { large: string | null } | null; bannerImage: string | null } | null }>(
    { query: "query ($id: Int) { User(id: $id) { avatar { large } bannerImage } }", variables: { id: rec.anilistId } },
    { ttl: 1800 },
  ).catch(() => null);
  return NextResponse.json({ avatar: data?.User?.avatar?.large ?? null, banner: data?.User?.bannerImage ?? null });
}
