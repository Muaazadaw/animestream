import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import NovelReader from "@/components/NovelReader";
import Reader from "@/components/Reader";
import { getManga, titleOf, type MediaDetail } from "@/lib/anilist";
import { CHAPTER_ID as ASURA_ID } from "@/lib/manga/asura";
import { CHAPTER_ID as LNCRAWL_ID, chapterList as lnChapterList, getChapter as getLnChapter, novelKey } from "@/lib/manga/lncrawl";
import { CHAPTER_ID as ATSUMARU_ID, getNovelChapter, getNovelChapters, NOVEL_CHAPTER_ID } from "@/lib/manga/atsumaru";
import { askAs, getExternal, getExternalChapters, isExternalKey } from "@/lib/manga/external";
import { CHAPTER_ID as MANGABUDDY_ID } from "@/lib/manga/mangabuddy";
import { CHAPTER_ID as MANGABUDDY_UK_ID } from "@/lib/manga/mangabuddy1";
import { CHAPTER_ID as WEEBCENTRAL_ID } from "@/lib/manga/weebcentral";
import { CHAPTER_ID as MANGAKATANA_ID } from "@/lib/manga/mangakatana";
import { CHAPTER_ID as MANGAPILL_ID } from "@/lib/manga/mangapill";
import { CHAPTER_ID as MANGAFIRE_ID } from "@/lib/manga/mangafire";
import { raceTimeout, withTimeout } from "@/lib/timeout";
import BusyRetry from "@/components/BusyRetry";

