// The newest updated web novels on FreeWebNovel's "latest release" page, for the manga home's Latest Updates → Novel.
// Each opens on this site through the novels service (lib/manga/lncrawl.ts). Server only.

import { keyOfUrl } from "./lncrawl";

const SITE = "https://freewebnovel.com";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

export type WebNovel = { key: string; title: string; cover: string | null; chapters: number };

const text = (s: string) => s.replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').trim();

export async function latestWebNovels(): Promise<WebNovel[]> {
  const res = await fetch(`${SITE}/sort/latest-release`, {
    headers: { "User-Agent": UA, Accept: "text/html" },
    next: { revalidate: 600 },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!res?.ok) return [];
  const html = await res.text();
  const out: WebNovel[] = [];
  for (const row of html.split('<div class="li-row">').slice(1)) {
    const href = row.match(/<h3 class="tit"><a href="(\/novel\/[a-z0-9-]+)"[^>]*title="([^"]+)"/i);
    if (!href) continue;
    const cover = row.match(/<img src="(\/files\/[^"]+)"/)?.[1];
    const chapters = Number(row.match(/<span class="s1">(\d+)\s*Chapters?/i)?.[1] ?? 0);
    out.push({ key: keyOfUrl(`${SITE}${href[1]}`), title: text(href[2]), cover: cover ? `${SITE}${cover}` : null, chapters });
  }
  return out;
}
