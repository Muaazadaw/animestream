import { NextResponse } from "next/server";
import { fileOf } from "@/lib/sources/self-hosted";

/** How long the storage gets to start answering. */
const START_TIMEOUT_MS = 20_000;

// GET /api/download?id=<anilistId>&ep=<number>&audio=<sub|dub>, with a Range header
// One piece of an episode you host yourself; lib/downloads.ts puts the pieces together. Only ever the self-hosted
// source: no server or address can be asked for.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const id = Number(searchParams.get("id"));
  const ep = Number(searchParams.get("ep"));
  const range = req.headers.get("range") ?? "";
  if (!Number.isInteger(id) || !Number.isInteger(ep) || ep < 0 || !/^bytes=\d+-\d+$/.test(range)) return NextResponse.json({ error: "Invalid id, episode or range" }, { status: 400 });

  const file = await fileOf(id, ep, searchParams.get("audio") === "dub" ? "dub" : "sub");
  if (!file) return NextResponse.json({ error: "This episode can't be downloaded" }, { status: 404 });

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), START_TIMEOUT_MS);
  const res = await fetch(file, { headers: { Range: range, "Accept-Encoding": "identity" }, cache: "no-store", signal: abort.signal }).catch(() => null);
  clearTimeout(timer);
  if (res?.status !== 206) {
    void res?.body?.cancel().catch(() => {});
    console.error(`[api/download] ${id} ep ${ep}: storage answered ${res?.status ?? "nothing"} to a Range request`);
    return NextResponse.json({ error: "Could not get the file" }, { status: 502 });
  }
  const headers = new Headers({ "Content-Type": "video/mp4", "Cache-Control": "private, no-store" });
  for (const h of ["content-range", "etag"]) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(res.body, { status: 206, headers });
}