type Props = { params: Promise<{ id: string; chapterId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const id = decodeURIComponent((await params).id);
  const [external, numeric] = await Promise.all([
    isExternalKey(id) ? raceTimeout(getExternal(id), 2500, "manga metadata") : null,
    isExternalKey(id) ? null : raceTimeout(getManga(Number(id)), 2500, "manga metadata"),
  ]);
  const title = isExternalKey(id) ? external?.title : numeric && titleOf(numeric.title);
  return title ? { title: `Read ${title}` } : {};
}

/** A title that isn't on AniList (see lib/manga/external): its details stand in for AniList's. */
async function external(key: string, chapterId: string) {
  let e: Awaited<ReturnType<typeof getExternal>>;
  try {
    e = await withTimeout(getExternal(key), 6000, "external manga");
  } catch (err) {
    console.error("[manga] source failed", String(err).slice(0, 200));
    return <BusyRetry what="this chapter" />;
  }
  if (!e) notFound();
  const manga = { id: e.key, title: e.title, cover: e.cover, format: e.format, countryOfOrigin: e.countryOfOrigin, type: "MANGA" as const, chapters: null };
  if (LNCRAWL_ID.test(chapterId)) {
    // A novel known by another key (MangaBaka's) is read through its novels service one.
    const novel = key.startsWith("ln-") ? key : await novelKey(key, askAs(e.title, e.altNames).title);
    if (!novel) notFound();
    const [chapter, sources] = await Promise.all([getLnChapter(novel, chapterId), getExternalChapters(key)]);
    if (!chapter) notFound();
    const list = sources.lncrawl ?? [];
    const i = list.findIndex((c) => c.id === chapterId);
    const nav = (c: (typeof list)[number] | undefined) => (c ? { id: c.id, number: c.number } : null);
    return (
      <NovelReader
        manga={manga}
        number={i >= 0 ? list[i].number : "1"}
        title={chapter.title}
        paragraphs={chapter.paragraphs}
        prev={i > 0 ? nav(list[i - 1]) : null}
        next={i >= 0 ? nav(list[i + 1]) : null}
      />
    );
  }
  if (NOVEL_CHAPTER_ID.test(chapterId)) {
    const [chapter, sources] = await Promise.all([getNovelChapter(chapterId), getExternalChapters(key)]);
    if (!chapter) notFound();
    const list = sources.atsumaru ?? [];
    const i = list.findIndex((c) => c.id === chapterId);
    const nav = (c: (typeof list)[number] | undefined) => (c ? { id: c.id, number: c.number } : null);
    return (
      <NovelReader
        manga={manga}
        number={i >= 0 ? list[i].number : chapter.number}
        title={chapter.title}
        paragraphs={chapter.paragraphs}
        prev={i > 0 ? nav(list[i - 1]) : null}
        next={i >= 0 ? nav(list[i + 1]) : null}
      />
    );
  }
  return <Reader chapterId={chapterId} manga={manga} />;
}

export default async function ReadPage({ params }: Props) {
  const { chapterId } = await params;
  const id = decodeURIComponent((await params).id);
  if (isExternalKey(id)) return external(id, chapterId);

  // Chapters from sources that were removed (MangaDot "md-…"), e.g. in Continue
  // reading: back to the manga's page to pick the chapter from another source.
  if (/^md-\d+$/.test(chapterId)) redirect(`/manga/${encodeURIComponent(id)}`);

  const novel = NOVEL_CHAPTER_ID.test(chapterId);
  const lnNovel = LNCRAWL_ID.test(chapterId);
  if (!novel && !lnNovel && ![/^[0-9a-f-]{36}$/i, MANGAKATANA_ID, MANGAPILL_ID, ASURA_ID, MANGABUDDY_ID, MANGABUDDY_UK_ID, WEEBCENTRAL_ID, MANGAFIRE_ID, ATSUMARU_ID].some((id) => id.test(chapterId))) notFound();

  // One look at the title serves every branch below; a rate-limited AniList gets a retry
  // instead of the generic error screen.
  const numeric = Number(id);
  if (!Number.isInteger(numeric)) notFound();
  let m: MediaDetail | null;
  try {
    m = await withTimeout(getManga(numeric), 6000, "manga chapter");
  } catch (e) {
    console.error("[manga] chapter failed", String(e).slice(0, 200));
    return <BusyRetry what="this chapter" />;
  }
  if (!m) notFound();

  // A novel read from the novels service: find which one it is, then render like the others.
  if (lnNovel) {
    const key = await novelKey(numeric, m.title);
    if (!key) notFound();
    const [chapter, list] = await Promise.all([getLnChapter(key, chapterId), lnChapterList(key)]);
    if (!chapter) notFound();
    const i = list.findIndex((c) => c.id === chapterId);
    const nav = (c: (typeof list)[number] | undefined) => (c ? { id: c.id, number: c.number } : null);
    return (
      <NovelReader
        manga={{ id: m.id, title: titleOf(m.title), cover: m.coverImage.large, format: m.format, type: "MANGA", chapters: m.chapters ?? null }}
        number={i >= 0 ? list[i].number : "1"}
        title={chapter.title}
        paragraphs={chapter.paragraphs}
        prev={i > 0 ? nav(list[i - 1]) : null}
        next={i >= 0 ? nav(list[i + 1]) : null}
      />
    );
  }

  // Novel chapters are text: render them here, with the neighbouring chapters for navigation.
  if (novel) {
    const [chapter, list] = await Promise.all([
      getNovelChapter(chapterId),
      getNovelChapters(m.title, m.startDate?.year ?? null),
    ]);
    if (!chapter) notFound();
    const i = list.findIndex((c) => c.id === chapterId);
    const nav = (c: (typeof list)[number] | undefined) => (c ? { id: c.id, number: c.number } : null);
    return (
      <NovelReader
        manga={{ id: m.id, title: titleOf(m.title), cover: m.coverImage.large, format: m.format, type: "MANGA", chapters: m.chapters ?? null }}
        number={i >= 0 ? list[i].number : chapter.number}
        title={chapter.title}
        paragraphs={chapter.paragraphs}
        prev={i > 0 ? nav(list[i - 1]) : null}
        next={i >= 0 ? nav(list[i + 1]) : null}
      />
    );
  }

  return (
    <Reader
      chapterId={chapterId}
      manga={{ id: m.id, title: titleOf(m.title), cover: m.coverImage.large, format: m.format, countryOfOrigin: m.countryOfOrigin ?? null, type: "MANGA", chapters: m.chapters ?? null }}
    />
  );
}
